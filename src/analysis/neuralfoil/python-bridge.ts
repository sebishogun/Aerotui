/**
 * NeuralFoil Python Bridge
 *
 * Multiple methods to call Python NeuralFoil from TypeScript:
 * 1. Unix Domain Socket (fastest IPC) - ~0.5-1ms overhead
 * 2. Persistent subprocess with stdin/stdout - ~1-2ms overhead
 *
 * Both keep Python warm so no startup penalty after first call.
 */

import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "path";
import { type Subprocess, spawn } from "bun";
import { pythonExecutable } from "../../core/paths";
import { neuralFoilPython } from "../../integrations/neuralfoil/installer";
import { materializeRuntimeAsset } from "../../core/runtime-assets";

// Per-user socket path (uid-suffixed): the old shared /tmp path meant one
// user's server could hijack another's socket, and the server chmod'd it
// world-writable. The server derives the same path (scripts/neuralfoil_socket_utils.py
// default_socket_path) so a bare `python3 scripts/neuralfoil_server.py` serves
// the same socket the client asks for. Long defaults use a private short path.
const MAX_SOCKET_PATH_BYTES = 103;

function validateSocketPath(path: string): void {
	if (path.includes("\0")) throw new Error("NeuralFoil socket path must not contain NUL");
	if (Buffer.byteLength(path, "utf8") > MAX_SOCKET_PATH_BYTES) {
		throw new Error(`NeuralFoil socket path must fit ${MAX_SOCKET_PATH_BYTES} UTF-8 bytes; choose a shorter --socket path`);
	}
}

export function getDefaultSocketPath(): string {
	const temporary = tmpdir();
	const uid =
		typeof process.getuid === "function" ? process.getuid() : undefined;
	const candidate = join(temporary, `aerotui-neuralfoil-${uid ?? "user"}.sock`);
	if (candidate.includes("\0")) validateSocketPath(candidate);
	if (Buffer.byteLength(candidate, "utf8") <= MAX_SOCKET_PATH_BYTES) return candidate;
	if (uid === undefined || process.platform === "win32") {
		throw new Error("Long NeuralFoil socket paths need a POSIX UID; choose a shorter TMPDIR or explicit socket path");
	}
	const digest = createHash("sha256").update(realpathSync(temporary)).digest("hex").slice(0, 32);
	const directory = `/tmp/aerotui-sockets-${uid}`;
	try { mkdirSync(directory, { mode: 0o700 }); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
	const info = lstatSync(directory);
	if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== uid || (info.mode & 0o7777) !== 0o700) {
		throw new Error(`Unsafe private NeuralFoil socket directory ${directory}; require a UID-owned real directory with mode 0700`);
	}
	const path = join(directory, `${digest}.sock`);
	validateSocketPath(path);
	return path;
}
// Max wait for the Python server to become ready. Generous for a warm start
// (`aerotui neuralfoil install` pre-compiles the heavy aerosandbox import); if
// it's exceeded the analysis degrades to the analytical engine, never hangs.
const STARTUP_TIMEOUT_MS = 20000;
// Per-request ceiling. A warm NeuralFoil call is ~2ms (a whole vectorised polar
// is one request); this only fires if the child wedges, so the caller falls back.
const REQUEST_TIMEOUT_MS = 15000;
// Max wait for the persistent subprocess server to become ready. A COLD
// `import neuralfoil` + its deps routinely takes >3s, so this is generous; a
// child that DIES before READY still fails promptly via the early-death
// detector (readResponses), not by waiting out this timer.
const SUBPROCESS_STARTUP_TIMEOUT_MS = 20000;
// Prefer the managed venv (where `aerotui neuralfoil install` puts the real ML
// engine); fall back to a system python that may have neuralfoil on PATH.
const PYTHON = (): string => neuralFoilPython() ?? pythonExecutable();

/**
 * Translate AeroTUI's internal Kulfan convention to NeuralFoil's standard CST.
 * The app stores LOWER-surface weights as positive magnitudes (its renderer
 * negates when drawing, src/core/airfoil.ts kulfanToCoordinates); NeuralFoil
 * expects the lower surface negative. Sending the app convention raw made the
 * real model see a shape with both surfaces above the chord — CL ~1.07 at
 * 0.0001 analysis confidence for a NACA 2412. Pure + unit-tested.
 */
export function toCstConvention<K extends { lower_weights: number[] }>(kulfan: K): K {
	return { ...kulfan, lower_weights: kulfan.lower_weights.map((w) => -w) };
}

export interface NeuralFoilInput {
	kulfan_parameters: {
		upper_weights: number[];
		lower_weights: number[];
		leading_edge_weight: number;
		TE_thickness: number;
	};
	alpha: number | number[];
	Re: number | number[];
	/** Mach number (NeuralFoil's `mach` kwarg; omitted = incompressible). */
	mach?: number;
	model_size?: string;
	n_crit?: number;
}

/**
 * A per-field result value. Non-finite numbers are never serialized (Python's
 * json.dumps would emit NaN/Infinity barewords, which are NOT strict JSON and
 * break JSON.parse on the TS side) — they cross the wire as `null` so callers
 * can distinguish a failed point from a good one.
 */
export type NeuralFoilValue = number | null | (number | null)[];

export interface NeuralFoilResult {
	CL: NeuralFoilValue;
	CD: NeuralFoilValue;
	CM: NeuralFoilValue;
	Top_Xtr: NeuralFoilValue;
	Bot_Xtr: NeuralFoilValue;
	analysis_confidence: NeuralFoilValue;
}

/**
 * Test seam: the socket surface the client needs. The default connector wraps
 * Bun.connect; a fake connector lets regressions drive data/close/error events
 * deterministically without spawning a server.
 */
export interface SocketHandle {
	write(data: string): void;
	end?(): void;
}

export interface SocketHandlers {
	open: (socket: SocketHandle) => void;
	data: (socket: SocketHandle, data: string) => void;
	error: (socket: SocketHandle, error: unknown) => void;
	close: (socket: SocketHandle) => void;
}

export type SocketConnector = (
	socketPath: string,
	handlers: SocketHandlers,
) => Promise<SocketHandle>;

async function defaultConnector(
	socketPath: string,
	handlers: SocketHandlers,
): Promise<SocketHandle> {
	const decoder = new TextDecoder();
	return (await Bun.connect({
		unix: socketPath,
		socket: {
			open: (socket) => handlers.open(socket as unknown as SocketHandle),
			data: (socket, data) =>
				handlers.data(socket as unknown as SocketHandle, decoder.decode(data)),
			error: (socket, error) =>
				handlers.error(socket as unknown as SocketHandle, error),
			close: (socket) => handlers.close(socket as unknown as SocketHandle),
		},
	})) as unknown as SocketHandle;
}

export interface NeuralFoilSocketClientOptions {
	socketPath?: string;
	requestTimeoutMs?: number;
	/** Test seam: replace Bun.connect (fake-socket regressions). */
	connector?: SocketConnector;
	/** Test seam: skip spawning the python server (fake-connector tests). */
	manageProcess?: boolean;
}

/**
 * Unix Domain Socket client for NeuralFoil
 * Lowest latency IPC method on Linux (~0.5-1ms overhead)
 */
export class NeuralFoilSocketClient {
	private pythonProcess: Subprocess | null = null;
	private socket: SocketHandle | null = null;
	private connected = false;
	private responseBuffer = "";
	private readonly socketPath: string;
	private readonly requestTimeoutMs: number;
	private readonly connector: SocketConnector;
	private readonly manageProcess: boolean;
	private startPromise: Promise<void> | null = null;
	private cancelStartup: ((error: Error) => void) | null = null;
	private lifecycle = 0;
	/**
	 * FIFO of pending requests. The socket server answers in request order and
	 * its frames carry no request id, so matching is strictly ordered — a queue
	 * (not a single pending slot) is what lets coalesced frames resolve every
	 * in-flight request.
	 */
	private pending: {
		resolve: (result: NeuralFoilResult) => void;
		reject: (error: Error) => void;
		timer: ReturnType<typeof setTimeout>;
	}[] = [];

	constructor(options: NeuralFoilSocketClientOptions = {}) {
		this.socketPath = options.socketPath ?? getDefaultSocketPath();
		validateSocketPath(this.socketPath);
		this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
		this.connector = options.connector ?? defaultConnector;
		this.manageProcess = options.manageProcess ?? true;
	}

	async start(): Promise<void> {
		if (this.startPromise) return this.startPromise;
		if (this.connected) return;
		const attempt = this.startWithDeadline(this.lifecycle);
		this.startPromise = attempt;
		try {
			await attempt;
		} finally {
			// A cancelled attempt must not clear a newer stop/start cycle.
			if (this.startPromise === attempt) this.startPromise = null;
		}
	}

	private async startWithDeadline(generation: number): Promise<void> {
		let deadline: ReturnType<typeof setTimeout> | undefined;
		const cancelled = new Promise<never>((_, reject) => { this.cancelStartup = reject; });
		try {
			await Promise.race([
				this._doStart(generation),
				cancelled,
				new Promise<never>((_, reject) => {
					deadline = setTimeout(() => reject(new Error(
						`NeuralFoil server not ready within ${STARTUP_TIMEOUT_MS / 1000}s`,
					)), STARTUP_TIMEOUT_MS);
				}),
			]);
		} catch (error) {
			// Failure can happen after spawning Python or while connecting to it.
			// Tear down only this attempt; a successor owns its own resources.
			if (generation === this.lifecycle) this.stop();
			throw error;
		} finally {
			if (deadline !== undefined) clearTimeout(deadline);
			if (generation === this.lifecycle) this.cancelStartup = null;
		}
	}

	private requireCurrentStartup(generation: number): void {
		if (generation !== this.lifecycle) throw new Error("NeuralFoil socket client stopped");
	}

	private async _doStart(generation: number): Promise<void> {
		this.requireCurrentStartup(generation);
		if (this.manageProcess) {
			// A live server for our socket path may already exist (another
			// instance): reuse it instead of spawning a second server. The server
			// REFUSES to bind over a live socket, so spawning blind would stall
			// the full startup timeout; probing first keeps reuse instant.
			try {
				await this.connect(generation);
				return;
			} catch {
				/* no live server — spawn one below */
			}

			// Start Python server. No unlink here: the server owns socket-file
			// lifecycle (probe-stale-then-bind, unlink-only-if-owned on exit) and
			// unlinking from the client would steal a live server's path.
			this.requireCurrentStartup(generation);
			// A failed reconnect may still have an owned process from the old
			// connection. Retire it before replacing the only ownership handle.
			const previousChild = this.pythonProcess;
			this.pythonProcess = null;
			try { previousChild?.kill(); } catch { /* already exited */ }
			const serverPath = await materializeRuntimeAsset("scripts/neuralfoil_server.py");
			this.requireCurrentStartup(generation);
			this.pythonProcess = spawn({
				cmd: [PYTHON(), serverPath, "--socket", this.socketPath],
				stdout: "pipe",
				stderr: "ignore",
			});
			// Don't let the bridge child hold the event loop open: without unref a
			// finished CLI command hangs forever after printing (the on-exit cleanup
			// can never fire while the child itself keeps the loop alive).
			this.pythonProcess.unref();

			// Wait for READY signal
			const stdout = this.pythonProcess.stdout;
			if (!stdout || typeof stdout === "number") {
				throw new Error("Failed to get stdout from Python process");
			}
			const reader = stdout.getReader();
			const decoder = new TextDecoder();
			let output = "";

			try {
				while (!output.includes("READY")) {
					const { value, done } = await reader.read();
					this.requireCurrentStartup(generation);
					if (done) throw new Error("Python server exited before ready");
					output += decoder.decode(value);
				}
			} finally {
				reader.releaseLock();
			}
		}

		// Connect to socket
		await this.connect(generation);
	}

	private async connect(generation: number): Promise<void> {
		this.requireCurrentStartup(generation);
		return new Promise((resolve, reject) => {
			this.connector(this.socketPath, {
				open: (socket) => {
					if (generation !== this.lifecycle) {
						try { socket.end?.(); } catch { /* already closed */ }
						reject(new Error("NeuralFoil socket client stopped"));
						return;
					}
					this.socket = socket;
					this.connected = true;
					resolve();
				},
				data: (socket, data) => {
					// Events from a QUARANTINED socket (superseded by a timeout)
					// must never touch the response stream: a late frame would
					// otherwise satisfy a LATER request with the wrong payload.
					if (this.socket !== socket) return;
					this.responseBuffer += data;
					this.processBuffer();
				},
				error: (socket, error) => {
					if (this.socket !== socket) return;
					this.failAllPending(new Error(`Socket error: ${error}`));
				},
				close: (socket) => {
					if (this.socket !== socket) return;
					this.connected = false;
					this.socket = null;
					this.failAllPending(
						new Error("NeuralFoil socket closed by server"),
					);
				},
			}).catch(reject);
		});
	}

	/** Drain EVERY complete newline frame in the buffer, not just the first. */
	private processBuffer(): void {
		let newlineIdx: number;
		while ((newlineIdx = this.responseBuffer.indexOf("\n")) !== -1) {
			const line = this.responseBuffer.slice(0, newlineIdx);
			this.responseBuffer = this.responseBuffer.slice(newlineIdx + 1);
			this.handleLine(line);
		}
	}

	private handleLine(line: string): void {
		// The socket server answers requests in FIFO order (it processes one
		// request at a time per connection), so the oldest pending matches.
		const entry = this.pending.shift();
		if (!entry) return;

		clearTimeout(entry.timer);
		try {
				const response = JSON.parse(line);
				if (response.success) {
					// A server note (e.g. "mach dropped: installed neuralfoil does
					// not support compressibility") must be surfaced, never silent.
					if (response.note) console.warn(response.note);
					entry.resolve(response.result);
				} else {
					entry.reject(new Error(response.error));
				}
			} catch (e) {
				entry.reject(new Error(`Invalid response: ${line}`));
			}
	}

	private failAllPending(error: Error): void {
		const drain = this.pending;
		this.pending = [];
		for (const entry of drain) {
			clearTimeout(entry.timer);
			entry.reject(error);
		}
	}

	/**
	 * Tear down the connection after a request timeout. Server frames carry no
	 * request ids, so once a request times out the response stream can no
	 * longer be matched to requests: a late frame for the timed-out request
	 * would be attributed to a LATER one. Reject every pending request, drop
	 * the socket (events from it are ignored via the identity check in
	 * connect()), and force the next analyze() onto a fresh connection.
	 */
	private quarantine(error: Error): void {
		this.failAllPending(error);
		this.responseBuffer = "";
		const sock = this.socket;
		this.socket = null;
		this.connected = false;
		try {
			sock?.end?.();
		} catch {
			/* already closed */
		}
	}

	async analyze(input: NeuralFoilInput): Promise<NeuralFoilResult> {
		if (!this.connected) await this.start();

		return new Promise((resolve, reject) => {
			const entry = {
				resolve,
				reject,
				timer: setTimeout(() => {
					// Per-request bound: a wedged/stalled server must not freeze
					// the caller forever. Because frames carry no ids, ANY timeout
					// makes response ownership indeterminate — reject everything
					// pending and quarantine the socket so no late frame can
					// satisfy a later request.
					if (this.pending.indexOf(entry) !== -1) {
						this.quarantine(
							new Error(
								`NeuralFoil socket request timed out after ${this.requestTimeoutMs}ms`,
							),
						);
					}
				}, this.requestTimeoutMs),
			};
			this.pending.push(entry);

			const request = `${JSON.stringify({
				...input,
				kulfan_parameters: toCstConvention(input.kulfan_parameters),
			})}\n`;
			(this.socket as SocketHandle | null)?.write(request);
		});
	}

	stop(): void {
		const error = new Error("NeuralFoil socket client stopped");
		this.lifecycle++;
		const cancel = this.cancelStartup;
		this.cancelStartup = null;
		this.startPromise = null;
		const socket = this.socket;
		const child = this.pythonProcess;
		this.socket = null;
		this.pythonProcess = null;
		this.connected = false;
		this.responseBuffer = "";
		cancel?.(error);
		this.failAllPending(error);
		try { socket?.end?.(); } catch { /* already closed */ }
		try { child?.kill(); } catch { /* already exited */ }
		// Python unlinks its own socket; never remove another server's path.
	}

}

// ============================================================================
// Option 2: Persistent Subprocess with stdin/stdout (Simplest - ~3-5ms overhead)
// ============================================================================

/**
 * Persistent Python subprocess for NeuralFoil
 * Simple and reliable, slightly higher latency than sockets
 */
export class NeuralFoilSubprocess {
	private process: Subprocess<"pipe", "pipe", "ignore"> | null = null;
	private ready = false;
	private pendingRequests: Map<
		number,
		{
			resolve: (result: NeuralFoilResult) => void;
			reject: (error: Error) => void;
		}
	> = new Map();
	private requestId = 0;
	private buffer = "";
	private readonly serverCommand: string[];
	/**
	 * Single-flight latch: the in-flight start() promise, shared by EVERY
	 * concurrent caller (analyze/getNeuralFoil). Without it, N concurrent
	 * callers spawned N children — all but the last orphaned. Cleared (in a
	 * finally) on success AND failure so the next start() retries fresh.
	 */
	private startPromise: Promise<void> | null = null;
	/**
	 * Rejects the in-flight start() — fired by stop() (which kills the startup
	 * child) and by readResponses() when the child's stdout ends before READY.
	 */
	private startAbort: ((error: Error) => void) | null = null;
	/**
	 * Generation counter, bumped on every spawn AND every stop(). Frames from
	 * a superseded child (stopped or restarted) — a late READY, a response, or
	 * the stream-end — can never mark the instance ready, abort a NEW child's
	 * start, or touch the new generation's requests.
	 */
	private generation = 0;

	/**
	 * The python command that serves requests. Injectable so protocol tests run
	 * a fake server (no neuralfoil import); defaults to the real inline server.
	 */
	constructor(serverCommand?: string[]) {
		this.serverCommand = serverCommand ?? [
			PYTHON(),
			"-u",
			"-c",
			PYTHON_SUBPROCESS_SERVER,
		];
	}

	async start(): Promise<void> {
		if (this.ready) return;
		// Single-flight: concurrent callers share ONE spawn + readiness wait.
		if (this.startPromise) return this.startPromise;
		const promise = this._doStart().finally(() => {
			// Clears on success AND failure (retry) — but never clears a latch
			// installed by a NEW start() that began while this one was dying.
			if (this.startPromise === promise) this.startPromise = null;
		});
		this.startPromise = promise;
		return promise;
	}

	private async _doStart(): Promise<void> {
		// A new generation: any earlier child (stopped or failed) can no longer
		// mark this instance ready or touch its requests.
		const generation = ++this.generation;
		// A partial frame from the dead child must not corrupt the new stream.
		this.buffer = "";
		const proc = spawn({
			cmd: this.serverCommand,
			stdin: "pipe",
			stdout: "pipe",
			stderr: "ignore",
		});
		// See socket client: unref so a finished CLI can exit naturally.
		proc.unref();
		this.process = proc;

		// Read responses (scoped to this child's generation).
		this.readResponses(generation);

		// Wait for the ready signal. Bounded by a timeout, and KILLED on
		// failure: if NeuralFoil isn't importable the server never signals
		// ready, and a surviving child process keeps the event loop alive
		// (hanging the CLI).
		await this.waitForReady(generation);
	}

	/** The in-flight start's readiness wait, rejectable by stop() and the
	 *  early-death detector, and blind to every other generation. */
	private waitForReady(generation: number): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			let checkReady: ReturnType<typeof setInterval> | undefined;
			let timeout: ReturnType<typeof setTimeout> | undefined;
			const abort = (error: Error): void => {
				clearInterval(checkReady);
				clearTimeout(timeout);
				// Only clear OUR slot: a restart's wait may have replaced it.
				if (this.startAbort === abort) this.startAbort = null;
				this.process?.kill();
				reject(error);
			};
			const ready = (): void => {
				clearInterval(checkReady);
				clearTimeout(timeout);
				if (this.startAbort === abort) this.startAbort = null;
				resolve();
			};
			this.startAbort = abort;
			// 20s (not 3s): a COLD `import neuralfoil` + its deps routinely
			// takes >3s, and router.ts latches pythonNeuralFoilAvailable=false
			// for the whole process on the first failure — so a 3s trip
			// silently degraded every later analysis to the analytical
			// estimate. A child that DIES before READY still fails promptly via
			// the early-death detector in readResponses.
			timeout = setTimeout(
				() => abort(new Error("Python NeuralFoil startup timeout")),
				SUBPROCESS_STARTUP_TIMEOUT_MS,
			);
			checkReady = setInterval(() => {
				// A wait for a SUPERSEDED child (stopped/restarted) must never
				// resolve through the new child's readiness.
				if (this.generation !== generation) return;
				if (this.ready) ready();
			}, 10);
		});
	}

	private async readResponses(generation: number): Promise<void> {
		const proc = this.process;
		if (!proc?.stdout) return;

		const reader = proc.stdout.getReader();
		const decoder = new TextDecoder();

		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				// Child died before READY — abort the in-flight start promptly
				// (a dead server must not hang the startup timeout). Guarded by
				// generation: the stream-end of a PREVIOUS child must never
				// abort a NEW child's start.
				if (!this.ready && this.generation === generation) {
					this.startAbort?.(new Error("Python NeuralFoil server exited before ready"));
				}
				break;
			}

			// A frame from a SUPERSEDED child (stopped or restarted) must never
			// set readiness or resolve/reject the current generation's requests.
			if (this.generation !== generation) continue;

			this.buffer += decoder.decode(value, { stream: true });

			// Process complete lines
			let newlineIdx;
			while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
				const line = this.buffer.slice(0, newlineIdx);
				this.buffer = this.buffer.slice(newlineIdx + 1);

				if (line === "READY") {
					this.ready = true;
					continue;
				}

				try {
					const response = JSON.parse(line);
					// A server note (e.g. mach dropped on an old neuralfoil) must be
					// surfaced, never silent.
					if (response.note) console.warn(response.note);
					const pending = this.pendingRequests.get(response.id);
					if (pending) {
						this.pendingRequests.delete(response.id);
						if (response.error) {
							pending.reject(new Error(response.error));
						} else {
							pending.resolve(response.result);
						}
					}
				} catch (e) {
					// Strict-JSON protocol: a non-standard frame (Python's json.dumps
					// emits NaN/Infinity as barewords) is a PROTOCOL VIOLATION. Reject
					// every pending request NOW — the old behavior silently dropped
					// the line and each request only failed at its 15s timeout, which
					// the router read as "bridge unavailable" and silently answered
					// with a whole-polar analytical fallback.
					if (this.pendingRequests.size > 0) {
						const err = new Error(
							`Invalid JSON from NeuralFoil server (${String(e)}): ${line}`,
						);
						for (const [, pending] of this.pendingRequests) {
							pending.reject(err);
						}
						this.pendingRequests.clear();
					} else {
						console.error("Failed to parse response:", line);
					}
				}
			}
		}
	}

	async analyze(input: NeuralFoilInput): Promise<NeuralFoilResult> {
		if (!this.ready) await this.start();

		const id = this.requestId++;
		const request = `${JSON.stringify({
			id,
			...input,
			kulfan_parameters: toCstConvention(input.kulfan_parameters),
		})}\n`;

		return new Promise((resolve, reject) => {
			// Bound each request so a wedged child can't freeze analysis forever;
			// the caller then degrades to the analytical engine.
			const timer = setTimeout(() => {
				if (this.pendingRequests.delete(id)) {
					reject(new Error("NeuralFoil request timed out"));
				}
			}, REQUEST_TIMEOUT_MS);
			this.pendingRequests.set(id, {
				resolve: (r) => {
					clearTimeout(timer);
					resolve(r);
				},
				reject: (e) => {
					clearTimeout(timer);
					reject(e);
				},
			});
			this.process!.stdin.write(request);
			// CRITICAL: Bun's stdin FileSink buffers — without flush the request
			// never reaches Python and the request Promise hangs forever.
			this.process!.stdin.flush();
		});
	}

	async analyzeBatch(inputs: NeuralFoilInput[]): Promise<NeuralFoilResult[]> {
		// Send all at once for better throughput
		return Promise.all(inputs.map((input) => this.analyze(input)));
	}

	stop(): void {
		// Invalidate the startup generation FIRST: late frames (a READY, a
		// response, the stream-end) from the old child can never mark a
		// stopped/restarted instance ready, abort the new child's start, or
		// touch the new generation's requests.
		this.generation++;
		const proc = this.process;
		this.process = null;
		// Reject an in-flight start(): concurrent start()/analyze callers
		// awaiting the latch must not hang until the startup timeout.
		this.startAbort?.(new Error("NeuralFoil bridge stopped"));
		this.startAbort = null;
		this.startPromise = null;
		proc?.stdin.end();
		proc?.kill();
		this.ready = false;
		this.buffer = "";
		// Reject every pending request: a stopped bridge must never leave an
		// analyze() caller hanging until the 15s timeout (the socket client's
		// stop already drains its queue; the subprocess must too).
		const pending = this.pendingRequests;
		this.pendingRequests = new Map();
		for (const [, entry] of pending) {
			entry.reject(new Error("NeuralFoil bridge stopped"));
		}
	}
}

const PYTHON_SUBPROCESS_SERVER = `
import sys
import json
import math
import numpy as np

# Suppress warnings
import warnings
warnings.filterwarnings('ignore')

import neuralfoil as nf

def sanitize(value):
    """Non-finite numbers -> None. json.dumps would emit NaN/Infinity barewords,
    which are NOT strict JSON and break the TS side's JSON.parse (whole-request
    loss -> 15s timeout -> silent analytical fallback). None round-trips as null."""
    if isinstance(value, np.ndarray):
        value = value.tolist()
    if isinstance(value, (list, tuple)):
        return [sanitize(v) for v in value]
    if isinstance(value, (float, int)):
        f = float(value)
        return f if math.isfinite(f) else None
    return value

def convert_result(result):
    """Convert numpy types to native Python types, non-finite -> None"""
    converted = {}
    for k, v in result.items():
        if isinstance(v, np.ndarray):
            if v.size == 1:
                converted[k] = float(v.flat[0])
            else:
                converted[k] = v.tolist()
        elif isinstance(v, (np.floating, np.integer)):
            converted[k] = float(v)
        else:
            converted[k] = v
    return {k: sanitize(v) for k, v in converted.items()}

def strip_incompressible_mach(request):
    """Mach 0 / 0.0 / absent is the incompressible default: never pass it to
    the model and never warn about it."""
    if request.get('mach') in (None, 0):
        return {k: v for k, v in request.items() if k != 'mach'}, False
    return request, True

def call_neuralfoil(request):
    """Call nf.get_aero_from_kulfan_parameters with graceful Mach handling.
    Nonzero Mach that the installed model rejects (0.3.x has no compressibility)
    is retried without it, surfacing ONE truthful note. Returns
    (result, note_or_None)."""
    request, nonzero_mach = strip_incompressible_mach(request)
    try:
        return nf.get_aero_from_kulfan_parameters(**request), None
    except TypeError as e:
        if nonzero_mach and 'mach' in str(e) and 'mach' in request:
            request = {k: v for k, v in request.items() if k != 'mach'}
            return nf.get_aero_from_kulfan_parameters(**request), (
                'mach dropped: installed neuralfoil does not support compressibility'
            )
        raise

# Signal ready
print("READY", flush=True)

# Process requests
for line in sys.stdin:
    try:
        request = json.loads(line.strip())
        req_id = request.pop('id', 0)

        # alpha/Re arrive as JSON scalars or lists; aerosandbox needs numpy
        # (a raw Python list breaks its trig: "can't multiply sequence by float").
        if 'alpha' in request:
            request['alpha'] = np.array(request['alpha'], dtype=float)
        if isinstance(request.get('Re'), list):
            request['Re'] = np.array(request['Re'], dtype=float)

        result, mach_note = call_neuralfoil(request)
        response = {'id': req_id, 'result': convert_result(result)}
        if mach_note:
            response['note'] = mach_note
        
    except Exception as e:
        response = {'id': req_id, 'error': str(e)}
    
    print(json.dumps(response), flush=True)
`;

// ============================================================================
// Option 3: Shared Memory for Large Batches (Zero-copy - best for >1000 points)
// ============================================================================

// This would use mmap/SharedArrayBuffer for zero-copy data transfer
// More complex to implement but fastest for large batch analyses

// ============================================================================
// Singleton instance for easy use
// ============================================================================

let _instance: NeuralFoilSubprocess | null = null;
/** Single-flight latch for the singleton's startup: concurrent getNeuralFoil()
 *  callers share ONE instance creation + start, not N spawned children. */
let _instancePromise: Promise<NeuralFoilSubprocess> | null = null;
/** The instance currently starting — so shutdownNeuralFoil() can stop it (and
 *  reject its callers) even before it is installed as _instance. */
let _startingInstance: NeuralFoilSubprocess | null = null;
/** Test seam: constructs the singleton instance. */
let _instanceFactory: () => NeuralFoilSubprocess = () => new NeuralFoilSubprocess();

export async function getNeuralFoil(): Promise<NeuralFoilSubprocess> {
	if (_instance) return _instance;
	if (!_instancePromise) {
		const starting = (async (): Promise<NeuralFoilSubprocess> => {
			const instance = _instanceFactory();
			_startingInstance = instance;
			try {
				await instance.start();
			} catch (error) {
				// No child leaks from a failed startup, and the latch clears
				// (finally) so the next call retries with a fresh instance.
				instance.stop();
				throw error;
			} finally {
				if (_startingInstance === instance) _startingInstance = null;
			}
			// A concurrent shutdown stopped _startingInstance, so a start that
			// survives to here still owns the latch — install it.
			_instance = instance;
			return instance;
		})();
		const wrapper = starting.finally(() => {
			// Clear on success AND failure (retry) — but never clear a latch
			// installed by a NEWER call.
			if (_instancePromise === wrapper) _instancePromise = null;
		});
		_instancePromise = wrapper;
		return wrapper;
	}
	return _instancePromise;
}

export async function analyzeAirfoil(
	input: NeuralFoilInput,
): Promise<NeuralFoilResult> {
	const nf = await getNeuralFoil();
	return nf.analyze(input);
}

/**
 * Idempotent bridge shutdown. Stops the in-flight startup instance AND the
 * installed one; clears the singleton (and its latch) BEFORE stopping, so a
 * concurrent getNeuralFoil() starts a fresh instance instead of racing the
 * teardown; stop() then rejects every pending request. Safe before any start,
 * after a failed start (the broken instance is cleared too), and on repeated
 * calls. Driven by the TUI's shutdown coordinator — this module must NEVER
 * register terminal-signal handlers or call process.exit() (the old module-
 * level SIGINT/SIGTERM handlers preempted the TUI's graceful shutdown with a
 * raw exit the moment the analysis router imported this module).
 */
export function shutdownNeuralFoil(): void {
	const starting = _startingInstance;
	_startingInstance = null;
	starting?.stop();
	const instance = _instance;
	_instance = null;
	_instancePromise = null;
	instance?.stop();
}

/** Test seam: replace the singleton (shutdown-lifecycle tests only). */
export function setNeuralFoilInstanceForTests(
	instance: NeuralFoilSubprocess | null,
): void {
	_instance = instance;
	_instancePromise = null;
}

/** Test seam: replace the instance factory (start-race tests only). */
export function setNeuralFoilInstanceFactoryForTests(
	factory: (() => NeuralFoilSubprocess) | null,
): void {
	_instanceFactory = factory ?? (() => new NeuralFoilSubprocess());
	_instance = null;
	_instancePromise = null;
}

// Last-resort net for UNEXPECTED exits only (synchronous): a hard crash or a
// process.exit elsewhere must not leave the python child behind. The TUI's
// coordinator normally runs shutdownNeuralFoil() as part of its cleanup. This
// is an exit hook ONLY — it owns no terminal signals.
process.on("exit", () => shutdownNeuralFoil());
