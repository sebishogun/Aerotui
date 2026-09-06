import { CfdError } from "../errors";
import type { SteadyConvergencePolicy } from "../convergence";
import { cfdWindReferenceConvention, normalizeCfdAlpha } from "../reference";
import type { CfdReferenceConvention, CfdRequest } from "../types";
import {
	SU2_LOW_SPEED_STEADY_PRESET,
	type Su2LowSpeedSteadyPreset,
	type Su2MeshMarkers,
	type Su2OutputNames,
} from "./presets";

export type Su2OutputFile = "RESTART" | "PARAVIEW" | "SURFACE_CSV";

export interface Su2FlowDefinition {
	readonly density: number;
	readonly velocity: readonly [number, number, number];
	readonly dynamicViscosity: number;
	readonly angleOfAttack: number;
	readonly machNumber: number;
	readonly reynoldsNumber: number;
}

export interface Su2ReferenceDefinition {
	readonly length: number;
	readonly area: number;
	readonly momentOrigin: readonly [number, number, number];
}

export interface Su2NumericalDefinition {
	readonly gradientMethod: Su2LowSpeedSteadyPreset["gradientMethod"];
	readonly cflNumber: number;
	readonly cflAdaptParameters: readonly [number, number, number, number];
	readonly iterations: number;
	readonly linearSolver: Su2LowSpeedSteadyPreset["linearSolver"];
	readonly linearSolverInner: Su2LowSpeedSteadyPreset["linearSolverInner"];
	readonly linearPreconditioner: Su2LowSpeedSteadyPreset["linearPreconditioner"];
	readonly linearTolerance: number;
	readonly linearIterations: number;
	readonly flowConvection: Su2LowSpeedSteadyPreset["flowConvection"];
	readonly turbulenceConvection: Su2LowSpeedSteadyPreset["turbulenceConvection"];
	readonly slopeLimiter: Su2LowSpeedSteadyPreset["slopeLimiter"];
	readonly secondOrderFlow: boolean;
	readonly secondOrderTurbulence: boolean;
}

export interface Su2ConvergenceDefinition {
	readonly acceptance: SteadyConvergencePolicy;
	readonly monitoredFields: readonly string[];
	readonly residualMinimumLog10: number;
	readonly startIteration: number;
}

export interface Su2OutputDefinition {
	readonly files: readonly Su2OutputFile[];
	readonly screenFields: readonly ["INNER_ITER", "RMS_PRESSURE", "RMS_NU_TILDE", "LIFT", "DRAG"];
	readonly historyFields: readonly ["INNER_ITER", "RMS_RES", "AERO_COEFF"];
	readonly frequency: number;
}

export interface Su2LowSpeedConfig {
	readonly presetId: Su2LowSpeedSteadyPreset["id"];
	readonly referenceConvention: CfdReferenceConvention;
	readonly solver: Su2LowSpeedSteadyPreset["solver"];
	readonly turbulenceModel: Su2LowSpeedSteadyPreset["turbulenceModel"];
	readonly freestreamNuFactor: number;
	readonly flow: Su2FlowDefinition;
	readonly reference: Su2ReferenceDefinition;
	readonly markers: Su2MeshMarkers;
	readonly numerics: Su2NumericalDefinition;
	readonly convergence: Su2ConvergenceDefinition;
	readonly files: Su2OutputNames;
	readonly output: Su2OutputDefinition;
}

const SUPPORTED_FIELD_EXPORTS = Object.freeze(["p", "U", "nuTilda"] as const);
const SCREEN_FIELDS = Object.freeze([
	"INNER_ITER",
	"RMS_PRESSURE",
	"RMS_NU_TILDE",
	"LIFT",
	"DRAG",
] as const);
const HISTORY_FIELDS = Object.freeze(["INNER_ITER", "RMS_RES", "AERO_COEFF"] as const);
const RESIDUAL_FIELDS = Object.freeze([
	"RMS_PRESSURE", "RMS_VELOCITY-X", "RMS_VELOCITY-Y", "RMS_VELOCITY-Z", "RMS_NU_TILDE",
] as const);

function unsupported(message: string): never {
	throw new CfdError("unsupported-request", message, { backend: "su2", retryable: false });
}

function requireFinite(value: number, name: string): void {
	if (!Number.isFinite(value)) unsupported(`${name} must be finite`);
}

function requirePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) unsupported(`${name} must be finite and > 0`);
}

function formatNumber(value: number): string {
	if (!Number.isFinite(value)) unsupported("SU2 configuration contains a non-finite number");
	const rounded = Number(value.toPrecision(12));
	return Object.is(rounded, -0) ? "0" : String(rounded);
}

function tuple(values: readonly number[]): string {
	return `(${values.map(formatNumber).join(", ")})`;
}

function names(values: readonly string[]): string {
	return `(${values.join(", ")})`;
}

function validateRequest(request: CfdRequest, preset: Su2LowSpeedSteadyPreset): void {
	if (request.backend === "openfoam") unsupported("SU2 configuration cannot render an OpenFOAM request");
	if (request.preset !== preset.cfdPreset) unsupported(`SU2 preset does not support ${request.preset}`);
	if (request.physicalTimeSeconds !== undefined) {
		unsupported("low-speed-steady does not accept physicalTimeSeconds");
	}
	if (
		request.transition.ncrit !== undefined
		|| request.transition.top !== undefined
		|| request.transition.bottom !== undefined
	) {
		unsupported("low-speed-steady does not accept transition controls");
	}
	requireFinite(request.alpha, "alpha");
	if (!Number.isFinite(request.mach) || request.mach <= 0 || request.mach > preset.maximumMach) {
		unsupported(`low-speed-steady Mach must be finite, > 0, and <= ${preset.maximumMach}`);
	}
	requirePositive(request.reynolds, "reynolds");
	requirePositive(request.reference.chord, "reference.chord");
	requirePositive(request.reference.area, "reference.area");
	for (let index = 0; index < request.reference.momentCenter.length; index++) {
		requireFinite(request.reference.momentCenter[index], `reference.momentCenter[${index}]`);
	}
	if (!Number.isSafeInteger(request.iterations) || request.iterations! <= 0) {
		unsupported("iterations must be a positive safe integer");
	}
	if (request.iterations! > preset.maximumIterations) {
		unsupported(`iterations must be <= ${preset.maximumIterations}`);
	}
	if (!Number.isSafeInteger(request.output.sampleEvery) || request.output.sampleEvery <= 0) {
		unsupported("output.sampleEvery must be a positive safe integer");
	}
	for (const field of request.fieldExport.fields) {
		if (!SUPPORTED_FIELD_EXPORTS.includes(field as (typeof SUPPORTED_FIELD_EXPORTS)[number])) {
			unsupported(`fieldExport.fields contains unsupported SU2 field: ${field}`);
		}
	}
}

function convergenceDefinition(request: CfdRequest, preset: Su2LowSpeedSteadyPreset): Su2ConvergenceDefinition {
	const requested = request.convergence;
	const minimum = preset.convergence;
	for (const name of ["minimumSamples", "windowSamples"] as const) {
		if (!Number.isSafeInteger(requested[name]) || requested[name] <= 0) {
			unsupported(`convergence.${name} must be a positive safe integer`);
		}
	}
	for (const [field, value] of Object.entries(requested.residualLimits)) {
		if (!Object.hasOwn(minimum.residualLimits, field)) unsupported(`unsupported SU2 residual field: ${field}`);
		requirePositive(value, `convergence.residualLimits.${field}`);
	}
	const residualLimits: Record<string, number> = {};
	for (const [field, limit] of Object.entries(minimum.residualLimits)) {
		residualLimits[field] = Math.min(limit, requested.residualLimits[field] ?? limit);
	}
	const maximumWindowSpan = { CL: 0, CD: 0, CM: 0 };
	for (const coefficient of ["CL", "CD", "CM"] as const) {
		requirePositive(requested.maximumWindowSpan[coefficient], `convergence.maximumWindowSpan.${coefficient}`);
		maximumWindowSpan[coefficient] = Math.min(minimum.maximumWindowSpan[coefficient], requested.maximumWindowSpan[coefficient]);
	}
	return Object.freeze({
		acceptance: Object.freeze({
			minimumSamples: Math.max(minimum.minimumSamples, requested.minimumSamples),
			windowSamples: Math.max(minimum.windowSamples, requested.windowSamples),
			residualLimits: Object.freeze(residualLimits),
			maximumWindowSpan: Object.freeze(maximumWindowSpan),
		}),
		monitoredFields: RESIDUAL_FIELDS,
		residualMinimumLog10: Math.log10(Math.min(...Object.values(residualLimits))),
		// SU2's relative consecutive-change Cauchy criterion is not our absolute
		// rolling-span policy. Use the explicit budget (last iteration is ITER-1)
		// and assess all residuals and the exact force window from final output.
		startIteration: request.iterations!,
	});
}

export function createSu2LowSpeedConfig(request: CfdRequest): Su2LowSpeedConfig {
	const preset = SU2_LOW_SPEED_STEADY_PRESET;
	validateRequest(request, preset);
	const speed = request.mach * preset.referenceSpeedOfSound;
	const referenceConvention = cfdWindReferenceConvention(request.alpha);
	const velocity = Object.freeze(referenceConvention.dragDirection.map((value) => speed * value)) as readonly [number, number, number];
	const dynamicViscosity =
		(preset.referenceDensity * speed * request.reference.chord) / request.reynolds;
	requirePositive(dynamicViscosity, "derived dynamic viscosity");
	const outputFiles: Su2OutputFile[] = ["RESTART"];
	if (request.fieldExport.volume) outputFiles.push("PARAVIEW");
	if (request.fieldExport.surface) outputFiles.push("SURFACE_CSV");

	return Object.freeze({
		presetId: preset.id,
		referenceConvention,
		solver: preset.solver,
		turbulenceModel: preset.turbulenceModel,
		freestreamNuFactor: preset.freestreamNuFactor,
		flow: Object.freeze({
			density: preset.referenceDensity,
			velocity,
			dynamicViscosity,
			angleOfAttack: normalizeCfdAlpha(request.alpha),
			machNumber: request.mach,
			reynoldsNumber: request.reynolds,
		}),
		reference: Object.freeze({
			length: request.reference.chord,
			area: request.reference.area,
			momentOrigin: Object.freeze([...request.reference.momentCenter]) as readonly [number, number, number],
		}),
		markers: preset.markers,
		numerics: Object.freeze({
			gradientMethod: preset.gradientMethod,
			cflNumber: preset.cflNumber,
			cflAdaptParameters: preset.cflAdaptParameters,
			iterations: request.iterations!,
			linearSolver: preset.linearSolver,
			linearSolverInner: preset.linearSolverInner,
			linearPreconditioner: preset.linearPreconditioner,
			linearTolerance: preset.linearTolerance,
			linearIterations: preset.linearIterations,
			flowConvection: preset.flowConvection,
			turbulenceConvection: preset.turbulenceConvection,
			slopeLimiter: preset.slopeLimiter,
			secondOrderFlow: preset.secondOrderFlow,
			secondOrderTurbulence: preset.secondOrderTurbulence,
		}),
		convergence: convergenceDefinition(request, preset),
		files: preset.files,
		output: Object.freeze({
			files: Object.freeze(outputFiles),
			screenFields: SCREEN_FIELDS,
			historyFields: HISTORY_FIELDS,
			frequency: request.output.sampleEvery,
		}),
	});
}

export function renderSu2Config(config: Su2LowSpeedConfig): string {
	const { flow, reference, markers, numerics, convergence, files, output } = config;
	const lines = [
		`SOLVER= ${config.solver}`,
		`KIND_TURB_MODEL= ${config.turbulenceModel}`,
		"MATH_PROBLEM= DIRECT",
		"RESTART_SOL= NO",
		// SU2 applies compact restart filtering to SURFACE_CSV as well. Keep
		// primitive fields (Cp/y-plus) required by the owned surface contract.
		"WRT_RESTART_COMPACT= NO",
		"TIME_MARCHING= NO",
		"SYSTEM_MEASUREMENTS= SI",
		"INC_NONDIM= DIMENSIONAL",
		"INC_DENSITY_MODEL= CONSTANT",
		`INC_DENSITY_INIT= ${formatNumber(flow.density)}`,
		`INC_VELOCITY_INIT= ${tuple(flow.velocity)}`,
		"VISCOSITY_MODEL= CONSTANT_VISCOSITY",
		`MU_CONSTANT= ${formatNumber(flow.dynamicViscosity)}`,
		`FREESTREAM_NU_FACTOR= ${formatNumber(config.freestreamNuFactor)}`,
		`AOA= ${formatNumber(flow.angleOfAttack)}`,
		`REF_ORIGIN_MOMENT_X= ${formatNumber(reference.momentOrigin[0])}`,
		`REF_ORIGIN_MOMENT_Y= ${formatNumber(reference.momentOrigin[1])}`,
		`REF_ORIGIN_MOMENT_Z= ${formatNumber(reference.momentOrigin[2])}`,
		`REF_LENGTH= ${formatNumber(reference.length)}`,
		`REF_AREA= ${formatNumber(reference.area)}`,
		`MARKER_HEATFLUX= (${markers.wall}, 0)`,
		`MARKER_FAR= (${markers.farfield})`,
		`MARKER_SYM= ${names(markers.symmetry)}`,
		`MARKER_PLOTTING= (${markers.wall})`,
		`MARKER_MONITORING= (${markers.wall})`,
		`NUM_METHOD_GRAD= ${numerics.gradientMethod}`,
		`CFL_NUMBER= ${formatNumber(numerics.cflNumber)}`,
		"CFL_ADAPT= YES",
		`CFL_ADAPT_PARAM= ${tuple(numerics.cflAdaptParameters)}`,
		`ITER= ${formatNumber(numerics.iterations)}`,
		`LINEAR_SOLVER= ${numerics.linearSolver}`,
		`LINEAR_SOLVER_INNER= ${numerics.linearSolverInner}`,
		`LINEAR_SOLVER_PREC= ${numerics.linearPreconditioner}`,
		`LINEAR_SOLVER_ERROR= ${formatNumber(numerics.linearTolerance)}`,
		`LINEAR_SOLVER_ITER= ${formatNumber(numerics.linearIterations)}`,
		`CONV_NUM_METHOD_FLOW= ${numerics.flowConvection}`,
		`MUSCL_FLOW= ${numerics.secondOrderFlow ? "YES" : "NO"}`,
		`SLOPE_LIMITER_FLOW= ${numerics.slopeLimiter}`,
		"TIME_DISCRE_FLOW= EULER_IMPLICIT",
		`CONV_NUM_METHOD_TURB= ${numerics.turbulenceConvection}`,
		`MUSCL_TURB= ${numerics.secondOrderTurbulence ? "YES" : "NO"}`,
		`SLOPE_LIMITER_TURB= ${numerics.slopeLimiter}`,
		"TIME_DISCRE_TURB= EULER_IMPLICIT",
		`CONV_FIELD= ${names(convergence.monitoredFields)}`,
		`CONV_RESIDUAL_MINVAL= ${formatNumber(convergence.residualMinimumLog10)}`,
		`CONV_STARTITER= ${formatNumber(convergence.startIteration)}`,
		`MESH_FILENAME= ${files.mesh}`,
		"MESH_FORMAT= SU2",
		`SOLUTION_FILENAME= ${files.solution}`,
		`RESTART_FILENAME= ${files.restart}`,
		`VOLUME_FILENAME= ${files.volume}`,
		`SURFACE_FILENAME= ${files.surface}`,
		"TABULAR_FORMAT= CSV",
		`CONV_FILENAME= ${files.history}`,
		`OUTPUT_FILES= ${names(output.files)}`,
		"VOLUME_OUTPUT= (COORDINATES, SOLUTION, PRIMITIVE)",
		`SCREEN_OUTPUT= ${names(output.screenFields)}`,
		`HISTORY_OUTPUT= ${names(output.historyFields)}`,
		`OUTPUT_WRT_FREQ= ${formatNumber(output.frequency)}`,
		`SCREEN_WRT_FREQ_INNER= ${formatNumber(output.frequency)}`,
		// Acceptance needs every iteration; screen/field cadence must not hide
		// force oscillations between exported samples.
		"HISTORY_WRT_FREQ_INNER= 1",
	];
	return `${lines.join("\n")}\n`;
}
