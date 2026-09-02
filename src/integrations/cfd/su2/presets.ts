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
	readonly id: "low-speed-steady-v1";
	readonly cfdPreset: "low-speed-steady";
	readonly physicalContract: "su2-inc-rans-sa-low-speed-steady-v1";
	readonly solver: "INC_RANS";
	readonly turbulenceModel: "SA";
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
	readonly markers: Su2MeshMarkers;
	readonly files: Su2OutputNames;
}

export const SU2_LOW_SPEED_STEADY_PRESET: Su2LowSpeedSteadyPreset = Object.freeze({
	id: "low-speed-steady-v1",
	cfdPreset: "low-speed-steady",
	physicalContract: "su2-inc-rans-sa-low-speed-steady-v1",
	solver: "INC_RANS",
	turbulenceModel: "SA",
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
	convergenceResidualLog10: -10,
	convergenceStartIteration: 100,
	convergenceWindow: 100,
	convergenceEpsilon: 1e-6,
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
