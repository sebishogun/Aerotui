/**
 * OpenVSP Integration Types
 * Type definitions for OpenVSP geometry and analysis
 */

// =============================================================================
// Geometry Types
// =============================================================================

export interface VSPGeomInfo {
	id: string;
	name: string;
	type: VSPGeomType;
	parent?: string;
	children: string[];
}

export type VSPGeomType =
	| "WING"
	| "FUSELAGE"
	| "POD"
	| "STACK"
	| "PROP"
	| "DISK"
	| "BLANK"
	| "MESH"
	| "HUMAN"
	| "HINGE"
	| "CONFORMAL"
	| "CUSTOM";

export interface WingGeomParams {
	name: string;
	span: number;
	rootChord: number;
	tipChord?: number;
	sweep?: number;
	dihedral?: number;
	twist?: number;
	airfoilFile?: string;
	numSections?: number;
	/** X location of the surface origin (m, aft +) — used to place tail surfaces. */
	xLoc?: number;
	/** Z location of the surface origin (m, up +) — e.g. a high/low tail. */
	zLoc?: number;
	/**
	 * Build the surface VERTICAL (a single fin, span along +Z) instead of a
	 * mirrored horizontal wing — for a vertical stabiliser.
	 */
	vertical?: boolean;
}

export interface FuselageGeomParams {
	name: string;
	length: number;
	diameter: number;
	noseLength?: number;
	tailLength?: number;
}

// =============================================================================
// Analysis Types
// =============================================================================

export interface VSPAeroConfig {
	analysisType: "panel" | "vortex_lattice";
	alpha: number | number[];
	beta?: number;
	mach: number;
	/** Reference Reynolds number (ReCref) — needed for viscous corrections. */
	reynoldsNumber?: number;
	refArea?: number;
	refSpan?: number;
	refChord?: number;
	cgLocation?: [number, number, number];
	/** Maximum wake iterations (3–255); default 5. Completion is not convergence. */
	numWakeIterations?: number;
	/** Legacy alias; must agree with numWakeIterations if both are provided. */
	wakeNumIter?: number;
	numCpuThreads?: number;
}

export interface VSPAeroEffectiveConfig extends VSPAeroConfig {
	openVspVersion: string;
	alpha: number[];
	beta: number;
	reynoldsNumber: number;
	refArea: number;
	refSpan: number;
	refChord: number;
	cgLocation: [number, number, number];
	numWakeIterations: number;
	numCpuThreads: number;
	geometrySets: { GeomSet: number; ThinGeomSet: number; UseModeFlag: 0; Symmetry: 0 };
	referenceWingId: string | null;
	referenceOverrides: ("refArea" | "refSpan" | "refChord")[];
	referenceChordBasis: "explicit" | "average";
	/** Full generated deck retains inherited numerical/control/disk settings. */
	solverInput: { text: string; sha256: string };
}

export interface VSPAeroResult {
	alpha: number;
	beta: number;
	mach: number;
	CL: number;
	CDi: number;
	CDtot?: number;
	CY: number;
	CMx: number;
	CMy: number;
	CMz: number;
	CFx: number | null;
	CFy: number | null;
	CFz: number | null;
	/** Span efficiency; null when undefined or unavailable (not lift/drag). */
	E: number | null;
	/** null means that convergence has not been established. */
	converged: boolean | null;
	convergence?: {
		status: "unverified";
		reason: string;
		wakeIterations?: number;
		log10L2Residual?: number;
		log10MaxResidual?: number;
	};
}

export interface VSPAeroPolar {
	config: VSPAeroConfig;
	/** Read back from applied API inputs, generated solver deck and invocation. */
	effectiveConfig: VSPAeroEffectiveConfig;
	results: VSPAeroResult[];
	analysisTime: number;
	/** Populated only when extraction returned no points — explains why. */
	diagnostics?: {
		resultNames?: string[];
		hint?: string;
	};
}

// =============================================================================
// Export Types
// =============================================================================

export type ExportFormat =
	| "stl"
	| "obj"
	| "step"
	| "iges"
	| "selig"
	| "bezier"
	| "dxf"
	| "svg"
	| "pov"
	| "x3d";

export interface ExportOptions {
	format: ExportFormat;
	outputPath: string;
	meshDensity?: number;
	includeComputed?: boolean;
	/** Read this .vsp3 before exporting (defaults to the shared session model). */
	sourcePath?: string;
}

// =============================================================================
// Model Types
// =============================================================================

export interface VSPModel {
	filePath?: string;
	name: string;
	geometries: VSPGeomInfo[];
	modified: boolean;
	version?: string;
}

export interface VSPMassProperties {
	mass: number;
	cgX: number;
	cgY: number;
	cgZ: number;
	ixx: number;
	iyy: number;
	izz: number;
	ixy: number;
	ixz: number;
	iyz: number;
}

// =============================================================================
// Service Status
// =============================================================================

export interface VSPServiceStatus {
	available: boolean;
	version?: string;
	executablePath?: string;
	pythonApiAvailable: boolean;
	/** Outcome of inspecting the selected Python, independent of the desktop GUI. */
	pythonApiCheck?: {
		state: "detected" | "missing" | "broken" | "not-checked";
		reason: string;
	};
	pythonPath?: string;
	pythonSource?: "mise" | "pyenv" | "system";
	vspaeroAvailable: boolean;
	error?: string;
}

export function vspPythonApiLabel(status: VSPServiceStatus | null): string {
	if (status?.pythonApiCheck?.state === "broken") return "Import failed";
	if (status?.pythonApiCheck?.state === "not-checked") return "Not checked";
	return status?.pythonApiAvailable ? "Available" : "Not found";
}

/** Undefined aerodynamic ratios stay unavailable in text and plots. */
export function vspLiftToDrag(result: VSPAeroResult): number | null {
 const drag = result.CDtot ?? result.CDi;
 const ratio = result.CL / drag;
 return drag > 0 && Number.isFinite(ratio) ? ratio : null;
}
