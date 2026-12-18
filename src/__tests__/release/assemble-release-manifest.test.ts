import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPENTUI_VERSION, RELEASE_TARGETS } from "../../../scripts/native-opentui-manifest";
import {
	assembleReleaseManifest,
	extractCandidateArtifacts,
} from "../../../scripts/release/assemble-release-manifest";
import { assembleArtifact } from "../../../scripts/release/build-artifacts";
import type { BuildInputs } from "../../../scripts/release/build-inputs";
import {
	canonicalJson,
	normalizeSpdx,
	sbomProvenance,
} from "../../../scripts/release/generate-sbom";
import {
	assetFor,
	checksumFile,
	parseManifest,
	sha256,
	TARGETS,
	targetNames,
	type Target,
} from "../../../scripts/release/manifest";
import { SYFT_VERSION, type SyftHost } from "../../../scripts/release/syft-pins";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	directories.push(dir);
	return dir;
}

const METADATA = {
	version: "1.0.1",
	sourceCommit: "a".repeat(40),
	sourceDateEpoch: 1788307200,
};

function syntheticExecutable(target: Target): Buffer {
	const bytes = Buffer.alloc(512, 0);
	const { platform, architecture } = TARGETS[target];
	if (platform === "linux") {
		bytes.set([0x7f, 69, 76, 70, 2, 1, 1]);
		bytes.writeUInt16LE(2, 16);
		bytes.writeUInt16LE(architecture === "x64" ? 62 : 183, 18);
	} else if (platform === "win32") {
		bytes.write("MZ");
		bytes.writeUInt32LE(64, 60);
		bytes.write("PE\0\0", 64);
		bytes.writeUInt16LE(0x8664, 68);
		bytes.writeUInt16LE(0x20b, 88);
	} else {
		bytes.writeUInt32LE(0xfeedfacf);
		bytes.writeUInt32LE(architecture === "x64" ? 0x1000007 : 0x100000c, 4);
		bytes.writeUInt32LE(2, 12);
	}
	const nativeTargets = RELEASE_TARGETS[target];
	nativeTargets.forEach((nativeTarget, idx) => {
		bytes.set(Buffer.from(`lib-${nativeTarget}`), 192 + idx * 64);
	});
	return bytes;
}

async function createTargetCandidate(
	target: Target,
	overrides: Partial<typeof METADATA> = {},
	includeNativeVerification = true,
): Promise<{ dir: string; binary: Buffer; executableSha256: string }> {
	const meta = { ...METADATA, ...overrides };
	const dir = await tempDir(`aerotui-cand-${target}-`);
	const binary = syntheticExecutable(target);
	const inputPath = join(dir, "raw-input");
	await writeFile(inputPath, binary);

	const inventory: BuildInputs = {
		schemaVersion: 2,
		target,
		bunVersion: Bun.version,
		binarySha256: sha256(binary),
		inputs: [],
		packages: [],
		nativeLibraries: [],
		externalImports: [],
	};
	const addInput = (path: string, bytes: Buffer) => ({
		path,
		size: bytes.length,
		sha256: sha256(bytes),
		bytesInOutput: bytes.length,
	});
	inventory.inputs.push(addInput("src/cli/index.ts", Buffer.from("synthetic entrypoint")));
	for (const name of ["@opentui/core", "@opentui/solid", "solid-js"]) {
		const manifestPath = `node_modules/${name}/package.json`;
		const version = name.startsWith("@opentui/") ? OPENTUI_VERSION : "1.9.21";
		const bytes = Buffer.from(JSON.stringify({ name, version }));
		inventory.packages.push({ name, version, manifestPath, manifestSha256: sha256(bytes) });
		inventory.inputs.push(addInput(`node_modules/${name}/index.js`, Buffer.from("synthetic module")));
	}
	RELEASE_TARGETS[target].forEach((nativeTarget, idx) => {
		const offset = 192 + idx * 64;
		const marker = Buffer.from(`lib-${nativeTarget}`);
		const libraryPath = `node_modules/.cache/aerotui-native/${nativeTarget}/lib.bin`;
		const entrypointPath = `node_modules/.cache/aerotui-native/${nativeTarget}/index.bun.js`;
		const slice = binary.subarray(offset, offset + marker.length);
		inventory.inputs.push(
			addInput(libraryPath, slice),
			addInput(entrypointPath, Buffer.from("synthetic adapter")),
		);
		inventory.nativeLibraries.push({
			target: nativeTarget,
			offset,
			size: slice.length,
			sha256: sha256(slice),
			key: "b".repeat(64),
			libraryPath,
			entrypointPath,
		});
	});

	const artifact = await assembleArtifact({
		...meta,
		target,
		executablePath: inputPath,
		output: dir,
	});
	await rm(inputPath);

	if (includeNativeVerification) {
		artifact.nativeVerification = {
			platform: TARGETS[target].platform,
			architecture: TARGETS[target].architecture,
			executableSha256: artifact.executable.sha256,
			versionOutput: `AeroTUI v${meta.version}`,
		};
	}

	const rawSpdx = {
		spdxVersion: "SPDX-2.3",
		dataLicense: "CC0-1.0",
		SPDXID: "SPDXRef-DOCUMENT",
		name: "synthetic scanner",
		documentNamespace: `https://example.org/${target}`,
		creationInfo: { created: "2026-12-18T00:00:00Z", creators: [`Tool: syft-${SYFT_VERSION}`] },
		packages: [
			{
				SPDXID: "SPDXRef-DocumentRoot-synthetic",
				name: "synthetic root",
				downloadLocation: "NOASSERTION",
			},
			...inventory.packages.map((pkg, i) => ({
				SPDXID: `SPDXRef-Package-${i}`,
				name: pkg.name,
				versionInfo: pkg.version,
				downloadLocation: "NOASSERTION",
			})),
		],
		files: [
			{
				SPDXID: "SPDXRef-Executable",
				fileName: TARGETS[target].executable,
				checksums: [{ algorithm: "SHA256", checksumValue: inventory.binarySha256 }],
			},
			...inventory.packages.map((pkg, i) => ({
				SPDXID: `SPDXRef-Manifest-${i}`,
				fileName: pkg.manifestPath,
				checksums: [{ algorithm: "SHA256", checksumValue: pkg.manifestSha256 }],
			})),
		],
		relationships: [
			{
				spdxElementId: "SPDXRef-DOCUMENT",
				relatedSpdxElement: "SPDXRef-DocumentRoot-synthetic",
				relationshipType: "DESCRIBES",
			},
		],
	};

	const sbomBytes = normalizeSpdx(rawSpdx, inventory, {
		...meta,
		target,
		archive: artifact.archive,
	});
	const inventoryBytes = Buffer.from(canonicalJson(inventory));
	const ext = TARGETS[target].extension;
	artifact.sbom = assetFor(meta.version, artifact.archive.name.replace(ext, ".spdx.json"), sbomBytes);
	artifact.buildInputs = assetFor(
		meta.version,
		artifact.archive.name.replace(ext, ".build-inputs.json"),
		inventoryBytes,
	);
	await writeFile(join(dir, artifact.sbom.name), sbomBytes);
	await writeFile(join(dir, artifact.buildInputs.name), inventoryBytes);

	const host = `${TARGETS[target].platform}-${TARGETS[target].architecture}` as SyftHost;
	const provenance = JSON.parse(await readFile(join(dir, artifact.provenance!.name), "utf8"));
	provenance.sbomGenerator = sbomProvenance(inventory, sbomBytes, host);
	const provenanceBytes = Buffer.from(canonicalJson(provenance));
	artifact.provenance = assetFor(meta.version, artifact.provenance!.name, provenanceBytes);
	await writeFile(join(dir, artifact.provenance.name), provenanceBytes);

	// Also plant diagnostic files that must NEVER be staged into distributable artifacts.
	await writeFile(join(dir, `${target}.build.log`), "local build log\n");
	await writeFile(join(dir, `${target}.metafile.json`), '{"localPath":"/tmp/secret"}\n');
	await writeFile(
		join(dir, `${artifact.archive.name.replace(ext, ".syft-diagnostic.json")}`),
		'{"raw":true}\n',
	);

	const manifest = parseManifest({
		schemaVersion: 1,
		kind: "candidate",
		...meta,
		artifacts: [artifact],
	});
	const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
	await writeFile(join(dir, "candidate-manifest.json"), manifestBytes);
	await writeFile(join(dir, "SHA256SUMS"), checksumFile(manifest, manifestBytes));

	return { dir, binary, executableSha256: artifact.executable.sha256 };
}

describe("release manifest extraction and five-target assembly", () => {
	test("extractCandidateArtifacts verifies archive, writes exact executable + native sidecar, and excludes diagnostics", async () => {
		const cand = await createTargetCandidate("bun-linux-x64");
		const outDir = await tempDir("aerotui-extract-");
		const outBinary = join(outDir, "dist/aerotui-linux-x64");
		const outSidecar = join(outDir, "dist/aerotui-linux-x64.native.json");
		const stageDir = join(outDir, "staged");

		const result = await extractCandidateArtifacts({
			candidateDir: cand.dir,
			outBinary,
			outNativeSidecar: outSidecar,
			stageDir,
		});

		expect(result.target).toBe("bun-linux-x64");
		expect(result.executableSha256).toBe(cand.executableSha256);
		expect((await readFile(outBinary)).equals(cand.binary)).toBe(true);

		const sidecar = JSON.parse(await readFile(outSidecar, "utf8")) as {
			binary: string;
			libraries: Array<{ target: string; key: string; sha256: string }>;
		};
		expect(sidecar.binary).toBe(cand.executableSha256);
		expect(sidecar.libraries.map((l) => l.target)).toEqual([
			"core-linux-x64",
			"core-linux-x64-musl",
		]);

		const staged = (await readdir(stageDir)).sort();
		expect(staged).toEqual([
			"aerotui-1.0.1-linux-x64.build-inputs.json",
			"aerotui-1.0.1-linux-x64.provenance.json",
			"aerotui-1.0.1-linux-x64.spdx.json",
			"aerotui-1.0.1-linux-x64.tar.gz",
			"candidate-manifest-bun-linux-x64.json",
		]);
	});

	test("assembleReleaseManifest merges all five native candidates, verifies SPDX/provenance, and renders package channels", async () => {
		const stageDir = await tempDir("aerotui-all-staged-");
		for (const target of targetNames) {
			const cand = await createTargetCandidate(target);
			const extDir = await tempDir(`aerotui-ext-${target}-`);
			await extractCandidateArtifacts({
				candidateDir: cand.dir,
				outBinary: join(extDir, TARGETS[target].executable),
				stageDir,
			});
		}

		const parentDir = await tempDir("aerotui-assembled-parent-");
		const outputDir = join(parentDir, "canonical");
		const packagesOut = join(parentDir, "packages");
		const assembled = await assembleReleaseManifest({
			inputDir: stageDir,
			outputDir,
			packagesOut,
		});

		expect(assembled.version).toBe("1.0.1");
		expect(assembled.artifacts).toBe(5);
		expect(assembled.files).toContain("release-manifest.json");
		expect(assembled.files.filter((f) => f.endsWith(".spdx.json"))).toHaveLength(5);
		expect(assembled.files.filter((f) => f.endsWith(".build-inputs.json"))).toHaveLength(5);
		expect(assembled.files.filter((f) => f.endsWith(".provenance.json"))).toHaveLength(5);
		expect(assembled.packages?.files).toBe(13);

		const renderedHomebrew = await readFile(join(packagesOut, "homebrew/aerotui.rb"), "utf8");
		expect(renderedHomebrew).toContain('version "1.0.1"');
		expect(renderedHomebrew).toContain("aerotui-1.0.1-darwin-arm64.tar.gz");
		const renderedAur = await readFile(join(packagesOut, "aur/PKGBUILD"), "utf8");
		expect(renderedAur).toContain("pkgver=1.0.1");
	});

	test("assembleReleaseManifest rejects missing target, cross-target epoch drift, and missing native verification", async () => {
		const stageDir = await tempDir("aerotui-bad-staged-");
		for (const target of targetNames) {
			const overrides = target === "bun-windows-x64" ? { sourceDateEpoch: METADATA.sourceDateEpoch + 60 } : {};
			const cand = await createTargetCandidate(target, overrides);
			const extDir = await tempDir(`aerotui-bad-ext-${target}-`);
			await extractCandidateArtifacts({
				candidateDir: cand.dir,
				outBinary: join(extDir, TARGETS[target].executable),
				stageDir,
			});
		}
		const outParent = await tempDir("aerotui-bad-out-");
		await expect(
			assembleReleaseManifest({ inputDir: stageDir, outputDir: join(outParent, "epoch-drift") }),
		).rejects.toThrow("Cross-target metadata mismatch");

		const stageUnverified = await tempDir("aerotui-unverified-");
		for (const target of targetNames) {
			const cand = await createTargetCandidate(target, {}, target !== "bun-darwin-x64");
			const extDir = await tempDir(`aerotui-unv-ext-${target}-`);
			await extractCandidateArtifacts({
				candidateDir: cand.dir,
				outBinary: join(extDir, TARGETS[target].executable),
				stageDir: stageUnverified,
			});
		}
		await expect(
			assembleReleaseManifest({ inputDir: stageUnverified, outputDir: join(outParent, "no-native") }),
		).rejects.toThrow("Full release requires native verification");

		await rm(join(stageUnverified, "candidate-manifest-bun-linux-arm64.json"));
		await expect(
			assembleReleaseManifest({ inputDir: stageUnverified, outputDir: join(outParent, "missing-target") }),
		).rejects.toThrow();
	});
});
