import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

/** Hold one regular file open, cap allocation, reject links and changing size. */
export async function readRegularFile(path: string, maximum: number, expectedSize?: number): Promise<Buffer> {
	const before = await lstat(path);
	if (!before.isFile() || before.isSymbolicLink()) throw new Error("Expected a regular file, not a symlink");
	let handle;
	try { handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ELOOP") throw new Error("Expected a regular file, not a symlink");
		throw error;
	}
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) throw new Error("Expected the same regular file");
		if (!Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > maximum || (expectedSize !== undefined && stat.size !== expectedSize)) throw new Error("File size mismatch or limit exceeded");
		const bytes = Buffer.alloc(stat.size);
		let offset = 0;
		while (offset < bytes.length) {
			const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
			if (!bytesRead) throw new Error("File size changed during read");
			offset += bytesRead;
		}
		if ((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead !== 0) throw new Error("File size changed during read");
		const after = await handle.stat();
		if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) throw new Error("File changed during read");
		return bytes;
	} finally { await handle.close(); }
}
