/** Read embedded owned files and materialize interpreter resources privately. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rename, rm } from "node:fs/promises";
import { dirname, join, parse, relative, resolve, sep } from "node:path";
import { RUNTIME_ASSETS } from "../generated/runtime-assets";
import { AEROTUI_VERSION } from "../version";
import { getDataDir } from "./paths";
import type { RuntimeAssetDescriptor } from "./runtime-asset-types";

const MAX_ASSET_BYTES = 64 * 1024 * 1024;
const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
function safeKey(key: string): boolean {
	return typeof key === "string" && key.length > 0 && key.length <= 512
		&& !/[\\<>:"|?*]/.test(key) && [...key].every(character => character.charCodeAt(0) >= 32)
		&& key.split("/").every(part => part && part !== "." && part !== ".." && !/[. ]$/.test(part)
			&& !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
function safeSegment(value: string): boolean { return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/.test(value); }

/** The user-selected prefix may be an alias (e.g. macOS /var). Resolve only
 * that prefix; symlinks inside our private runtime directory remain forbidden.
 * The data directory need not exist on first use. */
async function canonicalDataDir(path: string): Promise<string> {
	let current = resolve(path);
	const missing: string[] = [];
	while (true) {
		try { return join(await realpath(current), ...missing); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			// A dangling symlink is not a missing directory that we may create.
			const info = await lstat(current).catch((failure: NodeJS.ErrnoException) => {
				if (failure.code === "ENOENT") return null;
				throw failure;
			});
			if (info) throw error;
			const parent = dirname(current);
			if (parent === current) throw error;
			missing.unshift(relative(parent, current));
			current = parent;
		}
	}
}

/** Check every ancestor; recursive mkdir alone would silently follow a symlink. */
async function ensureDirectories(path: string, privateRoot: string): Promise<void> {
	const absolute = resolve(path);
	let current = parse(absolute).root;
	for (const part of relative(current, absolute).split(sep).filter(Boolean)) {
		current = join(current, part);
		let info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		});
		if (!info) {
			await mkdir(current, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
				if (error.code !== "EEXIST") throw error;
			});
			info = await lstat(current);
		}
		if (info.isSymbolicLink()) throw new Error(`Runtime asset directory is a symlink: ${current}`);
		if (!info.isDirectory()) throw new Error(`Runtime asset parent is not a directory: ${current}`);
		if (process.platform !== "win32" && (info.mode & 0o022) !== 0 && (info.mode & 0o1000) === 0) {
			throw new Error(`Runtime asset parent is writable by other users: ${current}`);
		}
		if (current === privateRoot || current.startsWith(`${privateRoot}${sep}`)) {
			if (process.platform !== "win32" && ((info.mode & 0o077) !== 0
				|| (typeof process.getuid === "function" && info.uid !== process.getuid()))) {
				throw new Error(`Runtime asset directory must be owner-private: ${current}`);
			}
		}
	}
}

async function existingFileMatches(path: string, asset: RuntimeAssetDescriptor, retry = 0): Promise<boolean> {
	const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return null;
		throw error;
	});
	if (!info) return false;
	if (info.isSymbolicLink()) throw new Error(`Runtime asset file is a symlink: ${path}`);
	if (info.nlink === 0) return retry < 3 ? existingFileMatches(path, asset, retry + 1) : false;
	if (!info.isFile() || info.nlink !== 1) throw new Error(`Runtime asset is not a private regular file: ${path}`);
	if (process.platform !== "win32" && typeof process.getuid === "function" && info.uid !== process.getuid()) throw new Error(`Runtime asset has a different owner: ${path}`);
	if (info.size !== asset.size || (process.platform !== "win32" && (info.mode & 0o777) !== asset.mode)) return false;
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
	try {
		const current = await file.stat();
		// Another instance may atomically publish the same bytes between lstat
		// and open. Verify the actual handle's ownership, links, mode and digest;
		// a different inode alone does not mean publication failed.
		if (current.nlink === 0) return retry < 3 ? existingFileMatches(path, asset, retry + 1) : false;
		if (!current.isFile() || current.nlink !== 1) throw new Error(`Runtime asset is not a private regular file: ${path}`);
		if (process.platform !== "win32" && typeof process.getuid === "function" && current.uid !== process.getuid()) throw new Error(`Runtime asset has a different owner: ${path}`);
		if (current.size !== asset.size || (process.platform !== "win32" && (current.mode & 0o777) !== asset.mode)) return false;
		const bytes = Buffer.alloc(asset.size + 1);
		let length = 0;
		while (length < bytes.length) {
			const read = await file.read(bytes, length, bytes.length - length, length);
			if (!read.bytesRead) break;
			length += read.bytesRead;
		}
		if (length !== asset.size || sha256(bytes.subarray(0, length)) !== asset.sha256) return false;
		// On platforms without O_NOFOLLOW, open may have followed a replacement
		// symlink. Require the current pathname to be the verified regular file.
		const published = await lstat(path).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		});
		if (published?.isSymbolicLink()) throw new Error(`Runtime asset file is a symlink: ${path}`);
		if (!published || published.nlink === 0 || published.ino !== current.ino || published.dev !== current.dev) {
			return retry < 3 ? existingFileMatches(path, asset, retry + 1) : false;
		}
		if (!published.isFile() || published.nlink !== 1) throw new Error(`Runtime asset is not a private regular file: ${path}`);
		if (process.platform !== "win32" && typeof process.getuid === "function" && published.uid !== process.getuid()) throw new Error(`Runtime asset has a different owner: ${path}`);
		return published.size === asset.size && (process.platform === "win32" || (published.mode & 0o777) === asset.mode);
	} finally { await file.close(); }
}

export interface RuntimeAssetStoreOptions {
	dataDir?: () => string;
	version?: string;
}
export function createRuntimeAssetStore(catalog: readonly RuntimeAssetDescriptor[], options: RuntimeAssetStoreOptions = {}) {
	const version = options.version ?? AEROTUI_VERSION;
	if (!safeSegment(version)) throw new Error("Invalid runtime asset version");
	const assets = new Map<string, RuntimeAssetDescriptor>();
	const caseKeys = new Set<string>();
	for (const entry of catalog) {
		if (!safeKey(entry.key) || !safeSegment(entry.group) || caseKeys.has(entry.key.toLowerCase())
			|| !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.size)
			|| entry.size < 0 || entry.size > MAX_ASSET_BYTES || ![0o600, 0o700].includes(entry.mode)
			|| typeof entry.embeddedPath !== "string" || !entry.embeddedPath) throw new Error(`Invalid runtime asset descriptor: ${entry.key}`);
		assets.set(entry.key, Object.freeze({ ...entry }));
		caseKeys.add(entry.key.toLowerCase());
	}
	const entries = Object.freeze([...assets.values()]);
	const pending = new Map<string, Promise<Readonly<Record<string, string>>>>();
	function descriptor(key: string): RuntimeAssetDescriptor {
		const asset = assets.get(key);
		if (!safeKey(key) || !asset) throw new Error(`Unknown runtime asset: ${key}`);
		return asset;
	}
	async function read(key: string): Promise<Uint8Array> {
		const asset = descriptor(key);
		const file = Bun.file(asset.embeddedPath);
		if (file.size !== asset.size) throw new Error(`Runtime asset size mismatch: ${key}`);
		const bytes = await file.bytes();
		if (bytes.byteLength !== asset.size || sha256(bytes) !== asset.sha256) throw new Error(`Runtime asset digest mismatch: ${key}`);
		return bytes;
	}
	async function prepareGroup(group: readonly RuntimeAssetDescriptor[], base: string, privateRoot: string): Promise<Readonly<Record<string, string>>> {
		await ensureDirectories(base, privateRoot);
		const result: Record<string, string> = Object.create(null);
		const missing: RuntimeAssetDescriptor[] = [];
		for (const asset of group) {
			const path = join(base, ...asset.key.split("/"));
			await ensureDirectories(dirname(path), privateRoot);
			result[asset.key] = path;
			if (!await existingFileMatches(path, asset)) missing.push(asset);
		}
		if (!missing.length) return Object.freeze(result);
		const staging = await mkdtemp(join(base, ".stage-"));
		const stagingIdentity = await lstat(staging);
		try {
			for (const asset of missing) {
				const bytes = await read(asset.key);
				const temporary = join(staging, sha256(asset.key));
				const file = await open(temporary, "wx", asset.mode);
				try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
				const destination = result[asset.key];
				await ensureDirectories(dirname(destination), privateRoot);
				// A concurrent first use may already have published identical bytes.
				if (!await existingFileMatches(destination, asset)) await rename(temporary, destination);
				if (!await existingFileMatches(destination, asset)) throw new Error(`Runtime asset publication failed: ${asset.key}`);
			}
			return Object.freeze(result);
		} finally {
			const current = await lstat(staging).catch(() => null);
			if (current && !current.isSymbolicLink() && current.ino === stagingIdentity.ino && current.dev === stagingIdentity.dev) {
				await rm(staging, { recursive: true, force: true });
			}
		}
	}
	async function materialize(key: string): Promise<string> {
		const asset = descriptor(key);
		const group = entries.filter(entry => entry.group === asset.group);
		const identity = sha256(JSON.stringify(group.map(({ key, sha256, size, mode }) => [key, sha256, size, mode])));
		const privateRoot = join(await canonicalDataDir((options.dataDir ?? getDataDir)()), "runtime");
		const base = join(privateRoot, version, asset.group, identity);
		let task = pending.get(base);
		if (!task) {
			task = prepareGroup(group, base, privateRoot).finally(() => pending.delete(base));
			pending.set(base, task);
		}
		return (await task)[key];
	}
	return Object.freeze({ read, materialize, list: (group?: string) => Object.freeze(entries.filter(asset => group === undefined || asset.group === group)) });
}

const runtimeAssets = createRuntimeAssetStore(RUNTIME_ASSETS);
export const readRuntimeAsset = runtimeAssets.read;
export const materializeRuntimeAsset = runtimeAssets.materialize;
export const listRuntimeAssets = runtimeAssets.list;
