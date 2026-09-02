import { createHash } from "node:crypto";
import { arch, platform } from "node:os";
import { AEROTUI_VERSION } from "../../../version";
import {
	executePreparedOpenFOAMTutorialCase,
	type FoamResult,
	type FoamRunOptions,
	type OpenFOAMPreparedTutorialCase,
	prepareOpenFOAMTutorialCase,
} from "../../openfoam/service";
import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdEventSink,
	CfdPreparedCase,
	CfdValidation,
} from "../backend";
import { OPENFOAM_TUTORIAL_CONVERGENCE_POLICY } from "../convergence";
import { CfdError } from "../errors";
import { OPENFOAM_TUTORIAL_CONTRACT } from "../openfoam/physical-contract";
import { probeOpenFOAMCapabilities } from "../openfoam/probe";
import {
	createCfdResult,
	type CfdCoefficientHistory,
	type CfdRequest,
	type CfdResidualHistory,
	type CfdResult,
} from "../types";

export interface OpenFOAMBackendDependencies {
	readonly prepareCase?: (
		options: FoamRunOptions,
	) => OpenFOAMPreparedTutorialCase | Promise<OpenFOAMPreparedTutorialCase>;
	readonly executeCase?: (prepared: OpenFOAMPreparedTutorialCase) => Promise<FoamResult>;
	readonly probe?: (signal?: AbortSignal) => Promise<CfdCapabilityReport>;
	readonly now?: () => Date;
	readonly aerotuiVersion?: string;
	readonly aerotuiCommit?: string;
}

interface OpenFOAMPreparedCase extends CfdPreparedCase {
	readonly metadata: Readonly<{
		capability: CfdCapabilityReport;
		tutorialCase: OpenFOAMPreparedTutorialCase;
	}>;
}

function emit(emitEvent: CfdEventSink | undefined, phase: Parameters<CfdEventSink>[0]["phase"], message: string): void {
	emitEvent?.({ phase, message, backend: "openfoam" });
}

function sameConvergencePolicy(request: CfdRequest): boolean {
	const actual = request.convergence;
	const expected = OPENFOAM_TUTORIAL_CONVERGENCE_POLICY;
	if (
		actual.minimumSamples !== expected.minimumSamples
		|| actual.windowSamples !== expected.windowSamples
		|| actual.maximumWindowSpan.CL !== expected.maximumWindowSpan.CL
		|| actual.maximumWindowSpan.CD !== expected.maximumWindowSpan.CD
		|| actual.maximumWindowSpan.CM !== expected.maximumWindowSpan.CM
	) {
		return false;
	}
	const expectedFields = Object.keys(expected.residualLimits);
	const actualFields = Object.keys(actual.residualLimits);
	if (actualFields.length !== expectedFields.length) return false;
	for (const field of expectedFields) {
		if (actual.residualLimits[field] !== expected.residualLimits[field]) return false;
	}
	return true;
}

function validateRequest(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation {
	const reasons: string[] = [];
	if (capability.backend !== "openfoam") reasons.push("capability report is not for OpenFOAM");
	if (!capability.detected || !capability.available) reasons.push("OpenFOAM is not available");
	if (!capability.activationScript || !capability.tutorialsDir) {
		reasons.push("OpenFOAM probe did not resolve its activation script and tutorials directory");
	}
	if (capability.support === "unsupported") reasons.push(...capability.unsupportedReasons);
	if (!capability.turbulenceModels.includes("kOmegaSST")) {
		reasons.push("kOmegaSST was not proven by the OpenFOAM model probe");
	}
	if (request.backend !== "auto" && request.backend !== "openfoam") {
		reasons.push(`request selects backend ${request.backend}`);
	}
	if (request.preset !== "low-speed-steady") {
		reasons.push("the OpenFOAM tutorial diagnostic only supports low-speed-steady");
	}
	if (request.mesh !== "medium") reasons.push("the OpenFOAM tutorial diagnostic has a fixed medium mesh");
	if (request.mach !== 0) reasons.push("the OpenFOAM tutorial diagnostic accepts Mach 0 only");
	if (request.physicalTimeSeconds !== undefined) {
		reasons.push("the steady OpenFOAM tutorial does not accept physical time");
	}
	if (
		request.transition.ncrit !== undefined
		|| request.transition.top !== undefined
		|| request.transition.bottom !== undefined
	) {
		reasons.push("the OpenFOAM tutorial diagnostic has no transition model");
	}
	if (
		request.reference.chord !== 1
		|| request.reference.area !== 1
		|| request.reference.momentCenter[0] !== 0.25
		|| request.reference.momentCenter[1] !== 0
		|| request.reference.momentCenter[2] !== 0
	) {
		reasons.push("the OpenFOAM tutorial diagnostic requires its unit reference values");
	}
	if (!sameConvergencePolicy(request)) {
		reasons.push("the OpenFOAM tutorial diagnostic uses its fixed convergence policy");
	}
	if ((request.iterations ?? 0) < 100) {
		reasons.push("the OpenFOAM tutorial diagnostic requires at least 100 iterations");
	}
	if (!request.retention.retainCase || request.retention.maximumAgeMs !== 7 * 24 * 60 * 60 * 1000) {
		reasons.push("the OpenFOAM tutorial diagnostic uses its fixed case-retention policy");
	}
	return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

function coefficientHistory(result: FoamResult, request: CfdRequest): CfdCoefficientHistory {
	const stride = request.output.sampleEvery;
	const available = Math.ceil(result.history.length / stride);
	const count = Math.min(available, request.output.maximumSamples);
	const first = Math.max(0, available - count);
	const arena = new ArrayBuffer(count * 4 * Float64Array.BYTES_PER_ELEMENT);
	const sample = new Float64Array(arena, 0, count);
	const CL = new Float64Array(arena, count * 8, count);
	const CD = new Float64Array(arena, count * 16, count);
	const CM = new Float64Array(arena, count * 24, count);
	for (let i = 0; i < count; i++) {
		const point = result.history[(first + i) * stride];
		sample[i] = point.iter;
		CL[i] = point.Cl;
		CD[i] = point.Cd;
		CM[i] = point.Cm;
	}
	return Object.freeze({ sample, CL, CD, CM });
}

function residualHistory(result: FoamResult): CfdResidualHistory {
	const names = Object.keys(result.convergence.residuals).sort();
	if (names.length === 0) {
		return Object.freeze({ sample: new Float64Array(), fields: Object.freeze({}) });
	}
	const arena = new ArrayBuffer((names.length + 1) * Float64Array.BYTES_PER_ELEMENT);
	const sample = new Float64Array(arena, 0, 1);
	sample[0] = result.iterations;
	const fields: Record<string, Float64Array> = {};
	for (let i = 0; i < names.length; i++) {
		const values = new Float64Array(arena, (i + 1) * 8, 1);
		values[0] = result.convergence.residuals[names[i]];
		fields[names[i]] = values;
	}
	return Object.freeze({ sample, fields: Object.freeze(fields) });
}

function configDigest(request: CfdRequest): string {
	const hash = createHash("sha256");
	hash.update(OPENFOAM_TUTORIAL_CONTRACT.id);
	hash.update("\0kOmegaSST\0medium");
	for (const value of [
		request.geometry.digest,
		request.alpha,
		request.reynolds,
		request.mach,
		request.iterations ?? 0,
		request.reference.chord,
		request.reference.area,
		...request.reference.momentCenter,
	]) {
		hash.update("\0");
		hash.update(String(value));
	}
	return hash.digest("hex");
}

function meshDigest(request: CfdRequest): string {
	return createHash("sha256")
		.update(`openfoam-tutorial\0${request.mesh}\0${request.geometry.digest}`)
		.digest("hex");
}

function requirePreparedCase(prepared: CfdPreparedCase): OpenFOAMPreparedCase {
	if (prepared.backend !== "openfoam") {
		throw new CfdError("unsupported-request", "prepared case is not for OpenFOAM", {
			backend: "openfoam",
			retryable: false,
		});
	}
	const capability = prepared.metadata?.capability;
	const tutorialCase = prepared.metadata?.tutorialCase;
	if (
		!capability
		|| typeof capability !== "object"
		|| !("backend" in capability)
		|| !tutorialCase
		|| typeof tutorialCase !== "object"
		|| !("script" in tutorialCase)
	) {
		throw new CfdError("unsupported-request", "prepared case is missing OpenFOAM capabilities", {
			backend: "openfoam",
			retryable: false,
		});
	}
	return prepared as OpenFOAMPreparedCase;
}

export function createOpenFOAMBackend(dependencies: OpenFOAMBackendDependencies = {}): CfdBackend {
	const prepareCase = dependencies.prepareCase ?? prepareOpenFOAMTutorialCase;
	const executeCase = dependencies.executeCase ?? executePreparedOpenFOAMTutorialCase;
	const probe: CfdBackend["probe"] =
		dependencies.probe ?? ((signal) => probeOpenFOAMCapabilities({}, signal));
	const now = dependencies.now ?? (() => new Date());
	const aerotuiVersion = dependencies.aerotuiVersion ?? AEROTUI_VERSION;
	const aerotuiCommit =
		dependencies.aerotuiCommit ?? process.env.AEROTUI_COMMIT ?? process.env.GITHUB_SHA ?? "unknown";

	return Object.freeze({
		id: "openfoam" as const,
		displayName: "OpenFOAM",
		probe,
		validate: validateRequest,
		async prepare(
			request: CfdRequest,
			capability: CfdCapabilityReport,
			emitEvent?: CfdEventSink,
		): Promise<CfdPreparedCase> {
			emit(emitEvent, "validating", "Validating OpenFOAM tutorial request");
			const validation = validateRequest(request, capability);
			if (!validation.supported) {
				throw new CfdError("unsupported-request", validation.reasons.join("; "), {
					backend: "openfoam",
					retryable: false,
				});
			}
			emit(emitEvent, "preparing-geometry", "Preparing airfoil projection geometry");
			emit(emitEvent, "meshing", "Preparing OpenFOAM tutorial case");
			const coordinates = Object.freeze({ x: request.geometry.x, y: request.geometry.y });
			const airfoil = Object.freeze({ name: request.geometry.name, coordinates });
			const runOptions: FoamRunOptions = Object.freeze({
				alpha: request.alpha,
				reynolds: request.reynolds,
				Mach: request.mach,
				iterations: request.iterations,
				reference: request.reference,
				installation: {
					version: capability.version,
					bashrc: capability.activationScript as string,
					tutorialsDir: capability.tutorialsDir as string,
				},
				airfoil,
				turbulenceModel: "kOmegaSST",
				reportYPlus: true,
				signal: request.signal,
			});
			const preparedAt = now().toISOString();
			let tutorialCase: OpenFOAMPreparedTutorialCase;
			try {
				tutorialCase = await prepareCase(runOptions);
			} catch (error) {
				if (error instanceof CfdError) throw error;
				throw new CfdError("launch-failure", "OpenFOAM tutorial preparation failed", {
					backend: "openfoam",
					cause: error,
				});
			}
			return Object.freeze({
				backend: "openfoam" as const,
				request,
				caseDir: tutorialCase.caseDir,
				preparedAt,
				metadata: Object.freeze({ capability, tutorialCase }),
			});
		},
		async execute(prepared: CfdPreparedCase, emitEvent?: CfdEventSink): Promise<CfdResult> {
			const openfoamCase = requirePreparedCase(prepared);
			const { request } = openfoamCase;
			const { capability, tutorialCase } = openfoamCase.metadata;
			const startedAt = openfoamCase.preparedAt;
			emit(emitEvent, "launching", "Launching OpenFOAM tutorial case");
			emit(emitEvent, "iterating", "Running OpenFOAM steady iterations");
			let result: FoamResult;
			try {
				result = await executeCase(tutorialCase);
			} catch (error) {
				if (error instanceof CfdError) throw error;
				throw new CfdError("launch-failure", "OpenFOAM tutorial execution failed", {
					backend: "openfoam",
					cause: error,
				});
			}
			emit(emitEvent, "postprocessing", "Mapping OpenFOAM force histories");
			const finishedAt = now().toISOString();
			const generatedMeshDigest = meshDigest(request);
			emit(emitEvent, "validating-result", "Validating neutral CFD result");
			return createCfdResult({
				requestId: request.id,
				backend: "openfoam",
				status: result.completed
					? "completed"
					: result.process?.timedOut
						? "timed-out"
						: result.process?.cancelled
							? "cancelled"
							: "diverged",
				convergence: result.convergence,
				support: "diagnostic-only",
				CL: result.Cl,
				CD: result.Cd,
				CM: result.Cm,
				coefficientHistory: coefficientHistory(result, request),
				residualHistory: residualHistory(result),
				yPlus: result.yPlus
					? {
						minimum: result.yPlus.min,
						maximum: result.yPlus.max,
						average: result.yPlus.average,
					}
					: undefined,
				artifacts: result.caseDir
					? [{ kind: "case", path: result.caseDir, format: "openfoam-case" }]
					: [],
				provenance: {
					aerotuiVersion,
					aerotuiCommit,
					backend: "openfoam",
					backendFamily: capability.distributionFamily,
					backendVersion: capability.version ?? "unknown",
					executable: capability.executablePaths.foamRun ?? "foamRun",
					preset: request.preset,
					schemaVersion: 1,
					physicalContract: OPENFOAM_TUTORIAL_CONTRACT.id,
					configDigest: configDigest(request),
					geometryDigest: request.geometry.digest,
					meshDigest: generatedMeshDigest,
					meshGenerator: "OpenFOAM blockMesh/extrudeMesh tutorial",
					conditions: {
						alpha: request.alpha,
						reynolds: request.reynolds,
						mach: request.mach,
						actualMach: result.metadata.actualMach,
					},
					reference: request.reference,
					platform: `${platform()}-${arch()}`,
					startedAt,
					finishedAt,
					command: ["foamRun"],
					exitCode: result.process?.code ?? (result.completed ? 0 : null),
					exitSignal: result.process?.signal ?? null,
					supportManifestRevision: capability.supportManifestRevision,
				},
			});
		},
	});
}

export const openfoamBackend: CfdBackend = createOpenFOAMBackend();
