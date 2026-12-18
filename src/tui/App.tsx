/**
 * Main AeroTUI Application Component
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
	untrack,
} from "solid-js";
import type { TabId } from "../core/types";
import { RE_PRESETS, closestReIdx } from "../core/types";
import { cfdPolarFailure } from "../core/cfd-status";
import { SELECTABLE_ENGINES, engineLabel, isCfdEngine } from "../core/engines";
import { renderSparkline } from "../visualization/ascii-charts";
import { renderPlotToBuffer } from "../visualization/kitty-airfoil-renderer";
import { type PlotSpec, polarSpecs } from "../visualization/plot-adapters";
import { spawnImageWindow } from "../visualization/plot-window";
import { closePersistentSession } from "../analysis/xfoil/persistent-wrapper";
import { shutdownXfoilPool } from "../analysis/xfoil/pool";
import { terminateAllXfoil } from "../analysis/xfoil/wrapper";
import { shutdownNeuralFoil } from "../analysis/neuralfoil/python-bridge";
import { clearVspSessionModel, shutdownVSPAero } from "../integrations/openvsp/service";
import {
	closeXfoilGraphics,
	showCpPlot,
	showGeometry,
	showPolarPlot,
} from "../visualization/xfoil-graphics";
import { CommandMode } from "./components/CommandMode";
import { GlobalSearchOverlay } from "./components/GlobalSearchOverlay";
import { ModelPalette } from "./components/ModelPalette";
import type { AICliTool } from "../integrations/ai-cli";
import { prefetchAgentCommandHelp } from "../integrations/ai-cli/commands";
import { handleExerciseChooserCtrlCKey, handleGlobalCtrlCKey, handleGlobalEscapeKey, handleGlobalVimModeKey } from "./global-interrupt-keys";
import {
	handleAnalysisGraphicsChord,
	type AnalysisGraphicsDeps,
} from "./analysis-graphics-keys";
import { installAppShutdown } from "./shutdown";
import { shutdownSetupSessions } from "./setup-session";
import { SetupOverlay } from "./components/SetupOverlay";
import { ExerciseChooser } from "./components/ExerciseChooser";
import { ExportOverlay } from "./components/ExportOverlay";
import { PparOverlay } from "./components/PparOverlay";
import { PointEditorOverlay } from "./components/PointEditorOverlay";
import { ScreenerOverlay } from "./components/ScreenerOverlay";
import { WingLltOverlay } from "./components/WingLltOverlay";
import { MissionOverlay } from "./components/MissionOverlay";
import { StabilityOverlay } from "./components/StabilityOverlay";
import { HelpOverlay } from "./components/HelpOverlay";
import { GuideOverlay } from "./components/GuideOverlay";
import { LearnOverlay } from "./components/LearnOverlay";
import { KittyPlotImage } from "./components/KittyPlotImage";
import {
	createSessionPersistenceScheduler,
	loadSession,
	mergeAnalysisSettings,
	type TuiSession,
} from "./session";
import { loadConfig } from "../config/loader";
import { SnapshotGallery } from "./components/design/SnapshotGallery";
import { FeaHistoryOverlay } from "./components/FeaHistoryOverlay";
import { FeaExplainOverlay } from "./components/FeaExplainOverlay";
import { DesignCompare } from "./components/design/DesignCompare";
import { AlphaDistEditor } from "./components/AlphaDistEditor";
import { savePlotWithStatus } from "./save-plot";
import { FigureStudio } from "./components/FigureStudio";
import { createAirfoil } from "../core/airfoil";
import { Layout } from "./components/Layout";
import { SettingsOverlay } from "./components/SettingsOverlay";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import {
	addPolarToComparison,
	bumpLayoutEpoch,
	clearComparisonPolars,
	analysisSourceLabel,
	closeCommandMode,
	closeGlobalSearch,
	openGlobalSearch,
	closeModelPalette,
	setAgentModel,
	agentModels,
	openTutorialList,
	restoreExerciseChooser,
	closeTutorialList,
	closeExport,
	closeHelp,
	closeSettings,
	cycleDisplayMode,
	cycleFocusLeft,
	cycleFocusRight,
	deselectPanel,
	engageFocusedPanelFromKeyboard,
	fetchBoundaryLayerData,
	getDisplayPoints,
	nextTab,
	openCommandMode,
	openExport,
	openSettings,
	POLAR_COLORS,
	prevTab,
	removePolarFromComparison,
	runPolarAnalysis,
	runQuickAnalysis,
	selectAirfoil,
	setFigureSettings,
	setActiveTab,
	setAlphaRange,
	setAnalysisSetting,
	setEditorVimMode,
	setEngine,
	setInputMode,
	setMach,
	setNcrit,
	setNumericInputActive,
	setReynolds,
	setStatusMessage,
	setViscousMode,
	shouldRunAirfoilActionKey,
	isPanelEngaged,
	state,
	batchState,
	toggleHelp,
	toggleGuide,
	openLearn,
	toggleShowAllPoints,
	openFigureStudio,
	openAlphaDist,
	setSessionRestored,
	isAnyOverlayOpen,
	cancelActiveChatRequest,
} from "./stores/appStore";
import { cancelCfdRun } from "./stores/cfdViewerStore";
import { cfdControls } from "./stores/cfdControlsStore";
import { AirfoilsTab } from "./tabs/AirfoilsTab";

// =============================================================================
// Terminal Shutdown (single coordinator — see ./shutdown)
// =============================================================================

/**
 * Properly clean up terminal state and exit. The re-entrant coordinator in
 * ./shutdown owns the ordering (flush session → cleanup → renderer destroy →
 * terminal restore → exit code) and the first-request-wins rule: the in-app
 * quit and external SIGINT/SIGTERM/SIGHUP (wired in src/index.tsx) share ONE
 * shutdown — a second signal can never double-destroy the renderer, and no raw
 * process.exit() bypasses the cleanup.
 */
import { ChatTab } from "./tabs/ChatTab";
import { CfdTab } from "./tabs/CfdTab";
import { DesignTab } from "./tabs/DesignTab";
import { GitTab } from "./tabs/GitTab";
import { VaultTab } from "./tabs/VaultTab";
import { VSPTab } from "./tabs/VSPTab";
import { restoreTerminalAfterShutdown } from "./terminalBackground";
import { getTheme, setTheme, getPalette } from "../config/theme";
import { TutorialOverlay, TutorialList } from "./components/TutorialOverlay";
import { tutorialState, startTutorial, isTutorialActive, handleTutorialEvent } from "../tutorials/store";
import { useGuardedKeyboard } from "./hooks/useGuardedKeyboard";

// =============================================================================
// Analysis Settings Panel
// =============================================================================

type SettingField =
	| "re"
	| "alpha_min"
	| "alpha_max"
	| "alpha_step"
	| "mach"
	| "ncrit";

/** Format Reynolds number for display (e.g., "500k", "1.5M") */
function formatReynolds(re: number): string {
	if (re >= 1000000) {
		const millions = re / 1000000;
		// Show decimal only if not a whole number
		return millions % 1 === 0 ? `${millions}M` : `${millions.toFixed(1)}M`;
	}
	const thousands = re / 1000;
	return thousands % 1 === 0 ? `${thousands}k` : `${thousands.toFixed(0)}k`;
}

function AnalysisSettingsPanel() {
	const settings = () => state.analysisSettings;
	const dimensions = useTerminalDimensions();
	const compact = () => dimensions().height < 34;
	const [selectedField, setSelectedField] = createSignal<SettingField>("re");
	const [selectedReIdx, setSelectedReIdx] = createSignal(closestReIdx(settings().Re));
	// Editing mode: when true, h/l adjust values instead of switching panels
	const [editing, setEditing] = createSignal(false);
	// Typing mode: when true, user is typing a numeric value directly
	const [isTyping, setIsTyping] = createSignal(false);
	const [typedValue, setTypedValue] = createSignal("");

	// Keep selectedReIdx in sync when settings.Re changes externally
	createEffect(() => {
		const newIdx = RE_PRESETS.findIndex((p) => p.value === settings().Re);
		if (newIdx !== -1 && newIdx !== selectedReIdx()) {
			setSelectedReIdx(newIdx);
		}
	});

	const fields = (): SettingField[] => [
		"re",
		"alpha_min",
		"alpha_max",
		"alpha_step",
		"mach",
		...(isCfdEngine(settings().engine) ? [] : ["ncrit" as const]),
	];
	createEffect(() => {
		if (isCfdEngine(settings().engine) && selectedField() === "ncrit") setSelectedField("mach");
	});

	// Enter/exit editing mode
	const enterEditing = () => {
		setEditing(true);
		setInputMode(true); // Block global h/l panel navigation
		setStatusMessage("Edit: j/k field, h/l adjust, i type, Esc exit");
	};

	const exitEditing = () => {
		setEditing(false);
		setIsTyping(false);
		setNumericInputActive(false);
		setInputMode(false);
		setStatusMessage(null);
	};

	// Start typing mode — reads current field value into string for editing
	const startTyping = () => {
		const s = settings();
		const field = selectedField();
		let initialValue: string;
		switch (field) {
			case "re":
				initialValue = String(s.Re);
				break;
			case "alpha_min":
				initialValue = String(s.alphaMin);
				break;
			case "alpha_max":
				initialValue = String(s.alphaMax);
				break;
			case "alpha_step":
				initialValue = String(s.alphaStep);
				break;
			case "mach":
				initialValue = String(s.Mach);
				break;
			case "ncrit":
				initialValue = String(s.Ncrit);
				break;
		}
		setTypedValue(initialValue);
		setIsTyping(true);
		setNumericInputActive(true);
		setStatusMessage("Type value, Enter to apply, Esc to cancel");
	};

	// Apply typed value — parses, clamps, and applies to the appropriate setting
	const applyTypedValue = () => {
		const value = Number.parseFloat(typedValue());
		if (Number.isNaN(value)) {
			setIsTyping(false);
			setNumericInputActive(false);
			setStatusMessage("Invalid number — cancelled");
			return;
		}

		const field = selectedField();
		const s = settings();
		switch (field) {
			case "re": {
				const clampedRe = Math.max(10000, Math.min(20000000, Math.round(value)));
				setReynolds(clampedRe);
				// Update preset index to closest
				const closestIdx = RE_PRESETS.reduce((best, preset, idx) => {
					const bestDiff = Math.abs(RE_PRESETS[best].value - clampedRe);
					const thisDiff = Math.abs(preset.value - clampedRe);
					return thisDiff < bestDiff ? idx : best;
				}, 0);
				setSelectedReIdx(closestIdx);
				setStatusMessage(`Reynolds set to ${formatReynolds(clampedRe)}`);
				break;
			}
			case "alpha_min": {
				const clamped = Math.max(-20, Math.min(25, value));
				setAlphaRange(clamped, s.alphaMax, s.alphaStep);
				setStatusMessage(`Alpha min set to ${clamped}deg`);
				break;
			}
			case "alpha_max": {
				const clamped = Math.max(-20, Math.min(25, value));
				setAlphaRange(s.alphaMin, clamped, s.alphaStep);
				setStatusMessage(`Alpha max set to ${clamped}deg`);
				break;
			}
			case "alpha_step": {
				const clamped = Math.max(0.25, Math.min(5, value));
				setAlphaRange(s.alphaMin, s.alphaMax, clamped);
				setStatusMessage(`Alpha step set to ${clamped}deg`);
				break;
			}
			case "mach": {
				const clamped = Math.max(0, Math.min(0.9, value));
				setMach(clamped);
				setStatusMessage(`Mach set to ${clamped.toFixed(2)}`);
				break;
			}
			case "ncrit": {
				const clamped = Math.max(1, Math.min(14, Math.round(value)));
				setNcrit(clamped);
				setStatusMessage(`Ncrit set to ${clamped}`);
				break;
			}
		}
		setIsTyping(false);
		setNumericInputActive(false);
	};

	// Keyboard navigation for settings
	useGuardedKeyboard("base", (key) => {

		// Only handle keys when in analysis tab's browser panel
		if (!isPanelEngaged("browser") || state.activeTab !== "analysis") {
			// Exit editing if we lose focus
			if (editing()) exitEditing();
			return;
		}

		const field = selectedField();
		const fieldIdx = fields().indexOf(field);

		// TYPING MODE: intercept all keys for numeric input
		if (isTyping()) {
			if (key.name === "escape") {
				setIsTyping(false);
				setNumericInputActive(false);
				setStatusMessage("Edit: j/k field, h/l adjust, i type, Esc exit");
				return;
			}
			if (key.name === "return") {
				applyTypedValue();
				return;
			}
			if (key.name === "backspace") {
				setTypedValue((prev) => prev.slice(0, -1));
				return;
			}
			// Accept numeric chars, decimal, scientific notation, sign
			if (key.sequence && /^[\d.eE\-+]$/.test(key.sequence)) {
				setTypedValue((prev) => prev + key.sequence);
				return;
			}
			// Consume all other keys in typing mode
			return;
		}

		// Handle escape to exit editing mode
		if (key.name === "escape") {
			if (editing()) {
				exitEditing();
				return;
			}
		}

		// Handle Enter to enter editing mode (or apply Re preset if already editing)
		if (key.name === "return") {
			if (!editing()) {
				enterEditing();
				return;
			}
			// If editing and on Re field, apply preset immediately
			if (field === "re") {
				setReynolds(RE_PRESETS[selectedReIdx()].value);
				setStatusMessage(
					`Reynolds set to ${RE_PRESETS[selectedReIdx()].label}`,
				);
			}
			return;
		}

		// These keys work regardless of editing mode
		switch (key.name) {
			// Quick toggles always work
			case "v": {
				const viscous = !settings().viscous;
				setViscousMode(viscous);
				setStatusMessage(`Viscous: ${viscous ? "ON" : "OFF"}`);
				return;
			}
			case "n":
				setEngine("neuralfoil");
				setStatusMessage("Engine: NeuralFoil");
				return;
			case "x":
				setEngine("xfoil");
				setStatusMessage("Engine: XFOIL");
				return;
		}

		// If NOT editing, only allow Enter to start editing (already handled above)
		// Don't handle j/k/h/l here - let them pass through to global handler
		if (!editing()) {
			return;
		}

		// EDITING MODE:
		// j/k (down/up) = navigate fields
		// h/l (left/right) = decrease/increase values
		// i = enter typing mode for exact numeric input
		switch (key.name) {
			// i enters typing mode for the current field
			case "i":
				startTyping();
				break;

			// j/k navigates between fields (down/up in list)
			case "j":
			case "down":
				setSelectedField(fields()[Math.min(fieldIdx + 1, fields().length - 1)]);
				break;
			case "k":
			case "up":
				setSelectedField(fields()[Math.max(fieldIdx - 1, 0)]);
				break;

			// h/l adjusts values (left=decrease, right=increase)
			case "h":
			case "left":
				adjustField(field, -1);
				break;
			case "l":
			case "right":
				adjustField(field, 1);
				break;

			case "tab":
				// Tab cycles through fields
				if (key.shift) {
					setSelectedField(
						fields()[(fieldIdx - 1 + fields().length) % fields().length],
					);
				} else {
					setSelectedField(fields()[(fieldIdx + 1) % fields().length]);
				}
				break;
		}
	});

	const adjustField = (field: SettingField, dir: number) => {
		const s = settings();
		switch (field) {
			case "re": {
				// Fine-grained Re control:
				// - Small steps: 10k increments for Re < 200k
				// - Medium steps: 50k increments for Re 200k-1M
				// - Large steps: 500k increments for Re > 1M
				const currentRe = s.Re;
				let step: number;
				if (currentRe < 200000) {
					step = 10000; // 10k steps for small Re
				} else if (currentRe < 1000000) {
					step = 50000; // 50k steps for medium Re
				} else {
					step = 500000; // 500k steps for large Re
				}
				
				const newRe = Math.max(10000, Math.min(20000000, currentRe + dir * step));
				setReynolds(newRe);
				
				// Update preset index to closest preset (for display purposes)
				const closestIdx = RE_PRESETS.reduce((best, preset, idx) => {
					const bestDiff = Math.abs(RE_PRESETS[best].value - newRe);
					const thisDiff = Math.abs(preset.value - newRe);
					return thisDiff < bestDiff ? idx : best;
				}, 0);
				setSelectedReIdx(closestIdx);
				break;
			}
			case "alpha_min":
				setAlphaRange(Math.max(-20, s.alphaMin + dir), s.alphaMax, s.alphaStep);
				break;
			case "alpha_max":
				setAlphaRange(s.alphaMin, Math.min(25, s.alphaMax + dir), s.alphaStep);
				break;
			case "alpha_step":
				setAlphaRange(
					s.alphaMin,
					s.alphaMax,
					Math.max(0.25, Math.min(5, s.alphaStep + dir * 0.25)),
				);
				break;
			case "mach":
				setMach(Math.max(0, Math.min(0.9, s.Mach + dir * 0.01)));
				break;
			case "ncrit":
				setNcrit(Math.max(1, Math.min(14, s.Ncrit + dir)));
				break;
		}
	};

	const isSelected = (f: SettingField) => selectedField() === f;

	return (
		<box padding={compact() ? 0 : 1} flexDirection="column" flexShrink={0}>
			<box flexDirection="row" justifyContent="space-between" flexShrink={0}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					Analysis Settings
				</text>
				{editing() && (
					<text fg="#ff8800" attributes={TextAttributes.BOLD}>
						[EDIT]
					</text>
				)}
			</box>
			<box height={1} flexShrink={0} />

			{/* Engine selection — derived from the shared engine registry so this
			    list can never drift from the settings overlay / command palette.
			    flexShrink={0} on every row: without it, a narrow panel compressed
			    the rows onto each other ("Ne[x]lXFOIL"). */}
			<Show when={!compact()} fallback={
				<box flexDirection="column" flexShrink={0}>
					<text fg="#00ff88" flexShrink={0}>Engine: {engineLabel(settings().engine)}</text>
					<text fg="#888888" flexShrink={0}>Ctrl+S: choose engine</text>
				</box>
			}>
			<text fg="#888888" flexShrink={0}>Engine:</text>
			<For each={SELECTABLE_ENGINES}>
				{(e) => (
					<text
						fg={settings().engine === e.value ? "#00ff88" : "#666666"}
						flexShrink={0}
					>
						{settings().engine === e.value ? ">" : " "} [{e.keyHint}] {e.label}
					</text>
				)}
			</For>
			</Show>
			<box height={1} />

			{/* Viscous toggle */}
			<text fg={settings().viscous ? "#00ff88" : "#ff8800"}>
				[v] Viscous: {settings().viscous ? "ON" : "OFF"}
			</text>
			<box height={1} />

			{/* Reynolds */}
			<text
				fg={isSelected("re") ? (editing() ? "#ffffff" : "#aaaaaa") : "#888888"}
			>
				{isSelected("re") ? ">" : " "} Reynolds:{" "}
				{isSelected("re") && isTyping() ? `[${typedValue()}_]` : formatReynolds(settings().Re)}{" "}
				{isSelected("re") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			{/* Alpha range */}
			<text
				fg={
					isSelected("alpha_min")
						? editing()
							? "#ffffff"
							: "#aaaaaa"
						: "#888888"
				}
			>
				{isSelected("alpha_min") ? ">" : " "} alpha min:{" "}
				{isSelected("alpha_min") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaMin}deg`}{" "}
				{isSelected("alpha_min") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>
			<text
				fg={
					isSelected("alpha_max")
						? editing()
							? "#ffffff"
							: "#aaaaaa"
						: "#888888"
				}
			>
				{isSelected("alpha_max") ? ">" : " "} alpha max:{" "}
				{isSelected("alpha_max") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaMax}deg`}{" "}
				{isSelected("alpha_max") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>
			<text
				fg={
					isSelected("alpha_step")
						? editing()
							? "#ffffff"
							: "#aaaaaa"
						: "#888888"
				}
			>
				{isSelected("alpha_step") ? ">" : " "} alpha step:{" "}
				{isSelected("alpha_step") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaStep}deg`}{" "}
				{isSelected("alpha_step") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			{/* Mach */}
			<text
				fg={
					isSelected("mach") ? (editing() ? "#ffffff" : "#aaaaaa") : "#888888"
				}
			>
				{isSelected("mach") ? ">" : " "} Mach:{" "}
				{isSelected("mach") && isTyping() ? `[${typedValue()}_]` : settings().Mach.toFixed(2)}{" "}
				{isSelected("mach") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			<Show when={!isCfdEngine(settings().engine)} fallback={<text fg="#666666" flexShrink={0}>Ncrit: n/a (CFD)</text>}>
			{/* Ncrit */}
			<text
				fg={
					isSelected("ncrit") ? (editing() ? "#ffffff" : "#aaaaaa") : "#888888"
				}
			>
				{isSelected("ncrit") ? ">" : " "} Ncrit:{" "}
				{isSelected("ncrit") && isTyping() ? `[${typedValue()}_]` : String(settings().Ncrit)}{" "}
				{isSelected("ncrit") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			</Show>
			<box flexGrow={1} />
			<Show
				when={editing()}
				fallback={<text fg="#555555">{compact() ? "Enter: edit flow settings" : "[Enter] edit | [v]isc [n]f [x]foil"}</text>}
			>
				<Show
					when={isTyping()}
					fallback={<text fg="#888888">j/k field | h/l adjust | i type | Esc exit</text>}
				>
					<text fg="#00ff88">Type value | Enter apply | Esc cancel</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Analysis Tab Components
// =============================================================================

// Compact tab labels for the analysis-tab center views (data + polar plots).
const ANALYSIS_PLOT_LABELS: Record<string, string> = {
	"cl-alpha": "CL-α",
	"drag-polar": "drag",
	"cm-alpha": "CM-α",
	"ld-alpha": "L/D",
	"xtr-alpha": "Xtr",
	"cd-breakdown": "CDp",
	"sweep-cl": "CL",
	"sweep-cd": "CD",
	"sweep-ld": "L/D",
	"sweep-cm": "CM",
};

// A no-series spec whose only job is to draw the airfoil — the data view's filler.
const AIRFOIL_VIEW_SPEC: PlotSpec = { id: "airfoil", title: "airfoil", series: [], opts: {} };

export function AnalysisTab() {
	const dimensions = useTerminalDimensions();
	const compact = () => dimensions().height < 34;
	const polar = () => state.currentPolar;
	const airfoil = () => state.selectedAirfoil;
	const loading = () => state.loading;
	const settings = () => state.analysisSettings;
	const displaySettings = () => state.polarDisplaySettings;
	const comparisonPolars = () => state.comparisonPolars;
	
	// View mode: "table" for data table, "compare" for comparison view
	const [viewMode, setViewMode] = createSignal<"table" | "compare">("table");
	// Selected comparison polar index for removal
	const [selectedCompareIdx, setSelectedCompareIdx] = createSignal(0);

	// Center view: 0 = data (table/compare), 1.. = polar plots (current + any
	// comparison polars overlaid) drawn as kitty images. Cycle with "." / ",".
	const [plotIdx, setPlotIdx] = createSignal(0);
	const [analysisLayoutTick, setAnalysisLayoutTick] = createSignal(0);
	const plotViews = createMemo<PlotSpec[]>(() => {
		const p = polar();
		const all = p ? [p, ...comparisonPolars()] : comparisonPolars();
		return all.length ? polarSpecs(all) : [];
	});
	const activePlot = createMemo<PlotSpec | null>(() => {
		const specs = plotViews();
		const i = Math.min(plotIdx(), specs.length);
		return i > 0 ? specs[i - 1] : null;
	});
	const plotTabs = createMemo(() => [
		"data",
		...plotViews().map((s) => ANALYSIS_PLOT_LABELS[s.id] ?? s.title),
	]);
	const activeTabIdx = createMemo(() => Math.min(plotIdx(), plotViews().length));

	// Get display points based on settings
	const displayPoints = createMemo(() => getDisplayPoints());

	// Computed polar characteristics
	const polarInfo = createMemo(() => {
		const p = polar();
		if (!p || p.points.length === 0 || cfdPolarFailure(p)) return null;

		const pts = p.points;
		const lastIdx = pts.length - 1;
		const CLmax = Math.max(...pts.map((pt) => pt.CL));
		const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
		const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
		const LDmax = Math.max(...LDs.map((d) => d.ld));
		const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
		const CDmin = Math.min(...pts.map((pt) => pt.CD));

		// Find zero-lift alpha
		let alpha0 = 0;
		for (let i = 1; i < pts.length; i++) {
			if (
				(pts[i - 1].CL <= 0 && pts[i].CL >= 0) ||
				(pts[i - 1].CL >= 0 && pts[i].CL <= 0)
			) {
				const t = -pts[i - 1].CL / (pts[i].CL - pts[i - 1].CL);
				alpha0 = pts[i - 1].alpha + t * (pts[i].alpha - pts[i - 1].alpha);
				break;
			}
		}

		return {
			firstAlpha: pts[0].alpha,
			lastAlpha: pts[lastIdx].alpha,
			CLmax,
			CLmaxAlpha: CLmaxPt?.alpha ?? 0,
			LDmax,
			LDmaxAlpha: LDmaxPt?.alpha ?? 0,
			LDmaxCL: LDmaxPt?.CL ?? 0,
			CDmin,
			alpha0,
			pointCount: pts.length,
		};
	});
	
	// Compute characteristics for all polars (current + comparison) for the comparison view
	const allPolarStats = createMemo(() => {
		const all: Array<{
			polar: typeof polar extends () => infer T ? T : never;
			color: string;
			CLmax: number;
			CLmaxAlpha: number;
			LDmax: number;
			LDmaxAlpha: number;
			CDmin: number;
		}> = [];
		
		const currentP = polar();
		if (currentP && currentP.points.length > 0 && !cfdPolarFailure(currentP)) {
			const pts = currentP.points;
			const CLmax = Math.max(...pts.map((pt) => pt.CL));
			const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
			const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
			const LDmax = Math.max(...LDs.map((d) => d.ld));
			const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
			const CDmin = Math.min(...pts.map((pt) => pt.CD));
			
			all.push({
				polar: currentP,
				color: POLAR_COLORS[0],
				CLmax,
				CLmaxAlpha: CLmaxPt?.alpha ?? 0,
				LDmax,
				LDmaxAlpha: LDmaxPt?.alpha ?? 0,
				CDmin,
			});
		}
		
		comparisonPolars().forEach((cp, i) => {
			if (cp.points.length > 0 && !cfdPolarFailure(cp)) {
				const pts = cp.points;
				const CLmax = Math.max(...pts.map((pt) => pt.CL));
				const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
				const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
				const LDmax = Math.max(...LDs.map((d) => d.ld));
				const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
				const CDmin = Math.min(...pts.map((pt) => pt.CD));
				
				all.push({
					polar: cp,
					color: POLAR_COLORS[(i + 1) % POLAR_COLORS.length],
					CLmax,
					CLmaxAlpha: CLmaxPt?.alpha ?? 0,
					LDmax,
					LDmaxAlpha: LDmaxPt?.alpha ?? 0,
					CDmin,
				});
			}
		});
		
		return all;
	});

	const formatPolarRow = (p: {
		alpha: number;
		CL: number;
		CD: number;
		CM: number;
	}) =>
		// Right-align every column with padStart so the leading "-" can't shift the
		// digits (a separate sign space + padStart used to over-pad positives by 1).
		`${p.alpha.toFixed(1).padStart(6)}  ${p.CL.toFixed(4).padStart(8)}  ${p.CD.toFixed(5).padStart(8)}  ${p.CM.toFixed(4).padStart(8)}  ${(p.CD > 0 ? p.CL / p.CD : 0).toFixed(1).padStart(7)}`;

	// Handle keyboard in main panel
	useGuardedKeyboard("base", (key) => {
		if (state.activeTab !== "analysis") return;
		// Don't fire action keys (c/w/./Shift+S/…) while a value is being typed into
		// the settings panel — they'd hijack the numeric input.
		if (state.inputMode) return;

		// Plain 'c' toggles comparison. Shift+C belongs to the App-owned Cp chord.
		if (key.name === "c" && !key.shift) {
			setViewMode(viewMode() === "table" ? "compare" : "table");
			return;
		}

		// Cycle the center view: data <-> polar plots (CL-α / drag / CM-α / L/D).
		if (key.sequence === "." || key.sequence === ",") {
			const n = plotViews().length + 1;
			if (n > 1) setPlotIdx((plotIdx() + (key.sequence === "." ? 1 : -1) + n) % n);
			return;
		}

		// Shift+F — Figure Studio: live-styled 2×2 figure board + keyboard menu.
		if ((key.name === "f" && key.shift) || key.name === "F") {
			openFigureStudio();
			return;
		}
		// Shift+D — Alpha point-distribution editor (place polar points per region).
		if ((key.name === "d" && key.shift) || key.name === "D") {
			openAlphaDist();
			return;
		}
		// Pop the active plot to its own window.
		if (key.name === "w") {
			const spec = activePlot();
			if (spec) {
				setTimeout(() => {
					try {
						const buf = renderPlotToBuffer(spec.series, {
							width: 960,
							height: 720,
							backgroundColor: "#0a0a1a",
							...spec.opts,
						});
						// Include the airfoil name (like the Shift+S save below) — a
						// spec-id-only name ("cl-alpha") drops which airfoil it's for and
						// collides/accumulates across airfoils in the window's temp dir.
						void spawnImageWindow(buf, `${airfoil()?.name ?? "airfoil"}-${spec.id}`);
					} catch {
						/* best-effort */
					}
				}, 0);
			}
			return;
		}
		// Save the active plot as a kept PNG under the project vault.
		// Shift+S arrives as name "s" + shift, not name "S".
		if (key.name === "s" && key.shift) {
			const spec = activePlot();
			if (spec) {
				setTimeout(() => {
					try {
						const buf = renderPlotToBuffer(spec.series, {
							width: 960,
							height: 720,
							backgroundColor: "#0a0a1a",
							...spec.opts,
						});
						void savePlotWithStatus(buf, `${airfoil()?.name ?? "airfoil"}-${spec.id}`);
					} catch {
						/* best-effort */
					}
				}, 0);
			}
			return;
		}

		if (!isPanelEngaged("main")) return;

		switch (key.name) {
			case "t":
				toggleShowAllPoints();
				break;

			// Add current polar to comparison with '+' or '='
			case "+":
			case "=":
				if (polar()) {
					addPolarToComparison();
				}
				break;
			
			// Navigate comparison list in compare view
			case "j":
			case "down":
				if (viewMode() === "compare" && comparisonPolars().length > 0) {
					setSelectedCompareIdx(
						Math.min(selectedCompareIdx() + 1, comparisonPolars().length - 1)
					);
				}
				break;
			case "k":
			case "up":
				if (viewMode() === "compare") {
					setSelectedCompareIdx(Math.max(selectedCompareIdx() - 1, 0));
				}
				break;
			
			// Remove selected from comparison with '-' or 'backspace'
			case "-":
			case "backspace":
				if (viewMode() === "compare" && comparisonPolars().length > 0) {
					removePolarFromComparison(selectedCompareIdx());
					setSelectedCompareIdx(
						Math.min(selectedCompareIdx(), Math.max(0, comparisonPolars().length - 2))
					);
				}
				break;
			
			// Clear all comparisons with Shift+X
			case "X":
				if (viewMode() === "compare") {
					clearComparisonPolars();
					setSelectedCompareIdx(0);
				}
				break;
		}
	});

	return {
		browser: <AnalysisSettingsPanel />,
		main: (
			<box padding={1} flexDirection="column" flexGrow={1}>
				{/* Header with view toggle */}
				<box flexDirection="row" justifyContent="space-between">
					<box flexDirection="row" gap={2}>
						<text fg="#00aaff" attributes={TextAttributes.BOLD}>
							{viewMode() === "table" ? (compact() ? "Polar" : "Polar Analysis") : "Comparison"}
							{polar() && viewMode() === "table" ? ` - ${polar()?.airfoil.name}` : ""}
						</text>
						<Show when={comparisonPolars().length > 0}>
							<text fg="#ff8800">({comparisonPolars().length} comparing)</text>
						</Show>
					</box>
					<text fg="#666666">
						{compact() ? "c: compare" : viewMode() === "table" ? "[c]ompare [+]add" : "[c]table [-]remove [X]clear"}
					</text>
				</box>
				<box height={1} />

				{/* Plot-view tab bar: "data" + each polar plot; active highlighted.
				    Cycle with "." / "," ; "w" pops the active plot to a window. */}
				<Show when={plotViews().length > 0}>
					<box flexDirection="row" gap={1} flexWrap="wrap" paddingBottom={1}>
						<For each={plotTabs()}>
							{(tab, i) => (
								<text
									fg={i() === activeTabIdx() ? "#0a0a1a" : "#777777"}
									bg={i() === activeTabIdx() ? "#00d0ff" : undefined}
								>
									{` ${tab} `}
								</text>
							)}
						</For>
					</box>
				</Show>

				<Show when={loading()}>
					<text fg="#ffff00">Generating polar ({settings().engine})...</text>
				</Show>

				{/* TABLE VIEW */}
				<Show when={!loading() && plotIdx() === 0 && viewMode() === "table"}>
					<Show when={polar() && polar()!.points.length > 0}>
						<text fg="#888888">
							Re={polar()?.Re.toExponential(0)} M={polar()?.Mach} Ncrit=
							{polar()?.cfd ? "n/a" : polar()?.Ncrit} | alpha={polar()?.points[0]?.alpha}deg to{" "}
							{polar()?.points.at(-1)?.alpha}deg |{settings().engine}
						</text>
						<box height={1} />

						{/* Polar table header (widths match formatPolarRow) */}
						<Show when={polar()?.cfd}>
							<text fg="#ffaa44" flexShrink={0}>CFD: {polar()?.convergenceStats?.convergedPoints ?? 0}/{polar()?.cfd?.requestedPoints} converged</text>
							<text fg="#ffaa44" flexShrink={0}>{[...new Set(polar()?.points.map(point => point.cfd?.support))].join(", ")}</text>
						</Show>
						<text fg="#666666">
							{`${"α".padStart(6)}  ${"CL".padStart(8)}  ${"CD".padStart(8)}  ${"CM".padStart(8)}  ${"L/D".padStart(7)}`}
						</text>
						<text fg="#444444">
							{"─────────────────────────────────────────────"}
						</text>

						{/* Polar data points */}
						<For each={displayPoints()}>
							{(p) => <text fg="#ffffff">{formatPolarRow(p)}</text>}
						</For>

						<Show
							when={
								displaySettings().maxPoints > 0 &&
								polar() &&
								(polar()?.points.length ?? 0) > displaySettings().maxPoints
							}
						>
							<text fg="#666666">
								... {(polar()?.points.length ?? 0) - displaySettings().maxPoints}{" "}
								more (press 't' for all)
							</text>
						</Show>
					</Show>

					<Show when={!polar()}>
						<Show when={!compact()} fallback={
							<box flexDirection="column" flexShrink={0} paddingBottom={1}>
								<text fg="#888888" flexShrink={0}>No polar yet.</text>
								<text fg="#888888" flexShrink={0}>{airfoil() ? "p: generate polar" : "1: select an airfoil"}</text>
								<text fg="#888888" flexShrink={0}>Ctrl+S: settings</text>
							</box>
						}>
						<text flexShrink={0} fg="#888888">No polar data available</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg="#666666">Generate a polar:</text>
						<text flexShrink={0} fg="#555555">1. Select an airfoil in the Airfoils tab</text>
						<text flexShrink={0} fg="#555555">2. Configure settings in the left panel</text>
						<text flexShrink={0} fg="#555555">3. Press 'p' to generate polar</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg="#666666">Current settings:</text>
						<text flexShrink={0} fg="#555555">- Engine: {settings().engine}</text>
						<text flexShrink={0} fg="#555555">- Re: {settings().Re.toExponential(0)}</text>
						<text flexShrink={0} fg="#555555">
							- Viscous: {settings().viscous ? "Yes" : "No"}
						</text>
						<text flexShrink={0} fg="#555555">
							- Alpha: {settings().alphaMin}deg to {settings().alphaMax}deg (step
							{settings().alphaStep}deg)
						</text>
						</Show>
					</Show>

					<box
						id="analysis-airfoil-box"
						flexGrow={1}
						minHeight={8}
						border
						borderColor="#333333"
						onSizeChange={() => setAnalysisLayoutTick((value) => value + 1)}
					/>
				</Show>

				{/* COMPARISON VIEW */}
				<Show when={!loading() && plotIdx() === 0 && viewMode() === "compare"}>
					<Show when={allPolarStats().length > 0}>
						{/* Count + what each row shows, so it's clearly N polars */}
						<text fg="#00aaff">
							{`Comparing ${allPolarStats().length} polar${allPolarStats().length === 1 ? "" : "s"} — one row per polar, each in its colour`}
						</text>
						<box height={1} />
						<text fg="#666666">
							{"   Airfoil           Re     CL_max  L/D    CL-vs-α curve"}
						</text>
						<text fg="#444444">
							{"──────────────────────────────────────────────────────"}
						</text>

						{/* Current polar (always first, green) */}
						<Show when={polar()}>
							<text fg={POLAR_COLORS[0]}>
								{"●  "}
								{(polar()?.airfoil.name ?? "").padEnd(16).slice(0, 16)}{" "}
								{formatReynolds(polar()?.Re ?? 0).padStart(6)}{" "}
								{(allPolarStats()[0]?.CLmax ?? 0).toFixed(2).padStart(6)}{" "}
								{(allPolarStats()[0]?.LDmax ?? 0).toFixed(0).padStart(4)}{"  "}
								{renderSparkline(
									(polar()?.points ?? []).map((pt) => pt.CL),
									20,
								)}
							</text>
						</Show>

						{/* Comparison polars */}
						<For each={comparisonPolars()}>
							{(cp, i) => {
								const isSelected = () => i() === selectedCompareIdx();
								const color = POLAR_COLORS[(i() + 1) % POLAR_COLORS.length];
								const stats = () => allPolarStats()[i() + 1];
								return (
									<text fg={isSelected() ? "#ffffff" : color}>
										{isSelected() ? "▶  " : "●  "}
										{cp.airfoil.name.padEnd(16).slice(0, 16)}{" "}
										{formatReynolds(cp.Re).padStart(6)}{" "}
										{(stats()?.CLmax ?? 0).toFixed(2).padStart(6)}{" "}
										{(stats()?.LDmax ?? 0).toFixed(0).padStart(4)}{"  "}
										{renderSparkline(cp.points.map((pt) => pt.CL), 20)}
									</text>
								);
							}}
						</For>

						<box height={1} />
						<text fg="#555555">
							j/k: select · -: remove · Shift+X: clear · c: back to table
						</text>
					</Show>

					<Show when={allPolarStats().length === 0}>
						<text fg="#888888">No polars to compare</text>
						<box height={2} />
						<text fg="#666666">To compare polars:</text>
						<text fg="#555555">1. Generate a polar with 'p'</text>
						<text fg="#555555">2. Press '+' to add it to comparison</text>
						<text fg="#555555">3. Select another airfoil, generate, add</text>
						<text fg="#555555">4. Press 'c' to view comparison</text>
					</Show>
				</Show>

				{/* PLOT VIEW (center): the active polar plot, big. The painter is
				    always mounted and clears itself when the view/tab is hidden. */}
				<Show when={!loading() && plotIdx() > 0}>
					<box
						id="analysis-plot-box"
						flexGrow={1}
						minHeight={10}
						border
						borderColor="#333333"
						title={activePlot()?.title ?? ""}
						titleAlignment="left"
						onSizeChange={() => setAnalysisLayoutTick((v) => v + 1)}
					/>
				</Show>
				<KittyPlotImage
					spec={activePlot}
					boxId="analysis-plot-box"
					imageId={4343}
					active={() => state.activeTab === "analysis" && plotIdx() > 0}
					layoutTick={analysisLayoutTick}
					airfoil={() => airfoil()?.coordinates}
				/>
				{/* Airfoil section filling the data view's space below the table. */}
				<KittyPlotImage
					spec={() =>
						plotIdx() === 0 && viewMode() === "table" && airfoil()
							? AIRFOIL_VIEW_SPEC
							: null
					}
					boxId="analysis-airfoil-box"
					imageId={4344}
					active={() =>
						state.activeTab === "analysis" &&
						plotIdx() === 0 &&
						viewMode() === "table" &&
						!!airfoil()
					}
					layoutTick={analysisLayoutTick}
					airfoil={() => airfoil()?.coordinates}
				/>
			</box>
		),
		results: (
			<box padding={1} flexDirection="column">
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					{viewMode() === "table" ? "Characteristics" : "Legend"}
				</text>
				<box height={1} />

				{/* TABLE VIEW - Show characteristics */}
				<Show when={viewMode() === "table"}>
					<Show when={polarInfo()}>
						<text fg="#ffffff">CL_max: {polarInfo()?.CLmax.toFixed(3)}</text>
						<text fg="#888888">
							{" "}
							at alpha = {polarInfo()?.CLmaxAlpha.toFixed(1)}deg
						</text>
						<box height={1} />
						<text fg="#ffffff">L/D_max: {polarInfo()?.LDmax.toFixed(1)}</text>
						<text fg="#888888">
							{" "}
							at alpha = {polarInfo()?.LDmaxAlpha.toFixed(1)}deg
						</text>
						<text fg="#888888"> CL = {polarInfo()?.LDmaxCL.toFixed(3)}</text>
						<box height={1} />
						<text fg="#ffffff">CD_min: {polarInfo()?.CDmin.toFixed(5)}</text>
						<box height={1} />
						<text fg="#ffffff">alpha_0: {polarInfo()?.alpha0.toFixed(2)}deg</text>
						<box height={1} />
						<text fg="#666666">Source: {analysisSourceLabel(polar()?.source)}</text>
						<text fg="#666666">Points: {polarInfo()?.pointCount}</text>

						<box flexGrow={1} />
						<text fg="#555555">[e] Export polar</text>
						<text fg="#555555">[+] Add to</text>
						<text fg="#555555">comparison</text>
					</Show>

					<Show when={polar()?.cfd && !polarInfo()}>
						<text fg="#ffaa44" flexShrink={0}>CFD diagnostic</text>
						<text fg="#888888" flexShrink={0}>Performance unavailable until the sweep converges.</text>
						<text fg="#888888" flexShrink={0}>{polar()?.points.length} raw points retained.</text>
					</Show>
					<Show when={!polarInfo() && !polar()?.cfd && airfoil()}>
						<text fg="#888888">Press 'p' to generate</text>
						<text fg="#888888">polar for {airfoil()?.name}</text>
					</Show>

					<Show when={!polarInfo() && !airfoil()}>
						<text fg="#666666">Select an airfoil first</text>
					</Show>
				</Show>

				{/* COMPARE VIEW - Show legend */}
				<Show when={viewMode() === "compare"}>
					<Show when={polar()}>
						<text fg={POLAR_COLORS[0]} attributes={TextAttributes.BOLD}>
							* {polar()?.airfoil.name}
						</text>
						<text fg="#555555">  (current)</text>
					</Show>
					
					<For each={comparisonPolars()}>
						{(cp, i) => (
							<box flexDirection="column">
								<text fg={POLAR_COLORS[(i() + 1) % POLAR_COLORS.length]}>
									* {cp.airfoil.name}
								</text>
								<text fg="#555555">
									{"  "}Re={formatReynolds(cp.Re)}
								</text>
							</box>
						)}
					</For>

					<box height={1} />
					<Show when={allPolarStats().length >= 2}>
						<text fg="#666666">Δ Best vs Current:</text>
						{(() => {
							const stats = allPolarStats();
							if (stats.length < 2) return null;
							const current = stats[0];
							const bestLDmax = Math.max(...stats.map(s => s.LDmax));
							const bestCLmax = Math.max(...stats.map(s => s.CLmax));
							const bestCDmin = Math.min(...stats.map(s => s.CDmin));
							const deltaLD = ((bestLDmax - current.LDmax) / current.LDmax * 100);
							const deltaCL = ((bestCLmax - current.CLmax) / current.CLmax * 100);
							const deltaCD = ((bestCDmin - current.CDmin) / current.CDmin * 100);
							return (
								<>
									<text fg={deltaLD > 0 ? "#00ff88" : deltaLD < 0 ? "#ff4444" : "#888888"}>
										L/D: {deltaLD >= 0 ? "+" : ""}{deltaLD.toFixed(1)}%
									</text>
									<text fg={deltaCL > 0 ? "#00ff88" : deltaCL < 0 ? "#ff4444" : "#888888"}>
										CL: {deltaCL >= 0 ? "+" : ""}{deltaCL.toFixed(1)}%
									</text>
									<text fg={deltaCD < 0 ? "#00ff88" : deltaCD > 0 ? "#ff4444" : "#888888"}>
										CD: {deltaCD >= 0 ? "+" : ""}{deltaCD.toFixed(1)}%
									</text>
								</>
							);
						})()}
					</Show>
					
					<box flexGrow={1} />
					<text fg="#555555">[Shift+P] XFOIL</text>
					<text fg="#555555">polar plots</text>
				</Show>
			</box>
		),
	};
}

// DesignTab is now imported from './tabs/DesignTab'
// ChatTab is now imported from './tabs/ChatTab'

// VSPTab provides OpenVSP 3D aircraft geometry integration

// =============================================================================
// Tab Content Selector
// =============================================================================

// GitTab is now imported from './tabs/GitTab'

const analysisGraphicsDeps: AnalysisGraphicsDeps = {
	fetchBoundaryLayerData,
	showCpPlot,
	showPolarPlot,
	setStatusMessage,
};

function getTabContent(tabId: TabId) {
	// Each tab is a function that builds its {browser, main, results} panels and
	// owns its internal signals. Call it untracked so this memo depends only on
	// `tabId` — otherwise a tab's own state changes would recompute the memo and
	// re-run the tab from scratch, wiping its local state (this is what made the
	// Design tab revert to "modify" the instant you pressed `i` for inverse mode,
	// because handleModeChange touched state the re-run then reset).
	switch (tabId) {
		case "airfoils":
			return untrack(AirfoilsTab);
		case "analysis":
			return untrack(AnalysisTab);
		case "design":
			return untrack(DesignTab);
		case "vault":
			return untrack(VaultTab);
		case "vsp":
			return untrack(VSPTab);
		case "git":
			return untrack(GitTab);
		case "chat":
			return untrack(ChatTab);
		case "cfd":
			return untrack(CfdTab);
		default:
			return untrack(AirfoilsTab);
	}
}

// =============================================================================
// Main App Component
// =============================================================================

export function App() {
	const renderer = useRenderer();

	const [sessionLoaded, setSessionLoaded] = createSignal(false);
	const sessionPersistence = createSessionPersistenceScheduler();
	// One shutdown path for the in-app quit and the terminal signals (wired in
	// src/index.tsx): flush the session BEFORE the renderer is destroyed, run
	// each cleanup step once, restore the terminal, set the conventional exit
	// status. Re-entrant: a second request (a signal while quitting, or a quit
	// while a signal shuts down) joins the same in-flight shutdown.
	const shutdown = installAppShutdown({
		renderer,
		shutdownOwnedWork: terminateAllXfoil,
		flushSession: sessionPersistence.flush,
		cleanup: async () => {
			cancelActiveChatRequest();
			cancelCfdRun();
			closeXfoilGraphics();
			shutdownNeuralFoil();
			await Promise.allSettled([closePersistentSession(), shutdownXfoilPool(), shutdownVSPAero(), shutdownSetupSessions(), cfdControls.dispose()]);
			clearVspSessionModel();
		},
		restoreTerminal: () => restoreTerminalAfterShutdown(),
		setExitCode: (code) => {
			process.exitCode = code;
		},
	});
	const requestExit = (code = 0): void => {
		void shutdown.requestShutdown(code);
	};
	// Persist the session (debounced) whenever tab / airfoil / settings change.
	createEffect(() => {
		const snapshot: TuiSession = {
			activeTab: state.activeTab,
			airfoilName: state.selectedAirfoil?.name,
			analysisSettings: { ...state.analysisSettings },
			figureSettings: JSON.parse(JSON.stringify(state.figureSettings)),
			editorVimMode: state.editorVimMode,
			exerciseChooserDismissed: state.exerciseChooserDismissed,
		};
		if (!sessionLoaded()) return;
		sessionPersistence.schedule(snapshot);
	});
	onCleanup(() => {
		void sessionPersistence.flush().catch(() => {});
	});

	// On airfoil selection, preview only ordinary engines. Restoring a saved CFD
	// selection must wait for an explicit Analyze/Generate action.
	// Results panel never empty: on airfoil selection run one cheap point
	// (analytical/NeuralFoil answer in ~ms; the honest source tag shows which).
	// Keyed on "no result yet", NOT the airfoil name: selectAirfoil always
	// clears currentResult, so a name-dedup left the panel blank forever when
	// the user re-selected the airfoil they were already on.
	// Auto-analyze a freshly-selected airfoil ONCE. Without the per-airfoil guard the
	// effect re-fired on every loading flip while currentResult stayed null, so a
	// persistent failure (xfoil with no binary, a Kulfan-fit failure, an airfoil with
	// no coordinates) span in a hot retry loop spamming errors.
	let lastAutoAnalyzedId: string | null = null;
	createEffect(() => {
		const af = state.selectedAirfoil;
		if (!sessionLoaded() || !state.exerciseChooserDismissed || isAnyOverlayOpen() || !af || isCfdEngine(state.analysisSettings.engine)) return;
		if (!state.currentResult && !state.loading && af.id !== lastAutoAnalyzedId) {
			lastAutoAnalyzedId = af.id;
			void runQuickAnalysis(5);
		}
	});

	onMount(() => {
		// Set up renderer options
		renderer.setBackgroundColor("#0a0a1a");

		// --- Session restore ("remember, don't reset") -------------------------
		// Reopen on the last tab with the last airfoil + analysis settings;
		// first run preselects NACA 2412 so a/p work immediately instead of the
		// analysis keys being dead until something is browsed.
		void loadSession().then((sess) => {
			// Precedence: built-in defaults < ~/.config/aerotui/config.toml
			// [analysis] (the user's chosen defaults, incl. default engine) <
			// session.json (last-used state). Delete session.json to fall back
			// to your configured defaults.
			const cfg = loadConfig();
			const fileDefaults = cfg.analysis ?? {};
			if (cfg.figures) setFigureSettings(cfg.figures);
			const merged = mergeAnalysisSettings({
				...fileDefaults,
				...(sess.analysisSettings ?? {}),
			});
			for (const [k, v] of Object.entries(merged))
				setAnalysisSetting(k as keyof typeof merged, v as never);
			if (sess.figureSettings) setFigureSettings(sess.figureSettings);
			if (sess.activeTab) setActiveTab(sess.activeTab);
			// Booleans only: parseSession already dropped anything else.
			if (sess.editorVimMode !== undefined) setEditorVimMode(sess.editorVimMode);
			if (sess.airfoilName && !state.selectedAirfoil) {
				try {
					selectAirfoil(createAirfoil(sess.airfoilName));
				} catch {
					/* library-only name and no database yet — skip the restore */
				}
			}
			restoreExerciseChooser(sess.exerciseChooserDismissed);
			setSessionLoaded(true);
			setSessionRestored();
		});

		// Re-paint in-terminal images after a window resize/maximise SETTLES. The box
		// layout lags the resize event, so debounce: bump the layout epoch ~150 ms
		// after the last resize, by which point boxes have their final size AND
		// position and every painter can re-measure + re-paint at the right place.
		let resizeSettle: ReturnType<typeof setTimeout> | undefined;
		const onResize = (): void => {
			if (resizeSettle) clearTimeout(resizeSettle);
			resizeSettle = setTimeout(() => bumpLayoutEpoch(), 150);
		};
		const emitter = renderer as unknown as {
			on?: (event: string, cb: () => void) => void;
			off?: (event: string, cb: () => void) => void;
		};
		emitter.on?.("resize", onResize);
		onCleanup(() => {
			if (resizeSettle) clearTimeout(resizeSettle);
			emitter.off?.("resize", onResize);
		});
	});

	// Agent help is useful after choosing Chat; other exercises need no agent probes.
	let agentHelpPrefetched = false;
	createEffect(() => {
		if (!sessionLoaded() || !state.exerciseChooserDismissed || state.activeTab !== "chat" || agentHelpPrefetched) return;
		agentHelpPrefetched = true;
		void prefetchAgentCommandHelp().catch(() => { /* Chat can refresh this later. */ });
	});

	// Global keyboard handler
	useKeyboard((key) => {
		// Alt+V toggles the GLOBAL editor vim mode (chat composer + note editors)
		// from anywhere — free navigation, focused inputs, blocking overlays and
		// note editors included. Runs FIRST so it wins over the git-diff guard
		// below (which only means to protect plain 'v' display-cycling), the
		// overlay early-return and the input-mode block; stopPropagation keeps
		// the open overlay's / input's own handler from double-toggling.
		if (handleGlobalVimModeKey(key)) return;

		// The git tab's native diff view is modal: q must CLOSE the diff (the tab
		// handles it), and t/v/e must not open overlays / cycle the display over
		// it. Without this, `q` while viewing a diff QUIT the whole app.
		if (state.gitDiffOpen && (key.name === "q" || key.name === "t" || key.name === "v" || key.name === "e")) {
			return;
		}
		if (handleGlobalEscapeKey(key)) return;

		// The chooser rejects control chords itself. Route its Ctrl+C before
		// the overlay return, retaining the shared interrupt policy and any
		// higher overlay's keyboard ownership.
		if (handleExerciseChooserCtrlCKey(key, requestExit)) return;

		// Don't process other keys when overlays are open — this prevents keys
		// leaking to underlying views ('t' opening the tutorial list, digits
		// switching tabs, 'q' QUITTING, all while an overlay is up). Derived
		// from the same single source of truth as the painters/keyboard guards;
		// the old hand-maintained list here was missing every overlay added
		// since (gallery, compare, figure studio) — the third copy of this bug.
		if (isAnyOverlayOpen()) {
			return;
		}

		// Tutorial mode - send events to tutorial system but DON'T block normal key handling
		// This allows actions like 'a' (analyze), '/' (search), etc. to work during tutorial
		if (isTutorialActive()) {
			// Send key to tutorial system for trigger matching (may advance tutorial)
			handleTutorialEvent({
				type: "key",
				key: key.name,
				ctrl: key.ctrl,
				shift: key.shift,
			});
			// Don't return - let keys fall through to normal handlers so actions work
		}

		// Block panel navigation during input mode (e.g., search)
		if (state.inputMode) {
			if (handleGlobalCtrlCKey(key, requestExit)) return;
			// When numeric input is active (typing a value), block ALL keys here
			// so digits 1-7 pass through to the component's typing handler
			if (state.numericInputActive) {
				return;
			}
			// Allow Tab-key tab switching and command mode during input mode.
			// Digits deliberately DO NOT switch tabs here: they belong to the
			// focused input — airfoil names are full of them ("naca 2412",
			// "ag18") and this hijack was the second half of the "typed ag18,
			// analyzed ag19" bug (the browser had its own copy, also removed).
			switch (key.name) {
				case "tab":
					if (key.shift) {
						prevTab();
					} else {
						nextTab();
					}
					return;
			}
			// Do NOT open the command palette from inside a focused text input: ':'
			// is a printable character (it was being inserted into the chat/search box
			// AND popping the palette over it), and Ctrl+P belongs to the input. Esc
			// out first — the base handler below opens the palette when not in input.
			return;
		}

		// Help toggle - check sequence for shifted '?' character
		if (key.sequence === "?") {
			toggleHelp();
			return;
		}

		// Learn (theory + tool manuals reader) — Shift+L, or :learn. Works
		// everywhere (lowercase 'l' is panel focus, so the reader uses Shift).
		if (key.sequence === "L") {
			openLearn();
			return;
		}

		// Panel guide ('i' = intro/info). Only in free-nav (no panel locked) and not
		// on tabs where `i` is already a tab action (git=init, vsp=install,
		// design=inverse). `:guide` works everywhere regardless.
		if (
			key.name === "i" &&
			!state.inputMode &&
			!state.selectedPanel &&
			state.activeTab !== "git" &&
			state.activeTab !== "vsp" &&
			state.activeTab !== "design" &&
			state.activeTab !== "cfd"
		) {
			toggleGuide();
			return;
		}

		// Tab switching
		switch (key.name) {
			case "1":
				setActiveTab("airfoils");
				break;
			case "2":
				setActiveTab("analysis");
				break;
			case "3":
				setActiveTab("design");
				break;
			case "4":
				setActiveTab("vsp");
				break;
			case "5":
				setActiveTab("cfd");
				break;
			case "6":
				setActiveTab("vault");
				break;
			case "7":
				setActiveTab("chat");
				break;
			case "8":
				setActiveTab("git");
				break;
			case "tab":
				// Block global tab navigation when a component handles Tab locally
				if (state.tabKeyLocal) break;
				if (key.shift) {
					prevTab();
				} else {
					nextTab();
				}
				break;

			// Panel focus. cycleFocusLeft/Right already no-op during input mode and
			// while a panel is selected (h/l then fall through to the locked panel's
			// own handler), so we do NOT gate on tabKeyLocal here: that flag only
			// claims the Tab key, and gating h/l on it stranded you on a focused-but-
			// unlocked centre panel (e.g. after Esc on the VSP create screen, where
			// the view keeps tabKeyLocal set while focused — h/l then did nothing).
			case "h":
			case "left":
				if (!key.ctrl) cycleFocusLeft();
				break;
			case "l":
			case "right":
				if (!key.ctrl) cycleFocusRight();
				break;

			// Enter locks the focused panel for interaction (lazygit "enter a
			// pane"): nav locks, the panel's own controls take over. Only fires in
			// free-nav mode — once engaged, Enter falls through to the panel.
			case "return":
				if (engageFocusedPanelFromKeyboard()) {
					key.stopPropagation();
				}
				break;

			// Command mode (vim-style :). Ctrl+p is the documented "command
			// palette" chord — the ':' CommandMode absorbed the old palette.
			case ":":
				openCommandMode();
				break;


			// Settings
			case "s":
				if (key.ctrl) {
					openSettings();
				}
				break;

			// Tutorial selector
			case "t":
				// On the Analysis tab with the main panel engaged, `t` is the polar
				// points toggle (toggleShowAllPoints) — don't ALSO open the tutorial
				// list (both handlers used to fire on the same key). Esc/back out of
				// the panel, or use `:help` on other tabs, to reach the tutorials.
				if (
					!key.ctrl &&
					!key.shift &&
					!(state.activeTab === "analysis" && isPanelEngaged("main"))
				) {
					openTutorialList();
				}
				break;

			// Quit
			case "q":
				// The Git tab's native diff claims q (and d) to CLOSE the diff —
				// both handlers fire for the same key (all global listeners run),
				// so without this guard pressing q in the diff QUITS the app too.
				if (!key.ctrl && !key.shift && !(state.activeTab === "git" && state.gitDiffOpen)) {
					requestExit();
				}
				break;

			// Global display mode toggle [v]
			// Note: In analysis tab browser panel, 'v' toggles viscous mode instead
			// Note: In design tab, 'v' is handled locally with its own modes
			// Note: On the CFD tab, 'v' opens ParaView (CfdTab) — don't ALSO cycle here
			case "v":
				if (
					state.activeTab !== "design" &&
					state.activeTab !== "cfd" &&
					!(state.activeTab === "analysis" && isPanelEngaged("browser"))
				) {
					cycleDisplayMode();
				}
				break;

			// Airfoil actions (works on airfoils OR analysis tab). Batch mode owns
			// these keys in the browser ('a' selects all, Shift+P runs the batch
			// polar) — both global listeners fire for the same key, so the guard
			// here is the single-owner contract.
			case "a":
				if (shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
					runQuickAnalysis();
				}
				break;

			case "p":
				// Ctrl+p = the documented "command palette" chord; the ':'
				// CommandMode absorbed the old palette. (Still global in batch mode.)
				if (key.ctrl) {
					openCommandMode();
					return;
				}
				// Shift+P = native XFOIL polar (VPLO) window. The standard
				// shifted-letter parse arrives here as { name: "p", shift: true },
				// so the graphics chord must run BEFORE the plain in-TUI polar —
				// the old inline branch under case "P" never fired for that parse
				// and Shift+P silently re-ran the polar instead.
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				if (shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
					// Generate the polar with the selected engine and render it IN the
					// TUI (cycle the plots with "."). We deliberately do NOT pop XFOIL's
					// native X11 graphics windows here: on a floating WM they sit ON TOP
					// of the terminal and hide the in-TUI plots — which is exactly why
					// `x` then `p` looked like "the graphs don't draw". The XFOIL native
					// windows are still available explicitly via Shift+O/C/P.
					runPolarAnalysis();
				}
				break;
			case "e":
				// Only the free-nav export shortcut; when a panel is engaged, `e` is
				// the panel's own (e.g. the Chat agent's effort cycle).
				if (state.selectedAirfoil && !state.selectedPanel) {
					openExport();
				}
				break;

			// [Shift+G] Go-to-last in browser (handled by AirfoilBrowser)
			// Note: lowercase 'g' is left to components (browser=gg, git=lazygit)
			case "G":
				// Let browser handle G (go to last item) - do nothing here
				// The AirfoilBrowser component handles this
				break;

			// XFOIL Graphics: [Shift+O] for geometry, [Shift+C] for Cp.
			// Gated to airfoils/analysis like Shift+C — the same key on other
			// tabs belongs to that tab (the Shift+C/Design-Compare collision).
			case "O":
			case "o":
				if (state.activeTab !== "airfoils" && state.activeTab !== "analysis") break;
				if (key.shift && state.selectedAirfoil) {
					setStatusMessage("Opening XFOIL geometry window...");
					showGeometry(state.selectedAirfoil)
						.then((gfx) => {
							// A bad-DISPLAY spawn leaves the process dead — report the
							// failure instead of a false "window open" (isRunning is the
							// liveness signal the callers used to ignore).
							setStatusMessage(
								gfx.isRunning()
									? "XFOIL geometry window open (close with 'q' in XFOIL)"
									: "XFOIL window failed to open (no display? check $DISPLAY)",
							);
						})
						.catch((err) => {
							setStatusMessage(`XFOIL error: ${err.message}`);
						});
				}
				break;
			case "C":
			case "c":
			case "B":
			case "b":
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				break;
			case "P":
				// Uppercase-name compatibility: some terminals report Shift+P as
				// { name: "P", shift: true }. Same single-owner chord — the launch
				// logic lives in handleAnalysisGraphicsChord, not here.
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				break;
		}

		if (handleGlobalCtrlCKey(key, requestExit)) return;

		// Ctrl+T to toggle theme (dark/light)
		if (key.ctrl && key.name === "t") {
			const current = getTheme();
			const newMode = current.mode === "dark" ? "light" : "dark";
			setTheme(newMode);
			setStatusMessage(`Theme: ${newMode} mode`);
		}

		// Ctrl+F — global fuzzy finder (airfoils + tabs) from anywhere
		if (key.ctrl && key.name === "f") {
			openGlobalSearch();
		}

	});

	// Get current tab content
	const tabContent = createMemo(() => getTabContent(state.activeTab));

	// Overlay content
	const overlay = createMemo(() => {
		if (state.setupOpen) return <SetupOverlay />;
		if (state.exerciseChooserOpen) return <ExerciseChooser />;
		if (state.helpOpen) {
			return <HelpOverlay />;
		}
		if (state.designSnapshotsOpen) {
			return <SnapshotGallery />;
		}
		if (state.feaHistoryOpen) {
			return <FeaHistoryOverlay />;
		}
		if (state.feaExplainOpen) {
			return <FeaExplainOverlay />;
		}
		if (state.designCompareOpen) {
			return <DesignCompare />;
		}
		if (state.alphaDistOpen) {
			return <AlphaDistEditor />;
		}
		if (state.figureStudioOpen) {
			return <FigureStudio />;
		}
		if (state.guideOpen) {
			return <GuideOverlay />;
		}
		if (state.learnOpen) {
			return <LearnOverlay />;
		}
		if (state.settingsOpen) {
			return <SettingsOverlay />;
		}
		if (state.exportOpen) {
			return <ExportOverlay />;
		}
		if (state.pparOpen) {
			return <PparOverlay />;
		}
		if (state.pointEditorOpen) {
			return <PointEditorOverlay />;
		}
		if (state.screenerOpen) {
			return <ScreenerOverlay />;
		}
		if (state.wingLltOpen) {
			return <WingLltOverlay />;
		}
		if (state.missionOpen) {
			return <MissionOverlay />;
		}
		if (state.stabilityOpen) {
			return <StabilityOverlay />;
		}
		return null;
	});

	return (
		<>
			<Layout
				tabBar={<TabBar />}
				leftPanel={tabContent().browser}
				centerPanel={tabContent().main}
				rightPanel={tabContent().results}
				statusBar={<StatusBar />}
				overlay={overlay()}
			/>
			<Show when={state.commandModeOpen}>
				<CommandMode
					onClose={closeCommandMode}
					onQuit={requestExit}
				/>
			</Show>
			<Show when={state.globalSearchOpen}>
				<GlobalSearchOverlay onClose={closeGlobalSearch} />
			</Show>
			<Show when={state.modelPaletteOpen && state.modelPaletteTool}>
				<ModelPalette
					tool={state.modelPaletteTool as AICliTool}
					current={agentModels()[state.modelPaletteTool as string]}
					onSelect={(model) => setAgentModel(state.modelPaletteTool as string, model)}
					onClose={closeModelPalette}
				/>
			</Show>
			{/* Tutorial overlays */}
			<TutorialOverlay />
			<Show when={state.tutorialListOpen}>
				<TutorialList
					onSelect={(tutorialId) => {
						closeTutorialList();
						startTutorial(tutorialId);
					}}
					onClose={closeTutorialList}
				/>
			</Show>
		</>
	);
}
