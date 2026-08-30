/**
 * Workspace and Project Management
 *
 * Provides a comprehensive system for managing airfoil projects with:
 * - Workspace (project) management
 * - Airfoil version control
 * - Polar vault (persistent storage)
 * - Session history
 */

import type {
	AeroResult,
	Airfoil,
	AirfoilCoordinates,
	AnalysisSettings,
	CpDistribution,
	KulfanParameters,
	Polar,
} from "./types";

// =============================================================================
// Version Control Types
// =============================================================================

/**
 * A single modification operation on an airfoil
 */
export interface AirfoilModification {
	/** Unique ID for this modification */
	id: string;
	/** Type of modification */
	type: ModificationType;
	/** Human-readable description */
	description: string;
	/** Parameters used for the modification */
	params: Record<string, number | string | boolean>;
	/** Timestamp of modification */
	timestamp: Date;
	/** Can this be undone? */
	reversible: boolean;
}

export type ModificationType =
	| "thickness_scale"
	| "camber_scale"
	| "thickness_set"
	| "camber_set"
	| "flap_deflection"
	| "te_gap"
	| "le_radius"
	| "rotate"
	| "derotate"
	| "translate"
	| "scale"
	| "normalize"
	| "repanel"
	| "blend"
	| "import"
	| "naca_generate"
	| "manual_edit";

/**
 * A version of an airfoil (like a git commit)
 */
export interface AirfoilVersion {
	/** Version ID (short hash) */
	id: string;
	/** Parent version ID (null for initial) */
	parentId: string | null;
	/** The airfoil at this version */
	airfoil: Airfoil;
	/** Modification that created this version */
	modification: AirfoilModification | null;
	/** User-provided message/note */
	message: string;
	/** Timestamp */
	timestamp: Date;
	/** Tags/labels */
	tags: string[];
	/** Is this a named checkpoint? */
	isCheckpoint: boolean;
}

/**
 * Branch for parallel development of an airfoil
 */
export interface AirfoilBranch {
	/** Branch name */
	name: string;
	/** Current version (head) */
	headVersionId: string;
	/** Description */
	description: string;
	/** Created from version */
	baseVersionId: string;
	/** Creation timestamp */
	createdAt: Date;
}

/**
 * Complete version history for an airfoil family
 */
export interface AirfoilHistory {
	/** Root airfoil ID */
	rootId: string;
	/** Root airfoil name */
	name: string;
	/** All versions */
	versions: Map<string, AirfoilVersion>;
	/** Branches */
	branches: Map<string, AirfoilBranch>;
	/** Current branch name */
	currentBranch: string;
	/** Working (uncommitted) airfoil */
	workingAirfoil: Airfoil | null;
	/** Uncommitted modifications */
	pendingModifications: AirfoilModification[];
}

// =============================================================================
// Polar Vault Types
// =============================================================================

/**
 * Stored polar with metadata
 */
export interface StoredPolar {
	/** Unique ID */
	id: string;
	/** The polar data */
	polar: Polar;
	/** Associated airfoil version ID */
	airfoilVersionId: string;
	/** User notes */
	notes: string;
	/** Tags for organization */
	tags: string[];
	/** Creation timestamp */
	createdAt: Date;
	/** Is this a favorite/pinned polar? */
	pinned: boolean;
	/** Computed characteristics cache */
	characteristics?: PolarCharacteristicsCache;
}

/**
 * Cached polar characteristics for quick access
 */
export interface PolarCharacteristicsCache {
	CL_max: number;
	alpha_CLmax: number;
	LD_max: number;
	CL_LDmax: number;
	alpha_LDmax: number;
	CD_min: number;
	alpha_0: number;
	CL_alpha: number;
	CM_0: number;
}

/**
 * Polar comparison set
 */
export interface PolarComparison {
	/** Comparison name */
	name: string;
	/** Polar IDs to compare */
	polarIds: string[];
	/** Notes */
	notes: string;
	/** Created at */
	createdAt: Date;
}

// =============================================================================
// Workspace Types
// =============================================================================

/**
 * A workspace/project containing airfoils and analysis data
 */
export interface Workspace {
	/** Workspace ID */
	id: string;
	/** Workspace name */
	name: string;
	/** Description */
	description: string;
	/** Root directory path */
	path: string;
	/** Airfoil histories (keyed by root ID) */
	airfoils: Map<string, AirfoilHistory>;
	/** Polar vault */
	polars: Map<string, StoredPolar>;
	/** Polar comparisons */
	comparisons: Map<string, PolarComparison>;
	/** Default analysis settings */
	defaultSettings: AnalysisSettings;
	/** Created timestamp */
	createdAt: Date;
	/** Last modified timestamp */
	modifiedAt: Date;
	/** Git repository initialized? */
	gitEnabled: boolean;
}

/**
 * Workspace configuration file structure
 */
export interface WorkspaceConfig {
	version: string;
	name: string;
	description: string;
	defaultSettings: AnalysisSettings;
	gitEnabled: boolean;
}

// =============================================================================
// Session Types
// =============================================================================

/**
 * Current working session state
 */
export interface Session {
	/** Current workspace */
	workspace: Workspace | null;
	/** Currently active airfoil history */
	activeAirfoilId: string | null;
	/** Currently selected polar */
	activePolarId: string | null;
	/** Undo stack */
	undoStack: SessionAction[];
	/** Redo stack */
	redoStack: SessionAction[];
	/** Clipboard (for copy/paste) */
	clipboard: ClipboardContent | null;
	/** Recent files */
	recentFiles: string[];
	/** Session start time */
	startedAt: Date;
}

export interface SessionAction {
	type: string;
	data: unknown;
	timestamp: Date;
}

export type ClipboardContent =
	| { type: "airfoil"; airfoil: Airfoil }
	| { type: "polar"; polar: Polar }
	| { type: "coordinates"; coords: AirfoilCoordinates }
	| { type: "kulfan"; params: KulfanParameters };

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Generate a short unique ID
 */
export function generateId(): string {
	return Math.random().toString(36).substring(2, 10);
}

/**
 * Generate a version hash (like git short hash)
 */
export function generateVersionHash(): string {
	return Math.random().toString(16).substring(2, 9);
}

/**
 * Create initial version from an airfoil
 */
export function createInitialVersion(airfoil: Airfoil): AirfoilVersion {
	return {
		id: generateVersionHash(),
		parentId: null,
		airfoil: structuredClone(airfoil),
		modification: {
			id: generateId(),
			type: "import",
			description: `Imported ${airfoil.name}`,
			params: { source: airfoil.source },
			timestamp: new Date(),
			reversible: false,
		},
		message: `Initial import of ${airfoil.name}`,
		timestamp: new Date(),
		tags: [],
		isCheckpoint: true,
	};
}

/**
 * Create a new airfoil history
 */
export function createAirfoilHistory(airfoil: Airfoil): AirfoilHistory {
	const initialVersion = createInitialVersion(airfoil);

	const versions = new Map<string, AirfoilVersion>();
	versions.set(initialVersion.id, initialVersion);

	const branches = new Map<string, AirfoilBranch>();
	branches.set("main", {
		name: "main",
		headVersionId: initialVersion.id,
		description: "Main development branch",
		baseVersionId: initialVersion.id,
		createdAt: new Date(),
	});

	return {
		rootId: airfoil.id,
		name: airfoil.name,
		versions,
		branches,
		currentBranch: "main",
		workingAirfoil: structuredClone(airfoil),
		pendingModifications: [],
	};
}

/**
 * Create a new workspace
 */
export function createWorkspace(
	name: string,
	path: string,
	defaultSettings: AnalysisSettings,
): Workspace {
	return {
		id: generateId(),
		name,
		description: "",
		path,
		airfoils: new Map(),
		polars: new Map(),
		comparisons: new Map(),
		defaultSettings: structuredClone(defaultSettings),
		createdAt: new Date(),
		modifiedAt: new Date(),
		gitEnabled: false,
	};
}

/**
 * Compute polar characteristics
 */
export function computePolarCharacteristics(
	polar: Polar,
): PolarCharacteristicsCache {
	const pts = polar.points;
	if (pts.length === 0) {
		return {
			CL_max: 0,
			alpha_CLmax: 0,
			LD_max: 0,
			CL_LDmax: 0,
			alpha_LDmax: 0,
			CD_min: 0,
			alpha_0: 0,
			CL_alpha: 0,
			CM_0: 0,
		};
	}

	// CL max
	const CLmax = Math.max(...pts.map((p) => p.CL));
	const CLmaxPt = pts.find((p) => p.CL === CLmax);

	// L/D max. Guard CD≤0 (inviscid / zero-lift): an unguarded CL/CD is +Infinity
	// there and would report an infinite best L/D.
	const LDs = pts.map((p) => ({ ld: p.CD > 1e-9 ? p.CL / p.CD : Number.NEGATIVE_INFINITY, p }));
	const rawLDmax = Math.max(...LDs.map((d) => d.ld));
	const LDmaxEntry = LDs.find((d) => d.ld === rawLDmax);
	const LDmax = Number.isFinite(rawLDmax) ? rawLDmax : 0;

	// CD min
	const CDmin = Math.min(...pts.map((p) => p.CD));

	// Zero-lift alpha: prefer the first exact zero-lift point; interpolate only
	// genuine sign crossings. Both-zero segments are covered by the exact-zero
	// scan, so the interpolation denominator can never be 0/0.
	let alpha0 = 0;
	const exactZero = pts.find((p) => p.CL === 0);
	if (exactZero) {
		alpha0 = exactZero.alpha;
	} else {
		for (let i = 1; i < pts.length; i++) {
			const p0 = pts[i - 1];
			const p1 = pts[i];
			if ((p0.CL < 0 && p1.CL > 0) || (p0.CL > 0 && p1.CL < 0)) {
				const t = -p0.CL / (p1.CL - p0.CL);
				alpha0 = p0.alpha + t * (p1.alpha - p0.alpha);
				break;
			}
		}
	}

	// Lift curve slope (linear region, typically -5 to +5 deg)
	const linearPts = pts.filter((p) => p.alpha >= -5 && p.alpha <= 5);
	let CL_alpha = 0;
	if (linearPts.length >= 2) {
		const first = linearPts[0];
		const last = linearPts[linearPts.length - 1];
		// dAlpha is 0 for a fixed-alpha (Re/Mach) sweep — guard so CL_alpha isn't
		// Infinity/NaN persisted into the stored polar's characteristics.
		const dAlpha = last.alpha - first.alpha;
		CL_alpha = dAlpha !== 0 ? (last.CL - first.CL) / dAlpha : 0;
	}

	// CM at zero-lift alpha
	const zeroLiftPoint = pts.find((p) => Math.abs(p.alpha - alpha0) < 1);
	const CM_0 = zeroLiftPoint?.CM ?? 0;

	return {
		CL_max: CLmax,
		alpha_CLmax: CLmaxPt?.alpha ?? 0,
		LD_max: LDmax,
		CL_LDmax: LDmaxEntry?.p.CL ?? 0,
		alpha_LDmax: LDmaxEntry?.p.alpha ?? 0,
		CD_min: CDmin,
		alpha_0: alpha0,
		CL_alpha,
		CM_0,
	};
}

/**
 * Store a polar in the vault
 */
export function createStoredPolar(
	polar: Polar,
	airfoilVersionId: string,
	notes = "",
): StoredPolar {
	return {
		id: generateId(),
		polar: structuredClone(polar),
		airfoilVersionId,
		notes,
		tags: [],
		createdAt: new Date(),
		pinned: false,
		characteristics: computePolarCharacteristics(polar),
	};
}

// =============================================================================
// Export
// =============================================================================

export type { Airfoil, Polar, AeroResult, CpDistribution, AnalysisSettings };
