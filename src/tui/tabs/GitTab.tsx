/**
 * Git Tab - Lazygit integration and git status
 *
 * Features:
 * - Launch lazygit subprocess
 * - Show git status
 * - Initialize git repo
 * - Quick git actions
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/solid";
import { For, Show, createSignal, onMount } from "solid-js";
import { setError, setStatusMessage, state } from "../stores/appStore";
import { isTutorialActive } from "../../tutorials/store";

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
		hasChanges: false,
	};

	// Check if .git exists
	if (!existsSync(join(workspacePath, ".git"))) {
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
		let ahead = 0;
		let behind = 0;

		for (const line of statusLines) {
			if (line.startsWith("##")) {
				// Parse branch info for ahead/behind
				const match = line.match(/\[ahead (\d+)(?:, behind (\d+))?\]/);
				if (match) {
					ahead = Number.parseInt(match[1]) || 0;
					behind = Number.parseInt(match[2]) || 0;
				}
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
		}

		return {
			isRepo: true,
			branch,
			ahead,
			behind,
			staged,
			modified,
			untracked,
			hasChanges:
				staged.length > 0 || modified.length > 0 || untracked.length > 0,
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

let isLazygitRunning = false;

function launchLazygit(
	workspacePath: string,
	renderer: ReturnType<typeof useRenderer>,
	onReturn?: () => void,
): void {
	// Prevent multiple launches
	if (isLazygitRunning) return;
	isLazygitRunning = true;
	
	// Suspend the renderer - this exits alternate screen and pauses stdin
	renderer.suspend();
	
	// Clear screen before launching lazygit
	// Terminal background is already set to #0a0a1a globally on AeroTUI startup
	process.stdout.write("\x1b[2J\x1b[H");
	
	// Spawn lazygit - it will inherit the terminal's background color
	const lazygit = spawn("lazygit", [], {
		cwd: workspacePath,
		stdio: "inherit",
		env: {
			...process.env,
			TERM: process.env.TERM || "xterm-256color",
		},
	});

	let restored = false;
	const restoreTUI = () => {
		if (restored) return;
		restored = true;
		isLazygitRunning = false;
		
		// Resume re-enters alternate screen and restarts rendering
		renderer.resume();
		
		// Emit resize to force full re-render of all components
		setTimeout(() => {
			renderer.emit("resize", renderer.width, renderer.height);
			if (onReturn) {
				onReturn();
			}
		}, 50);
	};

	lazygit.on("exit", restoreTUI);
	lazygit.on("close", restoreTUI);
	lazygit.on("error", (err) => {
		restored = true;
		isLazygitRunning = false;
		renderer.resume();
		setTimeout(() => {
			renderer.emit("resize", renderer.width, renderer.height);
			setError(`Failed to launch lazygit: ${err.message}`);
		}, 50);
	});
}

function checkLazygitInstalled(): boolean {
	try {
		const result = spawnSync("which", ["lazygit"]);
		return result.status === 0;
	} catch {
		/* `which lazygit` command failed — treat as not installed */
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
	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;

		if (state.focusedPanel !== "browser" || state.activeTab !== "git") return;

		if (key.name === "r") {
			props.onRefresh();
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#ff8800" attributes={TextAttributes.BOLD}>
				Git Status
			</text>
			<box height={1} />

			<Show
				when={props.status.isRepo}
				fallback={
					<box flexDirection="column">
						<text fg="#ff6666">Not a git repo</text>
						<box height={1} />
						<text fg="#666666">Press [i] to</text>
						<text fg="#666666">initialize git</text>
					</box>
				}
			>
				{/* Branch info */}
				<text fg="#00ff88">Branch: {props.status.branch}</text>

				<Show when={props.status.ahead > 0 || props.status.behind > 0}>
					<text fg="#888888">
						{props.status.ahead > 0 ? `+${props.status.ahead}` : ""}
						{props.status.behind > 0 ? `-${props.status.behind}` : ""}
					</text>
				</Show>

				<box height={1} />

				{/* File counts */}
				<text fg="#888888">Changes:</text>
				<text fg={props.status.staged.length > 0 ? "#00ff88" : "#555555"}>
					{"  "}Staged: {props.status.staged.length}
				</text>
				<text fg={props.status.modified.length > 0 ? "#ffff00" : "#555555"}>
					{"  "}Modified: {props.status.modified.length}
				</text>
				<text fg={props.status.untracked.length > 0 ? "#ff8800" : "#555555"}>
					{"  "}Untracked: {props.status.untracked.length}
				</text>
			</Show>

			<box flexGrow={1} />
			<text fg="#555555">[r] Refresh</text>
		</box>
	);
}

// =============================================================================
// Git Main Panel (Center)
// =============================================================================

function GitMainPanel(props: {
	status: GitStatus;
	lazygitInstalled: boolean;
	workspacePath: string;
	onLaunchLazygit: () => void;
	onInitRepo: () => void;
}) {
	return (
		<box padding={1} flexDirection="column">
			<text fg="#ff8800" attributes={TextAttributes.BOLD}>
				Version Control
			</text>
			<box height={1} />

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
				</Show>

				<Show when={!props.status.hasChanges}>
					<text fg="#00ff88">Working tree clean</text>
					<text fg="#888888">No uncommitted changes</text>
				</Show>

				<box flexGrow={1} />

				{/* Lazygit launcher */}
				<text fg="#666666">-------------------</text>
				<Show
					when={props.lazygitInstalled}
					fallback={
						<box flexDirection="column">
							<text fg="#ff6666">lazygit not installed</text>
							<text fg="#555555">Install: brew install lazygit</text>
							<text fg="#555555"> or: sudo apt install lazygit</text>
						</box>
					}
				>
					<text fg="#00aaff" attributes={TextAttributes.BOLD}>
						[g] Launch lazygit
					</text>
					<text fg="#666666">Full-featured git TUI</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Git Actions Panel (Right)
// =============================================================================

function GitActionsPanel(props: {
	status: GitStatus;
	lazygitInstalled: boolean;
}) {
	return (
		<box padding={1} flexDirection="column">
			<text fg="#ff8800" attributes={TextAttributes.BOLD}>
				Quick Actions
			</text>
			<box height={1} />

			<Show
				when={props.status.isRepo}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">[i] Init repository</text>
					</box>
				}
			>
				<Show when={props.lazygitInstalled}>
					<text fg="#00ff88">[g] Launch lazygit</text>
					<box height={1} />
				</Show>

				<text fg="#888888">In lazygit:</text>
				<text fg="#666666"> space - stage/unstage</text>
				<text fg="#666666"> c - commit</text>
				<text fg="#666666"> p - push</text>
				<text fg="#666666"> P - pull</text>
				<text fg="#666666"> b - branches</text>
				<text fg="#666666"> ? - help</text>
				<text fg="#666666"> q - quit</text>

				<box flexGrow={1} />

				<text fg="#555555">-------------------</text>
				<text fg="#888888">Workspace:</text>
				<text fg="#666666">{props.status.branch}</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Git Tab Export
// =============================================================================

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
		hasChanges: false,
	});
	const [lazygitInstalled, setLazygitInstalled] = createSignal(false);

	// Get workspace path - default to current directory
	const workspacePath = process.cwd();

	const refreshStatus = () => {
		setStatus(getGitStatus(workspacePath));
		setStatusMessage("Git status refreshed");
	};

	onMount(() => {
		setLazygitInstalled(checkLazygitInstalled());
		refreshStatus();
	});

	// Global keyboard handler for Git tab
	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;

		if (state.activeTab !== "git") return;

		switch (key.name) {
			case "g":
				if (status().isRepo && lazygitInstalled()) {
					setStatusMessage("Launching lazygit...");
					launchLazygit(workspacePath, renderer, () => {
						// Refresh git status when returning from lazygit
						refreshStatus();
						setStatusMessage("Returned from lazygit");
					});
				} else if (!lazygitInstalled()) {
					setError("lazygit is not installed");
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
		}
	});

	return {
		browser: <GitStatusPanel status={status()} onRefresh={refreshStatus} />,
		main: (
			<GitMainPanel
				status={status()}
				lazygitInstalled={lazygitInstalled()}
				workspacePath={workspacePath}
				onLaunchLazygit={() => launchLazygit(workspacePath, renderer, () => {
					refreshStatus();
					setStatusMessage("Returned from lazygit");
				})}
				onInitRepo={() => {
					if (initGitRepo(workspacePath)) {
						setStatusMessage("Git repository initialized");
						refreshStatus();
					}
				}}
			/>
		),
		results: (
			<GitActionsPanel
				status={status()}
				lazygitInstalled={lazygitInstalled()}
			/>
		),
	};
}
