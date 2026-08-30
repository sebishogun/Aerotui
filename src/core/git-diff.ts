/**
 * Git diff helpers — fetch the working-tree diff and colourise it for NATIVE
 * in-terminal display. Rendering the diff inside AeroTUI (rather than handing the
 * terminal to a subprocess pager) means no alternate-screen handoff and so none
 * of the redraw glitches that came with shelling out to lazygit.
 */
import { spawn, type ChildProcess } from "node:child_process";

/** One colourised diff line for terminal rendering. */
export interface DiffLine {
	text: string;
	fg: string;
}

const DIFF_COLORS = {
	add: "#22dd77", // +added
	del: "#ff6b6b", // -removed
	hunk: "#00d0ff", // @@ -a,b +c,d @@
	file: "#f5d76e", // diff --git, ---/+++ headers, section markers
	meta: "#888888", // index, mode, rename, similarity
	context: "#bbbbbb", // unchanged context
} as const;

/** Colour for a single unified-diff line, by its prefix. */
function diffLineColor(line: string): string {
	// File headers are exactly "--- a/<path>", "+++ b/<path>" and the /dev/null
	// special case (new/deleted files) — the old loose "--- "/"+++ " match also
	// swallowed CONTENT lines whose text began "-- " or "++ " ("--- -- foo"
	// rendered as a yellow header instead of a red deletion).
	if (
		line.startsWith("diff --git") ||
		line.startsWith("--- a/") ||
		line.startsWith("--- /dev/null") ||
		line.startsWith("+++ b/") ||
		line.startsWith("# ")
	)
		return DIFF_COLORS.file;
	if (line.startsWith("@@")) return DIFF_COLORS.hunk;
	if (
		line.startsWith("index ") ||
		line.startsWith("new file") ||
		line.startsWith("deleted file") ||
		line.startsWith("rename ") ||
		line.startsWith("similarity ") ||
		line.startsWith("old mode") ||
		line.startsWith("new mode")
	)
		return DIFF_COLORS.meta;
	// Order matters: the +++/--- file headers are handled above, so a lone
	// +/- here is a real addition/deletion.
	if (line.startsWith("+")) return DIFF_COLORS.add;
	if (line.startsWith("-")) return DIFF_COLORS.del;
	return DIFF_COLORS.context;
}

export interface GitRunResult {
	/** Captured stdout (drained concurrently with the run; cut at maxOutputBytes). */
	stdout: string;
	/** Exit code, or null when the process errored or was killed. */
	status: number | null;
	/** True when the process was SIGKILLed (timeout or abort) before it exited. */
	killed: boolean;
	/** True when stdout was cut at maxOutputBytes. */
	truncated: boolean;
}

export interface GitRunOptions {
	/** Kill the child after this many ms (default 5000). A killed git is a failed git. */
	timeoutMs?: number;
	/** The git binary to spawn (default "git") — injectable for tests. */
	command?: string;
	/** Kill the child as soon as the signal aborts (and resolve with what was captured). */
	signal?: AbortSignal;
	/** Stop buffering stdout beyond this many bytes (default: unbounded). */
	maxOutputBytes?: number;
}

/**
 * Kill the child AND its whole process group: git itself can spawn children
 * (hooks, pagers), and SIGKILLing just the git process leaves them holding the
 * pipes — the 'close' event would then wait for the orphan. Children are
 * spawned detached (own group) so a group kill always reaps everything.
 */
function killChildTree(child: ChildProcess): void {
	if (process.platform !== "linux" && process.platform !== "darwin") {
		child.kill("SIGKILL");
		return;
	}
	try {
		process.kill(-child.pid!, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}

/**
 * Run git asynchronously with a bounded lifetime: stdout is drained
 * concurrently with the run, and a hung git is SIGKILLed after `timeoutMs` (or
 * when `signal` aborts) so no caller (snapshot per turn, diff view) can ever
 * block the event loop on a locked or stalled repo. Always resolves — never
 * throws; killed children resolve with the partial stdout captured so far.
 */
export function runGit(
	args: string[],
	cwd: string,
	options: GitRunOptions = {},
): Promise<GitRunResult> {
	const { timeoutMs = 5000, command = "git", signal, maxOutputBytes } = options;
	return new Promise((resolve) => {
		const finish = (
			stdout: string,
			status: number | null,
			killed: boolean,
			truncated: boolean,
		): void => {
			clearTimeout(timer);
			if (signal) signal.removeEventListener("abort", onAbort);
			resolve({ stdout, status, killed, truncated });
		};
		const onAbort = (): void => {
			if (child) killChildTree(child);
		};
		let child: ChildProcess | null = null;
		const timer = setTimeout(onAbort, timeoutMs);
		if (signal) {
			if (signal.aborted) {
				finish("", null, true, false);
				return;
			}
			signal.addEventListener("abort", onAbort, { once: true });
		}
		try {
			// detached: the child leads its own process group so killChildTree
			// can reap git's own children (hooks) with it.
			child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
		} catch {
			finish("", null, false, false);
			return;
		}
		const stdoutChunks: Buffer[] = [];
		let captured = 0;
		let truncated = false;
		child.stdout?.on("data", (chunk: Buffer) => {
			if (maxOutputBytes !== undefined && captured + chunk.length > maxOutputBytes) {
				const room = maxOutputBytes - captured;
				if (room > 0) stdoutChunks.push(chunk.subarray(0, room));
				captured = maxOutputBytes;
				truncated = true;
				return;
			}
			captured += chunk.length;
			stdoutChunks.push(chunk);
		});
		// stderr is drained (not buffered) so a chatty git can never stall its pipe
		child.stderr?.on("data", () => {});
		child.on("error", () => finish("", null, false, truncated));
		child.on("close", (code, signal2) => {
			// 'close' fires after stdio has closed, so the drain is complete here.
			finish(
				Buffer.concat(stdoutChunks).toString("utf8"),
				code,
				signal2 !== null,
				truncated,
			);
		});
	});
}

/** Colourise unified `git diff` output line-by-line for terminal rendering. */
export function colorizeDiff(diff: string): DiffLine[] {
	const lines = diff.split("\n");
	if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
	return lines.map((text) => ({ text, fg: diffLineColor(text) }));
}

const MAX_UNTRACKED_DIFFS = 100;
const DEFAULT_GIT_DIFF_BUDGET_MS = 15_000;
const DEFAULT_GIT_DIFF_CONCURRENCY = 8;
const DEFAULT_GIT_DIFF_MAX_OUTPUT = 32 * 1024 * 1024;
const DEFAULT_GIT_DIFF_PER_COMMAND_MAX = 8 * 1024 * 1024;

export interface GitDiffOptions {
	/** Total wall-clock budget for the WHOLE diff (tracked + untracked). On
	 *  expiry, in-flight git is killed, no new work launches, and the completed
	 *  part is returned with an explicit truncation marker (default 15000ms). */
	timeoutMs?: number;
	/** Cancel the whole diff — same semantics as the budget. */
	signal?: AbortSignal;
	/** Max concurrent untracked per-file diffs (default 8). */
	concurrency?: number;
	/** Aggregate output cap for the returned diff (default 32 MiB); on overflow
	 *  the remaining work is cancelled and a truncation marker is appended. */
	maxOutputBytes?: number;
	/** Per-command stdout cap (default 8 MiB) — a single huge diff is cut with
	 *  a per-file marker, never buffered unboundedly. */
	perCommandMaxBytes?: number;
	/** The git binary to spawn (default "git") — injectable for tests. */
	command?: string;
}

/**
 * Working-tree diff for `cwd` — staged then unstaged, each under a section
 * marker. `--no-color` because we colourise ourselves. Returns "" on failure or
 * when there is nothing to show.
 *
 * The whole run is bounded by a TOTAL wall-clock budget (or the caller's
 * AbortSignal): untracked per-file diffs run at small bounded concurrency
 * (default 8), output is assembled in deterministic input order regardless of
 * completion order, nothing new launches after cancel/deadline, in-flight git
 * processes are killed and reaped, and a partial result carries an explicit
 * truncation marker — a stalled repo degrades to a useful partial diff instead
 * of freezing the UI or waiting out 100× a per-command timeout.
 */
export async function getGitDiff(cwd: string, options: GitDiffOptions = {}): Promise<string> {
	const budgetMs = options.timeoutMs ?? DEFAULT_GIT_DIFF_BUDGET_MS;
	const maxConcurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_GIT_DIFF_CONCURRENCY));
	const aggregateCap = options.maxOutputBytes ?? DEFAULT_GIT_DIFF_MAX_OUTPUT;
	const perCommandCap = options.perCommandMaxBytes ?? DEFAULT_GIT_DIFF_PER_COMMAND_MAX;
	const command = options.command ?? "git";

	// The deadline, the caller's signal, and the aggregate output cap all abort
	// the SAME internal controller — so the reason is recorded at the abort
	// site (first-wins) instead of being inferred from signal state, which
	// mislabeled the output-cap abort as a timeout.
	const controller = new AbortController();
	let abortReason: "cancelled" | "timeout" | "output-cap" | null = null;
	const abortWith = (reason: "cancelled" | "timeout" | "output-cap"): void => {
		if (abortReason === null) abortReason = reason;
		controller.abort();
	};
	const deadline = setTimeout(() => abortWith("timeout"), budgetMs);
	const forwardAbort = (): void => abortWith("cancelled");
	if (options.signal) {
		if (options.signal.aborted) abortWith("cancelled");
		else options.signal.addEventListener("abort", forwardAbort, { once: true });
	}
	const startedAt = Date.now();
	try {
		return await runDiff(cwd, {
			controller,
			abortWith,
			getAbortReason: () => abortReason,
			command,
			maxConcurrency,
			aggregateCap,
			perCommandCap,
		});
	} finally {
		clearTimeout(deadline);
		options.signal?.removeEventListener("abort", forwardAbort);
	}
}

async function runDiff(
	cwd: string,
	cfg: {
		controller: AbortController;
		abortWith: (reason: "cancelled" | "timeout" | "output-cap") => void;
		getAbortReason: () => "cancelled" | "timeout" | "output-cap" | null;
		command: string;
		maxConcurrency: number;
		aggregateCap: number;
		perCommandCap: number;
	},
): Promise<string> {
	const { controller, abortWith, getAbortReason, command, maxConcurrency, aggregateCap, perCommandCap } = cfg;
	const startedAt = Date.now();
	const runBase: GitRunOptions = { command, signal: controller.signal, maxOutputBytes: perCommandCap };

	const [staged, unstaged, untracked] = await Promise.all([
		runGit(["diff", "--cached", "--no-color"], cwd, runBase),
		runGit(["diff", "--no-color"], cwd, runBase),
		runGit(["ls-files", "--others", "--exclude-standard"], cwd, runBase),
	]);
	let interrupted = staged.killed || unstaged.killed || untracked.killed;

	const parts: string[] = [];
	let totalBytes = 0;
	const pushPart = (p: string): void => {
		parts.push(p);
		totalBytes += p.length;
	};
	const pushSection = (header: string, body: string): void => {
		if (!body.trim()) return;
		pushPart(header);
		pushPart(body.trimEnd());
		pushPart("");
	};

	pushSection("# ─── staged ───", staged.stdout);
	pushSection("# ─── unstaged ───", unstaged.stdout);

	const untrackedFiles = untracked.stdout.trim()
		? untracked.stdout.trim().split("\n")
		: [];
	// Cap the per-file diff pass — a workspace with hundreds of new files would
	// otherwise spawn one `git diff --no-index` per file. Beyond the cap, list
	// names only.
	const shown = untrackedFiles.slice(0, MAX_UNTRACKED_DIFFS);
	let done = 0;
	if (untrackedFiles.length) {
		pushPart("# ─── untracked (new files — not yet staged) ───");

		// Bounded-concurrency pool over the file list; results land in SLOTS so
		// the output is deterministic input order, not completion order. The
		// aggregate output cap aborts the controller (kills in-flight children,
		// stops new launches); killed commands fall back to a name-only line.
		const results: Array<string | null> = new Array(shown.length).fill(null);
		const perFileTruncated: boolean[] = new Array(shown.length).fill(false);
		let next = 0;
		let completedBytes = 0;
		const pool = Math.min(maxConcurrency, shown.length);
		const workers = Array.from({ length: pool }, async () => {
			for (;;) {
				if (controller.signal.aborted || completedBytes >= aggregateCap) return;
				const i = next++;
				if (i >= shown.length) return;
				const d = await runGit(
					["diff", "--no-index", "--no-color", "--", "/dev/null", shown[i]!],
					cwd,
					runBase,
				);
				if (d.killed) interrupted = true;
				results[i] = d.stdout.trim() ? d.stdout.trimEnd() : `+ ${shown[i]}`;
				if (d.truncated) perFileTruncated[i] = true;
				completedBytes += results[i]!.length;
				if (completedBytes >= aggregateCap) abortWith("output-cap");
			}
		});
		await Promise.all(workers);

		for (let i = 0; i < shown.length; i++) {
			const r = results[i];
			if (r === null) break; // never launched — cancelled before it started
			if (totalBytes >= aggregateCap) break; // aggregate cap — stop appending
			if (perFileTruncated[i]) {
				pushPart(`# ⚠ ${shown[i]}: diff exceeds ${perCommandCap} bytes — shown truncated`);
			}
			pushPart(r);
			pushPart("");
			done++;
		}
		if (untrackedFiles.length > shown.length) {
			pushPart(`+ … and ${untrackedFiles.length - shown.length} more untracked files (list only)`);
		}
	}

	const overCap = untrackedFiles.length > 0 && totalBytes >= aggregateCap;
	const abortReason = getAbortReason();
	if (abortReason !== null || interrupted || overCap) {
		// abortReason is recorded at the abort site (first-wins), so the cap,
		// the deadline and the caller cancel keep their own labels even though
		// they share the internal controller.
		const reason =
			abortReason === "cancelled"
				? "cancelled"
				: abortReason === "timeout"
					? `timeout after ${Math.round(Date.now() - startedAt)}ms`
					: abortReason === "output-cap" || overCap
						? `output exceeds ${aggregateCap} bytes`
						: "git commands interrupted";
		pushPart(
			`# ⚠ diff truncated — ${reason}${shown.length > 0 ? ` (${done}/${shown.length} untracked files shown)` : ""}`,
		);
	}
	return parts.join("\n").trimEnd();
}
