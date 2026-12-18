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

import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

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
	/** Optional owned stdin, closed after writing; capped at 1 MiB. Requires captured stdio. */
	input?: string | Uint8Array;
	/** Complete child environment; omitted inherits the parent. Never changes process.env. */
	env?: NodeJS.ProcessEnv;
	/** Working directory for the spawned process (defaults to the caller's). */
	cwd?: string;
	/** Maximum combined stdout/stderr bytes retained before the process is killed. */
	maxOutputBytes?: number;
	/** Injectable spawner (race tests without real processes). */
	spawnFn?: (command: string, args: string[], spawnOpts: SpawnOptions) => ChildProcess;
}

export interface RunCommandTreeResult {
	success: boolean;
	/** Backward-compatible alias for stdout. */
	output: string;
	stdout: string;
	stderr: string;
	code: number | null;
	signal: NodeJS.Signals | null;
	timedOut: boolean;
	cancelled: boolean;
	outputLimitExceeded: boolean;
	spawnFailed: boolean;
	inputFailed?: boolean;
	spawnErrorCode?: string;
	error?: string;
}

/** Message on timeout/cancel so every caller reports the same thing. */
export const TIMED_OUT_MESSAGE = "Command timed out";
export const CANCELLED_MESSAGE = "Command cancelled";

/**
 * Stream stdin in pipe-sized chunks honoring `drain` before calling `end()`.
 * Passing a large (>pipe buffer) payload to a single `stdin.end(buf)` call can
 * hit a Bun `FileSink` race where a child closing stdin after a partial drain
 * silently reports `finish` instead of emitting `EPIPE`.
 */
const STDIN_CHUNK_BYTES = 16 * 1024;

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
		input,
		env,
		spawnFn,
		cwd,
		maxOutputBytes = Number.POSITIVE_INFINITY,
	} = options;

	return new Promise((resolve) => {
		const finish = (
			partial: Partial<RunCommandTreeResult> & Pick<RunCommandTreeResult, "success">,
		): RunCommandTreeResult => ({
			success: partial.success,
			output: partial.stdout ?? "",
			stdout: partial.stdout ?? "",
			stderr: partial.stderr ?? "",
			code: partial.code ?? null,
			signal: partial.signal ?? null,
			timedOut: partial.timedOut ?? false,
			cancelled: partial.cancelled ?? false,
			outputLimitExceeded: partial.outputLimitExceeded ?? false,
			spawnFailed: partial.spawnFailed ?? false,
			...(partial.inputFailed ? { inputFailed: true } : {}),
			...(partial.spawnErrorCode === undefined ? {} : { spawnErrorCode: partial.spawnErrorCode }),
			...(partial.error === undefined ? {} : { error: partial.error }),
		});
		if (signal?.aborted) {
			resolve(
				finish({
					success: false,
					cancelled: true,
					error: CANCELLED_MESSAGE,
				}),
			);
			return;
		}

		const argv = Array.isArray(command);
		if (input !== undefined && (stdio !== "pipe" || !(typeof input === "string" || input instanceof Uint8Array)
			|| (typeof input === "string" ? Buffer.byteLength(input) : input.byteLength) > 1024 * 1024)) {
			resolve(finish({ success: false, inputFailed: true, error: "Command input requires captured stdio and at most 1 MiB" }));
			return;
		}
		const inputBytes = input === undefined ? undefined : Buffer.from(input);
		if (argv && command.length === 0) {
			resolve(finish({ success: false, spawnFailed: true, error: "Command argv must not be empty" }));
			return;
		}
		const spawner = spawnFn ?? spawn;
		const spawnOptions: SpawnOptions = {
			shell: !argv,
			detached: true,
			stdio: stdio === "inherit" ? "inherit" : [inputBytes === undefined ? stdin : "pipe", "pipe", "pipe"],
			...(cwd !== undefined ? { cwd } : {}),
			...(env !== undefined ? { env } : {}),
		};
		let proc: ChildProcess;
		try {
			proc = argv
				? spawner(command[0], command.slice(1), spawnOptions)
				: spawner(command as string, [], spawnOptions);
		} catch (error) {
			const cause = error as NodeJS.ErrnoException;
			resolve(
				finish({
					success: false,
					spawnFailed: true,
					spawnErrorCode: cause.code,
					error: cause.message,
				}),
			);
			return;
		}

		let stdout = "";
		let stderr = "";
		let settled = false;
		let termination: "timeout" | "cancelled" | "output-limit" | "input" | null = null;
		let stdoutBytes = 0;
		let stderrBytes = 0;
		const outputLimit = Number.isFinite(maxOutputBytes) ? Math.max(0, Math.floor(maxOutputBytes)) : maxOutputBytes;
		let timeoutId: ReturnType<typeof setTimeout> | undefined;
		let escalationId: ReturnType<typeof setTimeout> | undefined;
		let terminationPending = false;
		let closedResult: RunCommandTreeResult | undefined;
		let inputOffset = 0;
		let inputEnded = false;

		const onStdout = (data: Buffer): void => capture(data, true);
		const onStderr = (data: Buffer): void => capture(data, false);
		const swallowLateError = (): void => {};
		const cleanup = (): void => {
			if (timeoutId) clearTimeout(timeoutId);
			if (escalationId) clearTimeout(escalationId);
			signal?.removeEventListener("abort", onAbort);
			proc.stdout?.removeListener("data", onStdout);
			proc.stderr?.removeListener("data", onStderr);
			proc.stdin?.removeListener("drain", pumpInput);
			proc.stdin?.removeListener("close", onInputClose);
			proc.stdin?.removeListener("error", onInputError);
			// Buffered writes can report EPIPE after the child has already closed.
			proc.stdin?.once("error", swallowLateError);
			if (inputBytes !== undefined && !inputEnded) {
				try { proc.stdin?.destroy?.(); } catch { /* stream already torn down */ }
			}
			proc.removeListener("close", onClose);
			proc.removeListener("error", onError);
			// A ChildProcess may report a delayed spawn error after another terminal
			// event. Swallow one turn, then remove the guard so it cannot accumulate.
			proc.once("error", swallowLateError);
			const removeGuard = setImmediate(() => proc.removeListener("error", swallowLateError));
			removeGuard.unref();
		};

		const settle = (result: RunCommandTreeResult): void => {
			if (settled) return;
			// Closing the leader's streams does not prove its descendants exited.
			if (terminationPending) { closedResult ??= result; return; }
			settled = true;
			cleanup();
			resolve(result);
		};
		const finishTermination = (): void => {
			terminationPending = false;
			if (closedResult) settle(closedResult);
		};

		const terminate = (kind: typeof termination, message: string): void => {
			if (termination) return;
			termination = kind;
			proc.stdin?.removeListener("drain", pumpInput);
			proc.stdin?.removeListener("close", onInputClose);
			onProgress?.(message);
			const childPid = proc.pid;
			if (childPid === undefined) {
				settle(
					finish({
						success: false,
						stdout,
						stderr,
						timedOut: kind === "timeout",
						cancelled: kind === "cancelled",
						outputLimitExceeded: kind === "output-limit",
						inputFailed: kind === "input",
						error: message,
					}),
				);
				return;
			}
			terminationPending = true;
			if (process.platform === "win32") {
				void killProcessTree(childPid, { platform: "win32" }).then(finishTermination);
				return;
			}
			try {
				process.kill(-childPid, "SIGTERM");
			} catch {
				finishTermination();
				return;
			}
			escalationId = setTimeout(() => {
				if (settled) return;
				try {
					process.kill(-childPid, "SIGKILL");
				} catch {
					/* process group already exited */
				}
				finishTermination();
			}, killGraceMs);
			// Keep cleanup alive even after the group leader exits.
		};

		function capture(data: Buffer, isStdout: boolean): void {
			if (termination) return;
			const capturedBytes = stdoutBytes + stderrBytes;
			const remaining = Math.max(0, outputLimit - capturedBytes);
			const accepted = data.byteLength > remaining ? data.subarray(0, remaining) : data;
			if (accepted.byteLength > 0) {
				const text = accepted.toString();
				if (isStdout) {
					stdout += text;
					stdoutBytes += accepted.byteLength;
				} else {
					stderr += text;
					stderrBytes += accepted.byteLength;
				}
				onOutput?.(text);
			}
			if (accepted.byteLength !== data.byteLength) {
				terminate("output-limit", `Command output exceeded ${outputLimit} bytes`);
			}
		}

		if (stdio === "pipe") {
			proc.stdout?.on("data", onStdout);
			proc.stderr?.on("data", onStderr);
		}

		function onAbort(): void {
			terminate("cancelled", CANCELLED_MESSAGE);
		}
		function onInputError(): void {
			if (!settled) terminate("input", "Command input could not be written");
		}
		function onInputClose(): void {
			if (!settled && !termination && !inputEnded) onInputError();
		}
		function pumpInput(): void {
			if (settled || termination || inputBytes === undefined) return;
			const stdinStream = proc.stdin;
			if (!stdinStream) {
				onInputError();
				return;
			}
			try {
				while (inputOffset < inputBytes.byteLength && !settled && !termination) {
					const end = Math.min(inputOffset + STDIN_CHUNK_BYTES, inputBytes.byteLength);
					const chunk =
						inputOffset === 0 && end === inputBytes.byteLength
							? inputBytes
							: inputBytes.subarray(inputOffset, end);
					inputOffset = end;
					const ok = stdinStream.write(chunk);
					if (settled || termination) return;
					if (!ok) {
						stdinStream.once("drain", pumpInput);
						return;
					}
				}
				if (!settled && !termination) {
					inputEnded = true;
					stdinStream.end();
				}
			} catch {
				onInputError();
			}
		}
		signal?.addEventListener("abort", onAbort, { once: true });

		function onClose(code: number | null, exitSignal: NodeJS.Signals | null): void {
			if (settled) return;
			if (termination) {
				if (terminationPending && process.platform !== "win32" && proc.pid !== undefined) {
					try {
						process.kill(-proc.pid, 0);
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code === "ESRCH") finishTermination();
					}
				}
				const error =
					termination === "timeout"
						? TIMED_OUT_MESSAGE
						: termination === "cancelled"
							? CANCELLED_MESSAGE
							: termination === "input" ? "Command input could not be written" : `Command output exceeded ${outputLimit} bytes`;
				settle(
					finish({
						success: false,
						stdout,
						stderr,
						code,
						signal: exitSignal,
						timedOut: termination === "timeout",
						cancelled: termination === "cancelled",
						outputLimitExceeded: termination === "output-limit",
						inputFailed: termination === "input",
						error,
					}),
				);
				return;
			}
			if (code === 0) {
				settle(finish({ success: true, stdout, stderr, code, signal: exitSignal }));
			} else {
				const detail = stderr.trim();
				const error = detail
					? code !== null
						? `${detail} (exit ${code})`
						: detail
					: code !== null
						? `Command exited with code ${code}`
						: `Command exited with signal ${exitSignal ?? "unknown"}`;
				settle(finish({ success: false, stdout, stderr, code, signal: exitSignal, error }));
			}
		}

		function onError(error: Error): void {
			const cause = error as NodeJS.ErrnoException;
			settle(
				finish({
					success: false,
					stdout,
					stderr,
					spawnFailed: true,
					spawnErrorCode: cause.code,
					error: cause.message,
				}),
			);
		}

		proc.on("close", onClose);
		proc.on("error", onError);
		timeoutId = setTimeout(() => terminate("timeout", TIMED_OUT_MESSAGE), timeout);
		timeoutId.unref();
		if (inputBytes !== undefined) {
			if (!proc.stdin) onInputError();
			else {
				proc.stdin.on("error", onInputError);
				proc.stdin.on("close", onInputClose);
				if (inputBytes.byteLength === 0) {
					inputEnded = true;
					try { proc.stdin.end(); }
					catch { onInputError(); }
				} else {
					pumpInput();
				}
			}
		}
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
