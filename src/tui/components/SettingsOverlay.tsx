/**
 * Settings Overlay Component
 * Allows users to configure analysis settings (Re, alpha range, engine, viscous mode)
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show, createSignal, onCleanup } from "solid-js";
import type { SweepVar } from "../../core/types";
import { AUTO_ENGINE_VALUES, SELECTABLE_ENGINES } from "../../core/engines";
import { saveThemePreference } from "../../config/loader";
import {
	THEME_LIST,
	getPalette,
	getThemeName,
	setTheme,
} from "../../config/theme";
import { syncTerminalBackgroundForTheme } from "../terminalBackground";
import { themedScrollbarOptions } from "./ui";
import {
	closeSettings,
	setAlphaRange,
	setChatShowTimestamps,
	setChatShowThinking,
	setClRange,
	setEditorVimMode,
	setReSweepRange,
	setMachSweepRange,
	setSweepAlpha,
	setEngine,
	setAutoEngine,
	setMach,
	setNcrit,
	setPolarDisplaySetting,
	setReynolds,
	setStatusMessage,
	setSweepMode,
	setViscousMode,
	setSettingsEditing,
	state,
} from "../stores/appStore";
import {
	cycleSettingOption,
	toggleSettingOption,
	type SettingOption,
} from "../settings-options";

// =============================================================================
// Constants
// =============================================================================

const RE_PRESETS = [
	{ label: "50k (MAV/Small Drone)", value: 50000 },
	{ label: "100k (Drone/Model)", value: 100000 },
	{ label: "200k (UAS)", value: 200000 },
	{ label: "500k (Glider/UAV)", value: 500000 },
	{ label: "1M (GA)", value: 1000000 },
	{ label: "3M (Light Aircraft)", value: 3000000 },
	{ label: "6M (Transport)", value: 6000000 },
	{ label: "9M (Jet)", value: 9000000 },
];

// Derived from the shared engine registry so this never drifts from the
// analysis panel / command palette.
const ENGINE_OPTIONS = SELECTABLE_ENGINES;

type SettingSection =
	| "reynolds"
	| "sweep"
	| "engine"
	| "viscous"
	| "mach"
	| "ncrit"
	| "display"
	| "theme"
	| "chat";

const SECTIONS: SettingSection[] = [
	"reynolds",
	"sweep",
	"engine",
	"viscous",
	"mach",
	"ncrit",
	"display",
	"theme",
	"chat",
];

// =============================================================================
// Settings Overlay Component
// =============================================================================

export function SettingsOverlay() {
	const dimensions = useTerminalDimensions();
	const palette = () => getPalette();
	const overlayWidth = () => Math.max(40, Math.min(100, dimensions().width - 4));
	const overlayHeight = () => Math.max(16, Math.min(34, dimensions().height - 4));
	const compact = () => dimensions().width < 100 || dimensions().height < 32;
	const settings = () => state.analysisSettings;
	const displaySettings = () => state.polarDisplaySettings;

	// Current section and item selection
	const [activeSection, setActiveSection] =
		createSignal<SettingSection>("reynolds");
	// findIndex returns -1 (not nullish) for a custom Re, so `?? 4` never rescued it →
	// RE_PRESETS[-1].value crashed the Re field. Fall back to the nearest preset.
	const [reIdx, setReIdx] = createSignal(
		(() => {
			const exact = RE_PRESETS.findIndex((p) => p.value === settings().Re);
			if (exact >= 0) return exact;
			let best = 0;
			let bestDiff = Number.POSITIVE_INFINITY;
			RE_PRESETS.forEach((p, i) => {
				const d = Math.abs(p.value - settings().Re);
				if (d < bestDiff) {
					bestDiff = d;
					best = i;
				}
			});
			return best;
		})(),
	);
	const [engineIdx, setEngineIdx] = createSignal(
		Math.max(0, ENGINE_OPTIONS.findIndex((e) => e.value === settings().engine)),
	);
	const AUTO_TARGETS = AUTO_ENGINE_VALUES;
	const [autoEngineIdx, setAutoEngineIdx] = createSignal(
		Math.max(0, AUTO_TARGETS.indexOf(settings().autoEngine)),
	);

	// Local alpha values for editing
	const [alphaMin, setAlphaMin] = createSignal(settings().alphaMin);
	const [alphaMax, setAlphaMax] = createSignal(settings().alphaMax);
	const [alphaStep, setAlphaStep] = createSignal(settings().alphaStep);
	// Local CL values for editing
	const [clMin, setClMin] = createSignal(settings().clMin);
	const [clMax, setClMax] = createSignal(settings().clMax);
	const [clStep, setClStep] = createSignal(settings().clStep);
	// Sweep mode and field selection
	const [sweepMode, setSweepModeLocal] = createSignal(settings().sweepMode);
	const [sweepField, setSweepField] = createSignal<"mode" | "min" | "max" | "step">(
		"mode",
	);
	// Local Re-sweep (log) and Mach-sweep (linear) ranges + the fixed alpha.
	const [reMin, setReMin] = createSignal(settings().reMin);
	const [reMax, setReMax] = createSignal(settings().reMax);
	const [rePoints, setRePoints] = createSignal(settings().rePoints);
	const [machSMin, setMachSMin] = createSignal(settings().machSweepMin);
	const [machSMax, setMachSMax] = createSignal(settings().machSweepMax);
	const [machSStep, setMachSStep] = createSignal(settings().machSweepStep);
	const [sweepAlphaLocal, setSweepAlphaLocal] = createSignal(settings().sweepAlpha);

	// Local mach and ncrit
	const [mach, setMachLocal] = createSignal(settings().Mach);
	const [ncrit, setNcritLocal] = createSignal(settings().Ncrit);

	// --- Sweep field helpers (4 modes: alpha | cl | re | mach) ---------------
	const SWEEP_MODES: SweepVar[] = ["alpha", "cl", "re", "mach"];
	const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
	const cycleMode = (dir: number) =>
		setSweepModeLocal(
			(m) => SWEEP_MODES[(SWEEP_MODES.indexOf(m) + dir + 4) % 4],
		);
	type Field = "min" | "max" | "step";
	const getField = (field: Field): number => {
		switch (sweepMode()) {
			case "alpha": return field === "min" ? alphaMin() : field === "max" ? alphaMax() : alphaStep();
			case "cl": return field === "min" ? clMin() : field === "max" ? clMax() : clStep();
			case "re": return field === "min" ? reMin() : field === "max" ? reMax() : rePoints();
			default: return field === "min" ? machSMin() : field === "max" ? machSMax() : machSStep();
		}
	};
	const setFieldClamped = (field: Field, v: number): void => {
		switch (sweepMode()) {
			case "alpha":
				if (field === "min") setAlphaMin(clamp(v, -30, 30));
				else if (field === "max") setAlphaMax(clamp(v, -30, 30));
				else setAlphaStep(clamp(v, 0.1, 10));
				break;
			case "cl":
				if (field === "min") setClMin(clamp(v, -2, 3));
				else if (field === "max") setClMax(clamp(v, -2, 3));
				else setClStep(clamp(v, 0.01, 1));
				break;
			case "re":
				if (field === "min") setReMin(clamp(v, 1e4, 2e7));
				else if (field === "max") setReMax(clamp(v, 1e4, 2e7));
				else setRePoints(Math.round(clamp(v, 2, 12)));
				break;
			default:
				if (field === "min") setMachSMin(clamp(v, 0, 0.95));
				else if (field === "max") setMachSMax(clamp(v, 0, 0.95));
				else setMachSStep(clamp(v, 0.01, 0.5));
		}
	};
	const adjustField = (field: Field, dir: number): void => {
		const m = sweepMode();
		if (m === "re" && field !== "step") {
			// Log-ish: scale by 1.25 per step.
			setFieldClamped(field, getField(field) * (dir > 0 ? 1.25 : 0.8));
			return;
		}
		const stepBy =
			field === "step"
				? m === "alpha" ? 0.5 : m === "re" ? 1 : m === "cl" ? 0.05 : 0.05
				: m === "alpha" ? 1 : m === "mach" ? 0.05 : 0.1;
		setFieldClamped(field, getField(field) + dir * stepBy);
	};
	const fieldRow = (field: Field): { label: string; value: string } => {
		const v = getField(field);
		switch (sweepMode()) {
			case "alpha": return { label: `α ${field === "step" ? "Step" : field === "min" ? "Min" : "Max"}`, value: `${v.toFixed(1)}°` };
			case "cl": return { label: `CL ${field === "step" ? "Step" : field === "min" ? "Min" : "Max"}`, value: v.toFixed(2) };
			case "re": return field === "step"
				? { label: "Re Points", value: v.toFixed(0) }
				: { label: `Re ${field === "min" ? "Min" : "Max"}`, value: `${(v / 1e6).toFixed(2)}M` };
			default: return field === "step"
				? { label: "Mach Step", value: v.toFixed(2) }
				: { label: `Mach ${field === "min" ? "Min" : "Max"}`, value: v.toFixed(2) };
		}
	};
	const modeLabel = (): string =>
		({ alpha: "Alpha Sweep (°)", cl: "CL Sweep (CSEQ)", re: "Reynolds Sweep (log)", mach: "Mach Sweep" })[sweepMode()];

	// Display options selection
	const [displayOption, setDisplayOption] = createSignal<
		"confidence" | "transition" | "cdp"
	>("confidence");

	// Chat/editor options selection (timestamps, thinking, global vim)
	const [chatOption, setChatOption] = createSignal<SettingOption>("timestamps");

	// Theme selection — live previews as you move, Enter persists to config.toml,
	// Esc restores the theme that was active when Settings opened.
	const initialThemeName = getThemeName();
	let themeCommitted = false;
	const [themeIdx, setThemeIdx] = createSignal(
		Math.max(0, THEME_LIST.findIndex((t) => t.id === initialThemeName)),
	);
	const previewThemeAt = (idx: number) => {
		const clamped = Math.max(0, Math.min(THEME_LIST.length - 1, idx));
		setThemeIdx(clamped);
		const applied = setTheme(THEME_LIST[clamped]!.id);
		syncTerminalBackgroundForTheme(applied.palette.bg);
	};
	onCleanup(() => {
		if (!themeCommitted && getThemeName() !== initialThemeName) {
			const restored = setTheme(initialThemeName);
			syncTerminalBackgroundForTheme(restored.palette.bg);
		}
	});

	// Text input mode state
	const [isEditing, setIsEditing] = createSignal(false);
	const [editValue, setEditValue] = createSignal("");
	const [customRe, setCustomRe] = createSignal<number | null>(null);

	// Mirror the edit in the authoritative store flag so the global interrupt
	// router (App.tsx, first-registered) defers Esc to this overlay instead of
	// closing over an active edit (Section-8 F7). Clear on unmount so a stale
	// flag never defers Esc after the overlay is gone — closeSettings also
	// clears it, this covers every unmount path.
	onCleanup(() => setSettingsEditing(false));

	// Start edit mode for current section
	function startEdit() {
		const section = activeSection();
		let initialValue = "";
		switch (section) {
			case "reynolds":
				initialValue = customRe() !== null ? String(customRe()) : String(RE_PRESETS[reIdx()].value);
				break;
			case "sweep": {
				const field = sweepField();
				if (field !== "mode") initialValue = String(getField(field));
				break;
			}
			case "mach":
				initialValue = String(mach());
				break;
			case "ncrit":
				initialValue = String(ncrit());
				break;
		}
		setEditValue(initialValue);
		setIsEditing(true);
		setSettingsEditing(true);
	}

	// Apply edit value
	function applyEdit() {
		const section = activeSection();
		const value = parseFloat(editValue());
		if (isNaN(value)) {
			setIsEditing(false);
			setSettingsEditing(false);
			return;
		}

		switch (section) {
			case "reynolds":
				// Clamp to valid range
				const re = Math.max(10000, Math.min(20000000, value));
				setCustomRe(re);
				// Set reIdx to -1 to indicate custom value
				setReIdx(-1);
				break;
			case "sweep": {
				const field = sweepField();
				if (field !== "mode") setFieldClamped(field, value);
				break;
			}
			case "mach":
				setMachLocal(Math.max(0, Math.min(0.99, value)));
				break;
			case "ncrit":
				setNcritLocal(Math.max(1, Math.min(14, Math.round(value))));
				break;
		}
		setIsEditing(false);
		setSettingsEditing(false);
	}

	// Keyboard handling - returns true to consume the event when settings is open
	useGuardedKeyboard("settings", (key) => {

		// Handle text input mode
		if (isEditing()) {
			if (key.name === "escape") {
				setIsEditing(false);
				setSettingsEditing(false);
				return true;
			}
			if (key.name === "return") {
				applyEdit();
				return true;
			}
			if (key.name === "backspace") {
				setEditValue((prev) => prev.slice(0, -1));
				return true;
			}
			// Accept digits, decimal point, minus sign, 'e' for scientific notation
			if (key.sequence && /^[\d.eE\-+]$/.test(key.sequence)) {
				setEditValue((prev) => prev + key.sequence);
				return true;
			}
			return true; // Consume all other keys in edit mode
		}

		const section = activeSection();
		const sectionIdx = SECTIONS.indexOf(section);

		switch (key.name) {
			case "escape":
				closeSettings();
				return true;

			case "return":
				// Apply and close
				applySettings();
				closeSettings();
				return true;

			case "tab":
				// Move to next section
				if (key.shift) {
					setActiveSection(SECTIONS[Math.max(sectionIdx - 1, 0)]);
				} else {
					setActiveSection(
						SECTIONS[Math.min(sectionIdx + 1, SECTIONS.length - 1)],
					);
				}
				return true;

			case "j":
			case "down":
				handleDown(section);
				return true;

			case "k":
			case "up":
				handleUp(section);
				return true;

			case "h":
			case "left":
				handleLeft(section);
				return true;

			case "l":
			case "right":
				handleRight(section);
				return true;

			case "q":
				closeSettings();
				return true;

			case "space":
				// Toggle for viscous and display sections
				if (section === "viscous") {
					toggleViscous();
				} else if (section === "display") {
					toggleDisplayOption();
				} else if (section === "chat") {
					toggleChatOption();
				}
				return true;

			case "i":
				// Enter text input mode for numeric fields
				if (section === "reynolds" || section === "sweep" || section === "mach" || section === "ncrit") {
					startEdit();
				}
				return true;

			default:
				// Consume all other keys when overlay is open to prevent passthrough
				return true;
		}
	});

	function toggleDisplayOption() {
		const option = displayOption();
		switch (option) {
			case "confidence":
				setPolarDisplaySetting(
					"showConfidence",
					!displaySettings().showConfidence,
				);
				break;
			case "transition":
				setPolarDisplaySetting(
					"showTransition",
					!displaySettings().showTransition,
				);
				break;
			case "cdp":
				setPolarDisplaySetting("showCDp", !displaySettings().showCDp);
				break;
		}
	}

	function toggleChatOption() {
		const next = toggleSettingOption(chatOption(), {
			timestamps: state.chatShowTimestamps,
			thinking: state.chatShowThinking,
			vim: state.editorVimMode,
		});
		setChatShowTimestamps(next.timestamps);
		setChatShowThinking(next.thinking);
		setEditorVimMode(next.vim);
	}

	function handleDown(section: SettingSection) {
		switch (section) {
			case "reynolds":
				setReIdx((prev) => Math.min(prev + 1, RE_PRESETS.length - 1));
				break;
			case "sweep": {
				// j/k adjusts the value of the selected field (down = increase)
				const field = sweepField();
				if (field === "mode") cycleMode(1);
				else adjustField(field, 1);
				break;
			}
			case "engine":
				setEngineIdx((prev) => Math.min(prev + 1, ENGINE_OPTIONS.length - 1));
				break;
			case "viscous":
				// Toggle
				break;
			case "mach":
				setMachLocal((prev) => Math.max(0, prev - 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.max(1, prev - 1));
				break;
			case "display":
				setDisplayOption((prev) =>
					prev === "confidence"
						? "transition"
						: prev === "transition"
							? "cdp"
							: "confidence",
				);
				break;
			case "theme":
				previewThemeAt((themeIdx() + 1) % THEME_LIST.length);
				break;
			case "chat":
				setChatOption((option) => cycleSettingOption(option, 1));
				break;
		}
	}

	function handleUp(section: SettingSection) {
		switch (section) {
			case "reynolds":
				setReIdx((prev) => Math.max(prev - 1, 0));
				break;
			case "sweep": {
				// j/k adjusts the value of the selected field (up = decrease)
				const field = sweepField();
				if (field === "mode") cycleMode(-1);
				else adjustField(field, -1);
				break;
			}
			case "engine":
				setEngineIdx((prev) => Math.max(prev - 1, 0));
				break;
			case "viscous":
				// Toggle
				break;
			case "mach":
				setMachLocal((prev) => Math.min(0.9, prev + 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.min(14, prev + 1));
				break;
			case "display":
				setDisplayOption((prev) =>
					prev === "cdp"
						? "transition"
						: prev === "transition"
							? "confidence"
							: "cdp",  // Cycle back from confidence to cdp
				);
				break;
			case "theme":
				previewThemeAt((themeIdx() - 1 + THEME_LIST.length) % THEME_LIST.length);
				break;
			case "chat":
				setChatOption((option) => cycleSettingOption(option, -1));
				break;
		}
	}

	function handleLeft(section: SettingSection) {
		switch (section) {
			case "sweep":
				// h/l switches between fields (mode ← min ← max ← step ← mode)
				setSweepField((prev) =>
					prev === "mode" ? "step" : prev === "step" ? "max" : prev === "max" ? "min" : "mode",
				);
				break;
			case "mach":
				setMachLocal((prev) => Math.max(0, prev - 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.max(1, prev - 1));
				break;
			case "engine":
				// h/l cycles the auto-target while Auto is the selected engine.
				if (ENGINE_OPTIONS[engineIdx()]?.value === "auto")
					setAutoEngineIdx((p) => (p - 1 + AUTO_TARGETS.length) % AUTO_TARGETS.length);
				break;
		}
	}

	function handleRight(section: SettingSection) {
		switch (section) {
			case "sweep":
				// h/l switches between fields (mode → min → max → step → mode)
				setSweepField((prev) =>
					prev === "mode" ? "min" : prev === "min" ? "max" : prev === "max" ? "step" : "mode",
				);
				break;
			case "mach":
				setMachLocal((prev) => Math.min(0.9, prev + 0.01));
				break;
			case "ncrit":
				setNcritLocal((prev) => Math.min(14, prev + 1));
				break;
			case "engine":
				if (ENGINE_OPTIONS[engineIdx()]?.value === "auto")
					setAutoEngineIdx((p) => (p + 1) % AUTO_TARGETS.length);
				break;
		}
	}

	function applySettings() {
		// Use custom Re if set, otherwise use preset
		const reValue = customRe() !== null ? customRe()! : RE_PRESETS[reIdx()]?.value ?? 1000000;
		setReynolds(reValue);
		setEngine(ENGINE_OPTIONS[engineIdx()].value);
		setAutoEngine(AUTO_TARGETS[autoEngineIdx()]);
		setAlphaRange(alphaMin(), alphaMax(), alphaStep());
		setClRange(clMin(), clMax(), clStep());
		setReSweepRange(reMin(), reMax(), rePoints());
		setMachSweepRange(machSMin(), machSMax(), machSStep());
		setSweepAlpha(sweepAlphaLocal());
		setSweepMode(sweepMode());
		setMach(mach());
		setNcrit(ncrit());
		// Commit live-previewed theme and persist to ~/.config/aerotui/config.toml.
		const chosenTheme = THEME_LIST[themeIdx()];
		if (chosenTheme) {
			const applied = setTheme(chosenTheme.id);
			syncTerminalBackgroundForTheme(applied.palette.bg);
			themeCommitted = true;
			if (chosenTheme.id !== initialThemeName) {
				saveThemePreference(chosenTheme.id);
				setStatusMessage(`Theme saved: ${chosenTheme.label} (${chosenTheme.id})`);
			}
		}
		// Viscous is applied immediately via toggle
	}

	function toggleViscous() {
		setViscousMode(!settings().viscous);
	}

	if (!state.settingsOpen) return null;

	// Note: activeSection() is called directly in JSX for reactivity
	return (
		<box
			position="absolute"
			top={Math.max(0, Math.floor((dimensions().height - overlayHeight()) / 2))}
			left={Math.max(0, Math.floor((dimensions().width - overlayWidth()) / 2))}
			width={overlayWidth()}
			height={overlayHeight()}
			zIndex={200}
			border
			borderColor={palette().accent}
			backgroundColor={palette().bg ?? palette().surface}
			flexDirection="column"
		>
			{/* Header */}
			<box
				height={compact() ? 2 : 3}
				flexShrink={0}
				borderColor={palette().border}
				border={["bottom"]}
				paddingLeft={2}
				paddingRight={2}
				flexDirection="row"
				alignItems="center"
			>
				<text fg={palette().accent} attributes={TextAttributes.BOLD}>
					Settings
				</text>
				<box flexGrow={1} />
				<text fg={palette().dim}>
					Tab: section | Enter: apply | Esc: cancel
				</text>
			</box>

			{/* Text Input Overlay */}
			{isEditing() && (
				<box
					position="absolute"
					top="35%"
					left="15%"
					width="70%"
					height={6}
					border
					borderColor="#00ff88"
					backgroundColor="#0a0a2a"
					flexDirection="column"
					padding={1}
					zIndex={300}
				>
					<text fg="#00ff88" height={1}>Enter: save value | Esc: cancel</text>
					<text fg="#ffffff" attributes={TextAttributes.BOLD}>
						{editValue()}
						<span style={{ fg: "#00ff88" }}>_</span>
					</text>
				</box>
			)}

			{/* Content */}
			<box flexDirection="row" flexGrow={1} padding={1} overflow="hidden">
				{/* Left: Section navigation */}
				<box
					width={compact() ? 18 : 22}
					borderColor="#333333"
					border={["right"]}
					flexDirection="column"
					paddingRight={1}
				>
					<For each={SECTIONS}>
						{(sec) => (
							<box height={compact() ? 1 : 2} paddingLeft={compact() ? 0 : 1} flexShrink={0}>
								<text
									fg={activeSection() === sec ? "#ffff00" : "#888888"}
									attributes={
										activeSection() === sec ? TextAttributes.BOLD : undefined
									}
								>
									{activeSection() === sec ? "> " : "  "}
									{sec === "reynolds" && (compact() ? "Reynolds" : "Reynolds Number")}
									{sec === "sweep" && "Sweep Settings"}
									{sec === "engine" && (compact() ? "Engine" : "Analysis Engine")}
									{sec === "viscous" && "Viscous Mode"}
									{sec === "mach" && "Mach Number"}
									{sec === "ncrit" && "N-crit"}
									{sec === "display" && (compact() ? "Display" : "Display Settings")}
									{sec === "theme" && (compact() ? "Theme" : "Appearance / Theme")}
									{sec === "chat" && "Chat / Editor"}
								</text>
							</box>
						)}
					</For>
				</box>

				{/* Right: Section content - scrollable for long content */}
				<scrollbox flexGrow={1} minHeight={0} scrollX={false} focusable={false} paddingLeft={2} contentOptions={{ flexDirection: "column", paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					{/* Reynolds Number */}
					{activeSection() === "reynolds" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Reynolds Number Presets
							</text>
							<text fg="#666666" height={2}>
								j/k: select preset | i: enter custom value
							</text>
							{/* Show custom value if set */}
							{customRe() !== null && (
								<box height={2}>
									<text fg={reIdx() === -1 ? "#00ff00" : "#ff8800"}>
										{reIdx() === -1 ? "[*] " : "[ ] "}
										Custom: {customRe()!.toExponential(2)}
									</text>
								</box>
							)}
							<For each={RE_PRESETS}>
								{(preset, idx) => (
									<box height={2}>
										<text fg={idx() === reIdx() && customRe() === null ? "#00ff00" : "#cccccc"}>
											{idx() === reIdx() && customRe() === null ? "[*] " : "[ ] "}
											{preset.label}
										</text>
									</box>
								)}
							</For>
						</box>
					)}

					{/* Sweep Settings */}
					{activeSection() === "sweep" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Polar Sweep Settings
							</text>
							<text fg="#666666" height={2}>
								Use h/l to select field, j/k to adjust value
							</text>

							{/* Sweep mode (j/k cycles alpha → cl → re → mach) */}
							<box height={2}>
								<text fg={sweepField() === "mode" ? "#00ff00" : "#cccccc"}>
									{sweepField() === "mode" ? "> " : "  "}
									Mode: {modeLabel()}
								</text>
							</box>

							{/* Min / Max / Step (or Points) for the active mode */}
							<For each={["min", "max", "step"] as const}>
								{(f) => (
									<box height={2}>
										<text fg={sweepField() === f ? "#00ff00" : "#cccccc"}>
											{sweepField() === f ? "> " : "  "}
											{fieldRow(f).label}: {fieldRow(f).value}
										</text>
									</box>
								)}
							</For>

							{/* Re/Mach sweeps hold alpha fixed — show it (set via :set sweepalpha). */}
							<Show when={sweepMode() === "re" || sweepMode() === "mach"}>
								<box height={2}>
									<text fg="#888844">
										{"  "}Fixed α: {sweepAlphaLocal().toFixed(1)}°  (:set sweepalpha)
									</text>
								</box>
							</Show>

							<box height={1} />
							<text fg="#666666" height={3}>
								{sweepMode() === "alpha"
									? "Alpha sweep: standard polar over the angle range."
									: sweepMode() === "cl"
										? "CL sweep: target specific lift coefficients (XFOIL CSEQ)."
										: sweepMode() === "re"
											? "Re sweep: vary Reynolds (log) at fixed α — drag/L-D vs Re."
											: "Mach sweep: vary Mach (linear) at fixed α & Re — compressibility."}
							</text>
						</box>
					)}

					{/* Engine Selection: keep the controls above the description. */}
					{activeSection() === "engine" && (
						<box flexDirection="column" flexShrink={0}>
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD} height={1}>Analysis Engine</text>
							<text fg="#666666" height={1}>j/k: engine | h/l: Auto target</text>
							<Show when={ENGINE_OPTIONS[engineIdx()]?.value === "auto"}>
								<text fg="#00d0ff" height={1}>Auto (h/l): {AUTO_TARGETS[autoEngineIdx()]}</text>
							</Show>
							<For each={ENGINE_OPTIONS}>
								{(engine, idx) => (
									<text height={1} fg={idx() === engineIdx() ? "#00ff00" : "#cccccc"}>
										{idx() === engineIdx() ? "[*] " : "[ ] "}{engine.label}
									</text>
								)}
							</For>
							<text fg="#888888" height={3}>{ENGINE_OPTIONS[engineIdx()]?.blurb}</text>
						</box>
					)}

					{/* Viscous Mode */}
					{activeSection() === "viscous" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Viscous Analysis Mode
							</text>
							<text fg="#666666" height={2}>
								Press Enter or Space to toggle
							</text>
							<box height={2}>
								<text fg={settings().viscous ? "#00ff00" : "#ff6666"}>
									Viscous:{" "}
									{settings().viscous ? "ON (includes drag)" : "OFF (inviscid)"}
								</text>
							</box>
							<text fg="#666666" height={3}>
								Viscous mode includes boundary layer effects and drag
								prediction. Inviscid mode is faster but only computes lift.
							</text>
						</box>
					)}

					{/* Mach Number */}
					{activeSection() === "mach" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Mach Number
							</text>
							<text fg="#666666" height={2}>
								Use h/l or j/k to adjust (0.01 increments)
							</text>
							<box height={2}>
								<text fg="#00ff00">Mach: {mach().toFixed(2)}</text>
							</box>
							<text fg="#666666" height={3}>
								Compressibility correction (Prandtl-Glauert). Valid range: 0.0 -
								0.7 (subsonic)
							</text>
						</box>
					)}

					{/* N-crit */}
					{activeSection() === "ncrit" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Transition N-factor (Ncrit)
							</text>
							<text fg="#666666" height={2}>
								Use h/l or j/k to adjust
							</text>
							<box height={2}>
								<text fg="#00ff00">Ncrit: {ncrit()}</text>
							</box>
							<text fg="#666666" height={4}>
								Controls laminar-turbulent transition prediction. Lower values =
								earlier transition (more turbulent). Typical: 9 (clean tunnel),
								5-7 (free flight)
							</text>
							<box height={2}>
								<text fg="#00d0ff">
									{`Forced trip  top: ${(settings().xtrTop ?? 1) >= 1 ? "free" : (settings().xtrTop ?? 1).toFixed(2)}   bot: ${(settings().xtrBot ?? 1) >= 1 ? "free" : (settings().xtrBot ?? 1).toFixed(2)}`}
								</text>
							</box>
							<text fg="#555555" height={2}>
								{"Set forced transition via  :set xtr <top> [bot]   (1 = free)"}
							</text>
						</box>
					)}

					{/* Display Settings */}
					{activeSection() === "display" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Polar Display Settings
							</text>
							<text fg="#666666" height={2}>
								Use j/k to select, Space to toggle
							</text>
							<box height={2}>
								<text
									fg={
										displayOption() === "confidence"
											? "#ffffff"
											: displaySettings().showConfidence
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "confidence" ? "> " : "  "}[
									{displaySettings().showConfidence ? "x" : " "}] Show
									Confidence Intervals
								</text>
							</box>
							<box height={2}>
								<text
									fg={
										displayOption() === "transition"
											? "#ffffff"
											: displaySettings().showTransition
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "transition" ? "> " : "  "}[
									{displaySettings().showTransition ? "x" : " "}] Show
									Transition Points
								</text>
							</box>
							<box height={2}>
								<text
									fg={
										displayOption() === "cdp"
											? "#ffffff"
											: displaySettings().showCDp
												? "#00ff00"
												: "#888888"
									}
								>
									{displayOption() === "cdp" ? "> " : "  "}[
									{displaySettings().showCDp ? "x" : " "}] Show Pressure Drag
									(CDp)
								</text>
							</box>
							<box height={1} />
							<text fg="#666666" height={3}>
								These settings control what additional data is shown on polar
								plots and analysis results.
							</text>
						</box>
					)}

					{/* Appearance / Theme */}
					{activeSection() === "theme" && (
						<box flexDirection="column">
							<text fg={palette().text} attributes={TextAttributes.BOLD}>
								Appearance &amp; Theme Palette
							</text>
							<text fg={palette().dim} height={2}>
								j/k: live preview | Enter: apply &amp; save to config.toml | Ctrl+T cycles anywhere
							</text>
							<For each={THEME_LIST}>
								{(t, idx) => {
									const isSelected = () => idx() === themeIdx();
									return (
										<box flexDirection="column" marginBottom={1} flexShrink={0}>
											<box flexDirection="row" gap={1}>
												<text
													fg={isSelected() ? palette().primary : palette().text}
													attributes={isSelected() ? TextAttributes.BOLD : TextAttributes.NONE}
												>
													{isSelected() ? "[*] " : "[ ] "}
													{t.label} ({t.id})
												</text>
												<text fg={t.palette.primary}>██</text>
												<text fg={t.palette.secondary}>██</text>
												<text fg={t.palette.accent}>██</text>
												<text fg={t.palette.warning}>██</text>
												<text fg={t.palette.error}>██</text>
											</box>
											<text fg={palette().muted}>{"    "}{t.description}</text>
										</box>
									);
								}}
							</For>
						</box>
					)}

					{/* Chat Settings */}
					{activeSection() === "chat" && (
						<box flexDirection="column">
							<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
								Chat Settings
							</text>
							<text fg="#666666" height={2}>
								Use j/k to select, Space to toggle
							</text>
							<box height={2}>
								<text
									fg={
										chatOption() === "timestamps"
											? "#ffffff"
											: state.chatShowTimestamps
												? "#00ff00"
												: "#888888"
									}
								>
									{chatOption() === "timestamps" ? "> " : "  "}[
									{state.chatShowTimestamps ? "x" : " "}] Show Message
									Timestamps
								</text>
							</box>
							<box height={1} />
							<text fg="#666666" height={3}>
								Show the HH:MM time on each chat message. Also settable via
								:set timestamps on|off
							</text>
							<box height={2}>
								<text
									fg={
										chatOption() === "thinking"
											? "#ffffff"
											: state.chatShowThinking
												? "#00ff00"
												: "#888888"
									}
								>
									{chatOption() === "thinking" ? "> " : "  "}[
									{state.chatShowThinking ? "x" : " "}] Show Model
									Thinking
								</text>
							</box>
							<box height={1} />
							<text fg="#666666" height={3}>
								While an agent works, show its reasoning/status lines dimmed
								above the reply (headless agents only). :set thinking on|off
							</text>
							<box height={2}>
								<text
									fg={
										chatOption() === "vim"
											? "#ffffff"
											: state.editorVimMode
												? "#00ff00"
												: "#888888"
									}
								>
									{chatOption() === "vim" ? "> " : "  "}[
									{state.editorVimMode ? "x" : " "}] Vim Editing (global)
								</text>
							</box>
							<box height={1} />
							<text fg="#666666" height={3}>
								App-wide Vim editing for the chat composer and note editors —
								Alt+V or :set vim on|off (NOT chat-only)
							</text>
						</box>
					)}
				</scrollbox>
			</box>

			{/* Footer */}
			<box
				height={2}
				flexShrink={0}
				borderColor="#333333"
				border={["top"]}
				paddingLeft={2}
				flexDirection="row"
				alignItems="center"
			>
				<text fg="#888888">
					Re={settings().Re.toExponential(0)} | {settings().engine} | {settings().viscous ? "viscous" : "inviscid"} | {sweepMode() === "alpha" ? "α sweep" : "CL sweep"}
				</text>
			</box>
		</box>
	);
}
