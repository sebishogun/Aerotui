/**
 * Status bar component showing mode, hints, and status
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import { cfdControls } from "../stores/cfdControlsStore";
import { batchState, state } from "../stores/appStore";
import { OperationTimer } from "./OperationTimer";

/** A short, screencast-style label for a key event (the keycast widget). */
function keyLabel(key: {
	name?: string;
	sequence?: string;
	ctrl?: boolean;
	alt?: boolean;
	shift?: boolean;
}): string | null {
	const name = key.name ?? "";
	if (!name || name === "shift" || name === "ctrl" || name === "alt" || name === "meta") {
		return null; // ignore bare modifier presses
	}
	const glyphs: Record<string, string> = {
		return: "⏎",
		escape: "Esc",
		space: "␣",
		tab: "⇥",
		up: "↑",
		down: "↓",
		left: "←",
		right: "→",
		backspace: "⌫",
		delete: "Del",
		home: "Home",
		end: "End",
		pageup: "PgUp",
		pagedown: "PgDn",
	};
	let base = glyphs[name] ?? name;
	if (base.length === 1 && key.shift && base >= "a" && base <= "z") {
		base = base.toUpperCase();
	}
	const mods = (key.ctrl ? "C-" : "") + (key.alt ? "M-" : "");
	return mods + base;
}

// =============================================================================
// Types
// =============================================================================

export interface StatusBarProps {
	/** Custom status message */
	message?: string;
	/** Whether to show loading indicator */
	loading?: boolean;
}

// =============================================================================
// Status Bar Component
// =============================================================================

export function StatusBar(props: StatusBarProps) {
	const dimensions = useTerminalDimensions();
	const compact = () => dimensions().width < 160;
	const message = () => state.error ? `ERR: ${state.error}` : (props.message ?? state.statusMessage);
	// Keycast: the keys you've just pressed, in order, fading after a short idle.
	const [recentKeys, setRecentKeys] = createSignal<string[]>([]);
	let keycastTimer: ReturnType<typeof setTimeout> | undefined;
	useKeyboard((key) => {
		// Skip while typing into the command palette / numeric fields (just noise).
		if (state.commandModeOpen || state.inputMode) return;
		const label = keyLabel(key);
		if (!label) return;
		setRecentKeys((ks) => [...ks, label].slice(-8));
		if (keycastTimer) clearTimeout(keycastTimer);
		keycastTimer = setTimeout(() => setRecentKeys([]), 1800);
	});
	onCleanup(() => {
		if (keycastTimer) clearTimeout(keycastTimer);
	});

	const modeText = createMemo(() => {
		if (state.commandModeOpen) return "COMMAND";
		if (state.helpOpen) return "HELP";
		if (state.loading) return "LOADING";
		if (state.selectedPanel) return "LOCKED";
		return "NORMAL";
	});

	const modeColor = createMemo(() => {
		switch (modeText()) {
			case "COMMAND":
				return "#00ff88";
			case "LOCKED":
				return "#00ff88";
			case "HELP":
				return "#00ff00";
			case "LOADING":
				return "#ffff00";
			default:
				return "#00aaff";
		}
	});

	// Which panel the cursor is on, and whether it's locked (lazygit ● / › cue).
	const panelText = createMemo(() =>
		state.selectedPanel
			? `● ${state.selectedPanel}`
			: `› ${state.focusedPanel}`,
	);

	// Hints as [key, label] pairs so the key renders highlighted and the colon is
	// obviously a KEY (": command" — press `:` for command mode), not "::command".
	const hintPairs = createMemo<[string, string][]>(() => {
		if (state.commandModeOpen) {
			return [["Tab", "complete"], ["Enter", "run"], ["Esc", "close"]];
		}
		if (state.helpOpen) {
			return [["?", "close help"], ["Esc", "close"]];
		}
		if (state.guideOpen) {
			return [["i", "close"], ["?", "keybindings"]];
		}
		if (state.chatStreaming) {
			return [["Esc", "stop"], ["Ctrl+C", "stop"], ["click", "Stop"]];
		}
		if (state.activeTab === "cfd") {
			return cfdControls.running() ? [["Esc", "cancel CFD"]] : compact() ? [["r", "run"], ["b", "backend"], ["?", "help"]] : [["r", "run"], ["p", "polar"], ["b", "backend"], ["Shift+B", "compare"], ["i", "setup"], ["?", "help"]];
		}
		if (compact()) {
			return state.selectedPanel
				? [["Esc", "release"], ["?", "help"]]
				: [["Enter", "panel"], ["h/l", "panels"], ["?", "help"]];
		}
		// Free-nav: explain how to enter a panel (controls are locked until you do).
		if (!state.selectedPanel) {
			// `i` only opens the guide where it isn't already a tab action (git=init,
			// vsp=install, design=inverse) — match App.tsx's gate so the hint doesn't lie.
			const iIsGuide =
				state.activeTab !== "git" &&
				state.activeTab !== "vsp" &&
				state.activeTab !== "design";
			return [
				["Enter", "panel"],
				["h/l", "panels"],
				["1-8", "tabs"],
				...(iIsGuide ? [["i", "guide"] as [string, string]] : []),
				[":", "command"],
				["?", "help"],
			];
		}
		// Locked into a panel: that panel's controls are live; Esc releases.
		if (state.activeTab === "airfoils") {
			return [["Esc", "release"], ["p", "polar"], ["c", "Cp"], ["Shift+B", "BL"], [". ,", "cycle"], ["w", "window"], ["S", "save"]];
		}
		if (state.activeTab === "analysis") {
			return [["Esc", "release"], [". ,", "cycle"], ["w", "window"], ["S", "save"], ["c", "compare"], ["+", "add"]];
		}
		return [["Esc", "release"], ["j/k", "navigate"]];
	});

	const airfoilText = createMemo(() => {
		if (state.selectedAirfoil) {
			return state.selectedAirfoil.name;
		}
		return "No airfoil selected";
	});

	return (
		<box
			flexDirection="row"
			width="100%"
			height={1}
			backgroundColor="#1a1a2e"
			paddingLeft={1}
			paddingRight={1}
		>
			{/* Mode indicator */}
			<box backgroundColor={modeColor()} paddingLeft={1} paddingRight={1} flexShrink={0}>
				<text fg="#000000" attributes={TextAttributes.BOLD}>
					{modeText()}
				</text>
			</box>

			{/* Current tab + panel (focused › / locked ●). flexDirection MUST be row:
			    a box defaults to column, which stacks these two texts onto the same
			    1-row status bar — the tab's first letter then bled through the panel
			    text ([git]+›main → ›gmain, [airfoils]+›browser → ›abrowser). */}
			<box paddingLeft={1} flexDirection="row" flexShrink={0}>
				<text fg="#888888">[{state.activeTab}] </text>
				<text fg={state.selectedPanel ? "#00ff88" : "#00aaff"}>
					{panelText()}
				</text>
			</box>

			<Show when={!compact()}>
				<box paddingLeft={1} flexShrink={0}>
					<text fg="#444444">|</text>
				</box>
				<box paddingLeft={1} maxWidth={24} flexShrink={0}>
					<text fg="#00ff88" truncate>{airfoilText()}</text>
				</box>

				{/* Engine chip: configured engine → the SOURCE that actually answered.
				    ONE text node with truncate + flexShrink=0 — two adjacent <text>
				    siblings overlapped when the row ran out of width, rendering as
				    "⚙→xxfoil" garble (the classic flexbox-overlap artifact). */}
				<box paddingLeft={1} flexShrink={0} maxWidth={24}>
					<text
						fg={state.currentResult?.source === "analytical" ? "#ffaa00" : "#22dd77"}
						truncate
					>
						⚙ {state.analysisSettings.engine}
						{state.currentResult?.source ? `→${state.currentResult.source}` : ""}
					</text>
				</box>
			</Show>

			{/* Batch progress — live bar + done/total + elapsed. */}
			<Show when={batchState.batchProgress}>
				<box paddingLeft={1} flexShrink={0}>
					<OperationTimer
						active={() => !!batchState.batchProgress}
						label={() => "Batch"}
						startedAt={() => batchState.batchStartedAt}
						done={() => batchState.batchProgress?.current}
						total={() => batchState.batchProgress?.total}
						color="#ff8800"
					/>
				</box>
			</Show>

			{/* Loading — spinner + elapsed timer. */}
			<Show when={state.loading && !batchState.batchProgress}>
				<box paddingLeft={1} flexShrink={0}>
					<OperationTimer
						active={() => state.loading && !batchState.batchProgress}
						label={() => "Working"}
						startedAt={() => state.loadingStartedAt}
						color="#ffff00"
					/>
				</box>
			</Show>

			{/* Keycast — the keys you're pressing, in order */}
			<Show when={dimensions().width >= 180 && recentKeys().length > 0 && !message()}>
				<box
					paddingLeft={1}
					paddingRight={1}
					backgroundColor="#16213e"
					flexDirection="row"
					flexShrink={0}
					maxWidth={28}
				>
					<text fg="#445588">⌨ </text>
					<text fg="#00ffaa" attributes={TextAttributes.BOLD} truncate>
						{recentKeys().slice(-4).join(" ")}
					</text>
				</box>
			</Show>

			{/* Custom message, or hints with the key highlighted (so ':' reads as a
			    key → command, not '::command'). */}
			<box flexGrow={1} flexBasis={0} minWidth={0} overflow="hidden" flexDirection="row" paddingLeft={1}>
				{/* Prefer an explicit prop, else the global status message (transient,
				    auto-clears after 5 s → reverts to hints). Without this, setStatus
				    Message feedback was invisible on tabs that don't render it
				    themselves — e.g. the CFD tab's "saved to vault". */}
				<Show
					when={!message()}
					fallback={
						<text width="100%" height={1} truncate fg={state.error ? "#ff4444" : "#888888"}>{message()}</text>
					}
				>
					<For each={hintPairs()}>
						{(pair, i) => (
							<box flexDirection="row" flexShrink={0}>
								<Show when={i() > 0}>
									<text fg="#3a3a55"> · </text>
								</Show>
								<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
									{pair[0]}
								</text>
								<text fg="#666666"> {pair[1]}</text>
							</box>
						)}
					</For>
				</Show>
			</box>
		</box>
	);
}

// =============================================================================
// Minimal Status Line
// =============================================================================

export function MinimalStatus() {
	return (
		<box flexDirection="row" width="100%" backgroundColor="#0a0a1a">
			<text fg="#666666">
				j/k:nav | h/l:panel | 1-8:tab | i:guide | Ctrl+p:cmd | ?:help | q:quit
			</text>
		</box>
	);
}
