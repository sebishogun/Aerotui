import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assembleArtifact } from "../../../scripts/release/build-artifacts";
import { OPENTUI_VERSION } from "../../../scripts/native-opentui-manifest";
import type { BuildInputs } from "../../../scripts/release/build-inputs";
import { canonicalJson, normalizeSpdx, sbomProvenance } from "../../../scripts/release/generate-sbom";
import { assetFor, checksumFile, parseManifest, sha256, type Asset, type Manifest } from "../../../scripts/release/manifest";
import { extractSyft, prepareSyft } from "../../../scripts/release/prepare-sbom-tool";
import { SYFT_HOSTS, SYFT_VERSION, syftPin } from "../../../scripts/release/syft-pins";
import { verifyArtifacts, verifyChecksums } from "../../../scripts/release/verify-artifacts";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function directory() { const path = await mkdtemp(join(tmpdir(), "aerotui-evidence-test-")); directories.push(path); return path; }
const metadata = { version: "0.7.2", sourceCommit: "a".repeat(40), sourceDateEpoch: 1788307200 };
async function fixture() {
	const output = await directory(), binary = Buffer.alloc(256);
	binary.set([0x7f, 69, 76, 70, 2, 1, 1]); binary.writeUInt16LE(2, 16); binary.writeUInt16LE(62, 18);
	binary.set(Buffer.from("native-a"), 128); binary.set(Buffer.from("native-b"), 192);
	const inventory: BuildInputs = { schemaVersion: 2, target: "bun-linux-x64", bunVersion: Bun.version, binarySha256: sha256(binary), inputs: [], packages: [], nativeLibraries: [], externalImports: [] };
	const input = (path: string, bytes: Buffer) => ({ path, size: bytes.length, sha256: sha256(bytes), bytesInOutput: bytes.length });
	inventory.inputs.push(input("src/cli/index.ts", Buffer.from("synthetic source")));
	for (const name of ["@opentui/core", "@opentui/solid", "solid-js"]) {
		const manifestPath = `node_modules/${name}/package.json`;
		const version = name.startsWith("@opentui/") ? OPENTUI_VERSION : "1.0.0";
		const bytes = Buffer.from(JSON.stringify({ name, version }));
		inventory.packages.push({ name, version, manifestPath, manifestSha256: sha256(bytes) });
		inventory.inputs.push(input(`node_modules/${name}/index.js`, Buffer.from("synthetic module")));
	}
	for (const [target, offset] of [["core-linux-x64", 128], ["core-linux-x64-musl", 192]] as const) {
		const libraryPath = `node_modules/.cache/${target}/libopentui.so`, entrypointPath = `node_modules/.cache/${target}/index.ts`;
		const bytes = binary.subarray(offset, offset + 8);
		inventory.inputs.push(input(libraryPath, bytes), input(entrypointPath, Buffer.from("synthetic adapter")));
		inventory.nativeLibraries.push({ target, offset, size: 8, sha256: sha256(bytes), key: "b".repeat(64), libraryPath, entrypointPath });
	}
	const executablePath = join(output, "input"); await writeFile(executablePath, binary);
	const artifact = await assembleArtifact({ ...metadata, target: "bun-linux-x64", executablePath, output });
	const raw = { spdxVersion: "SPDX-2.3", dataLicense: "CC0-1.0", SPDXID: "SPDXRef-DOCUMENT", name: "synthetic scanner", documentNamespace: "https://example.org/synthetic",
		creationInfo: { created: "2026-09-08T00:00:00Z", creators: [`Tool: syft-${SYFT_VERSION}`] },
		packages: [{ SPDXID: "SPDXRef-DocumentRoot-synthetic", name: "synthetic root", downloadLocation: "NOASSERTION" }, ...inventory.packages.map((pkg, i) => ({ SPDXID: `SPDXRef-Package-${i}`, name: pkg.name, versionInfo: pkg.version, downloadLocation: "NOASSERTION" }))],
		files: [{ SPDXID: "SPDXRef-Executable", fileName: "aerotui", checksums: [{ algorithm: "SHA256", checksumValue: inventory.binarySha256 }] }, ...inventory.packages.map((pkg, i) => ({ SPDXID: `SPDXRef-Manifest-${i}`, fileName: pkg.manifestPath, checksums: [{ algorithm: "SHA256", checksumValue: pkg.manifestSha256 }] }))],
		relationships: [{ spdxElementId: "SPDXRef-DOCUMENT", relatedSpdxElement: "SPDXRef-DocumentRoot-synthetic", relationshipType: "DESCRIBES" }],
	};
	const sbom = normalizeSpdx(raw, inventory, { ...metadata, target: artifact.target, archive: artifact.archive });
	artifact.sbom = assetFor(metadata.version, artifact.archive.name.replace(".tar.gz", ".spdx.json"), sbom);
	artifact.buildInputs = assetFor(metadata.version, artifact.archive.name.replace(".tar.gz", ".build-inputs.json"), Buffer.from(canonicalJson(inventory)));
	await writeFile(join(output, artifact.sbom.name), sbom); await writeFile(join(output, artifact.buildInputs.name), canonicalJson(inventory));
	const provenance = JSON.parse(await readFile(join(output, artifact.provenance!.name), "utf8"));
	provenance.sbomGenerator = sbomProvenance(inventory, sbom, "linux-x64");
	const provenanceBytes = Buffer.from(canonicalJson(provenance));
	artifact.provenance = assetFor(metadata.version, artifact.provenance!.name, provenanceBytes);
	await writeFile(join(output, artifact.provenance.name), provenanceBytes);
	const manifest = parseManifest({ schemaVersion: 1, kind: "candidate", ...metadata, artifacts: [artifact] });
	const manifestBytes = Buffer.from(canonicalJson(manifest));
	await writeFile(join(output, "candidate-manifest.json"), manifestBytes);
	await writeFile(join(output, "SHA256SUMS"), checksumFile(manifest, manifestBytes));
	return { output, manifest, manifestBytes };
}

async function editAsset(output: string, asset: Asset, change: (data: Record<string, any>) => void) {
	// Fixtures deliberately model malformed untrusted JSON, including absent fields.
	const data = JSON.parse(await readFile(join(output, asset.name), "utf8")); change(data);
	const bytes = Buffer.from(canonicalJson(data)); await writeFile(join(output, asset.name), bytes);
	Object.assign(asset, assetFor(metadata.version, asset.name, bytes));
}

describe("bound release dependency evidence", () => {
	test("verifies the whole evidence set read-only while leaving native coverage blocked", async () => {
		const { output, manifest, manifestBytes } = await fixture();
		const result = await verifyArtifacts(manifest, output);
		expect(result.nativeExecutions).toBe(0);
		expect(result.blockers).toContain("bun-linux-x64: native runtime dependency review is missing");
		await expect(verifyChecksums(manifest, manifestBytes, output)).resolves.toBeUndefined();
		expect(checksumFile(manifest, manifestBytes).toString().trim().split("\n")).toHaveLength(5);
	});

	test.each(["empty SPDX", "package", "file", "source", "native digest", "relationship"])("rejects forged %s even after its manifest hash is updated", async name => {
		const { output, manifest } = await fixture(); const row = manifest.artifacts[0];
		await editAsset(output, row.sbom!, data => {
			if (name === "empty SPDX") { for (const key of Object.keys(data)) delete data[key]; data.spdxVersion = "SPDX-2.3"; }
			if (name === "package") data.packages.find((p: { name: string }) => p.name === "solid-js").versionInfo = "9.0.0";
			if (name === "file") data.files[0].checksums[0].checksumValue = "f".repeat(64);
			if (name === "source") data.documentNamespace = "https://example.org/wrong-source";
			if (name === "native digest") data.packages.find((p: { SPDXID: string }) => p.SPDXID === "SPDXRef-Native-core-linux-x64").checksums[0].checksumValue = "f".repeat(64);
			if (name === "relationship") data.relationships = [];
		});
		await expect(verifyArtifacts(manifest, output)).rejects.toThrow();
	});

	test.each(["binary", "offset", "native target", "entrypoint", "OpenTUI version", "inventory digest", "scanner digest", "reviewed status"])("rejects forged %s provenance or inventory", async name => {
		const { output, manifest } = await fixture(); const row = manifest.artifacts[0];
		const provenance = ["inventory digest", "scanner digest", "reviewed status"].includes(name);
		await editAsset(output, (provenance ? row.provenance : row.buildInputs)!, data => {
			if (name === "binary") data.binarySha256 = "f".repeat(64);
			if (name === "offset") data.nativeLibraries[0].offset++;
			if (name === "native target") data.nativeLibraries.pop();
			if (name === "entrypoint") data.inputs = data.inputs.filter((i: { path: string }) => i.path !== "src/cli/index.ts");
			if (name === "OpenTUI version") data.packages.find((p: { name: string }) => p.name === "@opentui/core").version = "9.0.0";
			if (name === "inventory digest") data.sbomGenerator.inputInventorySha256 = "f".repeat(64);
			if (name === "scanner digest") data.sbomGenerator.sha256 = "f".repeat(64);
			if (name === "reviewed status") data.sbomGenerator.nativeRuntimeClosure = "reviewed";
		});
		await expect(verifyArtifacts(manifest, output)).rejects.toThrow();
	});

	test("rejects missing inventory and missing, duplicated or extra checksum entries", async () => {
		const { output, manifest, manifestBytes } = await fixture();
		const incomplete = structuredClone(manifest); incomplete.artifacts[0].buildInputs = null;
		await expect(verifyArtifacts(incomplete, output)).rejects.toThrow("bound build inputs");
		const checksums = checksumFile(manifest, manifestBytes).toString();
		for (const changed of [checksums.split("\n").slice(1).join("\n"), checksums + checksums, `${checksums}${"a".repeat(64)}  extra.json\n`]) {
			await writeFile(join(output, "SHA256SUMS"), changed);
			await expect(verifyChecksums(manifest, manifestBytes, output)).rejects.toThrow("SHA256SUMS");
		}
		await rm(join(output, "SHA256SUMS"));
		await expect(verifyChecksums(manifest, manifestBytes, output)).rejects.toThrow();
	});
});

describe("pinned scanner acquisition", () => {
	test("covers all supported runner hosts and rejects altered archives before extraction", () => {
		expect(Object.keys(SYFT_HOSTS).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"]);
		for (const pin of Object.values(SYFT_HOSTS)) expect(() => extractSyft(Buffer.from("untrusted archive"), pin.host)).toThrow("checksum/size");
		expect(() => syftPin("linux", "ia32")).toThrow("Unsupported");
	});
	test("honors cancellation before download or writing tool bytes", async () => {
		const output = await directory(); const controller = new AbortController(); controller.abort();
		await expect(prepareSyft(output, { signal: controller.signal })).rejects.toThrow();
	});
});
