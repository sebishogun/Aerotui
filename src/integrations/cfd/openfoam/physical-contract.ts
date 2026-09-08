export const OPENFOAM_TUTORIAL_CONTRACT = Object.freeze({
	id: "openfoam-foundation-aerofoil-tutorial-v1",
	formulation: "compressible-low-mach",
	thermo: "perfect-gas",
	energyEquation: true,
	requestMach: "zero-sentinel",
	freestreamTemperatureK: 298,
	gasConstantJPerKgK: 287,
	heatCapacityRatio: 1.4,
	qualification: "diagnostic-only",
} as const);

export interface OpenFOAMTutorialConditions {
	readonly speedMps: number;
	readonly temperatureK: number;
	readonly speedOfSoundMps: number;
	readonly actualMach: number;
}

export interface OpenFOAMTutorialResultMetadata extends OpenFOAMTutorialConditions {
	readonly requestedMach: 0;
	readonly densityConvention: "force-reference";
	readonly referenceDensityKgPerM3: number;
	readonly dynamicViscosityPaS: number;
	readonly turbulenceModel: string;
	readonly wallTreatment: "tutorial-wall-functions" | "laminar";
	readonly templateContractId: typeof OPENFOAM_TUTORIAL_CONTRACT.id;
}

function requireFinitePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) {
		throw new Error(`${name} must be finite and > 0`);
	}
}

export function deriveOpenFOAMTutorialConditions(
	speedMps: number,
	temperatureK: number = OPENFOAM_TUTORIAL_CONTRACT.freestreamTemperatureK,
): OpenFOAMTutorialConditions {
	requireFinitePositive(speedMps, "speed");
	requireFinitePositive(temperatureK, "temperature");
	const speedOfSoundMps = Math.sqrt(
		OPENFOAM_TUTORIAL_CONTRACT.heatCapacityRatio *
			OPENFOAM_TUTORIAL_CONTRACT.gasConstantJPerKgK *
			temperatureK,
	);
	return Object.freeze({
		speedMps,
		temperatureK,
		speedOfSoundMps,
		actualMach: speedMps / speedOfSoundMps,
	});
}

export function createOpenFOAMTutorialResultMetadata(input: {
	readonly speedMps: number;
	readonly dynamicViscosityPaS: number;
	readonly referenceDensityKgPerM3: number;
	readonly turbulenceModel: string;
	readonly laminar: boolean;
}): OpenFOAMTutorialResultMetadata {
	requireFinitePositive(input.dynamicViscosityPaS, "dynamic viscosity");
	requireFinitePositive(input.referenceDensityKgPerM3, "reference density");
	return Object.freeze({
		...deriveOpenFOAMTutorialConditions(input.speedMps),
		requestedMach: 0,
		densityConvention: "force-reference",
		referenceDensityKgPerM3: input.referenceDensityKgPerM3,
		dynamicViscosityPaS: input.dynamicViscosityPaS,
		turbulenceModel: input.turbulenceModel,
		wallTreatment: input.laminar ? "laminar" : "tutorial-wall-functions",
		templateContractId: OPENFOAM_TUTORIAL_CONTRACT.id,
	});
}
