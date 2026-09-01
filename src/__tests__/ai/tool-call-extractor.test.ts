/**
 * F5 — incremental tool-call extraction from a Claude Code stream.
 *
 * The old per-chunk `extractToolCalls(buffer)` re-scanned and re-copied the
 * ENTIRE accumulated reply on every chunk (O(n²) — a 100KB reply in 1000
 * chunks scans ~50MB), and a tool call split across chunk boundaries was
 * silently dropped. The incremental extractor must:
 *
 * - scan only NEW bytes per chunk (asserted via a byte-count bound),
 * - preserve calls split across chunk boundaries (including mid-marker),
 * - dedupe (each call emitted exactly once),
 * - flush any final data once at stream end,
 * - retain only a bounded tail (marker-length slack), not the whole reply.
 */
import { describe, expect, test } from "bun:test";
import { ToolCallExtractor } from "../../integrations/ai-cli/tool-call-extractor";

const MARKER_LEN = '{"tool_use":'.length;

const SAMPLE_CALL =
	'{"tool_use": {"id":"tc-42","name":"analyze_airfoil","input":{"airfoil":"NACA 2412","alpha":5,"Re":1000000}}}';

describe("ToolCallExtractor", () => {
	test("a complete call in one chunk is returned exactly once", () => {
		const ex = new ToolCallExtractor();
		const out = ex.push(`some prose ${SAMPLE_CALL} trailing text`);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ id: "tc-42", name: "analyze_airfoil" });
		expect(out[0].parameters).toEqual({ airfoil: "NACA 2412", alpha: 5, Re: 1000000 });
		expect(ex.flush()).toEqual([]);
	});

	test("a call split at EVERY byte boundary survives (split-frame)", () => {
		const payload = `text ${SAMPLE_CALL} more text`;
		for (let i = 1; i < payload.length - 1; i++) {
			const ex = new ToolCallExtractor();
			const first = ex.push(payload.slice(0, i));
			const second = ex.push(payload.slice(i));
			expect([...first, ...second], `split at ${i}`).toHaveLength(1);
			expect([...first, ...second][0]?.id).toBe("tc-42");
		}
	});

	test("a marker split across chunks is still found", () => {
		const ex = new ToolCallExtractor();
		const head = 'prose {"tool_';
		const tail = `use": {"id":"t2","name":"edit","input":{"path":"a.dat"}}} done`;
		expect(ex.push(head)).toEqual([]);
		const out = ex.push(tail);
		expect(out).toHaveLength(1);
		expect(out[0].id).toBe("t2");
		expect(out[0].name).toBe("edit");
	});

	test("nested braces inside parameters are balanced correctly", () => {
		const ex = new ToolCallExtractor();
		const call =
			'{"tool_use": {"id":"t3","name":"edit","input":{"path":"a","content":"{ not json } and { again }"}}}';
		const out = ex.push(call);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ path: "a", content: "{ not json } and { again }" });
	});

	test("a false marker (no object after tool_use) does not swallow a later real call", () => {
		const ex = new ToolCallExtractor();
		const out = ex.push(`{"tool_use": "string, not an object"} ${SAMPLE_CALL}`);
		expect(out).toHaveLength(1);
		expect(out[0].id).toBe("tc-42");
	});

	test("multiple calls in one stream are all emitted, in order", () => {
		const ex = new ToolCallExtractor();
		const a = '{"tool_use": {"id":"a","name":"read","input":{}}}';
		const b = '{"tool_use": {"id":"b","name":"write","input":{"x":1}}}';
		const out = ex.push(`x ${a} y ${b} z`);
		expect(out.map((c) => c.id)).toEqual(["a", "b"]);
	});

	test("dedupe: overlapping/duplicate pushes never re-emit a call", () => {
		const ex = new ToolCallExtractor();
		ex.push(SAMPLE_CALL);
		expect(ex.push(SAMPLE_CALL)).toEqual([]);
		expect(ex.push(`again ${SAMPLE_CALL}`)).toEqual([]);
		expect(ex.push("")).toEqual([]);
	});

	test("flush emits nothing already emitted, and survives a partial final call", () => {
		const ex = new ToolCallExtractor();
		ex.push(SAMPLE_CALL);
		expect(ex.flush()).toEqual([]);
		// a stream that ends mid-JSON: no crash, no fabricated call
		const partial = new ToolCallExtractor();
		partial.push('{"tool_use": {"id":"unfinished","name":"read","in');
		expect(partial.flush()).toEqual([]);
	});

	test("scan cost is LINEAR: bytes scanned ≈ input bytes, not chunks × total", () => {
		const ex = new ToolCallExtractor();
		const chunkSize = 100;
		const totalChunks = 1000;
		const totalBytes = chunkSize * totalChunks;
		// Interleave prose with tool calls so the scan actually finds things.
		const calls = Array.from({ length: 40 }, (_, i) =>
			`{"tool_use": {"id":"c${i}","name":"read","input":{"i":${i}}}} `.padEnd(120, " "),
		).join("");
		// Filler must outlast the total fed bytes, or slices turn empty and the
		// loop stalls.
		const filler = `prose ${calls} `.repeat(Math.ceil(totalBytes / 2000) + 1);
		let fed = 0;
		let emitted = 0;
		while (fed < totalBytes) {
			const piece = filler.slice(fed, fed + chunkSize);
			fed += piece.length;
			emitted += ex.push(piece).length;
		}
		// The O(n²) whole-buffer re-scan would scan ~total²/(2·chunk) bytes.
		expect(ex.bytesScanned).toBeLessThanOrEqual(totalBytes + totalChunks * (MARKER_LEN + 1));
		expect(emitted).toBeGreaterThan(0);
	});
});

describe("JSON string/escape state (structural scan)", () => {
	test("unbalanced braces inside a string never alter depth", () => {
		const ex = new ToolCallExtractor();
		const payload = '{"tool_use": {"id":"u1","name":"edit","input":{"content":"if (x) { do it"}}}';
		const out = ex.push(payload);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ content: "if (x) { do it" });
	});

	test("escaped quotes keep the string open so braces stay ignored", () => {
		const ex = new ToolCallExtractor();
		const payload = '{"tool_use": {"id":"e1","name":"edit","input":{"code":"a = \\"{\\" then"}}}';
		const out = ex.push(payload);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ code: 'a = "{" then' });
	});

	test("escaped backslashes before quotes/braces are honored", () => {
		const ex = new ToolCallExtractor();
		const payload = '{"tool_use": {"id":"b1","name":"edit","input":{"path":"C:\\\\Users\\\\{me}\\\\"}}}';
		const out = ex.push(payload);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ path: "C:\\Users\\{me}\\" });
	});

	test("string + escape state survives a chunk boundary (trailing backslash)", () => {
		const ex = new ToolCallExtractor();
		const head = '{"tool_use": {"id":"s1","name":"edit","input":{"text":"trailing \\';
		const tail = '" and {braces} then"}}}';
		expect(ex.push(head)).toEqual([]);
		const out = ex.push(tail);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ text: 'trailing " and {braces} then' });
	});

	test("every-byte-boundary split holds for string-brace content", () => {
		const payload = '{"tool_use": {"id":"sb","name":"edit","input":{"content":"if (x) { do"}}} tail';
		for (let i = 1; i < payload.length - 1; i++) {
			const ex = new ToolCallExtractor();
			const out = [...ex.push(payload.slice(0, i)), ...ex.push(payload.slice(i))];
			expect(out, `split at ${i}`).toHaveLength(1);
		}
	});

	test("unicode content with braces parses and survives every split", () => {
		const payload = '{"tool_use": {"id":"uni","name":"read","input":{"msg":"héllo {世界} 🙂 {open"}}}';
		const ex = new ToolCallExtractor();
		const out = ex.push(payload);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ msg: "héllo {世界} 🙂 {open" });
		for (let i = 1; i < payload.length - 1; i++) {
			const split = new ToolCallExtractor();
			const got = [...split.push(payload.slice(0, i)), ...split.push(payload.slice(i))];
			expect(got, `split at ${i}`).toHaveLength(1);
			expect(got[0]?.parameters).toEqual({ msg: "héllo {世界} 🙂 {open" });
		}
	});
});

describe("malformed/incomplete candidates", () => {
	test("a closed-but-malformed candidate does not poison a later valid call", () => {
		const ex = new ToolCallExtractor();
		const out = ex.push(
			'{"tool_use": {"id":"m1","name":"x","input":}} {"tool_use": {"id":"ok","name":"read","input":{}}}',
		);
		expect(out).toHaveLength(1);
		expect(out[0].id).toBe("ok");
	});

	test("an oversized/incomplete candidate is dropped so a later valid call survives", () => {
		const ex = new ToolCallExtractor({ maxCandidateBytes: 512 });
		// A corrupted stream: a candidate that opens and never closes.
		ex.push('{"tool_use": {"id":"broken","name":"edit","input":{"content":"' + "x".repeat(600) + '"');
		const out = ex.push('{"tool_use": {"id":"ok","name":"read","input":{}}}');
		expect(out).toHaveLength(1);
		expect(out[0].id).toBe("ok");
	});

	test("flush after an incomplete candidate, then reuse", () => {
		const ex = new ToolCallExtractor();
		ex.push('{"tool_use": {"id":"unfinished","name":"read","in');
		expect(ex.flush()).toEqual([]);
		const out = ex.push(SAMPLE_CALL);
		expect(out).toHaveLength(1);
		expect(out[0].id).toBe("tc-42");
	});
});

describe("copy cost (segments, join-once)", () => {
	test("a huge open candidate fed in tiny chunks: bytes scanned AND copied are linear", () => {
		const ex = new ToolCallExtractor();
		const chunkSize = 100;
		const totalChunks = 2000;
		const open = '{"tool_use": {"id":"big","name":"edit","input":{"content":"';
		const close = '"}}}"';
		ex.push(open);
		for (let i = 0; i < totalChunks; i++) ex.push("x".repeat(chunkSize));
		const out = ex.push(close);
		expect(out).toHaveLength(1);
		expect(out[0].parameters).toEqual({ content: "x".repeat(totalChunks * chunkSize) });
		const total = open.length + chunkSize * totalChunks + close.length;
		// A per-push re-copy of the growing candidate would copy ~n²/2 bytes
		// (2000 pushes × avg 100k candidate ≈ 10⁸). Segment retention joins once.
		expect(ex.bytesCopied).toBeLessThanOrEqual(total + totalChunks * (MARKER_LEN + 2));
		expect(ex.bytesScanned).toBeLessThanOrEqual(total + totalChunks * (MARKER_LEN + 1));
	});
});