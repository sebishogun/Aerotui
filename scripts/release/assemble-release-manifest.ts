/** Extract verified target executables and assemble the canonical five-target release manifest. */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { RELEASE_TARGETS } from "../native-opentui-manifest";
import { readArchive } from "./archives";
import { verifyInventoryBinary } from "./build-inputs";
import { readRegularFile } from "./files";
import {
	artifactAssets,
	checksumFile,
	inspectBinary,
	MAX_ARCHIVE_BYTES,
	parseManifest,
	sha256,
	targetNames,
	type Artifact,
	type Manifest,
	type Target,
} from "./manifest";
import { writePackageDefinitions } from "./render-packages";
import { verifyArtifacts, verifyChecksums } from "./verify-artifacts";

export interface ExtractCandidateOptions {
	candidateDir: string;
	outBinary: string;
	outNativeSidecar?: string;
	stageDir?: string;
	signal?: AbortSignal;
}

export interface ExtractCandidateResult {
	target: Target;
	version: string;
	archiveName: string;
	executableSha256: string;
	stagedFiles: string[];
}

/**
 * Verify a single-target candidate directory, extract its exact verified executable,
 * optionally emit a `.native.json` sidecar from the verified build-inputs receipt,
 * and stage ONLY distributable files (never logs, metafiles, or raw Syft diagnostics).
 */
export async function extractCandidateArtifacts(
	options: ExtractCandidateOptions,
): Promise<ExtractCandidateResult> {
	options.signal?.throwIfAborted();
	const candidateDir = resolve(options.candidateDir);
	const manifestPath = join(candidateDir, "candidate-manifest.json");
	const manifestBytes = await readRegularFile(manifestPath, 1024 * 1024);
	const parsed: unknown = JSON.parse(manifestBytes.toString("utf8"));
	const manifest = parseManifest(parsed);
	if (manifest.kind !== "candidate" || manifest.artifacts.length !== 1) {
		throw new Error("Expected a single-target candidate manifest");
	}
	await verifyArtifacts(parsed, candidateDir, { signal: options.signal });
	await verifyChecksums(manifest, manifestBytes, candidateDir);

	const artifact = manifest.artifacts[0];
	const archiveBytes = await readRegularFile(
		join(candidateDir, artifact.archive.name),
		MAX_ARCHIVE_BYTES,
		artifact.archive.size,
	);
	if (sha256(archiveBytes) !== artifact.archive.sha256) {
		throw new Error(`Archive SHA-256 mismatch: ${artifact.archive.name}`);
	}
	const executable = readArchive(archiveBytes, artifact.target, manifest.sourceDateEpoch);
	if (
		executable.length !== artifact.executable.size ||
		sha256(executable) !== artifact.executable.sha256
	) {
		throw new Error("Extracted executable size/SHA-256 mismatch");
	}
	inspectBinary(executable, artifact.target);

	const outBinary = resolve(options.outBinary);
	await mkdir(dirname(outBinary), { recursive: true });
	await writeFile(outBinary, executable, { mode: 0o755 });
	if (process.platform !== "win32") {
		await chmod(outBinary, 0o755);
	}

	if (options.outNativeSidecar) {
		if (!artifact.buildInputs) {
			throw new Error("Candidate is missing bound build-inputs metadata required for native sidecar");
		}
		const inventoryBytes = await readRegularFile(
			join(candidateDir, artifact.buildInputs.name),
			32 * 1024 * 1024,
			artifact.buildInputs.size,
		);
		if (sha256(inventoryBytes) !== artifact.buildInputs.sha256) {
			throw new Error(`Build inventory SHA-256 mismatch: ${artifact.buildInputs.name}`);
		}
		const inventory = verifyInventoryBinary(
			JSON.parse(inventoryBytes.toString("utf8")),
			executable,
			artifact.target,
			true,
		);
		const expectedOrder: readonly string[] = RELEASE_TARGETS[artifact.target];
		const orderedLibraries = expectedOrder.map((nativeTarget) => {
			const match = inventory.nativeLibraries.find((lib) => lib.target === nativeTarget);
			if (!match) {
				throw new Error(`Missing native library ${nativeTarget} in build inventory`);
			}
			return { target: match.target, key: match.key, sha256: match.sha256 };
		});
		const sidecarPath = resolve(options.outNativeSidecar);
		await mkdir(dirname(sidecarPath), { recursive: true });
		await writeFile(
			sidecarPath,
			`${JSON.stringify(
				{
					binary: inventory.binarySha256,
					libraries: orderedLibraries,
				},
				null,
				2,
			)}\n`,
			{ mode: 0o644 },
		);
	}

	const stagedFiles: string[] = [];
	if (options.stageDir) {
		const stageDir = resolve(options.stageDir);
		await mkdir(stageDir, { recursive: true });
		for (const asset of artifactAssets(artifact)) {
			const bytes = await readRegularFile(
				join(candidateDir, asset.name),
				MAX_ARCHIVE_BYTES,
				asset.size,
			);
			if (sha256(bytes) !== asset.sha256) {
				throw new Error(`Candidate asset SHA-256 mismatch while staging: ${asset.name}`);
			}
			await writeFile(join(stageDir, asset.name), bytes, { mode: 0o644 });
			stagedFiles.push(asset.name);
		}
		const targetManifestName = `candidate-manifest-${artifact.target}.json`;
		await writeFile(join(stageDir, targetManifestName), manifestBytes, { mode: 0o644 });
		stagedFiles.push(targetManifestName);
	}

	return {
		target: artifact.target,
		version: manifest.version,
		archiveName: artifact.archive.name,
		executableSha256: artifact.executable.sha256,
		stagedFiles,
	};
}

export interface AssembleReleaseManifestOptions {
	inputDir: string;
	outputDir: string;
	packagesOut?: string;
	signal?: AbortSignal;
}

export interface AssembleReleaseManifestResult {
	version: string;
	sourceCommit: string;
	sourceDateEpoch: number;
	artifacts: number;
	files: string[];
	blockers: string[];
	packages?: { output: string; files: number };
}

/**
 * Merge all five per-target native candidates into one canonical `release-manifest.json`,
 * verify every archive, executable header, build-inputs receipt, SPDX 2.3 SBOM, provenance
 * binding, and checksum, and optionally render package-manager definitions.
 */
export async function assembleReleaseManifest(
	options: AssembleReleaseManifestOptions,
): Promise<AssembleReleaseManifestResult> {
	options.signal?.throwIfAborted();
	const inputDir = resolve(options.inputDir);
	const outputDir = resolve(options.outputDir);
	const artifacts: Artifact[] = [];
	let expectedVersion: string | undefined;
	let expectedCommit: string | undefined;
	let expectedEpoch: number | undefined;

	for (const target of targetNames) {
		options.signal?.throwIfAborted();
		const manifestName = `candidate-manifest-${target}.json`;
		const bytes = await readRegularFile(join(inputDir, manifestName), 1024 * 1024);
		const candidate = parseManifest(JSON.parse(bytes.toString("utf8")));
		if (candidate.kind !== "candidate" || candidate.artifacts.length !== 1) {
			throw new Error(`Expected single-target candidate manifest in ${manifestName}`);
		}
		const row = candidate.artifacts[0];
		if (row.target !== target) {
			throw new Error(`Target mismatch in ${manifestName}: expected ${target}, got ${row.target}`);
		}
		if (expectedVersion === undefined) {
			expectedVersion = candidate.version;
			expectedCommit = candidate.sourceCommit;
			expectedEpoch = candidate.sourceDateEpoch;
		} else if (
			candidate.version !== expectedVersion ||
			candidate.sourceCommit !== expectedCommit ||
			candidate.sourceDateEpoch !== expectedEpoch
		) {
			throw new Error(`Cross-target metadata mismatch in ${manifestName}`);
		}
		artifacts.push(row);
	}

	const releaseManifest: Manifest = parseManifest(
		{
			schemaVersion: 1,
			kind: "release",
			version: expectedVersion,
			sourceCommit: expectedCommit,
			sourceDateEpoch: expectedEpoch,
			artifacts,
		},
		{ requireRelease: true },
	);

	await mkdir(outputDir, { recursive: true });
	const copiedFiles: string[] = [];
	for (const artifact of releaseManifest.artifacts) {
		options.signal?.throwIfAborted();
		for (const asset of artifactAssets(artifact)) {
			const bytes = await readRegularFile(
				join(inputDir, asset.name),
				MAX_ARCHIVE_BYTES,
				asset.size,
			);
			if (sha256(bytes) !== asset.sha256) {
				throw new Error(`Asset SHA-256 mismatch while assembling release: ${asset.name}`);
			}
			await writeFile(join(outputDir, asset.name), bytes, { flag: "wx", mode: 0o644 });
			copiedFiles.push(asset.name);
		}
	}

	const manifestBytes = Buffer.from(`${JSON.stringify(releaseManifest, null, 2)}\n`);
	await writeFile(join(outputDir, "release-manifest.json"), manifestBytes, {
		flag: "wx",
		mode: 0o644,
	});
	copiedFiles.push("release-manifest.json");
	await writeFile(join(outputDir, "SHA256SUMS"), checksumFile(releaseManifest, manifestBytes), {
		flag: "wx",
		mode: 0o644,
	});

	const verified = await verifyArtifacts(releaseManifest, outputDir, {
		requireRelease: true,
		signal: options.signal,
	});
	await verifyChecksums(releaseManifest, manifestBytes, outputDir);

	let packages: { output: string; files: number } | undefined;
	if (options.packagesOut) {
		const rendered = await writePackageDefinitions(releaseManifest, options.packagesOut);
		packages = { output: rendered.output, files: rendered.files };
	}

	return {
		version: releaseManifest.version,
		sourceCommit: releaseManifest.sourceCommit,
		sourceDateEpoch: releaseManifest.sourceDateEpoch,
		artifacts: verified.artifacts,
		files: copiedFiles.sort(),
		blockers: verified.blockers,
		packages,
	};
}

async function main(signal: AbortSignal): Promise<void> {
	const args = Bun.argv.slice(2);
	if (args[0] === "--") args.shift();
	const { values } = parseArgs({
		args,
		options: {
			extract: { type: "boolean" },
			assemble: { type: "boolean" },
			candidate: { type: "string" },
			"out-binary": { type: "string" },
			"out-native-sidecar": { type: "string" },
			"stage-dir": { type: "string" },
			input: { type: "string" },
			output: { type: "string" },
			"packages-out": { type: "string" },
		},
		strict: true,
		allowPositionals: false,
	});

	if (Boolean(values.extract) === Boolean(values.assemble)) {
		throw new Error("Choose exactly one mode: --extract or --assemble");
	}
	if (values.extract) {
		if (!values.candidate || !values["out-binary"]) {
			throw new Error(
				"Usage: assemble-release-manifest.ts --extract --candidate DIR --out-binary FILE [--out-native-sidecar FILE] [--stage-dir DIR]",
			);
		}
		const result = await extractCandidateArtifacts({
			candidateDir: values.candidate,
			outBinary: values["out-binary"],
			outNativeSidecar: values["out-native-sidecar"],
			stageDir: values["stage-dir"],
			signal,
		});
		console.log(JSON.stringify(result, null, 2));
		return;
	}
	if (!values.input || !values.output) {
		throw new Error(
			"Usage: assemble-release-manifest.ts --assemble --input DIR --output DIR [--packages-out DIR]",
		);
	}
	const result = await assembleReleaseManifest({
		inputDir: values.input,
		outputDir: values.output,
		packagesOut: values["packages-out"],
		signal,
	});
	console.log(JSON.stringify(result, null, 2));
}

if (import.meta.main) {
	const abort = new AbortController();
	const stop = () => abort.abort(new Error("Release manifest operation cancelled"));
	for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, stop);
	try {
		await main(abort.signal);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	} finally {
		for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.removeListener(name, stop);
	}
}
