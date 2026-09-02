import type { SteadyConvergencePolicy } from "../convergence";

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

export interface Su2ReferenceConvention {
	readonly coordinates: "x-streamwise-y-spanwise-z-up";
	readonly dragDirection: readonly [1, 0, 0];
	readonly liftDirection: readonly [0, 0, 1];
	readonly pitchAxis: readonly [0, 1, 0];
	readonly coefficientSigns: Readonly<{ CL: 1; CD: 1; CM: 1 }>;
}

export interface Su2LowSpeedSteadyPreset {
	readonly id: "low-speed-steady-v1";
	readonly cfdPreset: "low-speed-steady";
	readonly physicalContract: "su2-inc-rans-sa-low-speed-steady-v1";
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-implicit-second-order";
	readonly solver: "INC_RANS";
	readonly turbulenceModel: "SA";
	readonly wallTreatment: "wall-resolved-first-cell";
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
	readonly convergenceResidualLog10: number;
	readonly convergenceStartIteration: number;
	readonly convergenceWindow: number;
	readonly convergenceEpsilon: number;
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: Su2ReferenceConvention;
	readonly markers: Su2MeshMarkers;
	readonly files: Su2OutputNames;
}

export const SU2_LOW_SPEED_STEADY_PRESET: Su2LowSpeedSteadyPreset = Object.freeze({
	id: "low-speed-steady-v1",
	cfdPreset: "low-speed-steady",
	physicalContract: "su2-inc-rans-sa-low-speed-steady-v1",
	physicalModel: "constant-density-incompressible-rans",
	numericalModel: "steady-implicit-second-order",
	solver: "INC_RANS",
	turbulenceModel: "SA",
	wallTreatment: "wall-resolved-first-cell",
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
	convergenceResidualLog10: -5,
	convergenceStartIteration: 100,
	convergenceWindow: 100,
	convergenceEpsilon: 1e-6,
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({ p: 1e-5, U: 1e-5, nuTilda: 1e-5 }),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: Object.freeze({
		coordinates: "x-streamwise-y-spanwise-z-up",
		dragDirection: Object.freeze([1, 0, 0] as const),
		liftDirection: Object.freeze([0, 0, 1] as const),
		pitchAxis: Object.freeze([0, 1, 0] as const),
		coefficientSigns: Object.freeze({ CL: 1, CD: 1, CM: 1 } as const),
	}),
	markers: Object.freeze({
		farfield: "farfield",
		wall: "airfoil-wall",
		symmetry: Object.freeze(["front", "back"] as const),
	}),
	files: Object.freeze({
		mesh: "mesh.su2",
		history: "history",
		solution: "solution_flow",
		restart: "restart_flow",
		volume: "flow",
		surface: "surface_flow",
	}),
});
