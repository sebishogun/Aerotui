/**
 * Status bar component showing mode, hints, and status
 */

import { TextAttributes } from "@opentui/core";
import { Show, createMemo } from "solid-js";
import { batchState, state } from "../stores/appStore";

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

	const hintsText = createMemo(() => {
		if (state.commandModeOpen) {
			return "Type command | Tab:complete | Enter:run | Esc:close";
		}
		if (state.helpOpen) {
			return "Press ? or Esc to close help";
		}
		if (state.guideOpen) {
			return "Panel guide | i or Esc to close | ?:keybindings";
		}
		// Free-nav: explain how to enter a panel (controls are locked until you do).
		if (!state.selectedPanel) {
			return "Enter:panel | h/l:panels | 1-8:tabs | i:guide | ::command | ?:help";
		}
		// Locked into a panel: that panel's controls are live; Esc releases.
		if (state.activeTab === "airfoils") {
			return "Esc:release | p:polar | c:Cp | Shift+B:BL | ./,:cycle | w:window | S:save";
		}
		if (state.activeTab === "analysis") {
			return "Esc:release | ./,:cycle | w:window | S:save | c:compare | +:add";
		}
		return `Esc:release | j/k:navigate — controls active in ${state.selectedPanel}`;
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
			<box backgroundColor={modeColor()} paddingLeft={1} paddingRight={1}>
				<text fg="#000000" attributes={TextAttributes.BOLD}>
					{modeText()}
				</text>
			</box>

			{/* Current tab + panel (focused › / locked ●) */}
			<box paddingLeft={1}>
				<text fg="#888888">[{state.activeTab}] </text>
				<text fg={state.selectedPanel ? "#00ff88" : "#00aaff"}>
					{panelText()}
				</text>
			</box>

			{/* Separator */}
			<box paddingLeft={1}>
				<text fg="#444444">|</text>
			</box>

			{/* Selected airfoil */}
			<box paddingLeft={1}>
				<text fg="#00ff88">{airfoilText()}</text>
			</box>

			{/* Spacer */}
			<box flexGrow={1} />

			{/* Batch progress indicator */}
			<Show when={batchState.batchProgress}>
				<box paddingRight={1}>
					<text fg="#ff8800" attributes={TextAttributes.BOLD}>
						[BATCH {batchState.batchProgress?.current}/{batchState.batchProgress?.total}]
					</text>
				</box>
			</Show>

			{/* Loading indicator */}
			<Show when={state.loading && !batchState.batchProgress}>
				<box paddingRight={1}>
					<text fg="#ffff00">[...] </text>
				</box>
			</Show>

			{/* Error indicator */}
			<Show when={state.error}>
				<box paddingRight={1}>
					<text fg="#ff4444">ERR: {state.error}</text>
				</box>
			</Show>

			{/* Custom message or hints */}
			<box flexGrow={1} overflow="hidden">
				<text fg="#666666">{props.message || hintsText()}</text>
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
