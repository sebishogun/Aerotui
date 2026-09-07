import {
	CFD_RUNTIME_TRACE_BYTE_LIMIT,
	cfdRuntimeIdentitySchema,
	cfdRuntimeCaptureProvenanceSchema,
	sameCfdRuntimeIdentity,
	type CfdRuntimeIdentity,
	type CfdRuntimeCaptureProvenance,
} from "./runtime-identity";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { CfdFailureCode } from "../errors";
import { CfdError } from "../errors";
import { convertGmshToOpenFoam, convertGmshToSu2 } from "../mesh/convert";
import { inspectGmshMesh } from "../mesh/inspect";
import type { GmshMeshInspection } from "../mesh/types";
import { runCfdCommand } from "../process";
import type {
	CfdBackendId,
	CfdDistributionFamily,
	CfdMeshPresetId,
	CfdPresetId,
} from "../types";
import { evaluateQualificationEvidence } from "./evaluate";
import {
	QUALIFICATION_NEGATIVE_PATHS,
	QUALIFICATION_PERTURBATION_AXES,
	isSafeQualificationRelativePath,
	qualificationEvidenceSchema,
	type QualificationEvidence,
	type SupportManifest,
} from "./schema";
import {
	computeSupportManifestRevision,
	parseSupportManifest,
	qualificationTupleId,
	serializeSupportManifest,
} from "./manifest";

export const QUALIFICATION_HISTORY_BYTE_LIMIT = 16 * 1024 * 1024;
export const QUALIFICATION_LOG_BYTE_LIMIT = 16 * 1024 * 1024;
export const QUALIFICATION_SURFACE_BYTE_LIMIT = 64 * 1024 * 1024;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const textEncoder = new TextEncoder();

export function qualificationSurfaceFilename(artifactPath: string): string {
	return `surface${extname(basename(artifactPath)) || ".dat"}`;
}

type QualificationPerturbationAxis = (typeof QUALIFICATION_PERTURBATION_AXES)[number];
export type QualificationNegativePath = (typeof QUALIFICATION_NEGATIVE_PATHS)[number];

export interface ExerciseQualificationNegativePathOptions {
	readonly backend: CfdBackendId;
	readonly kind: QualificationNegativePath;
	readonly caseDirectory: string;
}

export interface QualificationTuple {
	readonly backend: CfdBackendId;
	readonly distributionFamily: CfdDistributionFamily;
	readonly backendVersion: string;
	readonly platform: string;
	readonly architecture: string;
	readonly runtimeIdentity?: CfdRuntimeIdentity;
}

export interface QualificationCoefficients {
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
}

export interface QualificationConditions {
	readonly alpha: number;
	readonly reynolds: number;
	readonly mach: number;
}

export interface QualificationMeshLevel {
	readonly level: CfdMeshPresetId;
	readonly path: string;
	readonly sha256: string;
	readonly cellCount: number;
}

export interface QualificationPerturbationPoint {
	readonly value: number;
	readonly geometryDigest?: string;
	readonly meshDigest?: string;
}

export interface QualificationPerturbationPair {
	readonly lower: QualificationPerturbationPoint;
	readonly upper: QualificationPerturbationPoint;
}

export interface QualificationCaseDefinition {
	readonly id: string;
	readonly preset: CfdPresetId;
	readonly geometryDigest: string;
	readonly operatingConditions: QualificationConditions;
	readonly reference: NonNullable<QualificationEvidence["reference"]>;
	readonly meshFamily: Readonly<{
		refinementRatio: number;
		levels: readonly QualificationMeshLevel[];
	}>;
	readonly model: NonNullable<QualificationEvidence["model"]>;
	readonly referenceCoefficients?: QualificationCoefficients;
	readonly coefficientTolerance: QualificationCoefficients;
	readonly repeatabilityLimits: QualificationCoefficients;
	readonly perturbationMaximumSpan?: QualificationCoefficients;
	readonly nearWallFirstCellHeight?: number;
	readonly nearWallMaximumYPlus?: number;
	readonly perturbations: Readonly<
		Partial<Record<QualificationPerturbationAxis, QualificationPerturbationPair>>
	>;
	readonly validUntil?: string;
	readonly review?: QualificationEvidence["review"];
	readonly artifactDigests: Readonly<Record<string, string>>;
}

export type QualificationRunKind = "mesh" | "repeat" | "perturbation" | "negative-path";

export interface QualificationRunDraft extends QualificationTuple {
	readonly id: string;
	readonly sequence: number;
	readonly caseId: string;
	readonly caseDirectoryId: string;
	readonly kind: QualificationRunKind;
	readonly preset: CfdPresetId;
	readonly cleanCase: true;
	readonly geometryDigest: string;
	readonly meshLevel: CfdMeshPresetId;
	readonly meshDigest: string;
	readonly conditions: QualificationConditions;
	readonly perturbationAxis?: QualificationPerturbationAxis;
	readonly perturbationSide?: "lower" | "upper";
	readonly perturbationValue?: number;
	readonly expectedFailure?: QualificationNegativePath;
}

export interface QualificationRunDeclaration {
	readonly configDigest: string;
	readonly command: readonly string[];
}

export interface QualificationRunSpec extends QualificationRunDraft, QualificationRunDeclaration {}

export interface QualificationSurfaceObservation {
	readonly filename: string;
	readonly bytes: Uint8Array;
	readonly passed: boolean;
}

export interface QualificationNearWallObservation {
	readonly firstCellHeight: number;
	readonly maximumYPlus: number;
}

export interface QualificationRunObservation extends QualificationTuple {
	readonly runId: string;
	readonly caseDirectoryId: string;
	readonly preset: CfdPresetId;
	readonly conditions: QualificationConditions;
	readonly geometryDigest: string;
	readonly meshDigest: string;
	readonly configDigest: string;
	readonly command: readonly string[];
	readonly status: "completed" | "failed";
	readonly failureCode?: CfdFailureCode;
	readonly coefficients?: QualificationCoefficients;
	readonly residualPassed?: boolean;
	readonly forceWindowPassed?: boolean;
	readonly runtimeCapture?: Readonly<{ provenance: CfdRuntimeCaptureProvenance; trace: Uint8Array }>;
	readonly history?: Uint8Array;
	readonly log?: Uint8Array;
	readonly surface?: QualificationSurfaceObservation;
	readonly nearWall?: QualificationNearWallObservation;
}

export interface BuildQualificationPlanOptions {
	readonly caseDefinition: QualificationCaseDefinition;
	readonly tuple: QualificationTuple;
	readonly cleanRepeats?: number;
	readonly declareRun: (run: QualificationRunDraft) => QualificationRunDeclaration;
}

export interface QualificationSummaryFailure {
	readonly code: string;
	readonly message: string;
	readonly runId?: string;
}

export interface QualificationSummary {
	readonly schemaVersion: 1;
	readonly caseId: string;
	readonly generatedAt: string;
	readonly tuple: QualificationTuple;
	readonly runCount: number;
	readonly complete: boolean;
	readonly qualified: boolean;
	readonly failures: readonly QualificationSummaryFailure[];
}

export interface RunQualificationTransactionOptions {
	readonly caseDefinition: QualificationCaseDefinition;
	readonly plan: readonly QualificationRunSpec[];
	readonly outputDirectory: string;
	readonly artifactPathPrefix: string;
	readonly supportManifest?: SupportManifest;
	readonly executeRun: (
		run: QualificationRunSpec,
		caseDirectory: string,
	) => Promise<QualificationRunObservation>;
	readonly now?: () => Date;
}

export interface QualificationTransactionResult {
	readonly evidence: QualificationEvidence;
	readonly summary: QualificationSummary;
	readonly outputDirectory: string;
}

interface QualificationRunRecord {
	readonly run: QualificationRunSpec;
	readonly observation: QualificationRunObservation;
	readonly valid: boolean;
}

interface BufferedFile {
	readonly path: string;
	readonly bytes: Uint8Array;
}

const negativePathSleepCommand = Object.freeze([
	process.execPath,
	"-e",
	"await Bun.sleep(60_000);",
]);
const negativePathOverflowCommand = Object.freeze([
	process.execPath,
	"-e",
	"process.stdout.write('x'.repeat(4_096));",
]);
const negativePathSignalCommand = Object.freeze([
	process.execPath,
	"-e",
	"process.kill(process.pid, 'SIGTERM'); await Bun.sleep(1_000);",
]);
const negativePathMeshInspection: GmshMeshInspection = Object.freeze({
	cellCount: 1,
	dimensionality: "3d",
	generator: "qualification-field-conversion-fixture-v1",
	digest: createHash("sha256").update("qualification-field-conversion-fixture-v1").digest("hex"),
	topology: "prism",
	markerCounts: Object.freeze({ farfield: 1, "airfoil-wall": 1, front: 1, back: 1 }),
	minimumVolume: 1,
	spanwiseCells: 1,
	span: 1,
});

function negativeProbeFailure(
	backend: CfdBackendId,
	kind: QualificationNegativePath,
	cause?: unknown,
): CfdError {
	const observed = cause instanceof CfdError ? cause.code : "no stable CFD failure";
	return new CfdError(
		"launch-failure",
		`qualification negative-path probe expected ${kind}, observed ${observed}`,
		{ backend, cause, retryable: false },
	);
}

export async function exerciseQualificationNegativePath(
	options: ExerciseQualificationNegativePathOptions,
): Promise<never> {
	const { backend, kind, caseDirectory } = options;
	try {
		switch (kind) {
			case "cancellation": {
				const controller = new AbortController();
				const timer = setTimeout(() => controller.abort(), 25);
				try {
					await runCfdCommand({
						backend,
						args: [...negativePathSleepCommand],
						cwd: caseDirectory,
						timeout: 5_000,
						killGraceMs: 50,
						maxOutputBytes: 1_024,
						signal: controller.signal,
					});
				} finally {
					clearTimeout(timer);
				}
				break;
			}
			case "timeout":
				await runCfdCommand({
					backend,
					args: [...negativePathSleepCommand],
					cwd: caseDirectory,
					timeout: 25,
					killGraceMs: 50,
					maxOutputBytes: 1_024,
				});
				break;
			case "malformed-output":
				await runCfdCommand({
					backend,
					args: [...negativePathOverflowCommand],
					cwd: caseDirectory,
					timeout: 5_000,
					killGraceMs: 50,
					maxOutputBytes: 64,
				});
				break;
			case "divergence":
				await runCfdCommand({
					backend,
					args: [...negativePathSignalCommand],
					cwd: caseDirectory,
					timeout: 5_000,
					killGraceMs: 50,
					maxOutputBytes: 1_024,
				});
				break;
			case "invalid-mesh":
				inspectGmshMesh(Uint8Array.of(0xff));
				break;
			case "missing-dependency":
				await runCfdCommand({
					backend,
					args: ["aerotui-cfd-qualification-missing-executable"],
					cwd: caseDirectory,
					timeout: 5_000,
					maxOutputBytes: 1_024,
				});
				break;
			case "field-conversion-failure": {
				const sourceMeshPath = join(caseDirectory, "forced-conversion-failure.ts");
				await writeFile(sourceMeshPath, "process.exit(7);\n", { flag: "wx", mode: 0o600 });
				if (backend === "su2") {
					await convertGmshToSu2({
						sourceMeshPath,
						targetPath: join(caseDirectory, "forced-conversion-failure.su2"),
						source: negativePathMeshInspection,
						executable: process.execPath,
						timeoutMs: 5_000,
						maximumOutputBytes: 1_024,
					});
				} else {
					await convertGmshToOpenFoam({
						sourceMeshPath,
						caseDir: caseDirectory,
						source: negativePathMeshInspection,
						gmshToFoamExecutable: process.execPath,
						timeoutMs: 5_000,
						maximumOutputBytes: 1_024,
					});
				}
				break;
			}
		}
	} catch (cause) {
		if (cause instanceof CfdError && cause.code === kind) {
			if (cause.backend === backend) throw cause;
			throw new CfdError(kind, cause.message, {
				backend,
				cause,
				retryable: cause.retryable,
				details: cause.details,
			});
		}
		throw negativeProbeFailure(backend, kind, cause);
	}
	throw negativeProbeFailure(backend, kind);
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

function digest(bytes: Uint8Array | string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function precise(value: number): number {
	return Number(value.toPrecision(12));
}

function requireFinite(value: number, name: string): void {
	if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
}

function requirePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) throw new TypeError(`${name} must be finite and > 0`);
}

function requireDigest(value: string, name: string): void {
	if (!SHA256_PATTERN.test(value)) throw new TypeError(`${name} must be a lowercase SHA-256 digest`);
}

function requireNonEmpty(value: string, name: string): void {
	if (value.trim().length === 0 || value.includes("\0")) throw new TypeError(`${name} must not be empty`);
}

function freezeConditions(conditions: QualificationConditions): QualificationConditions {
	requireFinite(conditions.alpha, "alpha");
	requirePositive(conditions.reynolds, "reynolds");
	if (!Number.isFinite(conditions.mach) || conditions.mach < 0) {
		throw new TypeError("mach must be finite and >= 0");
	}
	return Object.freeze({ ...conditions });
}

function meshLevels(definition: QualificationCaseDefinition): Readonly<
	Record<CfdMeshPresetId, QualificationMeshLevel>
> {
	const byLevel: Partial<Record<CfdMeshPresetId, QualificationMeshLevel>> = {};
	for (const level of definition.meshFamily.levels) {
		if (byLevel[level.level]) throw new TypeError(`qualification mesh level is duplicated: ${level.level}`);
		requireDigest(level.sha256, `${level.level} mesh digest`);
		requirePositive(level.cellCount, `${level.level} mesh cell count`);
		if (!isSafeQualificationRelativePath(level.path)) {
			throw new TypeError(`${level.level} mesh path must be safe and relative`);
		}
		byLevel[level.level] = Object.freeze({ ...level });
	}
	for (const level of ["coarse", "medium", "fine"] as const) {
		if (!byLevel[level]) throw new TypeError(`qualification mesh level is missing: ${level}`);
	}
	if (
		byLevel.coarse!.cellCount >= byLevel.medium!.cellCount
		|| byLevel.medium!.cellCount >= byLevel.fine!.cellCount
	) {
		throw new TypeError("qualification mesh cell counts must increase coarse to fine");
	}
	return Object.freeze(byLevel as Record<CfdMeshPresetId, QualificationMeshLevel>);
}

function perturbationConditions(
	base: QualificationConditions,
	axis: QualificationPerturbationAxis,
	value: number,
): QualificationConditions {
	if (axis === "geometry") return base;
	return freezeConditions({
		alpha: axis === "alpha" ? value : base.alpha,
		reynolds: axis === "reynolds" ? value : base.reynolds,
		mach: axis === "mach" ? value : base.mach,
	});
}

export function buildQualificationPlan(
	options: BuildQualificationPlanOptions,
): readonly QualificationRunSpec[] {
	const { caseDefinition } = options;
	const tuple: QualificationTuple = Object.freeze({
		...options.tuple,
		runtimeIdentity: cfdRuntimeIdentitySchema.optional().parse(options.tuple.runtimeIdentity),
	});
	requireNonEmpty(caseDefinition.id, "qualification case ID");
	requireDigest(caseDefinition.geometryDigest, "qualification geometry digest");
	if (caseDefinition.reference.geometry.digest !== caseDefinition.geometryDigest) {
		throw new TypeError("qualification reference and case geometry digests differ");
	}
	requirePositive(caseDefinition.meshFamily.refinementRatio, "mesh refinement ratio");
	if (caseDefinition.meshFamily.refinementRatio <= 1) {
		throw new TypeError("mesh refinement ratio must be > 1");
	}
	if (caseDefinition.nearWallFirstCellHeight !== undefined) {
		requirePositive(caseDefinition.nearWallFirstCellHeight, "near-wall first-cell height");
	}
	if (caseDefinition.nearWallMaximumYPlus !== undefined) {
		requirePositive(caseDefinition.nearWallMaximumYPlus, "near-wall maximum y-plus");
	}
	for (const name of ["backend", "distributionFamily", "backendVersion", "platform", "architecture"] as const) {
		requireNonEmpty(tuple[name], `qualification tuple ${name}`);
	}
	if (
		(tuple.backend === "su2" && tuple.distributionFamily !== "su2")
		|| (tuple.backend === "openfoam" && tuple.distributionFamily === "su2")
	) {
		throw new TypeError("qualification backend and distribution family differ");
	}
	const cleanRepeats = options.cleanRepeats ?? 3;
	if (cleanRepeats !== 3) throw new TypeError("steady qualification requires exactly three clean repeats");
	const levels = meshLevels(caseDefinition);
	const baseConditions = freezeConditions(caseDefinition.operatingConditions);
	const plan: QualificationRunSpec[] = [];

	const append = (
		id: string,
		kind: QualificationRunKind,
		meshLevel: CfdMeshPresetId,
		extra: Partial<
			Pick<
				QualificationRunDraft,
				| "conditions"
				| "geometryDigest"
				| "meshDigest"
				| "perturbationAxis"
				| "perturbationSide"
				| "perturbationValue"
				| "expectedFailure"
			>
		> = {},
	): void => {
		const sequence = plan.length;
		const draft: QualificationRunDraft = Object.freeze({
			...tuple,
			id,
			sequence,
			caseId: caseDefinition.id,
			caseDirectoryId: `${String(sequence).padStart(2, "0")}-${id}`,
			kind,
			preset: caseDefinition.preset,
			cleanCase: true as const,
			geometryDigest: extra.geometryDigest ?? caseDefinition.geometryDigest,
			meshLevel,
			meshDigest: extra.meshDigest ?? levels[meshLevel].sha256,
			conditions: extra.conditions ?? baseConditions,
			...(extra.perturbationAxis ? { perturbationAxis: extra.perturbationAxis } : {}),
			...(extra.perturbationSide ? { perturbationSide: extra.perturbationSide } : {}),
			...(extra.perturbationValue === undefined
				? {}
				: { perturbationValue: extra.perturbationValue }),
			...(extra.expectedFailure ? { expectedFailure: extra.expectedFailure } : {}),
		});
		requireDigest(draft.geometryDigest, `${id} geometry digest`);
		requireDigest(draft.meshDigest, `${id} mesh digest`);
		const declaration = options.declareRun(draft);
		requireDigest(declaration.configDigest, `${id} config digest`);
		if (declaration.command.length === 0) throw new TypeError(`${id} command must not be empty`);
		for (const argument of declaration.command) requireNonEmpty(argument, `${id} command argument`);
		plan.push(
			Object.freeze({
				...draft,
				configDigest: declaration.configDigest,
				command: Object.freeze([...declaration.command]),
			}),
		);
	};

	for (const level of ["coarse", "medium", "fine"] as const) {
		append(`mesh-${level}`, "mesh", level);
	}
	for (let repeat = 1; repeat <= cleanRepeats; repeat++) {
		append(`repeat-medium-${repeat}`, "repeat", "medium");
	}
	for (const axis of QUALIFICATION_PERTURBATION_AXES) {
		const pair = caseDefinition.perturbations[axis];
		if (!pair) continue;
		if (!(pair.lower.value < pair.upper.value)) {
			throw new TypeError(`${axis} perturbation lower value must be below its upper value`);
		}
		for (const side of ["lower", "upper"] as const) {
			const point = pair[side];
			if (axis === "geometry" && (!point.geometryDigest || !point.meshDigest)) {
				throw new TypeError("geometry perturbations require declared geometry and mesh digests");
			}
			append(`perturb-${axis}-${side}`, "perturbation", "medium", {
				conditions: perturbationConditions(baseConditions, axis, point.value),
				geometryDigest: point.geometryDigest,
				meshDigest: point.meshDigest,
				perturbationAxis: axis,
				perturbationSide: side,
				perturbationValue: point.value,
			});
		}
	}
	for (const kind of QUALIFICATION_NEGATIVE_PATHS) {
		append(`negative-${kind}`, "negative-path", "medium", { expectedFailure: kind });
	}
	return Object.freeze(plan);
}

function sameConditions(left: QualificationConditions, right: QualificationConditions): boolean {
	return left.alpha === right.alpha && left.reynolds === right.reynolds && left.mach === right.mach;
}

function sameCommand(left: readonly string[], right: readonly string[]): boolean {
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index++) {
		if (left[index] !== right[index]) return false;
	}
	return true;
}

function thrownObservation(run: QualificationRunSpec, cause: unknown): QualificationRunObservation {
	const failureCode =
		typeof cause === "object"
		&& cause !== null
		&& "code" in cause
		&& typeof cause.code === "string"
			? (cause.code as CfdFailureCode)
			: "launch-failure";
	return Object.freeze({
		runId: run.id,
		caseDirectoryId: run.caseDirectoryId,
		backend: run.backend,
		distributionFamily: run.distributionFamily,
		backendVersion: run.backendVersion,
		platform: run.platform,
		architecture: run.architecture,
		preset: run.preset,
		conditions: run.conditions,
		geometryDigest: run.geometryDigest,
		meshDigest: run.meshDigest,
		configDigest: run.configDigest,
		command: run.command,
		status: "failed",
		failureCode,
		log: textEncoder.encode(`${cause instanceof Error ? cause.message : String(cause)}\n`),
	});
}

function coefficientsFinite(coefficients: QualificationCoefficients | undefined): boolean {
	return Boolean(
		coefficients
		&& Number.isFinite(coefficients.CL)
		&& Number.isFinite(coefficients.CD)
		&& Number.isFinite(coefficients.CM),
	);
}

function fileBytesValid(bytes: Uint8Array | undefined, maximum: number): boolean {
	return bytes === undefined || (bytes.byteLength > 0 && bytes.byteLength <= maximum);
}

function failure(
	code: string,
	message: string,
	runId?: string,
): QualificationSummaryFailure {
	return Object.freeze({ code, message, ...(runId ? { runId } : {}) });
}

function validRuntimeCapture(capture: QualificationRunObservation["runtimeCapture"]): boolean {
	return Boolean(capture
		&& cfdRuntimeCaptureProvenanceSchema.safeParse(capture.provenance).success
		&& capture.trace instanceof Uint8Array
		&& fileBytesValid(capture.trace, CFD_RUNTIME_TRACE_BYTE_LIMIT));
}

function snapshotRuntimeObservation(observation: QualificationRunObservation): QualificationRunObservation {
	const identity = cfdRuntimeIdentitySchema.safeParse(observation.runtimeIdentity);
	const capture = observation.runtimeCapture;
	return Object.freeze({
		...observation,
		runtimeIdentity: identity.success ? identity.data : undefined,
		runtimeCapture: validRuntimeCapture(capture) && capture ? Object.freeze({
			provenance: cfdRuntimeCaptureProvenanceSchema.parse(capture.provenance),
			trace: new Uint8Array(capture.trace),
		}) : undefined,
	});
}

function validateObservation(
	run: QualificationRunSpec,
	observation: QualificationRunObservation,
	failures: QualificationSummaryFailure[],
	maximumYPlus: number | undefined,
): boolean {
	let valid = true;
	const identity = (
		matches: boolean,
		code: string,
		message: string,
	): void => {
		if (matches) return;
		valid = false;
		failures.push(failure(code, message, run.id));
	};
	identity(observation.runId === run.id, "identity-run-id-mismatch", "run result names another run");
	identity(
		observation.caseDirectoryId === run.caseDirectoryId,
		"identity-case-directory-mismatch",
		"run result names another clean case directory",
	);
	identity(observation.backend === run.backend, "identity-backend-mismatch", "run result names another backend");
	identity(
		observation.distributionFamily === run.distributionFamily,
		"identity-distribution-mismatch",
		"run result names another solver distribution",
	);
	identity(
		observation.backendVersion === run.backendVersion,
		"identity-backend-version-mismatch",
		"run result names another backend version",
	);
	identity(observation.platform === run.platform, "identity-platform-mismatch", "run result names another platform");
	identity(
		observation.architecture === run.architecture,
		"identity-architecture-mismatch",
		"run result names another architecture",
	);
	if (run.kind !== "negative-path") {
		identity(sameCfdRuntimeIdentity(run.runtimeIdentity, observation.runtimeIdentity),
			"identity-runtime-mismatch", "run result has no matching observed solver runtime identity");
		identity(validRuntimeCapture(observation.runtimeCapture),
			"runtime-capture-invalid", "run result has no bounded supported runtime capture");
	}
	identity(observation.preset === run.preset, "identity-preset-mismatch", "run result names another preset");
	identity(
		sameConditions(observation.conditions, run.conditions),
		"identity-conditions-mismatch",
		"run result names other operating conditions",
	);
	identity(
		observation.geometryDigest === run.geometryDigest,
		"identity-geometry-digest-mismatch",
		"run result used another geometry digest",
	);
	identity(
		observation.meshDigest === run.meshDigest,
		"identity-mesh-digest-mismatch",
		"run result used another mesh digest",
	);
	identity(
		observation.configDigest === run.configDigest,
		"identity-config-digest-mismatch",
		"run result used another config digest",
	);
	identity(
		sameCommand(observation.command, run.command),
		"identity-command-mismatch",
		"run result used another command",
	);
	if (run.kind === "negative-path") {
		if (observation.status !== "failed" || observation.failureCode !== run.expectedFailure) {
			valid = false;
			failures.push(
				failure(
					"negative-path-mismatch",
					`expected ${run.expectedFailure}, observed ${observation.failureCode ?? observation.status}`,
					run.id,
				),
			);
		}
	} else if (observation.status !== "completed") {
		valid = false;
		failures.push(
			failure(
				"run-failed",
				`qualification run failed with ${observation.failureCode ?? "an unknown failure"}`,
				run.id,
			),
		);
	} else {
		if (!coefficientsFinite(observation.coefficients)) {
			valid = false;
			failures.push(failure("run-output-malformed", "run coefficients are missing or non-finite", run.id));
		}
		if (typeof observation.residualPassed !== "boolean" || typeof observation.forceWindowPassed !== "boolean") {
			valid = false;
			failures.push(failure("run-output-malformed", "run convergence evidence is incomplete", run.id));
		}
		if (maximumYPlus !== undefined && (!observation.nearWall
			|| !Number.isFinite(observation.nearWall.maximumYPlus)
			|| observation.nearWall.maximumYPlus > maximumYPlus)) {
			// A wall acceptance failure does not invalidate finite coefficients or
			// convergence measurements. Keep those independent criteria truthful.
			failures.push(failure("run-wall-resolution-failed",
				`each completed qualification run requires measured maximum wall y+ <= ${maximumYPlus}`, run.id));
		}
	}
	for (const [label, bytes, maximum] of [
		["history", observation.history, QUALIFICATION_HISTORY_BYTE_LIMIT],
		["log", observation.log, QUALIFICATION_LOG_BYTE_LIMIT],
		["surface", observation.surface?.bytes, QUALIFICATION_SURFACE_BYTE_LIMIT],
	] as const) {
		if (!fileBytesValid(bytes, maximum)) {
			valid = false;
			failures.push(failure("artifact-size-invalid", `${label} output is empty or exceeds its byte limit`, run.id));
		}
	}
	if (
		observation.surface
		&& (basename(observation.surface.filename) !== observation.surface.filename
			|| !isSafeQualificationRelativePath(observation.surface.filename))
	) {
		valid = false;
		failures.push(failure("artifact-path-invalid", "surface output filename is unsafe", run.id));
	}
	if (observation.surface && typeof observation.surface.passed !== "boolean") {
		valid = false;
		failures.push(failure("run-output-malformed", "surface comparison status is missing", run.id));
	}
	if (
		observation.nearWall
		&& (!Number.isFinite(observation.nearWall.firstCellHeight)
			|| observation.nearWall.firstCellHeight <= 0
			|| !Number.isFinite(observation.nearWall.maximumYPlus)
			|| observation.nearWall.maximumYPlus < 0)
	) {
		valid = false;
		failures.push(failure("run-output-malformed", "near-wall evidence is invalid", run.id));
	}
	return valid;
}

function coefficientSpan(values: readonly QualificationCoefficients[]): QualificationCoefficients {
	if (values.length === 0) return Object.freeze({ CL: 0, CD: 0, CM: 0 });
	const span = (key: keyof QualificationCoefficients): number => {
		let minimum = values[0][key];
		let maximum = minimum;
		for (let index = 1; index < values.length; index++) {
			const value = values[index][key];
			if (value < minimum) minimum = value;
			if (value > maximum) maximum = value;
		}
		return precise(maximum - minimum);
	};
	return Object.freeze({ CL: span("CL"), CD: span("CD"), CM: span("CM") });
}

function insideLimits(values: QualificationCoefficients, limits: QualificationCoefficients): boolean {
	return values.CL <= limits.CL && values.CD <= limits.CD && values.CM <= limits.CM;
}

function coefficientError(
	observed: QualificationCoefficients | undefined,
	reference: QualificationCoefficients | undefined,
): QualificationCoefficients {
	if (!observed || !reference) return Object.freeze({ CL: 0, CD: 0, CM: 0 });
	return Object.freeze({
		CL: precise(Math.abs(observed.CL - reference.CL)),
		CD: precise(Math.abs(observed.CD - reference.CD)),
		CM: precise(Math.abs(observed.CM - reference.CM)),
	});
}

/** Equal-ratio Richardson estimate, including the error on every selectable mesh.
 * https://www.grc.nasa.gov/www/wind/valid/tutorial/spatconv.html
 * A positive observed order alone does not bound the discretization error.
 */
export function calculateGridConvergence(
	coarse: QualificationCoefficients | undefined,
	medium: QualificationCoefficients | undefined,
	fine: QualificationCoefficients | undefined,
	refinementRatio: number,
	coefficientTolerance: QualificationCoefficients,
): NonNullable<QualificationEvidence["meshFamily"]>["asymptotic"] {
	const unavailable = Object.freeze({ passed: false, observedOrder: null, gci: null });
	if (!coarse || !medium || !fine || !Number.isFinite(refinementRatio) || refinementRatio <= 1) {
		return unavailable;
	}
	let observedOrder = Number.POSITIVE_INFINITY;
	let maximumGci = 0;
	let relativeGciAvailable = true;
	const estimates = {
		coarse: { CL: 0, CD: 0, CM: 0 },
		medium: { CL: 0, CD: 0, CM: 0 },
		fine: { CL: 0, CD: 0, CM: 0 },
	};
	for (const coefficient of ["CL", "CD", "CM"] as const) {
		if (
			![coarse[coefficient], medium[coefficient], fine[coefficient], coefficientTolerance[coefficient]].every(Number.isFinite)
			|| coefficientTolerance[coefficient] <= 0
		) return unavailable;
		const coarseDifference = coarse[coefficient] - medium[coefficient];
		const fineDifference = medium[coefficient] - fine[coefficient];
		if (
			coarseDifference === 0
			|| fineDifference === 0
			|| Math.sign(coarseDifference) !== Math.sign(fineDifference)
		) {
			return unavailable;
		}
		const order = Math.log(Math.abs(coarseDifference / fineDifference)) / Math.log(refinementRatio);
		const ratioPower = refinementRatio ** order;
		const denominator = ratioPower - 1;
		if (!Number.isFinite(order) || order <= 0 || !Number.isFinite(denominator) || denominator <= 0) {
			return unavailable;
		}
		estimates.fine[coefficient] = 1.25 * Math.abs(fineDifference) / denominator;
		estimates.medium[coefficient] = estimates.fine[coefficient] * ratioPower;
		estimates.coarse[coefficient] = estimates.medium[coefficient] * ratioPower;
		if (!Object.values(estimates).every(level => Number.isFinite(level[coefficient]))) return unavailable;
		const gci = estimates.fine[coefficient] / Math.abs(fine[coefficient]);
		if (!Number.isFinite(gci)) relativeGciAvailable = false;
		else if (gci > maximumGci) maximumGci = gci;
		if (order < observedOrder) observedOrder = order;
	}
	return Object.freeze({
		passed: Object.values(estimates).every(level => insideLimits(level, coefficientTolerance)),
		observedOrder: precise(observedOrder),
		gci: relativeGciAvailable ? precise(maximumGci) : null,
		gridError: Object.freeze({
			method: "equal-ratio-richardson" as const,
			factorOfSafety: 1.25 as const,
			coefficientTolerance: Object.freeze({ ...coefficientTolerance }),
			estimates: Object.freeze({
				coarse: Object.freeze(estimates.coarse),
				medium: Object.freeze(estimates.medium),
				fine: Object.freeze(estimates.fine),
			}),
		}),
	});
}

function jsonBytes(value: unknown): Uint8Array {
	return textEncoder.encode(`${JSON.stringify(value, null, 2)}\n`);
}

function manifestPatch(current: string, candidate: string): string {
	if (current === candidate) return "";
	const currentLines = current.trimEnd().split("\n");
	const candidateLines = candidate.trimEnd().split("\n");
	return `${[
		"--- a/src/integrations/cfd/qualification/support-manifest.json",
		"+++ b/src/integrations/cfd/qualification/support-manifest.json",
		`@@ -1,${currentLines.length} +1,${candidateLines.length} @@`,
		...currentLines.map((line) => `-${line}`),
		...candidateLines.map((line) => `+${line}`),
	].join("\n")}\n`;
}

function candidateSupportFiles(
	currentInput: SupportManifest,
	evidence: QualificationEvidence,
	generatedAt: string,
): readonly BufferedFile[] {
	const current = parseSupportManifest(currentInput);
	const failedTupleId = qualificationTupleId(evidence);
	const payload: Omit<SupportManifest, "revision"> = {
		schemaVersion: current.schemaVersion,
		generatedAt,
		disabledPresets: [...current.disabledPresets],
		entries: current.entries.filter((entry) => evidence.runtimeIdentity
			? entry.id !== failedTupleId
			: qualificationTupleId({ ...entry, runtimeIdentity: undefined }) !== failedTupleId),
	};
	const candidate = parseSupportManifest({
		...payload,
		revision: computeSupportManifestRevision(payload),
	});
	const currentText = serializeSupportManifest(current);
	const candidateText = serializeSupportManifest(candidate);
	return Object.freeze([
		Object.freeze({
			path: "summary/candidate-support-manifest.json",
			bytes: textEncoder.encode(candidateText),
		}),
		Object.freeze({
			path: "summary/support-manifest.patch",
			bytes: textEncoder.encode(manifestPatch(currentText, candidateText)),
		}),
	]);
}

async function destinationExists(path: string): Promise<boolean> {
	try {
		await lstat(path);
		return true;
	} catch (cause) {
		if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw cause;
	}
}

function tupleFromRun(run: QualificationRunSpec): QualificationTuple {
	return Object.freeze({
		backend: run.backend,
		distributionFamily: run.distributionFamily,
		backendVersion: run.backendVersion,
		platform: run.platform,
		architecture: run.architecture,
		runtimeIdentity: cfdRuntimeIdentitySchema.optional().parse(run.runtimeIdentity),
	});
}

function sameRunIdentity(left: QualificationRunSpec, right: QualificationRunSpec): boolean {
	return (
		left.id === right.id
		&& left.sequence === right.sequence
		&& left.caseId === right.caseId
		&& left.caseDirectoryId === right.caseDirectoryId
		&& left.kind === right.kind
		&& left.preset === right.preset
		&& left.cleanCase === right.cleanCase
		&& left.geometryDigest === right.geometryDigest
		&& left.meshLevel === right.meshLevel
		&& left.meshDigest === right.meshDigest
		&& sameConditions(left.conditions, right.conditions)
		&& left.perturbationAxis === right.perturbationAxis
		&& left.perturbationSide === right.perturbationSide
		&& left.perturbationValue === right.perturbationValue
		&& left.expectedFailure === right.expectedFailure
	);
}

function expectedRunIds(definition: QualificationCaseDefinition): readonly string[] {
	const ids = [
		"mesh-coarse",
		"mesh-medium",
		"mesh-fine",
		"repeat-medium-1",
		"repeat-medium-2",
		"repeat-medium-3",
	];
	for (const axis of QUALIFICATION_PERTURBATION_AXES) {
		if (!definition.perturbations[axis]) continue;
		ids.push(`perturb-${axis}-lower`, `perturb-${axis}-upper`);
	}
	for (const kind of QUALIFICATION_NEGATIVE_PATHS) ids.push(`negative-${kind}`);
	return ids;
}

function validatePlan(
	plan: readonly QualificationRunSpec[],
	definition: QualificationCaseDefinition,
): QualificationTuple {
	if (plan.length === 0) throw new TypeError("qualification plan must not be empty");
	const expectedIds = expectedRunIds(definition);
	if (
		plan.length !== expectedIds.length
		|| plan.some((run, index) => run.id !== expectedIds[index])
	) {
		throw new TypeError("qualification plan does not use the fixed order of runs");
	}
	const tuple = tupleFromRun(plan[0]);
	const byId = new Map(plan.map((run) => [run.id, run]));
	const ids = new Set<string>();
	const directories = new Set<string>();
	for (let index = 0; index < plan.length; index++) {
		const run = plan[index];
		if (run.sequence !== index) throw new TypeError("qualification plan sequence is not contiguous");
		if (ids.has(run.id)) throw new TypeError(`qualification run ID is duplicated: ${run.id}`);
		if (
			run.caseDirectoryId === "."
			|| run.caseDirectoryId === ".."
			|| basename(run.caseDirectoryId) !== run.caseDirectoryId
			|| run.caseDirectoryId.includes("\\")
			|| !isSafeQualificationRelativePath(run.caseDirectoryId)
		) {
			throw new TypeError(`qualification case directory must be one safe relative segment: ${run.caseDirectoryId}`);
		}
		if (directories.has(run.caseDirectoryId)) {
			throw new TypeError(`qualification case directory is reused: ${run.caseDirectoryId}`);
		}
		ids.add(run.id);
		directories.add(run.caseDirectoryId);
		if (!run.cleanCase) throw new TypeError(`qualification run is not clean: ${run.id}`);
		if (
			run.backend !== tuple.backend
			|| run.distributionFamily !== tuple.distributionFamily
			|| run.backendVersion !== tuple.backendVersion
			|| run.platform !== tuple.platform
			|| run.architecture !== tuple.architecture
			|| (run.runtimeIdentity !== undefined || tuple.runtimeIdentity !== undefined)
				&& !sameCfdRuntimeIdentity(run.runtimeIdentity, tuple.runtimeIdentity)
		) {
			throw new TypeError("qualification plan contains more than one backend tuple");
		}
	}
	const expected = buildQualificationPlan({
		caseDefinition: definition,
		tuple,
		cleanRepeats: 3,
		declareRun(draft) {
			const run = byId.get(draft.id)!;
			return { configDigest: run.configDigest, command: run.command };
		},
	});
	if (plan.some((run, index) => !sameRunIdentity(run, expected[index]))) {
		throw new TypeError("qualification plan identity differs from the declared case");
	}
	const medium = byId.get("mesh-medium")!;
	for (const repeat of plan) {
		if (repeat.kind !== "repeat") continue;
		if (repeat.configDigest !== medium.configDigest) {
			throw new TypeError("qualification repeat identity differs from the declared medium run");
		}
	}
	return tuple;
}

function rawObservation(observation: QualificationRunObservation): Readonly<Record<string, unknown>> {
	return Object.freeze({
		runId: observation.runId,
		caseDirectoryId: observation.caseDirectoryId,
		backend: observation.backend,
		distributionFamily: observation.distributionFamily,
		backendVersion: observation.backendVersion,
		platform: observation.platform,
		architecture: observation.architecture,
		runtimeIdentity: observation.runtimeIdentity,
		runtimeCapture: observation.runtimeCapture ? {
			provenance: observation.runtimeCapture.provenance,
			sha256: digest(observation.runtimeCapture.trace),
			bytes: observation.runtimeCapture.trace.byteLength,
		} : undefined,
		preset: observation.preset,
		conditions: observation.conditions,
		geometryDigest: observation.geometryDigest,
		meshDigest: observation.meshDigest,
		configDigest: observation.configDigest,
		command: observation.command,
		status: observation.status,
		failureCode: observation.failureCode,
		coefficients: observation.coefficients,
		residualPassed: observation.residualPassed,
		forceWindowPassed: observation.forceWindowPassed,
			surface: observation.surface
			? Object.freeze({
				filename: observation.surface.filename,
				sha256: digest(observation.surface.bytes),
				bytes: observation.surface.bytes.byteLength,
				passed: observation.surface.passed,
			})
			: undefined,
		nearWall: observation.nearWall,
	});
}

async function publishTransaction(
	outputDirectory: string,
	files: readonly BufferedFile[],
	evidenceBytes: Uint8Array,
	summaryBytes: Uint8Array,
): Promise<void> {
	await mkdir(dirname(outputDirectory), { recursive: true });
	if (await destinationExists(outputDirectory)) {
		throw new Error(`qualification output already exists: ${outputDirectory}`);
	}
	const stagingDirectory = join(
		dirname(outputDirectory),
		`${basename(outputDirectory)}.staging-${randomUUID()}`,
	);
	await mkdir(stagingDirectory, { mode: 0o700 });
	try {
		const checksummed = [
			...files,
			{ path: "evidence.json", bytes: evidenceBytes },
			{ path: "summary.json", bytes: summaryBytes },
		];
		const paths = new Set<string>();
		for (const file of checksummed) {
			if (!isSafeQualificationRelativePath(file.path) || paths.has(file.path)) {
				throw new Error(`qualification output path is unsafe or duplicated: ${file.path}`);
			}
			paths.add(file.path);
		}
		const checksumLines = [...checksummed]
			.sort((left, right) => compareText(left.path, right.path))
			.map((file) => `${digest(file.bytes)}  ${file.path}`);
		await writeFile(join(stagingDirectory, "SHA256SUMS"), `${checksumLines.join("\n")}\n`, {
			encoding: "utf8",
			flag: "wx",
			mode: 0o600,
		});
		await writeFile(join(stagingDirectory, "evidence.json"), evidenceBytes, { flag: "wx", mode: 0o600 });
		const directories = new Set(files.map((file) => dirname(file.path)).filter((path) => path !== "."));
		for (const directory of [...directories].sort(compareText)) {
			await mkdir(join(stagingDirectory, directory), { recursive: true, mode: 0o700 });
		}
		for (const file of [...files].sort((left, right) => compareText(left.path, right.path))) {
			await writeFile(join(stagingDirectory, file.path), file.bytes, { flag: "wx", mode: 0o600 });
		}
		await writeFile(join(stagingDirectory, "summary.json"), summaryBytes, { flag: "wx", mode: 0o600 });
		await rename(stagingDirectory, outputDirectory);
	} catch (cause) {
		await rm(stagingDirectory, { recursive: true, force: true });
		throw cause;
	}
}

export async function runQualificationTransaction(
	options: RunQualificationTransactionOptions,
): Promise<QualificationTransactionResult> {
	if (await destinationExists(options.outputDirectory)) {
		throw new Error(`qualification output already exists: ${options.outputDirectory}`);
	}
	if (
		!isSafeQualificationRelativePath(options.artifactPathPrefix)
		|| options.artifactPathPrefix.endsWith("/")
		|| options.artifactPathPrefix.endsWith("\\")
	) {
		throw new TypeError("qualification artifact path prefix must be safe, relative, and normalized");
	}
	const plan = options.plan.map((run) => Object.freeze({
		...run,
		runtimeIdentity: cfdRuntimeIdentitySchema.optional().parse(run.runtimeIdentity),
	}));
	const tuple = validatePlan(plan, options.caseDefinition);
	const generatedAtDate = (options.now ?? (() => new Date()))();
	if (!Number.isFinite(generatedAtDate.getTime())) throw new TypeError("qualification time must be valid");
	const generatedAt = generatedAtDate.toISOString();
	const transactionFailures: QualificationSummaryFailure[] = [];
	const records: QualificationRunRecord[] = [];
	const workspace = await mkdtemp(join(tmpdir(), "aerotui-cfd-qualification-"));
	try {
		for (const run of plan) {
			const caseDirectory = join(workspace, run.caseDirectoryId);
			await mkdir(caseDirectory, { mode: 0o700 });
			let observation: QualificationRunObservation;
			try {
				observation = snapshotRuntimeObservation(await options.executeRun(run, caseDirectory));
			} catch (cause) {
				observation = thrownObservation(run, cause);
			}
			const valid = validateObservation(run, observation, transactionFailures, options.caseDefinition.nearWallMaximumYPlus);
			records.push(Object.freeze({ run, observation, valid }));
		}
	} finally {
		await rm(workspace, { recursive: true, force: true });
	}

	const bufferedFiles: BufferedFile[] = [];
	const generatedArtifactDigests: Record<string, string> = { ...options.caseDefinition.artifactDigests };
	const wallRuns = records.filter(({ run }) => run.kind !== "negative-path").map((record) => Object.freeze({
		runId: record.run.id,
		...record.observation.nearWall,
		passed: record.valid && record.observation.status === "completed"
			&& options.caseDefinition.nearWallMaximumYPlus !== undefined
			&& record.observation.nearWall !== undefined
			&& record.observation.nearWall.maximumYPlus <= options.caseDefinition.nearWallMaximumYPlus,
	}));
	const runtimeObservations: NonNullable<QualificationEvidence["runtimeObservations"]> = [];
	let surfaceArtifact: NonNullable<QualificationEvidence["surfaceEvidence"]> | undefined;
	let nearWallArtifact: NonNullable<QualificationEvidence["nearWallEvidence"]> | undefined;
	for (const record of records) {
		const root = `raw/${record.run.caseDirectoryId}`;
		bufferedFiles.push(Object.freeze({ path: `${root}/result.json`, bytes: jsonBytes(rawObservation(record.observation)) }));
		const capture = record.observation.runtimeCapture;
		if (record.run.kind !== "negative-path" && record.observation.runtimeIdentity && validRuntimeCapture(capture) && capture) {
			const path = `${root}/runtime.trace`;
			const evidencePath = `${options.artifactPathPrefix}/${path}`;
			const sha256 = digest(capture.trace);
			bufferedFiles.push(Object.freeze({ path, bytes: capture.trace }));
			generatedArtifactDigests[evidencePath] = sha256;
			runtimeObservations.push({
				runId: record.run.id,
				runtimeSha256: record.observation.runtimeIdentity.sha256,
				capture: capture.provenance,
				artifact: { path: evidencePath, sha256 },
			});
		}
		if (record.observation.history && fileBytesValid(record.observation.history, QUALIFICATION_HISTORY_BYTE_LIMIT)) {
			bufferedFiles.push(Object.freeze({ path: `${root}/history.json`, bytes: record.observation.history }));
		}
		if (record.observation.log && fileBytesValid(record.observation.log, QUALIFICATION_LOG_BYTE_LIMIT)) {
			bufferedFiles.push(Object.freeze({ path: `${root}/solver.log`, bytes: record.observation.log }));
		}
		if (
			record.run.id === "mesh-medium"
			&& record.valid
			&& record.observation.surface
			&& fileBytesValid(record.observation.surface.bytes, QUALIFICATION_SURFACE_BYTE_LIMIT)
		) {
			const path = `${root}/${record.observation.surface.filename}`;
			const evidencePath = `${options.artifactPathPrefix}/${path}`;
			const sha256 = digest(record.observation.surface.bytes);
			bufferedFiles.push(Object.freeze({ path, bytes: record.observation.surface.bytes }));
			generatedArtifactDigests[evidencePath] = sha256;
			surfaceArtifact = Object.freeze({
				kind: "cp",
				passed: record.observation.surface.passed,
				artifact: Object.freeze({ path: evidencePath, sha256 }),
			});
		}
		if (record.run.id === "mesh-medium" && record.valid && record.observation.nearWall) {
			const path = `${root}/near-wall.json`;
			const bytes = jsonBytes({
				...record.observation.nearWall,
				maximumYPlusLimit: options.caseDefinition.nearWallMaximumYPlus,
				runs: wallRuns,
			});
			const evidencePath = `${options.artifactPathPrefix}/${path}`;
			const sha256 = digest(bytes);
			bufferedFiles.push(Object.freeze({ path, bytes }));
			generatedArtifactDigests[evidencePath] = sha256;
			nearWallArtifact = Object.freeze({
				passed:
					wallRuns.length > 0 && wallRuns.every(({ passed }) => passed)
					&& options.caseDefinition.nearWallFirstCellHeight !== undefined
					&& options.caseDefinition.nearWallMaximumYPlus !== undefined
					&& record.observation.nearWall.firstCellHeight
						=== options.caseDefinition.nearWallFirstCellHeight
					&& record.observation.nearWall.maximumYPlus
						<= options.caseDefinition.nearWallMaximumYPlus,
				firstCellHeight: record.observation.nearWall.firstCellHeight,
				maximumYPlus: record.observation.nearWall.maximumYPlus,
				artifact: Object.freeze({ path: evidencePath, sha256 }),
			});
		}
	}

	const validCompleted = (record: QualificationRunRecord | undefined): QualificationRunObservation | undefined =>
		record?.valid && record.observation.status === "completed" ? record.observation : undefined;
	const findRun = (id: string): QualificationRunRecord | undefined =>
		records.find((record) => record.run.id === id);
	const coarse = validCompleted(findRun("mesh-coarse"));
	const medium = validCompleted(findRun("mesh-medium"));
	const fine = validCompleted(findRun("mesh-fine"));
	const gridConvergence = calculateGridConvergence(
		coarse?.coefficients,
		medium?.coefficients,
		fine?.coefficients,
		options.caseDefinition.meshFamily.refinementRatio,
		options.caseDefinition.coefficientTolerance,
	);
	const repeatRecords = records.filter(
		(record) => record.run.kind === "repeat" && record.valid && record.observation.status === "completed",
	);
	const repeats = repeatRecords.map((record) => ({
		clean: true,
		configDigest: record.observation.configDigest,
		meshDigest: record.observation.meshDigest,
		CL: record.observation.coefficients!.CL,
		CD: record.observation.coefficients!.CD,
		CM: record.observation.coefficients!.CM,
	}));
	const maximumSpan = coefficientSpan(repeats);
	const repeatability = Object.freeze({
		passed: repeats.length >= 3 && insideLimits(maximumSpan, options.caseDefinition.repeatabilityLimits),
		maximumSpan,
		limits: options.caseDefinition.repeatabilityLimits,
	});
	const coefficientErrors = coefficientError(
		medium?.coefficients,
		options.caseDefinition.referenceCoefficients,
	);
	const coefficients = Object.freeze({
		passed:
			Boolean(medium?.coefficients)
			&& Boolean(options.caseDefinition.referenceCoefficients)
			&& insideLimits(coefficientErrors, options.caseDefinition.coefficientTolerance),
		error: coefficientErrors,
		tolerance: options.caseDefinition.coefficientTolerance,
	});
	const regularRecords = records.filter((record) => record.run.kind !== "negative-path");
	const convergence = Object.freeze({
		residualPassed:
			regularRecords.length > 0
			&& regularRecords.every(
				(record) => record.valid && record.observation.residualPassed === true,
			),
		forceWindowPassed:
			regularRecords.length > 0
			&& regularRecords.every(
				(record) => record.valid && record.observation.forceWindowPassed === true,
			),
		policyDigest: digest(
			JSON.stringify(options.plan.map((run) => [run.id, run.configDigest])),
		),
	});
	const perturbations = QUALIFICATION_PERTURBATION_AXES.flatMap((axis) => {
		const pair = options.caseDefinition.perturbations[axis];
		if (!pair) return [];
		const lower = findRun(`perturb-${axis}-lower`);
		const upper = findRun(`perturb-${axis}-upper`);
		const lowerCoefficients = validCompleted(lower)?.coefficients;
		const upperCoefficients = validCompleted(upper)?.coefficients;
		const responseSpan = coefficientSpan(
			[medium?.coefficients, lowerCoefficients, upperCoefficients].filter(
				(value): value is QualificationCoefficients => value !== undefined,
			),
		);
		return [
			Object.freeze({
				axis,
				lower: pair.lower.value,
				upper: pair.upper.value,
				passed:
					Boolean(lowerCoefficients)
					&& Boolean(upperCoefficients)
					&& pair.lower.value < pair.upper.value
					&& options.caseDefinition.perturbationMaximumSpan !== undefined
					&& insideLimits(responseSpan, options.caseDefinition.perturbationMaximumSpan),
			}),
		];
	});
	const negativePaths = QUALIFICATION_NEGATIVE_PATHS.map((kind) => {
		const record = findRun(`negative-${kind}`);
		return Object.freeze({
			kind,
			passed:
				Boolean(record?.valid)
				&& record?.observation.status === "failed"
				&& record.observation.failureCode === kind,
		});
	});
	const meshEvidence = Object.freeze({
		geometryDigest: options.caseDefinition.geometryDigest,
		refinementRatio: options.caseDefinition.meshFamily.refinementRatio,
		levels: options.caseDefinition.meshFamily.levels.map((level) => Object.freeze({ ...level })),
		asymptotic: gridConvergence,
	});
	const evidenceBase = {
		schemaVersion: 1 as const,
		id: [
			tuple.backend,
			tuple.distributionFamily,
			tuple.backendVersion,
			tuple.platform,
			tuple.architecture,
			options.caseDefinition.preset,
			tuple.runtimeIdentity?.sha256 ?? "unverified",
			"v1",
		].join("-"),
		backend: tuple.backend,
		distributionFamily: tuple.distributionFamily,
		backendVersion: tuple.backendVersion,
		platform: tuple.platform,
		architecture: tuple.architecture,
		runtimeIdentity: tuple.runtimeIdentity,
		runtimeObservations,
		preset: options.caseDefinition.preset,
		generatedAt,
		...(options.caseDefinition.validUntil ? { validUntil: options.caseDefinition.validUntil } : {}),
		reference: options.caseDefinition.reference,
		operatingConditions: options.caseDefinition.operatingConditions,
		meshFamily: meshEvidence,
		model: options.caseDefinition.model,
		convergence,
		repeats,
		repeatability,
		coefficients,
		...(surfaceArtifact ? { surfaceEvidence: surfaceArtifact } : {}),
		...(nearWallArtifact ? { nearWallEvidence: nearWallArtifact } : {}),
		perturbations,
		negativePaths,
		...(options.caseDefinition.review ? { review: options.caseDefinition.review } : {}),
	};
	let evidence = qualificationEvidenceSchema.parse({
		...evidenceBase,
		status: transactionFailures.length === 0 ? "passed" : "failed",
	});
	let evaluation = evaluateQualificationEvidence(evidence, {
		now: generatedAt,
		artifactDigests: generatedArtifactDigests,
	});
	if (evidence.status === "passed" && !evaluation.qualified) {
		evidence = qualificationEvidenceSchema.parse({ ...evidence, status: "failed" });
		evaluation = evaluateQualificationEvidence(evidence, {
			now: generatedAt,
			artifactDigests: generatedArtifactDigests,
		});
	}
	const failures = Object.freeze([
		...transactionFailures,
		...evaluation.failures.map((entry) => failure(entry.code, entry.message)),
	]);
	const summary: QualificationSummary = Object.freeze({
		schemaVersion: 1,
		caseId: options.caseDefinition.id,
		generatedAt,
		tuple,
		runCount: records.length,
		complete: transactionFailures.length === 0,
		qualified: evaluation.qualified,
		failures,
	});
	if (options.supportManifest && !evaluation.qualified) {
		bufferedFiles.push(
			...candidateSupportFiles(
				options.supportManifest,
				evidence,
				generatedAt,
			),
		);
	}
	await publishTransaction(
		options.outputDirectory,
		bufferedFiles,
		jsonBytes(evidence),
		jsonBytes(summary),
	);
	return Object.freeze({ evidence, summary, outputDirectory: options.outputDirectory });
}
