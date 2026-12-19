/**
 * Core type definitions for AeroTUI
 */

import type { AlphaSegment } from "./alpha-distribution";
export type { AlphaSegment };
import type { FeaRun } from "./fea-history";
import type { WingDefinition } from "../integrations/openvsp/wing-builder";

// =============================================================================
// Airfoil Types
// =============================================================================

/**
 * CST/Kulfan parameterization of an airfoil
 * Uses Bernstein polynomial basis functions
 */
export interface KulfanParameters {
	/** Upper surface shape coefficients (typically 8) */
	upper_weights: number[];
	/** Lower surface shape coefficients (typically 8) */
	lower_weights: number[];
	/** Leading edge radius parameter */
	leading_edge_weight: number;
	/** Trailing edge thickness (as fraction of chord) */
	TE_thickness: number;
}

/**
 * Airfoil coordinate representation
 */
export interface AirfoilCoordinates {
	/** X coordinates (0-1, normalized by chord) */
	x: number[];
	/** Y coordinates (normalized by chord) */
	y: number[];
}

/**
 * Airfoil source type
 */
export type AirfoilSource =
	| "naca"
	| "uiuc"
	| "custom"
	| "file"
	| "eppler"
	| "selig"
	| "clarky"
	| "gottingen"
	| "wortmann";

/**
 * Complete airfoil definition
 */
export interface Airfoil {
	/** Unique identifier */
	id: string;
	/** Display name (e.g., "NACA 2412", "S1223") */
	name: string;
	/** Source of airfoil (NACA, UIUC, custom, etc.) */
	source: AirfoilSource;
	/** CST parameterization */
	kulfan?: KulfanParameters;
	/** Raw coordinates (optional, computed from kulfan if not provided) */
	coordinates?: AirfoilCoordinates;
	/** Metadata */
	metadata?: {
		description?: string;
		category?: string;
		maxThickness?: number;
		maxThicknessLocation?: number;
		maxCamber?: number;
		maxCamberLocation?: number;
	};
}

// =============================================================================
// Flow Condition Types
// =============================================================================

/**
 * Flow conditions for analysis
 */
export interface FlowConditions {
	/** Angle of attack [degrees] */
	alpha: number | number[];
	/** Reynolds number */
	Re: number | number[];
	/** Mach number (optional, default 0) */
	Mach?: number;
	/** Transition N-factor (default 9) */
	Ncrit?: number;
	/** Forced transition location on upper surface (0-1) */
	xtrTop?: number;
	/** Forced transition location on lower surface (0-1) */
	xtrBot?: number;
}

// =============================================================================
// Analysis Result Types
// =============================================================================

/**
 * Single-point aerodynamic analysis result
 */
/** Compact CFD verdict and reference; histories remain in the CFD result store. */
export interface CfdAnalysisInfo {
	resultId: string;
	status: "completed" | "cancelled" | "timed-out" | "diverged" | "failed";
	support: "qualified" | "diagnostic-only" | "unsupported";
	convergence: "converged" | "unconverged" | "periodic" | "indeterminate";
	reasons: readonly string[];
	physicalContract: string;
}

export interface AeroResult {
	/** Present only for explicit CFD analysis. */
	cfd?: CfdAnalysisInfo;
	/** Angle of attack [degrees] */
	alpha: number;
	/** Lift coefficient */
	CL: number;
	/** Drag coefficient */
	CD: number;
	/** Moment coefficient (about quarter-chord) */
	CM: number;
	/** Transition location on upper surface (x/c) */
	Top_Xtr: number;
	/** Transition location on lower surface (x/c) */
	Bot_Xtr: number;
	/** Analysis source */
	source: Exclude<EngineType, "auto">;
	/** Convergence status (XFOIL and CFD) */
	converged?: boolean;
	/** Confidence score (for NeuralFoil, 0-1) */
	analysis_confidence?: number;
	/** Pressure drag component (XFOIL only) */
	CDp?: number;
	/** Minimum (most-negative) surface Cp — the suction peak (XFOIL's CPmin) */
	CPmin?: number;
	/** Critical free-stream Mach (local flow first reaches sonic at the peak) */
	Mcrit?: number;
	/** Per-point Reynolds number (set on Re/Mach sweeps where it varies). */
	Re?: number;
	/** Per-point Mach number (set on Re/Mach sweeps where it varies). */
	Mach?: number;
}

/** Independent variable a polar sweeps over. */
export type SweepVar = "alpha" | "cl" | "re" | "mach";

/**
 * Polar (multi-point alpha sweep)
 */
export interface Polar {
	/** CFD sweep accounting, including failures that have no coefficient result. */
	cfd?: {
		requestedPoints: number;
		completedPoints: number;
		failures: readonly { alpha: number; error: string }[];
		/** Unfinished points, including a cancelled in-flight point. */
		remainingAlphas: readonly number[];
		/** Exact unfinished conditions for Reynolds/Mach sweeps. */
		remainingConditions?: readonly { alpha: number; Re: number; Mach: number }[];
	};
	/** Airfoil analyzed */
	airfoil: Airfoil;
	/** Reynolds number */
	Re: number;
	/** Mach number */
	Mach: number;
	/** Transition N-factor */
	Ncrit: number;
	/** Individual analysis points */
	points: AeroResult[];
	/** Analysis source */
	source: Exclude<EngineType, "auto">;
	/** Timestamp */
	timestamp: Date;
	/**
	 * Convergence statistics (XFOIL and CFD polars: `totalPoints` is the
	 * requested sweep size, `convergedPoints` the converged points, `failedAlphas`
	 * the diverged/failed angles — non-completed points are omitted from
	 * `points`, never reinterpreted as converged).
	 */
	convergenceStats?: ConvergenceStats;
	/**
	 * True when a multi-point sweep was aborted (OpenFOAM): `points` holds only
	 * the already-completed points; the in-flight point is omitted.
	 */
	cancelled?: boolean;
	/** Independent variable swept (default "alpha"); drives plot x-axes. */
	sweepVar?: SweepVar;
}

/**
 * Pressure coefficient distribution along airfoil surface
 */
export interface CpDistribution {
	/** x/c positions (0-1) */
	x: number[];
	/** Cp values on upper surface */
	cpUpper: number[];
	/** Cp values on lower surface */
	cpLower: number[];
	/** Alpha at which Cp was computed */
	alpha: number;
	/** Reynolds number */
	Re: number;
	/** Minimum (most-negative) surface Cp — the suction peak (XFOIL's CPmin) */
	CPmin?: number;
	/** Critical free-stream Mach (local flow first reaches sonic at the peak) */
	Mcrit?: number;
}

/**
 * Derived polar characteristics
 */
export interface PolarCharacteristics {
	/** Maximum lift coefficient */
	CL_max: number;
	/** Angle of attack at CL_max */
	alpha_CLmax: number;
	/** Maximum lift-to-drag ratio */
	LD_max: number;
	/** CL at L/D max */
	CL_LDmax: number;
	/** Alpha at L/D max */
	alpha_LDmax: number;
	/** Zero-lift angle of attack */
	alpha_0: number;
	/** Lift curve slope (dCL/dalpha, per degree) */
	CL_alpha: number;
	/** Minimum drag coefficient */
	CD_min: number;
	/** Moment coefficient at zero lift */
	CM_0: number;
}

// =============================================================================
// Analysis Engine Types
// =============================================================================

/** Engines eligible for ordinary automatic section analysis. CFD is explicit. */
export type AutoEngineType = "neuralfoil" | "xfoil" | "analytical";

export type CfdEngineType = "openfoam" | "su2";

export type EngineType = AutoEngineType | CfdEngineType | "auto";

export type NeuralFoilModelSize =
	| "xxsmall"
	| "xsmall"
	| "small"
	| "medium"
	| "large"
	| "xlarge"
	| "xxlarge"
	| "xxxlarge";

export type ExportFormat = "dat" | "csv" | "json" | "polar";

/**
 * Reynolds number presets
 */
export const RE_PRESETS = [
	{ label: "50k (Model)", value: 50000 },
	{ label: "100k (RC)", value: 100000 },
	{ label: "200k (RC)", value: 200000 },
	{ label: "500k (Large RC)", value: 500000 },
	{ label: "1M (GA)", value: 1000000 },
	{ label: "3M (Light Aircraft)", value: 3000000 },
	{ label: "6M (Transport)", value: 6000000 },
	{ label: "9M (Jet)", value: 9000000 },
] as const;

/**
 * Index of the RE_PRESET nearest a given Reynolds — always in-range (0..N-1), so a
 * custom/session-restored Re (e.g. 640000) never yields findIndex's -1, which then
 * indexed RE_PRESETS[-1].value → TypeError in the settings UI.
 */
export function closestReIdx(re: number): number {
	let best = 0;
	let bestDiff = Number.POSITIVE_INFINITY;
	for (let i = 0; i < RE_PRESETS.length; i++) {
		const d = Math.abs(RE_PRESETS[i].value - re);
		if (d < bestDiff) {
			bestDiff = d;
			best = i;
		}
	}
	return best;
}

/**
 * Analysis settings (user configurable)
 */
export interface AnalysisSettings {
	/** Reynolds number */
	Re: number;
	/** Mach number */
	Mach: number;
	/** Transition N-factor (e-to-the-n method) */
	Ncrit: number;
	/** Forced transition on upper surface (0-1, 1=free) */
	xtrTop: number;
	/** Forced transition on lower surface (0-1, 1=free) */
	xtrBot: number;
	/** XFOIL VPAR Newton-solution acceleration parameter (default 0.01) */
	vacc: number;
	/** XFOIL VPAR wake length / chord (default 1.0) */
	wakeLength: number;
	/** Analysis engine */
	engine: EngineType;
	/** What "auto" resolves to (CFD excluded). Default neuralfoil. */
	autoEngine: AutoEngineType;
	/** NeuralFoil model size */
	modelSize: NeuralFoilModelSize;
	/** Viscous mode (true) or inviscid (false) */
	viscous: boolean;
	/** Maximum XFOIL iterations */
	maxIterations: number;
	/** Alpha range for polars */
	alphaMin: number;
	alphaMax: number;
	alphaStep: number;
	/**
	 * Optional piecewise alpha point distribution (shared by every polar engine).
	 * When non-empty it OVERRIDES the uniform alphaMin/Max/Step — each segment
	 * places `count` points equally spaced within it, so density is per-region
	 * (fine near stall, coarse in the linear range). Empty ⇒ uniform sweep.
	 */
	alphaSegments: AlphaSegment[];
	/** CL range for CL-sweep polars */
	clMin: number;
	clMax: number;
	clStep: number;
	/** Reynolds range for Re-sweep polars (log-spaced, `rePoints` points) */
	reMin: number;
	reMax: number;
	rePoints: number;
	/** Mach range for Mach-sweep polars (linear, `machStep` increments) */
	machSweepMin: number;
	machSweepMax: number;
	machSweepStep: number;
	/** Fixed alpha held during Re/Mach sweeps */
	sweepAlpha: number;
	/** Sweep mode: alpha, CL, Reynolds, or Mach */
	sweepMode: SweepVar;
	/** Panel parameter preset for XFOIL */
	panelPreset: PanelPreset;
	/** Custom XFOIL panel parameters (PPAR screen). Overrides the preset when set. */
	panelParams?: PanelParameters;
	/**
	 * Chordwise (x/c) point distribution — the same per-interval shape as
	 * alphaSegments, but along the airfoil chord (0..1). Each segment places
	 * `count` panel stations equally spaced within its x/c band, so panels
	 * concentrate where you place them (LE, a bubble). Empty ⇒ the
	 * panelPreset/panelParams paneling is used.
	 */
	chordSegments: AlphaSegment[];
}

/**
 * Default analysis settings
 */
export const DEFAULT_ANALYSIS_SETTINGS: AnalysisSettings = {
	Re: 1000000,
	Mach: 0,
	Ncrit: 9,
	xtrTop: 1,
	xtrBot: 1,
	vacc: 0.01,
	wakeLength: 1.0,
	engine: "auto",
	autoEngine: "neuralfoil",
	alphaSegments: [],
	chordSegments: [],
	modelSize: "medium",
	viscous: true,
	maxIterations: 100,
	alphaMin: -5,
	alphaMax: 15,
	alphaStep: 0.5,
	clMin: 0,
	clMax: 1.5,
	clStep: 0.1,
	reMin: 200000,
	reMax: 3000000,
	rePoints: 6,
	machSweepMin: 0,
	machSweepMax: 0.6,
	machSweepStep: 0.1,
	sweepAlpha: 5,
	sweepMode: "alpha",
	panelPreset: "default",
};

/**
 * Analysis request configuration
 */
export interface AnalysisConfig {
	/** Preferred analysis engine */
	engine?: EngineType;
	/** NeuralFoil model size (if using NeuralFoil) */
	modelSize?: NeuralFoilModelSize;
	/** Mach number */
	Mach?: number;
	/** Transition N-factor (reaches NeuralFoil's n_crit and XFOIL's VPAR N) */
	Ncrit?: number;
	/** Forced upper-surface transition location x/c (0-1; 1 = free) */
	xtrTop?: number;
	/** Forced lower-surface transition location x/c (0-1; 1 = free) */
	xtrBot?: number;
	/** Maximum iterations (XFOIL) */
	maxIterations?: number;
	/** Timeout in milliseconds */
	timeout?: number;
	/** Whether to validate with XFOIL */
	validateWithXfoil?: boolean;
	/** Viscous mode */
	viscous?: boolean;
	/** Fall back to NeuralFoil when XFOIL fails to converge */
	fallbackToNeuralFoil?: boolean;
	/** Panel parameters for XFOIL */
	panelParams?: PanelParameters;
	/** Retry strategy for XFOIL convergence */
	retryStrategy?: RetryStrategy;
	/** What "auto" resolves to (configurable, CFD excluded). Default
	 *  "neuralfoil". Set via `:set autoengine <x>` or config.toml [analysis]. */
	autoEngine?: AutoEngineType;
	/** Reynolds number — reaches the OpenFOAM engine (which needs it explicitly). */
	Re?: number;
	/**
	 * AbortSignal forwarded to engines that support cancellation (the OpenFOAM
	 * solver/VTK process groups). Threaded through the router so CLI surfaces
	 * can kill the whole detached tree on Ctrl-C instead of orphaning it.
	 */
	signal?: AbortSignal;
	/**
	 * Explicit alpha list for a polar (from the piecewise point distribution).
	 * When set it OVERRIDES the uniform alphaRange — every engine solves exactly
	 * these angles. Lets density be concentrated per-region across all engines.
	 */
	alphas?: number[];
}

// =============================================================================
// OpenVSP Types
// =============================================================================

/**
 * 3D vector
 */
export interface Vec3d {
	x: number;
	y: number;
	z: number;
}

/**
 * Wing geometry parameters
 */
export interface WingParams {
	/** Half-span (full span = 2 * span) */
	span: number;
	/** Root chord */
	rootChord: number;
	/** Tip chord */
	tipChord: number;
	/** Sweep angle [degrees] */
	sweep: number;
	/** Dihedral angle [degrees] */
	dihedral: number;
	/** Twist angle at tip [degrees] */
	twist?: number;
	/** Root airfoil (NACA designation or Kulfan params) */
	rootAirfoil?: string | KulfanParameters;
	/** Tip airfoil (if different from root) */
	tipAirfoil?: string | KulfanParameters;
}

/**
 * Fuselage geometry parameters
 */
export interface FuselageParams {
	/** Total length */
	length: number;
	/** Maximum diameter */
	diameter: number;
	/** Nose shape (0=blunt, 1=pointed) */
	noseFineness?: number;
	/** Tail shape (0=blunt, 1=pointed) */
	tailFineness?: number;
}

/**
 * OpenVSP component
 */
export interface VSPComponent {
	/** OpenVSP geometry ID */
	id: string;
	/** Display name */
	name: string;
	/** Component type */
	type: "wing" | "fuselage" | "pod" | "prop" | "other";
	/** Parent component ID (if any) */
	parentId?: string;
}

/**
 * OpenVSP model
 */
export interface VSPModel {
	/** File path */
	path?: string;
	/** Model name */
	name: string;
	/** Components in the model */
	components: VSPComponent[];
	/** Whether model has unsaved changes */
	modified: boolean;
}

/**
 * Mass properties result
 */
export interface MassProperties {
	/** Total mass */
	mass: number;
	/** Center of gravity */
	cg: Vec3d;
	/** Moments of inertia */
	inertia: {
		Ixx: number;
		Iyy: number;
		Izz: number;
		Ixy: number;
		Ixz: number;
		Iyz: number;
	};
}

/**
 * VSPAero analysis result
 */
export interface VSPAeroResult {
	/** Lift coefficient */
	CL: number;
	/** Total drag coefficient */
	CD: number;
	/** Induced drag coefficient */
	CDi: number;
	/** Parasite drag coefficient */
	CDo: number;
	/** Moment coefficients */
	CM: Vec3d;
	/** Side force coefficient */
	CY: number;
	/** Oswald efficiency factor */
	e: number;
}

// =============================================================================
// UI State Types
// =============================================================================

export type TabId =
	| "airfoils"
	| "analysis"
	| "design"
	| "vault"
	| "vsp"
	| "git"
	| "chat"
	| "cfd";

export type PanelId = "browser" | "main" | "results";

/**
 * Display settings for polar table
 */
export interface PolarDisplaySettings {
	/** Number of points to show (0 = all) */
	maxPoints: number;
	/** Show confidence scores */
	showConfidence: boolean;
	/** Show transition locations */
	showTransition: boolean;
	/** Show pressure drag (CDp) */
	showCDp: boolean;
}

/**
 * Export settings
 */
export interface ExportSettings {
	/** Default format */
	format: ExportFormat;
	/** Include header comments */
	includeHeader: boolean;
	/** Decimal precision */
	precision: number;
}

/**
 * Application state
 */
export interface AppState {
	/** Async session restore resolved (gates the browser's auto-select). */
	sessionRestored: boolean;
	/** Design Compare overlay (side-by-side snapshot diff). */
	designCompareOpen: boolean;
	/** Alpha point-distribution editor overlay (shared by all polar engines). */
	alphaDistOpen: boolean;
	/** Currently active tab */
	activeTab: TabId;
	/** Panel the cursor is on (free-nav: h/l moves it between panels) */
	focusedPanel: PanelId;
	/**
	 * Panel locked for interaction via Enter (lazygit-style). When set, h/l panel
	 * navigation is disabled and only this panel's controls respond; Esc clears it.
	 * null = free-nav mode (no panel engaged).
	 */
	selectedPanel: PanelId | null;
	/** Zen / maximize viewport mode: hides side panels so the center Main panel fills 100% width */
	zenMode: boolean;
	/** Currently selected airfoil */
	selectedAirfoil: Airfoil | null;
	/** Current single-point analysis result */
	currentResult: AeroResult | null;
	/** Current analysis results */
	currentPolar: Polar | null;
	/** Current Cp distribution */
	currentCp: CpDistribution | null;
	/** Flap hinge x/c for the hinge-moment view (default 0.75) */
	hingeX: number;
	/** VSP model (if loaded) */
	vspModel: VSPModel | null;
	/** Search/filter text */
	searchQuery: string;
	/** Help overlay open */
	helpOpen: boolean;
	exerciseChooserOpen: boolean;
	exerciseChooserDismissed: boolean;
	setupOpen: boolean;
	setupFeature: string;
	/** Design snapshot gallery overlay. */
	designSnapshotsOpen: boolean;
	/** FEA run-history overlay (Structures workbench). */
	feaHistoryOpen: boolean;
	/** FEA explain overlay (plain-language guide to the Structures workbench). */
	feaExplainOpen: boolean;
	/** FEA wizard/solve settings overlay (consolidated load + material editor). */
	feaSettingsOpen: boolean;
	/** Wing-designer popup (compose a multi-section wing from library airfoils). */
	wingDesignerOpen: boolean;
	/** Aircraft-designer popup (compose a full airframe: wing + fuselage + tails). */
	aircraftDesignerOpen: boolean;
	/** Full-catalogue airfoil picker (opens on top of a designer to choose any airfoil). */
	airfoilPickerOpen: boolean;
	/** VSP text prompt overlay (import a model by path / rename the model). */
	vspPromptOpen: boolean;
	/** One-shot channel: history overlay asks the VSP tab to recreate a run's structure. */
	feaRecreateRequest: FeaRun | null;
	/** Figure Studio overlay (live-styled polar figures). */
	figureStudioOpen: boolean;
	/** One-shot channel: gallery hands a restored airfoil to the Design tab. */
	designRestoreRequest: Airfoil | null;
	/** Guide (per-panel educational overview) overlay open */
	guideOpen: boolean;
	/** Learn (theory + tool manuals reader) overlay open */
	learnOpen: boolean;
	/** Module to jump to when the Learn reader opens (`:learn <module>`). */
	learnInitialModule: string | null;
	/** Settings panel open */
	settingsOpen: boolean;
	/** Settings numeric-field edit active. The authoritative scope the global
	 *  interrupt router reads to defer Esc to the overlay: while true, the first
	 *  Esc cancels the edit (Settings stays open) and only the next closes.
	 *  Cleared on overlay close/open, unmount and tab transitions. */
	settingsEditingOpen: boolean;
	/** Export dialog open */
	exportOpen: boolean;
	/** XFOIL PPAR panel-control overlay open */
	pparOpen: boolean;
	/** Airfoil point-editor (coordinate table) overlay open */
	pointEditorOpen: boolean;
	/** Mission-constrained airfoil screener overlay open (`:screen`) */
	screenerOpen: boolean;
	/** 3D Prandtl Lifting-Line finite-wing studio overlay open (`:wing`) */
	wingLltOpen: boolean;
	/** Mission performance & Breguet range/endurance overlay open (`:mission`) */
	missionOpen: boolean;
	/** Longitudinal static stability & trim overlay open (`:stability`) */
	stabilityOpen: boolean;
	/** Loading state */
	loading: boolean;
	/** Epoch ms when the current loading op began (for the elapsed timer). */
	loadingStartedAt: number;
	/** Error message */
	error: string | null;
	/** Status message */
	statusMessage: string | null;
	/** Analysis settings */
	analysisSettings: AnalysisSettings;
	/** Figure styling (dpi/size/color/labels/limits) for exports + studio. */
	figureSettings: import("../visualization/figure-settings").FigureSettings;
	/** Polar display settings */
	polarDisplaySettings: PolarDisplaySettings;
	/** Export settings */
	exportSettings: ExportSettings;
	/** Input mode active (blocks global keys) */
	inputMode: boolean;
	/** Numeric input active — blocks tab switching on digit keys (1-7) */
	numericInputActive: boolean;
	/** Current boundary layer data */
	currentBLData: BoundaryLayerData | null;
	/** Polars for comparison overlay (max 5) */
	comparisonPolars: Polar[];
	/** Command mode (: vim-style) active */
	commandModeOpen: boolean;
	/** Global fuzzy search (Ctrl+F) overlay open */
	globalSearchOpen: boolean;
	/** AI agent model-picker palette open + which agent it's for */
	modelPaletteOpen: boolean;
	modelPaletteTool: string | null;
	/** Tutorial selector list (t) overlay open */
	tutorialListOpen: boolean;
	/** Tab key handled locally (blocks global tab navigation) */
	tabKeyLocal: boolean;

	// =========================================================================
	// Chat Tab State (persisted across tab switches)
	// =========================================================================

	/** Chat messages for current session */
	chatMessages: ChatMessage[];
	/** Older messages compressed out of the visible window: id → zlib payload
	 *  (see chat/scrollback). Empty until the history passes the window size. */
	chatCompressedOld: Record<string, string>;
	/** Full-history index of the first message in the visible window (== the
	 *  number of compressed messages). */
	chatOldestVisible: number;
	/** All-time model-state index for the Workspace filmstrip — append-only,
	 *  deduped by fingerprint via mergeArtifactStates, immune to windowing
	 *  (artifacts are immutable once attached). */
	chatAllArtifactStates: import("../chat/artifacts").ChatArtifactModelState[];
	/** Current chat session ID */
	chatSessionId: number | null;
	/** Current chat input text */
	chatInput: string;
	/** Current chat mode */
	chatMode: "llm" | "opencode" | "claude-code" | "crush" | "pi";
	/** Explicitly chosen LLM provider (survives tab switches — the old local
	 *  signal reset per visit, silently re-selecting the first available LLM and
	 *  hijacking an agent conversation). null = no explicit choice. */
	chatProvider: string | null;
	/** Headless-agent session key (survives tab switches — the old local signal
	 *  reset per visit, so every return started a fresh agent session). */
	chatHeadlessSessionKey: string | null;
	/** Git tab's native diff view is open — gates the global q/t/v/e keys. */
	gitDiffOpen: boolean;
	/** Whether chat input is streaming */
	chatStreaming: boolean;
	/** Current streaming response */
	chatStreamingResponse: string;
	/** Global Vim editing mode for the shared editors (chat composer + note
	 *  editors) — app-wide, persisted in the session. Toggled via Alt+V. */
	editorVimMode: boolean;
	/** Show timestamps on chat message meta rows (default off — clean opencode look) */
	chatShowTimestamps: boolean;
	/** Render the agent's thinking (stderr status stream) while streaming (default off) */
	chatShowThinking: boolean;
	/** Accumulated thinking text of the current turn (capped, cleared per turn) */
	chatThinking: string;
	/** Working-spinner frame 0..N-1, advanced by the chat tab while streaming */
	chatWorkingFrame: number;
	/** Mirror of the VSP model triangles, published by the VSP tab — lets the chat
	 *  render/compare the model without the VSP tab mounted. unknown[] so the
	 *  store never imports the visualization layer. */
	chatLastModelTriangles: unknown[];
	/** Parametric provenance of the CURRENT model: the WingDefinition that built
	 *  it when it came from the Wing Designer, else null. Captured into
	 *  after-state artifacts so parametric states can restore into the designer. */
	chatLastParametric: unknown | null;
	/** One-shot parametric preload for the Wing Designer: a filmstrip restore
	 *  sets this and opens the designer, which consumes + clears it on open.
	 *  Null = the designer's normal fresh start. */
	vspDesignerPreload: WingDefinition | null;
	/** Slash-command menu open (input starts with `/` in agent mode). */
	chatSlashMenuOpen: boolean;
	/** Selected command index in the filtered slash menu. */
	chatSlashMenuIndex: number;
	/** Esc dismissed the menu — resets on the next input change. */
	chatSlashMenuDismissed: boolean;
	/** Full-history chat search overlay is open (`/` in the chat tab,
	 *  `:chatsearch <q>`). A blocking overlay — registered in BLOCKING_OVERLAYS. */
	chatSearchOpen: boolean;
	/** One-shot query prefilled into the chat search overlay (`:chatsearch <q>`);
	 *  consumed by the overlay on open, cleared on close. */
	chatSearchInitialQuery: string;
	/** Cached agent `--help` text per tool (async prefetch — never blocking).
	 *  "" = not fetched yet / not installed. */
	agentCommandHelp: Record<string, string>;
	/** Chat `/help` overlay is open (a blocking overlay). */
	chatHelpOpen: boolean;
	/** The tool whose cached help the overlay shows. */
	chatHelpTool: string | null;

	// =========================================================================
	// Session Context Tracking (for AI context)
	// =========================================================================

	/** All polars generated this session */
	sessionPolars: SessionPolar[];
	/** Recent analysis results this session (last 10) */
	sessionAnalyses: SessionAnalysis[];
}

/**
 * Tracked polar for session context
 */
export interface SessionPolar {
	airfoilName: string;
	Re: number;
	Mach: number;
	points: number;
	maxLD: number;
	maxCL: number;
	timestamp: Date;
}

/**
 * Tracked analysis for session context
 */
export interface SessionAnalysis {
	airfoilName: string;
	alpha: number;
	CL: number;
	CD: number;
	CM: number;
	timestamp: Date;
}

/**
 * Chat message for the Chat tab
 */
export interface ChatMessage {
	role: "user" | "assistant" | "system";
	content: string;
	timestamp: Date;
	/** display name of who produced an assistant message (the agent/provider) */
	author?: string;
	/** True when the user stopped a stream and this preserves its partial output. */
	interrupted?: boolean;
	/** Scrollback identity stamped by the store's windowing (`messageKey` in
	 *  chat/scrollback) — absent on fresh/DB-loaded messages until first window.
	 *  Compressed messages carry it as their `chatCompressedOld` key. */
	id?: string;
	/** Workspace artifacts (diff block / model before-after pair) attached to an
	 *  assistant message after its turn. Inline import type keeps core/types free
	 *  of a runtime dependency on the chat pipeline. */
	artifacts?: import("../chat/artifacts").ChatArtifact[];
}

// =============================================================================
// Boundary Layer Types
// =============================================================================

/**
 * Boundary layer data point at a single surface location
 */
export interface BoundaryLayerPoint {
	/** Arc length along surface from stagnation point */
	s: number;
	/** x/c position */
	x: number;
	/** y/c position */
	y: number;
	/** Edge velocity / freestream velocity (Ue/Vinf) */
	Ue: number;
	/** Displacement thickness (delta*) */
	deltaStar: number;
	/** Momentum thickness (theta) */
	theta: number;
	/** Skin friction coefficient */
	Cf: number;
	/** Shape factor (H = δ* / θ) */
	H: number;
	/** Kinetic energy shape factor (H*) */
	Hstar?: number;
	/** Reynolds number based on momentum thickness (Re_theta) */
	ReTheta?: number;
	/** Amplification ratio (N-factor for transition prediction) */
	N?: number;
	/** Dissipation coefficient */
	Ctau?: number;
}

/**
 * Flow separation information
 */
export interface SeparationInfo {
	/** Whether separation is detected on upper surface */
	upperSeparated: boolean;
	/** Separation location on upper surface (x/c), null if not separated */
	upperSeparationX: number | null;
	/** Alias for upperSeparationX for convenience */
	upperSeparation: number | null;
	/** Whether separation is detected on lower surface */
	lowerSeparated: boolean;
	/** Separation location on lower surface (x/c), null if not separated */
	lowerSeparationX: number | null;
	/** Alias for lowerSeparationX for convenience */
	lowerSeparation: number | null;
	/** Stagnation point location (x/c) */
	stagnationPoint: number | null;
	/** Whether trailing edge separation exists */
	trailingEdgeSeparation: boolean;
	/** Whether laminar separation bubble exists */
	laminarBubble: boolean;
	/** Laminar bubble start location (x/c) */
	bubbleStart?: number;
	/** Laminar bubble end location (x/c) */
	bubbleEnd?: number;
}

/**
 * Complete boundary layer data for an airfoil at a flow condition
 */
export interface BoundaryLayerData {
	/** Upper surface BL data (from LE to TE) */
	upper: BoundaryLayerPoint[];
	/** Lower surface BL data (from LE to TE) */
	lower: BoundaryLayerPoint[];
	/** Angle of attack at which computed */
	alpha: number;
	/** Reynolds number */
	Re: number;
	/** Mach number */
	Mach: number;
	/** Stagnation point location (x/c) */
	stagnationPoint?: number;
	/** Separation detection */
	separation: SeparationInfo;
}

// =============================================================================
// Panel Control Types
// =============================================================================

/**
 * XFOIL panel parameter settings
 */
export interface PanelParameters {
	/** Number of panels (XFOIL PPAR N, default: 160) */
	numPanels: number;
	/** Panel bunching parameter (XFOIL P; 1.0 = uniform, >1 = more at LE/TE) */
	bunching: number;
	/** TE/LE density ratio (XFOIL T; 1.0 = equal, >1 = denser at TE) */
	teLeDensityRatio: number;
	/** Legacy single refined-area location (0-1). Superseded by refine* below. */
	refinedAreaLocation: number;
	/** Refinement density ratio in the refined area (XFOIL R; 1 = none, >1 = denser). */
	refineRatio?: number;
	/** Refined-area x/c range start (XFOIL XsRef1/XpRef1). */
	refineStart?: number;
	/** Refined-area x/c range end (XFOIL XsRef2/XpRef2). */
	refineEnd?: number;
}

/**
 * Predefined panel parameter presets
 */
export type PanelPreset =
	| "default"
	| "high_fidelity"
	| "quick"
	| "le_focus"
	| "te_focus"
	| "transition"
	| "separation";

/**
 * Default panel parameters
 */
export const DEFAULT_PANEL_PARAMETERS: PanelParameters = {
	numPanels: 160,
	bunching: 1.0,
	teLeDensityRatio: 1.0,
	refinedAreaLocation: 1.0,
};

/**
 * Panel parameter presets for different use cases
 */
export const PANEL_PRESETS: Record<PanelPreset, PanelParameters> = {
	default: {
		numPanels: 160,
		bunching: 1.0,
		teLeDensityRatio: 1.0,
		refinedAreaLocation: 1.0,
	},
	high_fidelity: {
		numPanels: 300,
		bunching: 1.2,
		teLeDensityRatio: 1.0,
		refinedAreaLocation: 1.0,
	},
	quick: {
		numPanels: 80,
		bunching: 1.0,
		teLeDensityRatio: 1.0,
		refinedAreaLocation: 1.0,
	},
	le_focus: {
		numPanels: 200,
		bunching: 1.5,
		teLeDensityRatio: 0.7,
		refinedAreaLocation: 0.0,
	},
	te_focus: {
		numPanels: 200,
		bunching: 1.3,
		teLeDensityRatio: 1.5,
		refinedAreaLocation: 1.0,
	},
	transition: {
		numPanels: 240,
		bunching: 1.3,
		teLeDensityRatio: 0.9,
		refinedAreaLocation: 0.3,
	},
	separation: {
		numPanels: 280,
		bunching: 1.4,
		teLeDensityRatio: 1.2,
		refinedAreaLocation: 0.8,
	},
};

// =============================================================================
// Inverse Design Types
// =============================================================================

/**
 * Target pressure distribution for inverse design
 */
export interface TargetCpDistribution {
	/** x/c positions for upper surface (0-1, LE to TE) */
	xUpper: number[];
	/** Target Cp values for upper surface */
	cpUpper: number[];
	/** x/c positions for lower surface (0-1, LE to TE) */
	xLower: number[];
	/** Target Cp values for lower surface */
	cpLower: number[];
	/** Alpha at which this Cp distribution is defined */
	alpha: number;
}

/**
 * Segment marker for QDES mixed-inverse design
 */
export interface InverseSegment {
	/** Start x/c position */
	xStart: number;
	/** End x/c position */
	xEnd: number;
	/** Whether this segment is on upper surface */
	isUpper: boolean;
}

/**
 * MDES (Full-Inverse) design options
 */
export interface MdesOptions {
	/** Number of filter passes (0 = no filtering) */
	filterPasses?: number;
	/** Enable slope matching at endpoints */
	slopeMatching?: boolean;
	/** Target trailing edge gap (as fraction of chord) */
	teGap?: number;
	/** Target trailing edge angle (degrees) */
	teAngle?: number;
}

/**
 * QDES (Mixed-Inverse) design options
 */
export interface QdesOptions {
	/** Number of Newton iterations (2 is usually sufficient) */
	iterations?: number;
	/** Segment(s) to modify (rest preserved) */
	segments: InverseSegment[];
	/** Enable second-derivative matching at segment endpoints */
	cpxxMatching?: boolean;
	/** Enable slope matching */
	slopeMatching?: boolean;
	/** Number of smoothing passes within segment */
	smoothingPasses?: number;
}

/**
 * Result from inverse design operation
 */
export interface InverseDesignResult {
	/** The modified airfoil */
	airfoil: Airfoil;
	/** Achieved Cp distribution */
	achievedCp: CpDistribution;
	/** Target Cp distribution (for comparison) */
	targetCp: TargetCpDistribution;
	/** Did the design converge */
	converged: boolean;
	/** Number of iterations performed */
	iterations: number;
	/** RMS error between target and achieved */
	rmsError: number;
	/** Design mode used */
	mode: "mdes" | "qdes";
	/** Human-readable caveat about what the run actually did (e.g. the headless-XFOIL
	 * smoothing limitation) — surfaced in the TUI/CLI/MCP so results aren't misread. */
	note?: string;
}

// =============================================================================
// Convergence & Validation Types
// =============================================================================

/**
 * Convergence statistics for a polar
 */
export interface ConvergenceStats {
	/** Total number of analysis points */
	totalPoints: number;
	/** Number of points that converged */
	convergedPoints: number;
	/** Alpha values that failed to converge */
	failedAlphas: number[];
}

/**
 * Result from validation check
 */
export interface ValidationResult {
	/** Whether the result passed validation */
	valid: boolean;
	/** Warning messages (non-fatal) */
	warnings: string[];
	/** Error messages (fatal) */
	errors: string[];
}

/**
 * Stall detection characteristics
 */
export interface StallCharacteristics {
	/** Angle of attack at stall */
	stallAlpha: number;
	/** CL at stall */
	stallCL: number;
	/** Maximum CL before stall */
	clMaxPrior: number;
	/** Type of stall */
	stallType: "trailing-edge" | "leading-edge" | "thin-airfoil";
	/** Stall severity */
	severity: "gentle" | "moderate" | "sharp";
}

/**
 * Retry strategy for XFOIL analysis
 */
export interface RetryStrategy {
	/** Maximum number of retries */
	maxRetries: number;
	/** Multiplier for iteration count on each retry */
	iterationMultiplier: number;
	/** Perturbation to initial alpha for initialization */
	alphaInitPerturbation: number;
	/** Use alpha sequence to approach target */
	useAlphaSequence: boolean;
}

/**
 * Default retry strategy
 */
export const DEFAULT_RETRY_STRATEGY: RetryStrategy = {
	maxRetries: 3,
	iterationMultiplier: 1.5,
	alphaInitPerturbation: 2,
	useAlphaSequence: false,
};
