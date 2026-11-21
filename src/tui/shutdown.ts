/**
 * Graceful shutdown coordinator — the single exit path for the TUI.
 *
 * Every exit request — the in-app quit (`q` / Ctrl+C when idle) and the
 * SIGINT/SIGTERM/SIGHUP signals — flows through ONE re-entrant coordinator:
 *
 *   start owned shutdown → flush session persistence → cleanup (chat/CFD/xfoil/pool/VSP) →
 *   renderer destroy (suspend fallback) → terminal restore → exit code
 *
 * The first request wins. Later requests (a second signal mid-flight, a signal
 * after quit) return the same in-flight promise: cleanup runs once and a second
 * signal can never double-destroy the renderer. A failure in any single step is
 * contained — terminal restoration is attempted and the exit code is always set.
 *
 * No raw `process.exit()` anywhere: the coordinator sets `process.exitCode`
 * and lets the process drain naturally after the renderer is destroyed.
 */

/** Conventional exit status for each terminal signal (128 + signal number). */
export const TERMINAL_SIGNAL_EXIT_CODES: Readonly<Record<string, number>> = {
	SIGINT: 130,
	SIGTERM: 143,
	SIGHUP: 129,
};

export interface ShutdownRenderer {
	destroy?: () => void | Promise<void>;
	suspend?: () => void | Promise<void>;
}

export interface ShutdownDeps {
	renderer: ShutdownRenderer;
	/** Start the shared owned-worker deadline before other teardown awaits. */
	shutdownOwnedWork?: () => Promise<void>;
	/** Persist the session (debounced writes) — MUST finish before the
	 *  renderer is destroyed, or the last session snapshot is lost. */
	flushSession: () => Promise<void>;
	/** All the process-level teardown (active requests, child processes). */
	cleanup: () => Promise<void>;
	/** Best-effort terminal reset; the window may already have closed. */
	restoreTerminal: () => void | Promise<void>;
	/** Conventional exit status. Never a raw process.exit(). */
	setExitCode: (code: number) => void;
}

export interface ShutdownCoordinator {
	/** Start (or re-enter) the shutdown; the first code wins. Idempotent. */
	requestShutdown: (code: number) => Promise<void>;
	/** True once a shutdown has been requested (in-flight or finished). */
	isShuttingDown: () => boolean;
}

/** Destroy the renderer, falling back to suspend when destroy is missing or
 *  throws. Swallows every failure — the terminal restore below must still run. */
async function destroyRenderer(renderer: ShutdownRenderer): Promise<void> {
	try {
		const destroy = renderer.destroy;
		if (destroy) await destroy.call(renderer);
		else await renderer.suspend?.();
	} catch {
		try {
			await renderer.suspend?.();
		} catch {
			// Nothing left to try — the caller restores the terminal regardless.
		}
	}
}

export function createShutdownCoordinator(deps: ShutdownDeps): ShutdownCoordinator {
	let shutdown: Promise<void> | null = null;

	const requestShutdown = (code: number): Promise<void> => {
		if (shutdown) return shutdown;
		shutdown = Promise.resolve().then(async () => {
			let owned: Promise<void> | undefined;
			try {
				owned = deps.shutdownOwnedWork?.().catch(() => {});
			} catch {
				// Other cleanup and terminal restoration still need to run.
			}
			try {
				await deps.flushSession();
			} catch {
				// Session persistence must not trap the process in a broken terminal.
			}
			try {
				await deps.cleanup();
			} catch {
				// One failing cleanup step must not skip the rest (or the restore).
			}
			if (owned) await owned;
			await destroyRenderer(deps.renderer);
			try {
				await deps.restoreTerminal();
			} catch {
				// A closed terminal (for example EIO after SIGHUP) cannot be restored.
			}
			deps.setExitCode(code);
		});
		return shutdown;
	};

	return {
		requestShutdown,
		isShuttingDown: () => shutdown !== null,
	};
}

export interface SignalEmitter {
	on: (event: string, listener: () => void) => unknown;
	off: (event: string, listener: () => void) => unknown;
}

/** Wire SIGINT/SIGTERM/SIGHUP to `request`. The FIRST signal's code wins (see
 *  the coordinator's re-entrancy). Pass a fake emitter in tests — never the
 *  test runner's own process. Returns the dispose that removes the listeners. */
export function wireTerminalSignals(
	emitter: SignalEmitter,
	request: (code: number) => void,
): () => void {
	const disposeFns: (() => void)[] = [];
	for (const signal of Object.keys(TERMINAL_SIGNAL_EXIT_CODES)) {
		// The listener closes over the signal name: real processes pass the
		// signal to the callback, but a fake EventEmitter does not — and the
		// tests must never touch the runner's real process.
		const onSignal = (): void => {
			request(TERMINAL_SIGNAL_EXIT_CODES[signal] ?? 0);
		};
		emitter.on(signal, onSignal);
		disposeFns.push(() => emitter.off(signal, onSignal));
	}
	return () => {
		for (const dispose of disposeFns) dispose();
	};
}

// =============================================================================
// App-mounted singleton: the App registers its renderer + session flush once;
// index.tsx routes real terminal signals to the same coordinator, so the in-app
// quit and external signals share one ordering. Signals that arrive before the
// App mounts fall back to a minimal cleanup in index.tsx.
// =============================================================================

let appCoordinator: ShutdownCoordinator | null = null;

/** Install (once) the coordinator the terminal signals route to. */
export function installAppShutdown(deps: ShutdownDeps): ShutdownCoordinator {
	if (!appCoordinator) appCoordinator = createShutdownCoordinator(deps);
	return appCoordinator;
}

/** The App's coordinator, or null before the App mounts. */
export function appShutdownCoordinator(): ShutdownCoordinator | null {
	return appCoordinator;
}
