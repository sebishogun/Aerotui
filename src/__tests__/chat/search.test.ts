import { describe, expect, test } from "bun:test";
import { compressWindow, popOlderBatch } from "../../chat/scrollback";
import {
	buildIndex,
	cachedIndexFor,
	searchIndex,
	type SearchableMessage,
} from "../../chat/search";

const fakeMsgs = (n: number) =>
	Array.from({ length: n }, (_, i) => ({
		id: `m${i}`,
		role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
		content: i === 42 || i === 120 ? `msg ${i} with a needle here` : `msg ${i} `.repeat(20),
		timestamp: new Date(1000 + i * 1000),
	}));

const longHistory = (n = 150) => compressWindow(fakeMsgs(n), 100);

describe("chat search index", () => {
	test("finds a match deep in compressed history", () => {
		const { visible, compressed } = longHistory();
		// m42 is inside the compressed head (the visible window starts at m50).
		expect(Object.keys(compressed)).toContain("m42");
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "needle")).toContain("m42");
	});

	test("matches both the compressed head and the visible tail, in history order", () => {
		const { visible, compressed } = longHistory();
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "needle")).toEqual(["m42", "m120"]);
	});

	test("matching is case-insensitive", () => {
		const msgs = fakeMsgs(10).map((m, i) => ({
			...m,
			content: i === 3 ? "NEEDLE in CAPS" : m.content,
		}));
		const { visible, compressed } = compressWindow(msgs, 100);
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "needle")).toEqual(["m3"]);
		expect(searchIndex(idx, "NEEDLE")).toEqual(["m3"]);
		expect(searchIndex(idx, "Needle")).toEqual(["m3"]);
	});

	test("matching is substring-based", () => {
		const { visible, compressed } = longHistory();
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "eedl")).toEqual(["m42", "m120"]);
	});

	test("returns no matches for a query absent from the history", () => {
		const { visible, compressed } = longHistory();
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "zzzz")).toEqual([]);
	});

	test("blank queries match nothing", () => {
		const { visible, compressed } = longHistory();
		const idx = buildIndex(visible, compressed);
		expect(searchIndex(idx, "")).toEqual([]);
		expect(searchIndex(idx, "   ")).toEqual([]);
	});

	test("an empty history indexes and searches cleanly", () => {
		const empty: SearchableMessage[] = [];
		const idx = buildIndex(empty, {});
		expect(idx.ids).toEqual([]);
		expect(searchIndex(idx, "needle")).toEqual([]);
	});
});

describe("per-session search index cache", () => {
	test("returns the same index while the history is unchanged", () => {
		const { visible, compressed } = longHistory();
		const a = cachedIndexFor("s1", visible, compressed);
		const b = cachedIndexFor("s1", visible, compressed);
		expect(b).toBe(a);
	});

	test("rebuilds when the history grows", () => {
		const { visible, compressed } = longHistory();
		const before = cachedIndexFor("s1", visible, compressed);
		const grown = [...fakeMsgs(151).slice(0, 150), fakeMsgs(151)[150]!];
		const { visible: v2, compressed: c2 } = compressWindow(grown, 100);
		const after = cachedIndexFor("s1", v2, c2);
		expect(after).not.toBe(before);
		expect(searchIndex(after, "needle")).toEqual(["m42", "m120"]);
		// The new tail message (m150) has no needle, but the index covers it.
		expect(searchIndex(after, "msg 150")).toEqual(["m150"]);
	});

	test("keeps sessions apart", () => {
		const { visible, compressed } = longHistory();
		const s1a = cachedIndexFor("s1", visible, compressed);
		const other = fakeMsgs(60).map((m, i) => ({
			...m,
			content: i === 7 ? "session two needle" : `plain ${i}`,
		}));
		const { visible: v2, compressed: c2 } = compressWindow(other, 100);
		const s2 = cachedIndexFor("s2", v2, c2);
		expect(s2).not.toBe(s1a);
		expect(searchIndex(s2, "needle")).toEqual(["m7"]);
		// Back to s1: the cached index survives the visit to s2.
		expect(cachedIndexFor("s1", visible, compressed)).toBe(s1a);
	});

	test("does not rebuild when scroll-up inflation moves messages visible", () => {
		const msgs = fakeMsgs(150);
		const { visible, compressed } = compressWindow(msgs, 100);
		const before = cachedIndexFor("s1", visible, compressed);
		// Scroll-up: pop the newest 25 compressed messages into the visible tail.
		const { loaded, remaining } = popOlderBatch<SearchableMessage>(compressed, 25);
		const v2 = [...loaded, ...visible];
		const after = cachedIndexFor("s1", v2, remaining);
		expect(after).toBe(before);
		expect(searchIndex(after, "needle")).toEqual(["m42", "m120"]);
	});
});
