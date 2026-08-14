/**
 * Cell-aware wrapped layout for VimInput — pure model, unit-tested.
 *
 * The layout wraps by TERMINAL DISPLAY CELLS (not UTF-16 code units), prefers
 * a space boundary, never splits an Intl.Segmenter grapheme cluster, and keeps
 * each row's original UTF-16 source start/end offsets so flat Vim motions map
 * exactly through the model.
 */
import { describe, expect, test } from "bun:test";
import {
	CellLayout,
	displayWidth,
	splitAtGrapheme,
	wrapText,
	type LayoutRow,
} from "../../tui/components/vim-input-layout";

/** Row texts as exact source slices (lossless reconstruction helper). */
function rowTexts(source: string, width: number): string[] {
	return new CellLayout(source, width).rows.map((r) => source.slice(r.start, r.end));
}

function rowWidths(source: string, width: number): number[] {
	return new CellLayout(source, width).rows.map((r) => r.width);
}

describe("displayWidth — terminal cell width of a string", () => {
	test("empty text is zero cells", () => {
		expect(displayWidth("")).toBe(0);
	});

	test("ASCII text is one cell per code unit", () => {
		expect(displayWidth("hello")).toBe(5);
		expect(displayWidth("the quick brown fox")).toBe(19);
	});

	test("wide CJK characters occupy two cells", () => {
		expect(displayWidth("中文")).toBe(4);
		expect(displayWidth("中a")).toBe(3);
	});

	test("emoji occupies two cells", () => {
		expect(displayWidth("😀")).toBe(2);
		expect(displayWidth("a😀")).toBe(3);
	});

	test("ZWJ emoji sequence is one two-cell grapheme", () => {
		expect(displayWidth("👨\u200D👩\u200D👧")).toBe(2);
	});

	test("combining mark attaches to its base (one cell, two code units)", () => {
		expect(displayWidth("e\u0301")).toBe(1);
	});
});

describe("CellLayout — empty and single-line text", () => {
	test("empty source yields one empty row with zero width", () => {
		const layout = new CellLayout("", 10);
		expect(layout.rowCount).toBe(1);
		expect(layout.rows[0]).toEqual({ start: 0, end: 0, width: 0 });
	});

	test("short text stays on one row", () => {
		const layout = new CellLayout("hello", 10);
		expect(layout.rows).toEqual([{ start: 0, end: 5, width: 5 }]);
	});

	test("width is clamped to at least one cell", () => {
		const layout = new CellLayout("abc", 0);
		expect(layout.width).toBe(1);
		expect(layout.rows).toEqual([
			{ start: 0, end: 1, width: 1 },
			{ start: 1, end: 2, width: 1 },
			{ start: 2, end: 3, width: 1 },
		]);
	});
});

describe("CellLayout — ASCII word wrapping", () => {
	test("breaks at the last space inside the width", () => {
		const source = "the quick brown fox jumps";
		const layout = new CellLayout(source, 10);
		expect(rowTexts(source, 10)).toEqual(["the quick ", "brown fox ", "jumps"]);
		expect(rowWidths(source, 10)).toEqual([10, 10, 5]);
		// The wrapped line keeps its trailing space (leading-space lines are ugly).
		expect(source.slice(layout.rows[0].start, layout.rows[0].end)).toMatch(/ $/);
	});

	test("every row fits the width when a space break is available", () => {
		const layout = new CellLayout("the quick brown fox jumps", 10);
		for (const row of layout.rows) expect(row.width).toBeLessThanOrEqual(10);
	});

	test("overlong words hard-break into width-sized rows", () => {
		const source = "supercalifragilisticexpialidocious";
		const layout = new CellLayout(source, 8);
		expect(rowWidths(source, 8)).toEqual([8, 8, 8, 8, 2]);
		expect(layout.rows.every((r) => r.width <= 8)).toBe(true);
	});

	test("a line exactly as wide as the box does not wrap", () => {
		const source = "abcdefgh ij";
		const layout = new CellLayout(source, 8);
		expect(rowTexts(source, 8)).toEqual(["abcdefgh", " ij"]);
	});

	test("a leading-space row is hard-broken, not broken at the first cell", () => {
		expect(rowTexts("ab  cd", 3)).toEqual(["ab ", " cd"]);
	});

	test("a row starting with a space breaks before the word, not inside it", () => {
		// Old code-unit wrapText hard-split " abc" into [" ab", "c"]; the
		// cell-aware layout moves the whole word down instead.
		expect(rowTexts(" abc", 3)).toEqual([" ", "abc"]);
	});

	test("ideographic space (U+3000) is a break opportunity", () => {
		expect(rowTexts("a\u3000bc", 4)).toEqual(["a\u3000", "bc"]);
	});

	test("NBSP (U+00A0) is not a break opportunity", () => {
		expect(rowTexts("a\u00A0bc", 3)).toEqual(["a\u00A0b", "c"]);
	});
});

describe("CellLayout — source reconstruction at widths 8/24/72/160", () => {
	const source =
		"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega";

	test("rows slice exactly and rejoin to the original", () => {
		for (const width of [8, 24, 72, 160]) {
			const layout = new CellLayout(source, width);
			const joined = layout.rows.map((r) => source.slice(r.start, r.end)).join("");
			expect(joined).toBe(source);
			expect(layout.rows[layout.rowCount - 1].end).toBe(source.length);
		}
	});

	test("ASCII rows never exceed the box width", () => {
		for (const width of [8, 24, 72, 160]) {
			const layout = new CellLayout(source, width);
			for (const row of layout.rows) expect(row.width).toBeLessThanOrEqual(width);
		}
	});

	test("each row width equals displayWidth of its exact slice", () => {
		for (const width of [8, 24, 72, 160]) {
			const layout = new CellLayout(source, width);
			for (const row of layout.rows) {
				expect(displayWidth(source.slice(row.start, row.end))).toBe(row.width);
			}
		}
	});
});

describe("CellLayout — wide CJK", () => {
	test("wide characters consume two cells per row", () => {
		const source = "中文テスト";
		expect(rowTexts(source, 4)).toEqual(["中文", "テス", "ト"]);
		expect(rowWidths(source, 4)).toEqual([4, 4, 2]);
	});

	test("ASCII and CJK share a row until the cell budget is full", () => {
		expect(rowTexts("ab中文cd", 4)).toEqual(["ab中", "文cd"]);
		expect(rowWidths("ab中文cd", 4)).toEqual([4, 4]);
	});

	test("a single wide grapheme wider than the box keeps its own over-wide row", () => {
		const source = "中文";
		expect(rowTexts(source, 1)).toEqual(["中", "文"]);
		expect(rowWidths(source, 1)).toEqual([2, 2]);
	});
});

describe("CellLayout — emoji never splits grapheme clusters", () => {
	test("two-cell emoji pair wraps between them, not inside", () => {
		const source = "😀😀";
		expect(rowTexts(source, 2)).toEqual(["😀", "😀"]);
		expect(rowWidths(source, 2)).toEqual([2, 2]);
	});

	test("an emoji that does not fit stays on the next row", () => {
		expect(rowTexts("a😀b", 3)).toEqual(["a😀", "b"]);
		expect(rowWidths("a😀b", 3)).toEqual([3, 1]);
	});

	test("ZWJ family emoji survives as one row with exact source offsets", () => {
		const source = "👨\u200D👩\u200D👧";
		const layout = new CellLayout(source, 2);
		expect(layout.rows).toEqual([{ start: 0, end: source.length, width: 2 }]);
	});
});

describe("CellLayout — combining sequences", () => {
	test("combining mark travels with its base grapheme", () => {
		const source = "e\u0301";
		const layout = new CellLayout(source, 2);
		expect(layout.rows).toEqual([{ start: 0, end: 2, width: 1 }]);
	});

	test("accented word wraps by cells, keeping the cluster whole", () => {
		const source = "cafe\u0301 menu";
		expect(rowTexts(source, 8)).toEqual(["cafe\u0301 ", "menu"]);
		expect(rowWidths(source, 8)).toEqual([5, 4]);
	});

	test("a lone leading combining mark is zero width and blocks nothing", () => {
		const source = "\u0301x";
		expect(new CellLayout(source, 3).rows).toEqual([{ start: 0, end: 2, width: 1 }]);
	});
});

describe("CellLayout — source offset to row/cell mapping", () => {
	const source = "the quick brown fox jumps"; // starts: [0, 10, 20]
	const layout = new CellLayout(source, 10);

	test("rowIndexAt maps every source offset to its row", () => {
		expect(layout.rowIndexAt(0)).toBe(0);
		expect(layout.rowIndexAt(9)).toBe(0);
		expect(layout.rowIndexAt(10)).toBe(1);
		expect(layout.rowIndexAt(19)).toBe(1);
		expect(layout.rowIndexAt(20)).toBe(2);
		expect(layout.rowIndexAt(source.length)).toBe(2);
		expect(layout.rowIndexAt(source.length + 5)).toBe(2); // clamped
	});

	test("cellAt converts a source offset to a display cell column", () => {
		expect(layout.cellAt(0)).toEqual({ row: 0, cell: 0 });
		expect(layout.cellAt(5)).toEqual({ row: 0, cell: 5 });
		expect(layout.cellAt(10)).toEqual({ row: 1, cell: 0 });
		expect(layout.cellAt(15)).toEqual({ row: 1, cell: 5 });
		expect(layout.cellAt(25)).toEqual({ row: 2, cell: 5 }); // past row end -> row width
		expect(layout.cellAt(source.length)).toEqual({ row: 2, cell: 5 });
	});

	test("cellAt reports the first cell of the grapheme containing the offset", () => {
		// BMP wide CJK chars are one code unit each, so the offset can land on
		// the grapheme boundary ("文" at offset 1).
		const wide = new CellLayout("中文ab", 4);
		expect(wide.cellAt(0)).toEqual({ row: 0, cell: 0 });
		expect(wide.cellAt(1)).toEqual({ row: 0, cell: 2 });
		expect(wide.cellAt(2)).toEqual({ row: 1, cell: 0 });
		expect(wide.cellAt(3)).toEqual({ row: 1, cell: 1 });
		expect(wide.cellAt(4)).toEqual({ row: 1, cell: 2 });
		// An offset INSIDE an astral surrogate pair maps to its grapheme's
		// first cell (second surrogate of U+1F600 at offset 1).
		const astral = new CellLayout("😀中", 4);
		expect(astral.cellAt(1)).toEqual({ row: 0, cell: 0 });
		expect(astral.cellAt(2)).toEqual({ row: 0, cell: 2 });
	});
});

describe("CellLayout — display cell to source offset mapping", () => {
	test("offsetAt resolves a cell column to the grapheme start", () => {
		const layout = new CellLayout("the quick brown fox jumps", 10);
		expect(layout.offsetAt(0, 0)).toBe(0);
		expect(layout.offsetAt(1, 2)).toBe(12);
		expect(layout.offsetAt(1, 4)).toBe(14);
	});

	test("offsetAt clamps to the row end past the last cell", () => {
		const layout = new CellLayout("the quick brown fox jumps", 10);
		expect(layout.offsetAt(2, 5)).toBe(25);
		expect(layout.offsetAt(2, 99)).toBe(25);
		expect(layout.offsetAt(0, -1)).toBe(0);
	});

	test("offsetAt lands inside a wide grapheme on its start", () => {
		const layout = new CellLayout("中文ab", 4);
		expect(layout.offsetAt(0, 1)).toBe(0); // cell 1 is inside 中's two cells
		expect(layout.offsetAt(0, 2)).toBe(1);
		expect(layout.offsetAt(0, 3)).toBe(1);
		expect(layout.offsetAt(0, 4)).toBe(2); // row end
		expect(layout.offsetAt(1, 2)).toBe(4);
		// Cell 1 inside the astral U+1F600 pair resolves to its start.
		expect(new CellLayout("😀中", 4).offsetAt(0, 1)).toBe(0);
	});
});

describe("CellLayout — row bounds lookups", () => {
	const source = "the quick brown fox jumps";
	const layout = new CellLayout(source, 10);

	test("rowBoundsAt returns the row containing the offset", () => {
		const last: LayoutRow = { start: 20, end: 25, width: 5 };
		expect(layout.rowBoundsAt(0)).toEqual({ start: 0, end: 10, width: 10 });
		expect(layout.rowBoundsAt(5)).toEqual({ start: 0, end: 10, width: 10 });
		expect(layout.rowBoundsAt(10)).toEqual({ start: 10, end: 20, width: 10 });
		expect(layout.rowBoundsAt(24)).toEqual(last);
		expect(layout.rowBoundsAt(25)).toEqual(last); // end-of-source clamps
	});

	test("rows expose the original UTF-16 start/end for every row", () => {
		expect(layout.rows.map((r) => [r.start, r.end])).toEqual([
			[0, 10],
			[10, 20],
			[20, 25],
		]);
	});
});

describe("CellLayout — hard newline row boundaries", () => {
	test("an explicit newline splits the source into two rows", () => {
		const layout = new CellLayout("ab\ncd", 10);
		expect(layout.rows).toEqual([
			{ start: 0, end: 2, width: 2 },
			{ start: 3, end: 5, width: 2 },
		]);
	});

	test("wrapped rows never cross a hard newline", () => {
		const source = "abcdefghij\nklmno";
		const layout = new CellLayout(source, 5);
		expect(layout.rows).toEqual([
			{ start: 0, end: 5, width: 5 },
			{ start: 5, end: 10, width: 5 },
			{ start: 11, end: 16, width: 5 },
		]);
	});

	test("empty logical lines render as rows", () => {
		expect(new CellLayout("a\n\nb", 10).rows).toEqual([
			{ start: 0, end: 1, width: 1 },
			{ start: 2, end: 2, width: 0 },
			{ start: 3, end: 4, width: 1 },
		]);
		expect(new CellLayout("\n", 10).rows).toEqual([
			{ start: 0, end: 0, width: 0 },
			{ start: 1, end: 1, width: 0 },
		]);
		expect(new CellLayout("a\n", 10).rows).toEqual([
			{ start: 0, end: 1, width: 1 },
			{ start: 2, end: 2, width: 0 },
		]);
	});

	test("newline code units are never rendered as glyphs", () => {
		const source = "a\nb\nc";
		const layout = new CellLayout(source, 10);
		const rows = layout.rows.map((r) => source.slice(r.start, r.end));
		expect(rows).toEqual(["a", "b", "c"]);
		expect(rows.some((row) => row.includes("\n"))).toBe(false);
	});

	test("each logical line's rows rejoin to exactly that line", () => {
		const cases = ["a\nb", "\na", "a\n", "\n", "\n\n", "ab\n\ncd", "hello world\nsecond line here"];
		for (const source of cases) {
			const layout = new CellLayout(source, 8);
			// Logical line boundaries in the source.
			const lineSpans: Array<[number, number]> = [];
			let lineStart = 0;
			for (let i = 0; i <= source.length; i++) {
				if (i === source.length || source[i] === "\n") {
					lineSpans.push([lineStart, i]);
					lineStart = i + 1;
				}
			}
			// Every row belongs to exactly one logical line (never a newline).
			for (const row of layout.rows) {
				const home = lineSpans.find(([start, end]) => row.start >= start && row.end <= end);
				expect(home, `${source} row ${row.start}`).toBeDefined();
			}
			for (const [start, end] of lineSpans) {
				const lineRows = layout.rows.filter((r) => r.start >= start && r.end <= end);
				const joined = lineRows.map((r) => source.slice(r.start, r.end)).join("");
				expect(joined, `${source} line ${start}`).toBe(source.slice(start, end));
			}
		}
	});

	test("rowIndexAt maps newline offsets to the preceding row", () => {
		const layout = new CellLayout("ab\ncd", 10);
		expect(layout.rowIndexAt(2)).toBe(0); // the \n code unit itself
		expect(layout.rowIndexAt(3)).toBe(1);
		expect(layout.rowIndexAt(5)).toBe(1);
	});

	test("cellAt maps a newline offset to the preceding row end cell", () => {
		const layout = new CellLayout("ab\ncd", 10);
		expect(layout.cellAt(2)).toEqual({ row: 0, cell: 2 });
		expect(layout.cellAt(3)).toEqual({ row: 1, cell: 0 });
	});

	test("offsetAt resolves cells to exact source offsets including newline positions", () => {
		const layout = new CellLayout("ab\ncd", 10);
		expect(layout.offsetAt(0, 2)).toBe(2); // resolves to the newline code unit
		expect(layout.offsetAt(1, 0)).toBe(3);
		expect(layout.offsetAt(1, 2)).toBe(5);
	});

	test("rowBoundsAt returns empty rows for empty logical lines", () => {
		const layout = new CellLayout("a\n\nb", 10);
		expect(layout.rowBoundsAt(2)).toEqual({ start: 2, end: 2, width: 0 });
		expect(layout.rowBoundsAt(0)).toEqual({ start: 0, end: 1, width: 1 });
	});

	test("wide graphemes stay intact around hard newlines", () => {
		const source = "中文\n😀x";
		const layout = new CellLayout(source, 2);
		expect(layout.rows).toEqual([
			{ start: 0, end: 1, width: 2 },
			{ start: 1, end: 2, width: 2 },
			{ start: 3, end: 5, width: 2 },
			{ start: 5, end: 6, width: 1 },
		]);
	});

	test("a newline at the very start yields a leading empty row", () => {
		expect(new CellLayout("\nab", 10).rows).toEqual([
			{ start: 0, end: 0, width: 0 },
			{ start: 1, end: 3, width: 2 },
		]);
	});

	test("combined hard and soft wraps preserve exact UTF-16 offsets", () => {
		const source = "alpha beta gamma\ndelta epsilon zeta eta theta";
		const layout = new CellLayout(source, 10);
		expect(layout.rows.every((r) => r.width <= 10)).toBe(true);
		expect(layout.rows[layout.rowCount - 1].end).toBe(source.length);
		// The first logical line reflows to its own rows, never crossing the \n.
		const firstLine = source.slice(0, 16);
		expect(firstLine).toBe("alpha beta gamma");
		const firstLineRows = layout.rows.filter((r) => r.end <= 16);
		expect(firstLineRows.map((r) => source.slice(r.start, r.end)).join("")).toBe(firstLine);
		expect(source.slice(layout.rows[2].start, layout.rows[2].end)).toBe("delta ");
		// Every row belongs to a single logical line.
		for (const row of layout.rows) {
			expect(source.slice(row.start, row.end)).not.toContain("\n");
		}
	});
});

describe("splitAtGrapheme — cursor-block splits at grapheme boundaries", () => {
	test("astral graphemes never split at the cursor", () => {
		expect(splitAtGrapheme("a😀b", 1)).toEqual({ before: "a", at: "😀", after: "b" });
		// An offset inside the surrogate pair still resolves to the whole grapheme.
		expect(splitAtGrapheme("a😀b", 2)).toEqual({ before: "a", at: "😀", after: "b" });
		expect(splitAtGrapheme("a😀b", 3)).toEqual({ before: "a😀", at: "b", after: "" });
	});

	test("ZWJ families stay whole under the cursor", () => {
		expect(splitAtGrapheme("a👨\u200D👩\u200D👧b", 1)).toEqual({
			before: "a",
			at: "👨\u200D👩\u200D👧",
			after: "b",
		});
	});

	test("combining marks travel with their base", () => {
		expect(splitAtGrapheme("e\u0301x", 1)).toEqual({ before: "", at: "e\u0301", after: "x" });
	});

	test("the row end maps to an empty at (cursor block)", () => {
		expect(splitAtGrapheme("abc", 3)).toEqual({ before: "abc", at: "", after: "" });
		expect(splitAtGrapheme("", 0)).toEqual({ before: "", at: "", after: "" });
	});

	test("offsets past the end clamp to the row end", () => {
		expect(splitAtGrapheme("abc", 99)).toEqual({ before: "abc", at: "", after: "" });
		expect(splitAtGrapheme("abc", -1)).toEqual({ before: "", at: "a", after: "bc" });
	});
});

describe("wrapText — compatibility wrapper over the layout", () => {
	test("short text stays on one line", () => {
		expect(wrapText("hello", 10)).toEqual(["hello"]);
	});

	test("wraps at word boundaries", () => {
		const lines = wrapText("the quick brown fox jumps", 10);
		expect(lines.join("")).toBe("the quick brown fox jumps");
		expect(lines[0].length).toBeLessThanOrEqual(10);
		expect(lines[0].endsWith(" ") || lines[0].length === 10).toBe(true);
	});

	test("overlong words hard-break", () => {
		const lines = wrapText("supercalifragilisticexpialidocious", 8);
		expect(lines.every((l) => l.length <= 8)).toBe(true);
		expect(lines.join("")).toBe("supercalifragilisticexpialidocious");
	});

	test("empty text yields one empty line", () => {
		expect(wrapText("", 10)).toEqual([""]);
	});

	test("reconstructs the original across widths", () => {
		const text = "alpha beta gamma delta epsilon zeta";
		for (const width of [8, 12, 24]) {
			expect(wrapText(text, width).join("")).toBe(text);
		}
	});
});
