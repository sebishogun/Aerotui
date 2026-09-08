import { constants, type BigIntStats } from "node:fs";
import { open, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parentPort } from "node:worker_threads";
import { CfdError } from "../errors";
import { readGmshPlanarMesh, type CfdPlanarMesh } from "./planar";
import type { MeshPreviewWorkerRequest, MeshPreviewWorkerResponse } from "./preview-loader";

const port = parentPort;
if (!port) throw new Error("Mesh preview parser must run in its worker");
const cache = new Map<string, { mesh: CfdPlanarMesh; bytes: number; owner: number }>();
let cacheBytes = 0;
const LARGE_ALLOCATION_BYTES = 16 * 1024 ** 2;
let collectionPending = false;

function unchanged(a: BigIntStats, b: BigIntStats): boolean {
	return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

async function readMesh(path: string, maximumBytes: number, checkpoint: () => void): Promise<{ bytes: Uint8Array; identity: BigIntStats }> {
	checkpoint();
	// O_NONBLOCK prevents a FIFO from hanging open before the regular-file check.
	const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
	try {
		const before = await handle.stat({ bigint: true });
		if (!before.isFile() || before.size <= 0 || before.size > BigInt(maximumBytes)) {
			throw new CfdError("invalid-mesh", `Mesh preview needs a regular file of 1–${maximumBytes} bytes`);
		}
		if (before.size >= BigInt(LARGE_ALLOCATION_BYTES)) collectionPending = true;
		const bytes = new Uint8Array(Number(before.size));
		let offset = 0;
		while (offset < bytes.length) {
			checkpoint();
			const { bytesRead } = await handle.read(bytes, offset, Math.min(1024 ** 2, bytes.length - offset), offset);
			if (!bytesRead) throw new CfdError("invalid-mesh", "Mesh changed while reading; prepare or load it again");
			offset += bytesRead;
		}
		if (!unchanged(before, await handle.stat({ bigint: true })) || !unchanged(before, await stat(path, { bigint: true }))) {
			throw new CfdError("invalid-mesh", "Mesh changed while reading; prepare or load it again");
		}
		return { bytes, identity: before };
	} finally { await handle.close(); }
}

function meshBytes(mesh: CfdPlanarMesh): number {
	return Object.values(mesh).reduce<number>((total, value) => total + (ArrayBuffer.isView(value) ? value.byteLength : 0), 0);
}

async function load(request: MeshPreviewWorkerRequest): Promise<void> {
	try {
		if (request.kind === "clear") {
			let releasedBytes = 0;
			for (const [key, entry] of cache) if (entry.owner === request.owner) {
				cacheBytes -= entry.bytes;
				releasedBytes += entry.bytes;
				cache.delete(key);
			}
			if (collectionPending || releasedBytes >= LARGE_ALLOCATION_BYTES) {
				// Collect on this worker after a large parse/read is released, not
				// on the UI thread or the warm-load path. Live owners' caches and
				// transferred caller buffers remain intact. Bun also asks its
				// native allocator to reclaim fragmented memory (Bun.gc API).
				Bun.gc(true);
				collectionPending = false;
			}
			port!.postMessage({ id: request.id, cleared: true } satisfies MeshPreviewWorkerResponse);
			return;
		}
		const cancellation = new Int32Array(request.cancellation);
		const checkpoint = (): void => {
			if (Atomics.load(cancellation, 0)) throw new CfdError("cancellation", "Mesh preview loading cancelled", { retryable: false });
		};
		const options = request.options;
		const maximumCacheBytes = options.maximumCacheBytes ?? 128 * 1024 ** 2;
		// Hash actual bytes on every load. Equal paths, sizes or restored mtimes
		// are insufficient proof of an unchanged generated mesh.
		const { bytes, identity } = await readMesh(request.path, options.maximumBytes ?? 256 * 1024 ** 2, checkpoint);
		const digest = createHash("sha256").update(bytes).digest("hex");
		checkpoint();
		if (request.expectedDigest !== undefined && request.expectedDigest !== digest) {
			throw new CfdError("invalid-mesh", "Mesh no longer matches the selected artifact; prepare or load it again");
		}
		const key = JSON.stringify([request.owner, request.contextKey, digest]);
		const cached = cache.get(key);
		const mesh = cached?.mesh ?? readGmshPlanarMesh(bytes, { ...options, checkpoint });
		const size = cached?.bytes ?? meshBytes(mesh);
		// Clone in the worker, then transfer owned buffers to the UI thread.
		// Renderer mutation cannot corrupt a later cached result.
		const resultMesh = size <= maximumCacheBytes ? structuredClone(mesh) : mesh;
		if (!unchanged(identity, await stat(request.path, { bigint: true }))) {
			throw new CfdError("invalid-mesh", "Mesh changed while preparing the preview; prepare or load it again");
		}
		checkpoint();
		// Publish only fully completed, current, uncancelled parses to the cache.
		if (cached) cache.delete(key);
		if (!cached && size <= maximumCacheBytes) {
			const ownerBytes = (): number => [...cache.values()].reduce((sum, entry) => sum + (entry.owner === request.owner ? entry.bytes : 0), 0);
			while (cache.size >= 2 || cacheBytes + size > 128 * 1024 ** 2 || ownerBytes() + size > maximumCacheBytes) {
				const first = cache.keys().next().value;
				if (first === undefined) break;
				cacheBytes -= cache.get(first)!.bytes;
				cache.delete(first);
			}
			cacheBytes += size;
		}
		if (size <= maximumCacheBytes) cache.set(key, { mesh, bytes: size, owner: request.owner });
		const transfer = Object.values(resultMesh).filter(ArrayBuffer.isView).map(view => view.buffer as ArrayBuffer);
		const response: MeshPreviewWorkerResponse = { id: request.id,
			result: { path: request.path, contextKey: request.contextKey, mesh: resultMesh, cacheHit: !!cached } };
		port!.postMessage(response, [...new Set(transfer)]);
	} catch (cause) {
		const response: MeshPreviewWorkerResponse = { id: request.id, error: {
			code: cause instanceof CfdError ? cause.code : "invalid-mesh",
			message: cause instanceof Error ? cause.message : "Could not read the mesh preview",
		} };
		port!.postMessage(response);
	}
}

port.on("message", (request: MeshPreviewWorkerRequest) => { void load(request); });
