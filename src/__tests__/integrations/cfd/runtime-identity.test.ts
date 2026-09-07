import { describe, expect, test } from "bun:test";
import passingFixture from "../../fixtures/cfd/qualification/passing.json";
import { evaluateQualificationEvidence, listQualificationArtifacts } from "../../../integrations/cfd/qualification/evaluate";
import { generateSupportManifest, resolveCfdManifestSupport, type CfdManifestQuery } from "../../../integrations/cfd/qualification/manifest";
import { qualificationEvidenceSchema, type QualificationEvidence } from "../../../integrations/cfd/qualification/schema";
import { cfdRuntimeIdentitySchema, computeCfdRuntimeIdentityDigest } from "../../../integrations/cfd/qualification/runtime-identity";

const now = "2026-10-01T00:00:00.000Z";

function evidence(): QualificationEvidence {
	return qualificationEvidenceSchema.parse(passingFixture);
}

function candidate(value: QualificationEvidence, path = "tested.json") {
	return {
		path,
		bytes: new TextEncoder().encode(JSON.stringify(value)),
		artifactDigests: Object.fromEntries(listQualificationArtifacts(value).map(({ path, sha256 }) => [path, sha256])),
	};
}

function changedBuild(): QualificationEvidence {
	const value = evidence();
	const payload = { ...value.runtimeIdentity!, artifacts: value.runtimeIdentity!.artifacts.map((artifact) => ({
		...artifact, sha256: artifact.role === "executable" ? "a".repeat(64) : artifact.sha256,
	})) };
	value.runtimeIdentity = cfdRuntimeIdentitySchema.parse({ ...payload, sha256: computeCfdRuntimeIdentityDigest(payload) });
	value.runtimeObservations = value.runtimeObservations!.map((observation) => ({ ...observation, runtimeSha256: value.runtimeIdentity!.sha256 }));
	return value;
}

function query(value: QualificationEvidence): CfdManifestQuery {
	return {
		backend: value.backend, distributionFamily: value.distributionFamily,
		backendVersion: value.backendVersion!, platform: "linux", architecture: value.architecture!,
		preset: value.preset, runtimeIdentity: value.runtimeIdentity,
	};
}

describe("CFD runtime identity", () => {
	test("recomputes content hashes and rejects ambiguous, unordered or path-based artifact identities", () => {
		const original = evidence().runtimeIdentity!;
		expect(computeCfdRuntimeIdentityDigest({ artifacts: original.artifacts, executionProfileSha256: original.executionProfileSha256, schemaVersion: 1 })).toBe(original.sha256);
		const solver = original.artifacts[0];
		const variants = [
			{ ...original, sha256: "0".repeat(64) },
			{ ...original, executionProfileSha256: "invalid" },
			{ ...original, artifacts: [...original.artifacts].reverse() },
			{ ...original, artifacts: [solver, solver, ...original.artifacts.slice(1)] },
			{ ...original, artifacts: original.artifacts.slice(1) },
			{ ...original, artifacts: [{ ...solver, id: "/tmp/solver" }, ...original.artifacts.slice(1)] },
		];
		for (const [index, variant] of variants.entries()) {
			const invalid = index === 0 ? variant : { ...variant, sha256: computeCfdRuntimeIdentityDigest(variant) };
			expect(cfdRuntimeIdentitySchema.safeParse(invalid).success).toBe(false);
		}
		const profileChange = { ...original, executionProfileSha256: "f".repeat(64) };
		expect(computeCfdRuntimeIdentityDigest(profileChange)).not.toBe(original.sha256);
	});

	test("missing runtime, a same-version replacement and a changed loader profile cannot inherit qualification", async () => {
		const tested = evidence();
		const source = candidate(tested);
		const manifest = generateSupportManifest([source], { now });
		let loads = 0;
		const options = { now, loadEvidence: async () => { loads++; return source; } };
		expect((await resolveCfdManifestSupport(manifest, query(tested), options)).support).toBe("qualified");
		const changedProfile = { ...tested.runtimeIdentity!, executionProfileSha256: "f".repeat(64) };
		for (const installation of [
			{ ...query(tested), runtimeIdentity: undefined },
			query(changedBuild()),
			{ ...query(tested), runtimeIdentity: { ...changedProfile, sha256: computeCfdRuntimeIdentityDigest(changedProfile) } },
		]) {
			expect((await resolveCfdManifestSupport(manifest, installation, options)).support).toBe("diagnostic-only");
		}
		expect(loads).toBe(1);
	});

	test("detects a selection change while loading evidence", async () => {
		const tested = evidence();
		const source = candidate(tested);
		const manifest = generateSupportManifest([source], { now });
		const installation = { ...query(tested) };
		const result = await resolveCfdManifestSupport(manifest, installation, { now, loadEvidence: async () => {
			installation.runtimeIdentity = changedBuild().runtimeIdentity;
			return source;
		} });
		expect(result.support).toBe("diagnostic-only");
		expect(result.reasons.join(" ")).toContain("changed while checking");
	});

	test("same-version builds remain distinct and a revocation removes only the named build", () => {
		const original = evidence();
		const changed = changedBuild();
		const sources = [candidate(original, "original.json"), candidate(changed, "changed.json")];
		expect(generateSupportManifest(sources, { now }).entries).toHaveLength(2);
		const revoked = { ...original, status: "revoked" as const };
		const manifest = generateSupportManifest([...sources, candidate(revoked, "revoked.json")], { now });
		expect(manifest.entries.map(({ runtimeIdentity }) => runtimeIdentity.sha256)).toEqual([changed.runtimeIdentity!.sha256]);
		// An old-format record cannot name which build failed: conservatively
		// revoke every earlier build of that version, including tied timestamps.
		delete revoked.runtimeIdentity;
		expect(generateSupportManifest([...sources, candidate(revoked, "legacy-revoked.json")], { now }).entries).toEqual([]);
	});

	test.each([true, false])("orders revocations by timestamp instant with legacy=%s", (legacy) => {
		const original = { ...evidence(), generatedAt: "2026-09-02T12:00:00Z" };
		for (const generatedAt of ["2026-09-02T12:00:00.000Z", "2026-09-02T12:00:00.500Z"]) {
			const revoked = { ...original, status: "revoked" as const, generatedAt };
			if (legacy) delete revoked.runtimeIdentity;
			const sources = [candidate(original, "original.json"), candidate(revoked, "revoked.json")];
			expect(generateSupportManifest(sources, { now }).entries).toEqual([]);
			expect(generateSupportManifest([...sources].reverse(), { now }).entries).toEqual([]);
		}
	});

	test("requires retained, checksummed capture for every mesh, repeat and perturbation", () => {
		const original = evidence();
		for (const runId of ["mesh-fine", "repeat-medium-3", "perturb-mach-upper"]) {
			const missing = evidence();
			missing.runtimeObservations = missing.runtimeObservations!.filter((run) => run.runId !== runId);
			expect(evaluateQualificationEvidence(missing, { now, artifactDigests: candidate(missing).artifactDigests }).failures.map(({ code }) => code)).toContain("runtime-observations-invalid");
		}
		const forged = evidence();
		forged.runtimeObservations![0].runtimeSha256 = changedBuild().runtimeIdentity!.sha256;
		expect(generateSupportManifest([candidate(forged)], { now }).entries).toEqual([]);
		const missingTrace = candidate(original);
		delete missingTrace.artifactDigests[original.runtimeObservations![0].artifact.path];
		expect(generateSupportManifest([missingTrace], { now }).entries).toEqual([]);
		const duplicate = evidence();
		duplicate.runtimeObservations![1] = duplicate.runtimeObservations![0];
		expect(generateSupportManifest([candidate(duplicate)], { now }).entries).toEqual([]);
	});
});
