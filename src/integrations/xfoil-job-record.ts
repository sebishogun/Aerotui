/** Two immutable records for the Linux owned-XFOIL launch handshake. */
import { constants } from "node:fs";
import { link, lstat, open, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const DIRECTORY_FLAGS = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const RECORD_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
type SyncTarget = "record" | "workspace" | "parent";

export interface XfoilJobRecordIo {
	write(file: FileHandle, body: string): Promise<void>;
	sync(file: FileHandle, target: SyncTarget): Promise<void>;
}

const fileIo: XfoilJobRecordIo = {
	write: (file, body) => file.writeFile(body),
	sync: file => file.sync(),
};

interface Inode {
	dev: bigint;
	ino: bigint;
}

function sameInode(a: Inode, b: Inode): boolean {
	return a.dev === b.dev && a.ino === b.ino;
}

function relativeTo(directory: FileHandle, name: string): string {
	// Linux-only anchor. The held descriptor, not a reopened path, selects
	// the directory in which we exclusively create and link record names.
	return `/proc/self/fd/${directory.fd}/${name}`;
}

async function withHandle<T>(handle: FileHandle, work: (file: FileHandle) => Promise<T>): Promise<T> {
	let failed = false;
	try {
		return await work(handle);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		if (failed) await handle.close().catch(() => {}); // Preserve the first failure.
		else await handle.close();
	}
}

async function publishRecord(
	directory: FileHandle, name: "job.json" | "owner.json", body: string, io: XfoilJobRecordIo,
): Promise<void> {
	const pending = relativeTo(directory, `.${name}.pending`);
	const destination = relativeTo(directory, name);
	await withHandle(await open(pending, RECORD_FLAGS, 0o600), async file => {
		await io.write(file, body);
		await io.sync(file, "record");
	});
	// A hard link publishes without replacement. No cleanup on failed
	// publication: a visible record or pending file is not durability proof.
	await link(pending, destination);
	await unlink(pending);
	await io.sync(directory, "workspace");
}

export interface XfoilJobRecorder {
	/** Call during the no-child handshake; an error never authorizes START. */
	persistOwner(helperPid: number): Promise<void>;
}

/** Persist the private workspace identity before a helper may be spawned. */
export async function createXfoilJobRecord(
	workspace: string, jobId: string, io: XfoilJobRecordIo = fileIo,
): Promise<XfoilJobRecorder> {
	if (process.platform !== "linux") throw new Error("Owned XFOIL job records require Linux");
	if (!isAbsolute(workspace) || resolve(workspace) !== workspace || dirname(workspace) === workspace) {
		throw new Error("XFOIL workspace must be a normalized absolute directory path");
	}
	if (!/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) throw new Error("Invalid XFOIL job ID");

	const parentPath = dirname(workspace);
	const workspaceName = basename(workspace);
	const uid = BigInt(process.getuid!());
	const base = { version: 1, jobId, workspace };
	const inWorkspace = async <T>(work: (parent: FileHandle, directory: FileHandle, identity: Inode) => Promise<T>) =>
		withHandle(await open(parentPath, DIRECTORY_FLAGS), async parent => {
			const named = relativeTo(parent, workspaceName);
			const parentIdentity = await parent.stat({ bigint: true });
			return withHandle(await open(named, DIRECTORY_FLAGS), async directory => {
				const identity = await directory.stat({ bigint: true });
				if (!identity.isDirectory() || identity.uid !== uid || (identity.mode & 0o7777n) !== 0o700n) {
					throw new Error("XFOIL job record requires a caller-owned 0700 workspace");
				}
				const result = await work(parent, directory, identity);
				const [currentParent, currentWorkspace] = await Promise.all([
					lstat(parentPath, { bigint: true }),
					lstat(named, { bigint: true }),
				]);
				if (!sameInode(currentParent, parentIdentity) || !sameInode(currentWorkspace, identity)) {
					throw new Error("XFOIL workspace identity changed during record persistence");
				}
				return result;
			});
		});

	const identity = await inWorkspace(async (parent, directory, stat) => {
		await publishRecord(directory, "job.json", `${JSON.stringify(base)}\n`, io);
		// Include the workspace directory entry, not just the files it contains.
		await io.sync(parent, "parent");
		return { dev: stat.dev, ino: stat.ino };
	});
	return {
		async persistOwner(helperPid) {
			if (!Number.isSafeInteger(helperPid) || helperPid < 1 || helperPid > 0x7fff_ffff) {
				throw new Error("Invalid XFOIL helper PID");
			}
			await inWorkspace(async (_parent, directory, current) => {
				if (!sameInode(current, identity)) throw new Error("XFOIL workspace no longer matches its minimum job record");
				await publishRecord(directory, "owner.json", `${JSON.stringify({ ...base, helperPid })}\n`, io);
			});
		},
	};
}
