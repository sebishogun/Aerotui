/** Shared read-only identity and private storage checks for dependency setup routes. */
import { constants, type BigIntStats } from "node:fs";
import { open, realpath, access, lstat, mkdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute, join, resolve, dirname, basename } from "node:path";

export interface SetupFileSnapshot {
	readonly path: string;
	readonly realPath: string;
	readonly metadata: string;
	readonly bytes: number;
	readonly sha256: string;
}
export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Resolve user-chosen aliases; links inside the managed setup tree are rejected. */
export async function canonicalSetupDataDir(path: string): Promise<string> {
	let current = resolve(path);
	const missing: string[] = [];
	for (;;) {
		try {
			return join(await realpath(current), ...missing);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			const exists = await lstat(current).catch((error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") return null;
				throw error;
			});
			if (exists || dirname(current) === current) throw error;
			missing.unshift(basename(current));
			current = dirname(current);
		}
	}
}
export async function inspectSetupPrivateTree(
	dataDir: string,
	feature: "su2" | "openfoam",
	create = false,
): Promise<void> {
	const canonical = await canonicalSetupDataDir(dataDir);
	for (let parent = canonical; ; parent = dirname(parent)) {
		const info = await lstat(parent).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		});
		if (
			info &&
			(!info.isDirectory() ||
				info.isSymbolicLink() ||
				(process.platform !== "win32" && (info.mode & 0o022) !== 0 && (info.mode & 0o1000) === 0))
		)
			throw new Error("Dependency setup parent is not a safe directory");
		if (dirname(parent) === parent) break;
	}
	if (create) await mkdir(canonical, { recursive: true, mode: 0o700 });
	for (const path of [join(canonical, "setups"), join(canonical, "setups", feature)]) {
		if (create)
			await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
				if (error.code !== "EEXIST") throw error;
			});
		const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		});
		if (!info) return;
		if (info.isSymbolicLink() || !info.isDirectory())
			throw new Error("Dependency setup tree contains a symlink or non-directory");
		if (process.platform !== "win32" && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()))
			throw new Error("Dependency setup directories must be owner-private");
	}
}
export async function inspectSetupPrivateFile(path: string): Promise<void> {
	const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return null;
		throw error;
	});
	if (!info) return;
	if (
		info.isSymbolicLink() ||
		!info.isFile() ||
		info.nlink !== 1 ||
		(process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0))
	)
		throw new Error("Dependency setup file must be an owned private regular file");
}

export function validSetupPath(value: unknown): value is string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control characters in executable paths.
	return typeof value === "string" && value.length <= 4096 && isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value);
}
export function setupFileMetadata(info: BigIntStats): string {
	return [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

/** Read-only bounded file inspection; never executes the candidate. */
export async function snapshotSetupFile(
	path: string,
	signal?: AbortSignal,
	hash = true,
	executable = true,
): Promise<SetupFileSnapshot> {
	if (!validSetupPath(path)) throw new TypeError("An absolute executable path without control characters is required");
	signal?.throwIfAborted();
	const realPath = await realpath(path);
	const handle = await open(realPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
	try {
		const before = await handle.stat({ bigint: true });
		if (!before.isFile() || before.size <= 0 || before.size > 512n * 1024n * 1024n)
			throw new Error("Executable must be a regular file within 512 MiB");
		const bytes = Number(before.size);
		await access(realPath, executable ? constants.X_OK : constants.R_OK);
		const digest = createHash("sha256");
		if (hash) {
			const buffer = Buffer.alloc(1024 * 1024);
			for (let offset = 0; offset < bytes; ) {
				signal?.throwIfAborted();
				const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, bytes - offset), offset);
				if (!bytesRead) throw new Error("Executable changed during inspection");
				digest.update(buffer.subarray(0, bytesRead));
				offset += bytesRead;
			}
		}
		const after = await handle.stat({ bigint: true });
		if (
			setupFileMetadata(before) !== setupFileMetadata(after) ||
			realPath !== (await realpath(path)) ||
			setupFileMetadata(after) !== setupFileMetadata(await stat(path, { bigint: true }))
		)
			throw new Error("Executable changed during inspection");
		signal?.throwIfAborted();
		return Object.freeze({
			path,
			realPath,
			metadata: setupFileMetadata(after),
			bytes,
			sha256: hash ? digest.digest("hex") : "",
		});
	} finally {
		await handle.close();
	}
}
