/**
 * Status bar component showing mode, active airfoil/engine, hints, and status.
 *
 * Uses progressive laptop-friendly responsive breakpoints (keeping selected
 * airfoil & engine visible down to ~95 cols instead of hiding them below 160),
 * reactive theme colors, and clickable chips for common actions.
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import { getPalette } from "../../config/theme";
import { cfdControls } from "../stores/cfdControlsStore";
import {
	batchState,
	cycleEngine,
	deselectPanel,
	engageFocusedPanelFromKeyboard,
	isAnyOverlayOpen,
	openCommandMode,
	openHelp,
	state,
	toggleZenMode,
} from "../stores/appStore";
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
	const palette = () => getPalette();
	// Progressive responsive tiers tuned for real laptop terminal widths (100-155 cols):
	// drop keycast first (< 175), then full hints (< 140), then engine (< 105),
	// then airfoil (< 92) so key engineering state stays visible on laptops.
	const showKeycast = () => dimensions().width >= 175;
	const showFullHints = () => dimensions().width >= 140;
	const showEngineChip = () => dimensions().width >= 105;
	const showAirfoilChip = () => dimensions().width >= 92;
	const compactHints = () => !showFullHints();

	const message = () =>
		state.error ? `ERR: ${state.error}` : (props.message ?? state.statusMessage);

	// Keycast: the keys you've just pressed, in order, fading after a short idle.
	const [recentKeys, setRecentKeys] = createSignal<string[]>([]);
	let keycastTimer: ReturnType<typeof setTimeout> | undefined;
	useKeyboard((key) => {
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
		const p = palette();
		switch (modeText()) {
			case "COMMAND":
			case "LOCKED":
				return p.primary;
			case "HELP":
				return p.success;
			case "LOADING":
				return p.warning;
			default:
				return p.secondary;
		}
	});

	const panelText = createMemo(() =>
		state.selectedPanel ? `● ${state.selectedPanel}` : `› ${state.focusedPanel}`,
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
			return cfdControls.running()
				? [["Esc", "cancel CFD"]]
				: compactHints()
					? [["r", "run"], ["b", "backend"], ["?", "help"]]
					: [["r", "run"], ["p", "polar"], ["b", "backend"], ["Shift+B", "compare"], ["i", "setup"], ["?", "help"]];
		}
		if (compactHints()) {
			return state.selectedPanel
				? [["Esc", "release"], ["z", "zen"], [":", "cmd"], ["?", "help"]]
				: [["Enter", "panel"], ["z", "zen"], [":", "cmd"], ["?", "help"]];
		}
		// Free-nav: explain how to enter a panel (controls are locked until you do).
		if (!state.selectedPanel) {
			const iIsGuide =
				state.activeTab !== "git" &&
				state.activeTab !== "vsp" &&
				state.activeTab !== "design";
			return [
				["Enter", "panel"],
				["h/l", "panels"],
				["z", "zen"],
				...(iIsGuide ? [["i", "guide"] as [string, string]] : []),
				[":", "command"],
				["?", "help"],
			];
		}
		if (state.activeTab === "airfoils") {
			return [["Esc", "release"], ["p", "polar"], ["c", "Cp"], ["Shift+B", "BL"], ["z", "zen"], ["S", "save"]];
		}
		if (state.activeTab === "analysis") {
			return [["Esc", "release"], [". ,", "cycle"], ["w", "window"], ["S", "save"], ["c", "compare"], ["+", "add"]];
		}
		return [["Esc", "release"], ["j/k", "navigate"], ["z", "zen"]];
	});

	const airfoilText = createMemo(() =>
		state.selectedAirfoil ? state.selectedAirfoil.name : "No airfoil selected",
	);

	const handleModeClick = () => {
		if (isAnyOverlayOpen()) return;
		if (state.selectedPanel) deselectPanel();
		else engageFocusedPanelFromKeyboard();
	};

	const handleEngineClick = () => {
		if (isAnyOverlayOpen()) return;
		cycleEngine();
	};

	const handleHintClick = (shortcut: string) => {
		if (isAnyOverlayOpen()) return;
		if (shortcut === ":") openCommandMode();
		else if (shortcut === "?") openHelp();
		else if (shortcut === "z") toggleZenMode();
		else if (shortcut === "Esc" && state.selectedPanel) deselectPanel();
		else if (shortcut === "Enter" && !state.selectedPanel) engageFocusedPanelFromKeyboard();
	};

	return (
		<box
			flexDirection="row"
			width="100%"
			height={1}
			backgroundColor={palette().surface}
			paddingLeft={1}
			paddingRight={1}
		>
			{/* Mode indicator — clickable to toggle panel lock */}
			<box
				backgroundColor={modeColor()}
				paddingLeft={1}
				paddingRight={1}
				flexShrink={0}
				onMouseDown={handleModeClick}
			>
				<text fg={palette().onAccent} attributes={TextAttributes.BOLD}>
					{modeText()}
				</text>
			</box>

			{/* Zen indicator badge when Main is maximized */}
			<Show when={state.zenMode}>
				<box
					backgroundColor={palette().accent}
					paddingLeft={1}
					paddingRight={1}
					marginLeft={1}
					flexShrink={0}
					onMouseDown={() => !isAnyOverlayOpen() && toggleZenMode()}
				>
					<text fg={palette().onAccent} attributes={TextAttributes.BOLD}>
						ZEN
					</text>
				</box>
			</Show>

			{/* Current tab + panel (focused › / locked ●) */}
			<box paddingLeft={1} flexDirection="row" flexShrink={0} onMouseDown={handleModeClick}>
				<text fg={palette().muted}>[{state.activeTab}] </text>
				<text fg={state.selectedPanel ? palette().primary : palette().secondary}>
					{panelText()}
				</text>
			</box>

			{/* Active airfoil chip — stays visible down to ~92 cols */}
			<Show when={showAirfoilChip()}>
				<box paddingLeft={1} flexShrink={0}>
					<text fg={palette().border}>|</text>
				</box>
				<box paddingLeft={1} maxWidth={showFullHints() ? 24 : 18} flexShrink={0}>
					<text fg={palette().primary} truncate>{airfoilText()}</text>
				</box>
			</Show>

			{/* Engine chip — stays visible down to ~105 cols; clickable to cycle engine */}
			<Show when={showEngineChip()}>
				<box
					paddingLeft={1}
					flexShrink={0}
					maxWidth={showFullHints() ? 24 : 16}
					onMouseDown={handleEngineClick}
				>
					<text
						fg={
							state.currentResult?.source === "analytical"
								? palette().warning
								: palette().success
						}
						truncate
					>
						⚙ {state.analysisSettings.engine}
						{state.currentResult?.source ? `→${state.currentResult.source}` : ""}
					</text>
				</box>
			</Show>

			{/* Batch progress — live bar + done/total + elapsed */}
			<Show when={batchState.batchProgress}>
				<box paddingLeft={1} flexShrink={0}>
					<OperationTimer
						active={() => !!batchState.batchProgress}
						label={() => "Batch"}
						startedAt={() => batchState.batchStartedAt}
						done={() => batchState.batchProgress?.current}
						total={() => batchState.batchProgress?.total}
						color={palette().warning}
					/>
				</box>
			</Show>

			{/* Loading — spinner + elapsed timer */}
			<Show when={state.loading && !batchState.batchProgress}>
				<box paddingLeft={1} flexShrink={0}>
					<OperationTimer
						active={() => state.loading && !batchState.batchProgress}
						label={() => "Working"}
						startedAt={() => state.loadingStartedAt}
						color={palette().accent}
					/>
				</box>
			</Show>

			{/* Keycast — shown on wide terminals only */}
			<Show when={showKeycast() && recentKeys().length > 0 && !message()}>
				<box
					paddingLeft={1}
					paddingRight={1}
					backgroundColor={palette().highlight}
					flexDirection="row"
					flexShrink={0}
					maxWidth={28}
				>
					<text fg={palette().dim}>⌨ </text>
					<text fg={palette().primary} attributes={TextAttributes.BOLD} truncate>
						{recentKeys().slice(-4).join(" ")}
					</text>
				</box>
			</Show>

			{/* Custom status message or clickable key hints */}
			<box flexGrow={1} flexBasis={0} minWidth={0} overflow="hidden" flexDirection="row" paddingLeft={1}>
				<Show
					when={!message()}
					fallback={
						<text
							width="100%"
							height={1}
							truncate
							fg={state.error ? palette().error : palette().muted}
						>
							{message()}
						</text>
					}
				>
					<For each={hintPairs()}>
						{(pair, i) => (
							<box
								flexDirection="row"
								flexShrink={0}
								onMouseDown={() => handleHintClick(pair[0])}
							>
								<Show when={i() > 0}>
									<text fg={palette().border}> · </text>
								</Show>
								<text fg={palette().secondary} attributes={TextAttributes.BOLD}>
									{pair[0]}
								</text>
								<text fg={palette().dim}> {pair[1]}</text>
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
	const palette = () => getPalette();
	return (
		<box flexDirection="row" width="100%" height={1} backgroundColor={palette().surface} paddingLeft={1}>
			<text fg={palette().muted}>AeroTUI</text>
			<box flexGrow={1} />
			<text fg={palette().dim}>Press ? for help | q to quit</text>
		</box>
	);
}
