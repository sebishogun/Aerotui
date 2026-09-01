/**
 * Shared subprocess runner with process-tree termination.
 *
 * A `shell: true` spawn (used by the AI CLI installer and the system dependency
 * installer) forks its own children; killing only the direct child on
 * timeout/cancel leaves `sh -c "…"` grandchildren running forever. This runner:
 *
 * - spawns DETACHED, so the child leads its own process group;
 * - on timeout/cancel TERMs the whole group, then escalates to KILL after a
 *   bounded grace period for leaders that ignore TERM;
 * - on Windows uses `taskkill /pid <pid> /T /F` (the viable tree-kill);
 * - resolves exactly once and clears every timer/listener.
 */

import { spawn, type ChildProcess } from "node:child_process";

// =============================================================================
// Process-tree kill
// =============================================================================

export interface KillTreeOptions {
	/** Override the platform (defaults to `process.platform`). */
	platform?: NodeJS.Platform;
	/** SIGTERM -> SIGKILL grace in ms (default 1500). */
	graceMs?: number;
	/** Injectable spawner (win32 taskkill tests without Windows). */
	spawnCmd?: (cmd: string, args: string[]) => ChildProcess;
}

/**
 * Terminate a process AND its whole tree. POSIX: the detached child leads a
 * process group, so a negative-pid signal reaches every member — TERM first,
 * KILL after `graceMs` for leaders that ignore it. Windows: `taskkill /pid /T
 * /F` (no TERM equivalent exists there). Resolves once termination is done;
 * its escalation timer is unref'd so a clean TERM doesn't hold the loop open.
 */
export function killProcessTree(pid: number, opts: KillTreeOptions = {}): Promise<void> {
	const { platform = process.platform, graceMs = 1500, spawnCmd } = opts;
	if (platform === "win32") {
		return new Promise((resolve) => {
			const spawner = spawnCmd ?? ((cmd: string, args: string[]) => spawn(cmd, args, { stdio: "ignore" }));
			const proc = spawner("taskkill", ["/pid", String(pid), "/T", "/F"]);
			const done = (): void => {
				proc.removeAllListeners();
				resolve();
			};
			proc.once("close", done);
			proc.once("error", done);
		});
	}
	try {
		process.kill(-pid, "SIGTERM");
	} catch {
		/* group already gone */
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		const esc = setTimeout(() => {
			try {
				process.kill(-pid, "SIGKILL");
			} catch {
				/* group already gone */
			}
			clearTimeout(esc);
			resolve();
		}, graceMs);
		// If the TERM was enough, nothing should hold the event loop open for the
		// full grace period.
		esc.unref();
	});
}

// =============================================================================
// Command runner
// =============================================================================

export interface RunCommandTreeOptions {
	/** Full command line, run through the shell (`shell: true`). */
	command: string;
	/** Timeout in ms (default 300000). */
	timeout?: number;
	/** TERM->KILL grace in ms (default 1500). */
	killGraceMs?: number;
	/** Stream stdout+stderr text as it arrives. */
	onOutput?: (text: string) => void;
	/** Progress messages (spawn/kill lifecycle). */
	onProgress?: (message: string) => void;
	/** Cancel the run; kills the whole tree. */
	signal?: AbortSignal;
	/** "pipe" captures output; "inherit" hands all three streams to the terminal. */
	stdio?: "pipe" | "inherit";
	/** Stdin mode while output is captured (default: inherited). */
	stdin?: "inherit" | "ignore";
	/** Working directory for the spawned process (defaults to the caller's). */
	cwd?: string;
	/** Maximum combined stdout/stderr bytes retained before the process is killed. */
	maxOutputBytes?: number;
	/** Injectable spawner (race tests without real processes). */
	spawnFn?: (command: string, spawnOpts: Record<string, unknown>) => ChildProcess;
}

export interface RunCommandTreeResult {
	success: boolean;
	output: string;
	error?: string;
}

/** Message on timeout/cancel so every caller reports the same thing. */
export const TIMED_OUT_MESSAGE = "Command timed out";
export const CANCELLED_MESSAGE = "Command cancelled";

/**
 * Run a shell command in its own process group with a bounded timeout/cancel
 * that terminates the WHOLE tree (TERM -> KILL escalation; `taskkill` on
 * win32). Resolves exactly once and cleans up every timer and listener.
 */
export interface RunCommandTreeArgvOptions extends Omit<RunCommandTreeOptions, "command"> {
	/** argv form (shell:false — no shell interpolation of paths). */
	args: string[];
}

/** Shared core: spawn (shell or argv form) in its own group, bounded, tree-killing. */
function runProcessTree(
	command: string | string[],
	options: Omit<RunCommandTreeOptions, "command">,
): Promise<RunCommandTreeResult> {
	const {
		timeout = 300000,
		killGraceMs = 1500,
		onOutput,
		onProgress,
		signal,
		stdio = "pipe",
		stdin = "inherit",
		spawnFn,
		cwd,
		maxOutputBytes = Number.POSITIVE_INFINITY,
	} = options;

	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve({ success: false, output: "", error: CANCELLED_MESSAGE });
			return;
		}

		const argv = Array.isArray(command);
		const spawner = (spawnFn ?? spawn) as unknown as (
			cmd: string,
			args: string[],
			opts: Record<string, unknown>,
		) => ChildProcess;
		const proc = argv
			? spawner(command[0], command.slice(1), {
					shell: false,
					detached: true,
					stdio: stdio === "inherit" ? "inherit" : [stdin, "pipe", "pipe"],
					...(cwd !== undefined ? { cwd } : {}),
				})
			: spawner(command as string, [], {
					shell: true,
					detached: true,
					stdio: stdio === "inherit" ? "inherit" : [stdin, "pipe", "pipe"],
					...(cwd !== undefined ? { cwd } : {}),
				});

		let output = "";
		let stderr = "";
		let settled = false;
		let terminating: string | null = null;
		let capturedBytes = 0;
		const outputLimit = Number.isFinite(maxOutputBytes) ? Math.max(0, Math.floor(maxOutputBytes)) : maxOutputBytes;

		const settle = (result: RunCommandTreeResult): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			signal?.removeEventListener("abort", onAbort);
			resolve(result);
		};

		// Fire-and-forget tree kill: TERM now, KILL after grace (its timer is
		// unref'd). The close handler below settles as soon as the child is
		// actually gone — including the stubborn-leader case, where the KILL
		// escalation is what finally closes it.
		const terminate = (message: string): void => {
			if (terminating) return;
			terminating = message;
			onProgress?.(message);
			const childPid = proc.pid;
			if (childPid !== undefined) {
				void killProcessTree(childPid, { graceMs: killGraceMs });
			} else {
				// Never spawned (spawn error races the timer) — settle directly.
				settle({ success: false, output, error: message });
			}
		};

		const capture = (data: Buffer, isStdout: boolean): void => {
			if (terminating) return;
			const remaining = Math.max(0, outputLimit - capturedBytes);
			const accepted = data.byteLength > remaining ? data.subarray(0, remaining) : data;
			if (accepted.byteLength > 0) {
				const text = accepted.toString();
				if (isStdout) output += text;
				else stderr += text;
				capturedBytes += accepted.byteLength;
				onOutput?.(text);
			}
			if (accepted.byteLength !== data.byteLength) {
				terminate(`Command output exceeded ${outputLimit} bytes`);
			}
		};

		if (stdio === "pipe") {
			proc.stdout?.on("data", (data: Buffer) => capture(data, true));
			proc.stderr?.on("data", (data: Buffer) => capture(data, false));
		}

		const onAbort = (): void => terminate(CANCELLED_MESSAGE);
		signal?.addEventListener("abort", onAbort, { once: true });

		const timeoutId = setTimeout(() => terminate(TIMED_OUT_MESSAGE), timeout);

		proc.on("close", (code) => {
			if (settled) return;
			if (terminating) {
				settle({ success: false, output, error: terminating });
				return;
			}
			if (code === 0) {
				settle({ success: true, output });
			} else {
				const detail = stderr.trim();
				const error = detail
					? code !== null
						? `${detail} (exit ${code})`
						: detail
					: `Command exited with code ${code}`;
				settle({ success: false, output, error });
			}
		});

		proc.on("error", (err) => {
			settle({ success: false, output, error: err.message });
		});
	});
}

/**
 * Run a shell command in its own process group with a bounded timeout/cancel
 * that terminates the WHOLE tree (TERM -> KILL escalation; `taskkill` on
 * win32). Resolves exactly once and cleans up every timer and listener.
 */
export function runCommandTree(options: RunCommandTreeOptions): Promise<RunCommandTreeResult> {
	const { command, ...rest } = options;
	return runProcessTree(command, rest);
}

/**
 * Run an ARGV command (shell:false — no shell interpolation of paths) with the
 * same tree-kill/bound/output semantics as {@link runCommandTree}. Use this for
 * any command carrying filesystem paths (a hostile path like
 * `$(touch /tmp/x)` must stay a literal argument).
 */
export function runCommandTreeArgv(options: RunCommandTreeArgvOptions): Promise<RunCommandTreeResult> {
	const { args, ...rest } = options;
	return runProcessTree(args, rest);
}

export default { killProcessTree, runCommandTree, runCommandTreeArgv };
