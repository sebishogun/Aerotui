import { Worker } from "node:worker_threads";
import { resolve } from "node:path";
import { CfdError, type CfdFailureCode } from "../errors";
import type { CfdPlanarMesh, PlanarMeshOptions } from "./planar";

declare const __AEROTUI_COMPILED__: boolean;

export interface MeshPreviewLoaderOptions extends Omit<PlanarMeshOptions, "checkpoint"> {
	/** Topology retained by the worker; also subject to its shared 128 MiB cap. */
	readonly maximumCacheBytes?: number;
	readonly timeoutMs?: number;
}

export interface MeshPreviewRequest {
	readonly path: string;
	/** Selected geometry, meshing settings and setup revision; never a display name. */
	readonly contextKey: string;
	/** Use the retained artifact's digest to reject a replaced file. */
	readonly expectedDigest?: string;
	readonly signal?: AbortSignal;
}

export interface MeshPreviewResult {
	readonly path: string;
	readonly contextKey: string;
	readonly mesh: CfdPlanarMesh;
	readonly cacheHit: boolean;
}

export type MeshPreviewWorkerRequest = { readonly id: number; readonly owner: number } & (
	| { readonly kind: "clear" }
	| { readonly kind: "load"; readonly path: string; readonly contextKey: string;
		readonly expectedDigest?: string; readonly options: MeshPreviewLoaderOptions; readonly cancellation: SharedArrayBuffer }
);

export type MeshPreviewWorkerResponse = { readonly id: number } & (
	| { readonly result: MeshPreviewResult }
	| { readonly cleared: true }
	| { readonly error: { readonly code: CfdFailureCode; readonly message: string } }
);

function cancelled(cause?: unknown): CfdError {
	return new CfdError("cancellation", "Mesh preview loading cancelled", { cause, retryable: false });
}

// One lazy application worker. Bun 1.3.14 retains three event-loop descriptors
// per terminated thread on Linux. Reusing this thread keeps that allocation
// constant; idle unref lets the application exit. Viewers release their caches,
// and cancellation is cooperative even during synchronous parsing.
let sharedWorker: Worker | undefined;
let serviceFailure: CfdError | undefined;
let tail: Promise<void> = Promise.resolve();
let sequence = 0, ownerSequence = 0;

function queue(command: MeshPreviewWorkerRequest, signal?: AbortSignal): Promise<MeshPreviewWorkerResponse> {
	return new Promise((resolveReply, reject) => {
		let started = false, settled = false;
		let grace: ReturnType<typeof setTimeout> | undefined;
		let failActive: ((error: CfdError) => void) | undefined;
		const cancellation = command.kind === "load" ? new Int32Array(command.cancellation) : undefined;
		const abortError = (): CfdError => signal?.reason instanceof CfdError ? signal.reason : cancelled(signal?.reason);
		const settle = (error?: unknown, reply?: MeshPreviewWorkerResponse): void => {
			if (settled) return;
			settled = true;
			clearTimeout(grace);
			signal?.removeEventListener("abort", abort);
			if (error) reject(error); else resolveReply(reply!);
		};
		const abort = (): void => {
			if (settled) return;
			if (cancellation) Atomics.store(cancellation, 0, 1);
			if (!started) settle(abortError());
			else grace ??= setTimeout(() => failActive?.(new CfdError("launch-failure",
				"Mesh preview worker stopped responding; restart AeroTUI to retry")), 2_000);
		};
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		tail = tail.then(async () => {
			if (settled) return;
			if (serviceFailure) {
				if (command.kind === "clear") settle(undefined, { id: command.id, cleared: true });
				else settle(serviceFailure);
				return;
			}
			if (command.kind === "clear" && !sharedWorker) { settle(undefined, { id: command.id, cleared: true }); return; }
			started = true;
			try {
				if (!sharedWorker) {
					// Both compiled entrypoints use [name].[ext] at the embedded root.
					const compiled = typeof __AEROTUI_COMPILED__ !== "undefined" && __AEROTUI_COMPILED__;
					sharedWorker = new Worker(new URL(compiled ? "./preview-worker.js" : "./preview-worker.ts", import.meta.url));
					sharedWorker.on("error", cause => {
						serviceFailure = new CfdError("launch-failure", "Mesh preview worker failed; restart AeroTUI to retry", { cause });
					});
					sharedWorker.on("exit", () => {
						serviceFailure ??= new CfdError("launch-failure", "Mesh preview worker exited; restart AeroTUI to retry");
					});
				}
				const worker = sharedWorker;
				worker.ref();
				try {
					const reply = await new Promise<MeshPreviewWorkerResponse>((resolveCommand, rejectCommand) => {
						let finished = false;
						const cleanup = (): void => {
							finished = true;
							worker.removeListener("message", receive);
							worker.removeListener("error", error);
							worker.removeListener("exit", exit);
						};
						failActive = (failure: CfdError): void => {
							if (finished) return;
							cleanup();
							serviceFailure = failure;
							// Never repeatedly replace a failed worker and leak native handles.
							worker.terminate().then(() => rejectCommand(failure), rejectCommand);
						};
						const error = (): void => failActive!(serviceFailure ?? new CfdError("launch-failure", "Mesh preview worker failed"));
						const exit = (): void => { if (!finished) { cleanup(); rejectCommand(serviceFailure); } };
						const receive = (value: MeshPreviewWorkerResponse): void => {
							if (value.id !== command.id || finished) return;
							cleanup();
							resolveCommand(value);
						};
						worker.on("message", receive);
						worker.once("error", error);
						worker.once("exit", exit);
						try { worker.postMessage(command); } catch (cause) {
							failActive(new CfdError("launch-failure", "Could not request the mesh preview", { cause }));
						}
					});
					if (signal?.aborted) settle(abortError());
					else if ("error" in reply) settle(new CfdError(reply.error.code, reply.error.message));
					else settle(undefined, reply);
				} finally { worker.unref(); }
			} catch (error) { settle(error); }
		});
	});
}

/** One viewer owns one loader, calls invalidate on input changes and disposes on cleanup. */
export class MeshPreviewLoader {
	private readonly owner = ++ownerSequence;
	private pending?: AbortController;
	private disposed = false;
	private readonly options: MeshPreviewLoaderOptions;

	constructor(options: MeshPreviewLoaderOptions = {}) {
		for (const [name, value, minimum, maximum] of [
			["maximumBytes", options.maximumBytes ?? 256 * 1024 ** 2, 1, 256 * 1024 ** 2],
			["maximumNodes", options.maximumNodes ?? 2_000_000, 1, 2_000_000],
			["maximumCells", options.maximumCells ?? 1_000_000, 1, 2_000_000],
			["maximumCacheBytes", options.maximumCacheBytes ?? 128 * 1024 ** 2, 0, 128 * 1024 ** 2],
			["timeoutMs", options.timeoutMs ?? 30_000, 1, 120_000],
		] as const) {
			if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
				throw new TypeError(`${name} must be an integer between ${minimum} and ${maximum}`);
			}
		}
		if (options.qualityLimits) {
			const { minimumQuality, maximumSkewness, maximumNonOrthogonality } = options.qualityLimits;
			if (![minimumQuality, maximumSkewness, maximumNonOrthogonality].every(Number.isFinite)
				|| minimumQuality < 0 || minimumQuality > 1 || maximumSkewness < 0
				|| maximumNonOrthogonality < 0 || maximumNonOrthogonality > 180) {
				throw new TypeError("Mesh preview quality limits must be finite and within their physical ranges");
			}
		}
		this.options = Object.freeze({ ...options,
			qualityLimits: options.qualityLimits ? Object.freeze({ ...options.qualityLimits }) : undefined });
	}

	async load(request: MeshPreviewRequest): Promise<MeshPreviewResult> {
		if (this.disposed) throw cancelled("Loader disposed");
		if (!request.contextKey || request.contextKey.length > 4096) throw new TypeError("Mesh preview needs a bounded context key");
		if (!request.path || request.path.includes("\0")) throw new TypeError("Mesh preview needs a file path");
		if (request.expectedDigest !== undefined && !/^[a-f0-9]{64}$/.test(request.expectedDigest)) {
			throw new TypeError("Expected mesh digest must be a SHA-256 hex string");
		}
		this.pending?.abort(cancelled("Replaced by a newer mesh"));
		const controller = new AbortController();
		this.pending = controller;
		const signal = request.signal;
		const abort = (): void => controller.abort(cancelled(signal?.reason));
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		const timer = setTimeout(() => controller.abort(new CfdError("timeout", "Mesh preview loading timed out")), this.options.timeoutMs ?? 30_000);
		try {
			const reply = await queue({ kind: "load", id: ++sequence, owner: this.owner, path: resolve(request.path),
				contextKey: request.contextKey, expectedDigest: request.expectedDigest, options: this.options,
				cancellation: new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT) }, controller.signal);
			if (!("result" in reply)) throw new CfdError("malformed-output", "Mesh preview worker omitted its result");
			return reply.result;
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", abort);
			if (this.pending === controller) this.pending = undefined;
		}
	}

	/** Cancel outstanding work and acknowledge release of this viewer's cached topology. */
	async invalidate(): Promise<void> {
		this.pending?.abort(cancelled("Mesh preview invalidated"));
		await queue({ kind: "clear", id: ++sequence, owner: this.owner });
	}

	async dispose(): Promise<void> {
		if (this.disposed) return;
		this.disposed = true;
		await this.invalidate();
	}
}
