/**
 * Shared headless-agent runner for the non-streaming `execute()` of the
 * opencode / claude-code / generic CLI providers.
 *
 * The old `execute()` awaited `proc.exited` FIRST and read the pipes only
 * afterwards. With real pipe backpressure a child that emits more than the
 * ~64KB pipe buffer blocks writing, never exits, and `exited` never resolves
 * — a hard deadlock (Bun's spawn currently happens to buffer, which hides the
 * bug until the output is large enough to OOM). This runner:
 *
 * - drains stdout AND stderr concurrently from the moment of spawn;
 * - keeps the bounded timeout/abort, terminating the whole process TREE
 *   (detached process group, TERM -> KILL escalation) on timeout/cancel;
 * - settles exactly once and cleans up every timer/listener;
 * - caps diagnostic stderr (error/exit reporting) and collects stdout up to
 *   {@link MAX_STDOUT_BYTES}: exceeding the cap terminates the whole tree and
 *   returns a FAILED bounded head/tail diagnostic — never truncated output
 *   presented as success.
 */
import { spawn } from "node:child_process";
import { killProcessTree } from "../process-runner";

/** Cap for diagnostic stderr (error/exit reporting). stdout is bounded by
 *  {@link MAX_STDOUT_BYTES} instead (see its contract). */
export const MAX_STDERR_DIAGNOSTIC_BYTES = 64_000;

/** Cap for stdout retention: generous (the regression fixtures emit 2 MiB),
 *  but a flooder must not pin the process's memory to the whole stream.
 *  stdout is collected up to this bound; once exceeded the whole tree is
 *  terminated and the result is a FAILED, clearly-marked bounded head/tail
 *  diagnostic (see {@link RunAgentResult.stdout}) — never truncated output
 *  presented as success. */
export const MAX_STDOUT_BYTES = 16 * 1024 * 1024;

/** Head/tail fragment size kept when the stdout bound is exceeded. */
const OUTPUT_DIAGNOSTIC_BYTES = 4 * 1024;

// Contract assertion — cannot drift with the constants above: the documented
// "bounded head/tail diagnostic" claim only holds while the fragment stays
// well below the stdout cap. A future constant change that breaks the
// relationship fails loudly at module load instead of silently invalidating
// the interface docs and the bounded-retention guarantee.
if (OUTPUT_DIAGNOSTIC_BYTES * 2 >= MAX_STDOUT_BYTES) {
	throw new Error(
		`run-agent: OUTPUT_DIAGNOSTIC_BYTES (${OUTPUT_DIAGNOSTIC_BYTES}) must be well below MAX_STDOUT_BYTES (${MAX_STDOUT_BYTES})`,
	);
}

/** Terminal messages — shared so every caller reports the same thing. */
export const AGENT_TIMED_OUT_MESSAGE = "Command timed out";
export const AGENT_ABORTED_MESSAGE = "Command aborted";
export const AGENT_OUTPUT_LIMITED_MESSAGE = "Command output exceeded the 16 MiB limit — output truncated";

export interface RunAgentOptions {
	/** Binary to spawn (must be resolvable, e.g. via PATH). */
	command: string;
	/** Headless arguments (no shell interpolation). */
	args: string[];
	/** Working directory (defaults to the caller's). */
	cwd?: string;
	/** Environment (defaults to `process.env`). */
	env?: Record<string, string>;
	/** Hard timeout in ms (default 120000). */
	timeout?: number;
	/** Cancel the run; terminates the whole tree. */
	signal?: AbortSignal;
}

export interface RunAgentResult {
	success: boolean;
	/**
	 * stdout collected up to {@link MAX_STDOUT_BYTES}. If the bound is
	 * exceeded the run is terminated and `success` is false; this field then
	 * holds a bounded, clearly-marked head/tail fragment (`[output truncated]`
	 * markers) for diagnostics — never truncated output presented as success.
	 */
	stdout: string;
	/** stderr capped at {@link MAX_STDERR_DIAGNOSTIC_BYTES}. */
	stderr: string;
	/** Exit code (null if the process never spawned). */
	exitCode: number | null;
	/** Set only for spawn failures (timeout/abort/exit use the flags below). */
	error?: string;
	timedOut: boolean;
	aborted: boolean;
}

/**
 * Run an agent headlessly. Resolves exactly once; the caller's signal listener
 * and the timeout timer are removed on every outcome.
 */
export function runAgentCommand(options: RunAgentOptions): Promise<RunAgentResult> {
	const { command, args, cwd, env, signal, timeout = 120_000 } = options;

	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve({
				success: false,
				stdout: "",
				stderr: "",
				exitCode: null,
				error: AGENT_ABORTED_MESSAGE,
				timedOut: false,
				aborted: true,
			});
			return;
		}

		// DETACHED: the child leads its own process group, so killProcessTree can
		// TERM->KILL the whole tree — the agent may fork helpers of its own.
		const proc = spawn(command, args, {
			cwd: cwd ?? process.cwd(),
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
			env: env ?? process.env,
		});

		let chunks: string[] = [];
		let stdoutBytes = 0;
		let head = "";
		let tail = "";
		let outputLimited = false;
		let stderr = "";
		let settled = false;
		let terminating: { kind: "abort" | "timeout" | "output-limit"; message: string } | null = null;

		const settle = (result: RunAgentResult): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			signal?.removeEventListener("abort", onAbort);
			resolve(result);
		};

		/** Full stdout on normal paths; a bounded, clearly-marked head/tail
		 *  fragment once the bound is exceeded. */
		const collectedStdout = (): string => {
			if (!outputLimited) return chunks.join("");
			return `${head}\n[output truncated]\n${tail}\n[output truncated]`;
		};

		// Drain BOTH pipes from the moment of spawn — never await `exited`
		// first: with backpressure a flooder blocks writing, never exits, and
		// reading after the fact deadlocks. stdout chunks are COLLECTED (a
		// single join at the end — repeated += is quadratic) and bounded; a
		// flooder past the cap is tree-terminated with head/tail diagnostics
		// instead of silently returning truncated data as success. stderr is
		// capped (diagnostics only); stdout is kept in full up to the cap.
		proc.stdout?.on("data", (data: Buffer) => {
			if (outputLimited) return;
			const text = data.toString();
			if (stdoutBytes + text.length > MAX_STDOUT_BYTES) {
				outputLimited = true;
				terminate("output-limit", AGENT_OUTPUT_LIMITED_MESSAGE);
				return;
			}
			chunks.push(text);
			stdoutBytes += text.length;
			if (head.length < OUTPUT_DIAGNOSTIC_BYTES) {
				head += text.slice(0, OUTPUT_DIAGNOSTIC_BYTES - head.length);
			}
			tail = (tail + text).slice(-OUTPUT_DIAGNOSTIC_BYTES);
		});
		proc.stderr?.on("data", (data: Buffer) => {
			if (stderr.length >= MAX_STDERR_DIAGNOSTIC_BYTES) return;
			const text = data.toString();
			stderr += text.slice(0, MAX_STDERR_DIAGNOSTIC_BYTES - stderr.length);
		});

		const terminate = (kind: "abort" | "timeout" | "output-limit", message: string): void => {
			if (settled || terminating) return;
			terminating = { kind, message };
			const pid = proc.pid;
			if (pid === undefined) {
				// Never spawned (a spawn error raced the timer) — settle directly.
				settle({
					success: false,
					stdout: collectedStdout(),
					stderr,
					exitCode: null,
					error: message,
					timedOut: kind === "timeout",
					aborted: kind === "abort",
				});
				return;
			}
			// Fire-and-forget tree kill; the close handler settles as soon as
			// the child is actually gone (the KILL escalation handles leaders
			// that ignore TERM).
			void killProcessTree(pid);
		};

		const onAbort = (): void => terminate("abort", AGENT_ABORTED_MESSAGE);
		signal?.addEventListener("abort", onAbort, { once: true });

		const timeoutId = setTimeout(() => terminate("timeout", AGENT_TIMED_OUT_MESSAGE), timeout);

		proc.on("close", (code) => {
			if (settled) return;
			if (terminating) {
				settle({
					success: false,
					stdout: collectedStdout(),
					stderr,
					exitCode: code,
					error: terminating.message,
					timedOut: terminating.kind === "timeout",
					aborted: terminating.kind === "abort",
				});
				return;
			}
			if (code === 0) {
				settle({ success: true, stdout: collectedStdout(), stderr, exitCode: 0, timedOut: false, aborted: false });
			} else {
				// Exit failure: the caller reports it (and formats the capped
				// stderr); the error field stays clear so timeout/abort and
				// spawn errors remain distinguishable.
				settle({ success: false, stdout: collectedStdout(), stderr, exitCode: code, timedOut: false, aborted: false });
			}
		});

		proc.on("error", (err) => {
			settle({ success: false, stdout: collectedStdout(), stderr, exitCode: null, error: err.message, timedOut: false, aborted: false });
		});
	});
}

export default runAgentCommand;