import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { AEROTUI_VERSION } from "../../../version";
import {
	executePreparedOpenFOAMTutorialCase,
	type FoamResult,
	type FoamRunOptions,
	type OpenFOAMPreparedTutorialCase,
	prepareOpenFOAMTutorialCase,
} from "../../openfoam/service";
import {
	createOpenFoamResidualTracker,
	parseForceCoeffText,
	type ParsedOpenFoamForces,
	updateOpenFoamResiduals,
} from "../../openfoam/parser";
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
import {
	evaluateSteadyConvergence,
	OPENFOAM_TUTORIAL_CONVERGENCE_POLICY,
} from "../convergence";
import { CfdError } from "../errors";
import { convertGmshToOpenFoam } from "../mesh/convert";
import { generateGmshAirfoilMesh } from "../mesh/gmsh";
import type { RetainedGmshMesh } from "../mesh/types";
import type {
	CfdArgvRunner,
	GeneratedGmshMesh,
	MeshConversionMetadata,
} from "../mesh/types";
import {
	createOpenFOAMCaseDefinition,
	renderOpenFOAMCase,
	type OpenFOAMCaseDefinition,
	writeOpenFOAMCase,
} from "../openfoam/case";
import {
	createActivatedOpenFOAMCommand,
	runOpenFOAMCommand,
	createActivatedOpenFOAMRunner,
} from "../openfoam/command";
import { OPENFOAM_TUTORIAL_CONTRACT } from "../openfoam/physical-contract";
import { requireFinalFieldSnapshot, discoverOwnedFieldArtifacts, openFOAMFieldArguments } from "../openfoam/field-artifacts";
import { readLatestOpenFoamRawSurface } from "../openfoam/surface";
import { readOpenFOAMYPlus } from "../openfoam/y-plus";
import {
	OPENFOAM_LOW_SPEED_STEADY_PRESET,
	OPENFOAM_PRESETS_BY_ID,
	type OpenFOAM2DPresetId,
	type SupportedOpenFOAMDistribution,
} from "../openfoam/presets";
import {
	probeOpenFOAMCapabilities,
	probeOpenFOAMTutorialCapabilities,
} from "../openfoam/probe";
import {
	analyzeUnsteadyForceSeries,
	detectCompressibleShock,
	detectTransitionLocations,
} from "../physics/regimes";
import {
	createCfdResult,
	type CfdArtifactDescriptor,
	type CfdCoefficientHistory,
	type CfdRequest,
	type CfdResidualHistory,
	type CfdResult,
} from "../types";

const OPENFOAM_SOLVER_TIMEOUT_MS = 45 * 60 * 1_000;
const OPENFOAM_POTENTIAL_INIT_TIMEOUT_MS = 2 * 60 * 1_000;
const OPENFOAM_FIELD_TIMEOUT_MS = 2 * 60 * 1_000;
const MAXIMUM_PROCESS_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAXIMUM_FORCE_BYTES = 256 * 1024 * 1024;
const SUPPORTED_FIELD_EXPORTS = [
	"p",
	"U",
	"T",
	"nuTilda",
	"nut",
	"k",
	"omega",
	"gammaInt",
	"ReThetat",
] as const;
const DIVERGENCE_PATTERN = /\b(?:diverg(?:ed|ence|ent)|nan|floating point exception)\b/i;
// This normal startup message enables trapping; it does not report a fault.
// https://cpp.openfoam.org/v13/sigFpe_8C_source.html
const SIGFPE_STARTUP_LINE = /^[\t ]*sigFpe[\t ]*:[\t ]*Enabling floating point exception trapping \(FOAM_SIGFPE\)\.[\t ]*\r?$/gm;

export interface OpenFOAMBackendDependencies {
	readonly mode?: "owned" | "tutorial-diagnostic";
	readonly prepareCase?: (
		options: FoamRunOptions,
	) => OpenFOAMPreparedTutorialCase | Promise<OpenFOAMPreparedTutorialCase>;
	readonly executeCase?: (prepared: OpenFOAMPreparedTutorialCase) => Promise<FoamResult>;
	readonly gmshRun?: CfdArgvRunner;
	readonly solverRun?: CfdArgvRunner;
	readonly createCaseStore?: (request: CfdRequest) => CfdCaseStore;
	readonly solverTimeoutMs?: number;
	readonly probe?: (signal?: AbortSignal) => Promise<CfdCapabilityReport>;
	readonly now?: () => Date;
	readonly aerotuiVersion?: string;
	readonly aerotuiCommit?: string;
}

interface OpenFOAMOwnedPreparedMetadata extends Readonly<Record<string, unknown>> {
	readonly mode: "owned";
	readonly capability: CfdCapabilityReport;
	readonly caseStore: CfdCaseStore;
	readonly generatedMesh: GeneratedGmshMesh;
	readonly convertedMesh: MeshConversionMetadata;
	readonly definition: OpenFOAMCaseDefinition;
	readonly configDigest: string;
	readonly family: SupportedOpenFOAMDistribution;
	readonly executable: string;
}

interface OpenFOAMOwnedPreparedCase extends CfdPreparedCase {
	readonly backend: "openfoam";
	readonly metadata: OpenFOAMOwnedPreparedMetadata;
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

function defaultCaseStore(request: CfdRequest): CfdCaseStore {
	return createCfdCaseStore({
		backend: "openfoam",
		casePrefix: request.retention.retainCase ? "openfoam-run-" : "openfoam-ephemeral-",
		retainedCaseCount: request.retention.retainCase ? RETAINED_CASE_COUNT : 0,
		retainedCaseMaxAgeMs: request.retention.maximumAgeMs,
	});
}

function completeOwnedCase(caseStore: CfdCaseStore, caseDir: string): void {
	if (!caseStore.completeCase(caseDir)) {
		throw new CfdError("launch-failure", "Could not remove the OpenFOAM case activity marker", {
			backend: "openfoam",
			retryable: false,
		});
	}
	caseStore.pruneCases();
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
	const actualFields = Object.keys(actual.residualLimits);
	// Legacy requests name p/U. The tutorial adds its mandatory model equations;
	// callers can spell them out at the fixed limits, but cannot remove or tune them.
	if (!actualFields.includes("p") || !actualFields.includes("U")) return false;
	for (const field of actualFields) {
		if (actual.residualLimits[field] !== expected.residualLimits[field]) return false;
	}
	return true;
}

function validateTutorialRequest(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation {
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

function validateOwnedRequest(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation {
	const reasons: string[] = [];
	if (capability.backend !== "openfoam") reasons.push("capability report is not for OpenFOAM");
	if (!capability.detected || !capability.available) reasons.push("OpenFOAM is not available");
	if (!capability.activationScript) reasons.push("OpenFOAM probe did not resolve its activation script");
	if (capability.support === "unsupported") reasons.push(...capability.unsupportedReasons);

	const family = capability.distributionFamily;
	const presetConfig =
		request.preset === "scale-resolving-3d"
			? undefined
			: OPENFOAM_PRESETS_BY_ID[request.preset as OpenFOAM2DPresetId];
	if (family !== "foundation" && family !== "opencfd") {
		reasons.push("OpenFOAM distribution family is not supported");
	} else if (presetConfig) {
		const familyPreset = presetConfig.families[family];
		if (request.preset === "low-speed-steady") {
			if (!capability.solverFamilies.includes(familyPreset.solverFamily)) {
				reasons.push(`${familyPreset.solverFamily} was not proven by the OpenFOAM solver probe`);
			}
			if (!capability.turbulenceModels.includes(OPENFOAM_LOW_SPEED_STEADY_PRESET.turbulenceModel)) {
				reasons.push("SpalartAllmaras was not proven by the OpenFOAM model probe");
			}
		} else if (
			family === "foundation"
			&& !capability.solverFamilies.includes("incompressibleFluid")
			&& !capability.solverFamilies.includes(familyPreset.solverFamily)
		) {
			reasons.push(`${familyPreset.solverFamily} requires a verified OpenFOAM Foundation solver probe`);
		}
		if (!capability.executablePaths[familyPreset.executableName]) {
			reasons.push(`OpenFOAM probe did not resolve ${familyPreset.executableName}`);
		}
	}
	// The owned C-grid is generated in-process; OpenFOAM needs only its own
	// gmshToFoam reader and checkMesh, not a Gmsh executable.
	for (const utility of ["gmshToFoam", "checkMesh"] as const) {
		if (!capability.meshUtilities.includes(utility) || !capability.executablePaths[utility]) {
			reasons.push(`${utility} was not proven by the OpenFOAM utility probe`);
		}
	}
	if (
		(request.fieldExport.surface || request.fieldExport.volume)
		&& (
			!capability.fieldConverters.includes("foamToVTK")
			|| !capability.executablePaths.foamToVTK
		)
	) {
		reasons.push("foamToVTK was not proven by the OpenFOAM field-converter probe");
	}
	for (const field of request.fieldExport.fields) {
		if (!SUPPORTED_FIELD_EXPORTS.includes(field as (typeof SUPPORTED_FIELD_EXPORTS)[number])) {
			reasons.push(`fieldExport.fields contains unsupported OpenFOAM field: ${field}`);
		}
	}
	try {
		if (family === "foundation" || family === "opencfd") {
			createOpenFOAMCaseDefinition(request, family as SupportedOpenFOAMDistribution);
		}
	} catch (error) {
		if (error instanceof CfdError) reasons.push(error.message);
		else reasons.push("OpenFOAM case validation failed");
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

function residualHistory(result: FoamResult, request: CfdRequest): CfdResidualHistory {
	if (result.residualHistory !== undefined) {
		const source = result.residualHistory;
		const stride = request.output.sampleEvery;
		const available = Math.ceil(source.length / stride), count = Math.min(available, request.output.maximumSamples);
		const selected = Array.from({ length: count }, (_, i) => source[(available - count + i) * stride]);
		const names = [...new Set(selected.flatMap(row => Object.keys(row.residuals)))].sort();
		const sample = Float64Array.from(selected, row => row.iteration);
		const fields: Record<string, Float64Array> = {};
		for (const name of names) {
			if (selected.some(row => !Number.isFinite(row.residuals[name]))) {
				throw new CfdError("malformed-output", `Tutorial residual history is missing finite ${name} samples`, { backend: "openfoam", retryable: false });
			}
			fields[name] = Float64Array.from(selected, row => row.residuals[name]);
		}
		return Object.freeze({ sample, fields: Object.freeze(fields) });
	}
	// Compatibility for injected/older providers that supplied only the final sample.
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

function ownedCoefficientHistory(
	result: ParsedOpenFoamForces,
	maximumSamples: number,
): CfdCoefficientHistory {
	const count = Math.min(result.history.length, maximumSamples);
	const first = result.history.length - count;
	const arena = new ArrayBuffer(count * 4 * Float64Array.BYTES_PER_ELEMENT);
	const sample = new Float64Array(arena, 0, count);
	const CL = new Float64Array(arena, count * 8, count);
	const CD = new Float64Array(arena, count * 16, count);
	const CM = new Float64Array(arena, count * 24, count);
	for (let index = 0; index < count; index++) {
		const point = result.history[first + index];
		sample[index] = point.iter;
		CL[index] = point.Cl;
		CD[index] = point.Cd;
		CM[index] = point.Cm;
	}
	return Object.freeze({ sample, CL, CD, CM });
}

function ownedResidualHistory(
	iteration: number,
	residuals: Readonly<Record<string, number>>,
): CfdResidualHistory {
	const names = Object.keys(residuals).sort();
	if (names.length === 0) {
		return Object.freeze({ sample: new Float64Array(), fields: Object.freeze({}) });
	}
	const arena = new ArrayBuffer((names.length + 1) * Float64Array.BYTES_PER_ELEMENT);
	const sample = new Float64Array(arena, 0, 1);
	sample[0] = iteration;
	const fields: Record<string, Float64Array> = {};
	for (let index = 0; index < names.length; index++) {
		const values = new Float64Array(arena, (index + 1) * 8, 1);
		values[0] = residuals[names[index]];
		fields[names[index]] = values;
	}
	return Object.freeze({ sample, fields: Object.freeze(fields) });
}

function requireOwnedPreparedCase(prepared: CfdPreparedCase): OpenFOAMOwnedPreparedCase {
	if (prepared.backend !== "openfoam" || prepared.metadata?.mode !== "owned") {
		throw new CfdError("unsupported-request", "prepared case is not an owned OpenFOAM case", {
			backend: "openfoam",
			retryable: false,
		});
	}
	const metadata = prepared.metadata;
	if (
		typeof metadata.capability !== "object"
		|| metadata.capability === null
		|| typeof metadata.caseStore !== "object"
		|| metadata.caseStore === null
		|| typeof metadata.generatedMesh !== "object"
		|| metadata.generatedMesh === null
		|| typeof metadata.convertedMesh !== "object"
		|| metadata.convertedMesh === null
		|| typeof metadata.definition !== "object"
		|| metadata.definition === null
		|| typeof metadata.configDigest !== "string"
		|| typeof metadata.executable !== "string"
	) {
		throw new CfdError("unsupported-request", "prepared case is missing owned OpenFOAM metadata", {
			backend: "openfoam",
			retryable: false,
		});
	}
	return prepared as OpenFOAMOwnedPreparedCase;
}

async function readOwnedForces(caseDir: string): Promise<{
	readonly path: string;
	readonly bytes: number;
	readonly parsed: ParsedOpenFoamForces;
}> {
	const candidates = [
		join(caseDir, "postProcessing", "forceCoefficients", "0", "coefficient.dat"),
		join(caseDir, "postProcessing", "forceCoefficients", "0", "forceCoeffs.dat"),
	] as const;
	for (const path of candidates) {
		let size: number;
		try {
			size = (await stat(path)).size;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		if (size <= 0 || size > MAXIMUM_FORCE_BYTES) {
			throw new CfdError("malformed-output", `OpenFOAM force output size ${size} is invalid`, {
				backend: "openfoam",
				retryable: false,
			});
		}
		try {
			return Object.freeze({
				path,
				bytes: size,
				parsed: parseForceCoeffText(await readFile(path, "utf8")),
			});
		} catch (error) {
			throw new CfdError("malformed-output", "OpenFOAM force output is malformed", {
				backend: "openfoam",
				retryable: false,
				cause: error,
			});
		}
	}
	throw new CfdError("malformed-output", "OpenFOAM force output is missing", {
		backend: "openfoam",
		retryable: false,
	});
}

function ownedProcessFailure(result: RunCommandTreeResult): CfdError {
	if (result.cancelled) {
		return new CfdError("cancellation", "OpenFOAM execution was cancelled", {
			backend: "openfoam",
			retryable: false,
		});
	}
	if (result.timedOut) {
		return new CfdError("timeout", "OpenFOAM execution timed out", {
			backend: "openfoam",
			retryable: true,
		});
	}
	if (result.outputLimitExceeded) {
		return new CfdError("malformed-output", "OpenFOAM process output exceeded its safe limit", {
			backend: "openfoam",
			retryable: false,
		});
	}
	if (result.spawnFailed && result.spawnErrorCode === "ENOENT") {
		return new CfdError("missing-dependency", "OpenFOAM executable was not found", {
			backend: "openfoam",
			retryable: false,
		});
	}
	return new CfdError("launch-failure", `OpenFOAM failed with exit code ${result.code}`, {
		backend: "openfoam",
		retryable: true,
		details: Object.freeze({ stdout: result.stdout, stderr: result.stderr }),
	});
}

function ownedFieldConversionFailure(result: RunCommandTreeResult): CfdError {
	if (
		result.cancelled
		|| result.timedOut
		|| result.outputLimitExceeded
		|| (result.spawnFailed && result.spawnErrorCode === "ENOENT")
	) {
		return ownedProcessFailure(result);
	}
	return new CfdError("field-conversion-failure", `foamToVTK failed with exit code ${result.code}`, {
		backend: "openfoam",
		retryable: false,
		details: Object.freeze({ stdout: result.stdout, stderr: result.stderr }),
	});
}

function ownedLogParser(
	request: CfdRequest,
	emitEvent?: CfdEventSink,
	physicalTimeSeconds?: number,
): {
	readonly residuals: ReturnType<typeof createOpenFoamResidualTracker>;
	readonly iteration: number | undefined;
	readonly push: (text: string) => void;
	readonly finish: () => void;
} {
	const residuals = createOpenFoamResidualTracker();
	let tail = "";
	let iteration: number | undefined;
	const unsteady = physicalTimeSeconds !== undefined;
	const parseLine = (line: string): void => {
		const time = line.match(/^\s*Time\s*=\s*(.*)$/);
		const previous = time ? {} : { ...residuals.residuals };
		updateOpenFoamResiduals(residuals, line);
		// Corrector solves must not replace a larger initial residual from the
		// same outer iteration. The shared tracker already takes worst Ux/y/z.
		for (const field of ["p", "nuTilda", "h", "k", "omega", "gammaInt", "ReThetat"] as const) {
			if (previous[field] !== undefined && residuals.residuals[field] !== undefined) {
				residuals.residuals[field] = Math.max(previous[field], residuals.residuals[field]);
			}
		}
		if (time) {
			// Foundation 13/14 prints seconds as "Time = 2500s"; OpenCFD may
			// print the bare value. Do not accept arbitrary trailing units/text.
			const numericTime = time[1].match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*s)?\s*$/);
			const value = numericTime ? Number(numericTime[1]) : Number.NaN;
			iteration = unsteady
				? (Number.isFinite(value) && value >= 0 ? value : undefined)
				: (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
			if (iteration !== undefined) emitEvent?.({
				phase: "iterating",
				backend: "openfoam",
				message: unsteady
					? `OpenFOAM time ${iteration.toPrecision(4)}s / ${physicalTimeSeconds!.toPrecision(4)}s`
					: `OpenFOAM iteration ${iteration}/${request.iterations}`,
				progress: Math.min(1, iteration / (unsteady ? physicalTimeSeconds! : request.iterations!)),
			});
		}
	};
	return {
		residuals,
		get iteration(): number | undefined { return iteration; },
		push(text: string): void {
			tail += text;
			let end = tail.indexOf("\n");
			while (end >= 0) {
				parseLine(tail.slice(0, end));
				tail = tail.slice(end + 1);
				end = tail.indexOf("\n");
			}
		},
		finish(): void {
			if (tail) parseLine(tail);
			tail = "";
		},
	};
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
	const tutorialDiagnostic = dependencies.mode === "tutorial-diagnostic";
	const prepareCase = dependencies.prepareCase ?? prepareOpenFOAMTutorialCase;
	const executeCase = dependencies.executeCase ?? executePreparedOpenFOAMTutorialCase;
	const gmshRun = dependencies.gmshRun ?? runCommandTreeArgv;
	const solverRun = dependencies.solverRun ?? runCommandTreeArgv;
	const createCaseStore = dependencies.createCaseStore ?? defaultCaseStore;
	const solverTimeoutMs = dependencies.solverTimeoutMs ?? OPENFOAM_SOLVER_TIMEOUT_MS;
	if (!Number.isSafeInteger(solverTimeoutMs) || solverTimeoutMs <= 0) {
		throw new TypeError("solverTimeoutMs must be a positive safe integer");
	}
	const probe: CfdBackend["probe"] =
		dependencies.probe
		?? (tutorialDiagnostic
			? (signal) => probeOpenFOAMTutorialCapabilities({}, signal)
			: (signal) => probeOpenFOAMCapabilities({}, signal));
	const now = dependencies.now ?? (() => new Date());
	const aerotuiVersion = dependencies.aerotuiVersion ?? AEROTUI_VERSION;
	const aerotuiCommit =
		dependencies.aerotuiCommit ?? process.env.AEROTUI_COMMIT ?? process.env.GITHUB_SHA ?? "unknown";

	return Object.freeze({
		id: "openfoam" as const,
		displayName: "OpenFOAM",
		probe,
		validate: tutorialDiagnostic ? validateTutorialRequest : validateOwnedRequest,
		async prepare(
			request: CfdRequest,
			capability: CfdCapabilityReport,
			emitEvent?: CfdEventSink,
			retainedMesh?: RetainedGmshMesh,
		): Promise<CfdPreparedCase> {
			if (tutorialDiagnostic && retainedMesh) throw new CfdError("unsupported-request", "The fixed tutorial cannot use a selected-airfoil mesh preview", { backend: "openfoam", retryable: false });
			const validation = tutorialDiagnostic
				? validateTutorialRequest(request, capability)
				: validateOwnedRequest(request, capability);
			if (!validation.supported) {
				throw new CfdError("unsupported-request", validation.reasons.join("; "), {
					backend: "openfoam",
					retryable: false,
				});
			}
			if (!tutorialDiagnostic) {
				const family = capability.distributionFamily as SupportedOpenFOAMDistribution;
				const definition = createOpenFOAMCaseDefinition(request, family);
				const rendered = renderOpenFOAMCase(definition);
				const caseStore = createCaseStore(request);
				caseStore.pruneCases();
				const caseDir = caseStore.createCase();
				try {
					const openfoamRun = createActivatedOpenFOAMRunner(
						gmshRun,
						capability.activationScript as string,
					);
					const preparedAt = now().toISOString();
					emit(emitEvent, "preparing-geometry", "Preparing normalized airfoil geometry");
					await writeOpenFOAMCase(caseDir, rendered);
					emit(emitEvent, "meshing", retainedMesh ? "Reusing and converting the inspected mesh" : "Generating and converting the structured C-grid mesh");
					const generatedMesh = await generateGmshAirfoilMesh({
						retainedMesh,
						caseDir,
						geometry: request.geometry,
						preset: request.mesh,
						chord: request.chord,
						signal: request.signal,
					});
					const convertedMesh = await convertGmshToOpenFoam({
						sourceMeshPath: generatedMesh.meshPath,
						caseDir,
						source: generatedMesh.metadata,
						gmshToFoamExecutable: capability.executablePaths.gmshToFoam,
						checkMeshExecutable: capability.executablePaths.checkMesh,
						signal: request.signal,
						run: openfoamRun,
						patchTypes: Object.freeze({
							farfield: "patch",
							"airfoil-wall": "wall",
							front: "empty",
							back: "empty",
						}),
					});
					const metadata: OpenFOAMOwnedPreparedMetadata = Object.freeze({
						mode: "owned",
						capability,
						caseStore,
						generatedMesh,
						convertedMesh,
						definition,
						configDigest: rendered.configDigest,
						family,
						executable: capability.executablePaths[definition.familyPreset.executableName],
					});
					return Object.freeze({
						backend: "openfoam" as const,
						request,
						caseDir,
						preparedAt,
						metadata,
					}) satisfies OpenFOAMOwnedPreparedCase;
				} catch (error) {
					completeOwnedCase(caseStore, caseDir);
					if (error instanceof CfdError) throw error;
					throw new CfdError("launch-failure", "OpenFOAM owned case preparation failed", {
						backend: "openfoam",
						cause: error,
					});
				}
			}
			emit(emitEvent, "preparing-geometry", "Preparing airfoil projection geometry");
			emit(emitEvent, "meshing", "Preparing OpenFOAM tutorial case");
			const runOptions: FoamRunOptions = Object.freeze({
				alpha: request.alpha,
				reynolds: request.reynolds,
				Mach: request.mach,
				iterations: request.iterations,
				reference: request.reference,
				geometrySnapshot: request.geometry,
				installation: {
					version: capability.version,
					bashrc: capability.activationScript as string,
					tutorialsDir: capability.tutorialsDir as string,
				},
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
			if (!tutorialDiagnostic) {
				const openfoamCase = requireOwnedPreparedCase(prepared);
				const { request, caseDir } = openfoamCase;
				const {
					capability,
					caseStore,
					generatedMesh,
					convertedMesh,
					definition,
					configDigest: ownedConfigDigest,
					executable,
				} = openfoamCase.metadata;
				try {
					const potentialFoamExecutable = definition.usePotentialInit
						? capability.executablePaths.potentialFoam
						: undefined;
					if (potentialFoamExecutable) {
						const initCommand = createActivatedOpenFOAMCommand(
							capability.activationScript as string,
							[potentialFoamExecutable],
							"aerotui-openfoam-potential-init",
						);
						emit(emitEvent, "launching", "Initializing flow field with potentialFoam");
						let initResult: RunCommandTreeResult;
						try {
							initResult = await runOpenFOAMCommand(solverRun, {
								args: initCommand,
								cwd: caseDir,
								timeout: Math.min(solverTimeoutMs, OPENFOAM_POTENTIAL_INIT_TIMEOUT_MS),
								maxOutputBytes: MAXIMUM_PROCESS_OUTPUT_BYTES,
								signal: request.signal,
								stdio: "pipe",
								stdin: "ignore",
							});
						} catch (error) {
							if (error instanceof CfdError) throw error;
							throw new CfdError("launch-failure", "OpenFOAM potentialFoam initialization failed", {
								backend: "openfoam",
								cause: error,
							});
						}
						if (!initResult.success) {
							throw ownedProcessFailure(initResult);
						}
						if (request.signal.aborted) {
							throw new CfdError("cancellation", "OpenFOAM execution was cancelled", {
								backend: "openfoam",
								retryable: false,
							});
						}
					}
					const command = createActivatedOpenFOAMCommand(
						capability.activationScript as string,
						[executable],
						"aerotui-openfoam-owned",
					);
					const progress = ownedLogParser(request, emitEvent, definition.unsteady?.physicalTimeSeconds);
					emit(emitEvent, "launching", `Launching OpenFOAM ${definition.familyPreset.solverFamily}`);
					let processResult: RunCommandTreeResult;
					try {
						processResult = await runOpenFOAMCommand(solverRun, {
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
						if (error instanceof CfdError) throw error;
						throw new CfdError("launch-failure", "OpenFOAM execution failed", {
							backend: "openfoam",
							cause: error,
						});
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
						throw ownedProcessFailure(processResult);
					}
					const processText = `${processResult.stdout}\n${processResult.stderr}`;
					if (DIVERGENCE_PATTERN.test(processText.replace(SIGFPE_STARTUP_LINE, ""))) {
						throw new CfdError("divergence", "OpenFOAM reported solver divergence", {
							backend: "openfoam",
							retryable: true,
						});
					}

					emit(emitEvent, "postprocessing", "Parsing OpenFOAM force and residual output");
					const finalSnapshotTarget: number | string = definition.unsteady
						? definition.unsteady.physicalTimeSeconds
						: definition.iterations;
					let fieldArtifacts: readonly CfdArtifactDescriptor[] = [];
					if (
						processResult.success
						&& (request.fieldExport.surface || request.fieldExport.volume)
					) {
						const resolvedTimeLabel = await requireFinalFieldSnapshot(
							caseDir,
							finalSnapshotTarget,
							definition.expectedFinalFields,
						);
						const fieldArgs = openFOAMFieldArguments(
							capability.executablePaths.foamToVTK,
							definition.family,
							definition.unsteady ? resolvedTimeLabel : definition.iterations,
							request.fieldExport.fields,
						);
						const fieldCommand = createActivatedOpenFOAMCommand(
							capability.activationScript as string,
							fieldArgs,
							"aerotui-openfoam-fields",
						);
						let fieldResult: RunCommandTreeResult;
						try {
							fieldResult = await runOpenFOAMCommand(solverRun, {
								args: fieldCommand,
								cwd: caseDir,
								timeout: OPENFOAM_FIELD_TIMEOUT_MS,
								maxOutputBytes: MAXIMUM_PROCESS_OUTPUT_BYTES,
								signal: request.signal,
								stdio: "pipe",
								stdin: "ignore",
							});
						} catch (cause) {
							if (cause instanceof CfdError) throw cause;
							throw new CfdError("field-conversion-failure", "foamToVTK execution failed", {
								backend: "openfoam",
								retryable: false,
								cause,
							});
						}
						if (!fieldResult.success) throw ownedFieldConversionFailure(fieldResult);
						fieldArtifacts = await discoverOwnedFieldArtifacts(
							caseDir,
							request,
							definition.family,
							definition.unsteady ? resolvedTimeLabel : definition.iterations,
						);
					}
					let forceOutput: Awaited<ReturnType<typeof readOwnedForces>>;
					try {
						forceOutput = await readOwnedForces(caseDir);
					} catch (error) {
						if (!processResult.success) throw ownedProcessFailure(processResult);
						throw error;
					}
					// Foundation writes an initial condition row at time zero. Keep
					// it for plotting, but never count it as a solved iteration.
					const solvedHistory = forceOutput.parsed.history[0]?.iter === 0
						? forceOutput.parsed.history.slice(1) : forceOutput.parsed.history;

					let finalCL = forceOutput.parsed.Cl;
					let finalCD = forceOutput.parsed.Cd;
					let finalCM = forceOutput.parsed.Cm;
					let convergence: ReturnType<typeof evaluateSteadyConvergence>;

					if (definition.unsteady) {
						const n = solvedHistory.length;
						const timeSeries = new Float64Array(n);
						const clSeries = new Float64Array(n);
						const cdSeries = new Float64Array(n);
						const cmSeries = new Float64Array(n);
						for (let i = 0; i < n; i++) {
							timeSeries[i] = solvedHistory[i].iter;
							clSeries[i] = solvedHistory[i].Cl;
							cdSeries[i] = solvedHistory[i].Cd;
							cmSeries[i] = solvedHistory[i].Cm;
						}
						const unsteadyAnalysis = analyzeUnsteadyForceSeries(
							timeSeries,
							clSeries,
							cdSeries,
							cmSeries,
							{
								chord: definition.reference.chord,
								speed: definition.flow.speed,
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
							residuals: Object.freeze({ ...progress.residuals.residuals }),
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
								residuals: progress.residuals.residuals,
								forceHistory: solvedHistory,
							},
							definition.convergence,
						);
						if (processResult.success && (solvedHistory.length !== definition.iterations
							|| solvedHistory.some((point, index) => point.iter !== index + 1))) {
							convergence = Object.freeze({
								...convergence,
								state: "unconverged" as const,
								reasons: Object.freeze([...convergence.reasons,
									`iteration history must contain every step from 1 through ${definition.iterations} exactly once in order`]),
							});
						}
						if (progress.iteration !== forceOutput.parsed.iterations) {
							convergence = Object.freeze({
								...convergence,
								state: "unconverged" as const,
								reasons: Object.freeze([...convergence.reasons,
									`residual iteration does not match final force iteration ${forceOutput.parsed.iterations}`]),
							});
						}
					}

					let topTransition = Number.NaN;
					let bottomTransition = Number.NaN;
					const extraArtifacts: CfdArtifactDescriptor[] = [];

					if (processResult.success && definition.cfdPreset === "low-re-transition") {
						const wallSample = await readLatestOpenFoamRawSurface(caseDir, "wallTransition");
						if (wallSample && wallSample.parsed.isVector && wallSample.parsed.count >= 4) {
							const { x, z, v0, v2, count } = wallSample.parsed;
							const [dx, , dz] = definition.referenceConvention.dragDirection;
							const invQ = 2 / (definition.flow.speed * definition.flow.speed);
							const cf = new Float64Array(count);
							for (let i = 0; i < count; i++) {
								// OpenFOAM incompressible wallShearStress is kinematic tau_w / rho directed opposite to flow.
								cf[i] = -(v0[i] * dx + v2[i] * dz) * invQ;
							}
							const tr = detectTransitionLocations(x, z, cf, { chord: definition.reference.chord });
							topTransition = tr.topTransition;
							bottomTransition = tr.bottomTransition;
							extraArtifacts.push({ kind: "log", path: wallSample.path, format: "openfoam-wall-shear-raw" });
						}
					}
					if (processResult.success && definition.cfdPreset === "compressible-steady" && definition.compressible) {
						const wallSample = await readLatestOpenFoamRawSurface(caseDir, "wallPressure");
						if (wallSample && wallSample.parsed.count >= 4) {
							const { x, z, v0, count } = wallSample.parsed;
							const pInf = definition.compressible.pressure;
							const invQ = 1 / definition.compressible.dynamicPressure;
							const cp = new Float64Array(count);
							for (let i = 0; i < count; i++) cp[i] = (v0[i] - pInf) * invQ;
							detectCompressibleShock(x, z, cp, request.mach, definition.reference.chord);
							extraArtifacts.push({ kind: "log", path: wallSample.path, format: "openfoam-wall-pressure-raw" });
						}
					}

					const supported =
						request.preset === "low-speed-steady"
						&& processResult.success
						&& convergence.state === "converged"
						&& capability.support === "qualified"
							? "qualified"
							: "diagnostic-only";
					const yPlusTolerance = definition.unsteady
						? Math.max(1e-6, Math.abs(forceOutput.parsed.iterations) * 1e-4)
						: 0;
					const yPlusOutput = processResult.success
						? await readOpenFOAMYPlus(caseDir, forceOutput.parsed.iterations, yPlusTolerance)
						: undefined;
					const artifacts: CfdArtifactDescriptor[] = request.retention.retainCase
						? [
								{
									kind: "log",
									path: forceOutput.path,
									format: "openfoam-force-coefficients",
									bytes: forceOutput.bytes,
								},
								...(yPlusOutput ? [yPlusOutput.artifact] : []),
								...extraArtifacts,
								...fieldArtifacts,
								{ kind: "case", path: caseDir, format: "openfoam-case" },
							]
						: [];
					emit(emitEvent, "validating-result", "Validating neutral CFD result");
					const finishedAt = now().toISOString();
					return createCfdResult({
						requestId: request.id,
						backend: "openfoam",
						status: processResult.success ? "completed" : "failed",
						convergence,
						support: supported,
						CL: finalCL,
						CD: finalCD,
						CM: finalCM,
						topTransition,
						bottomTransition,
						coefficientHistory: ownedCoefficientHistory(
							forceOutput.parsed,
							request.output.maximumSamples,
						),
						residualHistory: ownedResidualHistory(
							forceOutput.parsed.iterations,
							convergence.residuals,
						),
						mesh: {
							cellCount: convertedMesh.cellCount,
							dimensionality: generatedMesh.metadata.dimensionality,
							generator: generatedMesh.generatorVersion,
							digest: convertedMesh.convertedMeshDigest,
							physicalChord: generatedMesh.metadata.physicalChord,
							span: generatedMesh.metadata.span,
							firstCellHeight: generatedMesh.metadata.firstCellHeight,
							minimumQuality: generatedMesh.metadata.minimumQuality,
							maximumSkewness: convertedMesh.maximumSkewness,
							maximumNonOrthogonality: convertedMesh.maximumNonOrthogonality,
						},
						yPlus: yPlusOutput?.summary,
						artifacts,
						provenance: {
							aerotuiVersion,
							aerotuiCommit,
							backend: "openfoam",
							backendFamily: capability.distributionFamily,
							backendVersion: capability.version ?? "unknown",
							executable,
							preset: request.preset,
							schemaVersion: 1,
							physicalContract: definition.physicalContract,
							model: {
								physicalModel: definition.physicalModel,
								numericalModel: definition.numericalModel,
								turbulenceModel: definition.turbulenceModel,
								...(definition.transitionModel ? { transitionModel: definition.transitionModel } : {}),
								wallTreatment: definition.wallTreatment,
								wallResolution: definition.wallResolution,
								solverFamily: definition.familyPreset.solverFamily,
								spatialOrder: definition.spatialOrder,
								referenceConvention: definition.referenceConvention,
								convergence: definition.convergence,
							},
							configDigest: ownedConfigDigest,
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
							startedAt: openfoamCase.preparedAt,
							finishedAt,
							command,
							exitCode: processResult.code,
							exitSignal: processResult.signal,
							supportManifestRevision: capability.supportManifestRevision,
						},
					});
				} finally {
					completeOwnedCase(caseStore, caseDir);
				}
			}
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
				residualHistory: residualHistory(result, request),
				yPlus: result.yPlus
					? {
						minimum: result.yPlus.min,
						maximum: result.yPlus.max,
						average: result.yPlus.average,
					}
					: undefined,
				artifacts: [
					...(result.caseDir ? [{ kind: "case" as const, path: result.caseDir, format: "openfoam-case" }] : []),
					...(result.logFiles ?? []).map(path => ({ kind: "log" as const, path, format: "text/plain" })),
				],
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
export const openfoamTutorialBackend: CfdBackend = createOpenFOAMBackend({
	mode: "tutorial-diagnostic",
});
