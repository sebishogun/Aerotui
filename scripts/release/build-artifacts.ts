/** Local-only assembly. Partial host output is never named release-manifest.json. */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runCommandTreeArgv } from "../../src/integrations/process-runner";
import { createArchive, readArchive } from "./archives";
import { readRegularFile } from "./files";
import { artifactStem, assetFor, checksumFile, commitSchema, epochSchema, inspectBinary, MAX_EXECUTABLE_BYTES, parseManifest, releaseBlockers, sha256, TARGETS, targetNames, versionSchema, type Artifact, type Target } from "./manifest";
import { verifyArtifactContents, verifyChecksums, verifyNativeVersion } from "./verify-artifacts";
import { canonicalJson, generateSbom } from "./generate-sbom";
import { verifyInventoryBinary } from "./build-inputs";
import { prepareSyft } from "./prepare-sbom-tool";
import { syftPin } from "./syft-pins";

export async function assembleArtifact(options: {
	version: string; sourceCommit: string; sourceDateEpoch: number; target: Target;
	executablePath: string; output: string; native?: boolean; signal?: AbortSignal;
	sbom?: { inventory: unknown; sourceRoot: string; syftPath: string };
}): Promise<Artifact> {
	options.signal?.throwIfAborted();
	const version = versionSchema.parse(options.version), sourceCommit = commitSchema.parse(options.sourceCommit);
	const epoch = epochSchema.parse(options.sourceDateEpoch), target = TARGETS[options.target];
	if (!target) throw new Error("Unsupported release target");
	const executable = await readRegularFile(options.executablePath, MAX_EXECUTABLE_BYTES);
	inspectBinary(executable, options.target);
	const stem = artifactStem(version, options.target);
	const archiveBytes = createArchive(executable, options.target, epoch);
	const archive = assetFor(version, stem + target.extension, archiveBytes);
	const archivePath = join(options.output, archive.name);
	await writeFile(archivePath, archiveBytes, { flag: "wx", mode: 0o644 });
	// Re-read and independently hash the bytes on disk before producing metadata.
	const stored = await readRegularFile(archivePath, archive.size, archive.size);
	if (sha256(stored) !== archive.sha256) throw new Error("Written archive digest mismatch");
	const extracted = readArchive(stored, options.target, epoch);
	if (!extracted.equals(executable)) throw new Error("Archive does not preserve executable bytes");
	const executableSha256 = sha256(executable);
	const nativeVerification = options.native ? await verifyNativeVersion(extracted, options.target, version, options.signal) : null;
	let sbom: Artifact["sbom"] = null, buildInputs: Artifact["buildInputs"] = null, sbomGenerator: Record<string, unknown> | null = null;
	if (options.sbom) {
		const inventory = verifyInventoryBinary(options.sbom.inventory, executable, options.target, true);
		const inventoryBytes = Buffer.from(canonicalJson(inventory));
		const generated = await generateSbom({ ...options, ...options.sbom, inventory, binary: extracted, archive, diagnosticPath: join(options.output, `${stem}.syft-diagnostic.json`) });
		buildInputs = assetFor(version, `${stem}.build-inputs.json`, inventoryBytes);
		sbom = assetFor(version, `${stem}.spdx.json`, generated.bytes);
		await writeFile(join(options.output, buildInputs.name), inventoryBytes, { flag: "wx", mode: 0o644 });
		await writeFile(join(options.output, sbom.name), generated.bytes, { flag: "wx", mode: 0o644 });
		sbomGenerator = generated.provenance;
	}
	const provenanceBytes = Buffer.from(`${JSON.stringify({
		schemaVersion: 1, scope: "archive-assembly", version, sourceCommit, sourceDateEpoch: epoch,
		target: options.target, executableSha256, archiveSha256: archive.sha256,
		archiveFormat: "aerotui-single-executable-v1", bunVersion: Bun.version, zlibVersion: process.versions.zlib,
		sbomGenerator,
	}, null, 2)}\n`);
	const provenance = assetFor(version, `${stem}.provenance.json`, provenanceBytes);
	await writeFile(join(options.output, provenance.name), provenanceBytes, { flag: "wx", mode: 0o644 });
	return { target: options.target, version, sourceCommit, platform: target.platform, architecture: target.architecture,
		archive, executable: { name: target.executable, size: executable.length, sha256: executableSha256 },
		nativeVerification, sbom, buildInputs, provenance, signature: { status: "missing" },
		notarization: target.platform === "darwin" ? "missing" : "not-applicable" };
}

async function command(args: string[], root: string, signal: AbortSignal, timeout = 30000): Promise<string> {
	const result = await runCommandTreeArgv({ args, cwd: root, signal, timeout, stdin: "ignore", maxOutputBytes: 1024 * 1024, killGraceMs: 300 });
	if (!result.success) throw new Error(`${args[0]} failed (exit ${result.code}): ${result.stderr || result.stdout}`);
	return result.stdout.trim();
}

async function main(signal: AbortSignal): Promise<void> {
	const args = Bun.argv.slice(2); if (args[0] === "--") args.shift();
	const { values } = parseArgs({ args, options: { targets: { type: "string" }, output: { type: "string" }, "source-date-epoch": { type: "string" }, syft: { type: "string" }, "syft-archive": { type: "string" } }, strict: true });
	if (!values.targets || !values.output) throw new Error("Usage: release:build --targets bun-linux-x64[,TARGET...] --output NEW_DIRECTORY --source-date-epoch INTEGER [--syft PATH | --syft-archive PATH]");
	if (values.syft !== undefined && values["syft-archive"] !== undefined) throw new Error("Choose either --syft or --syft-archive");
	for (const name of ["syft", "syft-archive"] as const) if (values[name] !== undefined && !values[name]!.trim()) throw new Error(`--${name} requires a path`);
	const scannerPin = syftPin();
	const selected = values.targets.split(",");
	if (new Set(selected).size !== selected.length || selected.some(target => !targetNames.includes(target as Target))) throw new Error("Expected unique supported release targets");
	const epochText = values["source-date-epoch"] ?? process.env.SOURCE_DATE_EPOCH;
	if (!epochText || !/^\d+$/.test(epochText)) throw new Error("An explicit SOURCE_DATE_EPOCH is required");
	const sourceDateEpoch = epochSchema.parse(Number(epochText));
	const root = resolve(import.meta.dir, "../..");
	if (await command(["git", "status", "--porcelain", "--untracked-files=normal"], root, signal)) throw new Error("Release assembly requires a clean committed worktree");
	const sourceCommit = commitSchema.parse(await command(["git", "rev-parse", "HEAD"], root, signal));
	const packageJson = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string; packageManager: string };
	const version = versionSchema.parse(packageJson.version);
	if (packageJson.packageManager !== `bun@${Bun.version}`) throw new Error("Release assembly requires the repository's pinned Bun runtime");
	const output = resolve(values.output);
	// Exclusive reservation: never overwrite another candidate or clean it up.
	await mkdir(output, { mode: 0o700 });
	await writeFile(join(output, ".incomplete"), "Candidate assembly in progress; no release is publishable.\n", { flag: "wx" });
	const work = join(output, ".build"); await mkdir(work, { mode: 0o700 });
	const artifacts: Artifact[] = [];
	try {
		const syftPath = values.syft ? resolve(values.syft) : await prepareSyft(work, { archivePath: values["syft-archive"] ? resolve(values["syft-archive"]) : undefined, signal });
		if (sha256(await readRegularFile(syftPath, scannerPin.size, scannerPin.size)) !== scannerPin.sha256) throw new Error("Syft binary does not match the reviewed pin");
		for (const target of targetNames.filter(target => selected.includes(target))) {
			if (signal.aborted) throw new Error("Release assembly cancelled");
			const binary = join(work, TARGETS[target].executable);
			const inventoryPath = join(work, `${target}.build-inputs.json`);
			const buildOutput = await command([process.execPath, "run", join(root, "scripts/build.ts"), "--target", target, "--outfile", binary, "--build-inputs", inventoryPath], root, signal, 600000);
			await writeFile(join(output, `${target}.build.log`), `${buildOutput}\n`, { flag: "wx", mode: 0o600 });
			await writeFile(join(output, `${target}.metafile.json`), await readRegularFile(`${inventoryPath}.metafile.json`, 32 * 1024 * 1024), { flag: "wx", mode: 0o600 });
			const inventory: unknown = JSON.parse((await readRegularFile(inventoryPath, 32 * 1024 * 1024)).toString("utf8"));
			artifacts.push(await assembleArtifact({ version, sourceCommit, sourceDateEpoch, target, executablePath: binary, output,
				sbom: { inventory, sourceRoot: root, syftPath },
				native: TARGETS[target].platform === process.platform && TARGETS[target].architecture === process.arch, signal }));
			await rm(binary); await rm(`${binary}.native.json`, { force: true });
		}
		if (await command(["git", "status", "--porcelain", "--untracked-files=normal"], root, signal) || await command(["git", "rev-parse", "HEAD"], root, signal) !== sourceCommit) throw new Error("Source changed during release assembly");
		signal.throwIfAborted();
		const manifest = parseManifest({ schemaVersion: 1, kind: "candidate", version, sourceCommit, sourceDateEpoch, artifacts });
		await verifyArtifactContents(manifest, output);
		signal.throwIfAborted();
		const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
		await writeFile(join(output, "candidate-manifest.json"), manifestBytes, { flag: "wx", mode: 0o644 });
		await writeFile(join(output, "SHA256SUMS"), checksumFile(manifest, manifestBytes), { flag: "wx", mode: 0o644 });
		await verifyChecksums(manifest, manifestBytes, output);
		signal.throwIfAborted();
		await rm(join(output, ".incomplete"));
		console.log(JSON.stringify({ output, candidate: "candidate-manifest.json", releaseReady: false, blockers: releaseBlockers(manifest) }, null, 2));
	} finally { await rm(work, { recursive: true, force: true }); }
}

if (import.meta.main) {
	const abort = new AbortController(); const stop = () => abort.abort(new Error("Release assembly cancelled"));
	for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, stop);
	try { await main(abort.signal); }
	catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
	finally { for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.removeListener(name, stop); }
}
