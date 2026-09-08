import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, rm, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { CfdError } from "../errors";
import type { GenerateGmshAirfoilMeshOptions, GmshRenderResult, RetainedGmshMesh } from "./types";

function invalid(message: string): never {
	throw new CfdError("invalid-mesh", `${message}; regenerate the mesh preview`, { retryable: false });
}
function active(signal?: AbortSignal): void {
	if (signal?.aborted) throw new CfdError("cancellation", "Retained mesh copy was cancelled", { retryable: false });
}
function unchanged(a: BigIntStats, b: BigIntStats): boolean {
	return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

export function validateRetainedMesh(source: RetainedGmshMesh, options: GenerateGmshAirfoilMeshOptions, rendered: GmshRenderResult, target: string): void {
	if (!isAbsolute(source.meshPath) || !/^[a-f0-9]{64}$/.test(source.meshDigest)) invalid("Retained mesh identity is invalid");
	const canonical = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
	if (canonical(source.meshPath) === canonical(target)) invalid("A solver case must not overwrite the preview mesh");
	if (source.geometryDigest !== options.geometry.digest || source.preset !== options.preset
		|| source.chord !== (options.chord ?? 1) || source.scriptDigest !== rendered.digest) invalid("Retained mesh does not match the selected geometry and mesh settings");
	if (source.executable !== (options.executable ?? "gmsh")) invalid("The selected Gmsh installation changed");
}

/** Bounded copy with content verification. Never overwrites an existing target. */
export async function copyRetainedMesh(source: RetainedGmshMesh, target: string, maximumBytes: number, signal?: AbortSignal): Promise<void> {
	active(signal);
	const limit = Math.min(maximumBytes, 256 * 1024 ** 2);
	if (!Number.isSafeInteger(limit) || limit <= 0) throw new TypeError("Invalid retained mesh byte limit");
	const input = await open(source.meshPath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)).catch(cause => {
		active(signal);
		throw new CfdError("invalid-mesh", "Retained mesh is unavailable; regenerate the mesh preview", { retryable: false, cause });
	});
	let created = false, complete = false;
	try {
		const before = await input.stat({ bigint: true });
		if (!before.isFile() || before.size <= 0 || before.size > BigInt(limit)) invalid("Retained mesh file is missing or exceeds the size limit");
		active(signal);
		const output = await open(target, "wx", 0o600); created = true;
		try {
			const buffer = Buffer.allocUnsafe(Math.min(1024 ** 2, Number(before.size))), hash = createHash("sha256");
			let offset = 0;
			while (offset < Number(before.size)) {
				active(signal);
				const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, Number(before.size) - offset), offset);
				if (!bytesRead) invalid("Retained mesh changed while copying");
				hash.update(buffer.subarray(0, bytesRead));
				for (let written = 0; written < bytesRead;) {
					active(signal);
					const result = await output.write(buffer, written, bytesRead - written, offset + written);
					if (!result.bytesWritten) invalid("Could not finish the retained mesh copy");
					written += result.bytesWritten;
				}
				offset += bytesRead;
			}
			if (!unchanged(before, await input.stat({ bigint: true })) || !unchanged(before, await stat(source.meshPath, { bigint: true }))) invalid("Retained mesh changed while copying");
			if (hash.digest("hex") !== source.meshDigest) invalid("Retained mesh no longer matches the inspected preview");
			active(signal);
		} finally { await output.close(); }
		active(signal); complete = true;
	} finally {
		try { await input.close(); }
		finally { if (created && !complete) await rm(target, { force: true }); }
	}
}
