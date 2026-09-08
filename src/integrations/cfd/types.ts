import { randomUUID } from "node:crypto";
import type { CfdConvergenceEvidence, SteadyConvergencePolicy } from "./convergence";
import { CfdError } from "./errors";
import { canonicalizeCfdGeometry } from "./geometry";
import { getCfdMeshParameters } from "./mesh/types";
import { evaluateCfdWallResolution, type CfdWallResolutionEvidence, type CfdWallResolutionPolicy } from "./wall-resolution";

export const CFD_BACKEND_IDS = ["openfoam", "su2"] as const;
export const CFD_BACKEND_PREFERENCES = ["auto", ...CFD_BACKEND_IDS] as const;
export const CFD_PRESET_IDS = [
	"low-speed-steady",
	"low-re-transition",
	"compressible-steady",
	"unsteady-separated",
	"scale-resolving-3d",
] as const;
export const CFD_MESH_PRESET_IDS = ["coarse", "medium", "fine"] as const;
export const CFD_PROCESS_STATUSES = [
	"completed",
	"cancelled",
	"timed-out",
	"diverged",
	"failed",
] as const;
export const CFD_SUPPORT_STATES = ["qualified", "diagnostic-only", "unsupported"] as const;

export type CfdBackendId = (typeof CFD_BACKEND_IDS)[number];
export type CfdBackendPreference = (typeof CFD_BACKEND_PREFERENCES)[number];
export type CfdPresetId = (typeof CFD_PRESET_IDS)[number];
export type CfdMeshPresetId = (typeof CFD_MESH_PRESET_IDS)[number];
export type CfdProcessStatus = (typeof CFD_PROCESS_STATUSES)[number];
export type CfdSupportState = (typeof CFD_SUPPORT_STATES)[number];
export type CfdDistributionFamily = "foundation" | "opencfd" | "su2" | "unknown";

export interface CfdGeometryInput {
	readonly name: string;
	readonly x: ArrayLike<number>;
	readonly y: ArrayLike<number>;
}

export interface CfdGeometrySnapshot {
	readonly name: string;
	readonly id: string;
	readonly digest: string;
	/** Defensive coordinate copies. Capture each column once before a hot loop. */
	readonly x: Float64Array;
	readonly y: Float64Array;
}

export interface CfdReferenceValues {
	/** Physical chord in metres. */
	readonly chord: number;
	/** Physical area in m²; defaults to physical section span times chord. */
	readonly area: number;
	/** Physical coordinates in metres. */
	readonly momentCenter: readonly [number, number, number];
}

export interface CfdOutputPolicy {
	/** Field/screen cadence; owned steady backends always write every convergence iteration. */
	readonly sampleEvery: number;
	/** Returned history bound; owned steady backends retain the dense tail, validating the full history. */
	readonly maximumSamples: number;
}

export interface CfdTransitionInputs {
	readonly ncrit?: number;
	readonly top?: number;
	readonly bottom?: number;
}

export interface CfdRetentionPolicy {
	readonly retainCase: boolean;
	readonly maximumAgeMs: number;
}

export interface CfdFieldExportPolicy {
	readonly surface: boolean;
	readonly volume: boolean;
	readonly fields: readonly string[];
}

export interface CfdRequestInput {
	readonly geometry: CfdGeometryInput;
	readonly alpha: number;
	readonly reynolds: number;
	readonly mach: number;
	readonly chord?: number;
	readonly reference?: Partial<CfdReferenceValues>;
	readonly preset: CfdPresetId;
	readonly mesh: CfdMeshPresetId;
	readonly backend: CfdBackendPreference;
	readonly iterations?: number;
	readonly physicalTimeSeconds?: number;
	readonly convergence?: SteadyConvergencePolicy;
	readonly output?: Partial<CfdOutputPolicy>;
	readonly transition?: CfdTransitionInputs;
	readonly retention?: Partial<CfdRetentionPolicy>;
	readonly fieldExport?: Partial<CfdFieldExportPolicy>;
	readonly signal?: AbortSignal;
}

export interface CfdRequest {
	readonly id: string;
	readonly geometry: CfdGeometrySnapshot;
	readonly alpha: number;
	readonly reynolds: number;
	readonly mach: number;
	readonly chord: number;
	readonly reference: CfdReferenceValues;
	readonly preset: CfdPresetId;
	readonly mesh: CfdMeshPresetId;
	readonly backend: CfdBackendPreference;
	readonly iterations?: number;
	readonly physicalTimeSeconds?: number;
	readonly convergence: SteadyConvergencePolicy;
	readonly output: CfdOutputPolicy;
	readonly transition: CfdTransitionInputs;
	readonly retention: CfdRetentionPolicy;
	readonly fieldExport: CfdFieldExportPolicy;
	readonly signal: AbortSignal;
}

const DEFAULT_CONVERGENCE: SteadyConvergencePolicy = Object.freeze({
	minimumSamples: 100,
	windowSamples: 100,
	residualLimits: Object.freeze({ p: 1e-5, U: 1e-5 }),
	maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
});

function invalidRequest(message: string): never {
	throw new CfdError("unsupported-request", message, { retryable: false });
}

function requireFinite(value: number, name: string): void {
	if (!Number.isFinite(value)) invalidRequest(`${name} must be finite`);
}

function requireFinitePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) invalidRequest(`${name} must be finite and > 0`);
}

function requirePositiveInteger(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value <= 0) invalidRequest(`${name} must be a positive integer`);
}

function includes<T>(values: readonly T[], value: unknown): value is T {
	return values.includes(value as T);
}

function copyConvergencePolicy(policy: SteadyConvergencePolicy | undefined): SteadyConvergencePolicy {
	const source = policy ?? DEFAULT_CONVERGENCE;
	requirePositiveInteger(source.minimumSamples, "convergence.minimumSamples");
	requirePositiveInteger(source.windowSamples, "convergence.windowSamples");
	const residualLimits: Record<string, number> = {};
	for (const field in source.residualLimits) {
		requireFinitePositive(source.residualLimits[field], `convergence.residualLimits.${field}`);
		residualLimits[field] = source.residualLimits[field];
	}
	if (Object.keys(residualLimits).length === 0) invalidRequest("convergence requires residual limits");
	for (const coefficient of ["CL", "CD", "CM"] as const) {
		requireFinitePositive(
			source.maximumWindowSpan[coefficient],
			`convergence.maximumWindowSpan.${coefficient}`,
		);
	}
	return Object.freeze({
		minimumSamples: source.minimumSamples,
		windowSamples: source.windowSamples,
		residualLimits: Object.freeze(residualLimits),
		maximumWindowSpan: Object.freeze({ ...source.maximumWindowSpan }),
	});
}

export function createCfdRequest(input: CfdRequestInput): CfdRequest {
	if (!includes(CFD_PRESET_IDS, input.preset)) invalidRequest(`unknown CFD preset: ${input.preset}`);
	if (!includes(CFD_MESH_PRESET_IDS, input.mesh)) invalidRequest(`unknown CFD mesh preset: ${input.mesh}`);
	if (!includes(CFD_BACKEND_PREFERENCES, input.backend)) {
		invalidRequest(`unknown CFD backend preference: ${input.backend}`);
	}
	requireFinite(input.alpha, "alpha");
	requireFinitePositive(input.reynolds, "reynolds");
	if (!Number.isFinite(input.mach) || input.mach < 0) invalidRequest("mach must be finite and >= 0");
	const chord = input.chord ?? input.reference?.chord ?? 1;
	requireFinitePositive(chord, "chord");
	if (input.chord !== undefined && input.reference?.chord !== undefined && input.chord !== input.reference.chord) {
		invalidRequest("chord and reference.chord must agree when both are supplied");
	}
	const parameters = getCfdMeshParameters(input.mesh, chord);
	const area = input.reference?.area ?? parameters.span * chord;
	requireFinitePositive(area, "reference.area");
	const center = input.reference?.momentCenter ?? ([0.25 * chord, 0, 0] as const);
	if (center.length !== 3) invalidRequest("reference.momentCenter must have three coordinates");
	for (let i = 0; i < 3; i++) requireFinite(center[i], `reference.momentCenter[${i}]`);

	const iterations = input.iterations ?? 2000;
	requirePositiveInteger(iterations, "iterations");
	if (input.physicalTimeSeconds !== undefined) {
		requireFinitePositive(input.physicalTimeSeconds, "physicalTimeSeconds");
	}

	const output = {
		sampleEvery: input.output?.sampleEvery ?? 1,
		maximumSamples: input.output?.maximumSamples ?? 100_000,
	};
	requirePositiveInteger(output.sampleEvery, "output.sampleEvery");
	requirePositiveInteger(output.maximumSamples, "output.maximumSamples");

	const transition = { ...input.transition };
	if (transition.ncrit !== undefined) requireFinitePositive(transition.ncrit, "transition.ncrit");
	for (const side of ["top", "bottom"] as const) {
		const value = transition[side];
		if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
			invalidRequest(`transition.${side} must be finite and between 0 and 1`);
		}
	}

	const retention = {
		retainCase: input.retention?.retainCase ?? true,
		maximumAgeMs: input.retention?.maximumAgeMs ?? 7 * 24 * 60 * 60 * 1000,
	};
	requireFinitePositive(retention.maximumAgeMs, "retention.maximumAgeMs");
	const fieldExport = {
		surface: input.fieldExport?.surface ?? true,
		volume: input.fieldExport?.volume ?? false,
		fields: Object.freeze([...(input.fieldExport?.fields ?? ["p", "U"])]),
	};

	const reference: CfdReferenceValues = Object.freeze({
		chord,
		area,
		momentCenter: Object.freeze([center[0], center[1], center[2]]) as readonly [
			number,
			number,
			number,
		],
	});
	return Object.freeze({
		id: randomUUID(),
		geometry: canonicalizeCfdGeometry(input.geometry),
		alpha: input.alpha,
		reynolds: input.reynolds,
		mach: input.mach,
		chord,
		reference,
		preset: input.preset,
		mesh: input.mesh,
		backend: input.backend,
		iterations,
		physicalTimeSeconds: input.physicalTimeSeconds,
		convergence: copyConvergencePolicy(input.convergence),
		output: Object.freeze(output),
		transition: Object.freeze(transition),
		retention: Object.freeze(retention),
		fieldExport: Object.freeze(fieldExport),
		signal: input.signal ?? new AbortController().signal,
	});
}

export interface CfdCoefficientHistory {
	readonly sample: Float64Array;
	readonly CL: Float64Array;
	readonly CD: Float64Array;
	readonly CM: Float64Array;
}

export interface CfdResidualHistory {
	readonly sample: Float64Array;
	readonly fields: Readonly<Record<string, Float64Array>>;
}

export interface CfdMeshMetadata {
	readonly cellCount: number;
	readonly dimensionality: "2d" | "3d";
	readonly generator: string;
	readonly digest: string;
	/** Physical geometry chord, extrusion span and nominal first-cell height, in metres. */
	readonly physicalChord?: number;
	readonly span?: number;
	readonly firstCellHeight?: number;
	readonly minimumQuality?: number;
	readonly maximumSkewness?: number;
	readonly maximumNonOrthogonality?: number;
}

export interface CfdYPlusMetadata {
	readonly minimum: number;
	readonly maximum: number;
	readonly average: number;
}

export interface CfdReferenceConvention {
	readonly coordinates: string;
	readonly dragDirection: readonly [number, number, number];
	readonly liftDirection: readonly [number, number, number];
	readonly pitchAxis: readonly [number, number, number];
	readonly coefficientSigns: Readonly<{ CL: number; CD: number; CM: number }>;
}

export interface CfdModelProvenance {
	readonly physicalModel: string;
	readonly numericalModel: string;
	readonly turbulenceModel: string;
	readonly transitionModel?: string;
	readonly wallTreatment?: string;
	readonly wallResolution?: CfdWallResolutionPolicy;
	readonly solverFamily: string;
	readonly spatialOrder: number;
	readonly referenceConvention: CfdReferenceConvention;
	readonly convergence: SteadyConvergencePolicy;
}

export interface CfdArtifactDescriptor {
	readonly kind: "surface" | "volume" | "restart" | "log" | "case";
	readonly path: string;
	readonly format: string;
	readonly bytes?: number;
	readonly sha256?: string;
}

export interface CfdProvenance {
	readonly aerotuiVersion: string;
	readonly aerotuiCommit: string;
	readonly backend: CfdBackendId;
	readonly backendFamily: CfdDistributionFamily;
	readonly backendVersion: string;
	readonly executable: string;
	readonly preset: CfdPresetId;
	readonly schemaVersion: number;
	readonly physicalContract: string;
	readonly model?: CfdModelProvenance;
	readonly configDigest: string;
	readonly geometryDigest: string;
	readonly meshDigest: string;
	readonly meshGenerator: string;
	readonly conditions: Readonly<{
		alpha: number;
		reynolds: number;
		mach: number;
		actualMach?: number;
	}>;
	readonly reference: CfdReferenceValues;
	readonly platform: string;
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly command: readonly string[];
	readonly exitCode: number | null;
	readonly exitSignal: NodeJS.Signals | null;
	readonly supportManifestRevision: string;
}

export interface CfdResult {
	readonly requestId: string;
	readonly backend: CfdBackendId;
	readonly status: CfdProcessStatus;
	readonly convergence: CfdConvergenceEvidence;
	readonly support: CfdSupportState;
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
	readonly topTransition: number;
	readonly bottomTransition: number;
	readonly coefficientHistory: CfdCoefficientHistory;
	readonly residualHistory: CfdResidualHistory;
	readonly mesh?: CfdMeshMetadata;
	readonly yPlus?: CfdYPlusMetadata;
	readonly wallResolution: CfdWallResolutionEvidence;
	readonly artifacts: readonly CfdArtifactDescriptor[];
	readonly provenance: CfdProvenance;
}

export interface CfdResultInput
	extends Omit<
		CfdResult,
		| "topTransition"
		| "bottomTransition"
		| "coefficientHistory"
		| "residualHistory"
		| "artifacts"
		| "wallResolution"
	> {
	readonly topTransition?: number;
	readonly bottomTransition?: number;
	readonly coefficientHistory?: CfdCoefficientHistory;
	readonly residualHistory?: CfdResidualHistory;
	readonly artifacts?: readonly CfdArtifactDescriptor[];
}

function malformed(message: string, backend?: CfdBackendId): never {
	throw new CfdError("malformed-output", message, { backend, retryable: false });
}

function validateFiniteOutput(value: number, name: string, backend?: CfdBackendId): void {
	if (!Number.isFinite(value)) malformed(`${name} must be finite`, backend);
}

function validateHistory(history: CfdCoefficientHistory, backend: CfdBackendId): void {
	const count = history.sample.length;
	if (history.CL.length !== count || history.CD.length !== count || history.CM.length !== count) {
		malformed("coefficient history columns must have equal lengths", backend);
	}
	for (let i = 0; i < count; i++) {
		validateFiniteOutput(history.sample[i], `coefficientHistory.sample[${i}]`, backend);
		validateFiniteOutput(history.CL[i], `coefficientHistory.CL[${i}]`, backend);
		validateFiniteOutput(history.CD[i], `coefficientHistory.CD[${i}]`, backend);
		validateFiniteOutput(history.CM[i], `coefficientHistory.CM[${i}]`, backend);
	}
}

function validateTransition(value: number, name: string, backend: CfdBackendId): void {
	if (Number.isNaN(value)) return;
	if (!Number.isFinite(value) || value < 0 || value > 1) {
		malformed(`${name} must be NaN or finite and between 0 and 1`, backend);
	}
}

function emptyCoefficientHistory(): CfdCoefficientHistory {
	return Object.freeze({
		sample: new Float64Array(),
		CL: new Float64Array(),
		CD: new Float64Array(),
		CM: new Float64Array(),
	});
}

function emptyResidualHistory(): CfdResidualHistory {
	return Object.freeze({ sample: new Float64Array(), fields: Object.freeze({}) });
}

export function createCfdResult(input: CfdResultInput): CfdResult {
	for (const [name, value] of [
		["CL", input.CL],
		["CD", input.CD],
		["CM", input.CM],
	] as const) {
		validateFiniteOutput(value, name, input.backend);
	}
	const topTransition = input.topTransition ?? Number.NaN;
	const bottomTransition = input.bottomTransition ?? Number.NaN;
	validateTransition(topTransition, "topTransition", input.backend);
	validateTransition(bottomTransition, "bottomTransition", input.backend);

	const coefficientHistory = input.coefficientHistory ?? emptyCoefficientHistory();
	validateHistory(coefficientHistory, input.backend);
	const residualHistory = input.residualHistory ?? emptyResidualHistory();
	for (let i = 0; i < residualHistory.sample.length; i++) {
		validateFiniteOutput(residualHistory.sample[i], `residualHistory.sample[${i}]`, input.backend);
	}
	for (const field in residualHistory.fields) {
		const values = residualHistory.fields[field];
		if (values.length !== residualHistory.sample.length) {
			malformed(`residual history column ${field} has the wrong length`, input.backend);
		}
		for (let i = 0; i < values.length; i++) {
			validateFiniteOutput(values[i], `residualHistory.${field}[${i}]`, input.backend);
		}
	}
	for (const field in input.convergence.residuals) {
		validateFiniteOutput(input.convergence.residuals[field], `convergence.residuals.${field}`, input.backend);
	}
	const residualWindow = input.convergence.residualWindow;
	if (residualWindow) {
		if (!Number.isSafeInteger(residualWindow.samples) || residualWindow.samples < 0
			|| !Number.isSafeInteger(residualWindow.requiredSamples) || residualWindow.requiredSamples < 1
			|| residualWindow.samples > residualWindow.requiredSamples) malformed("invalid residual window sample counts", input.backend);
		for (const name of ["firstIteration", "lastIteration"] as const) {
			const value = residualWindow[name];
			if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) malformed(`residualWindow.${name} must be a non-negative safe integer`, input.backend);
		}
		for (const name of ["maxima", "limits"] as const) {
			for (const [field, value] of Object.entries(residualWindow[name])) {
				validateFiniteOutput(value, `residualWindow.${name}.${field}`, input.backend);
				if (value < 0 || (name === "limits" && value === 0)) malformed(`invalid residualWindow.${name}.${field}`, input.backend);
			}
		}
	}
	for (const coefficient of ["CL", "CD", "CM"] as const) {
		validateFiniteOutput(
			input.convergence.windowSpan[coefficient],
			`convergence.windowSpan.${coefficient}`,
			input.backend,
		);
	}

	const wallResolution = evaluateCfdWallResolution(input.provenance, input.yPlus);
	return Object.freeze({
		...input,
		support: input.support === "qualified" && wallResolution.state === "failed" ? "diagnostic-only" : input.support,
		wallResolution,
		yPlus: input.yPlus ? Object.freeze({ ...input.yPlus }) : undefined,
		topTransition,
		bottomTransition,
		coefficientHistory,
		residualHistory,
		artifacts: Object.freeze([...(input.artifacts ?? [])]),
		provenance: Object.freeze({
			...input.provenance,
			...(input.provenance.model
				? {
						model: Object.freeze({
							...input.provenance.model,
							...(input.provenance.model.wallResolution ? {
								wallResolution: Object.freeze({ ...input.provenance.model.wallResolution }),
							} : {}),
							referenceConvention: Object.freeze({
								...input.provenance.model.referenceConvention,
								dragDirection: Object.freeze([
									...input.provenance.model.referenceConvention.dragDirection,
								]) as readonly [number, number, number],
								liftDirection: Object.freeze([
									...input.provenance.model.referenceConvention.liftDirection,
								]) as readonly [number, number, number],
								pitchAxis: Object.freeze([
									...input.provenance.model.referenceConvention.pitchAxis,
								]) as readonly [number, number, number],
								coefficientSigns: Object.freeze({
									...input.provenance.model.referenceConvention.coefficientSigns,
								}),
							}),
							convergence: Object.freeze({
								...input.provenance.model.convergence,
								residualLimits: Object.freeze({
									...input.provenance.model.convergence.residualLimits,
								}),
								maximumWindowSpan: Object.freeze({
									...input.provenance.model.convergence.maximumWindowSpan,
								}),
							}),
						}),
					}
				: {}),
			conditions: Object.freeze({ ...input.provenance.conditions }),
			reference: Object.freeze({ ...input.provenance.reference }),
			command: Object.freeze([...input.provenance.command]),
		}),
	});
}

export interface CfdJsonResult
	extends Omit<CfdResult, "topTransition" | "bottomTransition" | "coefficientHistory" | "residualHistory"> {
	readonly topTransition: number | null;
	readonly bottomTransition: number | null;
	readonly coefficientHistory: {
		readonly sample: number[];
		readonly CL: number[];
		readonly CD: number[];
		readonly CM: number[];
	};
	readonly residualHistory: {
		readonly sample: number[];
		readonly fields: Readonly<Record<string, number[]>>;
	};
}

export interface CfdJsonSummary extends Omit<CfdJsonResult, "coefficientHistory" | "residualHistory"> {
	readonly historySamples: Readonly<{ coefficient: number; residual: number }>;
}

/** Shared metadata projection; histories and field contents never enter command summaries. */
function cfdJsonMetadata(result: CfdResult): Omit<CfdJsonResult, "coefficientHistory" | "residualHistory"> {
	const { coefficientHistory, residualHistory, ...metadata } = result;
	return { ...metadata, topTransition: Number.isNaN(result.topTransition) ? null : result.topTransition,
		bottomTransition: Number.isNaN(result.bottomTransition) ? null : result.bottomTransition };
}

export function toCfdJsonSummary(result: CfdResult): CfdJsonSummary {
	result = createCfdResult(result);
	return { ...cfdJsonMetadata(result), historySamples: {
		coefficient: result.coefficientHistory.sample.length, residual: result.residualHistory.sample.length,
	} };
}

export function toCfdJsonResult(result: CfdResult): CfdJsonResult {
	result = createCfdResult(result);
	const fields: Record<string, number[]> = {};
	for (const field in result.residualHistory.fields) {
		fields[field] = Array.from(result.residualHistory.fields[field]);
	}
	return {
		...cfdJsonMetadata(result),
		coefficientHistory: {
			sample: Array.from(result.coefficientHistory.sample),
			CL: Array.from(result.coefficientHistory.CL),
			CD: Array.from(result.coefficientHistory.CD),
			CM: Array.from(result.coefficientHistory.CM),
		},
		residualHistory: {
			sample: Array.from(result.residualHistory.sample),
			fields,
		},
	};
}
