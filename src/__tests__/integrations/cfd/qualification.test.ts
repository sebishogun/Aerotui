import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	evaluateQualificationEvidence,
	listQualificationArtifacts,
} from "../../../integrations/cfd/qualification/evaluate";
import {
	computeSupportManifestRevision,
	generateSupportManifest,
	loadBundledSupportManifest,
	resolveBundledCfdManifestSupport,
	resolveCfdManifestSupport,
	serializeSupportManifest,
} from "../../../integrations/cfd/qualification/manifest";
import {
	qualificationEvidenceSchema,
	type QualificationEvidence,
	type SupportManifest,
} from "../../../integrations/cfd/qualification/schema";

type Mutable<T> = T extends readonly (infer Element)[]
	? Mutable<Element>[]
	: T extends object
		? { -readonly [Key in keyof T]: Mutable<T[Key]> }
		: T;

const passingUrl = new URL("../../fixtures/cfd/qualification/passing.json", import.meta.url);
const failingUrl = new URL("../../fixtures/cfd/qualification/failing.json", import.meta.url);
const now = "2026-10-01T00:00:00.000Z";

async function loadFixture(url: URL): Promise<QualificationEvidence> {
	return qualificationEvidenceSchema.parse(JSON.parse(await Bun.file(url).text()));
}

function mutableCopy(evidence: QualificationEvidence): Mutable<QualificationEvidence> {
	return structuredClone(evidence) as Mutable<QualificationEvidence>;
}

function declaredArtifactDigests(evidence: QualificationEvidence): Readonly<Record<string, string>> {
	return Object.fromEntries(
		listQualificationArtifacts(evidence).map((artifact) => [artifact.path, artifact.sha256]),
	);
}

function failureCodes(
	evidence: QualificationEvidence,
	artifactDigests: Readonly<Record<string, string>> = declaredArtifactDigests(evidence),
): readonly string[] {
	return evaluateQualificationEvidence(evidence, { now, artifactDigests }).failures.map(
		(failure) => failure.code,
	);
}

function candidate(evidence: QualificationEvidence, path: string) {
	return {
		path,
		bytes: new TextEncoder().encode(`${JSON.stringify(evidence, null, 2)}\n`),
		artifactDigests: declaredArtifactDigests(evidence),
	};
}

function reviseManifest(
	manifest: SupportManifest,
	entries: SupportManifest["entries"],
): SupportManifest {
	const { revision: _revision, ...original } = manifest;
	const payload: Omit<SupportManifest, "revision"> = { ...original, entries };
	return { ...payload, revision: computeSupportManifestRevision(payload) };
}

describe("CFD qualification evidence", () => {
	test("requires a complete grid-error assessment within the exact accepted budgets", async () => {
		const passing = await loadFixture(passingUrl);
		const legacy = mutableCopy(passing);
		delete legacy.meshFamily!.asymptotic.gridError;
		expect(qualificationEvidenceSchema.safeParse(legacy).success).toBe(true);
		expect(failureCodes(legacy)).toContain("mesh-discretization-error-failed");
		expect(generateSupportManifest([candidate(legacy, "legacy-grid.json")], { now }).entries).toEqual([]);

		for (const level of ["coarse", "medium", "fine"] as const) {
			for (const coefficient of ["CL", "CD", "CM"] as const) {
				const excessive = mutableCopy(passing);
				excessive.meshFamily!.asymptotic.gridError!.estimates[level][coefficient] = excessive.coefficients!.tolerance[coefficient] * 2;
				expect(failureCodes(excessive)).toContain("mesh-discretization-error-failed");
			}
		}
		const widened = mutableCopy(passing);
		widened.meshFamily!.asymptotic.gridError!.coefficientTolerance.CD *= 2;
		expect(failureCodes(widened)).toContain("mesh-discretization-error-failed");
		const missingOrder = mutableCopy(passing);
		missingOrder.meshFamily!.asymptotic.observedOrder = null;
		expect(failureCodes(missingOrder)).toContain("mesh-asymptotic-failed");
	});

	test("grid-error estimates remain strict finite nonnegative triplets", async () => {
		const passing = await loadFixture(passingUrl);
		for (const invalid of [NaN, Infinity, -1, null]) {
			const value = structuredClone(passing) as Record<string, unknown>;
			const family = value.meshFamily as { asymptotic: { gridError: { estimates: { coarse: { CD: unknown } } } } };
			family.asymptotic.gridError.estimates.coarse.CD = invalid;
			expect(qualificationEvidenceSchema.safeParse(value).success).toBe(false);
		}
	});

	test("legacy evidence without a solver runtime identity cannot qualify", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		delete passing.runtimeIdentity;
		expect(failureCodes(passing)).toContain("runtime-identity-missing");
		expect(generateSupportManifest([candidate(passing, "legacy.json")], { now }).entries).toEqual([]);
	});

	test("rejects unknown schema versions, invalid enums, hashes, and non-finite values", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		for (const mutate of [
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.schemaVersion = 2 as 1;
			},
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.backend = "invalid" as QualificationEvidence["backend"];
			},
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.reference!.artifact.sha256 = "not-a-sha256";
			},
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.reference!.artifact.path = "../outside.csv";
			},
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.reference!.artifact.path = " reference.csv ";
			},
			(evidence: Mutable<QualificationEvidence>) => {
				evidence.operatingConditions!.reynolds = Number.POSITIVE_INFINITY;
			},
		]) {
			const malformed = structuredClone(passing);
			mutate(malformed);
			expect(() => qualificationEvidenceSchema.parse(malformed)).toThrow();
		}
	});

	test("a complete steady evidence record qualifies", async () => {
		const passing = await loadFixture(passingUrl);
		const result = evaluateQualificationEvidence(passing, {
			now,
			artifactDigests: declaredArtifactDigests(passing),
		});
		expect(result).toEqual({ qualified: true, failures: [] });
	});

	test("legacy numeric uncertainty without a dedicated assessment cannot qualify", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		delete passing.review!.referenceUncertainty;
		passing.reference!.uncertainty = { CL: 0.0051, CD: 0.00018, CM: 0.0051 };
		expect(qualificationEvidenceSchema.safeParse(passing).success).toBe(true);
		expect(failureCodes(passing)).toContain("reference-uncertainty-unreviewed");
		expect(generateSupportManifest([candidate(passing, "unreviewed-reference.json")], { now }).entries).toEqual([]);
	});

	test("unknown bounds remain explicit and require reviewed acceptance evidence", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		passing.reference!.uncertainty = { CL: null, CD: null, CM: null };
		passing.reference!.uncertaintyRationale = "The source publishes no formal bounds.";
		passing.reference!.observedForceHalfRange = { CL: 0.0051, CD: 0.00018 };
		delete passing.review!.referenceUncertainty;
		expect(qualificationEvidenceSchema.safeParse(passing).success).toBe(true);
		expect(failureCodes(passing)).toContain("reference-uncertainty-unreviewed");
		passing.review!.referenceUncertainty = {
			approved: true,
			basis: "acceptance-rationale",
			rationale: "Synthetic test review: the linked assessment justifies these exact diagnostic tolerances with no published bounds.",
			artifact: { path: "uncertainty-review.json", sha256: "f".repeat(64) },
			bounds: { ...passing.reference!.uncertainty },
			coefficientTolerance: { ...passing.coefficients!.tolerance },
		};
		expect(failureCodes(passing)).toEqual([]);
		const withoutAssessment = { ...declaredArtifactDigests(passing) };
		delete withoutAssessment["uncertainty-review.json"];
		expect(failureCodes(passing, withoutAssessment)).toContain("artifact-missing");
		passing.review!.referenceUncertainty.basis = "published-bounds";
		expect(failureCodes(passing)).toContain("reference-uncertainty-unreviewed");
	});

	test("uncertainty assessment cannot authorize changed bounds, tolerances or a revoked review", async () => {
		const passing = await loadFixture(passingUrl);
		for (const mutate of [
			(evidence: Mutable<QualificationEvidence>) => { evidence.reference!.uncertainty.CM = null; },
			(evidence: Mutable<QualificationEvidence>) => { evidence.reference!.uncertainty.CL = 0.0051; },
			(evidence: Mutable<QualificationEvidence>) => { evidence.coefficients!.tolerance.CD *= 2; },
			(evidence: Mutable<QualificationEvidence>) => { evidence.review!.referenceUncertainty!.approved = false; },
		]) {
			const changed = mutableCopy(passing);
			mutate(changed);
			expect(failureCodes(changed)).toContain("reference-uncertainty-unreviewed");
		}
		const partial = mutableCopy(passing);
		partial.reference!.uncertainty.CM = null;
		partial.review!.referenceUncertainty!.bounds.CM = null;
		expect(failureCodes(partial)).toContain("reference-uncertainty-unreviewed");
		const digests = { ...declaredArtifactDigests(passing), "uncertainty-review.json": "0".repeat(64) };
		expect(failureCodes(passing, digests)).toContain("artifact-checksum-mismatch");
		const revoked = mutableCopy(passing);
		revoked.review!.revoked = true;
		expect(failureCodes(revoked)).toContain("independent-review-failed");
	});

	test("only reference bounds may be null; provided bounds and tolerances stay finite and nonnegative", async () => {
		const passing = await loadFixture(passingUrl);
		for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
			const changed = mutableCopy(passing);
			changed.reference!.uncertainty.CD = value;
			expect(qualificationEvidenceSchema.safeParse(changed).success).toBe(false);
		}
		const changed = mutableCopy(passing);
		expect(qualificationEvidenceSchema.safeParse({
			...changed, coefficients: { ...changed.coefficients, tolerance: { CL: null, CD: 0.002, CM: 0.02 } },
		}).success).toBe(false);
	});

	test("canonical CLI loading preserves unknown bounds without inventing CM or review", async () => {
		const { loadQualificationCase } = await import("../../../../scripts/cfd/qualify");
		const loaded = await loadQualificationCase("naca0012-re6m-m015", "openfoam");
		expect(loaded.definition.reference.uncertainty).toEqual({ CL: null, CD: null, CM: null });
		expect(loaded.definition.reference.observedForceHalfRange).toEqual({ CL: 0.0051, CD: 0.00018 });
		expect(loaded.definition.reference.uncertaintyRationale).toContain("not a substitute");
		expect(loaded.definition.review).toBeUndefined();
		expect(loaded.definition.coefficientTolerance).toEqual({ CL: 0.02, CD: 0.002, CM: 0.02 });
	});

	test("accepts documented references that use a reproducible downloader", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		passing.reference!.redistribution.allowsRedistribution = false;
		expect(failureCodes(passing)).toEqual([]);
	});

	test("returns every mandatory steady failure in stable order", async () => {
		const passing = await loadFixture(passingUrl);
		const cases: Array<{
			code: string;
			mutate: (evidence: Mutable<QualificationEvidence>) => void;
		}> = [
			{
				code: "reference-license-missing",
				mutate: (evidence) => {
					delete evidence.reference!.redistribution.licenseId;
				},
			},
			{
				code: "mesh-fine-missing",
				mutate: (evidence) => {
					evidence.meshFamily!.levels = evidence.meshFamily!.levels.filter(
						(level) => level.level !== "fine",
					);
				},
			},
			{
				code: "mesh-asymptotic-failed",
				mutate: (evidence) => {
					evidence.meshFamily!.asymptotic.passed = false;
				},
			},
			{
				code: "mesh-refinement-invalid",
				mutate: (evidence) => {
					const fine = evidence.meshFamily!.levels.find((level) => level.level === "fine")!;
					fine.cellCount = 5_000;
				},
			},
			{
				code: "residual-convergence-failed",
				mutate: (evidence) => {
					evidence.convergence!.residualPassed = false;
				},
			},
			{
				code: "force-window-failed",
				mutate: (evidence) => {
					evidence.convergence!.forceWindowPassed = false;
				},
			},
			{
				code: "steady-repeats-insufficient",
				mutate: (evidence) => {
					evidence.repeats = evidence.repeats!.slice(0, 2);
				},
			},
			{
				code: "repeatability-failed",
				mutate: (evidence) => {
					evidence.repeatability!.passed = false;
				},
			},
			{
				code: "repeat-mesh-undeclared",
				mutate: (evidence) => {
					for (const repeat of evidence.repeats!) repeat.meshDigest = "0".repeat(64);
				},
			},
			{
				code: "coefficient-validation-failed",
				mutate: (evidence) => {
					evidence.coefficients!.passed = false;
				},
			},
			{
				code: "surface-evidence-missing",
				mutate: (evidence) => {
					delete evidence.surfaceEvidence;
				},
			},
			{
				code: "near-wall-evidence-missing",
				mutate: (evidence) => {
					delete evidence.nearWallEvidence;
				},
			},
			{
				code: "perturbation-geometry-missing",
				mutate: (evidence) => {
					evidence.perturbations = evidence.perturbations!.filter(
						(perturbation) => perturbation.axis !== "geometry",
					);
				},
			},
			{
				code: "perturbation-mach-missing",
				mutate: (evidence) => {
					evidence.perturbations = evidence.perturbations!.filter(
						(perturbation) => perturbation.axis !== "mach",
					);
				},
			},
			{
				code: "platform-version-missing",
				mutate: (evidence) => {
					delete evidence.backendVersion;
				},
			},
			{
				code: "distribution-family-unknown",
				mutate: (evidence) => {
					evidence.distributionFamily = "unknown";
				},
			},
			{
				code: "backend-distribution-mismatch",
				mutate: (evidence) => {
					evidence.backend = "su2";
				},
			},
			{
				code: "negative-path-timeout-missing",
				mutate: (evidence) => {
					evidence.negativePaths = evidence.negativePaths!.filter(
						(result) => result.kind !== "timeout",
					);
				},
			},
			{
				code: "independent-review-failed",
				mutate: (evidence) => {
					evidence.review!.approved = false;
				},
			},
		];

		for (const entry of cases) {
			const changed = mutableCopy(passing);
			entry.mutate(changed);
			expect(failureCodes(changed)).toContain(entry.code);
		}

		const failing = await loadFixture(failingUrl);
		const first = failureCodes(failing);
		expect(first).toEqual(failureCodes(failing));
		expect(first).toEqual([
			"evidence-status-failed",
			"evidence-expiry-missing",
			"platform-version-missing",
			"runtime-identity-missing",
			"runtime-observations-invalid",
			"reference-missing",
			"reference-license-missing",
			"operating-conditions-missing",
			"model-definition-missing",
			"mesh-family-missing",
			"mesh-coarse-missing",
			"mesh-medium-missing",
			"mesh-fine-missing",
			"residual-convergence-failed",
			"force-window-failed",
			"steady-repeats-insufficient",
			"repeatability-failed",
			"coefficient-validation-failed",
			"surface-evidence-missing",
			"near-wall-evidence-missing",
			"perturbation-geometry-missing",
			"perturbation-alpha-missing",
			"perturbation-reynolds-missing",
			"perturbation-mach-missing",
			"negative-path-cancellation-missing",
			"negative-path-timeout-missing",
			"negative-path-malformed-output-missing",
			"negative-path-divergence-missing",
			"negative-path-invalid-mesh-missing",
			"negative-path-missing-dependency-missing",
			"negative-path-field-conversion-failure-missing",
			"independent-review-failed",
		]);
	});

	test("detects an artifact checksum mismatch", async () => {
		const passing = await loadFixture(passingUrl);
		const digests = { ...declaredArtifactDigests(passing) };
		digests[passing.reference!.artifact.path] = "0".repeat(64);
		expect(failureCodes(passing, digests)).toContain("artifact-checksum-mismatch");
	});

	test("sorts linked artifacts without locale-dependent collation", async () => {
		const passing = mutableCopy(await loadFixture(passingUrl));
		passing.reference!.artifact.path = "z-reference.csv";
		passing.surfaceEvidence!.artifact.path = "\u00e4-surface.csv";
		const paths = listQualificationArtifacts(passing).map((artifact) => artifact.path);
		expect(paths.indexOf("z-reference.csv")).toBeLessThan(paths.indexOf("\u00e4-surface.csv"));
	});

	test("enforces transition, compressible, and unsteady preset-specific evidence", async () => {
		const passing = await loadFixture(passingUrl);
		const transition = mutableCopy(passing);
		transition.preset = "low-re-transition";
		expect(failureCodes(transition)).toContain("transition-location-evidence-missing");

		const compressible = mutableCopy(passing);
		compressible.preset = "compressible-steady";
		expect(failureCodes(compressible)).toEqual(
			expect.arrayContaining([
				"compressible-cp-evidence-missing",
				"compressible-shock-evidence-missing",
			]),
		);

		const unsteady = mutableCopy(passing);
		unsteady.preset = "unsteady-separated";
		expect(failureCodes(unsteady)).toEqual(
			expect.arrayContaining([
				"unsteady-timesteps-insufficient",
				"unsteady-startup-discard-missing",
				"unsteady-statistics-failed",
				"unsteady-frequency-evidence-missing",
			]),
		);
	});
});

describe("generated CFD support manifest", () => {
	test("sorts tuple IDs and omits failed or revoked evidence", async () => {
		const passing = await loadFixture(passingUrl);
		const su2 = mutableCopy(passing);
		su2.id = "su2-8.5.0-linux-x64-low-speed-steady-v1";
		su2.backend = "su2";
		su2.distributionFamily = "su2";
		su2.backendVersion = "8.5.0";
		const failed = await loadFixture(failingUrl);
		const revoked = mutableCopy(passing);
		revoked.generatedAt = "2026-10-02T00:00:00.000Z";
		revoked.review!.revoked = true;
		// A later legacy revocation must still suppress an older accepted record.
		delete revoked.review!.referenceUncertainty;

		const generated = generateSupportManifest(
			[
				candidate(su2, "z-su2.json"),
				candidate(failed, "failed.json"),
				candidate(revoked, "revoked.json"),
				candidate(passing, "a-openfoam.json"),
			],
			{ now },
		);
		expect(generated.entries.map((entry) => entry.id)).toEqual([
			`su2:su2:8.5.0:linux:x64:low-speed-steady:${su2.runtimeIdentity!.sha256}`,
		]);
		expect(generated.disabledPresets).toEqual(["scale-resolving-3d"]);
		expect(serializeSupportManifest(generated).endsWith("\n")).toBe(true);
		expect(
			generateSupportManifest(
				[{ ...candidate(passing, "missing-artifacts.json"), artifactDigests: {} }],
				{ now },
			).entries,
		).toEqual([]);

		const asciiVersion = mutableCopy(passing);
		asciiVersion.backendVersion = "z";
		const unicodeVersion = mutableCopy(passing);
		unicodeVersion.backendVersion = "\u00e4";
		const localeStable = generateSupportManifest(
			[candidate(unicodeVersion, "unicode.json"), candidate(asciiVersion, "ascii.json")],
			{ now },
		);
		expect(localeStable.entries.map((entry) => entry.backendVersion)).toEqual(["z", "\u00e4"]);
	});

	test("fails closed for malformed, missing, stale, failed, revoked, or mismatched evidence", async () => {
		const passing = await loadFixture(passingUrl);
		const generated = generateSupportManifest([candidate(passing, "passing.json")], { now });
		const query = {
			backend: "openfoam" as const,
			distributionFamily: "foundation" as const,
			backendVersion: "13",
			platform: "linux" as const,
			architecture: "x64",
			preset: "low-speed-steady" as const,
			runtimeIdentity: passing.runtimeIdentity,
		};
		const bytes = candidate(passing, "passing.json").bytes;
		const qualified = await resolveCfdManifestSupport(generated, query, {
			now,
			loadEvidence: async () => ({
				bytes,
				artifactDigests: declaredArtifactDigests(passing),
			}),
		});
		expect(qualified.support).toBe("qualified");

		const missingEvidence = reviseManifest(generated, [
			{ ...generated.entries[0], evidence: undefined },
		]);
		for (const manifest of [{}, missingEvidence]) {
			const rejected = await resolveCfdManifestSupport(manifest, query, { now });
			expect(rejected.support).toBe("unsupported");
		}
		const unavailable = await resolveCfdManifestSupport(generated, query, { now });
		expect(unavailable.support).toBe("unsupported");

		const stale = await resolveCfdManifestSupport(generated, query, {
			now: "2028-01-01T00:00:00.000Z",
			loadEvidence: async () => ({
				bytes,
				artifactDigests: declaredArtifactDigests(passing),
			}),
		});
		expect(stale.support).toBe("unsupported");

		const mismatched = await resolveCfdManifestSupport(generated, query, {
			now,
			loadEvidence: async () => ({
				bytes: new TextEncoder().encode("{}\n"),
				artifactDigests: {},
			}),
		});
		expect(mismatched.support).toBe("unsupported");

		for (const status of ["failed", "revoked", "unreviewed-uncertainty"] as const) {
			const rejectedEvidence = mutableCopy(passing);
			if (status === "unreviewed-uncertainty") delete rejectedEvidence.review!.referenceUncertainty;
			else rejectedEvidence.status = status;
			if (status === "revoked") rejectedEvidence.review!.revoked = true;
			const source = candidate(rejectedEvidence, `${status}.json`);
			const linked = reviseManifest(generated, [
				{
					...generated.entries[0],
					evidence: {
						path: source.path,
						sha256: createHash("sha256").update(source.bytes).digest("hex"),
					},
				},
			]);
			const rejected = await resolveCfdManifestSupport(linked, query, {
				now,
				loadEvidence: async () => ({
					bytes: source.bytes,
					artifactDigests: source.artifactDigests,
				}),
			});
			expect(rejected.support).toBe("unsupported");
		}

		const otherTuple = mutableCopy(passing);
		otherTuple.backendVersion = "14";
		const otherSource = candidate(otherTuple, "other-tuple.json");
		const mismatchedTuple = reviseManifest(generated, [
			{
				...generated.entries[0],
				evidence: {
					path: otherSource.path,
					sha256: createHash("sha256").update(otherSource.bytes).digest("hex"),
				},
			},
		]);
		const rejectedTuple = await resolveCfdManifestSupport(mismatchedTuple, query, {
			now,
			loadEvidence: async () => ({
				bytes: otherSource.bytes,
				artifactDigests: otherSource.artifactDigests,
			}),
		});
		expect(rejectedTuple.support).toBe("unsupported");
	});

	test("the bundled production manifest contains no qualified tuple", async () => {
		const bundled = loadBundledSupportManifest();
		expect(bundled.entries.some((entry) => entry.support === "qualified")).toBe(false);
		expect(bundled.disabledPresets).toContain("scale-resolving-3d");
		expect(bundled.revision).toMatch(/^[a-f0-9]{64}$/);
		const support = await resolveBundledCfdManifestSupport({
			backend: "openfoam",
			distributionFamily: "foundation",
			backendVersion: "13",
			platform: "linux",
			architecture: "x64",
			preset: "low-speed-steady",
		});
		expect(support.support).toBe("diagnostic-only");
	});

	test("evidence bytes are linked by SHA-256", async () => {
		const passing = await loadFixture(passingUrl);
		const source = candidate(passing, "passing.json");
		const generated = generateSupportManifest([source], { now });
		expect(generated.entries[0].evidence?.sha256).toBe(
			createHash("sha256").update(source.bytes).digest("hex"),
		);
	});
});
