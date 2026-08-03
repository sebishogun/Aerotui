/**
 * NeuralFoil Python Bridge
 *
 * Multiple methods to call Python NeuralFoil from TypeScript:
 * 1. Unix Domain Socket (fastest IPC) - ~0.5-1ms overhead
 * 2. Persistent subprocess with stdin/stdout - ~1-2ms overhead
 *
 * Both keep Python warm so no startup penalty after first call.
 */

import { existsSync, unlinkSync } from "fs";
import { tmpdir } from "node:os";
import { join, resolve } from "path";
import { type Subprocess, spawn } from "bun";
import { pythonExecutable } from "../../core/paths";
import { neuralFoilPython } from "../../integrations/neuralfoil/installer";

// OS temp dir (not hard-coded /tmp) so the bridge works on macOS/Windows too.
const SOCKET_PATH = join(tmpdir(), "aerotui-neuralfoil.sock");
// Max wait for the Python server to become ready. Generous for a warm start
// (`aerotui neuralfoil install` pre-compiles the heavy aerosandbox import); if
// it's exceeded the analysis degrades to the analytical engine, never hangs.
const STARTUP_TIMEOUT_MS = 20000;
// Per-request ceiling. A warm NeuralFoil call is ~2ms (a whole vectorised polar
// is one request); this only fires if the child wedges, so the caller falls back.
const REQUEST_TIMEOUT_MS = 15000;
// Prefer the managed venv (where `aerotui neuralfoil install` puts the real ML
// engine); fall back to a system python that may have neuralfoil on PATH.
const PYTHON = (): string => neuralFoilPython() ?? pythonExecutable();
const SERVER_SCRIPT = resolve(
	import.meta.dir,
	"../../../scripts/neuralfoil_server.py",
);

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
	model_size?: string;
	n_crit?: number;
}

export interface NeuralFoilResult {
	CL: number | number[];
	CD: number | number[];
	CM: number | number[];
	Top_Xtr: number | number[];
	Bot_Xtr: number | number[];
	analysis_confidence: number | number[];
}

/**
 * Unix Domain Socket client for NeuralFoil
 * Lowest latency IPC method on Linux (~0.5-1ms overhead)
 */
export class NeuralFoilSocketClient {
	private pythonProcess: Subprocess | null = null;
	private socket: ReturnType<typeof Bun.connect> | null = null;
	private connected = false;
	private responseBuffer = "";
	private pendingResolve: ((result: NeuralFoilResult) => void) | null = null;
	private pendingReject: ((error: Error) => void) | null = null;

	async start(): Promise<void> {
		// Bound the whole startup: if the server's `import neuralfoil` (cold .pyc
		// compile) stalls or it never says READY, an unbounded `reader.read()` would
		// FREEZE every analysis forever. Race it with a deadline, then kill + throw
		// so the caller degrades to the analytical engine instead of hanging.
		await Promise.race([
			this._doStart(),
			new Promise<never>((_, reject) => {
				setTimeout(() => {
					try {
						this.pythonProcess?.kill();
					} catch {
						/* already gone */
					}
					reject(
						new Error(
							`NeuralFoil server not ready within ${STARTUP_TIMEOUT_MS / 1000}s`,
						),
					);
				}, STARTUP_TIMEOUT_MS);
			}),
		]);
	}

	private async _doStart(): Promise<void> {
		// Clean up old socket
		if (existsSync(SOCKET_PATH)) {
			try {
				unlinkSync(SOCKET_PATH);
			} catch {
				/* stale socket file removal failed — start() will fail if path is unusable */
			}
		}

		// Start Python server
		this.pythonProcess = spawn({
			cmd: [PYTHON(), SERVER_SCRIPT, "--socket", SOCKET_PATH],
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

		while (!output.includes("READY")) {
			const { value, done } = await reader.read();
			if (done) throw new Error("Python server exited before ready");
			output += decoder.decode(value);
		}
		reader.releaseLock();

		// Connect to socket
		await this.connect();
	}

	private async connect(): Promise<void> {
		return new Promise((resolve, reject) => {
			const socket = Bun.connect({
				unix: SOCKET_PATH,
				socket: {
					open: (socket) => {
						this.socket = socket as any;
						this.connected = true;
						resolve();
					},
					data: (socket, data) => {
						this.responseBuffer += new TextDecoder().decode(data);
						this.processBuffer();
					},
					error: (socket, error) => {
						if (this.pendingReject) {
							this.pendingReject(new Error(`Socket error: ${error}`));
							this.pendingReject = null;
							this.pendingResolve = null;
						}
					},
					close: () => {
						this.connected = false;
					},
				},
			}).catch(reject);
		});
	}

	private processBuffer(): void {
		const newlineIdx = this.responseBuffer.indexOf("\n");
		if (newlineIdx === -1) return;

		const line = this.responseBuffer.slice(0, newlineIdx);
		this.responseBuffer = this.responseBuffer.slice(newlineIdx + 1);

		if (this.pendingResolve) {
			try {
				const response = JSON.parse(line);
				if (response.success) {
					this.pendingResolve(response.result);
				} else {
					this.pendingReject?.(new Error(response.error));
				}
			} catch (e) {
				this.pendingReject?.(new Error(`Invalid response: ${line}`));
			}
			this.pendingResolve = null;
			this.pendingReject = null;
		}
	}

	async analyze(input: NeuralFoilInput): Promise<NeuralFoilResult> {
		if (!this.connected) await this.start();

		return new Promise((resolve, reject) => {
			this.pendingResolve = resolve;
			this.pendingReject = reject;

			const request = `${JSON.stringify({
				...input,
				kulfan_parameters: toCstConvention(input.kulfan_parameters),
			})}\n`;
			(this.socket as any).write(request);
		});
	}

	stop(): void {
		(this.socket as any)?.end?.();
		this.pythonProcess?.kill();
		if (existsSync(SOCKET_PATH)) {
			try {
				unlinkSync(SOCKET_PATH);
			} catch {
				/* socket cleanup on stop is best-effort — leftover file cleaned on next start */
			}
		}
		this.connected = false;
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

	async start(): Promise<void> {
		this.process = spawn({
			cmd: [PYTHON(), "-u", "-c", PYTHON_SUBPROCESS_SERVER],
			stdin: "pipe",
			stdout: "pipe",
			stderr: "ignore",
		});
		// See socket client: unref so a finished CLI can exit naturally.
		this.process.unref();

		// Read responses
		this.readResponses();

		// Wait for ready signal. Short timeout, and KILL the child on failure:
		// if NeuralFoil isn't importable the server never signals ready, and a
		// surviving child process keeps the event loop alive (hanging the CLI).
		await new Promise<void>((resolve, reject) => {
			let checkReady: ReturnType<typeof setInterval>;
			const timeout = setTimeout(() => {
				clearInterval(checkReady);
				this.process?.kill();
				reject(new Error("Python NeuralFoil startup timeout"));
				// 20s (not 3s): a COLD `import neuralfoil` + its deps routinely takes
				// >3s, and router.ts latches pythonNeuralFoilAvailable=false for the
				// whole process on the first failure — so a 3s trip silently degraded
				// every later analysis to the analytical estimate.
			}, 20000);
			checkReady = setInterval(() => {
				if (this.ready) {
					clearInterval(checkReady);
					clearTimeout(timeout);
					resolve();
				}
			}, 10);
		});
	}

	private async readResponses(): Promise<void> {
		if (!this.process?.stdout) return;

		const reader = this.process.stdout.getReader();
		const decoder = new TextDecoder();

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;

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
					console.error("Failed to parse response:", line);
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
		this.process?.stdin.end();
		this.process?.kill();
		this.process = null;
		this.ready = false;
	}
}

const PYTHON_SUBPROCESS_SERVER = `
import sys
import json
import numpy as np

# Suppress warnings
import warnings
warnings.filterwarnings('ignore')

import neuralfoil as nf

def convert_result(result):
    """Convert numpy types to native Python types"""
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
    return converted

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

        result = nf.get_aero_from_kulfan_parameters(**request)
        response = {'id': req_id, 'result': convert_result(result)}
        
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

export async function getNeuralFoil(): Promise<NeuralFoilSubprocess> {
	if (!_instance) {
		_instance = new NeuralFoilSubprocess();
		await _instance.start();
	}
	return _instance;
}

export async function analyzeAirfoil(
	input: NeuralFoilInput,
): Promise<NeuralFoilResult> {
	const nf = await getNeuralFoil();
	return nf.analyze(input);
}

// Cleanup on exit
process.on("exit", () => _instance?.stop());
process.on("SIGINT", () => {
	_instance?.stop();
	process.exit();
});
process.on("SIGTERM", () => {
	_instance?.stop();
	process.exit();
});
