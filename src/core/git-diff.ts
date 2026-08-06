/**
 * Git diff helpers — fetch the working-tree diff and colourise it for NATIVE
 * in-terminal display. Rendering the diff inside AeroTUI (rather than handing the
 * terminal to a subprocess pager) means no alternate-screen handoff and so none
 * of the redraw glitches that came with shelling out to lazygit.
 */
import { spawnSync } from "node:child_process";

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

/** Colourise unified `git diff` output line-by-line for terminal rendering. */
export function colorizeDiff(diff: string): DiffLine[] {
	const lines = diff.split("\n");
	if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
	return lines.map((text) => ({ text, fg: diffLineColor(text) }));
}

/**
 * Working-tree diff for `cwd` — staged then unstaged, each under a section
 * marker. `--no-color` because we colourise ourselves. Returns "" on failure or
 * when there is nothing to show.
 */
export function getGitDiff(cwd: string): string {
	try {
		const opts = { cwd, encoding: "utf8" as const, maxBuffer: 16 * 1024 * 1024 };
		const staged = spawnSync("git", ["diff", "--cached", "--no-color"], opts);
		const unstaged = spawnSync("git", ["diff", "--no-color"], opts);
		// Untracked files don't appear in `git diff` — list them explicitly, else a
		// tree with only new files looks empty ("d shows nothing"). Names only, so
		// binary/large untracked files aren't dumped into the view.
		const untracked = spawnSync(
			"git",
			["ls-files", "--others", "--exclude-standard"],
			opts,
		);
		const parts: string[] = [];
		if (staged.stdout?.trim()) parts.push("# ─── staged ───", staged.stdout.trimEnd(), "");
		if (unstaged.stdout?.trim()) parts.push("# ─── unstaged ───", unstaged.stdout.trimEnd(), "");
		const untrackedFiles = untracked.stdout?.trim()
			? untracked.stdout.trim().split("\n")
			: [];
		// Cap the per-file diff pass — a workspace with hundreds of new files
		// spawned one `git diff --no-index` per file synchronously, freezing the
		// TUI for seconds. Beyond the cap, list names only.
		const MAX_UNTRACKED_DIFFS = 100;
		const shown = untrackedFiles.slice(0, MAX_UNTRACKED_DIFFS);
		if (untrackedFiles.length) {
			parts.push("# ─── untracked (new files — not yet staged) ───");
			for (const f of shown) {
				// --no-index exits 1 when the files differ (always, vs /dev/null),
				// so read stdout regardless of exit status; fall back to the name.
				const d = spawnSync(
					"git",
					["diff", "--no-index", "--no-color", "--", "/dev/null", f],
					opts,
				);
				if (d.stdout?.trim()) parts.push(d.stdout.trimEnd(), "");
				else parts.push(`+ ${f}`);
			}
			if (untrackedFiles.length > shown.length) {
				parts.push(`+ … and ${untrackedFiles.length - shown.length} more untracked files (list only)`);
			}
		}
		return parts.join("\n").trimEnd();
	} catch {
		return "";
	}
}
