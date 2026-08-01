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
	numWakeIterations?: number;
	wakeNumIter?: number;
	numCpuThreads?: number;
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
	CFx: number;
	CFy: number;
	CFz: number;
	E: number; // L/D efficiency
	converged: boolean;
}

export interface VSPAeroPolar {
	config: VSPAeroConfig;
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
	pythonPath?: string;
	pythonSource?: "mise" | "pyenv" | "system";
	vspaeroAvailable: boolean;
	error?: string;
}
