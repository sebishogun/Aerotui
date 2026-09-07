import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdEventSink,
} from "./backend";
import type { CfdConvergenceEvidence } from "./convergence";
import { CfdError } from "./errors";
import {
	CFD_BACKEND_PREFERENCE_BY_PRESET,
	getCfdBackend,
	getOpenFOAMTutorialBackend,
	listCfdBackends,
	registerBuiltInCfdBackends,
} from "./registry";
import {
	CFD_BACKEND_IDS,
	createCfdRequest,
	createCfdResult,
	type CfdBackendId,
	type CfdRequest,
	type CfdRequestInput,
	type CfdResult,
	type CfdSupportState,
} from "./types";

export type CfdSupportReports = Readonly<Partial<Record<CfdBackendId, CfdCapabilityReport>>>;

export interface InspectCfdSupportOptions {
	readonly backends?: readonly CfdBackendId[];
	readonly signal?: AbortSignal;
}

export interface SelectedCfdBackend {
	readonly backend: CfdBackend;
	readonly capability: CfdCapabilityReport;
}

export interface CfdCoefficientReference {
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
}

export interface CfdCoefficientError {
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
}

export interface CfdComparisonRun {
	readonly backend: CfdBackendId;
	readonly result: CfdResult;
	readonly convergence: CfdConvergenceEvidence["state"];
	readonly support: CfdSupportState;
	readonly runtimeMs: number;
	readonly cellCount: number | null;
	readonly referenceError?: CfdCoefficientError;
	readonly model: string;
	readonly mesh: string;
}

export interface CfdComparisonDelta {
	readonly baseline: CfdBackendId;
	readonly candidate: CfdBackendId;
	readonly coefficients: CfdCoefficientError;
	readonly convergence: Readonly<{
		baseline: CfdConvergenceEvidence["state"];
		candidate: CfdConvergenceEvidence["state"];
	}>;
	readonly support: Readonly<{ baseline: CfdSupportState; candidate: CfdSupportState }>;
	readonly runtimeMs: Readonly<{ baseline: number; candidate: number }>;
	readonly cellCount: Readonly<{ baseline: number | null; candidate: number | null }>;
	readonly referenceError?: Readonly<{
		baseline: CfdCoefficientError;
		candidate: CfdCoefficientError;
	}>;
	readonly models: Readonly<{ baseline: string; candidate: string }>;
	readonly meshes: Readonly<{ baseline: string; candidate: string }>;
}

export interface CfdComparison {
	readonly request: CfdRequest;
	readonly runs: readonly CfdComparisonRun[];
	readonly deltas: readonly CfdComparisonDelta[];
}

export interface RunCfdOptions {
	/** Observe the actual immutable request before probing or executing. */
	readonly onRequest?: (request: CfdRequest) => void;
	readonly emit?: CfdEventSink;
}

export interface CompareCfdOptions extends RunCfdOptions {
	readonly backends?: readonly CfdBackendId[];
	readonly reference?: CfdCoefficientReference;
	/** Monotonic clock seam for deterministic runtime tests. */
	readonly clock?: () => number;
}

function cancellation(backend?: CfdBackendId): never {
	throw new CfdError("cancellation", "CFD request was cancelled", {
		backend,
		retryable: false,
	});
}

function requireActive(signal: AbortSignal, backend?: CfdBackendId): void {
	if (signal.aborted) cancellation(backend);
}

function unsupported(backend: CfdBackendId, message: string): never {
	throw new CfdError("unsupported-request", message, { backend, retryable: false });
}

function reportReason(capability: CfdCapabilityReport): string {
	return (
		capability.unsupportedReasons[0]
		?? (capability.detected
			? `${capability.backend} is not available for this request`
			: `${capability.backend} is not installed`)
	);
}

function capabilityUsable(capability: CfdCapabilityReport, backend: CfdBackendId): boolean {
	return (
		capability.backend === backend
		&& capability.detected
		&& capability.available
		&& capability.support !== "unsupported"
	);
}

async function probeBackend(backend: CfdBackend, signal?: AbortSignal): Promise<CfdCapabilityReport> {
	try {
		return await backend.probe(signal);
	} catch (error) {
		if (error instanceof CfdError) throw error;
		throw new CfdError("launch-failure", `${backend.displayName} capability probe failed`, {
			backend: backend.id,
			cause: error,
		});
	}
}

function resolveRequestedBackends(ids: readonly CfdBackendId[] | undefined): readonly CfdBackend[] {
	if (!ids) return listCfdBackends();
	const ordered: CfdBackend[] = [];
	for (const id of CFD_BACKEND_IDS) {
		if (ids.includes(id)) ordered.push(getCfdBackend(id));
	}
	return ordered;
}

async function probeBackends(
	backends: readonly CfdBackend[],
	signal?: AbortSignal,
): Promise<CfdSupportReports> {
	const capabilities = await Promise.all(backends.map((backend) => probeBackend(backend, signal)));
	const reports: Partial<Record<CfdBackendId, CfdCapabilityReport>> = {};
	for (let i = 0; i < backends.length; i++) reports[backends[i].id] = capabilities[i];
	return Object.freeze(reports);
}

export function inspectCfdSupport(
	options: InspectCfdSupportOptions = {},
): Promise<CfdSupportReports> {
	registerBuiltInCfdBackends();
	return probeBackends(resolveRequestedBackends(options.backends), options.signal);
}

function emitValidation(emit: CfdEventSink | undefined, backend: CfdBackend): void {
	emit?.({
		phase: "validating",
		backend: backend.id,
		message: `Validating ${backend.displayName} support`,
	});
}

function validateExplicitSelection(
	request: CfdRequest,
	backend: CfdBackend,
	capability: CfdCapabilityReport,
	emit?: CfdEventSink,
): void {
	if (!capabilityUsable(capability, backend.id)) unsupported(backend.id, reportReason(capability));
	if (capability.support !== "qualified") unsupported(backend.id, reportReason(capability));
	emitValidation(emit, backend);
	const validation = backend.validate(request, capability);
	if (!validation.supported) {
		unsupported(backend.id, validation.reasons[0] ?? `${backend.displayName} rejected the request`);
	}
}

export async function selectCfdBackend(
	request: CfdRequest,
	reports?: CfdSupportReports,
	emit?: CfdEventSink,
): Promise<SelectedCfdBackend> {
	registerBuiltInCfdBackends();
	requireActive(request.signal);
	if (request.backend !== "auto") {
		const backend = getCfdBackend(request.backend);
		const capability = reports?.[backend.id] ?? (await probeBackend(backend, request.signal));
		requireActive(request.signal, backend.id);
		validateExplicitSelection(request, backend, capability, emit);
		return Object.freeze({ backend, capability });
	}

	const preference = CFD_BACKEND_PREFERENCE_BY_PRESET[request.preset];
	const registered = listCfdBackends();
	const candidates: CfdBackend[] = [];
	for (const preferred of preference) {
		const backend = registered.find((entry) => entry.id === preferred);
		if (backend) candidates.push(backend);
	}
	if (candidates.length === 0) {
		throw new CfdError("unsupported-request", `No CFD backend is registered for ${request.preset}`, {
			retryable: false,
		});
	}
	const capabilities = reports ?? (await probeBackends(candidates, request.signal));
	requireActive(request.signal);
	const rejected: string[] = [];
	for (const backend of candidates) {
		const capability = capabilities[backend.id];
		if (
			!capability
			|| !capabilityUsable(capability, backend.id)
			|| capability.support !== "qualified"
		) {
			if (capability) rejected.push(reportReason(capability));
			continue;
		}
		emitValidation(emit, backend);
		const validation = backend.validate(request, capability);
		if (!validation.supported) {
			rejected.push(validation.reasons[0] ?? `${backend.displayName} rejected the request`);
			continue;
		}
		return Object.freeze({ backend, capability });
	}
	throw new CfdError(
		"unsupported-request",
		rejected[0] ?? `No qualified CFD backend supports ${request.preset}`,
		{ retryable: false },
	);
}

async function executeSelection(
	request: CfdRequest,
	selection: SelectedCfdBackend,
	emit?: CfdEventSink,
): Promise<CfdResult> {
	requireActive(request.signal, selection.backend.id);
	const prepared = await selection.backend.prepare(request, selection.capability, emit);
	// execute owns prepared-case cleanup, including an abort after preparation.
	const result = await selection.backend.execute(prepared, emit);
	requireActive(request.signal, selection.backend.id);
	if (result.backend !== selection.backend.id || result.requestId !== request.id) {
		throw new CfdError("malformed-output", `${selection.backend.displayName} returned mismatched result identity`, {
			backend: selection.backend.id,
			retryable: false,
		});
	}
	if (result.support === "qualified" && selection.capability.support !== "qualified") {
		throw new CfdError(
			"malformed-output",
			`${selection.backend.displayName} result exceeds its probed support level`,
			{ backend: selection.backend.id, retryable: false },
		);
	}
	return createCfdResult(result);
}

export async function runCfd(input: CfdRequestInput, options: RunCfdOptions = {}): Promise<CfdResult> {
	const request = createCfdRequest(input);
	requireActive(request.signal);
	options.onRequest?.(request);
	const selection = await selectCfdBackend(request, undefined, options.emit);
	return executeSelection(request, selection, options.emit);
}

export async function runOpenFoamTutorialCfd(
	input: CfdRequestInput,
	options: RunCfdOptions = {},
): Promise<CfdResult> {
	registerBuiltInCfdBackends();
	// The legacy tutorial has its own fixed unit-area contract. Owned meshes use
	// their physical span times chord; do not apply that new default here.
	const request = createCfdRequest({
		...input,
		backend: "openfoam",
		reference: { ...input.reference, area: input.reference?.area ?? 1 },
	});
	requireActive(request.signal);
	options.onRequest?.(request);
	const selection = await selectOpenFoamTutorialBackend(request, undefined, options.emit);
	return executeSelection(request, selection, options.emit);
}

/** Shared tutorial preflight for compatibility surfaces, including full sweeps. */
export async function selectOpenFoamTutorialBackend(
	request: CfdRequest,
	capability?: CfdCapabilityReport,
	emit?: CfdEventSink,
): Promise<SelectedCfdBackend> {
	registerBuiltInCfdBackends();
	requireActive(request.signal, "openfoam");
	const backend = getOpenFOAMTutorialBackend();
	const report = capability ?? await probeBackend(backend, request.signal);
	requireActive(request.signal, "openfoam");
	if (!capabilityUsable(report, "openfoam")) unsupported("openfoam", reportReason(report));
	emitValidation(emit, backend);
	const validation = backend.validate(request, report);
	if (!validation.supported) {
		unsupported("openfoam", validation.reasons[0] ?? "OpenFOAM rejected the tutorial request");
	}
	return Object.freeze({ backend, capability: report });
}

function coefficientError(result: CfdResult, reference: CfdCoefficientReference): CfdCoefficientError {
	return Object.freeze({
		CL: result.CL - reference.CL,
		CD: result.CD - reference.CD,
		CM: result.CM - reference.CM,
	});
}

function comparisonRun(
	result: CfdResult,
	runtimeMs: number,
	reference?: CfdCoefficientReference,
): CfdComparisonRun {
	return Object.freeze({
		backend: result.backend,
		result,
		convergence: result.convergence.state,
		support: result.support,
		runtimeMs,
		cellCount: result.mesh?.cellCount ?? null,
		referenceError: reference ? coefficientError(result, reference) : undefined,
		model: result.provenance.physicalContract,
		mesh: result.provenance.meshGenerator,
	});
}

function comparisonDelta(
	baseline: CfdComparisonRun,
	candidate: CfdComparisonRun,
): CfdComparisonDelta {
	return Object.freeze({
		baseline: baseline.backend,
		candidate: candidate.backend,
		coefficients: Object.freeze({
			CL: candidate.result.CL - baseline.result.CL,
			CD: candidate.result.CD - baseline.result.CD,
			CM: candidate.result.CM - baseline.result.CM,
		}),
		convergence: Object.freeze({
			baseline: baseline.convergence,
			candidate: candidate.convergence,
		}),
		support: Object.freeze({ baseline: baseline.support, candidate: candidate.support }),
		runtimeMs: Object.freeze({ baseline: baseline.runtimeMs, candidate: candidate.runtimeMs }),
		cellCount: Object.freeze({ baseline: baseline.cellCount, candidate: candidate.cellCount }),
		referenceError:
			baseline.referenceError && candidate.referenceError
				? Object.freeze({
					baseline: baseline.referenceError,
					candidate: candidate.referenceError,
				})
				: undefined,
		models: Object.freeze({ baseline: baseline.model, candidate: candidate.model }),
		meshes: Object.freeze({ baseline: baseline.mesh, candidate: candidate.mesh }),
	});
}

export async function compareCfd(
	input: CfdRequestInput,
	options: CompareCfdOptions = {},
): Promise<CfdComparison> {
	registerBuiltInCfdBackends();
	const request = createCfdRequest({ ...input, backend: "auto" });
	requireActive(request.signal);
	options.onRequest?.(request);
	const backends = resolveRequestedBackends(options.backends);
	if (backends.length < 2) {
		throw new CfdError("unsupported-request", "CFD comparison requires at least two backends", {
			retryable: false,
		});
	}
	const reports = await probeBackends(backends, request.signal);
	requireActive(request.signal);
	const selections: SelectedCfdBackend[] = [];
	let validationFailure: CfdError | undefined;
	for (const backend of backends) {
		const capability = reports[backend.id] as CfdCapabilityReport;
		emitValidation(options.emit, backend);
		const validation = backend.validate(request, capability);
		if (!validationFailure && (!capabilityUsable(capability, backend.id) || capability.support !== "qualified")) {
			validationFailure = new CfdError("unsupported-request", reportReason(capability), {
				backend: backend.id,
				retryable: false,
			});
		} else if (!validationFailure && !validation.supported) {
			validationFailure = new CfdError(
				"unsupported-request",
				validation.reasons[0] ?? `${backend.displayName} rejected the request`,
				{ backend: backend.id, retryable: false },
			);
		}
		selections.push(Object.freeze({ backend, capability }));
	}
	if (validationFailure) throw validationFailure;

	const clock = options.clock ?? (() => performance.now());
	const runs: CfdComparisonRun[] = [];
	for (const selection of selections) {
		requireActive(request.signal, selection.backend.id);
		const started = clock();
		const result = await executeSelection(request, selection, options.emit);
		runs.push(comparisonRun(result, Math.max(0, clock() - started), options.reference));
	}
	const deltas: CfdComparisonDelta[] = [];
	for (let i = 1; i < runs.length; i++) deltas.push(comparisonDelta(runs[0], runs[i]));
	return Object.freeze({ request, runs: Object.freeze(runs), deltas: Object.freeze(deltas) });
}
