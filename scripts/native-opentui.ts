/** Build-time only: verified native corrections, never a student-startup compiler. */
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { NATIVE_TARGETS, OPENTUI_VERSION, PATCHES, RELEASE_TARGETS, SOURCE, ZIG_HOSTS, ZIG_VERSION, type NativeTarget, type ReleaseTarget } from "./native-opentui-manifest";

const ROOT = resolve(import.meta.dir, "..");
export const sha256 = (bytes: string | Uint8Array): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
export async function fileHash(path: string): Promise<string> {
	const hash = new Bun.CryptoHasher("sha256");
	for await (const part of Bun.file(path).stream()) hash.update(part);
	return hash.digest("hex");
}
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === "ENOENT"; }
export function releaseTarget(value = `bun-${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`): ReleaseTarget {
	if (!Object.hasOwn(RELEASE_TARGETS, value)) throw new Error(`Unsupported release target: ${value}`);
	return value as ReleaseTarget;
}

/** Atomic rename detaches Bun's hardlinks. Never truncate a library in node_modules. */
export async function atomicCopy(source: string, destination: string): Promise<void> {
	const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
	try {
		try { if ((await lstat(destination)).isSymbolicLink()) throw new Error(`Refusing symlink: ${destination}`); }
		catch (error) { if (!missing(error)) throw error; }
		await copyFile(source, temporary, constants.COPYFILE_EXCL);
		if (await fileHash(source) !== await fileHash(temporary)) throw new Error("Native copy checksum mismatch");
		await rename(temporary, destination);
	} finally { await rm(temporary, { force: true }); }
}

/** Failure to prove retirement is distinct from an ordinary failed command. */
export class NativeCommandCleanupError extends Error {
	constructor(readonly pid: number | undefined, readonly command: readonly string[],
		cause: unknown, readonly originalFailure?: unknown) {
		super(`Native command cleanup unproved for process group ${pid ?? "(not spawned)"}`, { cause });
		this.name = "NativeCommandCleanupError";
	}
}
/** Preserve the first cancellation object without serializing it into a message. */
export class NativeCommandCancelledError extends Error {
	constructor(command: string, readonly reason: unknown) {
		super(`${command} cancelled`, { cause: reason });
		this.name = "NativeCommandCancelledError";
	}
}

/** Owns the trusted build command's process group, not arbitrary escaped descendants. */
export async function run(command: string[], cwd: string, signal?: AbortSignal, timeout = 600_000,
	onSpawn?: (pid: number) => void): Promise<void> {
	signal?.throwIfAborted();
	const env = { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) };
	delete (env as NodeJS.ProcessEnv).GIT_DIR;
	delete (env as NodeJS.ProcessEnv).GIT_WORK_TREE;
	await new Promise<void>((accept, reject) => {
		const child = spawn(command[0], command.slice(1), { cwd, env, stdio: "inherit", detached: process.platform !== "win32" });
		let stopped: string | undefined;
		let observerFailed = false;
		let observerFailure: unknown;
		let escalation: ReturnType<typeof setTimeout> | undefined;
		const kill = (kind: NodeJS.Signals) => {
			if (!child.pid) return;
			try {
				if (process.platform === "win32") Bun.spawnSync(["taskkill.exe", "/PID", String(child.pid), "/T", "/F"], { timeout: 5000, stdout: "ignore", stderr: "ignore" });
				else process.kill(-child.pid, kind);
			} catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
		};
		const stop = (reason: string) => {
			if (stopped) return;
			stopped = reason;
			kill("SIGTERM");
			escalation = setTimeout(() => kill("SIGKILL"), 1000);
		};
		const abort = () => stop("cancelled");
		const timer = setTimeout(() => stop("timed out"), timeout);
		signal?.addEventListener("abort", abort, { once: true });
		let settling = false;
		const finish = async (failure?: Error) => {
			if (settling) return;
			settling = true;
			clearTimeout(timer);
			if (escalation) clearTimeout(escalation);
			signal?.removeEventListener("abort", abort);
			try {
				// A successful or failed parent can leave a compiler worker behind.
				// Drain the owned POSIX group before callers remove staging/locks.
				if (child.pid && process.platform !== "win32") {
					kill("SIGKILL");
					const deadline = Date.now() + 2000;
					while (true) {
						try { process.kill(-child.pid, 0); }
						catch (error) {
							if ((error as NodeJS.ErrnoException).code === "ESRCH") break;
							throw error;
						}
						if (Date.now() >= deadline) throw new Error(`owned process group ${child.pid} did not exit after cleanup`);
						await Bun.sleep(10);
					}
				} else if (stopped) kill("SIGKILL");
			} catch (error) {
				reject(new NativeCommandCleanupError(child.pid, [...command], error,
					observerFailed ? observerFailure : failure));
				return;
			}
			if (observerFailed) reject(observerFailure);
			else if (failure) reject(failure); else accept();
		};
		child.once("spawn", () => {
			if (!onSpawn || !child.pid || stopped) return;
			try { onSpawn(child.pid); }
			catch (error) {
				if (!stopped) { observerFailed = true; observerFailure = error; stop("observer failed"); }
			}
		});
		child.on("error", error => { void finish(error); });
		child.on("exit", (code, exitSignal) => {
			void finish(stopped === "cancelled" ? new NativeCommandCancelledError(command[0], signal?.reason)
				: stopped || code !== 0 ? new Error(`${command[0]} ${stopped ?? `exited ${code ?? exitSignal}`}`) : undefined);
		});
		if (signal?.aborted) abort();
	});
}

interface Download { url: string; sha256: string; size: number }
export async function verifiedDownload(spec: Download, directory: string, signal?: AbortSignal): Promise<string> {
	await mkdir(directory, { recursive: true });
	const path = join(directory, spec.sha256);
	try { if ((await lstat(path)).isFile() && await fileHash(path) === spec.sha256) return path; }
	catch (error) { if (!missing(error)) throw error; }
	const response = await fetch(spec.url, { signal: AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]) });
	if (!response.ok || !response.body) throw new Error(`Native download failed: HTTP ${response.status} ${spec.url}`);
	const temporary = join(directory, `${spec.sha256}.${crypto.randomUUID()}.tmp`);
	const writer = Bun.file(temporary).writer();
	let size = 0;
	try {
		for await (const part of response.body) {
			size += part.byteLength;
			if (size > spec.size) throw new Error("Native download exceeds pinned size");
			writer.write(part);
		}
		await writer.end();
		if (size !== spec.size || await fileHash(temporary) !== spec.sha256) throw new Error(`Native archive checksum/size mismatch: ${spec.url}`);
		await rename(temporary, path);
		return path;
	} finally { await writer.end(); await rm(temporary, { force: true }); }
}

/** Shared pinned compiler resolver; build-time only, never PATH cc or startup work. */
export async function prepareZig(cache: string, staging: string, signal?: AbortSignal): Promise<string> {
	const host = ZIG_HOSTS[`${process.platform}-${process.arch}` as keyof typeof ZIG_HOSTS];
	if (!host) throw new Error(`Unsupported native build host: ${process.platform}/${process.arch}`);
	const extension = process.platform === "win32" ? "zip" : "tar.xz";
	const archive = await verifiedDownload({
		...host, url: `https://ziglang.org/download/${ZIG_VERSION}/zig-${host.name}-${ZIG_VERSION}.${extension}`,
	}, join(cache, "downloads"), signal);
	const directory = join(staging, "compiler");
	await mkdir(directory);
	await run(["tar", "-xf", archive, "-C", directory, "--strip-components=1"], staging, signal, 60_000);
	return join(directory, process.platform === "win32" ? "zig.exe" : "zig");
}

// Include SDK headers/frameworks/linker stubs in cache identity, including symlink targets.
async function treeHash(root: string): Promise<string> {
	const hash = new Bun.CryptoHasher("sha256");
	async function visit(path: string, relative: string): Promise<void> {
		const stat = await lstat(path);
		hash.update(`${relative}\0${stat.mode}\0`);
		if (stat.isSymbolicLink()) hash.update(await readlink(path));
		else if (stat.isDirectory()) for (const name of (await readdir(path)).sort()) await visit(join(path, name), `${relative}/${name}`);
		else if (stat.isFile()) hash.update(await fileHash(path));
		else throw new Error(`Unsupported SDK entry: ${path}`);
	}
	await visit(root, ".");
	return hash.digest("hex");
}

async function sdkIdentity(targets: readonly NativeTarget[]): Promise<{ path: string; sha256: string } | null> {
	if (!targets.some(target => target.startsWith("core-darwin")) && process.platform !== "darwin") return null;
	let sdk = process.env.SDKROOT || process.env.MACOS_SDK_PATH;
	if (!sdk && process.platform === "darwin") {
		const result = Bun.spawnSync(["xcrun", "--sdk", "macosx", "--show-sdk-path"], { timeout: 10_000 });
		if (result.exitCode === 0) sdk = result.stdout.toString().trim();
	}
	if (!sdk) throw new Error("Patched macOS OpenTUI requires an Apple macOS SDK. Set SDKROOT or build on a Mac with Xcode Command Line Tools; unpatched fallback is disabled.");
	const path = await realpath(sdk);
	for (const required of ["usr/lib", "usr/include", "System/Library/Frameworks/AppKit.framework"]) await lstat(join(path, required));
	return { path, sha256: await treeHash(path) };
}

export interface NativeArtifact { target: NativeTarget; key: string; sha256: string; library: string; entrypoint: string }
const adapter = (target: NativeTarget) => `const asset = await import("./${NATIVE_TARGETS[target].file}", { with: { type: "file" } });\nexport default asset.default;\n`;
export async function readArtifact(directory: string, target: NativeTarget, key: string): Promise<NativeArtifact | null> {
	const library = join(directory, NATIVE_TARGETS[target].file);
	const entrypoint = join(directory, "index.bun.js");
	try {
		for (const path of [directory, library, entrypoint, join(directory, "manifest.json")]) if ((await lstat(path)).isSymbolicLink()) return null;
		const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
		if (manifest.key !== key || manifest.target !== target || !/^[a-f0-9]{64}$/.test(manifest.sha256)) return null;
		if (await fileHash(library) !== manifest.sha256 || await readFile(entrypoint, "utf8") !== adapter(target)) return null;
		return { target, key, sha256: manifest.sha256, library, entrypoint };
	} catch (error) { if (missing(error) || error instanceof SyntaxError) return null; throw error; }
}

export async function verifyVersions(root: string, targets: readonly NativeTarget[]): Promise<void> {
	const project = await Bun.file(join(root, "package.json")).json();
	for (const name of ["core", "solid"]) {
		const pkg = await Bun.file(join(root, "node_modules/@opentui", name, "package.json")).json();
		if (pkg.version !== OPENTUI_VERSION || project.dependencies[`@opentui/${name}`] !== OPENTUI_VERSION) throw new Error(`Native corrections require pinned @opentui/${name}@${OPENTUI_VERSION}; reinstall matching dependencies`);
		if (name === "core") for (const target of targets) if (pkg.optionalDependencies?.[`@opentui/${target}`] !== OPENTUI_VERSION) throw new Error(`Native version mismatch: ${target}`);
	}
}

export async function readPatches(root: string): Promise<{ file: string; bytes: Buffer }[]> {
	return Promise.all(PATCHES.map(async patch => {
		const bytes = await readFile(join(root, "patches/opentui", patch.file));
		if (sha256(bytes) !== patch.sha256) throw new Error(`Unreviewed OpenTUI patch: ${patch.file}; update pins and acceptance together`);
		return { file: patch.file, bytes };
	}));
}

/** A cache key is a complete build recipe; corrupt/missing outputs are rebuilt. */
export async function prepareNative(target: ReleaseTarget, signal?: AbortSignal): Promise<NativeArtifact[]> {
	const targets = RELEASE_TARGETS[target];
	await verifyVersions(ROOT, targets);
	const patches = await readPatches(ROOT);
	const host = ZIG_HOSTS[`${process.platform}-${process.arch}` as keyof typeof ZIG_HOSTS];
	if (!host) throw new Error(`Unsupported native build host: ${process.platform}/${process.arch}`);
	const sdk = await sdkIdentity(targets);
	const recipe = { format: 1, version: OPENTUI_VERSION, source: SOURCE, patches: PATCHES, compiler: { version: ZIG_VERSION, ...host }, optimize: "ReleaseFast", sdk, builder: await fileHash(import.meta.path) };
	const cache = resolve(process.env.AEROTUI_NATIVE_CACHE || join(ROOT, "node_modules/.cache/aerotui-native"));
	await mkdir(cache, { recursive: true });
	if ((await lstat(cache)).isSymbolicLink()) throw new Error(`Refusing native cache symlink: ${cache}`);
	const artifacts: NativeArtifact[] = [];
	for (const nativeTarget of targets) {
		signal?.throwIfAborted();
		const key = sha256(JSON.stringify({ ...recipe, target: nativeTarget, specification: NATIVE_TARGETS[nativeTarget] }));
		const directory = join(cache, `${nativeTarget}-${key}`);
		const cached = await readArtifact(directory, nativeTarget, key);
		if (cached) { artifacts.push(cached); console.log(`[native] verified cache ${nativeTarget}`); continue; }
		const lock = `${directory}.lock`;
		// Do not steal a lock based solely on age; another install may still be compiling.
		try { await mkdir(lock); } catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Native build already owns ${lock}; wait for that process to finish before retrying`);
			throw error;
		}
		let staging: string | undefined;
		try {
			staging = await mkdtemp(join(cache, ".building-"));
			await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, started: new Date().toISOString() }));
			console.log(`[native] building ${nativeTarget} with verified Zig ${ZIG_VERSION}`);
			const sourceArchive = await verifiedDownload(SOURCE, join(cache, "downloads"), signal);
			const source = join(staging, "source");
			await mkdir(source);
			await run(["tar", "-xf", sourceArchive, "-C", source, "--strip-components=1"], staging, signal, 60_000);
			const zig = await prepareZig(cache, staging, signal);
			for (const patch of patches) {
				const path = join(staging, patch.file);
				await writeFile(path, patch.bytes);
				await run(["git", "apply", "--check", path], source, signal, 30_000);
				await run(["git", "apply", path], source, signal, 30_000);
			}
			const native = join(source, "packages/native");
			await mkdir(join(native, "zig-deps"));
			await run(["tar", "-xzf", join(native, "src/vendor/zig-deps.tar.gz"), "-C", join(native, "zig-deps")], staging, signal, 60_000);
			await run([zig, "build", "-Doptimize=ReleaseFast", `-Dlibrary-target=${NATIVE_TARGETS[nativeTarget].zig}`, "-j4", "--summary", "all", ...(sdk ? [`-Dmacos-sdk=${sdk.path}`] : [])], native, signal);
			const result = join(staging, "result");
			await mkdir(result);
			const library = join(result, NATIVE_TARGETS[nativeTarget].file);
			await copyFile(join(native, "lib", NATIVE_TARGETS[nativeTarget].output, NATIVE_TARGETS[nativeTarget].file), library);
			await writeFile(join(result, "index.bun.js"), adapter(nativeTarget));
			await writeFile(join(result, "manifest.json"), JSON.stringify({ ...recipe, key, target: nativeTarget, sha256: await fileHash(library) }, null, 2));
			await rm(directory, { recursive: true, force: true });
			await rename(result, directory);
			const artifact = await readArtifact(directory, nativeTarget, key);
			if (!artifact) throw new Error(`Native build validation failed: ${nativeTarget}`);
			artifacts.push(artifact);
		} finally {
			try { if (staging) await rm(staging, { recursive: true, force: true }); }
			finally { await rm(lock, { recursive: true, force: true }); }
		}
	}
	return artifacts;
}

export async function installHost(artifacts: NativeArtifact[], root = ROOT): Promise<void> {
	const modules = await realpath(join(root, "node_modules"));
	for (const artifact of artifacts) {
		const directory = await realpath(join(modules, "@opentui", artifact.target));
		if (!directory.startsWith(`${modules}${sep}`)) throw new Error(`Native package is outside this checkout: ${directory}`);
		const pkg = await Bun.file(join(directory, "package.json")).json();
		if (pkg.name !== `@opentui/${artifact.target}` || pkg.version !== OPENTUI_VERSION) throw new Error(`Installed native package version mismatch: ${artifact.target}`);
		const destination = join(directory, NATIVE_TARGETS[artifact.target].file);
		if (await fileHash(artifact.library) !== artifact.sha256) throw new Error(`Native artifact changed before installation: ${artifact.target}`);
		if (await fileHash(destination) !== artifact.sha256) await atomicCopy(artifact.library, destination);
		console.log(`[native] installed ${artifact.target} ${artifact.sha256}`);
	}
}

export function nativeBuildPlugin(artifacts: NativeArtifact[]): { plugin: Bun.BunPlugin; verify: () => void } {
	const used = new Set<string>();
	return {
		plugin: { name: "aerotui-patched-opentui", setup(build) {
			build.onResolve({ filter: /^@opentui\/core-(?:linux|darwin|win32)-/ }, args => {
				const artifact = artifacts.find(item => args.path === `@opentui/${item.target}`);
				if (!artifact) throw new Error(`Missing corrected native target: ${args.path}`);
				used.add(artifact.target);
				return { path: artifact.entrypoint };
			});
		} },
		verify: () => { for (const artifact of artifacts) if (!used.has(artifact.target)) throw new Error(`Build omitted corrected library: ${artifact.target}`); },
	};
}

export async function recordEmbeddedLibraries(binary: string, artifacts: NativeArtifact[]): Promise<void> {
	const bytes = await readFile(binary);
	for (const artifact of artifacts) {
		const library = await readFile(artifact.library);
		if (sha256(library) !== artifact.sha256 || bytes.indexOf(library) < 0) throw new Error(`Compiled executable does not embed verified ${artifact.target}`);
	}
	await writeFile(`${binary}.native.json`, JSON.stringify({ binary: sha256(bytes), libraries: artifacts.map(({ target, key, sha256 }) => ({ target, key, sha256 })) }, null, 2));
}

export async function nativeMain(args = Bun.argv.slice(2)): Promise<void> {
	const controller = new AbortController();
	const stop = () => controller.abort(new Error("Native preparation cancelled"));
	process.once("SIGINT", stop); process.once("SIGTERM", stop); process.once("SIGHUP", stop);
	try {
		const { values } = parseArgs({ args, options: { target: { type: "string" }, install: { type: "boolean" } }, strict: true });
		const target = releaseTarget(values.target);
		if (values.install && target !== releaseTarget()) throw new Error("--install only replaces this host's dependency; use --target for cross-build preparation");
		const artifacts = await prepareNative(target, controller.signal);
		if (values.install) await installHost(artifacts);
	} catch (error) { console.error(`[native] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = controller.signal.aborted ? 130 : 1; }
	finally { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop); process.removeListener("SIGHUP", stop); }
}
if (import.meta.main) await nativeMain();
