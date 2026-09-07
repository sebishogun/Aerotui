import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runCommandTreeArgv } from "../../src/integrations/process-runner";
import { readArchive } from "./archives";
import { readRegularFile } from "./files";
import { inspectBinary, MAX_ARCHIVE_BYTES, parseManifest, releaseBlockers, sha256, TARGETS, type Artifact, type Asset, type Target } from "./manifest";

/** Execute only on the actual matching host, in a private directory, bounded. */
export async function verifyNativeVersion(bytes: Buffer, target: Target, version: string, signal?: AbortSignal): Promise<NonNullable<Artifact["nativeVerification"]>> {
	signal?.throwIfAborted();
	const identity = TARGETS[target];
	if (process.platform !== identity.platform || process.arch !== identity.architecture) throw new Error(`Native verification requires a matching host for ${target}`);
	inspectBinary(bytes, target);
	const directory = await mkdtemp(join(tmpdir(), "aerotui-release-native-"));
	try {
		const executablePath = join(directory, identity.executable);
		await writeFile(executablePath, bytes, { mode: 0o700, flag: "wx" });
		for (const name of ["data", "tmp", "config", "cache", "state"]) await mkdir(join(directory, name), { mode: 0o700 });
		const execution = await runCommandTreeArgv({ args: [executablePath, "--version"], cwd: directory,
			timeout: 15000, maxOutputBytes: 4096, killGraceMs: 150, signal, stdin: "ignore",
			env: { ...process.env, AEROTUI_HOME: join(directory, "data"), TMPDIR: join(directory, "tmp"),
				XDG_CONFIG_HOME: join(directory, "config"), XDG_CACHE_HOME: join(directory, "cache"), XDG_DATA_HOME: join(directory, "data"), XDG_STATE_HOME: join(directory, "state") },
		});
		if (!execution.success || execution.stdout.trim() !== `AeroTUI v${version}` || execution.stderr.trim()) throw new Error(`Native --version verification failed for ${target} (exit ${execution.code}, timeout ${execution.timedOut})`);
		const executableSha256 = sha256(bytes);
		if (sha256(await readRegularFile(executablePath, bytes.length, bytes.length)) !== executableSha256) throw new Error("Executable changed during native verification");
		return { platform: identity.platform, architecture: identity.architecture, executableSha256, versionOutput: execution.stdout.trim() };
	} finally { await rm(directory, { recursive: true, force: true }); }
}

async function verifiedAsset(directory: string, asset: Asset, maximum = MAX_ARCHIVE_BYTES): Promise<Buffer> {
	const bytes = await readRegularFile(join(directory, asset.name), maximum, asset.size);
	if (sha256(bytes) !== asset.sha256) throw new Error(`SHA-256 mismatch: ${asset.name}`);
	return bytes;
}

/** Read-only by default. --native explicitly executes the verified local bytes.
 * Metadata verification does not authenticate runner receipts or signatures.
 */
interface VerificationOptions { native?: boolean; requireRelease?: boolean; requireSigned?: boolean; signal?: AbortSignal }
interface VerificationResult { artifacts: number; nativeExecutions: number; blockers: string[] }
export async function verifyArtifacts(input: unknown, directory: string, options: VerificationOptions = {}): Promise<VerificationResult> {
	try {
		await lstat(join(directory, ".incomplete"));
		throw new Error("Candidate assembly is incomplete");
	} catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	return verifyArtifactContents(input, directory, options);
}

/** Builder preflight before completing its candidate; not an acceptance receipt. */
export async function verifyArtifactContents(input: unknown, directory: string, options: VerificationOptions = {}): Promise<VerificationResult> {
	const manifest = parseManifest(input, options);
	if (options.native && manifest.artifacts.some(row => row.platform !== process.platform || row.architecture !== process.arch)) throw new Error("Native verification requires every selected artifact to match the current host");
	let nativeExecutions = 0;
	for (const artifact of manifest.artifacts) {
		options.signal?.throwIfAborted();
		const archive = await verifiedAsset(directory, artifact.archive);
		const executable = readArchive(archive, artifact.target, manifest.sourceDateEpoch);
		if (executable.length !== artifact.executable.size || sha256(executable) !== artifact.executable.sha256) throw new Error("Archived executable size/SHA-256 mismatch");
		inspectBinary(executable, artifact.target);
		if (artifact.sbom) {
			const sbom = JSON.parse((await verifiedAsset(directory, artifact.sbom, 32 * 1024 * 1024)).toString("utf8")) as { spdxVersion?: unknown };
			if (sbom.spdxVersion !== "SPDX-2.3") throw new Error("Expected an SPDX-2.3 JSON SBOM");
		}
		if (artifact.provenance) {
			const provenance = JSON.parse((await verifiedAsset(directory, artifact.provenance, 1024 * 1024)).toString("utf8")) as Record<string, unknown>;
			if (provenance.schemaVersion !== 1 || provenance.version !== manifest.version || provenance.sourceCommit !== manifest.sourceCommit || provenance.sourceDateEpoch !== manifest.sourceDateEpoch || provenance.target !== artifact.target || provenance.executableSha256 !== artifact.executable.sha256 || provenance.archiveSha256 !== artifact.archive.sha256) throw new Error("Provenance does not match the artifact");
		}
		if (artifact.signature.status === "unverified") await verifiedAsset(directory, artifact.signature.asset, 1024 * 1024);
		if (options.native) {
			const actual = await verifyNativeVersion(executable, artifact.target, manifest.version, options.signal);
			if (artifact.nativeVerification && actual.versionOutput !== artifact.nativeVerification.versionOutput) throw new Error("Native execution disagrees with receipt");
			nativeExecutions++;
		}
	}
	return { artifacts: manifest.artifacts.length, nativeExecutions, blockers: releaseBlockers(manifest) };
}

if (import.meta.main) {
	const abort = new AbortController();
	const stop = () => abort.abort(new Error("Release verification cancelled"));
	for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, stop);
	try {
		const args = Bun.argv.slice(2); if (args[0] === "--") args.shift();
		const { values } = parseArgs({ args, options: { manifest: { type: "string" }, native: { type: "boolean" }, "require-release": { type: "boolean" }, "require-signed": { type: "boolean" } }, strict: true });
		if (!values.manifest) throw new Error("Usage: release:verify --manifest PATH [--native] [--require-release] [--require-signed]");
		const path = resolve(values.manifest);
		const manifest = JSON.parse((await readRegularFile(path, 1024 * 1024)).toString("utf8"));
		console.log(JSON.stringify(await verifyArtifacts(manifest, dirname(path), { native: values.native, requireRelease: values["require-release"], requireSigned: values["require-signed"], signal: abort.signal }), null, 2));
	} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
	finally { for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.removeListener(name, stop); }
}
