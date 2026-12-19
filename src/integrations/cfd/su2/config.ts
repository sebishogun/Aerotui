import { CfdError } from "../errors";
import { resolveSteadyConvergencePolicy, type SteadyConvergencePolicy } from "../convergence";
import { cfdWindReferenceConvention, normalizeCfdAlpha } from "../reference";
import type { CfdReferenceConvention, CfdRequest } from "../types";
import {
	computeIsentropicFlowState,
	computeLangtryMenterFreestream,
	computeUnsteadyTimeControls,
	DEFAULT_TRANSITION_NCRIT,
	STANDARD_AIR_GAMMA,
	STANDARD_AIR_GAS_CONSTANT,
	type IsentropicFlowState,
	type LangtryMenterFreestream,
	type UnsteadyTimeControls,
} from "../physics/regimes";
import {
	SU2_LOW_SPEED_STEADY_PRESET,
	SU2_PRESETS_BY_ID,
	type Su22DPresetId,
	type Su2LowSpeedSteadyPreset,
	type Su2MeshMarkers,
	type Su2OutputNames,
	type Su2RegimePreset,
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
	readonly gradientMethod: Su2RegimePreset["gradientMethod"];
	readonly cflNumber: number;
	readonly cflAdaptParameters: readonly [number, number, number, number];
	readonly iterations: number;
	readonly innerIterations?: number;
	readonly linearSolver: Su2RegimePreset["linearSolver"];
	readonly linearSolverInner: Su2RegimePreset["linearSolverInner"];
	readonly linearPreconditioner: Su2RegimePreset["linearPreconditioner"];
	readonly linearTolerance: number;
	readonly linearIterations: number;
	readonly flowConvection: Su2RegimePreset["flowConvection"];
	readonly turbulenceConvection: Su2RegimePreset["turbulenceConvection"];
	readonly slopeLimiter: Su2RegimePreset["slopeLimiter"];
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
	readonly screenFields: readonly string[];
	readonly historyFields: readonly string[];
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

export interface Su2Config {
	readonly cfdPreset: Su22DPresetId;
	readonly preset: Su2RegimePreset;
	readonly presetId: Su2RegimePreset["id"];
	readonly configFilename: Su2RegimePreset["configFilename"];
	readonly referenceConvention: CfdReferenceConvention;
	readonly solver: Su2RegimePreset["solver"];
	readonly turbulenceModel: Su2RegimePreset["turbulenceModel"];
	readonly transitionModel?: Su2RegimePreset["transitionModel"];
	readonly freestreamNuFactor: number;
	readonly flow: Su2FlowDefinition;
	readonly compressible?: IsentropicFlowState;
	readonly transition?: LangtryMenterFreestream;
	readonly unsteady?: UnsteadyTimeControls;
	readonly reference: Su2ReferenceDefinition;
	readonly markers: Su2MeshMarkers;
	readonly numerics: Su2NumericalDefinition;
	readonly convergence: Su2ConvergenceDefinition;
	readonly files: Su2OutputNames;
	readonly output: Su2OutputDefinition;
}

const SUPPORTED_FIELD_EXPORTS = Object.freeze([
	"p",
	"U",
	"T",
	"nuTilda",
	"k",
	"omega",
	"gammaInt",
	"ReThetat",
] as const);
const LOW_SPEED_SCREEN_FIELDS = Object.freeze([
	"INNER_ITER",
	"RMS_PRESSURE",
	"RMS_NU_TILDE",
	"LIFT",
	"DRAG",
] as const);
const COMPRESSIBLE_SCREEN_FIELDS = Object.freeze([
	"INNER_ITER",
	"RMS_DENSITY",
	"RMS_ENERGY",
	"RMS_NU_TILDE",
	"LIFT",
	"DRAG",
] as const);
const TRANSITION_SCREEN_FIELDS = Object.freeze([
	"INNER_ITER",
	"RMS_PRESSURE",
	"RMS_TKE",
	"RMS_INTERMITTENCY",
	"LIFT",
	"DRAG",
] as const);
const UNSTEADY_SCREEN_FIELDS = Object.freeze([
	"TIME_ITER",
	"INNER_ITER",
	"RMS_PRESSURE",
	"LIFT",
	"DRAG",
] as const);

const STEADY_HISTORY_FIELDS = Object.freeze(["INNER_ITER", "RMS_RES", "AERO_COEFF"] as const);
const UNSTEADY_HISTORY_FIELDS = Object.freeze(["TIME_ITER", "RMS_RES", "AERO_COEFF"] as const);

const LOW_SPEED_RESIDUAL_FIELDS = Object.freeze([
	"RMS_PRESSURE",
	"RMS_VELOCITY-X",
	"RMS_VELOCITY-Y",
	"RMS_VELOCITY-Z",
	"RMS_NU_TILDE",
] as const);
const COMPRESSIBLE_RESIDUAL_FIELDS = Object.freeze([
	"RMS_DENSITY",
	"RMS_MOMENTUM-X",
	"RMS_MOMENTUM-Y",
	"RMS_MOMENTUM-Z",
	"RMS_ENERGY",
	"RMS_NU_TILDE",
] as const);
const TRANSITION_RESIDUAL_FIELDS = Object.freeze([
	"RMS_PRESSURE",
	"RMS_VELOCITY-X",
	"RMS_VELOCITY-Y",
	"RMS_VELOCITY-Z",
	"RMS_TKE",
	"RMS_DISSIPATION",
	"RMS_INTERMITTENCY",
	"RMS_RE_THETA_T",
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

function validateLowSpeedRequest(request: CfdRequest, preset: Su2LowSpeedSteadyPreset): void {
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
		if (!["p", "U", "nuTilda"].includes(field)) {
			unsupported(`fieldExport.fields contains unsupported SU2 field: ${field}`);
		}
	}
}

function convergenceDefinition(
	request: CfdRequest,
	preset: Pick<Su2RegimePreset, "convergence">,
	monitoredFields: readonly string[],
): Su2ConvergenceDefinition {
	// Compressible SU2 monitors continuity via density (rho) rather than pressure (p).
	// Translate the neutral default "p" criterion to "rho" so standard requests work cleanly.
	let requestedPolicy = request.convergence;
	if (
		!Object.hasOwn(preset.convergence.residualLimits, "p")
		&& Object.hasOwn(preset.convergence.residualLimits, "rho")
		&& Object.hasOwn(request.convergence.residualLimits, "p")
	) {
		const { p, ...rest } = request.convergence.residualLimits;
		requestedPolicy = Object.freeze({
			...request.convergence,
			residualLimits: Object.freeze({
				...rest,
				rho: rest.rho !== undefined ? Math.min(rest.rho, p) : p,
			}),
		});
	}
	const acceptance = resolveSteadyConvergencePolicy(requestedPolicy, preset.convergence, "su2");
	return Object.freeze({
		acceptance,
		monitoredFields,
		residualMinimumLog10: Math.log10(Math.min(...Object.values(acceptance.residualLimits))),
		// SU2's relative consecutive-change Cauchy criterion is not our absolute
		// rolling-span policy. Use the explicit budget (last iteration is ITER-1)
		// and assess all residuals and the exact force window from final output.
		startIteration: request.iterations!,
	});
}

export function createSu2LowSpeedConfig(request: CfdRequest): Su2LowSpeedConfig {
	const preset = SU2_LOW_SPEED_STEADY_PRESET;
	validateLowSpeedRequest(request, preset);
	const speed = request.mach * preset.referenceSpeedOfSound;
	const referenceConvention = cfdWindReferenceConvention(request.alpha);
	const velocity = Object.freeze(referenceConvention.dragDirection.map((value) => speed * value)) as readonly [number, number, number];
	const dynamicViscosity =
		(preset.referenceDensity * speed * request.reference.chord) / request.reynolds;
	requirePositive(dynamicViscosity, "derived dynamic viscosity");
	const outputFiles: Su2OutputFile[] = ["RESTART"];
	if (request.fieldExport.volume) outputFiles.push("PARAVIEW");
	// The SA acceptance check needs final wall y-plus even without a public surface export.
	outputFiles.push("SURFACE_CSV");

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
		convergence: convergenceDefinition(request, preset, LOW_SPEED_RESIDUAL_FIELDS),
		files: preset.files,
		output: Object.freeze({
			files: Object.freeze(outputFiles),
			screenFields: LOW_SPEED_SCREEN_FIELDS,
			historyFields: STEADY_HISTORY_FIELDS,
			frequency: request.output.sampleEvery,
		}),
	});
}

export function createSu2Config(request: CfdRequest): Su2Config {
	if (request.backend === "openfoam") unsupported("SU2 configuration cannot render an OpenFOAM request");
	if (request.preset === "scale-resolving-3d") {
		unsupported("SU2 preset does not support scale-resolving-3d");
	}
	const preset = SU2_PRESETS_BY_ID[request.preset];
	if (!preset) unsupported(`SU2 preset does not support ${request.preset}`);

	if (request.preset === "low-speed-steady") {
		const lowSpeed = createSu2LowSpeedConfig(request);
		return Object.freeze({
			...lowSpeed,
			cfdPreset: "low-speed-steady" as const,
			preset,
			configFilename: preset.configFilename,
		});
	}

	if (request.preset !== "unsteady-separated" && request.physicalTimeSeconds !== undefined) {
		unsupported(`${request.preset} does not accept physicalTimeSeconds`);
	}
	if (request.preset === "low-re-transition") {
		if (request.transition.top !== undefined || request.transition.bottom !== undefined) {
			unsupported("low-re-transition predicts natural transition from ncrit/Tu and does not support fixed top/bottom trip overrides");
		}
	} else if (
		request.transition.ncrit !== undefined
		|| request.transition.top !== undefined
		|| request.transition.bottom !== undefined
	) {
		unsupported(`${request.preset} does not accept transition controls`);
	}
	requireFinite(request.alpha, "alpha");
	const minMach = preset.minimumMach;
	if (
		!Number.isFinite(request.mach)
		|| (minMach === 0 ? request.mach <= 0 : request.mach < minMach)
		|| request.mach > preset.maximumMach
	) {
		const bound = minMach === 0 ? `> 0, and <= ${preset.maximumMach}` : `between ${minMach} and ${preset.maximumMach}`;
		unsupported(`${request.preset} Mach must be finite, ${bound}`);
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

	const referenceConvention = cfdWindReferenceConvention(request.alpha);
	let density = preset.referenceDensity;
	let speed = request.mach * preset.referenceSpeedOfSound;
	let dynamicViscosity = (density * speed * request.reference.chord) / request.reynolds;
	let compressible: IsentropicFlowState | undefined;
	let transition: LangtryMenterFreestream | undefined;
	let unsteady: UnsteadyTimeControls | undefined;

	if (request.preset === "compressible-steady") {
		compressible = computeIsentropicFlowState(request.mach, request.reynolds, request.reference.chord);
		density = compressible.density;
		speed = compressible.speed;
		dynamicViscosity = compressible.dynamicViscosity;
	}
	requirePositive(dynamicViscosity, "derived dynamic viscosity");

	if (request.preset === "low-re-transition") {
		const ncrit = request.transition.ncrit ?? DEFAULT_TRANSITION_NCRIT;
		transition = computeLangtryMenterFreestream(speed, dynamicViscosity / density, ncrit);
	}
	if (request.preset === "unsteady-separated") {
		unsteady = computeUnsteadyTimeControls(
			speed,
			request.reference.chord,
			request.iterations!,
			request.physicalTimeSeconds,
		);
	}

	const velocity = Object.freeze(
		referenceConvention.dragDirection.map((value) => speed * value),
	) as readonly [number, number, number];
	const outputFiles: Su2OutputFile[] = ["RESTART"];
	if (request.fieldExport.volume) outputFiles.push("PARAVIEW");
	outputFiles.push("SURFACE_CSV");

	const monitoredFields =
		request.preset === "compressible-steady"
			? COMPRESSIBLE_RESIDUAL_FIELDS
			: request.preset === "low-re-transition"
				? TRANSITION_RESIDUAL_FIELDS
				: LOW_SPEED_RESIDUAL_FIELDS;
	const screenFields =
		request.preset === "compressible-steady"
			? COMPRESSIBLE_SCREEN_FIELDS
			: request.preset === "low-re-transition"
				? TRANSITION_SCREEN_FIELDS
				: UNSTEADY_SCREEN_FIELDS;
	const historyFields =
		request.preset === "unsteady-separated" ? UNSTEADY_HISTORY_FIELDS : STEADY_HISTORY_FIELDS;

	return Object.freeze({
		cfdPreset: request.preset,
		preset,
		presetId: preset.id,
		configFilename: preset.configFilename,
		referenceConvention,
		solver: preset.solver,
		turbulenceModel: preset.turbulenceModel,
		...(preset.transitionModel ? { transitionModel: preset.transitionModel } : {}),
		freestreamNuFactor: preset.freestreamNuFactor,
		flow: Object.freeze({
			density,
			velocity,
			dynamicViscosity,
			angleOfAttack: normalizeCfdAlpha(request.alpha),
			machNumber: request.mach,
			reynoldsNumber: request.reynolds,
		}),
		...(compressible ? { compressible } : {}),
		...(transition ? { transition } : {}),
		...(unsteady ? { unsteady } : {}),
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
			...(preset.innerIterations ? { innerIterations: preset.innerIterations } : {}),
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
		convergence: convergenceDefinition(request, preset, monitoredFields),
		files: preset.files,
		output: Object.freeze({
			files: Object.freeze(outputFiles),
			screenFields,
			historyFields,
			frequency: request.output.sampleEvery,
		}),
	});
}

export function renderSu2Config(config: Su2LowSpeedConfig | Su2Config): string {
	const { flow, reference, markers, numerics, convergence, files, output } = config;
	const isCompressible = "compressible" in config && config.compressible !== undefined;
	const transition = "transition" in config ? config.transition : undefined;
	const unsteady = "unsteady" in config ? config.unsteady : undefined;

	if (!isCompressible && !transition && !unsteady) {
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

	const lines: string[] = [
		`SOLVER= ${config.solver}`,
		`KIND_TURB_MODEL= ${config.turbulenceModel}`,
		...(transition && "transitionModel" in config && config.transitionModel
			? [`KIND_TRANS_MODEL= ${config.transitionModel}`]
			: []),
		"MATH_PROBLEM= DIRECT",
		"RESTART_SOL= NO",
		"WRT_RESTART_COMPACT= NO",
		...(unsteady
			? [
				"TIME_DOMAIN= YES",
				"TIME_MARCHING= DUAL_TIME_STEPPING-2ND_ORDER",
				`TIME_STEP= ${formatNumber(unsteady.deltaT)}`,
				`MAX_TIME= ${formatNumber(unsteady.physicalTimeSeconds)}`,
				`TIME_ITER= ${formatNumber(unsteady.timeSteps)}`,
				`INNER_ITER= ${formatNumber(numerics.innerIterations ?? 30)}`,
			]
			: ["TIME_MARCHING= NO"]),
		"SYSTEM_MEASUREMENTS= SI",
		...(isCompressible
			? [
				"GAS_MODEL= STANDARD_AIR",
				`GAMMA_VALUE= ${formatNumber(STANDARD_AIR_GAMMA)}`,
				`GAS_CONSTANT= ${formatNumber(STANDARD_AIR_GAS_CONSTANT)}`,
				`MACH_NUMBER= ${formatNumber(flow.machNumber)}`,
				`AOA= ${formatNumber(flow.angleOfAttack)}`,
				`FREESTREAM_TEMPERATURE= ${formatNumber(config.compressible!.temperature)}`,
				`FREESTREAM_PRESSURE= ${formatNumber(config.compressible!.pressure)}`,
				`REYNOLDS_NUMBER= ${formatNumber(flow.reynoldsNumber)}`,
				`REYNOLDS_LENGTH= ${formatNumber(reference.length)}`,
				"VISCOSITY_MODEL= CONSTANT_VISCOSITY",
				`MU_CONSTANT= ${formatNumber(flow.dynamicViscosity)}`,
				`FREESTREAM_NU_FACTOR= ${formatNumber(config.freestreamNuFactor)}`,
			]
			: [
				"INC_NONDIM= DIMENSIONAL",
				"INC_DENSITY_MODEL= CONSTANT",
				`INC_DENSITY_INIT= ${formatNumber(flow.density)}`,
				`INC_VELOCITY_INIT= ${tuple(flow.velocity)}`,
				"VISCOSITY_MODEL= CONSTANT_VISCOSITY",
				`MU_CONSTANT= ${formatNumber(flow.dynamicViscosity)}`,
				...(transition
					? [
						`FREESTREAM_TURBULENCEINTENSITY= ${formatNumber(transition.turbulenceIntensity)}`,
						`FREESTREAM_TURB2LAMVISCRATIO= ${formatNumber(transition.viscosityRatio)}`,
					]
					: [`FREESTREAM_NU_FACTOR= ${formatNumber(config.freestreamNuFactor)}`]),
				`AOA= ${formatNumber(flow.angleOfAttack)}`,
			]),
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
		...(unsteady ? [] : [`ITER= ${formatNumber(numerics.iterations)}`]),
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
		unsteady ? "HISTORY_WRT_FREQ_TIME= 1" : "HISTORY_WRT_FREQ_INNER= 1",
	];
	return `${lines.join("\n")}\n`;
}
