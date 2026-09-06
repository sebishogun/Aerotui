/**
 * Central, cross-platform path helpers.
 *
 * Everything that writes to disk should go through here so behaviour is
 * consistent and works the same on Linux, macOS and Windows (uses the OS home
 * directory and path.join — never hard-coded "/" or "~"). Locations are
 * overridable via environment variables so users can point AeroTUI at whatever
 * folder they like.
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Root data/config directory for AeroTUI. Defaults to `<home>/.aerotui`
 * (e.g. `C:\Users\me\.aerotui` on Windows). Override with `AEROTUI_HOME`.
 */
export function getDataDir(): string {
	return process.env.AEROTUI_HOME || join(homedir(), ".aerotui");
}

/** Create a directory (recursively) if it doesn't exist; best-effort. */
export function ensureDir(dir: string): string {
	if (!existsSync(dir)) {
		try {
			mkdirSync(dir, { recursive: true });
		} catch {
			/* surfaced when the subsequent write fails */
		}
	}
	return dir;
}

/**
 * Where exported files (.dat, .csv, polars, JSON) are written from the TUI.
 * Defaults to `<data dir>/exports`; override with `AEROTUI_OUTPUT_DIR` to send
 * them anywhere (e.g. your Documents folder). The directory is created if
 * missing and the resolved absolute path is returned so the UI can show it.
 */
export function getExportDir(): string {
	const dir = process.env.AEROTUI_OUTPUT_DIR || join(getDataDir(), "exports");
	return ensureDir(dir);
}

/**
 * Default vault (polar storage) directory: `<data dir>/workspace`.
 * Override with `AEROTUI_VAULT`.
 */
export function getDefaultVaultDir(): string {
	return process.env.AEROTUI_VAULT || join(getDataDir(), "workspace");
}

/** True on Windows. Use this for any platform-specific branching. */
export const isWindows = process.platform === "win32";

/**
 * The Python interpreter command for a platform: `python` on Windows (where
 * `python3` is usually not on PATH), `python3` elsewhere. Pure for testing.
 */
export function pythonExecutable(
	plat: NodeJS.Platform = process.platform,
): string {
	return plat === "win32" ? "python" : "python3";
}

/**
 * Open a file (or URL) in the OS default application, detached — `xdg-open` on
 * Linux/BSD, `open` on macOS, `start` on Windows. Compositor-agnostic: the
 * desktop's own handler picks the window, so it works the same under Hyprland,
 * X11, GNOME, macOS, Windows. Fire-and-forget; returns true if a launcher was
 * spawned (not whether the app actually opened).
 */
/**
 * The OS "open in the default app" command for a given platform — `open` on
 * macOS, `start` (via cmd) on Windows, `xdg-open` elsewhere. Pure so the
 * platform branching can be unit-tested without actually being on that OS.
 */
export function openCommand(
	target: string,
	plat: NodeJS.Platform = process.platform,
): string[] {
	return plat === "darwin"
		? ["open", target]
		: plat === "win32"
			? ["cmd", "/c", "start", "", target]
			: ["xdg-open", target];
}

export function openPath(target: string): boolean {
	try {
		Bun.spawn(openCommand(target), {
			stdout: "ignore",
			stderr: "ignore",
			stdin: "ignore",
		});
		return true;
	} catch {
		return false;
	}
}

/**
 * Options for `resolveCommandPath` — every moving part is injectable so win32
 * semantics can be unit-tested without a Windows machine.
 */
export interface CommandPathOptions {
	/** Override the platform (defaults to `process.platform`). */
	platform?: NodeJS.Platform;
	/**
	 * PATH lookup override; defaults to the platform shell finder (`where` on
	 * win32 — PATHEXT-aware — `which` elsewhere) run with the RUNTIME
	 * environment. Bun.which is NOT the default: it resolves against Bun's
	 * startup PATH, so tools added to PATH at runtime (or in tests) are missed.
	 */
	lookup?: (cmd: string) => string | null;
	/**
	 * Shell fallback runner (spawnSync-style); default runs `where` on win32,
	 * `which` elsewhere.
	 */
	run?: (cmd: string, args: string[]) => { status: number | null; stdout: string };
}

/**
 * The single cross-platform command-existence check: platform shell finder
 * (`where` on win32 — there is no `which`, and `where` resolves PATHEXT —
 * `which` elsewhere) against the RUNTIME environment. Returns the resolved path
 * or null. All shell logic lives here so no caller hard-codes `which`/`where`.
 */
export function resolveCommandPath(cmd: string, opts: CommandPathOptions = {}): string | null {
	const { platform = process.platform, lookup, run } = opts;
	if (lookup) {
		try {
			const onPath = lookup(cmd);
			if (onPath) return onPath;
		} catch {
			/* lookup threw — fall through to the shell finder */
		}
	}
	const exec = run ?? ((c: string, args: string[]): { status: number | null; stdout: string } => {
		try {
			const { spawnSync } = require("node:child_process") as typeof import("node:child_process");
			const r = spawnSync(c, args, { encoding: "utf-8", env: { ...process.env } });
			return { status: r.status, stdout: r.stdout ?? "" };
		} catch {
			return { status: null, stdout: "" };
		}
	});
	const finder = platform === "win32" ? "where" : "which";
	const result = exec(finder, [cmd]);
	if (result.status !== 0) return null;
	const path = result.stdout?.trim();
	return path || null;
}

/**
 * Options for `resolveCommandPathAsync` — injectable, same semantics as the
 * sync variant but the default lookup owns a bounded asynchronous process tree.
 */
export interface CommandPathAsyncOptions {
	/** Override the platform (defaults to `process.platform`). */
	platform?: NodeJS.Platform;
	/** PATH lookup override. */
	lookup?: (cmd: string) => string | null;
	/** Cancel owned lookup work, including its subprocess tree. */
	signal?: AbortSignal;
	/** Lookup deadline; defaults to 5s, followed by bounded process shutdown. */
	timeoutMs?: number;
	/** Controlled lookup runner; production uses the bounded process-tree runner. */
	run?: (cmd: string, args: string[]) => Promise<CommandPathLookupResult>;
}

export interface CommandPathLookupResult {
	status: number | null;
	stdout: string;
	stderr?: string;
	timedOut?: boolean;
	cancelled?: boolean;
	outputLimitExceeded?: boolean;
	spawnFailed?: boolean;
}

export type CommandPathEvidence =
	| { state: "found"; path: string; reason?: never }
	| { state: "missing" | "not-checked"; reason: string; path?: never };

async function asyncRun(cmd: string, args: string[], opts: CommandPathAsyncOptions): Promise<CommandPathLookupResult> {
	const { runCommandTreeArgv } = await import("../integrations/process-runner");
	// node:child_process inherits the current runtime environment, including PATH.
	const result = await runCommandTreeArgv({
		args: [cmd, ...args], signal: opts.signal, timeout: opts.timeoutMs ?? 5000,
		maxOutputBytes: 64 * 1024, stdin: "ignore",
	});
	return { ...result, status: result.code };
}

/**
 * Bounded PATH evidence. Absence means the finder completed with its no-match
 * code; interruption, invalid output and unavailable finders stay inconclusive.
 * This does not search managed tool locations or prove functional readiness.
 */
export async function resolveCommandPathEvidenceAsync(
	cmd: string,
	opts: CommandPathAsyncOptions = {},
): Promise<CommandPathEvidence> {
	const { platform = process.platform, lookup, run } = opts;
	const unchecked = (reason: string): CommandPathEvidence => ({ state: "not-checked", reason });
	if (opts.signal?.aborted) return unchecked("PATH lookup cancelled");
	const timeout = opts.timeoutMs ?? 5000;
	if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 120_000) {
		return unchecked("Invalid PATH lookup deadline");
	}
	const { posix, win32 } = await import("node:path");
	const firstPath = (output: string): string | null => {
		const first = output.trim().split(/\r?\n/)[0]?.trim();
		// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject terminal controls and NUL in executable paths.
		if (!first || /[\x00-\x1f\x7f]/.test(first)) return null;
		return (platform === "win32" ? win32 : posix).isAbsolute(first) ? first : null;
	};
	try {
		if (opts.signal?.aborted) return unchecked("PATH lookup cancelled");
		if (lookup) {
			try {
				const onPath = lookup(cmd);
				if (opts.signal?.aborted) return unchecked("PATH lookup cancelled");
				const path = onPath ? firstPath(onPath) : null;
				if (path) return { state: "found", path };
			} catch {
				/* controlled lookup unavailable — fall through to the finder */
			}
		}
		if (opts.signal?.aborted) return unchecked("PATH lookup cancelled");
		const finder = platform === "win32" ? "where" : "which";
		const result = await (run ? run(finder, [cmd]) : asyncRun(finder, [cmd], opts));
		if (opts.signal?.aborted || result.cancelled) return unchecked("PATH lookup cancelled");
		if (result.timedOut) return unchecked("PATH lookup timed out");
		if (result.outputLimitExceeded) return unchecked("PATH lookup exceeded the output limit");
		if (result.spawnFailed) return unchecked("PATH lookup could not start");
		if (result.status === 1) return { state: "missing", reason: "Not found on PATH" };
		if (result.status !== 0) return unchecked("PATH lookup did not complete successfully");
		const path = firstPath(result.stdout);
		return path ? { state: "found", path } : unchecked("PATH lookup returned no valid absolute path");
	} catch {
		return unchecked("PATH lookup failed");
	}
}

/** Compatibility projection; new reports should retain the full lookup evidence. */
export async function resolveCommandPathAsync(cmd: string, opts: CommandPathAsyncOptions = {}): Promise<string | null> {
	const result = await resolveCommandPathEvidenceAsync(cmd, opts);
	return result.state === "found" ? result.path : null;
}

/**
 * Locate an executable cross-platform: first a PATH lookup (Bun.which, which
 * resolves `.exe`/PATHEXT on Windows), then the given platform-specific
 * candidate locations. Returns the resolved absolute path or null.
 *
 * This is the single place that decides "which path on which platform" so the
 * rest of the code never hard-codes `/usr/bin/...` vs `C:\Program Files\...`.
 */
export function findExecutable(
	name: string,
	candidates: { win32?: string[]; posix?: string[] } = {},
): string | null {
	try {
		const onPath = Bun.which(name) ?? (isWindows ? Bun.which(`${name}.exe`) : null);
		if (onPath) return onPath;
	} catch {
		/* Bun.which unavailable — fall back to the candidate list */
	}
	const list = (isWindows ? candidates.win32 : candidates.posix) ?? [];
	for (const p of list) {
		if (existsSync(p)) return p;
	}
	return null;
}
