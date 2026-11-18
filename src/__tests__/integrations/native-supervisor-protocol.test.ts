import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";

const protocolPath = new URL("../../integrations/native-supervisor-protocol.ts", import.meta.url);
const protocol = existsSync(protocolPath)
	? await import("../../integrations/native-supervisor-protocol")
	: null;
const encoder = new TextEncoder();
const ready = { abi: 1, event: "ready" } as const;
const started = { abi: 1, event: "started", pid: 1234 } as const;
const settled = {
	abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null,
	reaped: 1, stdoutBytes: 17, stderrBytes: 0, quiescent: true, drained: true,
} as const;
const noChild = {
	...settled, reason: "stop", exitCode: null, reaped: 0, stdoutBytes: 0,
} as const;
const cleanupFailed = {
	abi: 1, event: "cleanup-failed", reason: "stop", reaped: 0,
	remainingDirect: 1, quiescent: false,
} as const;
const line = (value: unknown): Uint8Array => encoder.encode(`${JSON.stringify(value)}\n`);

function decoder(onReceipt?: (receipt: unknown) => void) {
	expect(protocol, "supervisor receipt decoder is not implemented").not.toBeNull();
	if (!protocol) throw new Error("unreachable after missing-implementation assertion");
	return new protocol.SupervisorReceiptDecoder(onReceipt);
}

function running(onReceipt?: (receipt: unknown) => void) {
	const stream = decoder(onReceipt);
	stream.push(line(ready));
	stream.push(line(started));
	return stream;
}

function captureFailure(operation: () => unknown): unknown {
	try { operation(); } catch (error) { return error; }
	throw new Error("Expected operation to reject");
}

describe("native supervisor ABI1 receipt codec (not process settlement)", () => {
	test("accepts one running transcript and freezes callback/terminal records", () => {
		const receipts: unknown[] = [];
		const stream = running(receipt => receipts.push(receipt));
		stream.push(line(settled));
		const terminal = stream.finish();
		expect(terminal).toEqual(settled);
		expect(receipts).toEqual([ready, started, settled]);
		expect(receipts.every(Object.isFrozen)).toBe(true);
		expect(stream.finish()).toBe(terminal);
	});

	test("handles byte-fragmented and coalesced records identically", () => {
		const bytes = encoder.encode([ready, started, settled].map(value => JSON.stringify(value)).join("\n") + "\n");
		const fragmented = decoder();
		for (let index = 0; index < bytes.length; index++) fragmented.push(bytes.subarray(index, index + 1));
		const coalesced = decoder();
		coalesced.push(bytes);
		expect(fragmented.finish()).toEqual(coalesced.finish());
	});

	test("owns incomplete frame bytes before the caller reuses its input buffer", () => {
		const stream = decoder();
		const bytes = line(ready);
		const first = bytes.slice(0, 11);
		stream.push(first);
		first.fill(0);
		stream.push(bytes.subarray(11));
		stream.push(line(noChild));
		expect(stream.finish()).toEqual(noChild);
	});

	test("accepts proved no-child cancellation before ready without invented started", () => {
		const stream = decoder();
		stream.push(line(noChild));
		expect(stream.finish()).toEqual(noChild);
	});

	test("accepts no-child failure after ready", () => {
		const stream = decoder();
		stream.push(line(ready));
		stream.push(line({ ...noChild, reason: "input" }));
		expect(stream.finish()).toMatchObject({ reason: "input", reaped: 0 });
	});

	test("accepts explicit exec failure without a started event", () => {
		const stream = decoder();
		stream.push(line(ready));
		stream.push(line({ ...settled, reason: "exec", exitCode: 127, stdoutBytes: 0 }));
		expect(stream.finish()).toMatchObject({ reason: "exec", exitCode: 127 });
	});

	test("preserves nonzero root exit and signal termination as protocol data", () => {
		for (const status of [{ exitCode: 7, signal: null }, { exitCode: null, signal: 15 }]) {
			const stream = running();
			stream.push(line({ ...settled, ...status }));
			expect(stream.finish()).toMatchObject(status);
		}
	});

	test("accepts cleanup failure without implying that the live owner exited", () => {
		const stream = running();
		stream.push(line(cleanupFailed));
		expect(stream.finish()).toEqual(cleanupFailed);
	});

	test("allows unknown remaining-child count on failed discovery, never inventing zero", () => {
		const stream = running();
		stream.push(line({ ...cleanupFailed, remainingDirect: null }));
		expect(stream.finish()).toMatchObject({ remainingDirect: null, quiescent: false });
	});

	test("represents quiescence separately from failed output drainage", () => {
		const stream = running();
		stream.push(line({ ...settled, reason: "transport", drained: false }));
		expect(stream.finish()).toMatchObject({ quiescent: true, drained: false });
	});

	for (const [name, transcript] of [
		["empty", []],
		["ready only", [ready]],
		["started without terminal", [ready, started]],
	] as const) {
		test(`rejects EOF with ${name} transcript`, () => {
			const stream = decoder();
			for (const receipt of transcript) stream.push(line(receipt));
			expect(() => stream.finish()).toThrow(/terminal/i);
		});
	}

	test("rejects a truncated final record rather than supplying a completion token", () => {
		const stream = running();
		const frame = line(settled);
		stream.push(frame.subarray(0, frame.length - 1));
		expect(() => stream.finish()).toThrow(/incomplete/i);
	});

	test("rejects bytes following a terminal record even in the same chunk", () => {
		const stream = running();
		expect(() => stream.push(encoder.encode(JSON.stringify(settled) + "\n{}\n"))).toThrow(/terminal/i);
	});

	test("rejects pushes after successful finish", () => {
		const stream = decoder();
		stream.push(line(noChild));
		stream.finish();
		expect(() => stream.push(line(ready))).toThrow(/finished/i);
	});

	for (const [name, prefix, receipt] of [
		["started before ready", [], started],
		["duplicate ready", [ready], ready],
		["duplicate started", [ready, started], started],
		["exit before ready", [], settled],
		["exit without started", [ready], settled],
		["cleanup failure before a child could exist", [], cleanupFailed],
	] as const) {
		test(`rejects state violation: ${name}`, () => {
			const stream = decoder();
			for (const item of prefix) stream.push(line(item));
			expect(() => stream.push(line(receipt))).toThrow();
		});
	}

	for (const [name, receipt] of [
		["wrong ABI", { ...ready, abi: 2 }],
		["unknown event", { ...ready, event: "success" }],
		["extra keys", { ...ready, trusted: true }],
		["PID zero", { ...started, pid: 0 }],
		["PID fraction", { ...started, pid: 1.5 }],
		["PID overflow", { ...started, pid: 2147483648 }],
		["PID string", { ...started, pid: "1234" }],
		["unknown reason", { ...settled, reason: "fallback" }],
		["root status absent", { ...settled, exitCode: null }],
		["two root statuses", { ...settled, signal: 9 }],
		["exit status overflow", { ...settled, exitCode: 256 }],
		["signal overflow", { ...settled, exitCode: null, signal: 65 }],
		["fractional count", { ...settled, reaped: .5 }],
		["negative byte count", { ...settled, stdoutBytes: -1 }],
		["unsafe byte count", { ...settled, stderrBytes: 9007199254740992 }],
		["reaped saturation overflow", { ...settled, reaped: 4294967296 }],
		["false quiescence", { ...settled, quiescent: false }],
		["invalid drainage reason", { ...settled, drained: false }],
		["cleanup failure claiming quiescence", { ...cleanupFailed, quiescent: true }],
		["negative remaining count", { ...cleanupFailed, remainingDirect: -1 }],
	] as const) {
		test(`rejects invalid field: ${name}`, () => {
			const stream = "reaped" in receipt ? running() : decoder();
			if ("pid" in receipt) stream.push(line(ready));
			expect(() => stream.push(line(receipt))).toThrow();
		});
	}

	test("rejects an apparent no-child transcript with reaped/output side effects", () => {
		for (const change of [{ reaped: 1 }, { stdoutBytes: 1 }, { stderrBytes: 1 }]) {
			const stream = decoder();
			expect(() => stream.push(line({ ...noChild, ...change }))).toThrow();
		}
	});

	for (const [name, raw] of [
		["blank", "\n"],
		["CRLF", JSON.stringify(ready) + "\r\n"],
		["NUL", "\0\n"],
		["non-ASCII", "é\n"],
		["array", "[]\n"],
		["null", "null\n"],
		["invalid JSON", "{\n"],
		["duplicate keys", '{"abi":1,"abi":1,"event":"ready"}\n'],
		["wrong key order", '{"event":"ready","abi":1}\n'],
		["noncanonical whitespace", '{"abi": 1,"event":"ready"}\n'],
		["escaped key text", '{"abi":1,"event":"rea\\u0064y"}\n'],
	] as const) {
		test(`rejects noncanonical frame: ${name}`, () => {
			const stream = decoder();
			expect(() => stream.push(encoder.encode(raw))).toThrow();
		});
	}

	test("frame budget includes the newline and rejects before unbounded buffering", () => {
		const atLimit = decoder(), aboveLimit = decoder();
		expect(() => atLimit.push(encoder.encode("x".repeat(1023) + "\n"))).toThrow(/JSON/i);
		expect(() => aboveLimit.push(encoder.encode("x".repeat(1024) + "\n"))).toThrow(/1024/);
	});

	test("stream budget rejects an oversized chunk before decoding any frames", () => {
		const receipts: unknown[] = [];
		const stream = decoder(receipt => receipts.push(receipt));
		expect(() => stream.push(new Uint8Array(4097))).toThrow(/4096/);
		expect(receipts).toEqual([]);
	});

	test("first malformed frame poisons all subsequent reads with the same error", () => {
		const stream = decoder();
		const first = captureFailure(() => stream.push(encoder.encode("{}\n")));
		expect(captureFailure(() => stream.push(line(noChild)))).toBe(first);
		expect(captureFailure(() => stream.finish())).toBe(first);
	});

	test("a consumer failure cannot be turned into a valid terminal transcript", () => {
		const reason = new Error("consumer failed");
		const stream = decoder(() => { throw reason; });
		expect(captureFailure(() => stream.push(line(ready)))).toBe(reason);
		expect(captureFailure(() => stream.finish())).toBe(reason);
	});

	test("a caught reentrant push poisons the outer coalesced push before later callbacks", () => {
		const receipts: unknown[] = [];
		let first: unknown;
		const stream = decoder(receipt => {
			receipts.push(receipt);
			if (receipts.length === 1) first = captureFailure(() => stream.push(encoder.encode("{}\n")));
		});
		const transcript = encoder.encode([ready, started, settled].map(value => JSON.stringify(value)).join("\n") + "\n");
		expect(captureFailure(() => stream.push(transcript))).toBe(first);
		expect(receipts).toEqual([ready]);
		expect(captureFailure(() => stream.finish())).toBe(first);
	});

	test("a callback cannot finish the decoder while its push is active", () => {
		let first: unknown;
		const stream = decoder(() => { first = captureFailure(() => stream.finish()); });
		expect(captureFailure(() => stream.push(line(noChild)))).toBe(first);
		expect(captureFailure(() => stream.finish())).toBe(first);
	});
});
