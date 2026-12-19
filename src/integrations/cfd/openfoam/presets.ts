import type { SteadyConvergencePolicy } from "../convergence";
import type { CfdPresetId, CfdReferenceConvention } from "../types";
import { cfdWindReferenceConvention } from "../reference";
import { LOW_SPEED_SA_WALL_RESOLUTION, type CfdWallResolutionPolicy } from "../wall-resolution";
import {
	ISA_SEA_LEVEL_DENSITY_KG_M3,
	STANDARD_AIR_SPEED_OF_SOUND,
} from "../physics/regimes";

export type SupportedOpenFOAMDistribution = "foundation" | "opencfd";
export type OpenFOAM2DPresetId = Exclude<CfdPresetId, "scale-resolving-3d">;

export interface OpenFOAMLowSpeedFamilyPreset {
	readonly solverFamily: "incompressibleFluid" | "simpleFoam";
	readonly executableName: "foamRun" | "simpleFoam";
	readonly transportDictionary: "physicalProperties" | "transportProperties";
	readonly turbulenceDictionary: "momentumTransport" | "turbulenceProperties";
}

export interface OpenFOAMFamilyPreset {
	readonly solverFamily: "incompressibleFluid" | "fluid" | "simpleFoam" | "rhoSimpleFoam" | "pimpleFoam";
	readonly executableName: "foamRun" | "simpleFoam" | "rhoSimpleFoam" | "pimpleFoam";
	readonly transportDictionary: "physicalProperties" | "transportProperties" | "thermophysicalProperties";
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

export interface OpenFOAMRegimePreset {
	readonly id:
		| "low-speed-steady-v4"
		| "compressible-steady-v1"
		| "low-re-transition-v1"
		| "unsteady-separated-v1";
	readonly cfdPreset: OpenFOAM2DPresetId;
	readonly physicalContract: string;
	readonly physicalModel: string;
	readonly numericalModel: string;
	readonly turbulenceModel: "SpalartAllmaras" | "kOmegaSSTLM";
	readonly transitionModel?: "LangtryMenter-gamma-ReThetat";
	readonly wallTreatment: "wall-resolved-first-cell";
	readonly wallResolution: CfdWallResolutionPolicy;
	readonly spatialOrder: 2;
	readonly referenceDensity: number;
	readonly referenceSpeedOfSound: number;
	readonly freestreamNuFactor: number;
	readonly minimumMach: number;
	readonly maximumMach: number;
	readonly maximumIterations: number;
	readonly usePotentialInit: boolean;
	readonly expectedFinalFields: readonly string[];
	readonly convergence: SteadyConvergencePolicy;
	readonly referenceConvention: CfdReferenceConvention;
	readonly families: Readonly<Record<SupportedOpenFOAMDistribution, OpenFOAMFamilyPreset>>;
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

export const OPENFOAM_COMPRESSIBLE_STEADY_PRESET: OpenFOAMRegimePreset = Object.freeze({
	id: "compressible-steady-v1",
	cfdPreset: "compressible-steady",
	physicalContract: "openfoam-comp-rans-sa-compressible-steady-v1",
	physicalModel: "ideal-gas-compressible-rans",
	numericalModel: "steady-compressible-pimple-second-order-u-upwind-sa-exact-walldist-v1",
	turbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: ISA_SEA_LEVEL_DENSITY_KG_M3,
	referenceSpeedOfSound: STANDARD_AIR_SPEED_OF_SOUND,
	freestreamNuFactor: 3,
	minimumMach: 0.1,
	maximumMach: 0.85,
	maximumIterations: 1_000_000,
	usePotentialInit: false,
	expectedFinalFields: Object.freeze(["p", "U", "T", "nuTilda", "nut", "phi", "yPlus"] as const),
	convergence: Object.freeze({
		minimumSamples: 100,
		windowSamples: 100,
		residualLimits: Object.freeze({ p: 1e-5, U: 1e-5, h: 1e-5, nuTilda: 1e-5 }),
		maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
	}),
	referenceConvention: cfdWindReferenceConvention(0),
	families: Object.freeze({
		foundation: Object.freeze({
			solverFamily: "fluid",
			executableName: "foamRun",
			transportDictionary: "physicalProperties",
			turbulenceDictionary: "momentumTransport",
		}),
		opencfd: Object.freeze({
			solverFamily: "rhoSimpleFoam",
			executableName: "rhoSimpleFoam",
			transportDictionary: "thermophysicalProperties",
			turbulenceDictionary: "turbulenceProperties",
		}),
	}),
});

export const OPENFOAM_LOW_RE_TRANSITION_PRESET: OpenFOAMRegimePreset = Object.freeze({
	id: "low-re-transition-v1",
	cfdPreset: "low-re-transition",
	physicalContract: "openfoam-inc-rans-sstlm-low-re-transition-v1",
	physicalModel: "constant-density-incompressible-transitional-rans",
	numericalModel: "steady-simplec-second-order-u-upwind-sstlm-exact-walldist-v1",
	turbulenceModel: "kOmegaSSTLM",
	transitionModel: "LangtryMenter-gamma-ReThetat",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 1,
	minimumMach: 0,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
	usePotentialInit: false,
	expectedFinalFields: Object.freeze([
		"p",
		"U",
		"k",
		"omega",
		"gammaInt",
		"ReThetat",
		"nut",
		"phi",
		"yPlus",
	] as const),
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

export const OPENFOAM_UNSTEADY_SEPARATED_PRESET: OpenFOAMRegimePreset = Object.freeze({
	id: "unsteady-separated-v1",
	cfdPreset: "unsteady-separated",
	physicalContract: "openfoam-inc-urans-sa-unsteady-separated-v1",
	physicalModel: "constant-density-incompressible-urans",
	numericalModel: "unsteady-pimple-euler-tvd-u-upwind-sa-exact-walldist-v1",
	turbulenceModel: "SpalartAllmaras",
	wallTreatment: "wall-resolved-first-cell",
	wallResolution: LOW_SPEED_SA_WALL_RESOLUTION,
	spatialOrder: 2,
	referenceDensity: 1.225,
	referenceSpeedOfSound: 340.294,
	freestreamNuFactor: 3,
	minimumMach: 0,
	maximumMach: 0.3,
	maximumIterations: 1_000_000,
	usePotentialInit: false,
	expectedFinalFields: Object.freeze(["p", "U", "nuTilda", "nut", "phi", "yPlus"] as const),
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
			solverFamily: "pimpleFoam",
			executableName: "pimpleFoam",
			transportDictionary: "transportProperties",
			turbulenceDictionary: "turbulenceProperties",
		}),
	}),
});

export const OPENFOAM_PRESETS_BY_ID: Readonly<Record<OpenFOAM2DPresetId, OpenFOAMRegimePreset>> =
	Object.freeze({
		"low-speed-steady": Object.freeze({
			...OPENFOAM_LOW_SPEED_STEADY_PRESET,
			minimumMach: 0,
			usePotentialInit: true,
			expectedFinalFields: Object.freeze(["p", "U", "nuTilda", "nut", "phi", "yPlus"] as const),
		}),
		"compressible-steady": OPENFOAM_COMPRESSIBLE_STEADY_PRESET,
		"low-re-transition": OPENFOAM_LOW_RE_TRANSITION_PRESET,
		"unsteady-separated": OPENFOAM_UNSTEADY_SEPARATED_PRESET,
	});
