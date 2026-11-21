/** Bounded, continuously drained data capture. Never pauses a raw reader. */
import type { Readable } from "node:stream";
import type { TerminalReceipt } from "./native-supervisor-protocol";

const OUTPUT_LIMIT = 32 * 1024 * 1024;
const STDERR_UNITS = 65536;
const POLAR_MARKER = "Point added to stored polar";

export class SupervisorCaptureError extends Error {
	constructor(
		readonly kind: "output-limit" | "transport" | "outcome" | "consumer",
		message: string,
		cause?: unknown,
	) {
		super(message, { cause });
		this.name = "SupervisorCaptureError";
	}
}

export interface SupervisorCaptureCompletion {
	/** Resolves on helper exit, independently of stream closure. */
	exit: Promise<{ code: number | null; signal: string | null }>;
	/** Resolves only after actual receipt EOF and decoder.finish(). */
	receipt: Promise<TerminalReceipt>;
}

export interface CapturedSupervisorOutput {
	stdout: string;
	stderr: string;
	polarPoints: number;
}

export interface ProvedSupervisorSolverExit {
	readonly kind: "solver-exit";
	readonly exitCode: number;
}

export type OwnedSupervisorOutcome =
	| CapturedSupervisorOutput
	| ProvedSupervisorSolverExit
	| { readonly kind: "stopped" }
	| { readonly kind: "timeout" };

export class SupervisorOutputCapture {
	readonly drained: Promise<void>;
	private stdout = "";
	private readonly stderr = new Uint16Array(STDERR_UNITS);
	private stderrOffset = 0;
	private stderrLength = 0;
	private stdoutBytes = 0;
	private stderrBytes = 0;
	private markerSuffix = "";
	private polarPoints = 0;
	private ended = 0;
	private consumed = false;
	private consuming = false;
	private failure: SupervisorCaptureError | undefined;

	constructor(stdout: Readable, stderr: Readable, private readonly onFailure: (error: SupervisorCaptureError) => void) {
		this.drained = Promise.all([this.read(stdout, false), this.read(stderr, true)]).then(() => {});
		// The owner can install consume before or after execution without an
		// unhandled rejection escaping a failed reader in the intervening turn.
		void this.drained.catch(() => {});
	}

	stats() {
		return {
			state: this.failure ? "failed" : this.consumed ? "consumed" : this.ended === 2 ? "ready" : "capturing",
			stdoutBytes: this.stdoutBytes, stderrBytes: this.stderrBytes, polarPoints: this.polarPoints,
			retainedStdoutCodeUnits: this.stdout.length, retainedStderrCodeUnits: this.stderrLength,
		} as const;
	}

	private dropText(): void {
		this.stdout = this.markerSuffix = "";
		this.stderrLength = this.stderrOffset = 0;
	}

	private fail(error: SupervisorCaptureError): SupervisorCaptureError {
		if (this.consumed) return error; // Successful ownership transfer is terminal.
		if (!this.failure) {
			this.failure = error;
			this.dropText();
			// Failure publication must not throw into a raw data callback.
			// The first cause remains latched if STOP delivery itself fails.
			try { this.onFailure(error); } catch {}
		}
		return this.failure;
	}

	private append(text: string, stderr: boolean): void {
		if (!text) return;
		if (stderr) {
			let start = 0;
			if (text.length >= STDERR_UNITS) {
				start = text.length - STDERR_UNITS;
				this.stderrOffset = this.stderrLength = 0;
			}
			for (let i = start; i < text.length; i++) {
				this.stderr[this.stderrOffset] = text.charCodeAt(i);
				this.stderrOffset = (this.stderrOffset + 1) & (STDERR_UNITS - 1);
			}
			this.stderrLength = Math.min(STDERR_UNITS, this.stderrLength + text.length - start);
			return;
		}
		this.stdout += text;
		const scan = this.markerSuffix + text;
		let from = 0;
		for (;;) {
			const index = scan.indexOf(POLAR_MARKER, from);
			if (index === -1) break;
			this.polarPoints++;
			from = index + POLAR_MARKER.length;
		}
		this.markerSuffix = scan.slice(-(POLAR_MARKER.length - 1));
	}

	private read(source: Readable, stderr: boolean): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
			let ended = false;
			const readerFailed = (cause: unknown) => {
				reject(this.fail(new SupervisorCaptureError("transport", "Supervisor output reader failed", cause)));
			};
			const data = (chunk: unknown) => {
				if (this.consumed) return;
				if (!(chunk instanceof Uint8Array)) {
					readerFailed(new Error("Supervisor output must contain raw bytes"));
					return;
				}
				if (stderr) this.stderrBytes = Math.min(Number.MAX_SAFE_INTEGER, this.stderrBytes + chunk.byteLength);
				else this.stdoutBytes = Math.min(Number.MAX_SAFE_INTEGER, this.stdoutBytes + chunk.byteLength);
				if (this.failure) return; // Continue counting/draining, never queue or pause.
				if (this.stdoutBytes + this.stderrBytes > OUTPUT_LIMIT) {
					this.fail(new SupervisorCaptureError("output-limit", "Supervisor combined output exceeds 32MiB"));
					return;
				}
				try { this.append(decoder.decode(chunk, { stream: true }), stderr); }
				catch (cause) { readerFailed(cause); }
			};
			const end = () => {
				ended = true;
				this.ended++;
				if (!this.failure) {
					try { this.append(decoder.decode(), stderr); }
					catch (cause) { readerFailed(cause); }
				}
				resolve();
			};
			const close = () => {
				source.off("data", data);
				source.off("error", readerFailed);
				source.off("end", end);
				if (!ended) readerFailed(new Error("Supervisor output closed without actual EOF"));
			};
			source.on("data", data);
			source.on("error", readerFailed);
			source.once("end", end);
			source.once("close", close);
			if (source.readableEnded || source.destroyed || source.readableEncoding) {
				readerFailed(new Error("Supervisor output reader was not installed before data/EOF"));
			}
		});
	}

	private stderrText(): string {
		let result = "";
		let position = (this.stderrOffset - this.stderrLength + STDERR_UNITS) & (STDERR_UNITS - 1);
		let remaining = this.stderrLength;
		while (remaining) {
			const count = Math.min(8192, remaining, STDERR_UNITS - position);
			result += String.fromCharCode(...this.stderr.subarray(position, position + count));
			position = (position + count) & (STDERR_UNITS - 1);
			remaining -= count;
		}
		return result;
	}

	consume(
		proof: SupervisorCaptureCompletion, consumerReady: Promise<void> = Promise.resolve(), consumerTimeoutMs = 5000,
	): Promise<CapturedSupervisorOutput> {
		return this.consumeCompletion(false, proof, consumerReady, consumerTimeoutMs);
	}

	/** A proved nonzero exit, STOP, or timeout authorizes cleanup, not output transfer. */
	consumeOwned(proof: SupervisorCaptureCompletion): Promise<OwnedSupervisorOutcome> {
		return this.consumeCompletion(true, proof, Promise.resolve(), 5000);
	}

	private consumeCompletion(
		allowOwnedOutcome: false, proof: SupervisorCaptureCompletion, consumerReady: Promise<void>, consumerTimeoutMs: number,
	): Promise<CapturedSupervisorOutput>;
	private consumeCompletion(
		allowOwnedOutcome: true, proof: SupervisorCaptureCompletion, consumerReady: Promise<void>, consumerTimeoutMs: number,
	): Promise<OwnedSupervisorOutcome>;
	private async consumeCompletion(
		allowOwnedOutcome: boolean, proof: SupervisorCaptureCompletion, consumerReady: Promise<void>, consumerTimeoutMs: number,
	): Promise<OwnedSupervisorOutcome> {
		if (this.consuming) {
			// Rejected duplicate inputs are observed, but cannot mutate the
			// legitimate consumer or a result already transferred to its owner.
			void proof.exit.catch(() => {});
			void proof.receipt.catch(() => {});
			void consumerReady.catch(() => {});
			throw new Error("Supervisor output was already consumed or consumption is pending");
		}
		this.consuming = true;
		const completion = Promise.all([this.drained, proof.exit, proof.receipt]);
		void completion.catch(() => {});
		const permission = consumerReady.catch(cause => {
			throw this.fail(new SupervisorCaptureError("consumer", "Supervisor output consumer rejected", cause));
		});
		void permission.catch(() => {});
		if (!Number.isSafeInteger(consumerTimeoutMs) || consumerTimeoutMs <= 0 || consumerTimeoutMs > 5000) {
			throw this.fail(new SupervisorCaptureError("consumer", "Consumer deadline must be within 1–5000ms"));
		}
		try {
			const [, exit, terminal] = await completion;
			if (this.failure) throw this.failure;
			if (exit.code !== 0 || exit.signal !== null || terminal.event !== "settled"
				|| !terminal.quiescent || !terminal.drained) {
				throw this.fail(new SupervisorCaptureError("outcome", "Supervisor outcome cannot publish successful output"));
			}
			const code = terminal.exitCode;
			const provedInterruption = allowOwnedOutcome && (terminal.reason === "stop" || terminal.reason === "timeout");
			const solverExit = terminal.reason === "exit" && terminal.signal === null;
			const provedNonzero = allowOwnedOutcome && solverExit && code !== null && Number.isInteger(code) && code >= 1 && code <= 255;
			if (!provedInterruption && !provedNonzero && !(solverExit && code === 0)) {
				throw this.fail(new SupervisorCaptureError("outcome", "Supervisor outcome cannot publish successful output"));
			}
			if (terminal.stdoutBytes !== this.stdoutBytes || terminal.stderrBytes !== this.stderrBytes) {
				throw this.fail(new SupervisorCaptureError("transport", "Supervisor output byte counts do not match receipt"));
			}
			if (provedInterruption || provedNonzero) {
				this.dropText();
				this.consumed = true;
				if (provedNonzero) return { kind: "solver-exit", exitCode: code };
				return { kind: terminal.reason === "timeout" ? "timeout" : "stopped" };
			}
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([permission, new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(this.fail(new SupervisorCaptureError("consumer",
						"Supervisor output consumer deadline exceeded"))), consumerTimeoutMs);
				})]);
			} finally { if (timer) clearTimeout(timer); }
			if (this.failure) throw this.failure;
			const result = { stdout: this.stdout.replace(/\r\n?/g, "\n"),
				stderr: this.stderrText().replace(/\r\n?/g, "\n"), polarPoints: this.polarPoints };
			this.dropText();
			this.consumed = true;
			return result;
		} catch (cause) {
			throw this.failure ?? this.fail(new SupervisorCaptureError("transport", "Supervisor output proof failed", cause));
		}
	}
}
