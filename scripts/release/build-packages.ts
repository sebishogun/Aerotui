/** Local DEB/RPM candidates from verified archive bytes. Never publishes. */
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runCommandTreeArgv } from "../../src/integrations/process-runner";
import { readArchive } from "./archives";
import { readRegularFile } from "./files";
import { inspectBinary, MAX_ARCHIVE_BYTES, parseManifest, releaseBlockers, sha256, type Target } from "./manifest";
import { createOutputDirectory, NFPM_PIN, projectLicense, renderNfpmDefinition } from "./render-packages";
import { verifyArtifacts, verifyChecksums } from "./verify-artifacts";

/** Only copy the one verified payload into a new private directory. No execution. */
export async function stagePackagePayload(input: unknown, target: Target, artifacts: string, output: string): Promise<Buffer> {
	const manifest = parseManifest(input);
	const row = manifest.artifacts.find(artifact => artifact.target === target);
	if (!row || row.platform !== "linux") throw new Error("Package staging requires a selected Linux target");
	const archive = await readRegularFile(join(artifacts, row.archive.name), MAX_ARCHIVE_BYTES, row.archive.size);
	if (sha256(archive) !== row.archive.sha256) throw new Error("Package archive SHA-256 mismatch");
	const executable = readArchive(archive, target, manifest.sourceDateEpoch);
	if (executable.length !== row.executable.size || sha256(executable) !== row.executable.sha256) throw new Error("Package executable size/SHA-256 mismatch");
	inspectBinary(executable, target);
	await createOutputDirectory(output);
	try { await writeFile(join(output, "aerotui"), executable, { flag: "wx", mode: 0o755 }); }
	catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
	return executable;
}

export async function buildPackages(options: { manifest: string; target: Target; output: string; nfpm: string; signal?: AbortSignal }): Promise<void> {
	options.signal?.throwIfAborted();
	if (process.platform !== NFPM_PIN.platform || process.arch !== NFPM_PIN.architecture) throw new Error("The pinned package builder currently requires Linux x64");
	const manifestPath = resolve(options.manifest);
	const manifestBytes = await readRegularFile(manifestPath, 1024 * 1024);
	const manifest = parseManifest(JSON.parse(manifestBytes.toString("utf8")));
	const row = manifest.artifacts.find(artifact => artifact.target === options.target);
	if (!row || row.platform !== "linux") throw new Error("Package build requires a selected Linux artifact");
	// Validate the candidate evidence before executing even the pinned packager.
	await verifyArtifacts(manifest, dirname(manifestPath), { signal: options.signal });
	await verifyChecksums(manifest, manifestBytes, dirname(manifestPath));
	const tool = await readRegularFile(resolve(options.nfpm), NFPM_PIN.executable.size, NFPM_PIN.executable.size);
	if (sha256(tool) !== NFPM_PIN.executable.sha256) throw new Error("nFPM executable does not match the pinned SHA-256");
	options.signal?.throwIfAborted();
	const output = resolve(options.output);
	await createOutputDirectory(output);
	const work = join(output, ".work");
	try {
		await writeFile(join(output, ".incomplete"), "Package assembly in progress. No publication is authorized.\n", { flag: "wx", mode: 0o600 });
		await mkdir(work, { mode: 0o700 });
		for (const name of ["data", "tmp", "config", "cache", "state", "payloads"]) await mkdir(join(work, name), { mode: 0o700 });
		const executable = await stagePackagePayload(manifest, options.target, dirname(manifestPath), join(work, "payloads", options.target));
		const executablePath = join(work, "payloads", options.target, "aerotui");
		const license = await projectLicense();
		await writeFile(join(work, "LICENSE"), license, { flag: "wx", mode: 0o644 });
		await writeFile(join(work, "nfpm.yaml"), await renderNfpmDefinition(manifest, options.target), { flag: "wx", mode: 0o600 });
		const toolPath = join(work, "nfpm");
		await writeFile(toolPath, tool, { flag: "wx", mode: 0o700 });
		// Copy the verified bytes to prevent a caller replacing the supplied tool
		// after verification. Never expose signing credentials to the packager.
		const env: Record<string, string> = {
			PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "",
			LANG: "C", LC_ALL: "C", SOURCE_DATE_EPOCH: String(manifest.sourceDateEpoch),
			AEROTUI_HOME: join(work, "data"), TMPDIR: join(work, "tmp"),
			XDG_CONFIG_HOME: join(work, "config"), XDG_CACHE_HOME: join(work, "cache"),
			XDG_DATA_HOME: join(work, "data"), XDG_STATE_HOME: join(work, "state"),
		};
		const packages: Array<{ name: string; sha256: string; size: number }> = [];
		for (const format of ["deb", "rpm"] as const) {
			options.signal?.throwIfAborted();
			const name = `aerotui-${manifest.version}-${options.target.slice(4)}.${format}`;
			const result = await runCommandTreeArgv({
				args: [toolPath, "package", "--config", "nfpm.yaml", "--packager", format, "--target", join(output, name)],
				cwd: work, env, timeout: 120000, maxOutputBytes: 1024 * 1024, killGraceMs: 300, signal: options.signal, stdin: "ignore",
			});
			await writeFile(join(output, `${format}.log`), result.stdout + result.stderr, { flag: "wx", mode: 0o600 });
			if (!result.success) throw new Error(`nFPM ${format} packaging failed (exit ${result.code}, timeout ${result.timedOut})`);
			if (sha256(await readRegularFile(executablePath, executable.length, executable.length)) !== row.executable.sha256) throw new Error("Package payload changed during assembly");
			const bytes = await readRegularFile(join(output, name), MAX_ARCHIVE_BYTES);
			await chmod(join(output, name), 0o644);
			packages.push({ name, sha256: sha256(bytes), size: bytes.length });
		}
		const provenance = Buffer.from(`${JSON.stringify({
			schemaVersion: 1, version: manifest.version, sourceCommit: manifest.sourceCommit,
			sourceDateEpoch: manifest.sourceDateEpoch, target: options.target, manifestSha256: sha256(manifestBytes),
			archive: row.archive, executable: row.executable, licenseSha256: sha256(Buffer.from(license)),
			nfpm: NFPM_PIN, packages, publicationReady: false, nativePackageAcceptance: "pending",
			blockers: releaseBlockers(manifest),
		}, null, 2)}\n`);
		await writeFile(join(output, "package-provenance.json"), provenance, { flag: "wx", mode: 0o644 });
		await writeFile(join(output, "SHA256SUMS"), [...packages,
			{ name: "package-provenance.json", sha256: sha256(provenance) },
		].map(item => `${item.sha256}  ${item.name}\n`).join(""), { flag: "wx", mode: 0o644 });
		options.signal?.throwIfAborted();
		await rm(join(output, ".incomplete"));
	} finally { await rm(work, { recursive: true, force: true }); }
}

if (import.meta.main) {
	const abort = new AbortController();
	const stop = () => abort.abort(new Error("Package assembly cancelled"));
	for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, stop);
	try {
		const args = Bun.argv.slice(2); if (args[0] === "--") args.shift();
		const { values } = parseArgs({ args, options: { manifest: { type: "string" }, target: { type: "string" }, output: { type: "string" }, nfpm: { type: "string" } }, strict: true });
		if (!values.manifest || !values.target || !values.output || !values.nfpm) throw new Error("Usage: packages:build --manifest PATH --target bun-linux-x64|bun-linux-arm64 --nfpm PINNED_EXECUTABLE --output NEW_DIRECTORY");
		if (values.target !== "bun-linux-x64" && values.target !== "bun-linux-arm64") throw new Error("Only Linux DEB/RPM targets are supported");
		await buildPackages({ manifest: values.manifest, target: values.target, output: values.output, nfpm: values.nfpm, signal: abort.signal });
		console.log(JSON.stringify({ output: resolve(values.output), publicationReady: false }));
	} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
	finally { for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.removeListener(name, stop); }
}
