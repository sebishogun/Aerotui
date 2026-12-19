import type { CfdPresetId, CfdReferenceConvention } from "../types";
import { cfdWindReferenceConvention } from "../reference";
import { LOW_SPEED_SA_WALL_RESOLUTION, type CfdWallResolutionPolicy } from "../wall-resolution";
import type { SteadyConvergencePolicy } from "../convergence";
import {
	ISA_SEA_LEVEL_DENSITY_KG_M3,
	STANDARD_AIR_SPEED_OF_SOUND,
} from "../physics/regimes";

export type Su22DPresetId = Exclude<CfdPresetId, "scale-resolving-3d">;

export interface Su2MeshMarkers {
	readonly farfield: "farfield";
	readonly wall: "airfoil-wall";
	readonly symmetry: readonly ["front", "back"];
}

export interface Su2OutputNames {
	readonly mesh: "mesh.su2";
	readonly history: "history";
	readonly solution: "solution_flow";
	readonly restart: "restart_flow";
	readonly volume: "flow";
	readonly surface: "surface_flow";
}

export interface Su2LowSpeedSteadyPreset {
	readonly id: "low-speed-steady-v2";
	readonly cfdPreset: "low-speed-steady";
	readonly physicalContract: "su2-inc-rans-sa-low-speed-steady-v2";
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-implicit-second-order";
	readonly solver: "INC_RANS";
	readonly turbulenceModel: "SA";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly wallResolution: CfdWallResolutionPolicy;
	readonly spatialOrder: 2;
	readonly referenceDensity: number;
	readonly referenceSpeedOfSound: number;
	readonly freestreamNuFactor: number;
	readonly maximumMach: number;
	readonly maximumIterations: number;
	readonly gradientMethod: "WEIGHTED_LEAST_SQUARES";
	readonly cflNumber: number;
	readonly cflAdaptParameters: readonly [number, number, number, number];
	readonly linearSolver: "FGMRES";
	readonly linearSolverInner: "BCGSTAB";
	readonly linearPreconditioner: "LU_SGS";
	readonly linearTolerance: number;
	readonly linearIterations: number;
	readonly flowConvection: "FDS";
	readonly turbulenceConvection: "SCALAR_UPWIND";
	readonly slopeLimiter: "VENKATAKRISHNAN";
	readonly secondOrderFlow: true;
	readonly secondOrderTurbulence: true;
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: CfdReferenceConvention;
	readonly markers: Su2MeshMarkers;
	readonly files: Su2OutputNames;
}

export interface Su2RegimePreset {
	readonly id:
		| "low-speed-steady-v2"
		| "compressible-steady-v1"
		| "low-re-transition-v1"
		| "unsteady-separated-v1";
	readonly cfdPreset: Su22DPresetId;
	readonly configFilename:
		| "low-speed-steady.cfg"
		| "compressible-steady.cfg"
		| "low-re-transition.cfg"
		| "unsteady-separated.cfg";
	readonly physicalContract: string;
	readonly physicalModel: string;
	readonly numericalModel: string;
	readonly solver: "INC_RANS" | "RANS";
	readonly turbulenceModel: "SA" | "SST";
	readonly provenanceTurbulenceModel: "SpalartAllmaras" | "kOmegaSSTLM";
	readonly transitionModel?: "LM";
	readonly provenanceTransitionModel?: "LangtryMenter-gamma-ReThetat";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly wallResolution: CfdWallResolutionPolicy;
	readonly spatialOrder: 2;
	readonly referenceDensity: number;
	readonly referenceSpeedOfSound: number;
	readonly freestreamNuFactor: number;
	readonly minimumMach: number;
	readonly maximumMach: number;
	readonly maximumIterations: number;
	readonly innerIterations?: number;
	readonly gradientMethod: "WEIGHTED_LEAST_SQUARES";
	readonly cflNumber: number;
	readonly cflAdaptParameters: readonly [number, number, number, number];
	readonly linearSolver: "FGMRES";
	readonly linearSolverInner: "BCGSTAB";
	readonly linearPreconditioner: "LU_SGS";
	readonly linearTolerance: number;
	readonly linearIterations: number;
	readonly flowConvection: "FDS" | "ROE";
	readonly turbulenceConvection: "SCALAR_UPWIND";
	readonly slopeLimiter: "VENKATAKRISHNAN";
	readonly secondOrderFlow: true;
	readonly secondOrderTurbulence: true;
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: CfdReferenceConvention;
	readonly markers: Su2MeshMarkers;
	readonly files: Su2OutputNames;
}

const SHARED_MARKERS: Su2MeshMarkers = Object.freeze({
	farfield: "farfield",
	wall: "airfoil-wall",
	symmetry: Object.freeze(["front", "back"] as const),
});

const SHARED_FILES: Su2OutputNames = Object.freeze({
	mesh: "mesh.su2",
	history: "history",
	solution: "solution_flow",
	restart: "restart_flow",
	volume: "flow",
	surface: "surface_flow",
});

export const SU2_LOW_SPEED_STEADY_PRESET: Su2LowSpeedSteadyPreset = Object.freeze({
	id: "low-speed-steady-v2",
	cfdPreset: "low-speed-steady",
	physicalContract: "su2-inc-rans-sa-low-speed-steady-v2",
	physicalModel: "constant-density-incompressible-rans",
	numericalModel: "steady-implicit-second-order",
	solver: "INC_RANS",
	turbulenceModel: "SA",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 3,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
	gradientMethod: "WEIGHTED_LEAST_SQUARES",
	cflNumber: 10,
	cflAdaptParameters: Object.freeze([0.8, 1.1, 1, 100] as const),
	linearSolver: "FGMRES",
	linearSolverInner: "BCGSTAB",
	linearPreconditioner: "LU_SGS",
	linearTolerance: 1e-4,
	linearIterations: 5,
	flowConvection: "FDS",
	turbulenceConvection: "SCALAR_UPWIND",
	slopeLimiter: "VENKATAKRISHNAN",
	secondOrderFlow: true,
	secondOrderTurbulence: true,
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({ p: 1e-5, U: 1e-5, nuTilda: 1e-5 }),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: cfdWindReferenceConvention(0),
	markers: SHARED_MARKERS,
	files: SHARED_FILES,
});

export const SU2_COMPRESSIBLE_STEADY_PRESET: Su2RegimePreset = Object.freeze({
	id: "compressible-steady-v1",
	cfdPreset: "compressible-steady",
	configFilename: "compressible-steady.cfg",
	physicalContract: "su2-comp-rans-sa-compressible-steady-v1",
	physicalModel: "ideal-gas-compressible-rans",
	numericalModel: "steady-compressible-roe-muscl-venkatakrishnan-v1",
	solver: "RANS",
	turbulenceModel: "SA",
	provenanceTurbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: ISA_SEA_LEVEL_DENSITY_KG_M3,
	referenceSpeedOfSound: STANDARD_AIR_SPEED_OF_SOUND,
	freestreamNuFactor: 3,
	minimumMach: 0.1,
	maximumMach: 0.85,
	maximumIterations: 1_000_000,
	gradientMethod: "WEIGHTED_LEAST_SQUARES",
	cflNumber: 5,
	cflAdaptParameters: Object.freeze([0.5, 1.1, 0.5, 50] as const),
	linearSolver: "FGMRES",
	linearSolverInner: "BCGSTAB",
	linearPreconditioner: "LU_SGS",
	linearTolerance: 1e-4,
	linearIterations: 5,
	flowConvection: "ROE",
	turbulenceConvection: "SCALAR_UPWIND",
	slopeLimiter: "VENKATAKRISHNAN",
	secondOrderFlow: true,
	secondOrderTurbulence: true,
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({ rho: 1e-5, U: 1e-5, e: 1e-5, nuTilda: 1e-5 }),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: cfdWindReferenceConvention(0),
	markers: SHARED_MARKERS,
	files: SHARED_FILES,
});

export const SU2_LOW_RE_TRANSITION_PRESET: Su2RegimePreset = Object.freeze({
	id: "low-re-transition-v1",
	cfdPreset: "low-re-transition",
	configFilename: "low-re-transition.cfg",
	physicalContract: "su2-inc-rans-sstlm-low-re-transition-v1",
	physicalModel: "constant-density-incompressible-transitional-rans",
	numericalModel: "steady-implicit-second-order-sstlm-v1",
	solver: "INC_RANS",
	turbulenceModel: "SST",
	provenanceTurbulenceModel: "kOmegaSSTLM",
	transitionModel: "LM",
	provenanceTransitionModel: "LangtryMenter-gamma-ReThetat",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 1,
	minimumMach: 0,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
	gradientMethod: "WEIGHTED_LEAST_SQUARES",
	cflNumber: 5,
	cflAdaptParameters: Object.freeze([0.5, 1.05, 0.5, 50] as const),
	linearSolver: "FGMRES",
	linearSolverInner: "BCGSTAB",
	linearPreconditioner: "LU_SGS",
	linearTolerance: 1e-4,
	linearIterations: 5,
	flowConvection: "FDS",
	turbulenceConvection: "SCALAR_UPWIND",
	slopeLimiter: "VENKATAKRISHNAN",
	secondOrderFlow: true,
	secondOrderTurbulence: true,
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({
			p: 1e-5,
			U: 1e-5,
			k: 1e-5,
			omega: 1e-5,
			gammaInt: 1e-5,
			ReThetat: 1e-5,
		}),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: cfdWindReferenceConvention(0),
	markers: SHARED_MARKERS,
	files: SHARED_FILES,
});

export const SU2_UNSTEADY_SEPARATED_PRESET: Su2RegimePreset = Object.freeze({
	id: "unsteady-separated-v1",
	cfdPreset: "unsteady-separated",
	configFilename: "unsteady-separated.cfg",
	physicalContract: "su2-inc-urans-sa-unsteady-separated-v1",
	physicalModel: "constant-density-incompressible-urans",
	numericalModel: "unsteady-dual-time-second-order-v1",
	solver: "INC_RANS",
	turbulenceModel: "SA",
	provenanceTurbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 3,
	minimumMach: 0,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
	innerIterations: 30,
	gradientMethod: "WEIGHTED_LEAST_SQUARES",
	cflNumber: 10,
	cflAdaptParameters: Object.freeze([0.8, 1.1, 1, 100] as const),
	linearSolver: "FGMRES",
	linearSolverInner: "BCGSTAB",
	linearPreconditioner: "LU_SGS",
	linearTolerance: 1e-4,
	linearIterations: 5,
	flowConvection: "FDS",
	turbulenceConvection: "SCALAR_UPWIND",
	slopeLimiter: "VENKATAKRISHNAN",
	secondOrderFlow: true,
	secondOrderTurbulence: true,
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({ p: 1e-5, U: 1e-5, nuTilda: 1e-5 }),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: cfdWindReferenceConvention(0),
	markers: SHARED_MARKERS,
	files: SHARED_FILES,
});

export const SU2_PRESETS_BY_ID: Readonly<Record<Su22DPresetId, Su2RegimePreset>> = Object.freeze({
	"low-speed-steady": Object.freeze({
		...SU2_LOW_SPEED_STEADY_PRESET,
		configFilename: "low-speed-steady.cfg" as const,
		provenanceTurbulenceModel: "SpalartAllmaras" as const,
		minimumMach: 0,
	}),
	"compressible-steady": SU2_COMPRESSIBLE_STEADY_PRESET,
	"low-re-transition": SU2_LOW_RE_TRANSITION_PRESET,
	"unsteady-separated": SU2_UNSTEADY_SEPARATED_PRESET,
});
