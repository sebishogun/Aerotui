import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { AEROTUI_VERSION } from "../../../version";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../../process-runner";
import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdEventSink,
	CfdPreparedCase,
	CfdValidation,
} from "../backend";
import {
	createCfdCaseStore,
	RETAINED_CASE_COUNT,
	type CfdCaseStore,
} from "../case-store";
import { evaluateSteadyConvergence, type CfdConvergenceEvidence } from "../convergence";
import { CfdError, type CfdFailureCode } from "../errors";
import { convertGmshToSu2 } from "../mesh/convert";
import { generateGmshAirfoilMesh } from "../mesh/gmsh";
import type { RetainedGmshMesh } from "../mesh/types";
import type {
	CfdArgvRunner,
	GeneratedGmshMesh,
	MeshConversionMetadata,
} from "../mesh/types";
import { discoverSu2Artifacts } from "../su2/artifacts";
import {
	createSu2Config,
	renderSu2Config,
	type Su2Config,
} from "../su2/config";
import { probeSu2Capabilities } from "../su2/discovery";
import { resolveSu2Tools } from "../su2/selection";
import {
	parseSu2RegimeHistory,
	SU2_COMPRESSIBLE_RESIDUAL_IDS,
	SU2_HISTORY_RESIDUAL_IDS,
	SU2_TRANSITION_RESIDUAL_IDS,
	type ParsedSu2RegimeHistory,
	type Su2AnyResidualId,
} from "../su2/history-parser";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../su2/presets";
import { parseSu2Surface } from "../su2/surface-parser";
import {
	analyzeUnsteadyForceSeries,
	detectCompressibleShock,
} from "../physics/regimes";
import {
	createCfdResult,
	type CfdArtifactDescriptor,
	type CfdCoefficientHistory,
	type CfdRequest,
	type CfdResidualHistory,
	type CfdResult,
} from "../types";

export const SU2_CONFIG_FILENAME = "low-speed-steady.cfg";

const SU2_SOLVER_TIMEOUT_MS = 30 * 60 * 1_000;
const MAXIMUM_PROCESS_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAXIMUM_HISTORY_BYTES = 256 * 1024 * 1024;
const MAXIMUM_SURFACE_BYTES = 256 * 1024 * 1024;
const DIVERGENCE_PATTERN = /\b(?:diverg(?:ed|ence|ent)|nan|floating point exception)\b/i;

function requireValidProcessDiagnostics(result: RunCommandTreeResult): void {
	let invalidMetric: string | undefined;
	// Only consume complete numeric mesh-statistic rows. NaNs in residuals,
	// exception messages, or any other output must still fail as divergence.
	const cell = "[+-]?(?:nan|inf(?:inity)?|(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)";
	const metricRows = new RegExp(
		`^[ \\t]*\\|[ \\t]*(Orthogonality Angle \\(deg\\.\\)|CV Face Area Aspect Ratio|CV Sub-Volume Ratio)[ \\t]*\\|[ \\t]*(${cell})[ \\t]*\\|[ \\t]*(${cell})[ \\t]*\\|[ \\t]*\\r?$`,
		"gmi",
	);
	const diagnostics = `${result.stdout}\n${result.stderr}`.replace(
		metricRows,
		(row, metric: string, minimum: string, maximum: string) => {
			if (Number.isFinite(Number(minimum)) && Number.isFinite(Number(maximum))) return row;
			invalidMetric ??= metric;
			return "";
		},
	);
	if (DIVERGENCE_PATTERN.test(diagnostics)) {
		throw new CfdError("divergence", "SU2 reported solver divergence", {
			backend: "su2", retryable: true,
			details: Object.freeze({ stdout: result.stdout, stderr: result.stderr }),
		});
	}
	if (invalidMetric) {
		// SU2 8.5.0 can generate NaN here from acos roundoff (#340). That does
		// not establish a bad mesh or a diverged solution, but it cannot certify
		// mesh quality either. Preserve the rejection and report its actual stage.
		throw new CfdError("malformed-output",
			`SU2 reported non-finite ${invalidMetric}; mesh quality is unverified`, {
				backend: "su2", retryable: false,
				details: Object.freeze({
					stage: "mesh-quality", metric: invalidMetric,
					stdout: result.stdout, stderr: result.stderr,
				}),
			});
	}
}

export interface Su2BackendDependencies {
	readonly gmshRun?: CfdArgvRunner;
	readonly solverRun?: CfdArgvRunner;
	readonly probe?: (signal?: AbortSignal) => Promise<CfdCapabilityReport>;
	readonly createCaseStore?: (request: CfdRequest) => CfdCaseStore;
	readonly gmshExecutable?: string;
	readonly solverTimeoutMs?: number;
	readonly now?: () => Date;
	readonly aerotuiVersion?: string;
	readonly aerotuiCommit?: string;
}

interface Su2PreparedMetadata extends Readonly<Record<string, unknown>> {
	readonly capability: CfdCapabilityReport;
	readonly caseStore: CfdCaseStore;
	readonly generatedMesh: GeneratedGmshMesh;
	readonly convertedMesh: MeshConversionMetadata;
	readonly config: Su2Config;
	readonly configFilename: Su2Config["configFilename"];
	readonly configDigest: string;
	readonly executable: string;
}

interface Su2PreparedCase extends CfdPreparedCase {
	readonly backend: "su2";
	readonly metadata: Readonly<Su2PreparedMetadata>;
}

interface MaterializedHistory {
	readonly coefficients: CfdCoefficientHistory;
	readonly residuals: CfdResidualHistory;
	readonly finalResiduals: Readonly<Record<string, number>>;
}

function emit(
	emitEvent: CfdEventSink | undefined,
	phase: Parameters<CfdEventSink>[0]["phase"],
	message: string,
	progress?: number,
): void {
	emitEvent?.({
		phase,
		message,
		backend: "su2",
		...(progress === undefined ? {} : { progress }),
	});
}

function asSu2Error(
	error: unknown,
	fallbackCode: CfdFailureCode,
	fallbackMessage: string,
): CfdError {
	if (error instanceof CfdError) {
		if (error.backend === "su2") return error;
		return new CfdError(error.code, error.message, {
			backend: "su2",
			cause: error.cause ?? error,
			retryable: error.retryable,
			details: error.details,
		});
	}
	return new CfdError(fallbackCode, fallbackMessage, { backend: "su2", cause: error });
}

function defaultCaseStore(request: CfdRequest): CfdCaseStore {
	return createCfdCaseStore({
		backend: "su2",
		casePrefix: request.retention.retainCase ? "su2-run-" : "su2-ephemeral-",
		retainedCaseCount: request.retention.retainCase ? RETAINED_CASE_COUNT : 0,
		retainedCaseMaxAgeMs: request.retention.maximumAgeMs,
	});
}

function completeOwnedCase(caseStore: CfdCaseStore, caseDir: string): void {
	if (!caseStore.completeCase(caseDir)) {
		throw new CfdError("launch-failure", "Could not remove the SU2 case activity marker", {
			backend: "su2",
			retryable: false,
		});
	}
	caseStore.pruneCases();
}

async function atomicWrite(path: string, text: string): Promise<void> {
	const temporaryPath = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temporaryPath, path);
	} catch (error) {
		await rm(temporaryPath, { force: true });
		throw error;
	}
}

function validateRequest(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation {
	const reasons: string[] = [];
	if (capability.backend !== "su2") reasons.push("capability report is not for SU2");
	if (!capability.detected || !capability.available) reasons.push("SU2 is not available");
	if (!capability.executablePaths.SU2_CFD) {
		reasons.push("SU2 probe did not resolve the SU2_CFD executable");
	}
	if (capability.support === "unsupported") reasons.push(...capability.unsupportedReasons);
	if (request.backend !== "auto" && request.backend !== "su2") {
		reasons.push(`request selects backend ${request.backend}`);
	}
	try {
		createSu2Config(request);
	} catch (error) {
		if (error instanceof CfdError) reasons.push(error.message);
		else reasons.push("SU2 configuration validation failed");
	}
	return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

async function requireCurrentSu2Setup(capability: CfdCapabilityReport, signal: AbortSignal): Promise<void> {
	if (capability.setupRevision === undefined) return; // Explicit injected capabilities own their selection.
	const selected = await resolveSu2Tools({ signal });
	if (selected.revision !== capability.setupRevision || selected.solver.path !== capability.executablePaths.SU2_CFD
		|| selected.gmsh.state !== "found" || selected.gmsh.path !== capability.executablePaths.gmsh) {
		throw new CfdError("missing-dependency", "The selected SU2/Gmsh setup changed or is unavailable; check the setup again", { backend: "su2", retryable: true });
	}
}

const VALID_SU2_CONFIG_FILENAMES = new Set([
	"low-speed-steady.cfg",
	"compressible-steady.cfg",
	"low-re-transition.cfg",
	"unsteady-separated.cfg",
]);

function requirePreparedCase(prepared: CfdPreparedCase): Su2PreparedCase {
	if (prepared.backend !== "su2") {
		throw new CfdError("unsupported-request", "prepared case is not for SU2", {
			backend: "su2",
			retryable: false,
		});
	}
	const metadata = prepared.metadata;
	if (
		!metadata
		|| typeof metadata.capability !== "object"
		|| metadata.capability === null
		|| typeof metadata.caseStore !== "object"
		|| metadata.caseStore === null
		|| typeof metadata.generatedMesh !== "object"
		|| metadata.generatedMesh === null
		|| typeof metadata.convertedMesh !== "object"
		|| metadata.convertedMesh === null
		|| typeof metadata.config !== "object"
		|| metadata.config === null
		|| typeof metadata.configFilename !== "string"
		|| !VALID_SU2_CONFIG_FILENAMES.has(metadata.configFilename)
		|| typeof metadata.configDigest !== "string"
		|| typeof metadata.executable !== "string"
	) {
		throw new CfdError("unsupported-request", "prepared case is missing SU2 metadata", {
			backend: "su2",
			retryable: false,
		});
	}
	return prepared as Su2PreparedCase;
}

function progressParser(request: CfdRequest, emitEvent?: CfdEventSink): {
	readonly push: (text: string) => void;
	readonly finish: () => void;
} {
	let tail = "";
	let lastIteration = -1;
	const parseLine = (line: string): void => {
		const match = line.match(/^\s*\|\s*(\d+)\s*\|/);
		if (!match) return;
		const iteration = Number(match[1]);
		if (!Number.isSafeInteger(iteration) || iteration < 0 || iteration === lastIteration) return;
		lastIteration = iteration;
		emit(
			emitEvent,
			"iterating",
			`SU2 iteration ${iteration}/${request.iterations}`,
			Math.min(1, iteration / request.iterations!),
		);
	};
	return {
		push(text: string): void {
			tail += text;
			let lineEnd = tail.indexOf("\n");
			while (lineEnd >= 0) {
				parseLine(tail.slice(0, lineEnd));
				tail = tail.slice(lineEnd + 1);
				lineEnd = tail.indexOf("\n");
			}
		},
		finish(): void {
			if (tail.length > 0) parseLine(tail);
			tail = "";
		},
	};
}

function residualFromLog10(value: number, field: string): number {
	const residual = 10 ** value;
	if (!Number.isFinite(residual) || residual < 0) {
		throw new CfdError("malformed-output", `SU2 ${field} residual is outside numeric range`, {
			backend: "su2",
			retryable: false,
		});
	}
	return residual;
}

function residualIdsForConfig(config: Su2Config): readonly Su2AnyResidualId[] {
	if (config.cfdPreset === "compressible-steady") return SU2_COMPRESSIBLE_RESIDUAL_IDS;
	if (config.cfdPreset === "low-re-transition") return SU2_TRANSITION_RESIDUAL_IDS;
	return SU2_HISTORY_RESIDUAL_IDS;
}

function materializeHistory(parsed: ParsedSu2RegimeHistory, maximumSamples: number): MaterializedHistory {
	const count = Math.min(parsed.count, maximumSamples);
	const first = parsed.count - count;
	const residualIds = parsed.residualIds;
	const columnCount = 4 + residualIds.length;
	const arena = new ArrayBuffer(count * columnCount * Float64Array.BYTES_PER_ELEMENT);
	const columns: Float64Array[] = [];
	for (let column = 0; column < columnCount; column++) {
		columns.push(new Float64Array(arena, column * count * Float64Array.BYTES_PER_ELEMENT, count));
	}
	for (let outputIndex = 0; outputIndex < count; outputIndex++) {
		const sourceIndex = first + outputIndex;
		columns[0][outputIndex] = parsed.iteration[sourceIndex];
		columns[1][outputIndex] = parsed.CL[sourceIndex];
		columns[2][outputIndex] = parsed.CD[sourceIndex];
		columns[3][outputIndex] = parsed.CM[sourceIndex];
		for (let residualIndex = 0; residualIndex < residualIds.length; residualIndex++) {
			const field = residualIds[residualIndex];
			columns[4 + residualIndex][outputIndex] = residualFromLog10(
				parsed.residuals[field][sourceIndex],
				field,
			);
		}
	}
	const fields: Record<string, Float64Array> = {};
	const finalResiduals: Record<string, number> = {};
	const finalIndex = parsed.count - 1;
	for (let index = 0; index < residualIds.length; index++) {
		const field = residualIds[index];
		fields[field] = columns[4 + index];
		finalResiduals[field] = residualFromLog10(parsed.residuals[field][finalIndex], field);
	}
	return Object.freeze({
		coefficients: Object.freeze({
			sample: columns[0],
			CL: columns[1],
			CD: columns[2],
			CM: columns[3],
		}),
		residuals: Object.freeze({ sample: columns[0], fields: Object.freeze(fields) }),
		finalResiduals: Object.freeze(finalResiduals),
	});
}

async function readBounded(path: string, maximumBytes: number, label: string): Promise<Uint8Array> {
	let size: number;
	try {
		size = (await stat(path)).size;
	} catch (cause) {
		throw new CfdError("malformed-output", `${label} is missing`, {
			backend: "su2",
			retryable: false,
			cause,
		});
	}
	if (size <= 0 || size > maximumBytes) {
		throw new CfdError("malformed-output", `${label} size ${size} is outside the allowed range`, {
			backend: "su2",
			retryable: false,
		});
	}
	const bytes = await readFile(path);
	if (bytes.byteLength !== size || bytes.byteLength > maximumBytes) {
		throw new CfdError("malformed-output", `${label} changed while it was read`, {
			backend: "su2",
			retryable: false,
		});
	}
	return bytes;
}

function requireArtifacts(
	artifacts: readonly CfdArtifactDescriptor[],
	request: CfdRequest,
): void {
	let hasRestart = false;
	let hasSurface = false;
	let hasVolume = false;
	for (const artifact of artifacts) {
		if ((artifact.bytes ?? 0) <= 0) continue;
		if (artifact.kind === "restart") hasRestart = true;
		else if (artifact.kind === "surface") hasSurface = true;
		else if (artifact.kind === "volume") hasVolume = true;
	}
	const missing: string[] = [];
	if (!hasRestart) missing.push("restart");
	if (!hasSurface) missing.push("surface (required for wall-resolution evidence)");
	if (request.fieldExport.volume && !hasVolume) missing.push("volume");
	if (missing.length > 0) {
		throw new CfdError(
			"field-conversion-failure",
			`SU2 omitted requested ${missing.join(", ")} output`,
			{ backend: "su2", retryable: false },
		);
	}
}

function processFailure(result: RunCommandTreeResult): CfdError {
	if (result.cancelled) {
		return new CfdError("cancellation", "SU2 execution was cancelled", {
			backend: "su2",
			retryable: false,
		});
	}
	if (result.timedOut) {
		return new CfdError("timeout", "SU2 execution timed out", {
			backend: "su2",
			retryable: true,
		});
	}
	if (result.outputLimitExceeded) {
		return new CfdError("malformed-output", "SU2 process output exceeded its safe limit", {
			backend: "su2",
			retryable: false,
		});
	}
	if (result.spawnFailed && result.spawnErrorCode === "ENOENT") {
		return new CfdError("missing-dependency", "SU2_CFD executable was not found", {
			backend: "su2",
			retryable: false,
		});
	}
	if (result.spawnFailed) {
		return new CfdError("launch-failure", "SU2_CFD could not be launched", {
			backend: "su2",
			retryable: true,
			details: Object.freeze({ error: result.error, code: result.spawnErrorCode }),
		});
	}
	return new CfdError("launch-failure", `SU2_CFD failed with exit code ${result.code}`, {
		backend: "su2",
		retryable: true,
		details: Object.freeze({ stdout: result.stdout, stderr: result.stderr }),
	});
}

function convergenceWithCompletionDetail(
	evidence: CfdConvergenceEvidence,
	processCompleted: boolean,
): CfdConvergenceEvidence {
	if (
		!processCompleted
		|| evidence.state === "converged"
		|| evidence.reasons.includes("unconverged-completion")
	) {
		return evidence;
	}
	return Object.freeze({
		...evidence,
		state: "unconverged" as const,
		reasons: Object.freeze([...evidence.reasons, "unconverged-completion"]),
	});
}

export function createSu2Backend(dependencies: Su2BackendDependencies = {}): CfdBackend {
	const gmshRun = dependencies.gmshRun ?? runCommandTreeArgv;
	const solverRun = dependencies.solverRun ?? runCommandTreeArgv;
	const probe: CfdBackend["probe"] =
		dependencies.probe ?? ((signal) => probeSu2Capabilities({}, signal));
	const createCaseStore = dependencies.createCaseStore ?? defaultCaseStore;
	const gmshExecutable = dependencies.gmshExecutable ?? "gmsh";
	const solverTimeoutMs = dependencies.solverTimeoutMs ?? SU2_SOLVER_TIMEOUT_MS;
	if (!Number.isSafeInteger(solverTimeoutMs) || solverTimeoutMs <= 0) {
		throw new TypeError("solverTimeoutMs must be a positive safe integer");
	}
	const now = dependencies.now ?? (() => new Date());
	const aerotuiVersion = dependencies.aerotuiVersion ?? AEROTUI_VERSION;
	const aerotuiCommit =
		dependencies.aerotuiCommit ?? process.env.AEROTUI_COMMIT ?? process.env.GITHUB_SHA ?? "unknown";

	return Object.freeze({
		id: "su2" as const,
		displayName: "SU2",
		probe,
		validate: validateRequest,
		async prepare(
			request: CfdRequest,
			capability: CfdCapabilityReport,
			emitEvent?: CfdEventSink,
			retainedMesh?: RetainedGmshMesh,
		): Promise<CfdPreparedCase> {
			await requireCurrentSu2Setup(capability, request.signal);
			const selectedGmsh = dependencies.gmshExecutable ?? capability.executablePaths.gmsh ?? gmshExecutable;
			const validation = validateRequest(request, capability);
			if (!validation.supported) {
				throw new CfdError("unsupported-request", validation.reasons.join("; "), {
					backend: "su2",
					retryable: false,
				});
			}
			const caseStore = createCaseStore(request);
			caseStore.pruneCases();
			const caseDir = caseStore.createCase();
			try {
				const preparedAt = now().toISOString();
				emit(emitEvent, "preparing-geometry", "Preparing normalized airfoil geometry");
				emit(emitEvent, "meshing", retainedMesh ? "Reusing and converting the inspected mesh" : "Generating and converting the structured C-grid mesh");
				const generatedMesh = await generateGmshAirfoilMesh({
					retainedMesh,
					caseDir,
					geometry: request.geometry,
					preset: request.mesh,
					chord: request.chord,
					signal: request.signal,
				});
				const convertedMesh = await convertGmshToSu2({
					sourceMeshPath: generatedMesh.meshPath,
					targetPath: join(caseDir, SU2_LOW_SPEED_STEADY_PRESET.files.mesh),
					source: generatedMesh.metadata,
					executable: selectedGmsh,
					signal: request.signal,
					run: gmshRun,
				});
				const config = createSu2Config(request);
				const renderedConfig = renderSu2Config(config);
				const configDigest = createHash("sha256").update(renderedConfig).digest("hex");
				await atomicWrite(join(caseDir, config.configFilename), renderedConfig);
				const metadata: Su2PreparedMetadata = Object.freeze({
					capability,
					caseStore,
					generatedMesh,
					convertedMesh,
					config,
					configFilename: config.configFilename,
					configDigest,
					executable: capability.executablePaths.SU2_CFD,
				});
				return Object.freeze({
					backend: "su2" as const,
					request,
					caseDir,
					preparedAt,
					metadata,
				});
			} catch (error) {
				completeOwnedCase(caseStore, caseDir);
				throw asSu2Error(error, "launch-failure", "SU2 case preparation failed");
			}
		},
		async execute(prepared: CfdPreparedCase, emitEvent?: CfdEventSink): Promise<CfdResult> {
			const su2Case = requirePreparedCase(prepared);
			const { request, caseDir } = su2Case;
			const {
				capability,
				caseStore,
				generatedMesh,
				convertedMesh,
				config,
				configDigest,
				configFilename,
				executable,
			} = su2Case.metadata;
			try {
				await requireCurrentSu2Setup(capability, request.signal);
				const command = [executable, configFilename];
				const startedAt = su2Case.preparedAt;
				const progress = progressParser(request, emitEvent);
				emit(emitEvent, "launching", "Launching SU2_CFD");
				let processResult: RunCommandTreeResult;
				try {
					processResult = await solverRun({
						args: command,
						cwd: caseDir,
						timeout: solverTimeoutMs,
						maxOutputBytes: MAXIMUM_PROCESS_OUTPUT_BYTES,
						signal: request.signal,
						stdio: "pipe",
						stdin: "ignore",
						onOutput: progress.push,
					});
				} catch (error) {
					throw asSu2Error(error, "launch-failure", "SU2_CFD execution failed");
				} finally {
					progress.finish();
				}

				if (
					!processResult.success
					&& (
						processResult.cancelled
						|| processResult.timedOut
						|| processResult.outputLimitExceeded
						|| processResult.spawnFailed
					)
				) {
					throw processFailure(processResult);
				}
				requireValidProcessDiagnostics(processResult);

				emit(emitEvent, "postprocessing", "Parsing SU2 histories and field artifacts");
				let artifacts: readonly CfdArtifactDescriptor[];
				try {
					artifacts = discoverSu2Artifacts({ ownedRoot: caseStore.root, caseDir });
				} catch (error) {
					if (!processResult.success) throw processFailure(processResult);
					throw error;
				}
				if (processResult.success) requireArtifacts(artifacts, request);
				const historyArtifact = artifacts.find(({ kind }) => kind === "log")!;
				const parsedHistory = parseSu2RegimeHistory(
					await readBounded(historyArtifact.path, MAXIMUM_HISTORY_BYTES, "SU2 history"),
					residualIdsForConfig(config),
				);
				const history = materializeHistory(parsedHistory, request.output.maximumSamples);
				let yPlus: CfdResult["yPlus"];
				const surfaceArtifacts = artifacts.filter(({ kind }) => kind === "surface");
				const surfaceArtifact = surfaceArtifacts[0];
				// The owned steady case overwrites one final surface file. A numbered
				// or ambiguous set must not substitute an earlier wall measurement.
				if (surfaceArtifacts.length > 1 || (surfaceArtifact
					&& !config.unsteady
					&& surfaceArtifact.path !== join(caseDir, `${config.files.surface}.csv`))) {
					throw new CfdError("malformed-output", "SU2 wall evidence requires one unambiguous steady surface file", {
						backend: "su2", retryable: false,
					});
				}
				if (surfaceArtifact) {
					const bytes = await readBounded(surfaceArtifact.path, MAXIMUM_SURFACE_BYTES, "SU2 surface output");
					const parsedSurface = parseSu2Surface(bytes);
					yPlus = parsedSurface.yPlusSummary;
					if (config.cfdPreset === "compressible-steady" && parsedSurface.count >= 4) {
						detectCompressibleShock(
							parsedSurface.x,
							parsedSurface.z,
							parsedSurface.pressureCoefficient,
							request.mach,
							config.reference.length,
						);
					}
					const sha256 = createHash("sha256").update(bytes).digest("hex");
					artifacts = artifacts.map((artifact) => artifact !== surfaceArtifact ? artifact : Object.freeze({
						...artifact, sha256,
						// Keep the measured raw evidence when optional surface export is off.
						...(request.fieldExport.surface ? {} : { kind: "log" as const, format: "su2-wall-y-plus" }),
					}));
				}

				let finalCL = parsedHistory.final.CL;
				let finalCD = parsedHistory.final.CD;
				let finalCM = parsedHistory.final.CM;
				let convergence: CfdConvergenceEvidence;

				if (config.unsteady) {
					const n = parsedHistory.count;
					const dt = config.unsteady.deltaT;
					const timeSeries = new Float64Array(n);
					for (let i = 0; i < n; i++) timeSeries[i] = (parsedHistory.iteration[i] + 1) * dt;
					const speed = Math.hypot(...config.flow.velocity);
					const unsteadyAnalysis = analyzeUnsteadyForceSeries(
						timeSeries,
						parsedHistory.CL,
						parsedHistory.CD,
						parsedHistory.CM,
						{
							chord: config.reference.length,
							speed,
							completed: processResult.success,
						},
					);
					if (unsteadyAnalysis.analyzedSamples > 0) {
						finalCL = unsteadyAnalysis.CL.mean;
						finalCD = unsteadyAnalysis.CD.mean;
						finalCM = unsteadyAnalysis.CM.mean;
					}
					const extraReasons = [...unsteadyAnalysis.reasons];
					if (
						unsteadyAnalysis.strouhalNumber !== null
						&& unsteadyAnalysis.dominantFrequencyHz !== null
					) {
						extraReasons.push(
							`dominant shedding f=${unsteadyAnalysis.dominantFrequencyHz.toFixed(2)} Hz (St=${unsteadyAnalysis.strouhalNumber.toFixed(4)}, cycles=${unsteadyAnalysis.estimatedCycles.toFixed(1)})`,
						);
					}
					convergence = Object.freeze({
						state: unsteadyAnalysis.classification,
						residuals: Object.freeze({
							...history.finalResiduals,
							U: Math.max(
								history.finalResiduals.U,
								history.finalResiduals.V,
								history.finalResiduals.W,
							),
						}),
						forceWindowSamples: unsteadyAnalysis.analyzedSamples,
						windowSpan: Object.freeze({
							CL: Number.isFinite(unsteadyAnalysis.CL.span) ? unsteadyAnalysis.CL.span : 0,
							CD: Number.isFinite(unsteadyAnalysis.CD.span) ? unsteadyAnalysis.CD.span : 0,
							CM: Number.isFinite(unsteadyAnalysis.CM.span) ? unsteadyAnalysis.CM.span : 0,
						}),
						reasons: Object.freeze(extraReasons),
					});
				} else {
					convergence = evaluateSteadyConvergence(
						{
							completed: processResult.success,
							// The neutral U criterion means every velocity component.
							// Preserve the separate component histories for plotting.
							residuals: { ...history.finalResiduals, U: Math.max(
								history.finalResiduals.U, history.finalResiduals.V, history.finalResiduals.W,
							) },
							CL: parsedHistory.CL,
							CD: parsedHistory.CD,
							CM: parsedHistory.CM,
						},
						config.convergence.acceptance,
					);
					const expectedFinalIteration = config.numerics.iterations - 1;
					if (processResult.success && (parsedHistory.count !== config.numerics.iterations
						|| parsedHistory.iteration.some((iteration, index) => iteration !== index))) {
						convergence = Object.freeze({
							...convergence,
							state: "unconverged" as const,
							reasons: Object.freeze([...convergence.reasons,
								`iteration history must contain every step from 0 through ${expectedFinalIteration} exactly once in order`]),
						});
					}
					if (processResult.success && parsedHistory.final.iteration !== expectedFinalIteration) {
						convergence = Object.freeze({
							...convergence,
							state: "unconverged" as const,
							reasons: Object.freeze([...convergence.reasons,
								`unexpected final solver iteration: expected ${expectedFinalIteration}, got ${parsedHistory.final.iteration}`]),
						});
					}
					convergence = convergenceWithCompletionDetail(
						convergence,
						processResult.success,
					);
				}
				emit(emitEvent, "validating-result", "Validating neutral CFD result");
				const finishedAt = now().toISOString();
				const supported =
					request.preset === "low-speed-steady"
					&& processResult.success
					&& convergence.state === "converged"
					&& capability.support === "qualified"
						? "qualified"
						: "diagnostic-only";
				return createCfdResult({
					requestId: request.id,
					backend: "su2",
					status: processResult.success ? "completed" : "failed",
					convergence,
					support: supported,
					CL: finalCL,
					CD: finalCD,
					CM: finalCM,
					coefficientHistory: history.coefficients,
					residualHistory: history.residuals,
					mesh: {
						cellCount: convertedMesh.cellCount,
						dimensionality: generatedMesh.metadata.dimensionality,
						generator: generatedMesh.generatorVersion,
						digest: convertedMesh.convertedMeshDigest,
						physicalChord: generatedMesh.metadata.physicalChord,
						span: generatedMesh.metadata.span,
						firstCellHeight: generatedMesh.metadata.firstCellHeight,
						minimumQuality: generatedMesh.metadata.minimumQuality,
						maximumSkewness: generatedMesh.metadata.maximumSkewness,
						maximumNonOrthogonality: generatedMesh.metadata.maximumNonOrthogonality,
					},
					yPlus,
					artifacts: request.retention.retainCase ? artifacts : [],
					provenance: {
						aerotuiVersion,
						aerotuiCommit,
						backend: "su2",
						backendFamily: capability.distributionFamily,
						backendVersion: capability.version ?? "unknown",
						executable,
						preset: request.preset,
						schemaVersion: 1,
						physicalContract: config.preset.physicalContract,
						model: {
							physicalModel: config.preset.physicalModel,
							numericalModel: config.preset.numericalModel,
							turbulenceModel: config.preset.provenanceTurbulenceModel,
							...(config.preset.provenanceTransitionModel
								? { transitionModel: config.preset.provenanceTransitionModel }
								: {}),
							wallTreatment: config.preset.wallTreatment,
							wallResolution: config.preset.wallResolution,
							solverFamily: config.preset.solver,
							spatialOrder: config.preset.spatialOrder,
							referenceConvention: config.referenceConvention,
							convergence: config.convergence.acceptance,
						},
						configDigest,
						geometryDigest: request.geometry.digest,
						meshDigest: convertedMesh.convertedMeshDigest,
						meshGenerator: generatedMesh.generatorVersion,
						conditions: {
							alpha: request.alpha,
							reynolds: request.reynolds,
							mach: request.mach,
							actualMach: request.mach,
						},
						reference: request.reference,
						platform: `${platform()}-${arch()}`,
						startedAt,
						finishedAt,
						command,
						exitCode: processResult.code,
						exitSignal: processResult.signal,
						supportManifestRevision: capability.supportManifestRevision,
					},
				});
			} catch (error) {
				throw asSu2Error(error, "malformed-output", "SU2 result processing failed");
			} finally {
				completeOwnedCase(caseStore, caseDir);
			}
		},
	});
}

export const su2Backend: CfdBackend = createSu2Backend();
