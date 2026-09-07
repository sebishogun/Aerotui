import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { CfdBackend, CfdCapabilityReport, CfdPreparedCase } from "../../src/integrations/cfd/backend";
import { CfdError } from "../../src/integrations/cfd/errors";
import { LOW_SPEED_SA_WALL_RESOLUTION } from "../../src/integrations/cfd/wall-resolution";
import {
	createOpenFOAMLowSpeedCaseDefinition,
	renderOpenFOAMLowSpeedCase,
} from "../../src/integrations/cfd/openfoam/case";
import { createActivatedOpenFOAMCommand } from "../../src/integrations/cfd/openfoam/command";
import {
	OPENFOAM_LOW_SPEED_STEADY_PRESET,
	type SupportedOpenFOAMDistribution,
} from "../../src/integrations/cfd/openfoam/presets";
import { getCfdBackend, registerBuiltInCfdBackends } from "../../src/integrations/cfd/registry";
import {
	buildQualificationPlan,
	exerciseQualificationNegativePath,
	qualificationSurfaceFilename,
	runQualificationTransaction,
	type QualificationCaseDefinition,
	type QualificationRunObservation,
	type QualificationRunSpec,
	type QualificationTuple,
} from "../../src/integrations/cfd/qualification/runner";
import { loadBundledSupportManifest } from "../../src/integrations/cfd/qualification/manifest";
import { createSu2LowSpeedConfig, renderSu2Config } from "../../src/integrations/cfd/su2/config";
import { SU2_LOW_SPEED_STEADY_PRESET } from "../../src/integrations/cfd/su2/presets";
import {
	createCfdRequest,
	type CfdBackendId,
	type CfdGeometrySnapshot,
	type CfdRequest,
	type CfdResult,
} from "../../src/integrations/cfd/types";
import { canonicalizeCfdGeometry } from "../../src/integrations/cfd/geometry";

const repositoryRoot = resolve(import.meta.dir, "../..");
const qualificationAssetRoot = resolve(
	repositoryRoot,
	"src",
	"integrations",
	"cfd",
	"assets",
	"qualification",
);
const supportedCaseId = "naca0012-re6m-m015";
const maximumArtifactBytes = 64 * 1024 * 1024;
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const referenceSchema = z
	.object({
		schemaVersion: z.literal(1),
		id: z.literal(supportedCaseId),
		source: z
			.object({
				pageUrl: z.string().url(),
				retrievedAt: z.string().datetime(),
				citation: z.string().min(1),
			})
			.passthrough(),
		redistribution: z
			.object({
				sourceSpdxId: z.string().min(1),
				allowsRedistribution: z.boolean(),
				licenseUrl: z.string().url(),
			})
			.passthrough(),
		geometry: z
			.object({
				name: z.string().min(1),
				definition: z.string().min(1),
				formula: z
					.object({
						scale: z.number().positive(),
						coefficients: z.tuple([
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
						]),
					})
					.strict(),
				sampling: z
					.object({ kind: z.literal("cosine"), pointsPerSide: z.number().int().min(33) })
					.strict(),
			})
			.strict(),
		operatingConditions: z
			.object({
				alphaDegrees: z.number().finite(),
				reynoldsNumber: z.number().positive(),
				machNumber: z.number().nonnegative(),
			})
			.passthrough(),
		uncertainty: z
			.object({
				publishedBoundsAvailable: z.literal(false),
				rationale: z.string().trim().min(1),
				observedForceHalfRange: z
					.object({ CL: z.number().nonnegative(), CD: z.number().nonnegative() })
					.strict(),
			})
			.passthrough(),
	})
	.passthrough();

const meshFamilySchema = z
	.object({
		schemaVersion: z.literal(1),
		caseId: z.literal(supportedCaseId),
		referenceSha256: sha256Schema,
		geometryDigest: sha256Schema,
		refinementRatio: z.number().gt(1),
		levels: z
			.array(
				z
					.object({
						level: z.enum(["coarse", "medium", "fine"]),
						path: z.string().min(1),
						compressedSha256: sha256Schema,
						meshSha256: sha256Schema,
						cellCount: z.number().int().positive(),
						parameters: z.object({ firstCellHeight: z.number().positive() }).passthrough(),
					})
					.passthrough(),
			)
			.length(3),
	})
	.passthrough();

interface QualificationArguments {
	readonly caseId: string;
	readonly backend: CfdBackendId;
	readonly backendVersion: string;
	readonly distributionFamily: "foundation" | "opencfd" | "su2";
	readonly cleanRepeats: number;
	readonly output?: string;
	readonly dryRun: boolean;
}

interface LoadedQualificationCase {
	readonly definition: QualificationCaseDefinition;
	readonly geometry: CfdGeometrySnapshot;
	readonly sourceMeshDigests: Readonly<Record<"coarse" | "medium" | "fine", string>>;
	readonly firstCellHeights: Readonly<Record<"coarse" | "medium" | "fine", number>>;
}

function digest(bytes: Uint8Array | string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function optionValue(arguments_: readonly string[], index: number, option: string): string {
	const value = arguments_[index + 1];
	if (!value || value.startsWith("--")) throw new Error(`${option} requires a value`);
	return value;
}

function parseArguments(argv: readonly string[]): QualificationArguments {
	const arguments_ = argv[0] === "--" ? argv.slice(1) : [...argv];
	let caseId: string | undefined;
	let backend: CfdBackendId | undefined;
	let backendVersion: string | undefined;
	let distributionFamily: "foundation" | "opencfd" | "su2" | undefined;
	let cleanRepeats = 3;
	let output: string | undefined;
	let dryRun = false;
	for (let index = 0; index < arguments_.length; index++) {
		const argument = arguments_[index];
		switch (argument) {
			case "--case":
				caseId = optionValue(arguments_, index, argument);
				index++;
				break;
			case "--backend": {
				const value = optionValue(arguments_, index, argument);
				if (value !== "openfoam" && value !== "su2") throw new Error(`unsupported backend: ${value}`);
				backend = value;
				index++;
				break;
			}
			case "--backend-version":
				backendVersion = optionValue(arguments_, index, argument);
				index++;
				break;
			case "--distribution": {
				const value = optionValue(arguments_, index, argument);
				if (value !== "foundation" && value !== "opencfd" && value !== "su2") {
					throw new Error(`unsupported distribution: ${value}`);
				}
				distributionFamily = value;
				index++;
				break;
			}
			case "--clean-repeats":
				cleanRepeats = Number(optionValue(arguments_, index, argument));
				index++;
				break;
			case "--output":
				output = optionValue(arguments_, index, argument);
				index++;
				break;
			case "--dry-run":
				dryRun = true;
				break;
			default:
				throw new Error(`unknown argument: ${argument}`);
		}
	}
	if (!caseId) throw new Error("--case is required");
	if (caseId !== supportedCaseId) throw new Error(`unknown qualification case: ${caseId}`);
	if (!backend) throw new Error("--backend is required");
	if (cleanRepeats !== 3) throw new Error("--clean-repeats must be exactly 3");
	if (!dryRun && !output) throw new Error("--output is required unless --dry-run is used");
	const expectedDistribution = backend === "su2" ? "su2" : (distributionFamily ?? "foundation");
	if (backend === "su2" && distributionFamily && distributionFamily !== "su2") {
		throw new Error("SU2 qualification requires --distribution su2");
	}
	if (backend === "openfoam" && distributionFamily === "su2") {
		throw new Error("OpenFOAM qualification requires foundation or opencfd distribution");
	}
	return Object.freeze({
		caseId,
		backend,
		backendVersion: backendVersion ?? (backend === "su2" ? "8.5.0" : "13"),
		distributionFamily: expectedDistribution,
		cleanRepeats,
		output,
		dryRun,
	});
}

function geometryFromReference(reference: z.infer<typeof referenceSchema>): CfdGeometrySnapshot {
	const { scale, coefficients } = reference.geometry.formula;
	const pointsPerSide = reference.geometry.sampling.pointsPerSide;
	const x = new Float64Array(pointsPerSide * 2 - 1);
	const y = new Float64Array(x.length);
	const thickness = (position: number): number => {
		if (position === 0 || position === 1) return 0;
		return scale
			* (coefficients[0] * Math.sqrt(position)
				+ coefficients[1] * position
				+ coefficients[2] * position ** 2
				+ coefficients[3] * position ** 3
				+ coefficients[4] * position ** 4);
	};
	for (let index = 0; index < pointsPerSide; index++) {
		const position = (1 + Math.cos((Math.PI * index) / (pointsPerSide - 1))) / 2;
		x[index] = position;
		y[index] = thickness(position);
	}
	for (let index = 1; index < pointsPerSide; index++) {
		const target = pointsPerSide - 1 + index;
		const position = (1 - Math.cos((Math.PI * index) / (pointsPerSide - 1))) / 2;
		x[target] = position;
		y[target] = -thickness(position);
	}
	return canonicalizeCfdGeometry({ name: reference.geometry.name, x, y });
}

function oneYearAfter(timestamp: string): string {
	const date = new Date(timestamp);
	date.setUTCFullYear(date.getUTCFullYear() + 1);
	return date.toISOString();
}

export async function loadQualificationCase(
	caseId: string,
	backend: CfdBackendId,
): Promise<LoadedQualificationCase> {
	const assetDirectory = resolve(qualificationAssetRoot, caseId);
	const referencePath = resolve(assetDirectory, "reference.json");
	const meshFamilyPath = resolve(assetDirectory, "mesh-family.json");
	const [referenceBytes, meshFamilyBytes] = await Promise.all([
		readFile(referencePath),
		readFile(meshFamilyPath),
	]);
	const reference = referenceSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(referenceBytes)));
	const meshFamily = meshFamilySchema.parse(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(meshFamilyBytes)),
	);
	if (digest(referenceBytes) !== meshFamily.referenceSha256) {
		throw new Error("canonical reference digest differs from mesh-family.json");
	}
	const geometry = geometryFromReference(reference);
	if (geometry.digest !== meshFamily.geometryDigest) {
		throw new Error("canonical geometry digest differs from mesh-family.json");
	}
	const artifactDigests: Record<string, string> = Object.create(null);
	const referenceRepositoryPath = relative(repositoryRoot, referencePath).split(sep).join("/");
	artifactDigests[referenceRepositoryPath] = digest(referenceBytes);
	const sourceMeshDigests: Partial<Record<"coarse" | "medium" | "fine", string>> = {};
	const firstCellHeights: Partial<Record<"coarse" | "medium" | "fine", number>> = {};
	const levels = await Promise.all(
		meshFamily.levels.map(async (level) => {
			const path = resolve(assetDirectory, level.path);
			const bytes = await readFile(path);
			if (digest(bytes) !== level.compressedSha256) {
				throw new Error(`canonical ${level.level} mesh digest differs from mesh-family.json`);
			}
			const repositoryPath = relative(repositoryRoot, path).split(sep).join("/");
			artifactDigests[repositoryPath] = level.compressedSha256;
			sourceMeshDigests[level.level] = level.meshSha256;
			firstCellHeights[level.level] = level.parameters.firstCellHeight;
			return Object.freeze({
				level: level.level,
				path: repositoryPath,
				sha256: level.compressedSha256,
				cellCount: level.cellCount,
			});
		}),
	);
	const observedForceHalfRange = reference.uncertainty.observedForceHalfRange;
	const model =
		backend === "su2"
			? {
					physicalModel: SU2_LOW_SPEED_STEADY_PRESET.physicalContract,
					numericalModel: "second-order finite volume",
					turbulenceModel: "Spalart-Allmaras",
				}
			: {
					physicalModel: OPENFOAM_LOW_SPEED_STEADY_PRESET.physicalModel,
					numericalModel: OPENFOAM_LOW_SPEED_STEADY_PRESET.numericalModel,
					turbulenceModel: OPENFOAM_LOW_SPEED_STEADY_PRESET.turbulenceModel,
				};
	return Object.freeze({
		geometry,
		sourceMeshDigests: Object.freeze(
			sourceMeshDigests as Record<"coarse" | "medium" | "fine", string>,
		),
		firstCellHeights: Object.freeze(
			firstCellHeights as Record<"coarse" | "medium" | "fine", number>,
		),
		definition: Object.freeze({
			id: caseId,
			preset: "low-speed-steady",
			geometryDigest: geometry.digest,
			operatingConditions: Object.freeze({
				alpha: reference.operatingConditions.alphaDegrees,
				reynolds: reference.operatingConditions.reynoldsNumber,
				mach: reference.operatingConditions.machNumber,
			}),
			reference: Object.freeze({
				sourceUrl: reference.source.pageUrl,
				citation: reference.source.citation,
				retrievedAt: reference.source.retrievedAt,
				redistribution: Object.freeze({
					licenseId: reference.redistribution.sourceSpdxId,
					termsUrl: reference.redistribution.licenseUrl,
					allowsRedistribution: reference.redistribution.allowsRedistribution,
				}),
				geometry: Object.freeze({
					name: reference.geometry.name,
					digest: geometry.digest,
					definition: reference.geometry.definition,
				}),
				uncertainty: Object.freeze({
					CL: null,
					CD: null,
					CM: null,
				}),
				uncertaintyRationale: reference.uncertainty.rationale,
				observedForceHalfRange: Object.freeze({ CL: observedForceHalfRange.CL, CD: observedForceHalfRange.CD }),
				artifact: Object.freeze({
					path: referenceRepositoryPath,
					sha256: digest(referenceBytes),
				}),
			}),
			meshFamily: Object.freeze({ refinementRatio: meshFamily.refinementRatio, levels: Object.freeze(levels) }),
			model: Object.freeze(model),
			coefficientTolerance: Object.freeze({
				// Diagnostic candidate thresholds, not experimental uncertainty.
				// Qualification still requires a separate reviewed assessment.
				CL: 0.02,
				CD: 0.002,
				CM: 0.02,
			}),
			repeatabilityLimits: Object.freeze({ CL: 0.001, CD: 0.0001, CM: 0.001 }),
			nearWallFirstCellHeight: firstCellHeights.medium,
			nearWallMaximumYPlus: LOW_SPEED_SA_WALL_RESOLUTION.maximumYPlus,
			perturbations: Object.freeze({
				alpha: Object.freeze({
					lower: Object.freeze({ value: reference.operatingConditions.alphaDegrees - 1 }),
					upper: Object.freeze({ value: reference.operatingConditions.alphaDegrees + 1 }),
				}),
				reynolds: Object.freeze({
					lower: Object.freeze({ value: Math.round(reference.operatingConditions.reynoldsNumber * 0.9) }),
					upper: Object.freeze({ value: Math.round(reference.operatingConditions.reynoldsNumber * 1.1) }),
				}),
				mach: Object.freeze({
					lower: Object.freeze({ value: 0.1 }),
					upper: Object.freeze({ value: 0.2 }),
				}),
			}),
			validUntil: oneYearAfter(reference.source.retrievedAt),
			artifactDigests: Object.freeze(artifactDigests),
		}),
	});
}

function requestForRun(run: QualificationRunSpec, geometry: CfdGeometrySnapshot): CfdRequest {
	return createCfdRequest({
		geometry,
		alpha: run.conditions.alpha,
		reynolds: run.conditions.reynolds,
		mach: run.conditions.mach,
		preset: run.preset,
		mesh: run.meshLevel,
		backend: run.backend,
		iterations: 2_000,
		convergence:
			run.backend === "openfoam"
				? OPENFOAM_LOW_SPEED_STEADY_PRESET.convergence
				: SU2_LOW_SPEED_STEADY_PRESET.convergence,
		output: { sampleEvery: 1, maximumSamples: 2_000 },
		retention: { retainCase: true, maximumAgeMs: 7 * 24 * 60 * 60 * 1_000 },
		fieldExport: { surface: true, volume: false, fields: ["p", "U", "nuTilda"] },
	});
}

function openFoamDeclaration(
	run: QualificationRunSpec,
	geometry: CfdGeometrySnapshot,
	capability?: CfdCapabilityReport,
): Readonly<{ configDigest: string; command: readonly string[] }> {
	if (run.distributionFamily !== "foundation" && run.distributionFamily !== "opencfd") {
		throw new TypeError(`unsupported OpenFOAM distribution: ${run.distributionFamily}`);
	}
	const family = run.distributionFamily as SupportedOpenFOAMDistribution;
	const request = requestForRun(run, geometry);
	const rendered = renderOpenFOAMLowSpeedCase(
		createOpenFOAMLowSpeedCaseDefinition(request, family),
	);
	const familyPreset = OPENFOAM_LOW_SPEED_STEADY_PRESET.families[family];
	const activationScript = capability?.activationScript ?? "<OPENFOAM_BASHRC>";
	const executable = capability?.executablePaths[familyPreset.executableName]
		?? familyPreset.executableName;
	return Object.freeze({
		configDigest: rendered.configDigest,
		command: createActivatedOpenFOAMCommand(
			activationScript,
			[executable],
			"aerotui-openfoam-owned",
		),
	});
}

function serializeHistory(result: CfdResult): Uint8Array {
	const fields: Record<string, number[]> = {};
	for (const name of Object.keys(result.residualHistory.fields).sort()) {
		fields[name] = Array.from(result.residualHistory.fields[name]);
	}
	return new TextEncoder().encode(
		`${JSON.stringify({
			coefficientHistory: {
				sample: Array.from(result.coefficientHistory.sample),
				CL: Array.from(result.coefficientHistory.CL),
				CD: Array.from(result.coefficientHistory.CD),
				CM: Array.from(result.coefficientHistory.CM),
			},
			residualHistory: { sample: Array.from(result.residualHistory.sample), fields },
		})}\n`,
	);
}

async function readBounded(path: string): Promise<Uint8Array> {
	const size = (await stat(path)).size;
	if (size <= 0 || size > maximumArtifactBytes) {
		throw new CfdError("malformed-output", `qualification artifact has invalid size: ${path}`, {
			retryable: false,
		});
	}
	return readFile(path);
}

function resultFailure(result: CfdResult): "cancellation" | "timeout" | "divergence" | "launch-failure" {
	if (result.status === "cancelled") return "cancellation";
	if (result.status === "timed-out") return "timeout";
	if (result.status === "diverged") return "divergence";
	return "launch-failure";
}

function convergenceChecks(result: CfdResult, request: CfdRequest): Readonly<{
	residualPassed: boolean;
	forceWindowPassed: boolean;
}> {
	let residualPassed = true;
	for (const field of Object.keys(request.convergence.residualLimits)) {
		const residual = result.convergence.residuals[field];
		if (residual === undefined || residual > request.convergence.residualLimits[field]) {
			residualPassed = false;
		}
	}
	const requiredSamples = Math.max(
		request.convergence.minimumSamples,
		request.convergence.windowSamples,
	);
	const span = result.convergence.windowSpan;
	const limits = request.convergence.maximumWindowSpan;
	return Object.freeze({
		residualPassed,
		forceWindowPassed:
			result.convergence.forceWindowSamples >= requiredSamples
			&& span.CL <= limits.CL
			&& span.CD <= limits.CD
			&& span.CM <= limits.CM,
	});
}

function releaseRejectedPreparedCase(prepared: CfdPreparedCase): void {
	const metadata = prepared.metadata as
		| { caseStore?: { completeCase(path: string): boolean; pruneCases(): readonly string[] } }
		| undefined;
	if (metadata?.caseStore?.completeCase(prepared.caseDir)) metadata.caseStore.pruneCases();
}

function backendUnavailable(capability: CfdCapabilityReport, tuple: QualificationTuple): CfdError | undefined {
	if (!capability.detected || !capability.available) {
		return new CfdError("missing-dependency", capability.unsupportedReasons[0] ?? `${tuple.backend} is unavailable`, {
			backend: tuple.backend,
			retryable: false,
		});
	}
	if (
		capability.backend !== tuple.backend
		|| capability.distributionFamily !== tuple.distributionFamily
		|| capability.version !== tuple.backendVersion
		|| capability.platform !== tuple.platform
		|| capability.architecture !== tuple.architecture
	) {
		return new CfdError("unsupported-request", "detected CFD installation differs from the declared qualification tuple", {
			backend: tuple.backend,
			retryable: false,
		});
	}
	return undefined;
}

async function executeBackendRun(
	run: QualificationRunSpec,
	caseDirectory: string,
	loaded: LoadedQualificationCase,
	backend: CfdBackend,
	capability: CfdCapabilityReport,
): Promise<QualificationRunObservation> {
	const unavailable = backendUnavailable(capability, run);
	if (unavailable) throw unavailable;
	if (run.kind === "negative-path" && run.expectedFailure) {
		await exerciseQualificationNegativePath({
			backend: run.backend,
			kind: run.expectedFailure,
			caseDirectory,
		});
	}
	const request = requestForRun(run, loaded.geometry);
	const validation = backend.validate(request, capability);
	if (!validation.supported) {
		throw new CfdError("unsupported-request", validation.reasons.join("; "), {
			backend: run.backend,
			retryable: false,
		});
	}
	const prepared = await backend.prepare(request, capability);
	const metadata = prepared.metadata as
		| {
				configDigest?: string;
				generatedMesh?: { metadata?: { digest?: string } };
			}
		| undefined;
	const observedSourceDigest = metadata?.generatedMesh?.metadata?.digest;
	const expectedSourceDigest = loaded.sourceMeshDigests[run.meshLevel];
	if (observedSourceDigest !== expectedSourceDigest || metadata?.configDigest !== run.configDigest) {
		releaseRejectedPreparedCase(prepared);
		throw new CfdError(
			observedSourceDigest === expectedSourceDigest ? "malformed-output" : "invalid-mesh",
			observedSourceDigest === expectedSourceDigest
				? `prepared ${run.backend} config digest differs from the declaration`
				: `prepared ${run.backend} mesh digest differs from the canonical mesh`,
			{ backend: run.backend, retryable: false },
		);
	}
	const result = await backend.execute(prepared);
	const checks = convergenceChecks(result, request);
	const surfaceArtifact = result.artifacts.find((artifact) => artifact.kind === "surface");
	const logArtifact = result.artifacts.find((artifact) => artifact.kind === "log");
	const surface = surfaceArtifact
		? Object.freeze({
				filename: qualificationSurfaceFilename(surfaceArtifact.path),
				bytes: await readBounded(surfaceArtifact.path),
				// Extraction alone is not a reviewed Cp comparison.
				passed: false,
			})
		: undefined;
	return Object.freeze({
		runId: run.id,
		caseDirectoryId: run.caseDirectoryId,
		backend: result.backend,
		distributionFamily: result.provenance.backendFamily,
		backendVersion: result.provenance.backendVersion,
		platform: capability.platform,
		architecture: capability.architecture,
		preset: result.provenance.preset,
		conditions: Object.freeze({
			alpha: result.provenance.conditions.alpha,
			reynolds: result.provenance.conditions.reynolds,
			mach: result.provenance.conditions.mach,
		}),
		geometryDigest: result.provenance.geometryDigest,
		meshDigest: run.meshDigest,
		configDigest: result.provenance.configDigest,
		command: result.provenance.command,
		status: result.status === "completed" ? "completed" : "failed",
		...(result.status === "completed" ? {} : { failureCode: resultFailure(result) }),
		coefficients: Object.freeze({ CL: result.CL, CD: result.CD, CM: result.CM }),
		residualPassed: checks.residualPassed,
		forceWindowPassed: checks.forceWindowPassed,
		history: serializeHistory(result),
		...(logArtifact ? { log: await readBounded(logArtifact.path) } : {}),
		...(surface ? { surface } : {}),
		...(result.yPlus
			? {
					nearWall: Object.freeze({
						firstCellHeight: loaded.firstCellHeights[run.meshLevel],
						maximumYPlus: result.yPlus.maximum,
					}),
				}
			: {}),
	});
}

function artifactPathPrefix(outputDirectory: string): string {
	const path = relative(repositoryRoot, outputDirectory);
	if (path !== ".." && !path.startsWith(`..${sep}`)) return path.split(sep).join("/");
	return `external-qualification/${basename(outputDirectory)}-${digest(outputDirectory).slice(0, 12)}`;
}

function printDryRun(
	caseId: string,
	tuple: QualificationTuple,
	plan: readonly QualificationRunSpec[],
	firstCellHeights: Readonly<Record<"coarse" | "medium" | "fine", number>>,
): void {
	console.log(`CFD qualification dry run: ${caseId} / ${tuple.backend}`);
	console.log(
		`backend=${tuple.backend} distribution=${tuple.distributionFamily} version=${tuple.backendVersion} platform=${tuple.platform} architecture=${tuple.architecture}`,
	);
	for (const level of ["coarse", "medium", "fine"] as const) {
		console.log(`mesh-level=${level} first-cell-height=${firstCellHeights[level]}`);
	}
	for (const run of plan) {
		console.log(
			`${String(run.sequence).padStart(2, "0")} run=${run.id} case=${run.caseDirectoryId} geometry=${run.geometryDigest} mesh=${run.meshDigest} config=${run.configDigest} command=${JSON.stringify(run.command)}`,
		);
	}
}

async function main(): Promise<void> {
	const arguments_ = parseArguments(process.argv.slice(2));
	const loaded = await loadQualificationCase(arguments_.caseId, arguments_.backend);
	const tuple: QualificationTuple = Object.freeze({
		backend: arguments_.backend,
		distributionFamily: arguments_.distributionFamily,
		backendVersion: arguments_.backendVersion,
		platform: platform(),
		architecture: arch(),
	});
	let backend: CfdBackend | undefined;
	let capability: CfdCapabilityReport | undefined;
	if (!arguments_.dryRun) {
		registerBuiltInCfdBackends();
		backend = getCfdBackend(arguments_.backend);
		capability = await backend.probe();
	}
	const executable = capability?.executablePaths.SU2_CFD ?? "SU2_CFD";
	const plan = buildQualificationPlan({
		caseDefinition: loaded.definition,
		tuple,
		cleanRepeats: arguments_.cleanRepeats,
		declareRun(run) {
			if (run.expectedFailure) {
				const command = Object.freeze([
					"aerotui-cfd-negative-path",
					run.backend,
					run.expectedFailure,
				]);
				return Object.freeze({
					configDigest: digest(JSON.stringify({ schemaVersion: 1, command })),
					command,
				});
			}
			if (run.backend === "su2") {
				const request = requestForRun(run as QualificationRunSpec, loaded.geometry);
				const config = renderSu2Config(createSu2LowSpeedConfig(request));
				return Object.freeze({
					configDigest: digest(config),
					command: Object.freeze([executable, "low-speed-steady.cfg"]),
				});
			}
			return openFoamDeclaration(run as QualificationRunSpec, loaded.geometry, capability);
		},
	});
	if (arguments_.dryRun) {
		printDryRun(arguments_.caseId, tuple, plan, loaded.firstCellHeights);
		return;
	}
	const outputDirectory = resolve(arguments_.output!);
	const selectedBackend = backend!;
	const selectedCapability = capability!;
	const result = await runQualificationTransaction({
		caseDefinition: loaded.definition,
		plan,
		outputDirectory,
		artifactPathPrefix: artifactPathPrefix(outputDirectory),
		supportManifest: loadBundledSupportManifest(),
		executeRun: (run, caseDirectory) =>
			executeBackendRun(run, caseDirectory, loaded, selectedBackend, selectedCapability),
	});
	console.log(`wrote ${relative(process.cwd(), outputDirectory) || outputDirectory}`);
	console.log(
		result.summary.qualified
			? "qualification criteria passed"
			: `qualification criteria failed (${result.summary.failures.length})`,
	);
	if (!result.summary.qualified) process.exitCode = 1;
}

if (import.meta.main) {
	try {
		await main();
	} catch (cause) {
		console.error(`cfd:qualify: ${cause instanceof Error ? cause.message : String(cause)}`);
		process.exitCode = 1;
	}
}
