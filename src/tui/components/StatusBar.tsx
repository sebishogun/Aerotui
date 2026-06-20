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
		return "NORMAL";
	});

	const modeColor = createMemo(() => {
		switch (modeText()) {
			case "COMMAND":
				return "#00ff88";
			case "HELP":
				return "#00ff00";
			case "LOADING":
				return "#ffff00";
			default:
				return "#00aaff";
		}
	});

	const hintsText = createMemo(() => {
		if (state.commandModeOpen) {
			return "Type command | Tab:complete | Enter:run | Esc:close";
		}
		if (state.helpOpen) {
			return "Press ? or Esc to close help";
		}
		if (state.activeTab === "airfoils") {
			return "p:polar | c:Cp | Shift+B:BL | ./,:cycle | w:window | S:save | ?:help";
		}
		if (state.activeTab === "analysis") {
			return "./,:cycle | w:window | S:save | c:compare | +:add | ?:help | q:quit";
		}
		return "j/k:navigate | h/l:panels | 1-7:tabs | ::command | ?:help | q:quit";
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

			{/* Current tab/panel info */}
			<box paddingLeft={1}>
				<text fg="#888888">[{state.activeTab}]</text>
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
				j/k:nav | h/l:panel | 1-7:tab | Ctrl+p:cmd | ?:help | q:quit
			</text>
		</box>
	);
}
