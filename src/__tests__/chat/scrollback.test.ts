import { describe, expect, test } from "bun:test";
import {
	CHAT_INFLATE_BATCH,
	CHAT_WINDOW_SIZE,
	compressWindow,
	messageKey,
	popOlderBatch,
	windowForView,
} from "../../chat/scrollback";

const fakeMsgs = (n: number) =>
	Array.from({ length: n }, (_, i) => ({
		id: `m${i}`,
		role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
		content: `msg ${i} `.repeat(20),
		timestamp: new Date(1000 + i * 1000),
	}));

describe("scrollback windowing (compressed history)", () => {
	test("messages beyond the window are compressed and inflate back", () => {
		const msgs = Array.from({ length: 150 }, (_, i) => ({ id: String(i), content: `msg ${i} `.repeat(20) }));
		const { visible, compressed } = compressWindow(msgs, 100);
		expect(visible.length).toBe(100);
		expect(Object.keys(compressed).length).toBe(50);
		expect(windowForView(visible, compressed, 0, 50).length).toBe(50);
	});

	test("round-trips full messages (role/content/timestamp/artifacts)", () => {
		const msgs = fakeMsgs(130).map((m, i) => ({
			...m,
			artifacts: [{ kind: "diff" as const, title: "d", lines: [{ text: "+x", fg: "#fff" }], at: 1000 + i }],
		}));
		const { visible, compressed } = compressWindow(msgs, 100);
		const full = windowForView(visible, compressed, 0, msgs.length);
		expect(full.length).toBe(130);
		for (let i = 0; i < 130; i++) {
			const m = full[i]!;
			expect(m.id).toBe(msgs[i]!.id);
			expect(m.role).toBe(msgs[i]!.role);
			expect(m.content).toBe(msgs[i]!.content);
			expect(m.timestamp).toBeInstanceOf(Date);
			expect(m.timestamp.getTime()).toBe(msgs[i]!.timestamp.getTime());
			expect(m.artifacts).toEqual(msgs[i]!.artifacts);
		}
	});

	test("compressed payloads are smaller than the raw text", () => {
		const msgs = fakeMsgs(150);
		const { compressed } = compressWindow(msgs, 100);
		const raw = JSON.stringify(msgs[0]!);
		expect(compressed[msgs[0]!.id]!.length).toBeLessThan(raw.length);
	});

	test("round-trips a real model artifact (PNG + vsp3 + parametric) through compress/inflate", () => {
		const png = Buffer.alloc(512, 7).toString("base64");
		const vsp3 = Buffer.alloc(2048, 3).toString("base64");
		const msgs = fakeMsgs(130).map((m, i) => ({
			...m,
			artifacts: [
				{
					kind: "model" as const,
					png,
					stage: "after" as const,
					at: 1000 + i,
					vsp3,
					parametric: { name: `W-${i}`, weights: [0.1, 0.2, 0.3] },
					label: `model ${i}`,
				},
			],
		}));
		const { visible, compressed } = compressWindow(msgs, 100);
		const full = windowForView(visible, compressed, 0, msgs.length);
		for (let i = 0; i < 130; i++) {
			const art = (full[i]!.artifacts ?? [])[0];
			expect(art).toEqual(msgs[i]!.artifacts![0]);
		}
	});

	test("view across the window boundary mixes compressed and visible", () => {
		const msgs = fakeMsgs(150);
		const { visible, compressed } = compressWindow(msgs, 100);
		const view = windowForView(visible, compressed, 90, 20);
		expect(view.length).toBe(20);
		expect(view.map((m) => m.id)).toEqual(Array.from({ length: 20 }, (_, i) => `m${90 + i}`));
	});

	test("out-of-range views clamp to the full history", () => {
		const msgs = fakeMsgs(150);
		const { visible, compressed } = compressWindow(msgs, 100);
		expect(windowForView(visible, compressed, 200, 10)).toEqual([]);
		expect(windowForView(visible, compressed, 148, 10).length).toBe(2);
		expect(windowForView(visible, compressed, -5, 10).length).toBe(10);
	});

	test("keeps everything visible below the window size", () => {
		const msgs = fakeMsgs(30);
		const { visible, compressed } = compressWindow(msgs, 100);
		expect(visible.length).toBe(30);
		expect(Object.keys(compressed).length).toBe(0);
	});

	test("recompressing the full view is stateless (same compressed set)", () => {
		const msgs = fakeMsgs(150);
		const { visible, compressed } = compressWindow(msgs, 100);
		const full = windowForView(visible, compressed, 0, 150);
		const again = compressWindow(full, 100);
		expect(Object.keys(again.compressed)).toEqual(Object.keys(compressed));
		expect(again.visible.map((m) => m.id)).toEqual(visible.map((m) => m.id));
	});

	test("popOlderBatch returns the newest compressed messages and the rest", () => {
		const msgs = fakeMsgs(150);
		const { visible, compressed } = compressWindow(msgs, 100);
		const { loaded, remaining } = popOlderBatch(compressed, 25);
		expect(loaded.map((m) => m.id)).toEqual(Array.from({ length: 25 }, (_, i) => `m${25 + i}`));
		expect(Object.keys(remaining)).toEqual(Array.from({ length: 25 }, (_, i) => `m${i}`));
		expect(visible.length).toBe(100);
	});

	test("popOlderBatch clamps to what is compressed", () => {
		const msgs = fakeMsgs(150);
		const { compressed } = compressWindow(msgs, 100);
		const { loaded, remaining } = popOlderBatch(compressed, 1000);
		expect(loaded.length).toBe(50);
		expect(Object.keys(remaining).length).toBe(0);
	});

	test("popOlderBatch with zero or a negative size leaves everything compressed", () => {
		const msgs = fakeMsgs(110);
		const { compressed } = compressWindow(msgs, 100);
		for (const size of [0, -5]) {
			const { loaded, remaining } = popOlderBatch(compressed, size);
			expect(loaded).toEqual([]);
			expect(remaining).toEqual(compressed);
		}
	});

	test("messageKey is deterministic and content-sensitive", () => {
		const a = { role: "user", content: "hello", timestamp: new Date(5000) };
		expect(messageKey(a)).toBe(messageKey({ ...a }));
		expect(messageKey(a)).not.toBe(messageKey({ ...a, content: "world" }));
	});

	test("constants keep the documented window", () => {
		expect(CHAT_WINDOW_SIZE).toBe(100);
		expect(CHAT_INFLATE_BATCH).toBeGreaterThan(0);
		expect(CHAT_INFLATE_BATCH).toBeLessThan(CHAT_WINDOW_SIZE);
	});
});
