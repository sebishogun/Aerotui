/**
 * Global application state store
 * Using SolidJS store for reactive state management
 */

import { batch, createSignal } from "solid-js";
import { createStore, unwrap } from "solid-js/store";
import { getAnalysisService } from "../../analysis";
import {
	runEngineValidation,
	type EngineValidationDeps,
	type EngineValidationOutcome,
	type EngineValidationReport,
} from "../../analysis/engine-validation";
import { logError } from "../logger";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { exportAirfoilDat } from "../../core/airfoil";
import { distributeAlphas } from "../../core/alpha-distribution";
import { SELECTABLE_ENGINES, isAutoEngine, isCfdEngine } from "../../core/engines";
import type {
	AeroResult,
	Airfoil,
	AnalysisSettings,
	AutoEngineType,
	AppState,
	BoundaryLayerData,
	ChatMessage,
	CpDistribution,
	EngineType,
	ExportFormat,
	PanelId,
	PanelParameters,
	PanelPreset,
	Polar,
	PolarDisplaySettings,
	SweepVar,
	TabId,
	VSPModel,
} from "../../core/types";
import { type AnalysisConfig, DEFAULT_ANALYSIS_SETTINGS, PANEL_PRESETS } from "../../core/types";
import { mergeArtifactStates } from "../../chat/artifacts";
import {
	CHAT_INFLATE_BATCH,
	CHAT_WINDOW_SIZE,
	compressWindow,
	inflateMessage,
	messageKey,
	messagePayload,
	popOlderBatch,
} from "../../chat/scrollback";
import {
	type FigureSettings,
	DEFAULT_FIGURE_SETTINGS,
	mergeFigureSettings,
} from "../../visualization/figure-settings";
import type { FeaRun } from "../../core/fea-history";
import { getVaultManager, initVault, migrateLegacyCwdVault } from "../../core/vault";
import { getDefaultVaultDir } from "../../core/paths";
import type { WingDefinition } from "../../integrations/openvsp/wing-builder";
import type { StoredPolar } from "../../core/workspace";
import type { RenderMode } from "../../visualization/airfoil-renderer";
import { detectFromEnvSync } from "../../visualization/terminal-graphics-detect";
import { handleTutorialEvent } from "../../tutorials/store";
import { cfdPointFailure, cfdPolarFailure } from "../../core/cfd-status";
import { cancelCfdRun, invalidateCfdResult } from "./cfdViewerStore";

// =============================================================================
// Vault State (separate from UI state for persistence)
// =============================================================================

interface VaultState {
	initialized: boolean;
	workspacePath: string;
	storedPolars: StoredPolar[];
	autoSavePolars: boolean;
}

const [vaultState, setVaultState] = createStore<VaultState>({
	initialized: false,
	// The SAME default vault dir the MCP server uses (getDefaultVaultDir →
	// AEROTUI_VAULT || <data>/workspace). Was process.cwd(), which siloed the TUI
	// vault from MCP/CLI-saved polars unless the TUI happened to be launched from
	// that directory (pass-9 #4).
	workspacePath: getDefaultVaultDir(),
	storedPolars: [],
	autoSavePolars: true,
});

// Insert-or-update the in-memory vault list by id. storePolar DEDUPES and returns
// the same id on a re-run, so a blind append showed N identical rows until reload.
function upsertStoredPolar(stored: VaultState["storedPolars"][number]): void {
	const i = vaultState.storedPolars.findIndex((p) => p.id === stored.id);
	if (i >= 0) setVaultState("storedPolars", (arr) => arr.map((p, k) => (k === i ? stored : p)));
	else setVaultState("storedPolars", (arr) => [...arr, stored]);
}

// =============================================================================
// Display Mode State (global for all tabs)
// =============================================================================

export type DisplayMode = RenderMode;

// Display modes cycle: braille -> line -> halfblock -> graphics -> webgpu -> points
// "line" uses box-drawing characters (─│╱╲)
// "graphics" uses terminal graphics protocols (Sixel/Kitty) for antialiased rendering
// "webgpu" uses GPU-accelerated antialiased rendering (if available)
const DISPLAY_MODES: DisplayMode[] = ["braille", "line", "halfblock", "graphics", "webgpu", "points"];

interface DisplayState {
	mode: DisplayMode;
}

// Default to image graphics when the terminal supports them (kitty OR sixel —
// sixel is the default on Windows Terminal 1.22+), otherwise braille.
const detectedProtocol = detectFromEnvSync();
const defaultDisplayMode: DisplayMode =
	detectedProtocol === "kitty" || detectedProtocol === "sixel"
		? "graphics"
		: "braille";

const [displayState, setDisplayState] = createStore<DisplayState>({
	mode: defaultDisplayMode,
});

// A monotonic "layout settled" counter, bumped after a window resize settles
// (see App.tsx). Every in-terminal image painter tracks it so it re-measures its
// host box and re-paints at the new coordinates — without this the kitty/sixel
// image stays at its old position when the window is resized or maximised.
const [layoutEpoch, setLayoutEpochInternal] = createSignal(0);
export { layoutEpoch };

// NeuralFoil vs. XFOIL side-by-side validation state
const [validationReport, setValidationReport] = createSignal<EngineValidationReport | null>(null);
const [validationNotice, setValidationNotice] = createSignal<string | null>(null);
const [validationRunning, setValidationRunning] = createSignal(false);
const [validationRequestTick, setValidationRequestTick] = createSignal(0);
export {
	validationReport,
	setValidationReport,
	validationNotice,
	validationRunning,
	validationRequestTick,
};
/**
 * Central overlay bookkeeping — THE place that knows which overlays block the
 * keyboard. Both predicates derive from the existing state booleans (no second
 * source of truth). Adding a new overlay = add its boolean to BLOCKING_OVERLAYS
 * here; every guarded handler picks it up automatically (see
 * hooks/useGuardedKeyboard.ts). This replaces the old copy-pasted 8-boolean
 * guard blob that had to be hand-edited in every component.
 */
const BLOCKING_OVERLAYS: ReadonlyArray<{ scope: string; isOpen: () => boolean }> = [
	{ scope: "setup", isOpen: () => state.setupOpen },
	{ scope: "exercise-chooser", isOpen: () => state.exerciseChooserOpen },
	{ scope: "tutorial-list", isOpen: () => state.tutorialListOpen },
	{ scope: "model-palette", isOpen: () => state.modelPaletteOpen },
	{ scope: "global-search", isOpen: () => state.globalSearchOpen },
	{ scope: "design-compare", isOpen: () => state.designCompareOpen },
	{ scope: "alpha-dist", isOpen: () => state.alphaDistOpen },
	{ scope: "command-mode", isOpen: () => state.commandModeOpen },
	{ scope: "point-editor", isOpen: () => state.pointEditorOpen },
	{ scope: "ppar", isOpen: () => state.pparOpen },
	{ scope: "settings", isOpen: () => state.settingsOpen },
	{ scope: "help", isOpen: () => state.helpOpen },
	{ scope: "guide", isOpen: () => state.guideOpen },
	{ scope: "learn", isOpen: () => state.learnOpen },
	{ scope: "export", isOpen: () => state.exportOpen },
	{ scope: "screener", isOpen: () => state.screenerOpen },
	{ scope: "wing-llt", isOpen: () => state.wingLltOpen },
	{ scope: "mission", isOpen: () => state.missionOpen },
	{ scope: "stability", isOpen: () => state.stabilityOpen },
	{ scope: "design-snapshots", isOpen: () => state.designSnapshotsOpen },
	{ scope: "fea-history", isOpen: () => state.feaHistoryOpen },
	{ scope: "fea-explain", isOpen: () => state.feaExplainOpen },
	{ scope: "fea-settings", isOpen: () => state.feaSettingsOpen },
	// The airfoil picker opens ON TOP of a designer — list it BEFORE them so
	// topOverlayScope() (first-open-wins) returns it; the designer underneath is
	// suppressed while the picker is up.
	{ scope: "airfoil-picker", isOpen: () => state.airfoilPickerOpen },
	{ scope: "wing-designer", isOpen: () => state.wingDesignerOpen },
	{ scope: "aircraft-designer", isOpen: () => state.aircraftDesignerOpen },
	{ scope: "vsp-prompt", isOpen: () => state.vspPromptOpen },
	{ scope: "figure-studio", isOpen: () => state.figureStudioOpen },
	// Full-history chat search (`/` in the chat tab, `:chatsearch <q>`) — a
	// compact overlay anchored over the chat main panel.
	{ scope: "chat-search", isOpen: () => state.chatSearchOpen },
	{ scope: "chat-help", isOpen: () => state.chatHelpOpen },
];

/** True when any keyboard-blocking overlay is open (the old guard blob). */
export function anyBlockingOverlayOpen(): boolean {
	return BLOCKING_OVERLAYS.some((o) => o.isOpen());
}

/** The highest-priority open overlay's scope, or null when none is open. */
export function topOverlayScope(): string | null {
	for (const o of BLOCKING_OVERLAYS) if (o.isOpen()) return o.scope;
	return null;
}

export function bumpLayoutEpoch(): void {
	setLayoutEpochInternal((n) => n + 1);
}

// Bumped when the OpenVSP GUI window closes, so VSP-tab views reload the .vsp3
// the GUI saved — geometry/structures built in the GUI then appear in the TUI.
const [vspReloadEpoch, setVspReloadEpochInternal] = createSignal(0);
export { vspReloadEpoch };
export function bumpVspReloadEpoch(): void {
	setVspReloadEpochInternal((n) => n + 1);
}

// Bumped whenever a user airfoil is saved/edited/refined into the library DB, so
// the Airfoils browser re-queries and the new airfoil shows up immediately.
const [airfoilLibraryEpoch, setAirfoilLibraryEpochInternal] = createSignal(0);
export { airfoilLibraryEpoch };
export function bumpAirfoilLibraryEpoch(): void {
	setAirfoilLibraryEpochInternal((n) => n + 1);
}

// Chosen model per AI agent (tool name → "provider/model"). A plain signal, not a
// store object, so reading `agentModels()[tool]` reacts even when a key is added
// for the first time (a SolidJS store doesn't track newly-added dynamic keys).
const [agentModels, setAgentModelsSig] = createSignal<Record<string, string>>({});
export { agentModels };

// Chosen reasoning/thinking effort per agent (tool name → level). Same signal
// pattern as agentModels.
const [agentEfforts, setAgentEffortsSig] = createSignal<Record<string, string>>({});
export { agentEfforts };
/** Set (or clear, with undefined) the chosen effort level for an agent. */
export function setAgentEffort(tool: string, effort: string | undefined): void {
	setAgentEffortsSig((m) => {
		const next = { ...m };
		if (effort) next[tool] = effort;
		else delete next[tool];
		return next;
	});
}

// =============================================================================
// Batch Selection State (for multi-select in browser)
// =============================================================================

interface BatchState {
	selectedAirfoils: Set<string>; // Set of airfoil IDs
	batchMode: boolean;
	batchProgress: { current: number; total: number } | null;
	/** epoch ms when the current batch run began (for the elapsed timer). */
	batchStartedAt: number;
}

const [batchState, setBatchState] = createStore<BatchState>({
	selectedAirfoils: new Set(),
	batchMode: false,
	batchProgress: null,
	batchStartedAt: 0,
});

// =============================================================================
// Analysis Race Condition Guard
// =============================================================================
// Module-level atomic flag to prevent concurrent analyses
// This is more reliable than checking state.loading which can have race conditions
let _isAnalyzing = false;

export interface AnalysisContext {
	generation: number;
	airfoilId: string;
}

let _analysisGeneration = 0;
let _cfdAnalysisController: AbortController | null = null;
let _xfoilPointController: AbortController | null = null;

interface XfoilSweepRequest {
	controller: AbortController;
	mode: "CL" | "alpha" | "Reynolds" | "Mach";
}

// An XFOIL sweep owns the analysis slot until settlement.
// Only the existing CL-to-CL replacement path allows a queued request.
let _activeXfoilSweep: XfoilSweepRequest | null = null;
let _queuedClSweep: PromiseWithResolvers<void> | null = null;

function dropQueuedClSweep(): boolean {
	const queued = _queuedClSweep;
	_queuedClSweep = null;
	queued?.resolve();
	return queued !== null;
}

/** Ctrl-C cancels a generic CFD point/polar and suppresses late publication. */
export function cancelCfdAnalysis(): boolean {
	if (!_cfdAnalysisController) return false;
	if (!_cfdAnalysisController.signal.aborted) invalidateAnalysisOutputs();
	return true;
}

/** Keep Ctrl+C owned by the point request until its transport settles. */
export function cancelXfoilPointAnalysis(): boolean {
	const controller = _xfoilPointController;
	if (!controller) return false;
	controller.abort();
	setStatusMessage("Cancelling XFOIL point analysis — waiting for transport", false);
	return true;
}

export function cancelXfoilSweep(): boolean {
	const active = _activeXfoilSweep;
	if (!active && !_queuedClSweep) return false;
	if (_queuedClSweep || !active?.controller.signal.aborted) invalidateAnalysisOutputs();
	if (active) setStatusMessage(`Cancelling XFOIL ${active.mode} sweep — waiting for transport`, false);
	else setStatusMessage("XFOIL CL sweep cancelled");
	return true;
}

function invalidateAnalysisOutputs(): void {
	const droppedClSweep = dropQueuedClSweep();
	_activeXfoilSweep?.controller.abort();
	_cfdAnalysisController?.abort();
	_analysisGeneration++;
	setState("currentResult", null);
	setState("currentPolar", null);
	setState("currentCp", null);
	setState("currentBLData", null);
	// The settling owner can leave loading held for the queued request.
	if (droppedClSweep && !_activeXfoilSweep) setLoading(false);
}

export function captureAnalysisContext(): AnalysisContext | null {
	const airfoilId = state.selectedAirfoil?.id;
	return airfoilId ? { generation: _analysisGeneration, airfoilId } : null;
}

export function isAnalysisContextCurrent(context: AnalysisContext): boolean {
	return (
		context.generation === _analysisGeneration &&
		state.selectedAirfoil?.id === context.airfoilId
	);
}

export function publishIfAnalysisCurrent(
	context: AnalysisContext,
	publish: () => void,
): boolean {
	if (!isAnalysisContextCurrent(context)) return false;
	publish();
	return true;
}

// =============================================================================
// Initial State
// =============================================================================

const initialState: AppState = {
	sessionRestored: false,
	designCompareOpen: false,
	alphaDistOpen: false,
	activeTab: "airfoils",
	focusedPanel: "browser",
	selectedPanel: null,
	zenMode: false,
	selectedAirfoil: null,
	currentResult: null,
	currentPolar: null,
	currentCp: null,
	currentBLData: null,
	hingeX: 0.75,
	vspModel: null,
	searchQuery: "",

	helpOpen: false,
	exerciseChooserOpen: false,
	exerciseChooserDismissed: true,
	setupOpen: false,
	setupFeature: "core",
	designSnapshotsOpen: false,
	feaHistoryOpen: false,
	feaExplainOpen: false,
	feaSettingsOpen: false,
	wingDesignerOpen: false,
	aircraftDesignerOpen: false,
	airfoilPickerOpen: false,
	vspPromptOpen: false,
	feaRecreateRequest: null,
	figureStudioOpen: false,
	designRestoreRequest: null,
	guideOpen: false,
	learnOpen: false,
	/** Module to jump to when the Learn reader opens (`:learn <module>`). */
	learnInitialModule: null as string | null,
	settingsOpen: false,
	settingsEditingOpen: false,
	exportOpen: false,
	pparOpen: false,
	pointEditorOpen: false,
	screenerOpen: false,
	wingLltOpen: false,
	missionOpen: false,
	stabilityOpen: false,
	loading: false,
	loadingStartedAt: 0,
	error: null,
	statusMessage: null,
	inputMode: false,
	numericInputActive: false,
	analysisSettings: { ...DEFAULT_ANALYSIS_SETTINGS },
	figureSettings: mergeFigureSettings(DEFAULT_FIGURE_SETTINGS),
	polarDisplaySettings: {
		maxPoints: 0, // 0 = show all
		showConfidence: true,
		showTransition: false,
		showCDp: false,
	},
	exportSettings: {
		format: "dat",
		includeHeader: true,
		precision: 6,
	},
	comparisonPolars: [],
	commandModeOpen: false,
	globalSearchOpen: false,
	modelPaletteOpen: false,
	modelPaletteTool: null,
	tutorialListOpen: false,
	tabKeyLocal: false,

	// Chat tab state (persisted across tab switches)
	chatMessages: [],
	chatCompressedOld: {},
	chatOldestVisible: 0,
	chatAllArtifactStates: [],
	chatSessionId: null,
	chatProvider: null,
	chatHeadlessSessionKey: null,
	gitDiffOpen: false,
	chatInput: "",
	chatMode: "llm",
	chatStreaming: false,
	chatStreamingResponse: "",
	editorVimMode: false,
	chatShowTimestamps: false,
	chatShowThinking: false,
	chatThinking: "",
	chatWorkingFrame: 0,
	chatLastModelTriangles: [],
	chatLastParametric: null,
	vspDesignerPreload: null,
	chatSearchOpen: false,
	/** Slash-command menu state (the opencode-style `/` dropdown). Open = the
	 *  input starts with `/` in agent mode; Enter applies the selected command
	 *  via handleSend's guard instead of sending the line. */
	chatSlashMenuOpen: false,
	chatSlashMenuIndex: 0,
	/** True after Esc dismissed the menu — resets on the next input change. */
	chatSlashMenuDismissed: false,
	/** One-shot query prefilled into the chat search overlay (`:chatsearch <q>`);
	 *  cleared on close AND on tab switch so a stale query never re-opens. */
	chatSearchInitialQuery: "",
	/** Cached agent `--help` text per tool, prefetched asynchronously (see
	 *  src/integrations/ai-cli/commands.ts). "" = unavailable or not fetched.
	 *  The chat's `/help` overlay renders this. */
	agentCommandHelp: {},
	chatHelpOpen: false,
	/** The tool whose help the overlay shows (the current chat mode). */
	chatHelpTool: null,

	// Session tracking
	sessionPolars: [],
	sessionAnalyses: [],
};

// =============================================================================
// Store Creation
// =============================================================================

const [state, setState] = createStore<AppState>(initialState);

let activeChatRequestController: AbortController | null = null;

export function beginChatRequest(): AbortController {
	cancelActiveChatRequest();
	const controller = new AbortController();
	activeChatRequestController = controller;
	return controller;
}

export function cancelActiveChatRequest(): boolean {
	const controller = activeChatRequestController;
	if (!controller) return false;
	activeChatRequestController = null;
	controller.abort();
	setState("chatStreaming", false);
	setState("chatStreamingResponse", "");
	setState("chatThinking", "");
	setState("chatWorkingFrame", 0);
	return true;
}

export function hasActiveChatRequest(): boolean {
	return activeChatRequestController !== null && !activeChatRequestController.signal.aborted;
}

export function completeChatRequest(controller: AbortController): boolean {
	if (activeChatRequestController !== controller) return false;
	activeChatRequestController = null;
	return true;
}

export function isChatRequestActive(controller: AbortController): boolean {
	return activeChatRequestController === controller && !controller.signal.aborted;
}

// =============================================================================
// Tab Actions
// =============================================================================

export function setActiveTab(tab: TabId): void {
	if (state.activeTab === "chat" && tab !== "chat") cancelActiveChatRequest();
	setState("activeTab", tab);
	setState("selectedPanel", null); // leave any locked panel when changing tabs
	// Leaving a tab exits its input modes. Without this, leaving the CHAT tab
	// while its input was engaged left inputMode=true forever (the chat effect
	// that owned it is disposed on unmount) — every other tab then ignored all
	// keys except Tab: an app-wide freeze.
	setState("inputMode", false);
	// Leaving the git tab closes its native diff view (modal).
	setState("gitDiffOpen", false);
	// Leaving the chat tab closes the chat search overlay (mounted inside the
	// chat tab — an open-but-unmounted overlay would block every key).
	setState("chatSearchOpen", false);
	setState("chatSearchInitialQuery", "");
	// Same for the agent-command help overlay: it unmounts with the chat tab, so
	// leaving with it open left a blocking overlay that froze every base/global
	// key (the chat-search freeze, once more).
	setState("chatHelpOpen", false);
	setState("chatHelpTool", null);
	setState("settingsEditingOpen", false);
	// Fire tutorial event for tab navigation
	handleTutorialEvent({ type: "navigation", tab });
}

// Chat backend choice + agent session key survive tab switches (the tab unmounts
// on every visit; local signals there reset per visit and silently re-selected
// the first available LLM / restarted agent sessions).
export function setChatProvider(provider: string | null): void {
	setState("chatProvider", provider);
}
export function setChatHeadlessSessionKey(key: string | null): void {
	setState("chatHeadlessSessionKey", key);
}
export function setChatShowTimestamps(show: boolean): void {
	setState("chatShowTimestamps", show);
}

// =============================================================================
// Chat: thinking stream + working spinner
// =============================================================================

const WORKING_SPINNER_FRAMES = 8;

/** Whether the chat renders the agent's thinking (stderr status) stream. */
export function setChatShowThinking(show: boolean): void {
	setState("chatShowThinking", show);
}

/** Accumulate the agent's thinking text (capped — it can be huge). */
export function appendChatThinking(text: string): void {
	setState("chatThinking", (prev) => (prev + text).slice(-6000));
}

/** Reset the thinking buffer (new turn / completion / clear). */
export function resetChatThinking(): void {
	setState("chatThinking", "");
	setState("chatWorkingFrame", 0);
}

/** Advance the working spinner one frame (driven by the chat tab's interval). */
export function advanceWorkingFrame(): void {
	setState("chatWorkingFrame", (prev) => (prev + 1) % WORKING_SPINNER_FRAMES);
}

/** Spinner glyphs — indexed by chatWorkingFrame (0..WORKING_SPINNER_FRAMES-1). */
export const WORKING_SPINNER_GLYPHS = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"] as const;
export function setGitDiffOpen(open: boolean): void {
	setState("gitDiffOpen", open);
}

export function nextTab(): void {
	// Match the number-key (1-8) + TabBar display order — Tab used to skip VSP/CFD and
	// jump straight to Vault, disagreeing with every other way of switching tabs.
	const tabs: TabId[] = [
		"airfoils",
		"analysis",
		"design",
		"vsp",
		"cfd",
		"vault",
		"chat",
		"git",
	];
	const currentIndex = tabs.indexOf(state.activeTab);
	const nextIndex = (currentIndex + 1) % tabs.length;
	const nextTabId = tabs[nextIndex];
	setActiveTab(nextTabId);
}

export function prevTab(): void {
	// Match the number-key (1-8) + TabBar display order — Tab used to skip VSP/CFD and
	// jump straight to Vault, disagreeing with every other way of switching tabs.
	const tabs: TabId[] = [
		"airfoils",
		"analysis",
		"design",
		"vsp",
		"cfd",
		"vault",
		"chat",
		"git",
	];
	const currentIndex = tabs.indexOf(state.activeTab);
	const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
	const prevTabId = tabs[prevIndex];
	setActiveTab(prevTabId);
}

// =============================================================================
// Panel Actions
// =============================================================================

export function setFocusedPanel(panel: PanelId): void {
	// Moving focus implicitly leaves any locked panel (free-nav).
	setState("focusedPanel", panel);
	setState("selectedPanel", null);
}

export function cycleFocusRight(): void {
	if (state.inputMode) return; // Block during input
	if (state.selectedPanel) return; // Locked into a panel — h/l no longer navigates
	const panels: PanelId[] = ["browser", "main", "results"];
	const currentIndex = panels.indexOf(state.focusedPanel);
	const nextIndex = (currentIndex + 1) % panels.length;
	setState("focusedPanel", panels[nextIndex]);
}

export function cycleFocusLeft(): void {
	if (state.inputMode) return; // Block during input
	if (state.selectedPanel) return; // Locked into a panel — h/l no longer navigates
	const panels: PanelId[] = ["browser", "main", "results"];
	const currentIndex = panels.indexOf(state.focusedPanel);
	const prevIndex = (currentIndex - 1 + panels.length) % panels.length;
	setState("focusedPanel", panels[prevIndex]);
}

/**
 * Lock the focused panel for interaction (lazygit "enter a pane"). After this,
 * h/l no longer switches panels and only this panel's controls respond.
 */
export function selectFocusedPanel(): void {
	if (state.inputMode) return;
	setState("selectedPanel", state.focusedPanel);
}

/**
 * Engage the focused panel from the global Enter handler. The Chat composer is
 * the only panel whose engagement key must stop there: once selected, its input
 * becomes active synchronously and would otherwise submit an existing draft on
 * the same key event. Other panels keep receiving Enter for their existing
 * select/apply actions.
 */
export function engageFocusedPanelFromKeyboard(): boolean {
	if (state.inputMode || state.selectedPanel) return false;
	const consumeEnter = state.activeTab === "chat" && state.focusedPanel === "main";
	selectFocusedPanel();
	return consumeEnter;
}

/**
 * Move focus to a panel AND lock it in one step — for cross-panel commands.
 * When a browser/left-panel action kicks off work that lives in another panel
 * (e.g. VSP "create" opens the create form in the centre), call this so the user
 * lands engaged in the target panel instead of having to Esc → arrow → Enter.
 */
export function focusAndEngagePanel(panel: PanelId): void {
	if (state.inputMode) return;
	setState("focusedPanel", panel);
	setState("selectedPanel", panel);
}

/**
 * Engage a panel from a MOUSE CLICK (Layout panel onMouseDown). Unlike
 * focusAndEngagePanel this deliberately bypasses the inputMode guard: clicking
 * a different panel while the chat input is engaged means "move my lock here"
 * — the chat's engagement effect flips inputMode off automatically.
 */
export function engagePanelFromMouse(panel: PanelId): void {
	setState("focusedPanel", panel);
	setState("selectedPanel", panel);
}

/** Leave the locked panel, returning to free panel navigation. */
export function deselectPanel(): void {
	setState("selectedPanel", null);
}

/** Enable or disable Zen / Maximize mode (hides Browser + Results so Main fills 100% width). */
export function setZenMode(enabled: boolean): void {
	if (state.zenMode === enabled) return;
	batch(() => {
		setState("zenMode", enabled);
		if (enabled) {
			setState("focusedPanel", "main");
			if (state.selectedPanel && state.selectedPanel !== "main") {
				setState("selectedPanel", "main");
			}
		}
	});
	bumpLayoutEpoch();
	setStatusMessage(
		enabled
			? "Zen mode ON — Main maximized (press z or Esc to restore)"
			: "Zen mode OFF — 3-panel layout restored",
	);
}

/** Toggle Zen / Maximize viewport mode (`z` / `:zen`). */
export function toggleZenMode(): boolean {
	const next = !state.zenMode;
	setZenMode(next);
	return next;
}

/**
 * Run live NeuralFoil vs. XFOIL side-by-side validation at the active flow
 * conditions. Publishes NeuralFoil as `currentPolar`, overlays XFOIL in
 * `comparisonPolars` so all polar plots display both curves together, and
 * populates `validationReport` (or `validationNotice` if XFOIL is unavailable).
 */
export async function runEngineValidationComparison(
	deps?: EngineValidationDeps,
): Promise<EngineValidationOutcome | null> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setStatusMessage("Select an airfoil first to run NeuralFoil vs XFOIL validation");
		return null;
	}
	const context = captureAnalysisContext();
	const s = state.analysisSettings;
	setValidationRunning(true);
	setValidationNotice(null);
	setValidationRequestTick((t) => t + 1);
	setStatusMessage(`Validating NeuralFoil vs XFOIL for ${airfoil.name} (Re=${s.Re.toExponential(0)})…`);
	try {
		const outcome = await runEngineValidation(
			airfoil,
			{
				Re: s.Re,
				Mach: s.Mach,
				Ncrit: s.Ncrit,
				alphaMin: s.alphaMin,
				alphaMax: s.alphaMax,
				alphaStep: s.alphaStep,
				xtrTop: s.xtrTop,
				xtrBot: s.xtrBot,
			},
			deps,
		);
		if (context && !isAnalysisContextCurrent(context)) {
			return outcome;
		}
		if (outcome.nfPolar) {
			setState("currentPolar", outcome.nfPolar);
		}
		if (outcome.ok && outcome.report && outcome.xfPolar) {
			const taggedXf = {
				...outcome.xfPolar,
				airfoil: {
					...outcome.xfPolar.airfoil,
					name: `${outcome.xfPolar.airfoil.name} (XFOIL)`,
				},
			};
			setState("comparisonPolars", [taggedXf]);
			setValidationReport(outcome.report);
			setValidationNotice(null);
			setStatusMessage(
				`NF vs XFOIL: ${outcome.report.verdict.toUpperCase()} · RMSE CL=${outcome.report.rmseCL.toFixed(3)} · |ΔCD|=${outcome.report.meanAbsDragCounts.toFixed(1)} cts (${outcome.report.matchedPoints} pts)`,
			);
		} else {
			setValidationReport(outcome.report);
			const msg = outcome.reason ?? "NeuralFoil vs XFOIL validation incomplete";
			setValidationNotice(msg);
			setStatusMessage(msg);
		}
		return outcome;
	} finally {
		setValidationRunning(false);
	}
}

/** Cycle to the next selectable analysis engine (used by clickable StatusBar chip). */
export function cycleEngine(): EngineType {
	const list = SELECTABLE_ENGINES;
	const idx = list.findIndex((e) => e.value === state.analysisSettings.engine);
	const next = list[(Math.max(0, idx) + 1) % list.length]!;
	setState("analysisSettings", "engine", next.value);
	setStatusMessage(`Engine = ${next.value} (${next.blurb})`);
	return next.value;
}

/**
 * Whether a panel is engaged (locked) for input. Tab keyboard handlers gate
 * their controls on this so keys only act inside the entered panel.
 */
export function isPanelEngaged(panel: PanelId): boolean {
	return state.selectedPanel === panel;
}

// =============================================================================
// Input Mode (blocks global navigation during search/input)
// =============================================================================

export function setInputMode(active: boolean): void {
	setState("inputMode", active);
}

export function isInputMode(): boolean {
	return state.inputMode;
}

export function setNumericInputActive(active: boolean): void {
	setState("numericInputActive", active);
}

// =============================================================================
// Airfoil Actions
// =============================================================================

export function selectAirfoil(airfoil: Airfoil | null): void {
	// Clone the airfoil to prevent Solid's store from mutating the original
	// object in-place via mergeStoreNode. Without this, setState merges
	// properties into the existing selectedAirfoil object, which corrupts
	// shared references (e.g., the resource array in AirfoilBrowser).
	// unwrap() first: a Solid store proxy (e.g. an airfoil already held in state)
	// can't be structuredClone'd ("object can not be cloned"); unwrap is a no-op
	// for plain objects.
	setState("selectedAirfoil", airfoil ? structuredClone(unwrap(airfoil)) : null);
	cancelCfdRun();
	invalidateCfdResult();
	setValidationReport(null);
	setValidationNotice(null);
	// Clear every result owned by the previous airfoil and invalidate in-flight
	// analysis callbacks before they can publish into the new selection.
	invalidateAnalysisOutputs();
}

export function setCurrentPolar(polar: Polar | null): void {
	setState("currentPolar", polar);
}

export function setCurrentResult(result: AeroResult | null): void {
	setState("currentResult", result);
}

export function setCurrentCp(cp: CpDistribution | null): void {
	setState("currentCp", cp);
}

export function setCurrentBLData(data: BoundaryLayerData | null): void {
	setState("currentBLData", data);
}

// =============================================================================
// Polar Comparison Actions
// =============================================================================

/** Maximum number of polars that can be compared at once */
const MAX_COMPARISON_POLARS = 5;

/** Colors for comparison polars (first is primary, rest are comparison) */
export const POLAR_COLORS = [
	"#00ff88", // Green - primary/current polar
	"#00aaff", // Blue
	"#ff8800", // Orange
	"#ff00ff", // Magenta
	"#ffff00", // Yellow
	"#00ffff", // Cyan
] as const;

/**
 * Add current polar to comparison set
 * Returns false if polar already exists or limit reached
 */
export function addPolarToComparison(polar?: Polar): boolean {
	const p = polar ?? state.currentPolar;
	if (!p) return false;

	// Check if already in comparison. Include sweepVar + point count: a Re/Mach sweep
	// stores Re = reMin, so keying on name+Re+source alone made a sweep collide with a
	// single-point polar (or a different-length sweep) at the same reMin.
	const exists = state.comparisonPolars.some(
		(cp) =>
			cp.airfoil.name === p.airfoil.name &&
			cp.Re === p.Re &&
			cp.source === p.source &&
			cp.sweepVar === p.sweepVar &&
			cp.points.length === p.points.length
	);
	if (exists) {
		setStatusMessage(`${p.airfoil.name} at Re=${p.Re} already in comparison`);
		return false;
	}
	
	// Check limit
	if (state.comparisonPolars.length >= MAX_COMPARISON_POLARS) {
		setStatusMessage(`Max ${MAX_COMPARISON_POLARS} polars in comparison`);
		return false;
	}

	// Store an independent snapshot, NOT the live state.currentPolar proxy.
	// Otherwise every comparison entry shares the same Solid store node, so
	// regenerating the polar (e.g. at a new Re) mutates the already-added entries
	// in place — they all collapse to the latest polar and the dedup above then
	// rejects further adds. This is what lets one airfoil be compared at several Re.
	setState("comparisonPolars", [
		...state.comparisonPolars,
		structuredClone(unwrap(p)),
	]);
	setStatusMessage(`Added ${p.airfoil.name} to comparison (${state.comparisonPolars.length}/${MAX_COMPARISON_POLARS})`);
	return true;
}

/**
 * Remove a polar from comparison by index
 */
export function removePolarFromComparison(index: number): void {
	if (index < 0 || index >= state.comparisonPolars.length) return;
	
	const removed = state.comparisonPolars[index];
	setState(
		"comparisonPolars",
		state.comparisonPolars.filter((_, i) => i !== index)
	);
	setStatusMessage(`Removed ${removed.airfoil.name} from comparison`);
}

/**
 * Clear all comparison polars
 */
export function clearComparisonPolars(): void {
	setState("comparisonPolars", []);
	setStatusMessage("Comparison cleared");
}

/**
 * Get comparison polars
 */
export function getComparisonPolars(): Polar[] {
	return state.comparisonPolars;
}

// =============================================================================
// Batch Selection Actions
// =============================================================================

/**
 * Toggle batch selection mode
 */
export function toggleBatchMode(): void {
	setBatchState("batchMode", !batchState.batchMode);
	if (!batchState.batchMode) {
		// Clear selection when exiting batch mode
		setBatchState("selectedAirfoils", new Set());
	}
	setStatusMessage(batchState.batchMode ? "Batch mode ON - Space to select, Shift+P to analyze all" : "Batch mode OFF");
}

/**
 * Toggle selection of an airfoil in batch mode
 */
export function toggleBatchSelect(airfoilId: string): void {
	const current = batchState.selectedAirfoils;
	const newSet = new Set(current);
	if (newSet.has(airfoilId)) {
		newSet.delete(airfoilId);
	} else {
		newSet.add(airfoilId);
	}
	setBatchState("selectedAirfoils", newSet);
}

/**
 * Check if an airfoil is batch-selected
 */
export function isBatchSelected(airfoilId: string): boolean {
	return batchState.selectedAirfoils.has(airfoilId);
}

/**
 * Get batch selection state
 */
export function getBatchState() {
	return batchState;
}

/**
 * Clear batch selection
 */
export function clearBatchSelection(): void {
	setBatchState("selectedAirfoils", new Set());
}

/**
 * Get count of batch-selected airfoils
 */
export function getBatchSelectionCount(): number {
	return batchState.selectedAirfoils.size;
}

// =============================================================================
// VSP Actions
// =============================================================================

export function setVSPModel(model: VSPModel | null): void {
	setState("vspModel", model);
}

// =============================================================================
// UI Actions
// =============================================================================

export function setSearchQuery(query: string): void {
	setState("searchQuery", query);
}

export function openFigureStudio(): void {
	setState("figureStudioOpen", true);
}
export function closeFigureStudio(): void {
	setState("figureStudioOpen", false);
}
export function setFigureSettings(patch: Partial<FigureSettings>): void {
	setState("figureSettings", mergeFigureSettings(state.figureSettings, patch));
}
export function setPanelStyle(id: string, patch: Record<string, unknown>): void {
	setState(
		"figureSettings",
		mergeFigureSettings(state.figureSettings, { panels: { [id]: patch } }),
	);
}

export function openDesignSnapshots(): void {
	setState("designSnapshotsOpen", true);
}
export function closeDesignSnapshots(): void {
	setState("designSnapshotsOpen", false);
}
export function openFeaHistory(): void {
	setState("feaHistoryOpen", true);
}
export function closeFeaHistory(): void {
	setState("feaHistoryOpen", false);
}
export function openFeaExplain(): void {
	setState("feaExplainOpen", true);
}
export function closeFeaExplain(): void {
	setState("feaExplainOpen", false);
}
export function openFeaSettings(): void {
	setState("feaSettingsOpen", true);
}
export function closeFeaSettings(): void {
	setState("feaSettingsOpen", false);
}
export function openWingDesigner(): void {
	setState("wingDesignerOpen", true);
}
export function closeWingDesigner(): void {
	setState("wingDesignerOpen", false);
}
export function openAircraftDesigner(): void {
	setState("aircraftDesignerOpen", true);
}
export function closeAircraftDesigner(): void {
	setState("aircraftDesignerOpen", false);
}
// The airfoil picker carries a callback (set via requestAirfoilPick) — the picker
// overlay invokes it with the chosen name. Kept in a module signal, not the store,
// because it holds a function.
let airfoilPickCurrent = "";
let airfoilPickCallback: ((name: string) => void) | null = null;
// The key that OPENS the picker (Enter, on a designer's airfoil field) is the same
// key the picker uses to PICK — so the opening keypress would instantly select item
// 0 and close (the "same-key self-close" trap). Arm on a microtask: false while the
// opening event is still dispatching, true before the next keypress.
let airfoilPickerArmed = false;
export function isAirfoilPickerArmed(): boolean {
	return airfoilPickerArmed;
}
export function requestAirfoilPick(current: string, onPick: (name: string) => void): void {
	airfoilPickCurrent = current;
	airfoilPickCallback = onPick;
	airfoilPickerArmed = false;
	setState("airfoilPickerOpen", true);
	queueMicrotask(() => {
		airfoilPickerArmed = true;
	});
}
export function getAirfoilPickCurrent(): string {
	return airfoilPickCurrent;
}
export function resolveAirfoilPick(name: string): void {
	airfoilPickCallback?.(name);
	airfoilPickCallback = null;
	setState("airfoilPickerOpen", false);
}
export function closeAirfoilPicker(): void {
	airfoilPickCallback = null;
	setState("airfoilPickerOpen", false);
}
export function openVspPrompt(): void {
	setState("vspPromptOpen", true);
}
export function closeVspPrompt(): void {
	setState("vspPromptOpen", false);
}
/** History overlay → VSP tab: recreate this run's structure (rebuild its parts). */
export function requestFeaRecreate(run: FeaRun): void {
	setState("feaRecreateRequest", structuredClone(unwrap(run)));
	setState("feaHistoryOpen", false);
}
export function consumeFeaRecreate(): FeaRun | null {
	const r = state.feaRecreateRequest;
	if (r) setState("feaRecreateRequest", null);
	return r ? (structuredClone(unwrap(r)) as FeaRun) : null;
}
/** Gallery → Design tab: restore this airfoil as the modified geometry. */
export function requestDesignRestore(airfoil: Airfoil): void {
	setState("designRestoreRequest", structuredClone(unwrap(airfoil)));
	setState("designSnapshotsOpen", false);
}
export function consumeDesignRestore(): Airfoil | null {
	const a = state.designRestoreRequest;
	if (a) setState("designRestoreRequest", null);
	return a;
}

export function toggleHelp(): void {
	setState("helpOpen", !state.helpOpen);
}

export function openHelp(): void {
	setState("helpOpen", true);
}

export function closeHelp(): void {
	setState("helpOpen", false);
}

export function toggleGuide(): void {
	setState("guideOpen", !state.guideOpen);
}

export function closeGuide(): void {
	setState("guideOpen", false);
}

export function openLearn(moduleId?: string): void {
	// `:learn <module>` jumps the reader straight to that module (Shift+L opens
	// the last-read position instead).
	if (moduleId) setState("learnInitialModule", moduleId);
	setState("learnOpen", true);
}

/** The Learn reader consumes the one-shot `:learn <module>` jump after landing. */
export function consumeLearnJump(): void {
	setState("learnInitialModule", null);
}

export function closeLearn(): void {
	setState("learnOpen", false);
}export function setLoading(loading: boolean): void {
	if (loading) setState("loadingStartedAt", Date.now());
	setState("loading", loading);
}

export function setError(error: string | null): void {
	setState("error", error);
}

export function clearError(): void {
	setState("error", null);
}

// Track the status message timeout
let statusMessageTimeout: ReturnType<typeof setTimeout> | null = null;

export function setStatusMessage(
	message: string | null,
	autoClear = true,
): void {
	// Clear any existing timeout
	if (statusMessageTimeout) {
		clearTimeout(statusMessageTimeout);
		statusMessageTimeout = null;
	}

	setState("statusMessage", message);

	// Auto-clear after 5 seconds if message is not null and autoClear is true
	if (message && autoClear) {
		statusMessageTimeout = setTimeout(() => {
			setState("statusMessage", null);
			statusMessageTimeout = null;
		}, 5000);
	}
}

export function toggleSettings(): void {
	setState("settingsOpen", !state.settingsOpen);
	setState("settingsEditingOpen", false);
}

export function openSettings(): void {
	setState("settingsOpen", true);
	setState("settingsEditingOpen", false);
}

export function closeSettings(): void {
	setState("settingsOpen", false);
	setState("settingsEditingOpen", false);
}

export function setSettingsEditing(active: boolean): void {
	setState("settingsEditingOpen", active);
}

export function toggleExport(): void {
	setState("exportOpen", !state.exportOpen);
}

export function openExport(): void {
	setState("exportOpen", true);
}

export function closeExport(): void {
	setState("exportOpen", false);
}

// =============================================================================
// PPAR (XFOIL panel control) Actions
// =============================================================================

export function openPpar(): void {
	setState("pparOpen", true);
}

export function closePpar(): void {
	setState("pparOpen", false);
}

export function openPointEditor(): void {
	setState("pointEditorOpen", true);
}

export function closePointEditor(): void {
	setState("pointEditorOpen", false);
}

export function openScreener(): void {
	setState("screenerOpen", true);
}

export function closeScreener(): void {
	setState("screenerOpen", false);
}

export function openWingLlt(): void {
	setState("wingLltOpen", true);
}

export function closeWingLlt(): void {
	setState("wingLltOpen", false);
}

export function openMission(): void {
	setState("missionOpen", true);
}

export function closeMission(): void {
	setState("missionOpen", false);
}

export function openStability(): void {
	setState("stabilityOpen", true);
}

export function closeStability(): void {
	setState("stabilityOpen", false);
}

// =============================================================================
// Chat Search Actions
// =============================================================================

/** Open the full-history chat search overlay (`/` in the chat tab, or
 *  `:chatsearch <q>` which prefills the query). */
export function openChatSearch(query = ""): void {
	if (query) setState("chatSearchInitialQuery", query);
	setState("chatSearchOpen", true);
}

export function closeChatSearch(): void {
	setState("chatSearchOpen", false);
	setState("chatSearchInitialQuery", "");
}

// =============================================================================
// Chat: agent command help (prefetched — see src/integrations/ai-cli/commands.ts)
// =============================================================================

export function setAgentCommandHelp(tool: string, text: string): void {
	setState("agentCommandHelp", tool, text);
}

export function openChatHelp(tool: string): void {
	setState("chatHelpTool", tool);
	setState("chatHelpOpen", true);
}

export function closeChatHelp(): void {
	setState("chatHelpOpen", false);
	setState("chatHelpTool", null);
}

// =============================================================================
// Chat: slash-command menu (`/` dropdown — see SlashMenu.tsx)
// =============================================================================

export function setChatSlashMenuOpen(open: boolean): void {
	setState("chatSlashMenuOpen", open);
	if (!open) setState("chatSlashMenuIndex", 0);
}

export function setChatSlashMenuIndex(index: number): void {
	setState("chatSlashMenuIndex", index);
}

export function setChatSlashMenuDismissed(dismissed: boolean): void {
	setState("chatSlashMenuDismissed", dismissed);
}

/**
 * Set custom XFOIL panel parameters (from the PPAR screen). Passing null clears
 * the override so the chosen panel PRESET applies again. The effective params are
 * `analysisSettings.panelParams ?? PANEL_PRESETS[panelPreset]`.
 */
export function setPanelParams(params: PanelParameters | null): void {
	// A result/polar computed with the previous panel distribution is invalid
	// once the distribution changes — match every other analysis setting
	// (setMach/setNcrit/setEngine… always invalidate, even on an equal change).
	invalidateAnalysisOutputs();
	setState("analysisSettings", "panelParams", params ?? undefined);
}

/** The panel parameters the XFOIL runs actually use (custom override or preset). */
export function effectivePanelParams(): PanelParameters {
	return state.analysisSettings.panelParams ?? PANEL_PRESETS[state.analysisSettings.panelPreset];
}

// =============================================================================
// Airfoil Library (refine / save user airfoils)
// =============================================================================

/**
 * Refine the selected airfoil to a finer, cosine-spaced geometry WITHOUT touching
 * the original: it's saved as a NEW library airfoil (so it appears in the Airfoils
 * browser), becomes the current selection, and the user is told. Coarse imports
 * (e.g. UIUC foils XFOIL can't converge) become smooth and analysable this way.
 */
export async function refineCurrentAirfoil(
	nPoints = 200,
	name?: string,
): Promise<void> {
	const af = state.selectedAirfoil;
	if (!af) {
		setError("No airfoil selected to refine");
		return;
	}
	if (!af.coordinates && !af.kulfan) {
		setError(`${af.name} has no geometry to refine`);
		return;
	}
	const n = Math.max(40, Math.min(400, Math.round(nPoints)));
	try {
		const { repanel } = await import("../../core/airfoil");
		const { saveAirfoilToLibrary } = await import("../../core/airfoil-library");
		const before = af.coordinates?.x.length ?? 0;
		const refined = repanel(af, n);
		const newName = name?.trim() || `${af.name} (refined ${n})`;
		const saved = saveAirfoilToLibrary(
			refined,
			newName,
			`Refined from ${af.name} (${before} → ${refined.coordinates?.x.length ?? n} pts)`,
		);
		selectAirfoil(saved);
		bumpAirfoilLibraryEpoch();
		setStatusMessage(
			`Refined '${af.name}' → '${newName}' (${before} → ${refined.coordinates?.x.length ?? n} pts) · saved to the Airfoils library and selected`,
		);
	} catch (err) {
		logError("Refine airfoil", err);
		setError(`Could not refine ${af.name}: ${err instanceof Error ? err.message : "error"}`);
	}
}

/**
 * Smooth the selected airfoil's surface (GDES SMOO equivalent) — de-noise
 * kinks/scan artefacts — and save the result to the library as a new airfoil.
 */
export async function smoothCurrentAirfoil(
	strength = 0.5,
	iterations = 2,
	name?: string,
): Promise<void> {
	const af = state.selectedAirfoil;
	if (!af) {
		setError("No airfoil selected to smooth");
		return;
	}
	const coords = af.coordinates;
	if (!coords || coords.x.length < 5) {
		setError(`${af.name} has no coordinates to smooth`);
		return;
	}
	try {
		const { smoothSurface, computeGeometryProperties } = await import("../../core/geometry");
		const { saveAirfoilToLibrary } = await import("../../core/airfoil-library");
		const s = Math.max(0, Math.min(1, strength));
		const iters = Math.max(1, Math.min(10, Math.round(iterations)));
		const smoothed = smoothSurface(coords, s, iters);
		const props = computeGeometryProperties(smoothed);
		const newName = name?.trim() || `${af.name} (smoothed)`;
		const edited: Airfoil = {
			id: "",
			name: newName,
			source: "custom",
			coordinates: smoothed,
			metadata: {
				...(af.metadata ?? {}),
				maxThickness: props.maxThickness,
				maxThicknessLocation: props.maxThicknessLocation,
				maxCamber: props.maxCamber,
				maxCamberLocation: props.maxCamberLocation,
			},
		};
		const saved = saveAirfoilToLibrary(edited, newName);
		selectAirfoil(saved);
		bumpAirfoilLibraryEpoch();
		setStatusMessage(
			`Smoothed '${af.name}' → '${newName}' (λ=${s}, ${iters} iters) · saved to the Airfoils library and selected`,
		);
	} catch (err) {
		logError("Smooth airfoil", err);
		setError(`Could not smooth ${af.name}: ${err instanceof Error ? err.message : "error"}`);
	}
}

/**
 * Write the selected airfoil to a `.dat` file and report the exact XFOIL `LOAD`
 * command — so you can drop the airfoil straight into your own XFOIL session.
 * Returns the path (or null).
 */
export async function exportSelectedAirfoilForXfoil(): Promise<string | null> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return null;
	}
	try {
		const { join } = await import("node:path");
		const { getExportDir } = await import("../../core/paths");
		const { exportAirfoilDat } = await import("../../core/airfoil");
		const safe = airfoil.name.replace(/[^a-z0-9]+/gi, "_").toLowerCase() || "airfoil";
		// getExportDir honors AEROTUI_OUTPUT_DIR/AEROTUI_HOME (isolation family)
		const path = join(getExportDir(), `${safe}.dat`);
		await Bun.write(path, exportAirfoilDat(airfoil)); // Bun.write creates parent dirs
		setStatusMessage(`Exported '${airfoil.name}' → ${path}  ·  in XFOIL:  LOAD ${path}`);
		return path;
	} catch (err) {
		logError("Export for XFOIL", err);
		setError(`Could not export for XFOIL: ${err instanceof Error ? err.message : "error"}`);
		return null;
	}
}

/**
 * Save the current selected airfoil into the library under a (new) name — used by
 * the airfoil point-editor. Returns nothing; surfaces the result via status/error.
 */
export async function saveCurrentAirfoilToLibrary(name: string): Promise<void> {
	const af = state.selectedAirfoil;
	if (!af) {
		setError("No airfoil to save");
		return;
	}
	const trimmed = name.trim();
	if (!trimmed) {
		setError("Enter a name to save the airfoil");
		return;
	}
	try {
		const { saveAirfoilToLibrary } = await import("../../core/airfoil-library");
		const saved = saveAirfoilToLibrary(af, trimmed);
		selectAirfoil(saved);
		bumpAirfoilLibraryEpoch();
		setStatusMessage(`Saved '${trimmed}' to the Airfoils library (id: ${saved.id})`);
	} catch (err) {
		logError("Save airfoil", err);
		setError(`Could not save airfoil: ${err instanceof Error ? err.message : "error"}`);
	}
}

/**
 * Save edited coordinates (from the point editor) as a NEW named library airfoil.
 * Recomputes geometry metadata from the new coords and drops any stale Kulfan fit;
 * the original airfoil is left untouched.
 */
export async function saveAirfoilWithCoordinates(
	coordinates: { x: number[]; y: number[] },
	name: string,
): Promise<void> {
	const trimmed = name.trim();
	if (!trimmed) {
		setError("Enter a name to save the airfoil");
		return;
	}
	if (coordinates.x.length < 4) {
		setError("Need at least 4 points to save an airfoil");
		return;
	}
	try {
		const { saveAirfoilToLibrary } = await import("../../core/airfoil-library");
		const { computeGeometryProperties } = await import("../../core/geometry");
		const props = computeGeometryProperties(coordinates);
		const src = state.selectedAirfoil;
		const edited: Airfoil = {
			id: src?.id ?? "",
			name: trimmed,
			source: "custom",
			coordinates,
			metadata: {
				...(src?.metadata ?? {}),
				maxThickness: props.maxThickness,
				maxThicknessLocation: props.maxThicknessLocation,
				maxCamber: props.maxCamber,
				maxCamberLocation: props.maxCamberLocation,
			},
		};
		const saved = saveAirfoilToLibrary(edited, trimmed);
		selectAirfoil(saved);
		bumpAirfoilLibraryEpoch();
		setStatusMessage(
			`Saved edited airfoil '${trimmed}' to the library (${coordinates.x.length} pts)`,
		);
	} catch (err) {
		logError("Save edited airfoil", err);
		setError(`Could not save airfoil: ${err instanceof Error ? err.message : "error"}`);
	}
}

// =============================================================================
// Command Mode Actions
// =============================================================================

export function openCommandMode(): void {
	setState("commandModeOpen", true);
	setInputMode(true);
}

export function closeCommandMode(): void {
	setState("commandModeOpen", false);
	setInputMode(false);
}

export function openGlobalSearch(): void {
	setState("globalSearchOpen", true);
}

// --- AI agent model palette -------------------------------------------------
export function openModelPalette(tool: string): void {
	setState("modelPaletteTool", tool);
	setState("modelPaletteOpen", true);
}
export function closeModelPalette(): void {
	setState("modelPaletteOpen", false);
}
/** Set (or clear, with undefined) the chosen model for an agent. */
export function setAgentModel(tool: string, model: string | undefined): void {
	setAgentModelsSig((m) => {
		const next = { ...m };
		if (model) next[tool] = model;
		else delete next[tool];
		return next;
	});
}

export function closeGlobalSearch(): void {
	setState("globalSearchOpen", false);
}

/** A missing session opts in; legacy sessions keep their saved workflow. */
export function restoreExerciseChooser(dismissed?: boolean): void {
	batch(() => {
		setState("exerciseChooserDismissed", dismissed !== false);
		setState("exerciseChooserOpen", dismissed === false);
	});
}
export function openExerciseChooser(): void { setState("exerciseChooserOpen", true); }
export function closeExerciseChooser(): void {
	batch(() => {
		// A new student can read or explore without provisioning an auto engine.
		if (!state.exerciseChooserDismissed) setEngine("analytical");
		setState("exerciseChooserDismissed", true);
		setState("exerciseChooserOpen", false);
	});
}

export function openTutorialList(): void {
	setState("tutorialListOpen", true);
}

export function closeTutorialList(): void {
	setState("tutorialListOpen", false);
}

export function openSetup(feature = state.activeTab === "cfd" ? "openfoam" : "core"): void {
	setState("setupFeature", feature);
	setState("setupOpen", true);
}
export function closeSetup(): void { setState("setupOpen", false); }

export function toggleCommandMode(): void {
	if (state.commandModeOpen) {
		closeCommandMode();
	} else {
		openCommandMode();
	}
}

/**
 * Returns true if any modal overlay is currently open
 * (command palette, help, settings, or export dialog).
 *
 * Use this to suppress rendering that conflicts with overlays,
 * e.g. Kitty/Sixel graphics images that sit outside the TUI
 * compositing pipeline.
 */
export function isAnyOverlayOpen(): boolean {
	// Derived from BLOCKING_OVERLAYS (single source of truth) so new overlays
	// can never be forgotten here again — this list drifting is exactly how
	// the Design preview kept painting OVER the snapshot carousel (the
	// gallery/compare/studio booleans were missing from the old manual blob).
	// The extra three self-gate their keys but still cover the screen.
	return (
		anyBlockingOverlayOpen() ||
		state.globalSearchOpen ||
		state.modelPaletteOpen ||
		state.tutorialListOpen
	);
}

// =============================================================================
// Tab Key Local Handling (blocks global Tab navigation)
// =============================================================================

export function setTabKeyLocal(local: boolean): void {
	setState("tabKeyLocal", local);
}

// =============================================================================
// Analysis Settings Actions
// =============================================================================

export function setAnalysisSetting<K extends keyof AnalysisSettings>(
	key: K,
	value: AnalysisSettings[K],
): void {
	if (key === "autoEngine" && !isAutoEngine(value)) {
		throw new Error("Automatic analysis supports only NeuralFoil, XFOIL, or Analytical. Select CFD explicitly.");
	}
	if (key === "Re" && !Object.is(state.analysisSettings.Re, value)) {
		cancelCfdRun();
		invalidateCfdResult();
	}
	invalidateAnalysisOutputs();
	setState("analysisSettings", key, value);
}

export function setReynolds(Re: number): void {
	if (!Object.is(state.analysisSettings.Re, Re)) {
		cancelCfdRun();
		invalidateCfdResult();
	}
	invalidateAnalysisOutputs();
	setState("analysisSettings", "Re", Re);
}

export function setMach(Mach: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "Mach", Mach);
}

export function setNcrit(Ncrit: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "Ncrit", Ncrit);
}

/** Forced (tripped) transition x/c on each surface; 1.0 = free transition. */
export function setForcedTransition(xtrTop: number, xtrBot: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "xtrTop", Math.max(0, Math.min(1, xtrTop)));
	setState("analysisSettings", "xtrBot", Math.max(0, Math.min(1, xtrBot)));
}

/** XFOIL VPAR Newton-solution acceleration parameter (default 0.01). */
export function setVacc(vacc: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "vacc", Math.max(0.0001, Math.min(1, vacc)));
}

/** XFOIL VPAR wake length / chord (default 1.0). */
export function setWakeLength(wakeLength: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "wakeLength", Math.max(0.5, Math.min(20, wakeLength)));
}

/** Flap hinge x/c used by the hinge-moment view; clamped to [0.5, 0.99]. */
export function setHingeX(hingeX: number): void {
	setState("hingeX", Math.max(0.5, Math.min(0.99, hingeX)));
}

/**
 * Human label for a result/polar `source`, making the provenance explicit so an
 * analytical estimate is never mistaken for the real backend.
 */
export function analysisSourceLabel(source: string | undefined): string {
	switch (source) {
		case "xfoil":
			return "XFOIL";
		case "neuralfoil":
			return "NeuralFoil (ML)";
		case "analytical":
			return "analytical (thin-airfoil)";
		case "openfoam":
			return "OpenFOAM (tutorial diagnostic)";
		case "su2":
			return "SU2 (steady RANS)";
		default:
			return source ?? "";
	}
}

export function setEngine(engine: EngineType): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "engine", engine);
}

/** Configure ordinary automatic analysis; CFD requires explicit selection. */
export function setAutoEngine(engine: AutoEngineType): void {
	setAnalysisSetting("autoEngine", engine);
}

export function setViscousMode(viscous: boolean): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "viscous", viscous);
}

export function setAlphaRange(min: number, max: number, step: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "alphaMin", min);
	setState("analysisSettings", "alphaMax", max);
	setState("analysisSettings", "alphaStep", step);
}

export function setClRange(min: number, max: number, step: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "clMin", min);
	setState("analysisSettings", "clMax", max);
	setState("analysisSettings", "clStep", step);
}

export function setSweepMode(mode: SweepVar): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "sweepMode", mode);
}

/** Reynolds-sweep range (log-spaced); points capped to MAX_SWEEP_POINTS. */
export function setReSweepRange(min: number, max: number, points?: number): void {
	invalidateAnalysisOutputs();
	// Floor Re at 1000, THEN keep reMin ≤ reMax — otherwise a sub-1000 range like
	// 500..900 stored reMin=1000 > reMax=900 (inverted sweep, wrong label).
	const lo = Math.max(1000, Math.min(min, max));
	const hi = Math.max(lo, Math.max(min, max));
	setState("analysisSettings", "reMin", lo);
	setState("analysisSettings", "reMax", hi);
	if (points != null && Number.isFinite(points)) {
		setState("analysisSettings", "rePoints", Math.max(2, Math.min(12, Math.round(points))));
	}
}

/** Mach-sweep range (linear). */
export function setMachSweepRange(min: number, max: number, step?: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "machSweepMin", Math.max(0, Math.min(min, max)));
	setState("analysisSettings", "machSweepMax", Math.max(0, Math.max(min, max)));
	if (step != null && Number.isFinite(step) && step > 0) {
		setState("analysisSettings", "machSweepStep", step);
	}
}

/** Fixed alpha held during Re/Mach sweeps. */
export function setSweepAlpha(alpha: number): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "sweepAlpha", alpha);
}

export function setPanelPreset(preset: PanelPreset): void {
	invalidateAnalysisOutputs();
	setState("analysisSettings", "panelPreset", preset);
	// Choosing a preset clears any custom PPAR override so the preset takes effect.
	setState("analysisSettings", "panelParams", undefined);
}

export function resetAnalysisSettings(): void {
	if (!Object.is(state.analysisSettings.Re, DEFAULT_ANALYSIS_SETTINGS.Re)) {
		cancelCfdRun();
		invalidateCfdResult();
	}
	invalidateAnalysisOutputs();
	setState("analysisSettings", { ...DEFAULT_ANALYSIS_SETTINGS });
}

// =============================================================================
// Polar Display Settings Actions
// =============================================================================

export function setPolarDisplaySetting<K extends keyof PolarDisplaySettings>(
	key: K,
	value: PolarDisplaySettings[K],
): void {
	setState("polarDisplaySettings", key, value);
}

export function toggleShowAllPoints(): void {
	const current = state.polarDisplaySettings.maxPoints;
	setState("polarDisplaySettings", "maxPoints", current === 0 ? 15 : 0);
}

// =============================================================================
// Export Settings Actions
// =============================================================================

export function setExportFormat(format: ExportFormat): void {
	setState("exportSettings", "format", format);
}

export function setExportPrecision(precision: number): void {
	setState("exportSettings", "precision", precision);
}

// =============================================================================
// Complex Actions
// =============================================================================

export function reset(): void {
	setState(initialState);
}

/**
 * Run quick analysis on selected airfoil using current settings
 */
/**
 * The analysis config the TUI's settings ACTUALLY imply — passed to every
 * service call so the selected engine, Mach, Ncrit and model size are honored.
 * (The old quick/polar paths passed NO config for anything but explicit XFOIL,
 * so "analytical"/"neuralfoil" selections silently became auto → NeuralFoil —
 * the "I changed the engine and a still uses neuralfoil" bug.)
 */
export function buildAnalysisConfig(
	settings: AppState["analysisSettings"],
	signal?: AbortSignal,
): AnalysisConfig {
	return {
		...(signal ? { signal } : {}),
		engine: settings.engine,
		autoEngine: settings.autoEngine,
		Mach: settings.Mach,
		Ncrit: settings.Ncrit,
		Re: settings.Re,
		modelSize: settings.modelSize,
		viscous: settings.viscous,
		// Forward the forced-transition setting — otherwise `:set xtr` was silently
		// ignored on the auto/neuralfoil analysis paths.
		xtrTop: settings.xtrTop,
		xtrBot: settings.xtrBot,
	};
}

/**
 * Whether the App-level quick-analysis ('a') / polar ('p') key handlers should
 * fire for a key press. Batch mode hands those keys to the airfoil browser
 * ('a' selects all, Shift+P runs the batch polar) — every global listener runs
 * for the same key, so without this gate the App's single-airfoil actions fired
 * ALONGSIDE the browser's own handlers on the same press.
 */
export function shouldRunAirfoilActionKey(
	tab: TabId,
	batchMode: boolean,
	hasSelectedAirfoil: boolean,
): boolean {
	return !batchMode && (tab === "airfoils" || tab === "analysis") && hasSelectedAirfoil;
}

export async function runQuickAnalysis(alpha = 5): Promise<void> {
	// Guard against concurrent analyses using module-level atomic flag
	// This prevents race conditions from multiple keyboard handlers
	if (_isAnalyzing || state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}
	_isAnalyzing = true;

	let airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected - press Enter to select first");
		_isAnalyzing = false;
		return;
	}

	// Debug: Check airfoil data
	if (!airfoil.coordinates && !airfoil.kulfan) {
		setError(`${airfoil.name} has no coordinates or Kulfan params`);
		_isAnalyzing = false;
		return;
	}
	const analysisContext = captureAnalysisContext();
	if (!analysisContext) {
		_isAnalyzing = false;
		return;
	}

	const settings = { ...state.analysisSettings };

	// Check if we need Kulfan parameters (for NeuralFoil or auto mode with viscous)
	// Auto mode typically uses NeuralFoil for viscous analysis
	const needsKulfan =
		(settings.engine === "neuralfoil" || settings.engine === "auto") &&
		settings.viscous;

	if (needsKulfan && !airfoil.kulfan) {
		// Try to fit Kulfan parameters from coordinates
		if (airfoil.coordinates) {
			setStatusMessage(`Fitting Kulfan params for ${airfoil.name}...`);
			try {
				const { coordinatesToKulfan } = await import("../../core/airfoil");
				const kulfan = coordinatesToKulfan(airfoil.coordinates);
				if (!isAnalysisContextCurrent(analysisContext)) {
					_isAnalyzing = false;
					return;
				}
				// Update the airfoil with fitted params (mutate in place for this session)
				airfoil = { ...airfoil, kulfan };
				// Also update the selected airfoil in state
				setState("selectedAirfoil", airfoil);
			} catch (fitErr) {
				const fitErrMsg = fitErr instanceof Error ? fitErr.message : "Unknown error";
				setError(`Failed to fit Kulfan params for ${airfoil.name}: ${fitErrMsg}`);
				setLoading(false);
				_isAnalyzing = false;
				return;
			}
		} else {
			// No coordinates either - fall back to XFOIL
			setStatusMessage(`No Kulfan params for ${airfoil.name}, using XFOIL...`);
			// Temporarily use XFOIL for this analysis
			const xfoil = new XfoilWrapper();
			setLoading(true);
			clearError();
			try {
				const xResult = await xfoil.analyze(airfoil, {
					alpha,
					Re: settings.Re,
					Mach: settings.Mach,
					Ncrit: settings.Ncrit,
					// Forced transition was dropped on the fallback path (present on the
					// explicit-xfoil branch) — thread it through.
					xtrTop: settings.xtrTop,
					xtrBot: settings.xtrBot,
					panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
					chordSegments: settings.chordSegments,
					vacc: settings.vacc,
					wakeLength: settings.wakeLength,
				});
				const result: AeroResult = {
					alpha: xResult.alpha,
					CL: xResult.CL,
					CD: xResult.CD,
					CM: xResult.CM,
					Top_Xtr: xResult.Top_Xtr,
					Bot_Xtr: xResult.Bot_Xtr,
					source: "xfoil",
					converged: xResult.converged,
					CDp: xResult.CDp,
				};
				publishIfAnalysisCurrent(analysisContext, () => {
					setCurrentResult(result);
					const ld = result.CL / result.CD;
					setStatusMessage(
						`xfoil (fallback): CL=${result.CL.toFixed(3)} CD=${result.CD.toFixed(5)} L/D=${ld.toFixed(1)}`,
					);
				});
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : "Unknown error";
				publishIfAnalysisCurrent(analysisContext, () => {
					setError(`Analysis failed: ${errMsg}`);
					setStatusMessage(null);
				});
			} finally {
				setLoading(false);
				_isAnalyzing = false;
			}
			return;
		}
	}

	setLoading(true);
	setStatusMessage(`Analyzing ${airfoil.name} (${settings.engine})...`);
	clearError();

	const usesXfoil = settings.engine === "xfoil" ||
		(settings.engine === "auto" && settings.viscous && settings.autoEngine === "xfoil");
	const xfoilController = usesXfoil ? new AbortController() : undefined;
	if (xfoilController) _xfoilPointController = xfoilController;
	const controller = isCfdEngine(settings.engine) ? new AbortController() : undefined;
	if (controller) _cfdAnalysisController = controller;
	try {
		let result: AeroResult;

		if (settings.engine === "xfoil" && xfoilController) {
			// Use XFOIL - doesn't need Kulfan params
			const xfoil = new XfoilWrapper();
			const xResult = await xfoil.analyze(airfoil, {
				alpha,
				Re: settings.Re,
				Mach: settings.Mach,
				Ncrit: settings.Ncrit,
				xtrTop: settings.xtrTop,
				xtrBot: settings.xtrBot,
				panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
				chordSegments: settings.chordSegments,
				vacc: settings.vacc,
				wakeLength: settings.wakeLength,
			}, { signal: xfoilController.signal });
			result = {
				alpha: xResult.alpha,
				CL: xResult.CL,
				CD: xResult.CD,
				CM: xResult.CM,
				Top_Xtr: xResult.Top_Xtr,
				Bot_Xtr: xResult.Bot_Xtr,
				source: "xfoil",
				converged: xResult.converged,
				CDp: xResult.CDp,
			};
		} else if (!settings.viscous && !isCfdEngine(settings.engine)) {
			// Inviscid mode → the thin-airfoil analytical engine, honestly tagged
			// by the router (no manual source overwrite).
			const service = getAnalysisService();
			result = await service.analyze(airfoil, alpha, settings.Re, {
				...buildAnalysisConfig(settings, controller?.signal),
				engine: "analytical",
				viscous: false,
			});
		} else {
			// Selected engine (auto/neuralfoil/analytical) — pass the REAL config
			// so the choice is honored and Mach/Ncrit/modelSize reach the engine.
			const service = getAnalysisService();
			result = await service.analyze(
				airfoil,
				alpha,
				settings.Re,
				buildAnalysisConfig(settings, (xfoilController ?? controller)?.signal),
			);
		}

		xfoilController?.signal.throwIfAborted();
		if (!isAnalysisContextCurrent(analysisContext)) return;
		setCurrentResult(result);
		const cfdFailure = cfdPointFailure(result);
		if (cfdFailure) setError(cfdFailure);
		const ld = result.CL / result.CD;
		// Report the engine that ACTUALLY ran, and call out a NeuralFoil→analytical
		// degrade so the user knows they got the thin-airfoil estimate, not the ML
		// model (the headline "NeuralFoil" only runs with the Python bridge).
		const degradedToAnalytical =
			(settings.engine === "neuralfoil" || settings.engine === "auto") &&
			result.source === "analytical";
		setStatusMessage(
			`${analysisSourceLabel(result.source)}: CL=${result.CL.toFixed(3)} CD=${result.CD.toFixed(5)} L/D=${ld.toFixed(1)}` +
				(result.cfd ? ` · ${result.cfd.convergence} · ${result.cfd.support}` : "") +
				(degradedToAnalytical
					? " · NeuralFoil ML unavailable — install with `aerotui neuralfoil install` or use XFOIL for higher fidelity"
					: ""),
		);
	} catch (err) {
		if (xfoilController?.signal.aborted) {
			if (err === xfoilController.signal.reason) {
				setStatusMessage("XFOIL point analysis cancelled");
			} else {
				setError(`XFOIL point analysis failed during cancellation: ${err instanceof Error ? err.message : String(err)}`);
				setStatusMessage(null);
			}
			return;
		}
		if (controller?.signal.aborted) return;
		const airfoilName = airfoil?.name ?? "unknown";
		const engineName = settings.engine;
		const errMsg = err instanceof Error ? err.message : String(err);

		// Log full error for debugging
		logError("Analysis", err);

		// Provide more specific error context
		let message = `Analysis failed for ${airfoilName} (${engineName}): ${errMsg}`;
		if (!isCfdEngine(settings.engine)) {
			if (errMsg.includes("XFOIL") || errMsg.includes("xfoil")) {
				message = `XFOIL error for ${airfoilName}: ${errMsg}. Try NeuralFoil engine instead.`;
			} else if (
				errMsg.includes("convergence") ||
				errMsg.includes("Convergence")
			) {
				message = `Convergence failed for ${airfoilName} at α=${alpha}°. Try different conditions.`;
			} else if (errMsg.includes("socket") || errMsg.includes("connection")) {
				message = `NeuralFoil service unavailable — the bridge auto-starts on first use, so retry the analysis or reinstall with: aerotui neuralfoil install`;
			}
		}

		publishIfAnalysisCurrent(analysisContext, () => {
			setError(message);
			setStatusMessage(null);
		});
	} finally {
		if (_xfoilPointController === xfoilController) _xfoilPointController = null;
		if (controller && _cfdAnalysisController === controller) _cfdAnalysisController = null;
		if (controller?.signal.aborted && state.statusMessage?.startsWith("Cancelling CFD")) setStatusMessage("CFD analysis cancelled");
		setLoading(false);
		_isAnalyzing = false;
	}
}

/**
 * Fetch Cp distribution at a given alpha using XFOIL
 */
export async function fetchCpDistribution(alpha = 5): Promise<void> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}
	const analysisContext = captureAnalysisContext();
	if (!analysisContext) return;
	// Respect the shared analysis guard — otherwise this fetch's finally{setLoading(false)}
	// clears the loading flag a running polar set, letting a second workload race it.
	if (_isAnalyzing || state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}
	_isAnalyzing = true;

	const settings = state.analysisSettings;
	setLoading(true);
	setStatusMessage(`Fetching Cp at α=${alpha}° (XFOIL)...`);
	clearError();

	try {
		const xfoil = new XfoilWrapper();
		const cp = await xfoil.getCpDistribution(airfoil, alpha, settings.Re, {
			Mach: settings.Mach,
			Ncrit: settings.Ncrit,
			xtrTop: settings.xtrTop,
			xtrBot: settings.xtrBot,
			panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
			vacc: settings.vacc,
			wakeLength: settings.wakeLength,
		});

		if (!isAnalysisContextCurrent(analysisContext)) return;
		setCurrentCp(cp);
		// Propagate CPmin/Mcrit onto the current result so the results panel shows them.
		if (state.currentResult && cp.CPmin != null) {
			setCurrentResult({
				...state.currentResult,
				CPmin: cp.CPmin,
				Mcrit: cp.Mcrit,
			});
		}
		const crit =
			cp.CPmin != null
				? ` · CPmin ${cp.CPmin.toFixed(2)}` +
					(cp.Mcrit != null && cp.Mcrit < 1 ? ` · Mcrit ${cp.Mcrit.toFixed(3)}` : "")
				: "";
		setStatusMessage(
			`Cp distribution at α=${alpha}° (${cp.x.length} points)${crit}`,
		);
	} catch (err) {
		const message = err instanceof Error ? err.message : "Cp fetch failed";
		publishIfAnalysisCurrent(analysisContext, () => {
			setError(message);
			setStatusMessage(null);
		});
	} finally {
		setLoading(false);
		_isAnalyzing = false;
	}
}

/**
 * Fetch boundary layer data at a given alpha using XFOIL
 */
export async function fetchBoundaryLayerData(alpha = 5): Promise<void> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}
	const analysisContext = captureAnalysisContext();
	if (!analysisContext) return;
	if (_isAnalyzing || state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}
	_isAnalyzing = true;

	const settings = state.analysisSettings;
	setLoading(true);
	setStatusMessage(`Fetching BL data at α=${alpha}° (XFOIL)...`);
	clearError();

	try {
		const xfoil = new XfoilWrapper();
		const blData = await xfoil.getBoundaryLayerData(airfoil, alpha, settings.Re, {
			Mach: settings.Mach,
			Ncrit: settings.Ncrit,
			xtrTop: settings.xtrTop,
			xtrBot: settings.xtrBot,
			panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
			vacc: settings.vacc,
			wakeLength: settings.wakeLength,
		});

		if (!isAnalysisContextCurrent(analysisContext)) return;
		setCurrentBLData(blData);
		const upperPts = blData.upper.length;
		const lowerPts = blData.lower.length;
		const sepInfo = blData.separation.upperSeparated ? "sep detected" : "attached";
		setStatusMessage(`BL at α=${alpha}° (${upperPts}+${lowerPts} pts, ${sepInfo})`);
	} catch (err) {
		const message = err instanceof Error ? err.message : "BL fetch failed";
		publishIfAnalysisCurrent(analysisContext, () => {
			setError(message);
			setStatusMessage(null);
		});
	} finally {
		setLoading(false);
		_isAnalyzing = false;
	}
}

/**
 * Flap hinge moment about `hingeX`. Prefers XFOIL's real viscous Ch
 * (FNEW/FMOM); falls back to the thin-airfoil estimate from the current Cp when
 * XFOIL is unavailable or fails to converge.
 */
export async function fetchHingeMoment(alpha: number, hingeX: number): Promise<void> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}
	const analysisContext = captureAnalysisContext();
	if (!analysisContext) return;
	if (_isAnalyzing || state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}
	_isAnalyzing = true;
	const settings = state.analysisSettings;
	setLoading(true);
	setStatusMessage(`Computing hinge moment at α=${alpha}° (XFOIL FMOM)...`);
	clearError();

	try {
		const xfoil = new XfoilWrapper();
		const hm = await xfoil.getHingeMoment(airfoil, alpha, settings.Re, hingeX, 0, {
			Mach: settings.Mach,
			Ncrit: settings.Ncrit,
			xtrTop: settings.xtrTop,
			xtrBot: settings.xtrBot,
			vacc: settings.vacc,
			wakeLength: settings.wakeLength,
		});
		if (hm.converged && Number.isFinite(hm.Ch)) {
			if (!isAnalysisContextCurrent(analysisContext)) return;
			setStatusMessage(
				`Hinge ${(hingeX * 100).toFixed(0)}% chord, α=${alpha}° → Ch = ${hm.Ch.toFixed(4)} ` +
					`(viscous XFOIL · Fx ${hm.xForce.toFixed(4)} Fy ${hm.yForce.toFixed(4)})`,
			);
			return;
		}
		throw new Error("XFOIL did not converge");
	} catch (err) {
		if (!isAnalysisContextCurrent(analysisContext)) return;
		// Fall back to the thin-airfoil estimate from the current Cp, if we have one.
		const cp = state.currentCp;
		if (cp) {
			const { computeHingeMoment } = await import("../../core/geometry");
			const hm = computeHingeMoment(cp, hingeX);
			setStatusMessage(
				`Hinge ${(hingeX * 100).toFixed(0)}% chord → Ch = ${hm.Ch.toFixed(4)} (thin-airfoil estimate — XFOIL unavailable)`,
			);
		} else {
			const message = err instanceof Error ? err.message : "Hinge moment failed";
			setError(message);
			setStatusMessage("Hinge moment needs XFOIL or a fetched Cp ('c')");
		}
	} finally {
		setLoading(false);
		_isAnalyzing = false;
	}
}

/**
 * Generate polar sweep for selected airfoil using current settings
 */
export async function runPolarAnalysis(): Promise<void> {
	// Guard against concurrent analyses using module-level atomic flag
	if (_isAnalyzing || state.loading) {
		const active = _activeXfoilSweep;
		if (active?.mode !== "CL" || !active.controller.signal.aborted || state.analysisSettings.engine !== "xfoil" ||
			state.analysisSettings.sweepMode !== "cl" || !state.selectedAirfoil) {
			setStatusMessage("Analysis already in progress");
			return;
		}
		if (_queuedClSweep) return;
		const queued = Promise.withResolvers<void>();
		_queuedClSweep = queued;
		setStatusMessage("XFOIL CL sweep queued — waiting for previous transport", false);
		await queued.promise;
		if (_queuedClSweep !== queued) return;
		_queuedClSweep = null;
	}
	_isAnalyzing = true;

	let airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		_isAnalyzing = false;
		return;
	}
	const analysisContext = captureAnalysisContext();
	if (!analysisContext) {
		_isAnalyzing = false;
		return;
	}

	const settings = { ...state.analysisSettings };

	// Check if we need Kulfan parameters (only for NeuralFoil)
	const needsKulfan = settings.engine === "neuralfoil";

	if (needsKulfan && !airfoil.kulfan) {
		// Try to fit Kulfan parameters from coordinates
		if (airfoil.coordinates) {
			setStatusMessage(`Fitting Kulfan params for ${airfoil.name}...`);
			const { coordinatesToKulfan } = await import("../../core/airfoil");
			const kulfan = coordinatesToKulfan(airfoil.coordinates);
			if (!isAnalysisContextCurrent(analysisContext)) {
				_isAnalyzing = false;
				return;
			}
			airfoil = { ...airfoil, kulfan };
			setState("selectedAirfoil", airfoil);
		} else {
			setError("Airfoil has no coordinates. Cannot analyze.");
			_isAnalyzing = false;
			return;
		}
	}
	setLoading(true);

	// Determine sweep mode and check compatibility
	// CL sweep is XFOIL-only (CSEQ). If it's requested with any other engine it silently
	// degrades to an alpha sweep, so treat it as NOT a CL sweep here — otherwise numPoints
	// stayed CL-based over an alpha run and the completion reported bogus "α non-converged".
	const clRequested = settings.sweepMode === "cl";
	if (clRequested && isCfdEngine(settings.engine)) {
		setError("CFD coefficient analysis requires an alpha, Reynolds, or Mach sweep. CL-target sweeps require XFOIL.");
		setLoading(false);
		_isAnalyzing = false;
		return;
	}
	const isClSweep = clRequested && settings.engine === "xfoil";
	const isReSweep = settings.sweepMode === "re";
	const isMachSweep = settings.sweepMode === "mach";

	// Piecewise alpha distribution (shared by all engines). When segments are
	// defined it overrides the uniform alphaMin/Max/Step for the ALPHA sweep.
	if (!isAnalysisContextCurrent(analysisContext)) {
		setLoading(false);
		_isAnalyzing = false;
		return;
	}
	const distAlphas =
		!isClSweep && settings.alphaSegments.length > 0
			? distributeAlphas(settings.alphaSegments)
			: null;

	// Calculate expected number of points for progress tracking. Cap to the SAME limits
	// the solver enforces (Re/Mach sweeps → MAX_SWEEP_POINTS = 12, alpha → 1000 in the
	// router) — otherwise numPoints claimed e.g. 41 Mach / 2001 alpha points and the
	// later `missing = numPoints - solved` produced a bogus "N non-converged, skipped".
	const MAX_SWEEP_POINTS = 12;
	const MAX_ALPHA_POINTS = 1000;
	const numPoints = isClSweep
		? Math.ceil((settings.clMax - settings.clMin) / settings.clStep) + 1
		: isReSweep
			? Math.min(settings.rePoints, MAX_SWEEP_POINTS)
			: isMachSweep
				? Math.min(
						Math.ceil((settings.machSweepMax - settings.machSweepMin) / settings.machSweepStep) + 1,
						MAX_SWEEP_POINTS,
					)
				: Math.min(
						distAlphas?.length ??
							Math.ceil((settings.alphaMax - settings.alphaMin) / settings.alphaStep) + 1,
						MAX_ALPHA_POINTS,
					);

	const sweepDesc = isClSweep
		? `CL ${settings.clMin.toFixed(1)}→${settings.clMax.toFixed(1)}`
		: isReSweep
			? `Re ${(settings.reMin / 1e6).toFixed(2)}→${(settings.reMax / 1e6).toFixed(2)}M @ α=${settings.sweepAlpha}°`
			: isMachSweep
				? `Mach ${settings.machSweepMin}→${settings.machSweepMax} @ α=${settings.sweepAlpha}°`
				: `α ${settings.alphaMin}°→${settings.alphaMax}°`;

	const presetInfo = settings.panelPreset !== "default"
		? ` [${settings.panelPreset}]`
		: "";

	// CL sweep only works with XFOIL — surface the degrade IN the generating message so it
	// isn't immediately overwritten (it was, so the user never saw the fallback notice).
	const clFallbackNote =
		clRequested && settings.engine !== "xfoil"
			? " · CL sweep needs XFOIL — running an alpha sweep instead"
			: "";

	const autoXfoilSweep = settings.engine === "auto" && settings.autoEngine === "xfoil";
	const xfoilSweep: XfoilSweepRequest | undefined = settings.engine === "xfoil" || autoXfoilSweep
		? {
				controller: new AbortController(),
				mode: isClSweep ? "CL" : isReSweep ? "Reynolds" : isMachSweep ? "Mach" : "alpha",
			}
		: undefined;
	const controller = xfoilSweep?.controller ?? (isCfdEngine(settings.engine) ? new AbortController() : undefined);
	if (xfoilSweep) _activeXfoilSweep = xfoilSweep;
	else if (controller) _cfdAnalysisController = controller;
	let xfoilCancellationFailed = false;
	try {
		setStatusMessage(
			`Generating ${numPoints}-point polar for ${airfoil.name} (${sweepDesc}${presetInfo})...${clFallbackNote}`,
		);
		clearError();
		let polar: Polar;

		if (isReSweep || isMachSweep) {
			// Parametric sweep (Re or Mach) — engine-agnostic loop of single points.
			const service = getAnalysisService();
			const cfg = {
				signal: controller?.signal,
				engine: settings.engine,
				// "auto" resolves to autoEngine downstream — dropping it meant a sweep
				// ignored the configured auto target.
				autoEngine: settings.autoEngine,
				modelSize: settings.modelSize,
				// Ncrit + forced transition were dropped → every sweep point solved at
				// Ncrit=9 / free transition regardless of the settings panel.
				Ncrit: settings.Ncrit,
				xtrTop: settings.xtrTop,
				xtrBot: settings.xtrBot,
				// VPAR Newton accel + wake length were dropped too — sweep points solved
				// at XFOIL's defaults, not the settings-panel values.
				vacc: settings.vacc,
				wakeLength: settings.wakeLength,
				maxIterations: isCfdEngine(settings.engine) ? undefined : settings.maxIterations,
				viscous: settings.viscous,
				panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
				chordSegments: settings.chordSegments,
			};
			polar = isReSweep
				? await service.generateReSweep(
						airfoil,
						settings.sweepAlpha,
						{ min: settings.reMin, max: settings.reMax, points: settings.rePoints },
						settings.Mach,
						cfg,
					)
				: await service.generateMachSweep(
						airfoil,
						settings.sweepAlpha,
						settings.Re,
						{ min: settings.machSweepMin, max: settings.machSweepMax, step: settings.machSweepStep },
						cfg,
					);
		} else if (settings.engine === "xfoil") {
			// Use XFOIL for polar
			const xfoil = new XfoilWrapper();

			if (isClSweep) {
				// CL sweep mode (CSEQ)
				const xResult = await xfoil.generateCLPolar(
					airfoil,
					{
						start: settings.clMin,
						end: settings.clMax,
						step: settings.clStep,
					},
					settings.Re,
					{
						Mach: settings.Mach,
						Ncrit: settings.Ncrit,
						panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
						chordSegments: settings.chordSegments,
						vacc: settings.vacc,
						wakeLength: settings.wakeLength,
					},
					{ signal: controller?.signal },
				);
				controller?.signal.throwIfAborted();

				polar = {
					airfoil,
					Re: settings.Re,
					Mach: settings.Mach,
					Ncrit: settings.Ncrit,
					points: xResult.points.map((p) => ({
						alpha: p.alpha,
						CL: p.CL,
						CD: p.CD,
						CM: p.CM,
						Top_Xtr: p.Top_Xtr,
						Bot_Xtr: p.Bot_Xtr,
						source: "xfoil" as const,
						converged: p.converged,
						CDp: p.CDp,
					})),
					source: "xfoil",
					timestamp: new Date(),
				};
			} else {
				// Alpha sweep mode (ASEQ)
				const polarT0 = Date.now();
				const xResult = await xfoil.generatePolar(
					airfoil,
					{
						start: settings.alphaMin,
						end: settings.alphaMax,
						step: settings.alphaStep,
					},
					settings.Re,
					{
						Mach: settings.Mach,
						Ncrit: settings.Ncrit,
						panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
						chordSegments: settings.chordSegments,
						vacc: settings.vacc,
						wakeLength: settings.wakeLength,
					},
					(done, total) => {
						if (!isAnalysisContextCurrent(analysisContext)) return;
						const el = Math.round((Date.now() - polarT0) / 1000);
						setStatusMessage(
							`Polar ${airfoil.name}: ${done}/${total} pts converged · ${el}s (xfoil — slow points are normal near stall)`,
						);
					},
					// The point distribution (when set) overrides the uniform range.
					distAlphas ?? undefined,
					{ signal: controller?.signal },
				);
				controller?.signal.throwIfAborted();

				polar = {
					airfoil,
					Re: settings.Re,
					Mach: settings.Mach,
					Ncrit: settings.Ncrit,
					points: xResult.points.map((p) => ({
						alpha: p.alpha,
						CL: p.CL,
						CD: p.CD,
						CM: p.CM,
						Top_Xtr: p.Top_Xtr,
						Bot_Xtr: p.Bot_Xtr,
						source: "xfoil" as const,
						converged: p.converged,
						CDp: p.CDp,
					})),
					source: "xfoil",
					timestamp: new Date(),
				};
			}
		} else {
			// Routed alpha sweep, including Auto when its target is XFOIL.
			const service = getAnalysisService();
			polar = await service.generatePolar(
				airfoil,
				{
					start: settings.alphaMin,
					end: settings.alphaMax,
					step: settings.alphaStep,
				},
				settings.Re,
				settings.Mach,
				// alphas (the point distribution) overrides the uniform range.
				{ ...buildAnalysisConfig(settings, controller?.signal), alphas: distAlphas ?? undefined },
			);
		}

		xfoilSweep?.controller.signal.throwIfAborted();
		if (!isAnalysisContextCurrent(analysisContext)) return;

		// Any engine can return zero converged points (e.g. XFOIL on a coarse or
		// strongly-cambered airfoil where the sweep never converges). Surface that
		// clearly instead of leaving the plot tabs blank with no explanation.
		if (polar.cfd && polar.points.length === 0) {
			setCurrentPolar(polar);
			setError(`${cfdPolarFailure(polar)}. ${polar.cfd.failures.map(failure => failure.error).join("; ")}`);
			setStatusMessage(null);
			return;
		}
		if (polar.points.length === 0) {
			setError(
				`No converged polar points for ${airfoil.name} (${settings.engine}). ` +
					"Try a narrower alpha range, ':refine' for finer geometry, or the NeuralFoil engine.",
			);
			setStatusMessage(null);
			return;
		}

		setCurrentPolar(polar);
		const cfdFailure = cfdPolarFailure(polar);
		if (cfdFailure) setError(cfdFailure);

		// Calculate convergence stats for status message
		const convergedPoints = polar.points.filter((p) => p.converged !== false).length;
		const missing = Math.max(0, numPoints - polar.points.length);
		const convergeInfo =
			convergedPoints < polar.points.length
				? ` (${convergedPoints}/${polar.points.length} converged)`
				: missing > 0
					? ` (${missing} α non-converged, skipped)`
					: "";

		setStatusMessage(
			polar.cfd
				? `CFD polar: ${polar.cfd.completedPoints}/${polar.cfd.requestedPoints} completed; ${convergedPoints} converged · ${[...new Set(polar.points.map(point => point.cfd?.support))].join(", ")}`
				: `Polar complete: ${polar.points.length} points${convergeInfo} (${settings.engine})`,
		);
		setActiveTab("analysis");

		// Auto-save to vault if enabled
		if (vaultState.autoSavePolars) {
			try {
				if (!vaultState.initialized) {
					await initializeVault();
				}
				if (!isAnalysisContextCurrent(analysisContext)) return;
				const vault = getVaultManager();
				const stored = await vault.storePolar(unwrap(polar), polar.airfoil.id, "");
				upsertStoredPolar(stored);
			} catch (err) {
				/* auto-save to vault is best-effort — don't interrupt polar generation flow */
				logError("Vault auto-save", err);
			}
		}
	} catch (err) {
		if (controller?.signal.aborted) {
			// A distinct transport failure is not a clean cancellation and
			// cannot authorize dispatch of the replacement.
			if (xfoilSweep && err !== controller.signal.reason) {
				xfoilCancellationFailed = true;
				setError(`XFOIL ${xfoilSweep.mode} sweep failed during cancellation: ${err instanceof Error ? err.message : String(err)}`);
				setStatusMessage(null);
			}
			return;
		}
		const airfoilName = airfoil?.name ?? "unknown";
		const engineName = settings.engine;
		const errMsg = err instanceof Error ? err.message : "Unknown error";

		// Provide more specific error context. Only claim "not available" when
		// the binary genuinely isn't there — the old catch-all rewrote ANY
		// message containing "XFOIL" (including "XFOIL timed out after 30000ms")
		// into "install XFOIL", which is a lie on a machine where it runs fine.
		let message = `Polar generation failed for ${airfoilName} (${engineName}): ${errMsg}`;
		if (!isCfdEngine(settings.engine)) {
			if (/ENOENT|not found|not installed|No such file/i.test(errMsg)) {
				message = `XFOIL not available for ${airfoilName}. Install XFOIL or use NeuralFoil.`;
			} else if (/timed out|stalled/i.test(errMsg)) {
				message = `${airfoilName}: ${errMsg} — try a narrower alpha range, a coarser step, or :set preset quick.`;
			} else if (
				errMsg.includes("convergence") ||
				errMsg.includes("Convergence")
			) {
				message = `${airfoilName}: Convergence issues in polar sweep. Try narrower alpha range.`;
			} else if (errMsg.includes("socket") || errMsg.includes("connection")) {
				message = `NeuralFoil service unavailable — the bridge auto-starts on first use, so retry the analysis or reinstall with: aerotui neuralfoil install`;
			}
		}

		publishIfAnalysisCurrent(analysisContext, () => {
			setError(message);
			setStatusMessage(null);
		});
	} finally {
		if (xfoilSweep) {
			if (_activeXfoilSweep === xfoilSweep) {
				_activeXfoilSweep = null;
				if (xfoilCancellationFailed) dropQueuedClSweep();
				_isAnalyzing = false;
				if (_queuedClSweep) {
					_queuedClSweep.resolve();
				} else {
					batch(() => {
						if (!xfoilCancellationFailed && xfoilSweep.controller.signal.aborted) {
							setStatusMessage(`XFOIL ${xfoilSweep.mode} sweep cancelled`);
						}
						setLoading(false);
					});
				}
			}
		} else {
			if (controller && _cfdAnalysisController === controller) _cfdAnalysisController = null;
			if (controller?.signal.aborted && state.statusMessage?.startsWith("Cancelling CFD")) setStatusMessage("CFD analysis cancelled");
			setLoading(false);
			_isAnalyzing = false;
		}
	}
}

/**
 * Run batch polar analysis on multiple airfoils
 * Generates polars for all batch-selected airfoils and adds them to comparison
 */
export async function prepareBatchVaultAutoSave(options: {
	enabled: boolean;
	initialized: boolean;
	initialize: () => Promise<boolean>;
}): Promise<boolean> {
	if (!options.enabled) return false;
	if (options.initialized) return true;
	return options.initialize();
}

export async function runBatchPolarAnalysis(airfoils: Airfoil[]): Promise<void> {
	if (airfoils.length === 0) {
		setStatusMessage("No airfoils selected for batch analysis");
		return;
	}

	if (_isAnalyzing || state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}

	_isAnalyzing = true;
	const settings = { ...state.analysisSettings };
	const controller = isCfdEngine(settings.engine) ? new AbortController() : undefined;
	if (controller) _cfdAnalysisController = controller;
	const total = airfoils.length;
	let completed = 0;
	let failed = 0;
	const results: Polar[] = [];

	setLoading(true);
	setBatchState("batchStartedAt", Date.now());
	setBatchState("batchProgress", { current: 0, total });
	setStatusMessage(`Batch analysis: 0/${total} airfoils...`);
	try {
		const batchVaultReady = await prepareBatchVaultAutoSave({
			enabled: vaultState.autoSavePolars,
			initialized: vaultState.initialized,
			initialize: initializeVault,
		});

		for (const airfoil of airfoils) {
			if (controller?.signal.aborted) return;
			try {
				setBatchState("batchProgress", { current: completed + failed, total });
				setStatusMessage(`Analyzing ${airfoil.name} (${completed + failed + 1}/${total})...`);

				let processedAirfoil = airfoil;

				// Fit Kulfan if needed for NeuralFoil
				if (settings.engine === "neuralfoil" && !airfoil.kulfan && airfoil.coordinates) {
					const { coordinatesToKulfan } = await import("../../core/airfoil");
					const kulfan = coordinatesToKulfan(airfoil.coordinates);
					processedAirfoil = { ...airfoil, kulfan };
				}

				let polar: Polar;

				if (settings.engine === "xfoil") {
					const xfoil = new XfoilWrapper();
					const xResult = await xfoil.generatePolar(
						processedAirfoil,
						{
							start: settings.alphaMin,
							end: settings.alphaMax,
							step: settings.alphaStep,
						},
						settings.Re,
						{
							Mach: settings.Mach,
							Ncrit: settings.Ncrit,
							panelParams: settings.panelParams ?? PANEL_PRESETS[settings.panelPreset],
						chordSegments: settings.chordSegments,
							vacc: settings.vacc,
							wakeLength: settings.wakeLength,
						},
					);

					polar = {
						airfoil: processedAirfoil,
						Re: settings.Re,
						Mach: settings.Mach,
						Ncrit: settings.Ncrit,
						points: xResult.points.map((p) => ({
							alpha: p.alpha,
							CL: p.CL,
							CD: p.CD,
							CM: p.CM,
							Top_Xtr: p.Top_Xtr,
							Bot_Xtr: p.Bot_Xtr,
							source: "xfoil" as const,
							converged: p.converged,
							CDp: p.CDp,
						})),
						source: "xfoil",
						timestamp: new Date(),
					};
				} else {
					const service = getAnalysisService();
					polar = await service.generatePolar(
						processedAirfoil,
						{
							start: settings.alphaMin,
							end: settings.alphaMax,
							step: settings.alphaStep,
						},
						settings.Re,
						settings.Mach,
						// Pass the full analysis config — without it the batch dropped the
						// engine/Ncrit/panelParams and always ran NeuralFoil.
						buildAnalysisConfig(settings, controller?.signal),
					);
				}

				if (controller?.signal.aborted || polar.cancelled) return;
				results.push(polar);
				const cfdFailure = cfdPolarFailure(polar);
				if (cfdFailure) {
					failed++;
					setError(`${airfoil.name}: ${cfdFailure}`);
				} else completed++;

				// Auto-save to vault
				if (batchVaultReady) {
					try {
						const vault = getVaultManager();
						const stored = await vault.storePolar(unwrap(polar), polar.airfoil.id, "batch");
						upsertStoredPolar(stored);
					} catch (err) {
						/* batch auto-save to vault is best-effort — don't interrupt batch analysis */
						logError("Vault batch auto-save", err);
					}
				}
			} catch (err) {
				if (controller?.signal.aborted) return;
				failed++;
				const errMsg = err instanceof Error ? err.message : "Unknown error";
				logError(`Batch analysis (${airfoil.name})`, errMsg);
				if (controller) { setError(errMsg); break; }
			}
		}

		if (controller?.signal.aborted) return;
		// All solver work has settled; changing selection below is publication.
		if (controller && _cfdAnalysisController === controller) _cfdAnalysisController = null;
		// Set first result as current polar
		let addedToComparison = 0;
		if (results.length > 0) {
			selectAirfoil(results[0].airfoil);
			setCurrentPolar(results[0]);

			// Add all results to comparison (skip first since it's current)
			// Build entire array atomically to avoid read-modify-write race
			clearComparisonPolars();
			const comparisonPolars = results.slice(1, MAX_COMPARISON_POLARS);
			setState("comparisonPolars", comparisonPolars);
			addedToComparison = comparisonPolars.length;
		}

		// Clear batch mode
		setBatchState("batchMode", false);
		setBatchState("selectedAirfoils", new Set());
		setBatchState("batchProgress", null);

		setLoading(false);
		setActiveTab("analysis");
	
		if (failed > 0) {
			setStatusMessage(`Batch finished: ${completed}/${total} succeeded, ${failed} failed${total > completed + failed ? `, ${total - completed - failed} not attempted` : ""}`);
		} else {
			const capNote =
				addedToComparison < completed - 1
					? ` (comparison capped at ${MAX_COMPARISON_POLARS})`
					: "";
			setStatusMessage(
				`Batch complete: ${completed} polars generated, ${addedToComparison} added to comparison${capNote}${controller ? ` · CFD support: ${[...new Set(results.flatMap(polar => polar.points.map(point => point.cfd?.support)))].join(", ")}` : ""}`,
			);
		}
	} finally {
		if (controller && _cfdAnalysisController === controller) _cfdAnalysisController = null;
		if (controller?.signal.aborted && state.statusMessage?.startsWith("Cancelling CFD")) setStatusMessage("CFD analysis cancelled");
		setBatchState("batchProgress", null);
		setLoading(false);
		_isAnalyzing = false;
	}

}

// =============================================================================
// Export Functions
// =============================================================================

/**
 * Export current airfoil in specified format
 */
export function exportAirfoil(format?: ExportFormat): string | null {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return null;
	}

	const fmt = format || state.exportSettings.format;
	const precision = state.exportSettings.precision;

	try {
		switch (fmt) {
			case "dat":
				return exportAirfoilDat(airfoil);

			case "json":
				return JSON.stringify(airfoil, null, 2);

			case "csv": {
				const coords = airfoil.coordinates;
				if (!coords) {
					setError("Airfoil has no coordinates");
					return null;
				}
				const lines = ["x,y"];
				for (let i = 0; i < coords.x.length; i++) {
					lines.push(
						`${coords.x[i].toFixed(precision)},${coords.y[i].toFixed(precision)}`,
					);
				}
				return lines.join("\n");
			}

			default:
				return exportAirfoilDat(airfoil);
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : "Export failed";
		setError(message);
		return null;
	}
}

/**
 * Export current polar in specified format
 */
export function exportPolar(format?: ExportFormat): string | null {
	const polar = state.currentPolar;
	if (!polar) {
		setError("No polar data available");
		return null;
	}

	const fmt = format || state.exportSettings.format;
	const precision = state.exportSettings.precision;

	try {
		switch (fmt) {
			case "json":
				return JSON.stringify(polar, null, 2);

			case "csv": {
				// Standard CSV with header
				const lines = [
					`# Polar for ${polar.airfoil.name}`,
					`# Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit}`,
					`# Source: ${polar.source}`,
					"alpha,CL,CD,CM,Top_Xtr,Bot_Xtr",
				];
				for (const p of polar.points) {
					lines.push(
						[
							p.alpha.toFixed(2),
							p.CL.toFixed(precision),
							p.CD.toFixed(precision),
							p.CM.toFixed(precision),
							Number.isFinite(p.Top_Xtr) ? p.Top_Xtr.toFixed(3) : "",
							Number.isFinite(p.Bot_Xtr) ? p.Bot_Xtr.toFixed(3) : "",
						].join(","),
					);
				}
				return lines.join("\n");
			}

			case "polar":
			case "dat": {
				// XFOIL-compatible polar format
				const lines = [
					"",
					` XFOIL         Version 6.99`,
					"",
					` Calculated polar for: ${polar.airfoil.name}`,
					"",
					" 1 1 Reynolds number fixed          Mach number fixed         ",
					"",
					` xtrf =   1.000 (top)        1.000 (bottom)`,
					` Mach =   ${polar.Mach.toFixed(3)}     Re =     ${(polar.Re / 1e6).toFixed(3)} e 6     Ncrit =   ${polar.Ncrit.toFixed(3)}`,
					"",
					"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr",
					"  ------- -------- --------- --------- -------- -------- --------",
				];
				// Honest fixed-width: "---" for any value the backend didn't provide
				// (e.g. CDp from NeuralFoil, Xtr from the analytical engine) — never
				// a fabricated number under the XFOIL header.
				const f = (v: number | undefined, dec: number, w: number): string =>
					(v != null && Number.isFinite(v) ? v.toFixed(dec) : "---").padStart(w);
				for (const p of polar.points) {
					lines.push(
						`  ${f(p.alpha, 3, 7)} ${f(p.CL, 4, 8)} ${f(p.CD, 5, 9)} ${f(p.CDp, 5, 9)} ${f(p.CM, 4, 8)} ${f(p.Top_Xtr, 4, 8)} ${f(p.Bot_Xtr, 4, 8)}`,
					);
				}
				return lines.join("\n");
			}

			default:
				return JSON.stringify(polar, null, 2);
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : "Export failed";
		setError(message);
		return null;
	}
}

/**
 * Save content to file
 */
export async function saveToFile(
	content: string,
	filename: string,
): Promise<boolean> {
	try {
		await Bun.write(filename, content);
		setStatusMessage(`Saved to ${filename}`);
		return true;
	} catch (err) {
		const message = err instanceof Error ? err.message : "Save failed";
		setError(message);
		return false;
	}
}

// =============================================================================
// Selectors (Computed Values)
// =============================================================================

export function isAirfoilSelected(): boolean {
	return state.selectedAirfoil !== null;
}

export function hasPolar(): boolean {
	return state.currentPolar !== null;
}

export function hasVSPModel(): boolean {
	return state.vspModel !== null;
}

export function getDisplayPoints(): AeroResult[] {
	const polar = state.currentPolar;
	if (!polar) return [];

	const max = state.polarDisplaySettings.maxPoints;
	if (max === 0) return polar.points;
	return polar.points.slice(0, max);
}

// =============================================================================
// Vault Functions
// =============================================================================

/**
 * Initialize the vault with a workspace path
 */
export async function initializeVault(
	workspacePath?: string,
): Promise<boolean> {
	const path = workspacePath || vaultState.workspacePath;

	try {
		// One-time, non-destructive seed from a legacy cwd vault (the TUI's old default)
		// so switching to the shared default dir doesn't orphan existing polars.
		// An explicitly selected vault must start with its own contents.
		if (!workspacePath && !process.env.AEROTUI_VAULT && path === getDefaultVaultDir()) {
			migrateLegacyCwdVault(path);
		}
		const vault = initVault(path);
		const workspace = await vault.loadWorkspace();

		if (!workspace) {
			// Initialize new workspace
			await vault.initializeWorkspace("AeroTUI Workspace");
		}

		// Load stored polars
		const polars = vault.listPolars();
		setVaultState("storedPolars", polars);
		setVaultState("initialized", true);
		setVaultState("workspacePath", path);

		return true;
	} catch (err) {
		logError("Vault init", err);
		return false;
	}
}

/**
 * Get stored polars from vault
 */
export function getStoredPolars(): StoredPolar[] {
	return vaultState.storedPolars;
}

/**
 * Absolute path of the vault (workspace) directory polars are persisted under —
 * surfaced so the export overlay can tell the user where a vault-saved polar lives.
 */
export function getVaultDir(): string {
	return vaultState.workspacePath;
}

/**
 * Refresh polars from vault
 */
export function refreshStoredPolars(): void {
	if (!vaultState.initialized) return;

	try {
		const vault = getVaultManager();
		const polars = vault.listPolars();
		setVaultState("storedPolars", polars);
	} catch (err) {
		/* vault may not be initialized yet — caller handles empty list gracefully */
		logError("Refresh stored polars", err);
	}
}

/**
 * Save current polar to vault
 */
export async function savePolarToVault(
	notes = "",
): Promise<StoredPolar | null> {
	const polar = state.currentPolar;
	if (!polar) {
		setError("No polar to save");
		return null;
	}

	if (!vaultState.initialized) {
		await initializeVault();
	}

	try {
		const vault = getVaultManager();
		const stored = await vault.storePolar(unwrap(polar), polar.airfoil.id, notes);

		// Update local state
		upsertStoredPolar(stored);
		setStatusMessage(`Polar saved to vault: ${polar.airfoil.name}`);

		return stored;
	} catch (err) {
		const message = err instanceof Error ? err.message : "Failed to save polar";
		setError(message);
		return null;
	}
}

/**
 * Save an externally-built polar (e.g. a CFD/OpenFOAM run) to the vault. Unlike
 * savePolarToVault it takes the polar directly instead of state.currentPolar,
 * so a CFD result can be stored without clobbering the analysis polar.
 */
export async function saveOpenfoamPolarToVault(
	polar: Polar,
	notes = "",
): Promise<StoredPolar | null> {
	if (!polar.airfoil?.id) {
		setError("No airfoil for the CFD result");
		return null;
	}
	if (!vaultState.initialized) {
		await initializeVault();
	}
	try {
		const vault = getVaultManager();
		const stored = await vault.storePolar(unwrap(polar), polar.airfoil.id, notes);
		upsertStoredPolar(stored);
		setStatusMessage(`CFD result saved to vault: ${polar.airfoil.name}`);
		return stored;
	} catch (err) {
		setError(err instanceof Error ? err.message : "Failed to save CFD result");
		return null;
	}
}

/**
 * Delete polar from vault
 */
export async function deletePolarFromVault(id: string): Promise<boolean> {
	if (!vaultState.initialized) return false;

	try {
		const vault = getVaultManager();
		const deleted = await vault.deletePolar(id);

		if (deleted) {
			setVaultState(
				"storedPolars",
				vaultState.storedPolars.filter((p) => p.id !== id),
			);
			setStatusMessage("Polar deleted");
		}

		return deleted;
	} catch (err) {
		const message =
			err instanceof Error ? err.message : "Failed to delete polar";
		setError(message);
		return false;
	}
}

/**
 * Toggle polar pin status
 */
export async function togglePolarPin(id: string): Promise<boolean> {
	if (!vaultState.initialized) return false;

	try {
		const vault = getVaultManager();
		const polar = vaultState.storedPolars.find((p) => p.id === id);
		if (!polar) return false;

		const updated = await vault.updatePolarMeta(id, { pinned: !polar.pinned });
		if (updated) {
			refreshStoredPolars();
			setStatusMessage(updated.pinned ? "Polar pinned" : "Polar unpinned");
		}

		return !!updated;
	} catch (err) {
		/* toggle pin is non-critical UI operation — return false on failure */
		logError("Toggle polar pin", err);
		return false;
	}
}

/**
 * Injectable test seam: replaces the vault note-persist step so overlapping /
 * failing saves can be driven deterministically without real disk I/O (same
 * pattern as LearnOverlay's setLearnNotesPersistence). null (default) routes
 * through the real VaultManager.updatePolarMeta.
 */
let vaultNotePersistOverride: ((id: string, notes: string) => Promise<void>) | null = null;
export function setVaultNotePersistOverride(
	persist: ((id: string, notes: string) => Promise<void>) | null,
): void {
	vaultNotePersistOverride = persist;
}

// Saves serialize through this chain: overlapping Ctrl+S / :w / :wq runs
// persist in call order, each completing before the next starts, so a slow
// earlier save can never overwrite a newer save's disk state, reactive list
// or the editor's baseline. Each caller awaits ITS OWN completion; a failure
// rejects only that call (VimInput then publishes "Save failed: …" and does
// not close/clean) while later saves still run.
let vaultNoteSaveChain: Promise<void> = Promise.resolve();

/**
 * Persist a stored polar's notes — the Vault note editor's save path. Ensures
 * the vault is initialized, updates the polar's meta, refreshes the reactive
 * stored-polar list, and resolves with the status message ("Polar note saved"
 * / "Polar note cleared"). Failures REJECT so VimInput's save flow surfaces
 * them and never falsely closes (:wq) or cleans (baseline) the editor.
 */
export async function updateVaultPolarNotes(id: string, notes: string): Promise<string> {
	if (!vaultState.initialized) {
		const ok = await initializeVault();
		if (!ok) throw new Error("Vault unavailable");
	}
	const run = vaultNoteSaveChain.then(async () => {
		const vault = getVaultManager();
		const polar = vault.getPolar(id);
		if (!polar) throw new Error("Polar no longer exists");
		if (vaultNotePersistOverride) {
			await vaultNotePersistOverride(id, notes);
		} else {
			await vault.updatePolarMeta(id, { notes });
		}
		// Reflect the saved notes in the vault's in-memory entry (the override
		// path skips updatePolarMeta) and refresh the reactive list so the
		// Vault tab shows the newest state.
		const current = vault.getPolar(id);
		if (!current) throw new Error("Polar no longer exists");
		// Upsert a FRESH object: the vault entry was mutated in place, and
		// Solid's store caches tracked property reads (nodes) — re-setting the
		// SAME reference leaves the reactive list reading stale values, so the
		// newest save would not win the reactive state.
		upsertStoredPolar({ ...current, notes });
		return notes.trim() ? "Polar note saved" : "Polar note cleared";
	});
	vaultNoteSaveChain = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

/**
 * Set auto-save polars setting
 */
export function setAutoSavePolars(enabled: boolean): void {
	setVaultState("autoSavePolars", enabled);
}

/**
 * Check if auto-save is enabled
 */
export function isAutoSaveEnabled(): boolean {
	return vaultState.autoSavePolars;
}

/**
 * Get vault state
 */
export function getVaultState() {
	return vaultState;
}

// =============================================================================
// Display Mode Functions
// =============================================================================

/**
 * Get current display mode
 */
export function getDisplayMode(): DisplayMode {
	return displayState.mode;
}

/**
 * Set display mode
 */
export function setDisplayMode(mode: DisplayMode): void {
	setDisplayState("mode", mode);
	setStatusMessage(`Display: ${mode}`);
}

/**
 * Cycle to next display mode.
 * WebGPU mode will gracefully fall back to text rendering when unavailable.
 */
export function cycleDisplayMode(): void {
	const currentIndex = DISPLAY_MODES.indexOf(displayState.mode);
	const nextIndex = (currentIndex + 1) % DISPLAY_MODES.length;
	const nextMode = DISPLAY_MODES[nextIndex];

	setDisplayState("mode", nextMode);

	// Show descriptive message for each mode
	const modeDescriptions: Record<DisplayMode, string> = {
		braille: "Display: braille (2×4 dots per char)",
		line: "Display: line (box-drawing chars ─│╱╲)",
		halfblock: "Display: halfblock (▀▄█)",
		graphics: "Display: graphics (Sixel/Kitty antialiased)",
		webgpu: "Display: webgpu (GPU antialiased)",
		block: "Display: block",
		points: "Display: points (●)",
	};
	setStatusMessage(modeDescriptions[nextMode] || `Display: ${nextMode}`);
}

/**
 * Get display state (reactive)
 */
export function getDisplayState() {
	return displayState;
}

// =============================================================================
// Chat Actions
// =============================================================================

/**
 * Add a message to the chat
 */
export function addChatMessage(message: { role: "user" | "assistant" | "system"; content: string }): void {
	setChatMessages([...state.chatMessages, { ...message, timestamp: new Date() }]);
}

/**
 * Set chat messages (e.g., when loading from DB) — the single funnel that
 * windows the scrollback (newest CHAT_WINDOW_SIZE uncompressed, older
 * zlib-compressed into chatCompressedOld) and keeps the all-time artifact
 * index for the Workspace filmstrip. Compression is skipped while a stream is
 * in progress (the final assistant push lands with chatStreaming still true —
 * the next push after the stream re-windows everything).
 *
 * Push cost: when compressed history already exists, an ordinary push moves
 * AT MOST the newly evicted visible entries into compressed storage — the map
 * is never spread, scanned, or replaced (O(overflow), not O(total history)).
 * A full re-window (recompressing the whole list) happens only on a full-list
 * load — the caller resets the scrollback (resetChatScrollback) first, so an
 * empty map means the incoming list IS the full history.
 */
export function setChatMessages(messages: ChatMessage[]): void {
	if (messages.length === 0) {
		resetChatScrollback();
		return;
	}
	// Filmstrip: artifacts are immutable once attached, so the all-time index
	// survives windowing — compressing a message out of view never makes its
	// captured model state vanish from the Workspace filmstrip.
	setState("chatAllArtifactStates", (prev) =>
		mergeArtifactStates(prev, messages.flatMap((m) => m.artifacts ?? [])),
	);
	if (state.chatStreaming) {
		setState("chatMessages", () => messages);
		return;
	}
	const stamped = messages.map(
		(m): ChatMessage & { id: string } => ({ ...m, id: m.id ?? messageKey(m) }),
	);
	const overflow = stamped.length - CHAT_WINDOW_SIZE;
	// Incremental path: compressed history already exists — merge ONLY the newly
	// evicted entries that are NOT already in the map (overlap/duplicate pushes
	// must neither inflate the count nor re-touch an existing summary).
	// Membership probes are O(1) — no key enumeration or spread of the existing
	// map, so the push stays O(overflow). chatOldestVisible is the authoritative
	// compressed count, kept in sync by every mutation.
	if (state.chatOldestVisible > 0 && overflow > 0) {
		const evicted: Record<string, string> = {};
		let newCount = 0;
		for (let i = 0; i < overflow; i++) {
			const id = stamped[i]!.id;
			if (id in state.chatCompressedOld) continue;
			evicted[id] = messagePayload(stamped[i]!);
			newCount++;
		}
		if (newCount > 0) {
			setState("chatCompressedOld", evicted);
			setState("chatOldestVisible", () => state.chatOldestVisible + newCount);
		}
		setState("chatMessages", () => stamped.slice(overflow));
		return;
	}
	const { visible, compressed } = compressWindow(stamped, CHAT_WINDOW_SIZE);
	setState("chatMessages", () => visible);
	replaceCompressedMap(compressed);
	setState("chatOldestVisible", () => Object.keys(compressed).length);
}

/**
 * Inflate the batch of compressed messages immediately before the visible
 * window (a scroll-up page) and prepend it. Returns the number of messages
 * loaded (0 when nothing is compressed).
 */
export function inflateOlderChatBatch(batchSize: number = CHAT_INFLATE_BATCH): number {
	if (state.chatOldestVisible === 0) return 0;
	const compressed = state.chatCompressedOld;
	const { loaded, remaining } = popOlderBatch<ChatMessage & { id: string }>(
		compressed,
		batchSize,
		inflateMessage,
	);
	setState("chatMessages", (prev) => [...loaded, ...prev]);
	replaceCompressedMap(remaining);
	setState("chatOldestVisible", () => Object.keys(remaining).length);
	return loaded.length;
}

/**
 * Replace the compressed-scrollback map wholesale. Solid's setState MERGES
 * object values (even from function updaters), so stale keys must be deleted
 * explicitly (setting a key to undefined removes it) before the new map is
 * patched in — otherwise compressed messages would never leave the map.
 */
function replaceCompressedMap(value: Record<string, string>): void {
	const current = state.chatCompressedOld;
	for (const id of Object.keys(current)) {
		if (!(id in value)) {
			setState("chatCompressedOld", { [id]: undefined });
		}
	}
	setState("chatCompressedOld", () => value);
}

/**
 * Reset the chat scrollback window and the all-time artifact index — the
 * session boundary (loadSession/clearChat/startNewSession). The caller then
 * pushes the session's messages fresh through setChatMessages.
 */
export function resetChatScrollback(): void {
	setState("chatMessages", () => []);
	replaceCompressedMap({});
	setState("chatOldestVisible", () => 0);
	setState("chatAllArtifactStates", () => []);
}

/**
 * Clear chat messages
 */
export function clearChatMessages(): void {
	resetChatScrollback();
}

/**
 * Set chat session ID
 */
export function setChatSessionId(id: number | null): void {
	cancelActiveChatRequest();
	setState("chatSessionId", id);
}

/**
 * Set chat input text
 */
export function setChatInput(text: string): void {
	setState("chatInput", text);
}

/**
 * Set chat mode
 */
export function setChatMode(mode: "llm" | "opencode" | "claude-code" | "crush" | "pi"): void {
	setState("chatMode", mode);
}

/**
 * Set chat streaming state
 */
export function setChatStreaming(streaming: boolean): void {
	setState("chatStreaming", streaming);
}

/**
 * Set streaming response
 */
export function setChatStreamingResponse(response: string): void {
	setState("chatStreamingResponse", response);
}

/**
 * Append to streaming response
 */
export function appendChatStreamingResponse(text: string): void {
	setState("chatStreamingResponse", (prev) => prev + text);
}

/**
 * Set the GLOBAL editor vim mode (chat composer + note editors). Persisted in
 * the session; toggled app-wide via Alt+V / `:set vim` / the settings overlay.
 */
export function setEditorVimMode(enabled: boolean): void {
	setState("editorVimMode", enabled);
}

// =============================================================================
// Shared Vim Editor Focus Registry
// =============================================================================
// The App's global keyboard listener runs BEFORE every VimInput's own handler
// (registration order), so a Ctrl+C aimed at a focused shared Vim editor (the
// chat composer or a Learn/Vault note editor) would be intercepted and exit
// the app. Enabled+focused shared editors register here while they actually
// need the chord — insert/visual modes, an open editor-local Ex line, or a
// pending normal-mode operator/count — and handleGlobalCtrlCKey passes it
// through when editorVimMode is on and at least one editor is registered.
// Idle normal mode never registers, so the next Ctrl+C reaches the App and
// exits. The count is counter-based so one editor's cleanup can never clear
// another active editor's registration.
let sharedVimEditorFocusCount = 0;
/** Register a focused shared Vim editor; returns the cleanup that releases it. */
export function registerSharedVimEditorFocus(): () => void {
	sharedVimEditorFocusCount++;
	return () => {
		sharedVimEditorFocusCount = Math.max(0, sharedVimEditorFocusCount - 1);
	};
}
export function unregisterSharedVimEditorFocus(): void {
	sharedVimEditorFocusCount = Math.max(0, sharedVimEditorFocusCount - 1);
}
/** True while at least one shared Vim editor is enabled, focused and active. */
export function isSharedVimEditorFocused(): boolean {
	return sharedVimEditorFocusCount > 0;
}

/**
 * Mirror the VSP model triangles into the store so the chat can render/compare
 * the model without the VSP tab mounted. Called by the VSP tab next to every
 * setModelTris — the mirror is ALWAYS the current wireframe state. unknown[]
 * keeps the store free of the visualization layer.
 */
export function publishModelTriangles(tris: unknown[]): void {
	setState("chatLastModelTriangles", tris);
}

/**
 * Parametric provenance of the current VSP model: the WingDefinition that built
 * it when the Wing Designer built it, else null (demos/imports/GUI reloads are
 * NOT parametric). The chat capture pipeline reads this after a turn and stores
 * it on the after-state artifact so the filmstrip can restore into the designer.
 */
export function setChatLastParametric(def: unknown | null): void {
	setState("chatLastParametric", def);
}

/**
 * One-shot parametric preload for the Wing Designer (filmstrip restore): set +
 * open the designer, which consumes + clears it on open. Null = fresh start.
 */
export function setVspDesignerPreload(def: WingDefinition | null): void {
	setState("vspDesignerPreload", def);
}

// =============================================================================
// Session Tracking Actions
// =============================================================================

import type { SessionPolar, SessionAnalysis } from "../../core/types";

/**
 * Track a polar generated this session
 */
export function trackSessionPolar(polar: SessionPolar): void {
	setState("sessionPolars", (polars) => [...polars, polar]);
}

/**
 * Track an analysis result this session (keeps last 10)
 */
export function trackSessionAnalysis(analysis: SessionAnalysis): void {
	setState("sessionAnalyses", (analyses) => {
		const updated = [...analyses, analysis];
		// Keep only last 10
		return updated.slice(-10);
	});
}

/**
 * Clear session tracking (for new session)
 */
export function clearSessionTracking(): void {
	setState("sessionPolars", []);
	setState("sessionAnalyses", []);
}

/**
 * Get session polars for context
 */
export function getSessionPolars(): SessionPolar[] {
	return state.sessionPolars;
}

/**
 * Get session analyses for context
 */
export function getSessionAnalyses(): SessionAnalysis[] {
	return state.sessionAnalyses;
}

// =============================================================================
// Export Store
// =============================================================================

export { state, vaultState, displayState, batchState, DISPLAY_MODES };
export default state;

/** Mark the async session restore as resolved (browser auto-select waits on it). */
export function setSessionRestored(): void {
	setState("sessionRestored", true);
}

let _designCompareSeed: string | null = null;
/** Open the compare overlay, optionally seeded on a snapshot id (B = that
 * snapshot, A = its parent when known). */
export function openDesignCompare(seedId?: string): void {
	_designCompareSeed = seedId ?? null;
	setState("designCompareOpen", true);
}
export function consumeDesignCompareSeed(): string | null {
	const s = _designCompareSeed;
	_designCompareSeed = null;
	return s;
}
export function closeDesignCompare(): void {
	setState("designCompareOpen", false);
}

export function openAlphaDist(): void {
	setState("alphaDistOpen", true);
}
export function closeAlphaDist(): void {
	setState("alphaDistOpen", false);
}
/** Replace the whole alpha point distribution (shared across engines). */
export function setAlphaSegments(
	segs: import("../../core/alpha-distribution").AlphaSegment[],
): void {
	setState("analysisSettings", "alphaSegments", segs);
}
/** Replace the chordwise (x/c) panel point distribution. */
export function setChordSegments(
	segs: import("../../core/alpha-distribution").AlphaSegment[],
): void {
	setState("analysisSettings", "chordSegments", segs);
}

// =============================================================================
// Design lineage heads — one per airfoil family. Set on restore; every
// save/auto-commit records that airfoil's head as parentId, so switching to a
// second design cannot attach its history below the first design's newest save.
// =============================================================================
const _designLineageHeads = new Map<string, string>();

function designLineageKey(airfoilName: string): string {
	return airfoilName.trim().toLowerCase();
}

export function setDesignLineageHead(airfoilName: string, id: string | null): void {
	const key = designLineageKey(airfoilName);
	if (!key) return;
	if (id === null) _designLineageHeads.delete(key);
	else _designLineageHeads.set(key, id);
}

export function designLineageHead(airfoilName: string): string | null {
	return _designLineageHeads.get(designLineageKey(airfoilName)) ?? null;
}
