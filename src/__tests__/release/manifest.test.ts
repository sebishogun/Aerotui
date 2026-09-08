import { describe, expect, test } from "bun:test";
import fixture from "../fixtures/release/release-manifest.json";
import { parseManifest, releaseBlockers } from "../../../scripts/release/manifest";

describe("canonical release metadata", () => {
	test("fixture contains all five targets and explicitly missing signing", () => {
		const manifest = parseManifest(fixture);
		expect(manifest.artifacts).toHaveLength(5);
		expect(releaseBlockers(manifest)).toContain("bun-darwin-arm64: notarization is missing");
		expect(() => parseManifest(fixture, { requireSigned: true })).toThrow("signature");
	});

	test.each([
		["duplicate", (m: typeof fixture) => { m.artifacts[1] = m.artifacts[0]; }],
		["missing target", (m: typeof fixture) => { m.artifacts.pop(); }],
		["target mismatch", (m: typeof fixture) => { m.artifacts[0].architecture = "arm64"; }],
		["source mismatch", (m: typeof fixture) => { m.artifacts[0].sourceCommit = "b".repeat(40); }],
		["version mismatch", (m: typeof fixture) => { m.artifacts[0].version = "0.7.3"; }],
		["latest", (m: typeof fixture) => { m.artifacts[0].archive.url = m.artifacts[0].archive.url.replace("v0.7.2", "latest"); }],
		["branch URL", (m: typeof fixture) => { m.artifacts[0].archive.url = "https://github.com/sebishogun/Aerotui/raw/main/aerotui"; }],
		["HTTP", (m: typeof fixture) => { m.artifacts[0].archive.url = m.artifacts[0].archive.url.replace("https:", "http:"); }],
		["query", (m: typeof fixture) => { m.artifacts[0].archive.url += "?download=1"; }],
		["traversal", (m: typeof fixture) => { m.artifacts[0].archive.name = "../aerotui.tar.gz"; }],
		["infinity", (m: typeof fixture) => { m.artifacts[0].archive.size = Infinity; }],
		["fractional bytes", (m: typeof fixture) => { m.artifacts[0].archive.size = 1.5; }],
		["bad digest", (m: typeof fixture) => { m.artifacts[0].archive.sha256 = "0".repeat(63); }],
		["missing native evidence", (m: typeof fixture) => { Object.assign(m.artifacts[0], { nativeVerification: null }); }],
		["wrong native host", (m: typeof fixture) => { m.artifacts[0].nativeVerification.platform = "darwin"; }],
		["wrong native bytes", (m: typeof fixture) => { m.artifacts[0].nativeVerification.executableSha256 = "f".repeat(64); }],
		["wrong version output", (m: typeof fixture) => { m.artifacts[0].nativeVerification.versionOutput = "AeroTUI v0.7.1"; }],
		["missing SBOM", (m: typeof fixture) => { Object.assign(m.artifacts[0], { sbom: null }); }],
		["missing provenance", (m: typeof fixture) => { Object.assign(m.artifacts[0], { provenance: null }); }],
		["invented signing success", (m: typeof fixture) => { Object.assign(m.artifacts[0], { signature: { status: "verified" } }); }],
	] as const)("rejects %s", (_name, change) => {
		const modified = structuredClone(fixture);
		change(modified);
		expect(() => parseManifest(modified)).toThrow();
	});

	test("a host-only candidate cannot pass the full release gate", () => {
		const candidate = { ...structuredClone(fixture), kind: "candidate", artifacts: [fixture.artifacts[0]] };
		expect(parseManifest(candidate).kind).toBe("candidate");
		expect(() => parseManifest(candidate, { requireRelease: true })).toThrow("release");
		expect(releaseBlockers(parseManifest(candidate))).toContain("bun-windows-x64: artifact is missing");
	});
});
