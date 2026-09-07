import { constants, type BigIntStats } from "node:fs";
import { open, realpath, access, lstat, mkdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute, join, resolve, dirname, basename } from "node:path";
import { getDataDir, resolveCommandPathEvidenceAsync, type CommandPathAsyncOptions, type CommandPathEvidence } from "../../../core/paths";

export interface Su2ExecutableSnapshot {
	readonly path: string;
	readonly realPath: string;
	readonly metadata: string;
	readonly bytes: number;
	readonly sha256: string;
}
export interface Su2SetupVerification {
	readonly version: string;
	readonly iterations: number;
	readonly lastIteration: number;
	readonly CL: number;
	readonly CD: number;
	readonly CM: number;
	readonly residuals: Readonly<Record<string, number>>;
	readonly surfacePoints: number;
	readonly maximumYPlus: number;
}
export interface Su2Activation {
	readonly schemaVersion: 1;
	readonly generation: string;
	readonly activatedAt: string;
	readonly planDigest: string;
	readonly qualified: false;
	readonly solver: Su2ExecutableSnapshot;
	readonly gmsh: Su2ExecutableSnapshot;
	/** Historical operation receipt. It does not certify the current loaded runtime. */
	readonly verification: Su2SetupVerification;
}
export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
export const su2SelectionPath = (dataDir = getDataDir()): string => join(resolve(dataDir), "setups", "su2", "active.json");

/** Resolve user-chosen aliases; links inside the managed setup tree are rejected. */
export async function canonicalSu2DataDir(path: string): Promise<string> {
	let current = resolve(path);
	const missing: string[] = [];
	for (;;) {
		try { return join(await realpath(current), ...missing); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			const exists = await lstat(current).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
			if (exists || dirname(current) === current) throw error;
			missing.unshift(basename(current)); current = dirname(current);
		}
	}
}
export async function inspectSu2PrivateTree(dataDir: string, create = false): Promise<void> {
	const canonical = await canonicalSu2DataDir(dataDir);
	for (let parent = canonical;; parent = dirname(parent)) {
		const info = await lstat(parent).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
		if (info && (!info.isDirectory() || info.isSymbolicLink() || (process.platform !== "win32" && (info.mode & 0o022) !== 0 && (info.mode & 0o1000) === 0))) throw new Error("SU2 setup parent is not a safe directory");
		if (dirname(parent) === parent) break;
	}
	if (create) await mkdir(canonical, { recursive: true, mode: 0o700 });
	for (const path of [join(canonical, "setups"), join(canonical, "setups", "su2")]) {
		if (create) await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
		const info = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
		if (!info) return;
		if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("SU2 setup tree contains a symlink or non-directory");
		if (process.platform !== "win32" && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())) throw new Error("SU2 setup directories must be owner-private");
	}
}
export async function inspectSu2PrivateFile(path: string): Promise<void> {
	const info = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
	if (!info) return;
	if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || (process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0))) throw new Error("SU2 setup file must be an owned private regular file");
}

function validPath(value: unknown): value is string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control characters in executable paths.
	return typeof value === "string" && value.length <= 4096 && isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value);
}
function metadata(info: BigIntStats): string {
	return [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

/** Read-only bounded file inspection; never executes the candidate. */
export async function snapshotSu2Executable(path: string, signal?: AbortSignal, hash = true): Promise<Su2ExecutableSnapshot> {
	if (!validPath(path)) throw new TypeError("An absolute executable path without control characters is required");
	signal?.throwIfAborted();
	const realPath = await realpath(path);
	const handle = await open(realPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
	try {
		const before = await handle.stat({ bigint: true });
		if (!before.isFile() || before.size <= 0 || before.size > 512n * 1024n * 1024n) throw new Error("Executable must be a regular file within 512 MiB");
		const bytes = Number(before.size);
		await access(realPath, constants.X_OK);
		const digest = createHash("sha256");
		if (hash) {
			const buffer = Buffer.alloc(1024 * 1024);
			for (let offset = 0; offset < bytes;) {
				signal?.throwIfAborted();
				const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, bytes - offset), offset);
				if (!bytesRead) throw new Error("Executable changed during inspection");
				digest.update(buffer.subarray(0, bytesRead)); offset += bytesRead;
			}
		}
		const after = await handle.stat({ bigint: true });
		if (metadata(before) !== metadata(after) || realPath !== await realpath(path)
			|| metadata(after) !== metadata(await stat(path, { bigint: true }))) throw new Error("Executable changed during inspection");
		signal?.throwIfAborted();
		return Object.freeze({ path, realPath, metadata: metadata(after), bytes, sha256: hash ? digest.digest("hex") : "" });
	} finally { await handle.close(); }
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function validSnapshot(value: unknown): value is Su2ExecutableSnapshot {
	return record(value) && validPath(value.path) && validPath(value.realPath) && typeof value.metadata === "string"
		&& value.metadata.length < 512 && typeof value.bytes === "number" && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 512 * 1024 * 1024
		&& typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
}
export function validSu2Verification(value: unknown): value is Su2SetupVerification {
	if (!record(value) || value.version !== "8.5.0" || value.iterations !== 1 || value.lastIteration !== 0
		|| ![value.CL, value.CD, value.CM, value.maximumYPlus].every(item => typeof item === "number" && Number.isFinite(item))
		|| Number(value.maximumYPlus) < 0 || !Number.isSafeInteger(value.surfacePoints) || Number(value.surfacePoints) <= 0 || !record(value.residuals)) return false;
	const residuals = value.residuals;
	return ["p", "U", "V", "W", "nuTilda"].every(name => typeof residuals[name] === "number" && Number.isFinite(residuals[name]) && residuals[name] >= 0);
}

export async function readSu2Activation(dataDir = getDataDir()): Promise<{ revision: string; active?: Su2Activation; error?: string }> {
	await inspectSu2PrivateTree(dataDir);
	await inspectSu2PrivateFile(su2SelectionPath(dataDir));
	let bytes: Buffer;
	try {
		const handle = await open(su2SelectionPath(dataDir), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
		try {
			const info = await handle.stat({ bigint: true });
			if (!info.isFile() || info.size > 32 * 1024) throw new Error("Invalid SU2 selection file");
			bytes = Buffer.alloc(Number(info.size));
			const result = await handle.read(bytes, 0, bytes.length, 0);
			if (result.bytesRead !== bytes.length || metadata(info) !== metadata(await handle.stat({ bigint: true }))) throw new Error("SU2 selection changed while reading");
		} finally { await handle.close(); }
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: "absent" };
		throw error;
	}
	const revision = sha256(bytes);
	try {
		const value: unknown = JSON.parse(bytes.toString("utf8"));
		if (!record(value) || value.schemaVersion !== 1 || value.qualified !== false
			|| typeof value.generation !== "string" || !/^[a-f0-9-]{36}$/.test(value.generation)
			|| typeof value.activatedAt !== "string" || !Number.isFinite(Date.parse(value.activatedAt))
			|| typeof value.planDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.planDigest)
			|| !validSnapshot(value.solver) || !validSnapshot(value.gmsh) || !validSu2Verification(value.verification)) throw new Error("Invalid selection record");
		return { revision, active: Object.freeze(value) as unknown as Su2Activation };
	} catch { return { revision, error: "The selected SU2 setup record is invalid; select and verify an installation again" }; }
}

export interface Su2ToolSelection {
	readonly revision: string;
	readonly solver: CommandPathEvidence;
	readonly gmsh: CommandPathEvidence;
}
/** Selected tools are authoritative. A broken selection never silently uses PATH. */
export async function resolveSu2Tools(options: {
	dataDir?: string; signal?: AbortSignal;
	resolve?: (name: string, options: CommandPathAsyncOptions) => Promise<CommandPathEvidence>;
} = {}): Promise<Su2ToolSelection> {
	const unchecked = (reason: string): CommandPathEvidence => ({ state: "not-checked", reason });
	try {
		options.signal?.throwIfAborted();
		const selected = await readSu2Activation(options.dataDir);
		if (selected.error) return { revision: selected.revision, solver: unchecked(selected.error), gmsh: unchecked(selected.error) };
		if (!selected.active) {
			const resolver = options.resolve ?? resolveCommandPathEvidenceAsync;
			const [solver, gmsh] = await Promise.all([resolver("SU2_CFD", { signal: options.signal }), resolver("gmsh", { signal: options.signal })]);
			if ((await readSu2Activation(options.dataDir)).revision !== selected.revision) throw new Error("SU2 setup changed during inspection");
			return { revision: selected.revision, solver, gmsh };
		}
		const inspect = async (expected: Su2ExecutableSnapshot): Promise<CommandPathEvidence> => {
			try {
				const actual = await snapshotSu2Executable(expected.path, options.signal, false);
				if (expected.realPath !== actual.realPath || expected.metadata !== actual.metadata) return unchecked("Selected SU2/Gmsh executable changed; verify the setup again");
				return { state: "found", path: expected.realPath };
			} catch { return unchecked("Selected SU2/Gmsh executable is unavailable or changed; verify the setup again"); }
		};
		const [solver, gmsh] = await Promise.all([inspect(selected.active.solver), inspect(selected.active.gmsh)]);
		if ((await readSu2Activation(options.dataDir)).revision !== selected.revision) throw new Error("SU2 setup changed during inspection");
		options.signal?.throwIfAborted();
		return { revision: selected.revision, solver, gmsh };
	} catch { return { revision: "unreadable", solver: unchecked("SU2 setup could not be inspected; retry or repair the selection"), gmsh: unchecked("SU2 setup could not be inspected; retry or repair the selection") }; }
}
