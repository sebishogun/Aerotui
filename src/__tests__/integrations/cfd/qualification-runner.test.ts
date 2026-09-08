import passingFixture from "../../fixtures/cfd/qualification/passing.json";
import { cfdRuntimeIdentitySchema, computeCfdRuntimeIdentityDigest, CFD_RUNTIME_TRACE_BYTE_LIMIT } from "../../../integrations/cfd/qualification/runtime-identity";
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
	buildQualificationPlan,
	calculateGridConvergence,
	exerciseQualificationNegativePath,
	runQualificationTransaction,
	type QualificationCaseDefinition,
	type QualificationRunObservation,
	type QualificationRunSpec,
	type QualificationTuple,
} from "../../../integrations/cfd/qualification/runner";
import { CfdError } from "../../../integrations/cfd/errors";
import {
	QUALIFICATION_NEGATIVE_PATHS,
	qualificationEvidenceSchema,
	type SupportManifest,
} from "../../../integrations/cfd/qualification/schema";
import { computeSupportManifestRevision, loadBundledSupportManifest } from "../../../integrations/cfd/qualification/manifest";

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const temporaryRoots: string[] = [];

function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

const runtimeIdentity = cfdRuntimeIdentitySchema.parse(passingFixture.runtimeIdentity);

const tuple: QualificationTuple = Object.freeze({
	backend: "su2",
	distributionFamily: "su2",
	backendVersion: "8.5.0",
	platform: "linux",
	architecture: "x64",
	runtimeIdentity,
});

const definition: QualificationCaseDefinition = Object.freeze({
	id: "naca0012-re6m-m015",
	preset: "low-speed-steady",
	geometryDigest: "1".repeat(64),
	operatingConditions: Object.freeze({ alpha: 10, reynolds: 6_000_000, mach: 0.15 }),
	reference: Object.freeze({
		sourceUrl: "https://example.com/reference/naca0012",
		citation: "Pinned NACA 0012 force and pressure reference",
		retrievedAt: "2026-09-01T00:00:00.000Z",
		redistribution: Object.freeze({
			licenseId: "CC0-1.0",
			termsUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
			allowsRedistribution: true,
		}),
		geometry: Object.freeze({
			name: "NACA 0012",
			digest: "1".repeat(64),
			definition: "Pinned sharp-trailing-edge NACA 0012 coordinates",
		}),
		uncertainty: Object.freeze({ CL: 0.01, CD: 0.001, CM: 0.01 }),
		artifact: Object.freeze({ path: "reference/reference.json", sha256: "a".repeat(64) }),
	}),
	meshFamily: Object.freeze({
		refinementRatio: 2,
		levels: Object.freeze([
			Object.freeze({
				level: "coarse" as const,
				path: "meshes/coarse.msh.gz",
				sha256: "b".repeat(64),
				cellCount: 10_000,
			}),
			Object.freeze({
				level: "medium" as const,
				path: "meshes/medium.msh.gz",
				sha256: "c".repeat(64),
				cellCount: 40_000,
			}),
			Object.freeze({
				level: "fine" as const,
				path: "meshes/fine.msh.gz",
				sha256: "d".repeat(64),
				cellCount: 160_000,
			}),
		]),
	}),
	model: Object.freeze({
		physicalModel: "constant-density incompressible RANS",
		numericalModel: "second-order finite volume",
		turbulenceModel: "Spalart-Allmaras",
	}),
	referenceCoefficients: Object.freeze({ CL: 0.975, CD: 0.0105, CM: -0.0225 }),
	coefficientTolerance: Object.freeze({ CL: 0.02, CD: 0.002, CM: 0.02 }),
	repeatabilityLimits: Object.freeze({ CL: 0.001, CD: 0.0001, CM: 0.001 }),
	perturbationMaximumSpan: Object.freeze({ CL: 0.1, CD: 0.001, CM: 0.1 }),
	nearWallFirstCellHeight: 0.00025,
	nearWallMaximumYPlus: 1,
	perturbations: Object.freeze({
		geometry: Object.freeze({
			lower: Object.freeze({
				value: -0.01,
				geometryDigest: "2".repeat(64),
				meshDigest: "3".repeat(64),
			}),
			upper: Object.freeze({
				value: 0.01,
				geometryDigest: "4".repeat(64),
				meshDigest: "5".repeat(64),
			}),
		}),
		alpha: Object.freeze({ lower: Object.freeze({ value: 9 }), upper: Object.freeze({ value: 11 }) }),
		reynolds: Object.freeze({
			lower: Object.freeze({ value: 5_400_000 }),
			upper: Object.freeze({ value: 6_600_000 }),
		}),
		mach: Object.freeze({
			lower: Object.freeze({ value: 0.135 }),
			upper: Object.freeze({ value: 0.165 }),
		}),
	}),
	validUntil: "2027-09-02T00:00:00.000Z",
	review: Object.freeze({
		approved: true,
		reviewer: "independent-reviewer",
		reviewedAt: "2026-09-02T00:00:00.000Z",
		revision: "review-v1",
		revoked: false,
		referenceUncertainty: Object.freeze({
			approved: true,
			basis: "published-bounds" as const,
			rationale: "Synthetic fixture review of the stated bounds and exact coefficient tolerances.",
			artifact: Object.freeze({ path: "reference/uncertainty-review.json", sha256: "e".repeat(64) }),
			bounds: Object.freeze({ CL: 0.01, CD: 0.001, CM: 0.01 }),
			coefficientTolerance: Object.freeze({ CL: 0.02, CD: 0.002, CM: 0.02 }),
		}),
	}),
	artifactDigests: Object.freeze({
		"reference/reference.json": "a".repeat(64),
		"reference/uncertainty-review.json": "e".repeat(64),
		"meshes/coarse.msh.gz": "b".repeat(64),
		"meshes/medium.msh.gz": "c".repeat(64),
		"meshes/fine.msh.gz": "d".repeat(64),
	}),
});

function buildPlan() {
	return buildQualificationPlan({
		caseDefinition: definition,
		tuple,
		cleanRepeats: 3,
		declareRun(run) {
			const configDigest = digest(
				JSON.stringify({
					backend: run.backend,
					preset: run.preset,
					geometryDigest: run.geometryDigest,
					meshDigest: run.meshDigest,
					conditions: run.conditions,
					expectedFailure: run.expectedFailure,
				}),
			);
			return {
				configDigest,
				command: Object.freeze([
					"qualification-worker",
					"--backend",
					run.backend,
					"--run",
					run.id,
				]),
			};
		},
	});
}

function coefficientsFor(run: QualificationRunSpec): Readonly<{ CL: number; CD: number; CM: number }> {
	if (run.kind === "mesh") {
		if (run.meshLevel === "coarse") return { CL: 0.965, CD: 0.0114, CM: -0.03 };
		if (run.meshLevel === "fine") return { CL: 0.9775, CD: 0.010275, CM: -0.02 };
		return { CL: 0.975, CD: 0.0105, CM: -0.0225 };
	}
	if (run.kind === "repeat") {
		const repeat = Number(run.id.at(-1));
		if (repeat === 1) return { CL: 0.975, CD: 0.0105, CM: -0.0225 };
		if (repeat === 2) return { CL: 0.9752, CD: 0.01051, CM: -0.0224 };
		return { CL: 0.9749, CD: 0.01049, CM: -0.0226 };
	}
	const offset = run.perturbationSide === "lower" ? -0.005 : 0.005;
	return { CL: 0.975 + offset, CD: 0.0105 + Math.abs(offset) / 100, CM: -0.0225 - offset };
}

function observationFor(run: QualificationRunSpec): QualificationRunObservation {
	const identity = {
		runId: run.id,
		caseDirectoryId: run.caseDirectoryId,
		backend: run.backend,
		distributionFamily: run.distributionFamily,
		backendVersion: run.backendVersion,
		platform: run.platform,
		architecture: run.architecture,
		runtimeIdentity: run.runtimeIdentity,
		preset: run.preset,
		conditions: run.conditions,
		geometryDigest: run.geometryDigest,
		meshDigest: run.meshDigest,
		configDigest: run.configDigest,
		command: run.command,
	};
	if (run.kind === "negative-path") {
		return Object.freeze({
			...identity,
			status: "failed" as const,
			failureCode: run.expectedFailure,
			log: encoder.encode(`expected ${run.expectedFailure}\n`),
		});
	}
	return Object.freeze({
		...identity,
		runtimeCapture: {
			provenance: { method: "linux-glibc-audit" as const, schemaVersion: 1 as const, collectorSha256: "c".repeat(64) },
			trace: encoder.encode(`synthetic runtime observation for ${run.id}`),
		},
		status: "completed" as const,
		coefficients: Object.freeze(coefficientsFor(run)),
		residualPassed: true,
		forceWindowPassed: true,
		history: encoder.encode(`${JSON.stringify({ sample: [1, 2, 3], run: run.id })}\n`),
		log: encoder.encode(`completed ${run.id}\n`),
		nearWall: Object.freeze({ firstCellHeight: 0.00025, maximumYPlus: 0.9 }),
		...(run.id === "mesh-medium"
			? {
				surface: Object.freeze({
					filename: "surface-cp.csv",
					bytes: encoder.encode("x,cp\n0,-1\n"),
					passed: true,
				}),
			}
			: {}),
	});
}

afterEach(async () => {
	await Promise.all(temporaryRoots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("CFD qualification runner", () => {
	test.each(["replacement", "missing-capture", "empty-capture", "oversized-capture", "unsupported-capture"])("rejects runtime %s even when the reported version and coefficients match", async (fault) => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-runtime-fault-"));
		temporaryRoots.push(root);
		const changed = { ...runtimeIdentity, artifacts: runtimeIdentity.artifacts.map((artifact) => ({
			...artifact, sha256: artifact.role === "executable" ? "a".repeat(64) : artifact.sha256,
		})) };
		const replacement = { ...changed, sha256: computeCfdRuntimeIdentityDigest(changed) };
		const result = await runQualificationTransaction({
			caseDefinition: definition, plan: buildPlan(), outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/runtime-fault", now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				const observation = observationFor(run);
				if (run.id !== "repeat-medium-2") return observation;
				if (fault === "replacement") return { ...observation, runtimeIdentity: replacement };
				if (fault === "missing-capture") return { ...observation, runtimeCapture: undefined };
				const capture = observation.runtimeCapture!;
				if (fault === "unsupported-capture") return { ...observation, runtimeCapture: {
					...capture, provenance: { ...capture.provenance, schemaVersion: 2 as 1 },
				} };
				return { ...observation, runtimeCapture: { ...capture,
					trace: new Uint8Array(fault === "empty-capture" ? 0 : CFD_RUNTIME_TRACE_BYTE_LIMIT + 1),
				} };
			},
		});
		expect(result.summary.qualified).toBe(false);
		expect(result.summary.failures).toContainEqual(expect.objectContaining({
			code: fault === "replacement" ? "identity-runtime-mismatch" : "runtime-capture-invalid",
			runId: "repeat-medium-2",
		}));
	});

	test("retains successful numerical observations while rejecting unreviewed reference uncertainty", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-uncertainty-"));
		temporaryRoots.push(root);
		const outputDirectory = join(root, "evidence");
		const result = await runQualificationTransaction({
			caseDefinition: {
				...definition,
				reference: { ...definition.reference, uncertainty: { CL: null, CD: null, CM: null },
					uncertaintyRationale: "No published bounds in this synthetic reference." },
				review: { ...definition.review!, referenceUncertainty: undefined },
			},
			plan: buildPlan(), outputDirectory, artifactPathPrefix: "evidence/unknown-uncertainty",
			supportManifest: loadBundledSupportManifest(),
			now: () => new Date("2026-09-02T12:00:00.000Z"), executeRun: async run => observationFor(run),
		});
		expect(result.summary.complete).toBe(true);
		expect(result.summary.qualified).toBe(false);
		expect(result.evidence.coefficients?.passed).toBe(true);
		expect(result.evidence.reference!.uncertainty).toEqual({ CL: null, CD: null, CM: null });
		expect(result.summary.failures).toContainEqual(expect.objectContaining({ code: "reference-uncertainty-unreviewed" }));
		expect(await readFile(join(outputDirectory, "raw/00-mesh-coarse/solver.log"), "utf8")).toBe("completed mesh-coarse\n");
		const candidate = JSON.parse(await readFile(join(outputDirectory, "summary/candidate-support-manifest.json"), "utf8")) as SupportManifest;
		expect(candidate.entries).toEqual([]);
	});

	test.each(["Uint8Array", "Buffer"])("snapshots each observed identity and %s capture before later runs can mutate them", async (byteType) => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-runtime-snapshot-"));
		temporaryRoots.push(root);
		const mutable = { ...runtimeIdentity, artifacts: runtimeIdentity.artifacts.map((artifact) => ({ ...artifact })) };
		const trace = byteType === "Buffer" ? Buffer.from("first observed runtime") : encoder.encode("first observed runtime");
		const result = await runQualificationTransaction({
			caseDefinition: definition, plan: buildPlan(), outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/runtime-snapshot", now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				const observation = observationFor(run);
				if (run.id === "mesh-coarse") return { ...observation, runtimeIdentity: mutable,
					runtimeCapture: { ...observation.runtimeCapture!, trace },
				};
				mutable.artifacts[0].sha256 = "a".repeat(64);
				mutable.sha256 = computeCfdRuntimeIdentityDigest(mutable);
				trace.fill(0);
				return observation;
			},
		});
		expect(result.summary.qualified).toBe(true);
		const first = result.evidence.runtimeObservations!.find(({ runId }) => runId === "mesh-coarse")!;
		expect(first.runtimeSha256).toBe(runtimeIdentity.sha256);
		expect(first.artifact.sha256).toBe(digest("first observed runtime"));
		expect(await readFile(join(root, "evidence/raw/00-mesh-coarse/runtime.trace"), "utf8")).toBe("first observed runtime");
	});

	test.each(["mesh-coarse", "repeat-medium-2", "perturb-alpha-upper"])("requires observed runtime identity for %s", async (missingRunId) => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-runtime-"));
		temporaryRoots.push(root);
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan: buildPlan(),
			outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/runtime-identity",
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => ({
				...observationFor(run),
				...(run.id === missingRunId ? { runtimeIdentity: undefined } : {}),
			}),
		});
		expect(result.summary.failures).toContainEqual(expect.objectContaining({
			code: "identity-runtime-mismatch", runId: missingRunId,
		}));
		expect(result.summary.qualified).toBe(false);
	});

	test.each([
		{ runId: "mesh-coarse", maximum: 1.000001 },
		{ runId: "mesh-fine", maximum: 100 },
		{ runId: "repeat-medium-1", maximum: 2 },
		{ runId: "perturb-alpha-upper", maximum: undefined },
	])("rejects missing or excessive wall measurements in $runId even if the medium case passes", async ({ runId, maximum }) => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-wall-"));
		temporaryRoots.push(root);
		const plan = buildPlan();
		expect(plan.some((run) => run.id === runId)).toBe(true);
		const result = await runQualificationTransaction({
			caseDefinition: definition, plan, outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/wall-failure", now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				const observation = observationFor(run);
				return run.id !== runId ? observation : { ...observation,
					nearWall: maximum === undefined ? undefined : { firstCellHeight: 0.00025, maximumYPlus: maximum },
				};
			},
		});
		expect(result.evidence.nearWallEvidence?.passed).toBe(false);
		expect(result.evidence.convergence).toMatchObject({ residualPassed: true, forceWindowPassed: true });
		expect(result.evidence.meshFamily?.asymptotic.passed).toBe(true);
		expect(result.evidence.repeatability?.passed).toBe(true);
		expect(result.evidence.perturbations?.every(({ passed }) => passed)).toBe(true);
		expect(result.summary.qualified).toBe(false);
		expect(result.summary.failures).toContainEqual(expect.objectContaining({ code: "run-wall-resolution-failed", runId }));
		const directory = plan.find((run) => run.id === runId)!.caseDirectoryId;
		const retained = JSON.parse(await readFile(join(root, "evidence", "raw", directory, "result.json"), "utf8"));
		expect(retained.nearWall?.maximumYPlus).toBe(maximum);
		const mediumDirectory = plan.find((run) => run.id === "mesh-medium")!.caseDirectoryId;
		const wallArtifact = JSON.parse(await readFile(join(root, "evidence", "raw", mediumDirectory, "near-wall.json"), "utf8"));
		expect(wallArtifact.maximumYPlus).toBe(0.9);
		expect(wallArtifact.runs.find((run: { runId: string }) => run.runId === runId).passed).toBe(false);
		expect(result.summary.failures.map(({ code }) => code)).not.toContain("residual-convergence-failed");
		expect(result.summary.failures.map(({ code }) => code)).not.toContain("force-window-failed");
	});

	test("exercises every mandatory negative path through bounded CFD failure probes", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-negative-paths-"));
		temporaryRoots.push(root);
		for (const backend of ["openfoam", "su2"] as const) {
			for (const kind of QUALIFICATION_NEGATIVE_PATHS) {
				const caseDirectory = join(root, `${backend}-${kind}`);
				await mkdir(caseDirectory);
				const error = await exerciseQualificationNegativePath({
					backend,
					kind,
					caseDirectory,
				}).catch((cause: unknown) => cause);
				expect(error).toBeInstanceOf(CfdError);
				expect(error).toMatchObject({ backend, code: kind });
			}
		}
	}, 10_000);

	test("builds the immutable qualification matrix in one fixed order", () => {
		const plan = buildPlan();
		expect(plan.map((run) => run.id)).toEqual([
			"mesh-coarse",
			"mesh-medium",
			"mesh-fine",
			"repeat-medium-1",
			"repeat-medium-2",
			"repeat-medium-3",
			"perturb-geometry-lower",
			"perturb-geometry-upper",
			"perturb-alpha-lower",
			"perturb-alpha-upper",
			"perturb-reynolds-lower",
			"perturb-reynolds-upper",
			"perturb-mach-lower",
			"perturb-mach-upper",
			...QUALIFICATION_NEGATIVE_PATHS.map((kind) => `negative-${kind}`),
		]);
		expect(new Set(plan.map((run) => run.caseDirectoryId)).size).toBe(plan.length);
		expect(plan.every((run) => run.cleanCase)).toBe(true);
		expect(
			plan.every(
				(run) =>
					run.backend === tuple.backend
					&& run.distributionFamily === tuple.distributionFamily
					&& run.backendVersion === tuple.backendVersion
					&& run.platform === tuple.platform
					&& run.architecture === tuple.architecture
					&& SHA256_PATTERN.test(run.geometryDigest)
					&& SHA256_PATTERN.test(run.meshDigest)
					&& SHA256_PATTERN.test(run.configDigest),
			),
		).toBe(true);

		const medium = plan.find((run) => run.id === "mesh-medium")!;
		const repeats = plan.filter((run) => run.kind === "repeat");
		expect(repeats).toHaveLength(3);
		expect(repeats.every((run) => run.meshLevel === "medium")).toBe(true);
		expect(repeats.every((run) => run.meshDigest === medium.meshDigest)).toBe(true);
		expect(repeats.every((run) => run.configDigest === medium.configDigest)).toBe(true);
		expect(repeats.every((run) => run.conditions === medium.conditions)).toBe(true);
	});

	test("settles every clean run before atomically publishing evaluated evidence", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-runner-"));
		temporaryRoots.push(root);
		const outputDirectory = join(root, "published-evidence");
		const calls: string[] = [];
		const plan = buildPlan();
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan,
			outputDirectory,
			artifactPathPrefix: "evidence/test-tuple",
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run, caseDirectory) => {
				expect(existsSync(outputDirectory)).toBe(false);
				expect(await readdir(caseDirectory)).toEqual([]);
				await writeFile(join(caseDirectory, "scratch"), run.id);
				calls.push(run.id);
				return observationFor(run);
			},
		});

		expect(calls).toEqual(plan.map((run) => run.id));
		expect(result.summary.complete).toBe(true);
		expect(result.summary.qualified).toBe(true);
		expect(result.summary.failures).toEqual([]);
		expect(qualificationEvidenceSchema.parse(result.evidence)).toEqual(result.evidence);
		expect(result.evidence.meshFamily?.asymptotic).toMatchObject({ passed: true });
		expect(result.evidence.meshFamily?.asymptotic.observedOrder).toBeGreaterThan(0);
		expect(result.evidence.meshFamily?.asymptotic.gci).toBeGreaterThan(0);
		expect(result.evidence.repeats).toHaveLength(3);
		expect(result.evidence.repeatability).toEqual({
			passed: true,
			maximumSpan: { CL: 0.0003, CD: 0.00002, CM: 0.0002 },
			limits: definition.repeatabilityLimits,
		});
		expect(result.evidence.surfaceEvidence?.passed).toBe(true);
		expect(result.evidence.nearWallEvidence).toMatchObject({ passed: true, maximumYPlus: 0.9 });
		expect(result.evidence.perturbations?.every((perturbation) => perturbation.passed)).toBe(true);

		const published = (await readdir(outputDirectory)).sort();
		expect(published).toEqual(["SHA256SUMS", "evidence.json", "raw", "summary.json"]);
		const evidence = qualificationEvidenceSchema.parse(
			JSON.parse(await readFile(join(outputDirectory, "evidence.json"), "utf8")),
		);
		expect(evidence).toEqual(result.evidence);
		const checksums = (await readFile(join(outputDirectory, "SHA256SUMS"), "utf8"))
			.trimEnd()
			.split("\n");
		expect(checksums.length).toBeGreaterThan(plan.length * 2);
		expect(checksums.every((line) => /^[a-f0-9]{64} {2}[^/].+$/.test(line))).toBe(true);
		const checksumPaths = checksums.map((line) => line.slice(66));
		expect(checksumPaths).toEqual([...checksumPaths].sort());
		expect((await readdir(root)).some((name) => name.includes(".staging-"))).toBe(false);
	});

	test("fails closed for an unreviewed surface comparison or discontinuous perturbation", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-criteria-"));
		temporaryRoots.push(root);
		const plan = buildPlan();
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan,
			outputDirectory: join(root, "failed-criteria"),
			artifactPathPrefix: "evidence/failed-criteria",
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				const observation = observationFor(run);
				if (run.id === "mesh-medium") {
					return {
						...observation,
						surface: observation.surface
							? { ...observation.surface, passed: false }
							: undefined,
						nearWall: observation.nearWall
							? { ...observation.nearWall, firstCellHeight: 0.5 }
							: undefined,
					};
				}
				if (run.id === "perturb-alpha-upper") {
					return { ...observation, coefficients: { CL: 4, CD: 0.5, CM: -1 } };
				}
				return observation;
			},
		});

		expect(result.evidence.surfaceEvidence?.passed).toBe(false);
		expect(result.evidence.nearWallEvidence?.passed).toBe(false);
		expect(result.evidence.perturbations?.find(({ axis }) => axis === "alpha")?.passed).toBe(false);
		expect(result.summary.failures.map(({ code }) => code)).toEqual(
			expect.arrayContaining([
				"surface-evidence-failed",
				"near-wall-evidence-failed",
				"perturbation-alpha-missing",
			]),
		);
		expect(result.summary.qualified).toBe(false);
	});

	test("rejects excessive grid error even when the medium mesh matches the reference", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-grid-error-"));
		temporaryRoots.push(root);
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan: buildPlan(),
			outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/grid-error",
			supportManifest: loadBundledSupportManifest(),
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				const observation = observationFor(run);
				if (run.kind !== "mesh") return observation;
				// Monotonic, but very slow convergence: fine-grid relative GCI is > 40%.
				const cd = run.meshLevel === "coarse" ? 0.0107
					: run.meshLevel === "fine" ? 0.01031 : 0.0105;
				return { ...observation, coefficients: { ...observation.coefficients!, CD: cd } };
			},
		});
		expect(result.summary.complete).toBe(true);
		expect(result.evidence.coefficients?.passed).toBe(true);
		expect(result.evidence.meshFamily?.asymptotic.gci).toBeGreaterThan(0.4);
		expect(result.summary.qualified).toBe(false);
		expect(result.summary.failures.map(({ code }) => code)).toContain("mesh-discretization-error-failed");
		const raw = await readFile(join(result.outputDirectory, "raw/02-mesh-fine/result.json"), "utf8");
		expect(JSON.parse(raw).coefficients.CD).toBe(0.01031);
		const candidate = JSON.parse(await readFile(join(result.outputDirectory, "summary/candidate-support-manifest.json"), "utf8")) as SupportManifest;
		expect(candidate.entries).toEqual([]);
	});

	test("does not emit a revocation candidate for passing evidence", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-passing-manifest-"));
		temporaryRoots.push(root);
		const payload: Omit<SupportManifest, "revision"> = {
			schemaVersion: 2,
			generatedAt: "2026-09-01T00:00:00.000Z",
			disabledPresets: ["scale-resolving-3d"],
			entries: [],
		};
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan: buildPlan(),
			outputDirectory: join(root, "evidence"),
			artifactPathPrefix: "evidence/passing-manifest",
			supportManifest: {
				...payload,
				revision: computeSupportManifestRevision(payload),
			},
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => observationFor(run),
		});

		expect(result.summary.qualified).toBe(true);
		expect(existsSync(join(result.outputDirectory, "summary"))).toBe(false);
	});

	test("records partial and identity failures without changing the support manifest", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-partial-"));
		temporaryRoots.push(root);
		const outputDirectory = join(root, "failed-evidence");
		const supportManifestPath = join(root, "support-manifest.json");
		const sentinelManifest = '{"sentinel":"unchanged"}\n';
		await writeFile(supportManifestPath, sentinelManifest);
		const manifestPayload: Omit<SupportManifest, "revision"> = {
			schemaVersion: 2,
			generatedAt: "2026-09-01T00:00:00.000Z",
			disabledPresets: ["scale-resolving-3d"],
			entries: [
				{
					id: `su2:su2:8.5.0:linux:x64:low-speed-steady:${runtimeIdentity.sha256}`,
					runtimeIdentity,
					backend: "su2",
					distributionFamily: "su2",
					backendVersion: "8.5.0",
					platform: "linux",
					architecture: "x64",
					preset: "low-speed-steady",
					support: "qualified",
					testedVersionRange: "8.5.0",
					reasons: [],
				},
			],
		};
		const supportManifest: SupportManifest = {
			...manifestPayload,
			revision: computeSupportManifestRevision(manifestPayload),
		};
		const calls: string[] = [];
		const plan = buildPlan();
		const result = await runQualificationTransaction({
			caseDefinition: definition,
			plan,
			outputDirectory,
			artifactPathPrefix: "evidence/failed-tuple",
			supportManifest,
			now: () => new Date("2026-09-02T12:00:00.000Z"),
			executeRun: async (run) => {
				calls.push(run.id);
				if (run.id === "mesh-fine") {
					return { ...observationFor(run), status: "failed", failureCode: "divergence" };
				}
				if (run.id === "repeat-medium-2") {
					return { ...observationFor(run), configDigest: "0".repeat(64) };
				}
				return observationFor(run);
			},
		});

		expect(calls).toEqual(plan.map((run) => run.id));
		expect(result.summary.complete).toBe(false);
		expect(result.summary.qualified).toBe(false);
		expect(result.summary.failures.map((failure) => failure.code)).toEqual(
			expect.arrayContaining([
				"run-failed",
				"identity-config-digest-mismatch",
				"evidence-status-failed",
				"mesh-asymptotic-failed",
				"steady-repeats-insufficient",
			]),
		);
		expect(await readFile(supportManifestPath, "utf8")).toBe(sentinelManifest);
		expect(existsSync(join(outputDirectory, "evidence.json"))).toBe(true);
		const summary = JSON.parse(await readFile(join(outputDirectory, "summary.json"), "utf8")) as {
			failures: Array<{ code: string; runId?: string }>;
		};
		expect(summary.failures).toEqual([...result.summary.failures]);
		expect(summary.failures).toContainEqual(
			expect.objectContaining({ code: "run-failed", runId: "mesh-fine" }),
		);
		const candidate = JSON.parse(
			await readFile(join(outputDirectory, "summary", "candidate-support-manifest.json"), "utf8"),
		) as SupportManifest;
		expect(candidate.entries).toEqual([]);
		expect(supportManifest.entries).toHaveLength(1);
		const patch = await readFile(join(outputDirectory, "summary", "support-manifest.patch"), "utf8");
		expect(patch).toContain("--- a/src/integrations/cfd/qualification/support-manifest.json");
		expect(patch).toContain(`-      "id": "su2:su2:8.5.0:linux:x64:low-speed-steady:${runtimeIdentity.sha256}"`);
		expect((await readdir(root)).some((name) => name.includes(".staging-"))).toBe(false);
	});

	test("rejects a reordered qualification plan before invoking any run", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-reordered-plan-"));
		temporaryRoots.push(root);
		const reordered = [...buildPlan()];
		[reordered[0], reordered[1]] = [reordered[1], reordered[0]];
		const renumbered = reordered.map((run, sequence) => ({ ...run, sequence }));
		let invoked = false;

		await expect(
			runQualificationTransaction({
				caseDefinition: definition,
				plan: renumbered,
				outputDirectory: join(root, "evidence"),
				artifactPathPrefix: "evidence/reordered-plan",
				executeRun: async (run) => {
					invoked = true;
					return observationFor(run);
				},
			}),
		).rejects.toThrow(/fixed order/i);
		expect(invoked).toBe(false);
	});

	test("rejects plan identities that differ from the declared case", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-altered-plan-"));
		temporaryRoots.push(root);
		const altered = [...buildPlan()];
		altered[1] = { ...altered[1], meshDigest: definition.meshFamily.levels[0].sha256 };
		let invoked = false;

		await expect(
			runQualificationTransaction({
				caseDefinition: definition,
				plan: altered,
				outputDirectory: join(root, "evidence"),
				artifactPathPrefix: "evidence/altered-plan",
				executeRun: async (run) => {
					invoked = true;
					return observationFor(run);
				},
			}),
		).rejects.toThrow(/declared case/i);
		expect(invoked).toBe(false);
	});

	test("does not publish a destination when staging fails", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-atomic-"));
		temporaryRoots.push(root);
		const outputDirectory = join(root, "evidence");
		await mkdir(outputDirectory);
		await expect(
			runQualificationTransaction({
				caseDefinition: definition,
				plan: buildPlan(),
				outputDirectory,
				artifactPathPrefix: "evidence/already-present",
				executeRun: async (run) => observationFor(run),
			}),
		).rejects.toThrow(/already exists/i);
		expect(await readdir(outputDirectory)).toEqual([]);
		expect((await readdir(root)).some((name) => name.includes(".staging-"))).toBe(false);
	});

	test("rejects an unsafe clean-case directory before invoking an executor", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-unsafe-plan-"));
		temporaryRoots.push(root);
		const plan = [...buildPlan()];
		plan[0] = { ...plan[0], caseDirectoryId: "." };
		let invoked = false;
		await expect(
			runQualificationTransaction({
				caseDefinition: definition,
				plan,
				outputDirectory: join(root, "evidence"),
				artifactPathPrefix: "evidence/unsafe-plan",
				executeRun: async (run) => {
					invoked = true;
					return observationFor(run);
				},
			}),
		).rejects.toThrow(/case directory.*safe/i);
		expect(invoked).toBe(false);
	});

	test("prints the canonical ordered plan without starting local tools in dry-run mode", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-qualification-dry-run-"));
		temporaryRoots.push(root);
		const outputDirectory = join(root, "must-not-exist");
		const repositoryRoot = resolve(import.meta.dir, "../../../..");
		const child = Bun.spawn(
			[
				process.execPath,
				"run",
				"cfd:qualify",
				"--",
				"--case",
				"naca0012-re6m-m015",
				"--backend",
				"su2",
				"--output",
				outputDirectory,
				"--dry-run",
			],
			{
				cwd: repositoryRoot,
				env: { ...process.env, PATH: dirname(process.execPath) },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		expect(exitCode, stderr).toBe(0);
		expect(stderr).toContain("$ bun run scripts/cfd/qualify.ts");
		expect(stderr).not.toMatch(/\b(?:error|failed)\b/i);
		expect(stdout).toContain("CFD qualification dry run: naca0012-re6m-m015 / su2");
		expect(stdout).toContain("backend=su2 distribution=su2 version=8.5.0 platform=linux architecture=x64");
		expect(stdout).toContain("geometry=4d9c8f32fc2993e9da0368b174ee73dd19082decd08090214e415dc188e14ade");
		expect(stdout).toContain("mesh-level=coarse first-cell-height=0.0005");
		expect(stdout).toContain("mesh-level=medium first-cell-height=0.00025");
		expect(stdout).toContain("mesh-level=fine first-cell-height=0.000125");
		for (const meshDigest of [
			"b3cbd5b258ace4cbf11dd275d0ce020a5947987e304c573d193892eeec7ede0d",
			"cd834abba44670efa0f18f969ed3acd7f96ceb1616470030c45706771eea7a6c",
			"1e5ef59632680fa5dc4a75095166f6ae421e90225b79da0380f92d3ae4d6be15",
		]) {
			expect(stdout).toContain(`mesh=${meshDigest}`);
		}
		const expectedOrder = [
			"mesh-coarse",
			"mesh-medium",
			"mesh-fine",
			"repeat-medium-1",
			"repeat-medium-2",
			"repeat-medium-3",
			"perturb-alpha-lower",
			"perturb-alpha-upper",
			"perturb-reynolds-lower",
			"perturb-reynolds-upper",
			"perturb-mach-lower",
			"perturb-mach-upper",
			...QUALIFICATION_NEGATIVE_PATHS.map((kind) => `negative-${kind}`),
		];
		let previous = -1;
		for (const id of expectedOrder) {
			const index = stdout.indexOf(`run=${id}`);
			expect(index).toBeGreaterThan(previous);
			previous = index;
		}
		for (const kind of QUALIFICATION_NEGATIVE_PATHS) {
			const line = stdout
				.split("\n")
				.find((candidate) => candidate.includes(`run=negative-${kind}`));
			expect(line).toContain(
				`command=["aerotui-cfd-negative-path","su2","${kind}"]`,
			);
		}
		expect(stdout.match(/config=[a-f0-9]{64}/g)).toHaveLength(expectedOrder.length);
		expect(existsSync(outputDirectory)).toBe(false);
	});

	test("declares the owned OpenFOAM model, rendered config, and activated solver command", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-openfoam-qualification-dry-run-"));
		temporaryRoots.push(root);
		const repositoryRoot = resolve(import.meta.dir, "../../../..");
		const child = Bun.spawn(
			[
				process.execPath,
				"run",
				"cfd:qualify",
				"--",
				"--case",
				"naca0012-re6m-m015",
				"--backend",
				"openfoam",
				"--backend-version",
				"13",
				"--distribution",
				"foundation",
				"--output",
				join(root, "must-not-exist"),
				"--dry-run",
			],
			{
				cwd: repositoryRoot,
				env: { ...process.env, PATH: dirname(process.execPath) },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);

		expect(exitCode, stderr).toBe(0);
		expect(stdout).toContain("CFD qualification dry run: naca0012-re6m-m015 / openfoam");
		const normalRun = stdout.split("\n").find((line) => line.includes("run=mesh-medium"));
		expect(normalRun).toMatch(/config=[a-f0-9]{64}/);
		expect(normalRun).toContain('"aerotui-openfoam-owned"');
		expect(normalRun).toContain('"foamRun"');
		const source = await readFile(resolve(repositoryRoot, "scripts/cfd/qualify.ts"), "utf8");
		expect(source).toContain("renderOpenFOAMLowSpeedCase");
		expect(source).toContain("createActivatedOpenFOAMCommand");
		expect(source).not.toContain("OPENFOAM_TUTORIAL_CONTRACT");
	});

	test("preserves the CFD surface artifact extension in qualification evidence", async () => {
		const module = (await import("../../../integrations/cfd/qualification/runner")) as Readonly<
			Record<string, unknown>
		>;
		const filename = module.qualificationSurfaceFilename as
			| ((artifactPath: string) => string)
			| undefined;

		expect(typeof filename).toBe("function");
		if (!filename) return;
		expect(filename("/tmp/case/VTK/airfoil-wall/airfoil-wall_2000.vtk")).toBe(
			"surface.vtk",
		);
		expect(filename("/tmp/case/surface_flow.csv")).toBe("surface.csv");
		expect(filename("/tmp/case/surface_flow")).toBe("surface.dat");
	});

	test("returns a failing process status for complete but unqualified evidence", async () => {
		const repositoryRoot = resolve(import.meta.dir, "../../../..");
		const source = await readFile(resolve(repositoryRoot, "scripts/cfd/qualify.ts"), "utf8");
		expect(source).toContain("if (!result.summary.qualified) process.exitCode = 1;");
		expect(source).not.toContain("if (!result.summary.complete) process.exitCode = 1;");
	});
});

describe("absolute grid-error assessment", () => {
	const triplet = (value: number) => ({ CL: value, CD: value, CM: value });

	test("reproduces the NASA three-grid example and estimates each mesh level", () => {
		// NASA NPARC: Pr coarse/medium/fine = 0.96178/0.96854/0.97050, r = 2.
		const result = calculateGridConvergence(triplet(0.96178), triplet(0.96854), triplet(0.97050), 2, triplet(0.02));
		expect(result.passed).toBe(true);
		expect(result.observedOrder!).toBeCloseTo(1.786170, 5);
		expect(result.gci!).toBeCloseTo(0.00103083, 8);
		expect(result.gridError!.estimates.fine.CL).toBeCloseTo(0.001000416666667, 12);
		expect(result.gridError!.estimates.medium.CL).toBeCloseTo(0.003450416666667, 12);
		expect(result.gridError!.estimates.coarse.CL).toBeCloseTo(0.011900416666667, 12);
	});

	test("enforces the coarse-mesh budget even when finer meshes pass, without rounding away an exceedance", () => {
		const inputs = [triplet(0.75), triplet(0.5625), triplet(0.515625), 2] as const;
		const exact = calculateGridConvergence(...inputs, triplet(0.3125));
		expect(exact.passed).toBe(true);
		expect(exact.gridError!.estimates.coarse.CD).toBe(0.3125);
		const tighter = calculateGridConvergence(...inputs, triplet(0.3125 - Number.EPSILON));
		expect(tighter.passed).toBe(false);
		expect(tighter.gridError!.estimates.medium.CD).toBeLessThan(0.3125 - Number.EPSILON);
	});

	test("uses absolute estimates when a fine-grid coefficient is zero", () => {
		const result = calculateGridConvergence(triplet(0.03), triplet(0.01), triplet(0), 2, triplet(0.1));
		expect(result.passed).toBe(true);
		expect(result.gci).toBeNull();
		expect(result.gridError!.estimates.fine.CM).toBeCloseTo(0.0125, 12);
		expect(result.gridError!.estimates.coarse.CM).toBeCloseTo(0.05, 12);
	});

	test("preserves unknown estimates for incomplete, oscillating, constant or invalid data", () => {
		for (const inputs of [
			[undefined, triplet(2), triplet(1), 2, triplet(1)],
			[triplet(3), triplet(1), triplet(2), 2, triplet(1)],
			[triplet(1), triplet(1), triplet(1), 2, triplet(1)],
			[triplet(4), triplet(2), triplet(1), 1, triplet(1)],
			[triplet(Infinity), triplet(2), triplet(1), 2, triplet(1)],
			[triplet(4), triplet(2), triplet(1), 2, triplet(NaN)],
		] as const) {
			expect(calculateGridConvergence(inputs[0], inputs[1], inputs[2], inputs[3], inputs[4])).toEqual({ passed: false, observedOrder: null, gci: null });
		}
	});
});
