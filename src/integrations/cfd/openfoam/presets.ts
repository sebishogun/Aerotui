import type { SteadyConvergencePolicy } from "../convergence";
import type { CfdReferenceConvention } from "../types";
import { cfdWindReferenceConvention } from "../reference";
import { LOW_SPEED_SA_WALL_RESOLUTION, type CfdWallResolutionPolicy } from "../wall-resolution";

export type SupportedOpenFOAMDistribution = "foundation" | "opencfd";

export interface OpenFOAMLowSpeedFamilyPreset {
	readonly solverFamily: "incompressibleFluid" | "simpleFoam";
	readonly executableName: "foamRun" | "simpleFoam";
	readonly transportDictionary: "physicalProperties" | "transportProperties";
	readonly turbulenceDictionary: "momentumTransport" | "turbulenceProperties";
}

export interface OpenFOAMLowSpeedSteadyPreset {
	readonly id: "low-speed-steady-v4";
	readonly cfdPreset: "low-speed-steady";
	readonly physicalContract: "openfoam-inc-rans-sa-low-speed-steady-v2";
	readonly physicalModel: "constant-density-incompressible-rans";
	readonly numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1";
	readonly turbulenceModel: "SpalartAllmaras";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly wallResolution: CfdWallResolutionPolicy;
	readonly spatialOrder: 2;
	readonly referenceDensity: number;
	readonly referenceSpeedOfSound: number;
	readonly freestreamNuFactor: number;
	readonly maximumMach: number;
	readonly maximumIterations: number;
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: CfdReferenceConvention;
	readonly families: Readonly<
		Record<SupportedOpenFOAMDistribution, OpenFOAMLowSpeedFamilyPreset>
	>;
}

export const OPENFOAM_LOW_SPEED_STEADY_PRESET: OpenFOAMLowSpeedSteadyPreset = Object.freeze({
	id: "low-speed-steady-v4",
	cfdPreset: "low-speed-steady",
	physicalContract: "openfoam-inc-rans-sa-low-speed-steady-v2",
	physicalModel: "constant-density-incompressible-rans",
	numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1",
	turbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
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
	referenceConvention: cfdWindReferenceConvention(0),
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
