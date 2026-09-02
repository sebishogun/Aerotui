import type { SteadyConvergencePolicy } from "../convergence";
import type { Su2ReferenceConvention } from "../su2/presets";

export type SupportedOpenFOAMDistribution = "foundation" | "opencfd";

export interface OpenFOAMLowSpeedFamilyPreset {
	readonly solverFamily: "incompressibleFluid" | "simpleFoam";
	readonly executableName: "foamRun" | "simpleFoam";
	readonly transportDictionary: "physicalProperties" | "transportProperties";
	readonly turbulenceDictionary: "momentumTransport" | "turbulenceProperties";
}

export interface OpenFOAMLowSpeedSteadyPreset {
	readonly id: "low-speed-steady-v1";
	readonly cfdPreset: "low-speed-steady";
	readonly physicalContract: "openfoam-inc-rans-sa-low-speed-steady-v1";
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-simple-second-order";
	readonly turbulenceModel: "SpalartAllmaras";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly spatialOrder: 2;
	readonly referenceDensity: number;
	readonly referenceSpeedOfSound: number;
	readonly freestreamNuFactor: number;
	readonly maximumMach: number;
	readonly maximumIterations: number;
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: Su2ReferenceConvention;
	readonly families: Readonly<
		Record<SupportedOpenFOAMDistribution, OpenFOAMLowSpeedFamilyPreset>
	>;
}

export const OPENFOAM_LOW_SPEED_STEADY_PRESET: OpenFOAMLowSpeedSteadyPreset = Object.freeze({
	id: "low-speed-steady-v1",
	cfdPreset: "low-speed-steady",
	physicalContract: "openfoam-inc-rans-sa-low-speed-steady-v1",
	physicalModel: "constant-density-incompressible-rans",
	numericalModel: "steady-simple-second-order",
	turbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 3,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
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
	families: Object.freeze({
		foundation: Object.freeze({
			solverFamily: "incompressibleFluid",
			executableName: "foamRun",
			transportDictionary: "physicalProperties",
			turbulenceDictionary: "momentumTransport",
		}),
		opencfd: Object.freeze({
			solverFamily: "simpleFoam",
			executableName: "simpleFoam",
			transportDictionary: "transportProperties",
			turbulenceDictionary: "turbulenceProperties",
		}),
	}),
});
