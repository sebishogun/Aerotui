/** ABI1 receipt data only. A receipt never proves helper exit or stream EOF. */
const FRAME_BYTES = 1024;
const STREAM_BYTES = 4096;
const MAX_REAPED = 0xffff_ffff;
const MAX_PID = 0x7fff_ffff;
const REASONS = [
	"exit", "stop", "timeout", "inactivity", "input", "output-limit",
	"protocol", "exec", "transport", "resource",
] as const;
export type SupervisorReason = typeof REASONS[number];

export type SupervisorReady = Readonly<{ abi: 1; event: "ready" }>;
export type SupervisorStarted = Readonly<{ abi: 1; event: "started"; pid: number }>;
export type SupervisorSettled = Readonly<{
	abi: 1; event: "settled"; reason: SupervisorReason;
	exitCode: number | null; signal: number | null; reaped: number;
	stdoutBytes: number; stderrBytes: number; quiescent: true; drained: boolean;
}>;
export type SupervisorCleanupFailed = Readonly<{
	abi: 1; event: "cleanup-failed"; reason: SupervisorReason;
	reaped: number; remainingDirect: number | null; quiescent: false;
}>;
export type TerminalReceipt = SupervisorSettled | SupervisorCleanupFailed;
export type SupervisorReceipt = SupervisorReady | SupervisorStarted | TerminalReceipt;

export class SupervisorProtocolError extends Error {
	constructor(message: string) {
		super(`Supervisor receipt protocol: ${message}`);
		this.name = "SupervisorProtocolError";
	}
}

const KEYS = {
	ready: ["abi", "event"],
	started: ["abi", "event", "pid"],
	settled: ["abi", "event", "reason", "exitCode", "signal", "reaped",
		"stdoutBytes", "stderrBytes", "quiescent", "drained"],
	"cleanup-failed": ["abi", "event", "reason", "reaped", "remainingDirect", "quiescent"],
} as const;

function integer(value: unknown, minimum: number, maximum: number): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

/** One reusable frame buffer; at most three valid receipts per helper job. */
export class SupervisorReceiptDecoder {
	private readonly frame = new Uint8Array(FRAME_BYTES);
	private readonly textDecoder = new TextDecoder("utf-8", { fatal: true });
	private frameLength = 0;
	private totalBytes = 0;
	private ready = false;
	private started = false;
	private terminal: TerminalReceipt | null = null;
	private finished = false;
	private pushing = false;
	private failed = false;
	private failure: unknown;

	constructor(private readonly onReceipt?: (receipt: SupervisorReceipt) => void) {}

	private reject(message: string): never {
		const error = new SupervisorProtocolError(message);
		this.failed = true;
		this.failure = error;
		throw error;
	}

	push(bytes: Uint8Array): void {
		if (this.failed) throw this.failure;
		if (this.pushing) this.reject("reentrant push");
		this.pushing = true;
		try {
			if (this.finished) this.reject("stream is already finished");
			if (bytes.byteLength > STREAM_BYTES - this.totalBytes) this.reject("stream exceeds 4096 bytes");
			this.totalBytes += bytes.byteLength;
			for (let index = 0; index < bytes.byteLength; index++) {
				if (this.terminal) this.reject("bytes follow a terminal receipt");
				const byte = bytes[index];
				if (byte === 10) {
					if (this.frameLength === 0) this.reject("blank JSON frame");
					const receipt = this.parseFrame();
					this.frameLength = 0;
					this.onReceipt?.(receipt);
					if (this.failed) throw this.failure;
				} else {
					if (byte < 32 || byte > 126) this.reject("frame must contain canonical ASCII JSON");
					// Reserve the final byte of the limit for the required LF.
					if (this.frameLength >= FRAME_BYTES - 1) this.reject("frame exceeds 1024 bytes including LF");
					this.frame[this.frameLength++] = byte;
				}
			}
		} catch (error) {
			if (!this.failed) { this.failed = true; this.failure = error; }
			throw this.failure;
		} finally {
			this.pushing = false;
		}
	}

	finish(): TerminalReceipt {
		if (this.failed) throw this.failure;
		if (this.pushing) this.reject("reentrant finish");
		if (this.finished) return this.terminal!;
		if (this.frameLength !== 0) this.reject("incomplete final JSON frame");
		if (!this.terminal) this.reject("missing terminal receipt");
		this.finished = true;
		return this.terminal;
	}

	private parseFrame(): SupervisorReceipt {
		const text = this.textDecoder.decode(this.frame.subarray(0, this.frameLength));
		let parsed: unknown;
		try { parsed = JSON.parse(text); }
		catch { this.reject("invalid JSON frame"); }
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			this.reject("JSON frame must be an object");
		}
		const value = parsed as Record<string, unknown>;
		if (value.abi !== 1) this.reject("unknown ABI version");
		if (value.event !== "ready" && value.event !== "started"
			&& value.event !== "settled" && value.event !== "cleanup-failed") {
			this.reject("unknown receipt event");
		}
		const expected = KEYS[value.event];
		const keys = Object.keys(value);
		if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])
			|| JSON.stringify(value) !== text) {
			this.reject("noncanonical JSON keys, order or spelling");
		}
		if (value.event === "ready") {
			if (this.ready || this.started) this.reject("duplicate or out-of-order ready");
			this.ready = true;
		} else if (value.event === "started") {
			if (!this.ready || this.started) this.reject("out-of-order started");
			if (!integer(value.pid, 1, MAX_PID)) this.reject("invalid child PID");
			this.started = true;
		} else {
			if (typeof value.reason !== "string" || !(REASONS as readonly string[]).includes(value.reason)) {
				this.reject("unknown terminal reason");
			}
			if (!integer(value.reaped, 0, MAX_REAPED)) this.reject("invalid reaped count");
			if (value.event === "cleanup-failed") {
				if (!this.ready) this.reject("cleanup failure before registration was possible");
				if (value.quiescent !== false
					|| (value.remainingDirect !== null && !integer(value.remainingDirect, 0, MAX_PID))) {
					this.reject("invalid cleanup-failure fields");
				}
			} else {
				this.validateSettled(value);
			}
			this.terminal = Object.freeze(value) as unknown as TerminalReceipt;
			return this.terminal;
		}
		return Object.freeze(value) as unknown as SupervisorReceipt;
	}

	private validateSettled(value: Record<string, unknown>): void {
		if ((value.exitCode !== null && !integer(value.exitCode, 0, 255))
			|| (value.signal !== null && !integer(value.signal, 1, 64))
			|| (value.exitCode !== null && value.signal !== null)) {
			this.reject("invalid root wait status");
		}
		if (!integer(value.stdoutBytes, 0, Number.MAX_SAFE_INTEGER)
			|| !integer(value.stderrBytes, 0, Number.MAX_SAFE_INTEGER)
			|| value.quiescent !== true || typeof value.drained !== "boolean"
			|| (!value.drained && value.reason !== "transport")) {
			this.reject("invalid settlement byte/quiescence/drainage fields");
		}
		const rootStatus = value.exitCode !== null || value.signal !== null;
		if (this.started) {
			if (!rootStatus || value.reaped === 0) this.reject("started child has no reaped root status");
			return;
		}
		if (rootStatus) {
			if (!this.ready || value.reason !== "exec" || value.reaped === 0) {
				this.reject("root exited without a started or explicit exec-failure receipt");
			}
			return;
		}
		if (value.reason === "exit" || value.reason === "exec" || value.reaped !== 0
			|| value.stdoutBytes !== 0 || value.stderrBytes !== 0 || !value.drained) {
			this.reject("invalid no-child terminal settlement");
		}
	}
}
