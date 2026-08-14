/**
 * VimInput text-object + cursor logic — pure helpers, unit-tested.
 *
 * The component's key handling is covered manually; these pin the geometry of
 * the motions (diw, ci(, ca", viB…) so a regression in the ranges is caught.
 */
import { describe, expect, test } from "bun:test";
import { moveAcrossLines, resolveObject } from "../../tui/components/VimInput";

describe("moveAcrossLines — j/k and up/down across wrapped lines", () => {
	const wrapped = ["the quick brown ", "fox jumps over ", "the lazy dog"];
	const offsets = [0, 16, 31]; // line start offsets

	test("k moves one wrapped line up, preserving the column", () => {
		// cursor at flat 20 = line 1, col 4 ("fox" starts at 16)
		expect(moveAcrossLines(20, -1, wrapped, offsets)).toBe(4); // line 0, col 4
	});

	test("j moves one wrapped line down, preserving the column", () => {
		expect(moveAcrossLines(20, 1, wrapped, offsets)).toBe(35); // line 2, col 4
	});

	test("clamps to the first line when already on it", () => {
		expect(moveAcrossLines(3, -1, wrapped, offsets)).toBe(3);
	});

	test("clamps to the last line when already on it", () => {
		expect(moveAcrossLines(40, 1, wrapped, offsets)).toBe(40);
	});

	test("short lines clamp the column to their end (vim behavior)", () => {
		// line 2 is "the lazy dog" (12 chars): moving down from col 14 clamps to col 12
		expect(moveAcrossLines(30, 1, wrapped, offsets)).toBe(43);
	});

	test("single-line text is a no-op in both directions", () => {
		const one = ["hello"];
		expect(moveAcrossLines(2, -1, one, [0])).toBe(2);
		expect(moveAcrossLines(2, 1, one, [0])).toBe(2);
	});
});

describe("resolveObject — word objects", () => {
	const text = "the quick brown fox";
	test("diw selects the word under the cursor", () => {
		expect(resolveObject(text, 6, true, "w")).toEqual({ start: 4, end: 8 }); // quick
		expect(resolveObject(text, 4, true, "w")).toEqual({ start: 4, end: 8 });
	});
	test("daw includes the trailing space", () => {
		expect(resolveObject(text, 5, false, "w")).toEqual({ start: 4, end: 9 }); // "quick "
	});
	test("cursor on whitespace targets the NEXT word", () => {
		expect(resolveObject(text, 3, true, "w")).toEqual({ start: 4, end: 8 });
	});
	test("last word has no trailing space — aw falls back to leading (vim behavior)", () => {
		expect(resolveObject(text, 17, false, "w")).toEqual({ start: 15, end: 18 }); // " fox"
	});
});

describe("resolveObject — delimiter objects", () => {
	test("ci( selects inside the enclosing parens", () => {
		const t = "f(x + y) + 1";
		expect(resolveObject(t, 3, true, "(")).toEqual({ start: 2, end: 6 }); // "x + y"
		expect(resolveObject(t, 3, false, "(")).toEqual({ start: 1, end: 7 });
		expect(resolveObject(t, 3, true, "b")).toEqual({ start: 2, end: 6 });
		expect(resolveObject(t, 3, true, ")")).toEqual({ start: 2, end: 6 });
	});
	test("nested parens resolve to the innermost enclosing pair", () => {
		const t = "f(a * (b + c)) + 1";
		expect(resolveObject(t, 10, true, "(")).toEqual({ start: 7, end: 11 }); // "b + c"
	});
	test("brackets and braces", () => {
		expect(resolveObject("[1, 2]", 3, true, "[")).toEqual({ start: 1, end: 4 });
		expect(resolveObject("[1, 2]", 3, false, "]")).toEqual({ start: 0, end: 5 });
		expect(resolveObject("{a: 1}", 3, true, "{")).toEqual({ start: 1, end: 4 });
		expect(resolveObject("{a: 1}", 3, true, "B")).toEqual({ start: 1, end: 4 });
	});
	test("missing pair returns null", () => {
		expect(resolveObject("no parens here", 3, true, "(")).toBeNull();
		expect(resolveObject("(unclosed", 2, true, "(")).toBeNull();
	});
});

describe("resolveObject — quotes", () => {
	test("ci\" selects inside the enclosing quotes", () => {
		const t = 'say "hello world" now';
		expect(resolveObject(t, 7, true, '"')).toEqual({ start: 5, end: 15 });
		expect(resolveObject(t, 7, false, '"')).toEqual({ start: 4, end: 16 });
	});
	test("single quotes", () => {
		const t = "it's 'fine' really";
		expect(resolveObject(t, 8, true, "'")).toEqual({ start: 6, end: 9 });
	});
	test("unclosed quote returns null", () => {
		expect(resolveObject('"oops', 1, true, '"')).toBeNull();
	});
});

// =============================================================================
// The reported bug: `cw` deleted the word but then typed at the END of the line
// (the old insert mode delegated to a native <input> whose cursor is pinned to
// the end). These trace the EXACT key sequence through the pure helpers the
// component uses, asserting the replacement lands where the word was.
// =============================================================================
import { findNextWord } from "../../tui/components/VimInput";

/** Mirror of VimInput's deleteRange: returns [newText, cursorAfter]. */
function deleteRangeAt(text: string, start: number, end: number): [string, number] {
	const newText = text.slice(0, start) + text.slice(end + 1);
	const cursor = Math.max(0, Math.min(start, Math.max(0, newText.length - 1)));
	return [newText, cursor];
}

describe("cw then type — replacement lands at the deletion point", () => {
	test("'hello world' 0 llll cw XY → 'hellXYworld' (was 'hellworldXY')", () => {
		let text = "hello world";
		let cursor = 10; // Esc from insert-at-end

		cursor = 0; // 0
		cursor = 4; // llll — on 'o'

		// c → w: endW = start of next word; deleteRange(cursor, endW - 1)
		const endW = findNextWord(text, cursor); // 6 ('w')
		[text, cursor] = deleteRangeAt(text, cursor, endW - 1);
		expect(text).toBe("hellworld");
		expect(cursor).toBe(4); // the deletion point

		// insert 'XY' at the cursor (VimInput.insertChar)
		text = text.slice(0, cursor) + "XY" + text.slice(cursor);
		cursor += 2;
		expect(text).toBe("hellXYworld"); // NOT "hellworldXY"
	});
});

describe("ci( then type — replacement lands inside the parens", () => {
	test("'f(a + b)' ci( '42' → 'f(42)'", () => {
		let text = "f(a + b)";
		let cursor = 2;

		const range = resolveObject(text, cursor, true, "(")!;
		expect(range).toEqual({ start: 2, end: 6 });

		[text, cursor] = deleteRangeAt(text, range.start, range.end);
		expect(text).toBe("f()");
		expect(cursor).toBe(2);

		text = text.slice(0, cursor) + "42" + text.slice(cursor);
		expect(text).toBe("f(42)");
	});
});

// =============================================================================
// Wrapping — the input grows with the message (wrapText is pure; the view
// scroll logic is derived from it).
// =============================================================================
import { wrapText } from "../../tui/components/VimInput";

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
import { normalizePastedText } from "../../tui/components/VimInput";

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
