/**
 * Git Tab - native in-terminal diff + git status (+ optional hunk reviewer)
 *
 * Features:
 * - View the working-tree diff natively, in-terminal (no subprocess handoff)
 * - Launch hunk (review-first diff viewer, same OpenTUI stack) when installed
 * - Show git status, initialize a repo, quick git actions
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TextAttributes } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { type DiffLine, colorizeDiff, getGitDiff } from "../../core/git-diff";
import { setError, setGitDiffOpen, setStatusMessage, state } from "../stores/appStore";
import { isTutorialActive } from "../../tutorials/store";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { themedScrollbarOptions } from "../components/ui";

// =============================================================================
// Types
// =============================================================================

interface GitStatus {
	isRepo: boolean;
	branch: string;
	ahead: number;
	behind: number;
	staged: string[];
	modified: string[];
	untracked: string[];
	/** Files with unmerged (conflicted) index entries — `UU`, `AA`, `AU`, … */
	conflicts: string[];
	hasChanges: boolean;
}

// =============================================================================
// Git Utilities
// =============================================================================

function getGitStatus(workspacePath: string): GitStatus {
	const defaultStatus: GitStatus = {
		isRepo: false,
		branch: "",
		ahead: 0,
		behind: 0,
		staged: [],
		modified: [],
		untracked: [],
		conflicts: [],
		hasChanges: false,
	};

	// A repo is a repo whether we're in a subdirectory or a linked worktree —
	// `existsSync(cwd/.git)` was false for both, misdiagnosing them as "not a
	// repo" (and `i` then created a NESTED repo). Ask git instead.
	try {
		const inside = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
			cwd: workspacePath,
		});
		if (inside.status !== 0 || inside.stdout?.toString().trim() !== "true") {
			return defaultStatus;
		}
	} catch {
		/* git not installed — ENOENT — distinguishable from "not a repo" below */
		return defaultStatus;
	}

	try {
		// Get branch name
		const branchResult = spawnSync("git", ["branch", "--show-current"], {
			cwd: workspacePath,
		});
		const branch = branchResult.stdout?.toString().trim() || "HEAD";

		// Get status
		const statusResult = spawnSync("git", ["status", "--porcelain", "-b"], {
			cwd: workspacePath,
		});
		const statusLines =
			statusResult.stdout?.toString().trim().split("\n") || [];

		const staged: string[] = [];
		const modified: string[] = [];
		const untracked: string[] = [];
		const conflicts: string[] = [];
		let ahead = 0;
		let behind = 0;

		for (const line of statusLines) {
			if (line.startsWith("##")) {
				// Parse branch info for ahead/behind. Match each independently — a
				// behind-only branch prints "[behind 2]" with no "ahead", which the old
				// combined regex (ahead required first) read as 0 behind.
				const aheadMatch = line.match(/ahead (\d+)/);
				const behindMatch = line.match(/behind (\d+)/);
				ahead = aheadMatch ? Number.parseInt(aheadMatch[1]) || 0 : 0;
				behind = behindMatch ? Number.parseInt(behindMatch[1]) || 0 : 0;
				continue;
			}

			const status = line.substring(0, 2);
			let file = line.substring(3);

			// Handle renamed/copied files which have "old -> new" format
			if ((status[0] === "R" || status[0] === "C") && file.includes(" -> ")) {
				file = file.split(" -> ")[1]; // Use the new filename
			}

			// Index (staged) status codes: M, A, D, R, C, T
			if (
				status[0] !== " " &&
				status[0] !== "?" &&
				"MADRCT".includes(status[0])
			) {
				staged.push(file);
			}
			// Work tree (unstaged) status codes: M, D, T
			if ("MDT".includes(status[1])) {
				modified.push(file);
			}
			// Untracked files
			if (status[0] === "?") {
				untracked.push(file);
			}
			// Merge conflicts: `UU` (both modified), `AA`, `AU`, `UA`, `DU`, `UD` —
			// U is in NONE of the buckets above, so a conflicted file used to fall
			// through ALL of them and the tab reported "Working tree clean"
			// mid-conflict (while `d` showed the <<<<<<< markers).
			if (status[0] === "U" || status[1] === "U") {
				conflicts.push(file);
			}
		}

		return {
			isRepo: true,
			branch,
			ahead,
			behind,
			staged,
			modified,
			untracked,
			conflicts,
			hasChanges:
				staged.length > 0 ||
				modified.length > 0 ||
				untracked.length > 0 ||
				conflicts.length > 0,
		};
	} catch {
		/* git commands failed (not a repo, git not installed, etc.) — return default empty status */
		return defaultStatus;
	}
}

function initGitRepo(workspacePath: string): boolean {
	try {
		const result = spawnSync("git", ["init"], { cwd: workspacePath });
		return result.status === 0;
	} catch {
		/* git init failed — likely permissions issue or invalid path */
		return false;
	}
}

let isHunkRunning = false;

function launchHunk(
	workspacePath: string,
	renderer: ReturnType<typeof useRenderer>,
	onReturn?: () => void,
): void {
	// Prevent multiple launches
	if (isHunkRunning) return;
	isHunkRunning = true;
	
	// Suspend the renderer - this exits alternate screen and pauses stdin
	renderer.suspend();
	
	// Clear screen before launching hunk
	// Terminal background is already set to #0a0a1a globally on AeroTUI startup
	process.stdout.write("\x1b[2J\x1b[H");
	
	// Spawn hunk - it will inherit the terminal's background color
	const hunk = spawn("hunk", ["diff"], {
		cwd: workspacePath,
		stdio: "inherit",
		env: {
			...process.env,
			TERM: process.env.TERM || "xterm-256color",
		},
	});

	let restored = false;
	const restoreTUI = (code: number | null, signal: NodeJS.Signals | null) => {
		if (restored) return;
		restored = true;
		isHunkRunning = false;

		// hunk is itself a full-screen TUI. On an abnormal death — the hunkdiff
		// prebuilt has crashed with SIGILL/SIGSEGV inside its own diff renderer on
		// some machines — it dies WITHOUT restoring the terminal, leaving mouse
		// tracking, bracketed paste and a hidden cursor set on the primary buffer.
		// Reset those defensively before we re-enter our own alt screen, else the
		// resumed TUI takes garbled input and looks like "the app crashed".
		process.stdout.write(
			"\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l" + // mouse tracking off
				"\x1b[?2004l" + // bracketed paste off
				"\x1b[?25h" + // cursor visible
				"\x1b[0m", // reset SGR attributes
		);

		// Resume re-enters alternate screen and restarts rendering
		renderer.resume();

		// Emit resize to force full re-render of all components
		setTimeout(() => {
			renderer.emit("resize", renderer.width, renderer.height);
			// Tell the user WHAT happened instead of silently dropping them back —
			// a signal death (or non-zero exit) means hunk crashed, not that they
			// quit it. Point them at the always-available native diff (d).
			if (signal) {
				setError(
					`hunk crashed (${signal}) — the hunkdiff prebuilt binary is faulty ` +
						`on this machine. Use the native diff (press d); to retry hunk, reinstall: npm i -g hunkdiff`,
				);
			} else if (code != null && code !== 0) {
				setError(`hunk exited with code ${code}. Use the native diff (press d).`);
			}
			if (onReturn) {
				onReturn();
			}
		}, 50);
	};

	hunk.on("exit", (code, signal) => restoreTUI(code, signal));
	hunk.on("close", (code, signal) => restoreTUI(code, signal));
	hunk.on("error", (err) => {
		restored = true;
		isHunkRunning = false;
		process.stdout.write("\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m");
		renderer.resume();
		setTimeout(() => {
			renderer.emit("resize", renderer.width, renderer.height);
			setError(`Failed to launch hunk: ${err.message} (npm i -g hunkdiff)`);
		}, 50);
	});
}

function checkHunkInstalled(): boolean {
	// Cross-platform PATH lookup (resolves hunk.exe on Windows too); the Unix-only
	// `which` would always miss on Windows.
	try {
		return Bun.which("hunk") !== null;
	} catch {
		return false;
	}
}

/** Set hunk as this repo's git pager (`git config core.pager "hunk pager"`). */
function setHunkPager(workspacePath: string): boolean {
	try {
		return (
			spawnSync("git", ["config", "core.pager", "hunk pager"], {
				cwd: workspacePath,
			}).status === 0
		);
	} catch {
		/* git config failed — not a repo, or git missing */
		return false;
	}
}

// =============================================================================
// Git Status Panel (Left)
// =============================================================================

function GitStatusPanel(props: {
	status: GitStatus;
	onRefresh: () => void;
}) {
	// `r` is handled by the tab's main handler (refreshes unconditionally) — a
	// second handler here fired alongside it whenever the browser was focused,
	// running the status spawn twice per keypress.
	return (
		<box padding={1} flexDirection="column" height="100%">
			<text flexShrink={0} fg="#ff8800" attributes={TextAttributes.BOLD}>
				Git Status
			</text>
			<box height={1} flexShrink={0} />

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ flexDirection: "column", paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
			<Show
				when={props.status.isRepo}
				fallback={
					<box flexDirection="column" flexShrink={0}>
						<text fg="#ff6666">Not a git repo</text>
						<box height={1} />
						<text fg="#666666">Press [i] to</text>
						<text fg="#666666">initialize git</text>
					</box>
				}
			>
				{/* Branch info */}
				<text flexShrink={0} fg="#00ff88">Branch: {props.status.branch}</text>

				<Show when={props.status.ahead > 0 || props.status.behind > 0}>
					{/* separate spans — the old single-string "+3-2" read as one
					    (negative) number to a novice */}
					<box flexDirection="row" flexShrink={0}>
						<Show when={props.status.ahead > 0}>
							<text fg="#00ff88">{` +${props.status.ahead} ahead`}</text>
						</Show>
						<Show when={props.status.behind > 0}>
							<text fg="#ff8800">{` -${props.status.behind} behind`}</text>
						</Show>
					</box>
				</Show>

				<box height={1} flexShrink={0} />

				{/* File counts */}
				<text flexShrink={0} fg="#888888">Changes:</text>
				<text flexShrink={0} fg={props.status.staged.length > 0 ? "#00ff88" : "#555555"}>
					{"  "}Staged: {props.status.staged.length}
				</text>
				<text flexShrink={0} fg={props.status.modified.length > 0 ? "#ffff00" : "#555555"}>
					{"  "}Modified: {props.status.modified.length}
				</text>
				<text flexShrink={0} fg={props.status.untracked.length > 0 ? "#ff8800" : "#555555"}>
					{"  "}Untracked: {props.status.untracked.length}
				</text>
				<Show when={props.status.conflicts.length > 0}>
					<text flexShrink={0} fg="#ff4444" attributes={TextAttributes.BOLD}>
						{"  "}CONFLICTS: {props.status.conflicts.length}
					</text>
				</Show>
			</Show>

			<box height={1} flexShrink={0} />
			{/* Beginner legend — nothing on the tab explained the buckets before. */}
			<text flexShrink={0} fg="#666666">Staged = ready to commit · Modified = changed, not staged</text>
			<text flexShrink={0} fg="#666666">Untracked = new files · Conflicted = merge conflict (fix + git add)</text>
			<text flexShrink={0} fg="#555555">[r] Refresh · [?] keys · [:guide] git guide · [:learn git-manual]</text>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Git Main Panel (Center)
// =============================================================================

function GitMainPanel(props: {
	status: GitStatus;
	hunkInstalled: boolean;
	workspacePath: string;
	onLaunchHunk: () => void;
	onInitRepo: () => void;
}) {
	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#ff8800" attributes={TextAttributes.BOLD}>
					Version Control
				</text>
				<box height={1} />
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
			<Show
				when={props.status.isRepo}
				fallback={
					<box flexDirection="column">
						<text fg="#888888">This workspace is not a git repository.</text>
						<box height={2} />
						<text fg="#666666">Initialize git to:</text>
						<text fg="#555555">- Track airfoil versions</text>
						<text fg="#555555">- Commit analysis results</text>
						<text fg="#555555">- Collaborate with team</text>
						<text fg="#555555">- Rollback changes</text>
						<box height={2} />
						<text fg="#00ff88">[i] Initialize git repository</text>
					</box>
				}
			>
				{/* Recent changes summary */}
				<Show when={props.status.hasChanges}>
					<text fg="#ffff00">You have uncommitted changes</text>
					<box height={1} />

					<Show when={props.status.staged.length > 0}>
						<text fg="#00ff88">Staged:</text>
						<For each={props.status.staged.slice(0, 5)}>
							{(file) => (
								<text fg="#00ff88">
									{"  "}+ {file}
								</text>
							)}
						</For>
						<Show when={props.status.staged.length > 5}>
							<text fg="#00ff88">
								{"  "}... and {props.status.staged.length - 5} more
							</text>
						</Show>
						<box height={1} />
					</Show>

					<Show when={props.status.modified.length > 0}>
						<text fg="#ffff00">Modified:</text>
						<For each={props.status.modified.slice(0, 5)}>
							{(file) => (
								<text fg="#ffff00">
									{"  "}M {file}
								</text>
							)}
						</For>
						<Show when={props.status.modified.length > 5}>
							<text fg="#ffff00">
								{"  "}... and {props.status.modified.length - 5} more
							</text>
						</Show>
						<box height={1} />
					</Show>

					<Show when={props.status.untracked.length > 0}>
						<text fg="#ff8800">Untracked:</text>
						<For each={props.status.untracked.slice(0, 5)}>
							{(file) => (
								<text fg="#ff8800">
									{"  "}? {file}
								</text>
							)}
						</For>
						<Show when={props.status.untracked.length > 5}>
							<text fg="#ff8800">
								{"  "}... and {props.status.untracked.length - 5} more
							</text>
						</Show>
					</Show>

					{/* Merge conflicts — the one state a beginner most needs surfaced;
					    before the conflicts bucket, `UU` fell through every list and
					    the tab said "Working tree clean" mid-conflict. */}
					<Show when={props.status.conflicts.length > 0}>
						<text fg="#ff4444" attributes={TextAttributes.BOLD}>
							CONFLICTED — fix, then git add:
						</text>
						<For each={props.status.conflicts.slice(0, 5)}>
							{(file) => (
								<text fg="#ff4444">
									{"  "}!! {file}
								</text>
							)}
						</For>
						<Show when={props.status.conflicts.length > 5}>
							<text fg="#ff4444">
								{"  "}... and {props.status.conflicts.length - 5} more
							</text>
						</Show>
					</Show>
				</Show>

				<Show when={!props.status.hasChanges}>
					<text fg="#00ff88">Working tree clean</text>
					<text fg="#888888">No uncommitted changes</text>
				</Show>

				<box height={1} />

				{/* Native in-terminal diff — the primary review path, no install */}
				<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
					[d] View diff (in terminal)
				</text>
				<text fg="#666666">Colourised working-tree diff — never leaves AeroTUI</text>
				<box height={1} />

				{/* Hunk launcher (optional richer review) */}
				<text fg="#666666">-------------------</text>
				<Show
					when={props.hunkInstalled}
					fallback={
						<box flexDirection="column">
							<text fg="#ff6666">hunk not installed</text>
							<text fg="#555555">Install: npm i -g hunkdiff</text>
							<text fg="#555555"> or: brew install modem-dev/tap/hunk</text>
						</box>
					}
				>
					<text fg="#00aaff" attributes={TextAttributes.BOLD}>
						[g] Launch hunk
					</text>
					<text fg="#666666">Review-first diff viewer (same OpenTUI stack)</text>
				</Show>
			</Show>
				</box>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Git Actions Panel (Right)
// =============================================================================

function GitActionsPanel(props: {
	status: GitStatus;
	hunkInstalled: boolean;
}) {
	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#ff8800" attributes={TextAttributes.BOLD}>
					Quick Actions
				</text>
				<box height={1} />
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
			<Show
				when={props.status.isRepo}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">[i] Init repository</text>
					</box>
				}
			>
				<Show when={props.hunkInstalled}>
					<text fg="#00ff88">[g] Launch hunk</text>
					<box height={1} />
				</Show>

				<text fg="#888888">In hunk:</text>
				<text fg="#666666"> space - stage/unstage</text>
				<text fg="#666666"> c - commit</text>
				<text fg="#666666"> p - push</text>
				<text fg="#666666"> P - pull</text>
				<text fg="#666666"> b - branches</text>
				<text fg="#666666"> ? - help</text>
				<text fg="#666666"> q - quit</text>

				<box height={1} />

				<text fg="#555555">-------------------</text>
				<text fg="#888888">Workspace:</text>
				<text fg="#666666">{props.status.branch}</text>
			</Show>
				</box>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Main Git Tab Export
// =============================================================================

// =============================================================================
// Native in-terminal diff view (no subprocess — never leave the terminal)
// =============================================================================

function GitDiffView(props: { lines: DiffLine[] }) {
	return (
		<box height="100%" padding={1} flexDirection="column">
			{/* Header in its own non-shrinking column — without flexShrink={0} the
			    flexGrow scrollbox below squeezes these two rows onto one, so the
			    orange title bled through the grey subtitle (the k/g/i artifact). */}
			<box flexShrink={0} flexDirection="column">
				<text fg="#ff8800" attributes={TextAttributes.BOLD}>
					Working-tree diff
				</text>
				<text fg="#555555">
					j/k · ↑/↓ · space/PgDn · g/G scroll · Esc/q/d close · {props.lines.length} lines
				</text>
				<box height={1} />
			</box>
			<scrollbox
				id="git-diff-scroll"
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<For each={props.lines}>
					{(line) => <text fg={line.fg}>{line.text || " "}</text>}
				</For>
			</scrollbox>
		</box>
	);
}

export function GitTab() {
	const renderer = useRenderer();
	const [status, setStatus] = createSignal<GitStatus>({
		isRepo: false,
		branch: "",
		ahead: 0,
		behind: 0,
		staged: [],
		modified: [],
		untracked: [],
		conflicts: [],
		hasChanges: false,
	});
	const [hunkInstalled, setHunkInstalled] = createSignal(false);
	const [diff, setDiff] = createSignal<DiffLine[] | null>(null);
	// Cancellation for the in-flight native diff: aborted when the view closes,
	// a newer request supersedes it, or the tab unmounts — the async diff work
	// never outlives the view that asked for it.
	let diffRequestAbort: AbortController | null = null;
	onCleanup(() => diffRequestAbort?.abort());

	// Get workspace path - default to current directory
	const workspacePath = process.cwd();

	const refreshStatus = () => {
		setStatus(getGitStatus(workspacePath));
		setStatusMessage("Git status refreshed");
	};

	// Find the live diff scrollbox renderable so the keyboard can drive it (the
	// scrollbox only scrolls itself on mouse wheel otherwise). scrollTop is in
	// rows; the setter clamps to the content, so we don't have to.
	const diffScrollBox = (): { scrollTop: number; scrollHeight: number } | null =>
		(renderer.root.findDescendantById("git-diff-scroll") as unknown as {
			scrollTop: number;
			scrollHeight: number;
		} | null) ?? null;

	const scrollDiff = (rows: number): void => {
		const sb = diffScrollBox();
		if (sb) sb.scrollTop = Math.max(0, sb.scrollTop + rows);
	};

	const scrollDiffTo = (row: number): void => {
		const sb = diffScrollBox();
		if (sb) sb.scrollTop = row === Number.POSITIVE_INFINITY ? sb.scrollHeight : Math.max(0, row);
	};

	onMount(() => {
		setHunkInstalled(checkHunkInstalled());
		refreshStatus();
	});

	// Global keyboard handler for Git tab
	useGuardedKeyboard("base", (key) => {

		if (state.activeTab !== "git") return;

		// When the native diff is open, the keys drive its scroller — so a long
		// diff is actually readable (before this, `d` showed only the first
		// screenful and j/k/arrows did nothing, which read as "diff is broken").
		if (diff() || state.gitDiffOpen) {
			const PAGE = 15;
			switch (key.name) {
				case "escape":
				case "d":
				case "q": // q must CLOSE the diff — not quit the whole app
					diffRequestAbort?.abort();
					diffRequestAbort = null;
					setDiff(null);
					setGitDiffOpen(false);
					setStatusMessage("Closed diff");
					return;
				case "j":
				case "down":
					scrollDiff(3);
					return;
				case "k":
				case "up":
					scrollDiff(-3);
					return;
				case "space":
				case "pagedown":
					scrollDiff(PAGE);
					return;
				case "pageup":
					scrollDiff(-PAGE);
					return;
				case "g":
					// Shift+letter arrives as lowercase + shift, so G == bottom, g == top.
					scrollDiffTo(key.shift ? Number.POSITIVE_INFINITY : 0);
					return;
				case "r": {
					diffRequestAbort?.abort();
					const controller = new AbortController();
					diffRequestAbort = controller;
					void (async () => {
						const out = await getGitDiff(workspacePath, { signal: controller.signal });
						if (controller.signal.aborted) return; // superseded by a newer request
						setDiff(colorizeDiff(out || "# Working tree clean — nothing to diff"));
					})();
					return;
				}
				default:
					return; // swallow other keys while viewing the diff
			}
		}

		switch (key.name) {
			case "g":
				if (status().isRepo && hunkInstalled()) {
					setStatusMessage("Launching hunk...");
					launchHunk(workspacePath, renderer, () => {
						// Refresh git status when returning from hunk
						refreshStatus();
						setStatusMessage("Returned from hunk");
					});
				} else if (!hunkInstalled()) {
					setError("hunk is not installed");
				} else {
					setError("Initialize git repository first");
				}
				break;

			case "i":
				if (!status().isRepo) {
					if (initGitRepo(workspacePath)) {
						setStatusMessage("Git repository initialized");
						refreshStatus();
					} else {
						setError("Failed to initialize git repository");
					}
				}
				break;

			case "r":
				refreshStatus();
				break;

			case "d":
				// Native in-terminal diff — no subprocess, no screen handoff. Always
				// open the view so `d` visibly responds even on a clean tree (else it
				// looks like nothing happened).
				if (status().isRepo) {
					diffRequestAbort?.abort();
					const controller = new AbortController();
					diffRequestAbort = controller;
					setGitDiffOpen(true);
					setStatusMessage("Diff — loading…");
					void (async () => {
						const out = await getGitDiff(workspacePath, { signal: controller.signal });
						if (controller.signal.aborted) return; // closed or superseded while loading
						setDiff(colorizeDiff(out || "# Working tree clean — nothing to diff"));
						setStatusMessage(out ? "Diff — Esc to close" : "Working tree clean");
					})();
				} else {
					setError("Initialize git repository first");
				}
				break;

			case "p":
				// Set hunk as this repo's git pager (git diff/log/show → hunk).
				if (!status().isRepo) {
					setError("Initialize git repository first");
				} else if (!hunkInstalled()) {
					setError("hunk is not installed (npm i -g hunkdiff)");
				} else if (setHunkPager(workspacePath)) {
					setStatusMessage('git pager set to "hunk pager" for this repo');
				} else {
					setError("Failed to set git pager");
				}
				break;
			// Esc/scroll while the diff is open is handled by the diff branch above.
		}
	});

	return {
		browser: <GitStatusPanel status={status()} onRefresh={refreshStatus} />,
		main: (
			<Show
				when={diff()}
				fallback={
					<GitMainPanel
						status={status()}
						hunkInstalled={hunkInstalled()}
						workspacePath={workspacePath}
						onLaunchHunk={() =>
							launchHunk(workspacePath, renderer, () => {
								refreshStatus();
								setStatusMessage("Returned from hunk");
							})
						}
						onInitRepo={() => {
							if (initGitRepo(workspacePath)) {
								setStatusMessage("Git repository initialized");
								refreshStatus();
							}
						}}
					/>
				}
			>
				<GitDiffView lines={diff() ?? []} />
			</Show>
		),
		results: (
			<GitActionsPanel
				status={status()}
				hunkInstalled={hunkInstalled()}
			/>
		),
	};
}
