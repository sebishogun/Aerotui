/** Pure compatibility helpers retained at the VimInput adapter boundary. */
import { describe, expect, test } from "bun:test";
import {
	normalizePastedText,
	wrapText,
} from "../../tui/components/VimInput";

// =============================================================================
// Wrapping — the input grows with the message (wrapText is pure; the view
// scroll logic is derived from it).
// =============================================================================

describe("wrapText — exact slices (flat cursor ↔ row/col mapping stays exact)", () => {
	test("short text stays on one line", () => {
		expect(wrapText("hello", 10)).toEqual(["hello"]);
	});
	test("wraps at word boundaries", () => {
		const lines = wrapText("the quick brown fox jumps", 10);
		// "the quick " (10) → break at last space in the first 10 chars ("the quick ")
		expect(lines.join("")).toBe("the quick brown fox jumps");
		expect(lines.length).toBeGreaterThan(1);
		// Each display line ≤ width, and the first break lands on a space.
		expect(lines[0].length).toBeLessThanOrEqual(10);
		expect(lines[0].endsWith(" ") || lines[0].length === 10).toBe(true);
	});
	test("overlong words hard-break", () => {
		const lines = wrapText("supercalifragilisticexpialidocious", 8);
		expect(lines.every((l) => l.length <= 8)).toBe(true);
		expect(lines.join("")).toBe("supercalifragilisticexpialidocious"); // lossless
	});
	test("empty text yields one empty line (no crash)", () => {
		expect(wrapText("", 10)).toEqual([""]);
	});
	test("mapping is exact — reconstructing the original", () => {
		const text = "alpha beta gamma delta epsilon zeta";
		const lines = wrapText(text, 12);
		expect(lines.join("")).toBe(text);
	});
});

// =============================================================================
// Paste normalization — the input is a one-logical-line prompt; multiline
// clipboard content must be folded to spaces at the input boundary so it can
// never corrupt the single-row rendering.
// =============================================================================
describe("normalizePastedText — single-line clipboard folding", () => {
	test("CRLF, CR and LF become spaces", () => {
		expect(normalizePastedText("one\ntwo")).toBe("one two");
		expect(normalizePastedText("one\r\ntwo")).toBe("one two");
		expect(normalizePastedText("one\rtwo")).toBe("one two");
	});

	test("tabs become spaces", () => {
		expect(normalizePastedText("a\tb")).toBe("a b");
	});

	test("ordinary spaces are preserved", () => {
		expect(normalizePastedText("a  b")).toBe("a  b");
		expect(normalizePastedText(" a b ")).toBe(" a b ");
	});

	test("non-whitespace graphemes are preserved", () => {
		expect(normalizePastedText("中\n😀\te\u0301")).toBe("中 😀 e\u0301");
	});

	test("empty text stays empty", () => {
		expect(normalizePastedText("")).toBe("");
	});
});
