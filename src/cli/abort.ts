/**
 * Scoped terminal-signal abort for CLI surfaces that launch DETACHED process
 * groups (OpenFOAM solves, foamToVTK conversions).
 *
 * Node's default Ctrl-C kills only the parent CLI process — the detached
 * solver group would be orphaned and keep running. These helpers register
 * SIGINT+SIGTERM handlers that abort an AbortController ONCE; the signal is
 * threaded into the solver, which kills its whole process group. dispose()
 * always removes both listeners (call in finally), so no global listener
 * outlives a single command invocation.
 */
import type { Polar } from "../core/types";

export type TerminalSignal = "SIGINT" | "SIGTERM";

/** Structural emitter — the real `process` by default, an EventEmitter in tests. */
export interface SignalEmitter {
	on(event: string, listener: (...args: unknown[]) => void): unknown;
	off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface TerminalAbort {
	/** aborts on the first SIGINT/SIGTERM; thread into the solver call */
	signal: AbortSignal;
	/** which signal aborted the controller, or null before any signal */
	readonly terminatedBy: TerminalSignal | null;
	/** conventional exit status: 130 (SIGINT) / 143 (SIGTERM) */
	exitCode(): number;
	/** remove BOTH signal listeners (idempotent; call in finally) */
	dispose(): void;
}

/**
 * Register SIGINT+SIGTERM handlers that abort ONCE. The emitter defaults to
 * the real process; tests pass a fake EventEmitter so no real signal is ever
 * delivered. Never leave a controller undisposed — every CLI caller must
 * dispose in finally (use {@link withTerminalAbort} for the shared pattern).
 */
export function createTerminalAbort(emitter: SignalEmitter = process): TerminalAbort {
	let terminatedBy: TerminalSignal | null = null;
	const controller = new AbortController();
	// Two dedicated handlers: EventEmitter.emit passes no arguments, so the
	// signal name is bound here rather than read from the listener's args.
	const abortWith = (sig: TerminalSignal): void => {
		if (terminatedBy !== null) return; // abort once; later signals ignored
		terminatedBy = sig;
		controller.abort();
	};
	const onSigint = (): void => abortWith("SIGINT");
	const onSigterm = (): void => abortWith("SIGTERM");
	emitter.on("SIGINT", onSigint);
	emitter.on("SIGTERM", onSigterm);
	return {
		signal: controller.signal,
		get terminatedBy() {
			return terminatedBy;
		},
		exitCode(): number {
			return interruptedExitCode(terminatedBy ?? "SIGINT");
		},
		dispose(): void {
			emitter.off("SIGINT", onSigint);
			emitter.off("SIGTERM", onSigterm);
		},
	};
}

/** Conventional exit status for an interruption: 128+SIGINT=130, 128+SIGTERM=143. */
export function interruptedExitCode(terminatedBy: TerminalSignal): number {
	return terminatedBy === "SIGTERM" ? 143 : 130;
}

/** The interruption report line — message only, never a stack. */
export function reportInterrupted(terminatedBy: TerminalSignal): string {
	return `Interrupted (${terminatedBy})`;
}

/**
 * Report the interruption ONCE and exit with the conventional status
 * (130 SIGINT / 143 SIGTERM). Used by every OpenFOAM-facing CLI command on
 * the interrupted outcome — never continues work, never publishes output.
 * The exit is injectable for tests; production exits the process.
 */
export function interruptAndExit(
	outcome: { terminatedBy: TerminalSignal | null },
	exit: (code: number) => never = (code) => process.exit(code),
): never {
	const by = outcome.terminatedBy ?? "SIGINT";
	console.error(reportInterrupted(by));
	return exit(interruptedExitCode(by));
}

/** Start bounded owned-XFOIL shutdown on the first signal and wait before exit.
 * Unlike the CFD adapter, a distinct error during abort is still reported. */
export async function withXfoilTerminalAbort<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
	const { shutdownOwnedXfoil } = await import("../analysis/xfoil/wrapper");
	const term = createTerminalAbort();
	let shutdown: Promise<void> | undefined;
	const startShutdown = () => {
		shutdown = shutdownOwnedXfoil();
		void shutdown.catch(() => {});
	};
	term.signal.addEventListener("abort", startShutdown, { once: true });
	try {
		const result = await work(term.signal);
		term.signal.throwIfAborted();
		return result;
	} catch (error) {
		const by = term.terminatedBy;
		if (!by) throw error;
		let shutdownFailed = false;
		try { await shutdown; }
		catch (cause) {
			shutdownFailed = true;
			console.error("Error: XFOIL shutdown failed:", cause);
		}
		if (error === term.signal.reason) {
			if (!shutdownFailed) console.error(reportInterrupted(by));
		} else {
			console.error("Error:", error);
		}
	} finally {
		term.signal.removeEventListener("abort", startShutdown);
		term.dispose();
	}
	process.exit(term.exitCode());
}

export type TerminalAbortOutcome<T> = {
	/** the work's result when it resolved (null only when it threw on abort) */
	result: T | null;
	interrupted: boolean;
	terminatedBy: TerminalSignal | null;
};

/**
 * Run an OpenFOAM-facing CLI command under terminal-signal abort. Registers
 * SIGINT/SIGTERM for the duration of `work`, passes the scoped signal through
 * (the detached solver/VTK group is killed on interrupt — nothing orphaned),
 * and ALWAYS removes both listeners in finally. A non-abort error propagates
 * unchanged, so non-OpenFOAM behavior is untouched.
 */
export async function withTerminalAbort<T>(
	work: (abort: TerminalAbort) => Promise<T>,
	emitter: SignalEmitter = process,
): Promise<TerminalAbortOutcome<T>> {
	const term = createTerminalAbort(emitter);
	try {
		const result = await work(term);
		if (term.signal.aborted) {
			return { result, interrupted: true, terminatedBy: term.terminatedBy ?? "SIGINT" };
		}
		return { result, interrupted: false, terminatedBy: null };
	} catch (error) {
		if (term.signal.aborted) {
			return { result: null, interrupted: true, terminatedBy: term.terminatedBy ?? "SIGINT" };
		}
		throw error;
	} finally {
		term.dispose();
	}
}

/**
 * `snapshots save` analysis step, under the scoped terminal abort. The
 * command's ordinary geometry-only fallback must NEVER swallow a cancellation:
 * abort is detected by the scoped terminal state (not message matching), the
 * fallback is only taken for NON-abort analysis failures, and an interruption
 * surfaces as an interrupted outcome the caller exits on — before any
 * snapshot is written.
 */
export async function runSnapshotAnalysis<T>(
	analyzeFn: (signal: AbortSignal) => Promise<T | undefined>,
	emitter: SignalEmitter = process,
): Promise<TerminalAbortOutcome<T | undefined>> {
	return withTerminalAbort(async (term) => {
		try {
			return await analyzeFn(term.signal);
		} catch (error) {
			if (term.signal.aborted) throw error; // cancellation never falls back
			return undefined; // analysis failure → geometry-only snapshot (pre-existing)
		}
	}, emitter);
}

/**
 * Exit disposition for a finished OpenFOAM polar sweep: a cancelled sweep
 * exits with the interruption status even though it retained completed points;
 * a completed sweep exits 0; an empty non-cancelled sweep exits 1.
 */
export function polarExitDisposition(
	polar: Polar,
	terminatedBy: TerminalSignal | null,
): { code: number; interrupted: boolean } {
	if (polar.cancelled === true || terminatedBy !== null) {
		return { code: interruptedExitCode(terminatedBy ?? "SIGINT"), interrupted: true };
	}
	if (polar.points.length === 0) return { code: 1, interrupted: false };
	return { code: 0, interrupted: false };
}

/**
 * Human rendering of an OpenFOAM polar: the RETAINED completed points (only
 * completed points ever enter `points`), the failure count, and — when the
 * sweep was cancelled — the explicit "kept the completed points" note.
 */
export function renderFoamPolar(polar: Polar, airfoilName: string): string {
	const ld = (CL: number, CD: number): number =>
		Number.isFinite(CD) && CD > 0 && Number.isFinite(CL) ? CL / CD : 0;
	const out: string[] = [
		`\n${airfoilName} polar (${polar.source === "su2" ? "SU2" : "OpenFOAM"} RANS):`,
		"  alpha     CL        CD        CM       L/D",
	];
	for (const p of polar.points) {
		out.push(
			`  ${p.alpha.toFixed(1).padStart(5)}  ${p.CL.toFixed(4).padStart(8)}  ${p.CD.toFixed(4).padStart(8)}  ${p.CM.toFixed(4).padStart(7)}  ${ld(p.CL, p.CD).toFixed(1).padStart(6)}`,
		);
	}
	const stats = polar.convergenceStats;
	// The completed-count line is shown for cancelled sweeps too (the remaining
	// points were interrupted, not failed) and for sweeps with failures.
	if (stats && (stats.failedAlphas.length > 0 || polar.cancelled)) {
		let line = `  ${polar.points.length} of ${stats.totalPoints} points completed`;
		if (stats.failedAlphas.length > 0) {
			line += `; ${stats.failedAlphas.length} diverged/failed: α = ${stats.failedAlphas.join(", ")}`;
		}
		out.push(line);
	}
	if (polar.cancelled) out.push("  cancelled — kept the completed points above");
	return out.join("\n");
}
