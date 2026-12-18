/**
 * Deterministic build-time compiler for the Windows VSPAERO native supervisor
 * (`scripts/windows/vspaero-supervisor.c`).
 *
 * Uses the repository's pinned Zig distribution (from `native-opentui-manifest.ts`,
 * shared cache in `AEROTUI_NATIVE_CACHE` / `node_modules/.cache/aerotui-native`)
 * so every host (Linux, macOS, Windows) builds bit-for-bit identical x86_64 PE
 * helper bytes without requiring students to install any compiler or runtime.
 */
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ZIG_HOSTS, ZIG_VERSION } from "../native-opentui-manifest";
import { fileHash, run, sha256, tarExecutable, verifiedDownload } from "../native-opentui";

const ROOT = resolve(import.meta.dir, "../..");
const SOURCE_PATH = resolve(ROOT, "scripts/windows/vspaero-supervisor.c");
const MIN_SUPERVISOR_BYTES = 1024;
const MAX_SUPERVISOR_BYTES = 512 * 1024;

export interface WindowsSupervisorArtifact {
	readonly path: string;
	readonly sha256: string;
	readonly bytes: Buffer;
}

function missing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Verify standard PE32+ x86-64 executable header (MZ + PE\0\0 + machine 0x8664). */
export function verifyWindowsPeX64(bytes: Uint8Array): void {
	if (bytes.length < MIN_SUPERVISOR_BYTES || bytes.length > MAX_SUPERVISOR_BYTES) {
		throw new Error(`Windows VSPAERO supervisor size out of bounds: ${bytes.length} bytes`);
	}
	if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
		throw new Error("Windows VSPAERO supervisor missing MZ header");
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const peOffset = view.getUint32(0x3c, true);
	if (peOffset + 6 > bytes.length) {
		throw new Error("Windows VSPAERO supervisor has truncated PE offset");
	}
	if (
		bytes[peOffset] !== 0x50 ||
		bytes[peOffset + 1] !== 0x45 ||
		bytes[peOffset + 2] !== 0x00 ||
		bytes[peOffset + 3] !== 0x00
	) {
		throw new Error("Windows VSPAERO supervisor missing PE signature");
	}
	const machine = view.getUint16(peOffset + 4, true);
	if (machine !== 0x8664) {
		throw new Error(`Windows VSPAERO supervisor unexpected COFF machine: 0x${machine.toString(16)}`);
	}
}

async function readCached(directory: string, key: string): Promise<WindowsSupervisorArtifact | null> {
	const exePath = join(directory, "vspaero-supervisor.exe");
	const manifestPath = join(directory, "manifest.json");
	try {
		for (const p of [directory, exePath, manifestPath]) {
			if ((await lstat(p)).isSymbolicLink()) return null;
		}
		const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
			key?: unknown;
			sha256?: unknown;
		};
		if (manifest.key !== key || typeof manifest.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
			return null;
		}
		const bytes = await readFile(exePath);
		if (sha256(bytes) !== manifest.sha256) return null;
		verifyWindowsPeX64(bytes);
		return { path: exePath, sha256: manifest.sha256, bytes };
	} catch (error) {
		if (missing(error) || error instanceof SyntaxError) return null;
		throw error;
	}
}

export async function prepareWindowsVspaeroSupervisor(
	signal?: AbortSignal,
	sourceOverride?: string,
): Promise<WindowsSupervisorArtifact> {
	signal?.throwIfAborted();
	const sourceFile = sourceOverride ? resolve(sourceOverride) : SOURCE_PATH;
	const host = ZIG_HOSTS[`${process.platform}-${process.arch}` as keyof typeof ZIG_HOSTS];
	if (!host) {
		throw new Error(`Unsupported native build host: ${process.platform}/${process.arch}`);
	}
	const sourceSha256 = await fileHash(sourceFile);
	const builderSha256 = await fileHash(import.meta.path);
	const flags = [
		"-target",
		"x86_64-windows-gnu",
		"-std=c11",
		"-Os",
		"-Wall",
		"-Wextra",
		"-Werror",
		"-municode",
		"-s",
	];
	const recipe = {
		format: 1,
		sourceSha256,
		builderSha256,
		compiler: { version: ZIG_VERSION, ...host },
		flags,
		libs: ["-lole32", "-lshell32"],
	};
	const key = sha256(JSON.stringify(recipe));
	const cache = resolve(process.env.AEROTUI_NATIVE_CACHE || join(ROOT, "node_modules/.cache/aerotui-native"));
	await mkdir(cache, { recursive: true });
	if ((await lstat(cache)).isSymbolicLink()) {
		throw new Error(`Refusing native cache symlink: ${cache}`);
	}

	const directory = join(cache, `vspaero-supervisor-win32-x64-${key}`);
	const cached = await readCached(directory, key);
	if (cached) {
		console.log(`[native] verified cache vspaero-supervisor-win32-x64`);
		return cached;
	}

	signal?.throwIfAborted();
	const extension = process.platform === "win32" ? "zip" : "tar.xz";
	const downloadsDir = join(cache, "downloads");
	const zigArchive = await verifiedDownload(
		{ ...host, url: `https://ziglang.org/download/${ZIG_VERSION}/zig-${host.name}-${ZIG_VERSION}.${extension}` },
		downloadsDir,
		signal,
	);
	const zigGlobalCache = join(cache, "zig-global-cache");
	await mkdir(zigGlobalCache, { recursive: true });

	const lock = `${directory}.lock`;
	try {
		await mkdir(lock);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			throw new Error(`Native supervisor build already owns ${lock}; wait for that process to finish`);
		}
		throw error;
	}

	let staging: string | undefined;
	try {
		staging = await mkdtemp(join(cache, ".building-vspaero-supervisor-"));
		await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, started: new Date().toISOString() }));
		console.log(`[native] building vspaero-supervisor-win32-x64 with verified Zig ${ZIG_VERSION}`);
		const compiler = join(staging, "compiler");
		await mkdir(compiler);
		await run([tarExecutable(), "-xf", zigArchive, "-C", compiler, "--strip-components=1"], staging, signal, 60_000);
		const zig = join(compiler, process.platform === "win32" ? "zig.exe" : "zig");

		const resultDir = join(staging, "result");
		await mkdir(resultDir);
		const outExe = join(resultDir, "vspaero-supervisor.exe");
		await run(
			[zig, "cc", ...flags, sourceFile, "-lole32", "-lshell32", "-o", outExe],
			staging,
			signal,
			120_000,
			{ ZIG_GLOBAL_CACHE_DIR: zigGlobalCache },
		);

		const bytes = await readFile(outExe);
		verifyWindowsPeX64(bytes);
		const digest = sha256(bytes);
		await writeFile(
			join(resultDir, "manifest.json"),
			`${JSON.stringify({ ...recipe, key, sha256: digest }, null, 2)}\n`,
		);
		await rm(directory, { recursive: true, force: true });
		await rename(resultDir, directory);

		const verified = await readCached(directory, key);
		if (!verified) throw new Error("Built Windows VSPAERO supervisor failed post-build validation");
		return verified;
	} finally {
		try {
			if (staging) await rm(staging, { recursive: true, force: true });
		} finally {
			await rm(lock, { recursive: true, force: true });
		}
	}
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: { outfile: { type: "string" }, source: { type: "string" } },
		strict: true,
		allowPositionals: false,
	});
	const controller = new AbortController();
	const stop = () => controller.abort(new Error("Build cancelled"));
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
	try {
		const artifact = await prepareWindowsVspaeroSupervisor(controller.signal, values.source);
		if (values.outfile) {
			const dest = resolve(values.outfile);
			await mkdir(dirname(dest), { recursive: true });
			await copyFile(artifact.path, dest);
			console.log(JSON.stringify({ outfile: dest, sha256: artifact.sha256, size: artifact.bytes.length }));
		} else {
			console.log(JSON.stringify({ path: artifact.path, sha256: artifact.sha256, size: artifact.bytes.length }));
		}
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	} finally {
		process.removeListener("SIGINT", stop);
		process.removeListener("SIGTERM", stop);
	}
}
