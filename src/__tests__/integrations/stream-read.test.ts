/**
 * Observation 5 — async probe stdout/stderr readers must survive stream
 * rejection during timeout/kill: no unhandled promise, still reaped.
 *
 * `readStreamTextSafe` is the single reader for the dependency + docker
 * probes and the MCP probe's stderr tail.
 */
import { describe, expect, test } from "bun:test";
import { readStreamTextSafe } from "../../core/streams";

describe("readStreamTextSafe", () => {
	test("a stream that rejects resolves '' without an unhandled rejection", async () => {
		const rejector = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.error(new Error("pipe closed during kill"));
			},
		});
		const out = await readStreamTextSafe(rejector);
		expect(out).toBe("");
	});

	test("a null stream yields ''", async () => {
		expect(await readStreamTextSafe(null)).toBe("");
	});

	test("collects content up to the byte bound and stops", async () => {
		let count = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (count++ < 20) {
					controller.enqueue(new TextEncoder().encode(count % 2 ? "a".repeat(100) : "b".repeat(100)));
				} else {
					controller.close();
				}
			},
		});
		const out = await readStreamTextSafe(stream, 500);
		expect(out.length).toBe(500);
		expect(out[0]).toBe("a");
	});

	test("a stream that never closes returns once the bound is reached (bounded tail)", async () => {
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new TextEncoder().encode("x".repeat(100)));
			},
		});
		const out = await readStreamTextSafe(endless, 400);
		expect(out.length).toBe(400);
		expect(out).toBe("x".repeat(400));
	});

	test("partial data followed by a rejection keeps the already-decoded chunks", async () => {
		const encoder = new TextEncoder();
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("partial"));
			},
			pull(controller) {
				controller.error(new Error("pipe closed during kill"));
			},
		});
		const out = await readStreamTextSafe(stream);
		expect(out).toBe("partial");
	});

	test("flushes the TextDecoder tail at end of stream (incomplete multibyte → replacement)", async () => {
		const euro = new TextEncoder().encode("€"); // 3 bytes
		let i = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (i < euro.length - 1) controller.enqueue(euro.subarray(i, ++i));
				else controller.close();
			},
		});
		const out = await readStreamTextSafe(stream);
		// The final byte never arrives; the decoder's flush yields U+FFFD.
		expect(out).toBe("\uFFFD");
	});

	test("a completed multibyte char split across the final chunks survives", async () => {
		const euro = new TextEncoder().encode("€");
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(euro);
				controller.close();
			},
		});
		const out = await readStreamTextSafe(stream);
		expect(out).toBe("€");
	});

	test("the byte bound counts bytes, not chars — a split multibyte at the bound flushes the tail", async () => {
		// Two chunks of the 3-byte "€" consume 2 bytes; the bound (2) is hit
		// mid-sequence, so the flush emits the replacement char.
		const euro = new TextEncoder().encode("€");
		let i = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (i < 2) controller.enqueue(euro.subarray(i, ++i));
				else controller.enqueue(new TextEncoder().encode("x"));
			},
		});
		const out = await readStreamTextSafe(stream, 2);
		expect(out).toBe("\uFFFD");
	});

	test("cancels the reader at the byte bound; a rejecting cancel is not an unhandled rejection", async () => {
		let cancelled = 0;
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new TextEncoder().encode("x".repeat(100)));
			},
			cancel() {
				cancelled++;
				throw new Error("cancel failed");
			},
		});
		const out = await readStreamTextSafe(endless, 400);
		expect(out).toBe("x".repeat(400));
		expect(cancelled).toBe(1);
	});
});