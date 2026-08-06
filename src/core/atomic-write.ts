/**
 * Atomic file writes — write a sibling temp file, then rename(2) it over the target.
 *
 * Every persistence write in the app used to be a direct truncate-write
 * (writeFileSync / Bun.write straight onto the real path). A crash — or a power
 * loss — mid-write left a half-written, syntactically-invalid file. On the next
 * launch the reader's `JSON.parse` throws and the try/catch silently falls back to
 * "empty", so the whole vault appears wiped, the FEA run history is erased (then
 * overwritten by the next save), notes/presets/progress reset. The failure mode was
 * always silent total loss.
 *
 * rename(2) is atomic within a filesystem: a reader (or a crash) sees either the
 * entire OLD file or the entire NEW file, never a torn one. The temp file lives in
 * the SAME directory as the target so the rename stays on one filesystem.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Per-process counter so two atomic writes racing to the SAME path get distinct
// temp files (Date.now() alone collides within a millisecond).
let seq = 0;
function tmpPath(path: string): string {
	return `${path}.${process.pid}.${seq++}.tmp`;
}

/** Remove a temp file, ignoring errors (best-effort cleanup on a failed write). */
function cleanupTmp(tmp: string): void {
	try {
		rmSync(tmp, { force: true });
	} catch {
		/* ignore */
	}
}

/** Atomically write `data` to `path` (sync). Creates parent dirs. */
export function atomicWriteFileSync(path: string, data: string | Uint8Array): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = tmpPath(path);
	try {
		writeFileSync(tmp, data);
		renameSync(tmp, path);
	} catch (err) {
		// A failure (e.g. target is a directory → EISDIR on rename) must not leave the
		// temp file orphaned in the vault directory (pass-10 #1).
		cleanupTmp(tmp);
		throw err;
	}
}

/** Atomically write `data` to `path` (async twin for Bun.write callers). */
export async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = tmpPath(path);
	try {
		await Bun.write(tmp, data);
		renameSync(tmp, path);
	} catch (err) {
		cleanupTmp(tmp);
		throw err;
	}
}
