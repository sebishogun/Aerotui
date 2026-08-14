/**
 * vim-input-layout.ts — cell-aware wrapped layout for VimInput.
 *
 * The legacy wrapText() slices UTF-16 code units, which corrupts wide CJK,
 * emoji and combining sequences. This module wraps by TERMINAL DISPLAY CELLS:
 *
 * - Every row is an EXACT slice of the source (lossless, no inserted text).
 * - Rows carry their original UTF-16 start/end offsets plus display width, so
 *   flat Vim motions map exactly through the model.
 * - Breaks prefer the last break opportunity (ASCII space or U+3000) inside
 *   the width, mirroring the greedy legacy wrapText; a row that starts with a
 *   breakable space breaks before the following word instead of hard-splitting
 *   its last character.
 * - Grapheme clusters (Intl.Segmenter) are never split: a single grapheme
 *   wider than the box keeps its own over-wide row.
 * - Widths: ASCII narrow, combining marks and ZWJ/zero-width chars count 0,
 *   East-Asian-wide and emoji graphemes count 2.
 */

/** One wrapped display row: an exact slice of the source. */
export interface LayoutRow {
	/** UTF-16 code-unit offset of the row's first code unit. */
	readonly start: number;
	/** UTF-16 code-unit offset one past the row's last code unit. */
	readonly end: number;
	/** Row width in terminal display cells. */
	readonly width: number;
}

/** A display position: row index plus cell column within that row. */
export interface CellPosition {
	readonly row: number;
	readonly cell: number;
}

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// East Asian Wide/Fullwidth ranges (Unicode EAW property, compact).
// Sorted ascending; the linear scan exits at the first range past the code
// point, so a lookup is a few comparisons for BMP input.
const WIDE_RANGES: readonly (readonly [number, number])[] = [
	[0x1100, 0x115f], // Hangul Jamo initial consonants
	[0x231a, 0x231b],
	[0x2329, 0x232a], // angle brackets
	[0x23e9, 0x23ec],
	[0x23f0, 0x23f0],
	[0x23f3, 0x23f3],
	[0x25fd, 0x25fe],
	[0x2614, 0x2615],
	[0x2648, 0x2653],
	[0x267f, 0x267f],
	[0x2693, 0x2693],
	[0x26a1, 0x26a1],
	[0x26aa, 0x26ab],
	[0x26bd, 0x26be],
	[0x26c4, 0x26c5],
	[0x26ce, 0x26ce],
	[0x26d4, 0x26d4],
	[0x26ea, 0x26ea],
	[0x26f2, 0x26f3],
	[0x26f5, 0x26f5],
	[0x26fa, 0x26fa],
	[0x26fd, 0x26fd],
	[0x2705, 0x2705],
	[0x270a, 0x270b],
	[0x2728, 0x2728],
	[0x274c, 0x274c],
	[0x274e, 0x274e],
	[0x2753, 0x2755],
	[0x2757, 0x2757],
	[0x2795, 0x2797],
	[0x27b0, 0x27b0],
	[0x27bf, 0x27bf],
	[0x2b1b, 0x2b1c],
	[0x2b50, 0x2b50],
	[0x2b55, 0x2b55],
	[0x2e80, 0x2e99], // CJK radicals supplement
	[0x2e9b, 0x2ef3],
	[0x2f00, 0x2fd5], // Kangxi radicals
	[0x2ff0, 0x2ffb], // ideographic description
	[0x3000, 0x303e], // CJK symbols (incl. ideographic space)
	[0x3041, 0x3096], // hiragana
	[0x3099, 0x30ff], // combining kana + katakana
	[0x3105, 0x312f], // bopomofo
	[0x3131, 0x318e], // hangul compat jamo
	[0x3190, 0x31e3],
	[0x31f0, 0x321e],
	[0x3220, 0x3247],
	[0x3250, 0x4dbf], // enclosed CJK + CJK extension A
	[0x4e00, 0xa4c6], // CJK unified ideographs + Yi
	[0xa960, 0xa97c], // hangul jamo extension A
	[0xac00, 0xd7a3], // hangul syllables
	[0xf900, 0xfaff], // CJK compat ideographs
	[0xfe10, 0xfe19], // vertical forms
	[0xfe30, 0xfe52], // CJK compat forms
	[0xfe54, 0xfe66],
	[0xfe68, 0xfe6b],
	[0xff00, 0xff60], // fullwidth forms
	[0xffe0, 0xffe6], // fullwidth signs
	[0x16fe0, 0x16fe4],
	[0x16ff0, 0x16ff1],
	[0x17000, 0x187f7], // tangut
	[0x18800, 0x18cd5], // tangut components
	[0x1aff0, 0x1aff3],
	[0x1aff5, 0x1affb],
	[0x1affd, 0x1affe],
	[0x1b000, 0x1b152], // kana supplements
	[0x1b164, 0x1b167],
	[0x1b170, 0x1b2fb], // nushu
	[0x1f004, 0x1f004], // mahjong red dragon
	[0x1f0cf, 0x1f0cf], // playing-card joker
	[0x1f18e, 0x1f18e],
	[0x1f191, 0x1f19a], // squared buttons
	[0x1f200, 0x1f202],
	[0x1f210, 0x1f23b], // enclosed ideographic supplement
	[0x1f240, 0x1f248],
	[0x1f250, 0x1f251],
	[0x1f260, 0x1f265],
	[0x1f300, 0x1f320], // emoji
	[0x1f32d, 0x1f335],
	[0x1f337, 0x1f37c],
	[0x1f37e, 0x1f393],
	[0x1f3a0, 0x1f3ca],
	[0x1f3cf, 0x1f3d3],
	[0x1f3e0, 0x1f3f0],
	[0x1f3f4, 0x1f3f4],
	[0x1f3f8, 0x1f43e],
	[0x1f440, 0x1f440],
	[0x1f442, 0x1f4fc],
	[0x1f4ff, 0x1f53d],
	[0x1f54b, 0x1f54e],
	[0x1f550, 0x1f567],
	[0x1f57a, 0x1f57a],
	[0x1f595, 0x1f596],
	[0x1f5a4, 0x1f5a4],
	[0x1f5fb, 0x1f64f],
	[0x1f680, 0x1f6c5],
	[0x1f6cc, 0x1f6cc],
	[0x1f6d0, 0x1f6d2],
	[0x1f6d5, 0x1f6d7],
	[0x1f6dc, 0x1f6df],
	[0x1f6eb, 0x1f6ec],
	[0x1f6f4, 0x1f6fc],
	[0x1f7e0, 0x1f7eb],
	[0x1f7f0, 0x1f7f0],
	[0x1f90c, 0x1f93a],
	[0x1f93c, 0x1f945],
	[0x1f947, 0x1f9ff],
	[0x1fa70, 0x1fa7c],
	[0x1fa80, 0x1fa88],
	[0x1fa90, 0x1fabd],
	[0x1fabf, 0x1fac5],
	[0x1face, 0x1fadb],
	[0x1fae0, 0x1fae8],
	[0x1faf0, 0x1faf8],
	[0x20000, 0x2fffd], // CJK extension B-G
	[0x30000, 0x3fffd], // CJK extension G-H-I
];

// A grapheme's first code point decides combining/control/wide status; the
// rest of the cluster (combining marks, ZWJ, variation selectors) is
// zero-width, so an emoji ZWJ family renders as one two-cell glyph.
const COMBINING_MARK = /\p{M}/u;
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;

/** Zero-width non-combining characters (ZWSP, ZWNJ, ZWJ, bidi controls...). */
const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0xfeff]);

function isWideCodePoint(cp: number): boolean {
	for (const [lo, hi] of WIDE_RANGES) {
		if (cp < lo) return false;
		if (cp <= hi) return true;
	}
	return false;
}

/** Display width of one grapheme cluster in terminal cells (0, 1 or 2). */
function graphemeWidth(segment: string): number {
	const cp = segment.codePointAt(0) ?? 0;
	if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0; // control chars
	if (ZERO_WIDTH.has(cp)) return 0;
	if (COMBINING_MARK.test(String.fromCodePoint(cp))) return 0;
	if (isWideCodePoint(cp)) return 2;
	// Emoji presentation or an explicit variation selector makes it wide.
	if (EMOJI_PRESENTATION.test(segment) || segment.includes("\uFE0F")) return 2;
	return 1;
}

/** Grapheme clusters of `text` with their UTF-16 code-unit offsets. */
function graphemeSegments(text: string): { segment: string; offset: number }[] {
	const out: { segment: string; offset: number }[] = [];
	for (const part of SEGMENTER.segment(text)) {
		out.push({ segment: part.segment, offset: part.index });
	}
	return out;
}

/** Width of `text` in terminal display cells. */
export function displayWidth(text: string): number {
	let width = 0;
	for (const part of SEGMENTER.segment(text)) width += graphemeWidth(part.segment);
	return width;
}

/**
 * Split `text` (an exact row slice) at the grapheme covering source offset
 * `offset` (relative to the row). Returns before/at/after slices so a cursor
 * block highlights exactly one whole grapheme — astral surrogate pairs, ZWJ
 * families and combining sequences are never split. An offset past the text
 * maps to the row end (at = ""); a negative offset maps to the row start.
 */
export function splitAtGrapheme(
	text: string,
	offset: number,
): { before: string; at: string; after: string } {
	const clamped = Math.max(0, Math.min(offset, text.length));
	for (const part of SEGMENTER.segment(text)) {
		if (part.index + part.segment.length > clamped) {
			return {
				before: text.slice(0, part.index),
				at: part.segment,
				after: text.slice(part.index + part.segment.length),
			};
		}
	}
	return { before: text, at: "", after: "" };
}

function clampInt(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.max(min, Math.min(Math.trunc(value), max));
}

/**
 * Break opportunities: the ASCII space and the ideographic space (U+3000).
 * NBSP (U+00A0) is deliberately excluded — terminals and editors treat it as
 * non-breaking, so a glued NBSP sequence must never be split.
 */
function isBreakOpportunity(segment: string): boolean {
	return segment === " " || segment === "\u3000";
}

/**
 * Greedy cell-aware wrap of ONE logical line (no newlines) — a slice of the
 * source from `lineStart` to `lineEnd`. Fills a row up to `width` cells, then
 * breaks after the LAST break opportunity inside the row (mirroring the legacy
 * code-unit wrapText), or hard-breaks when none is present. A single grapheme
 * wider than the box keeps its own over-wide row — clusters are never split.
 */
function wrapLine(source: string, lineStart: number, lineEnd: number, width: number): LayoutRow[] {
	if (lineEnd === lineStart) return [{ start: lineStart, end: lineStart, width: 0 }];
	const segments = graphemeSegments(source.slice(lineStart, lineEnd));
	const rows: LayoutRow[] = [];
	let i = 0;
	while (i < segments.length) {
		const rowStart = segments[i].offset + lineStart;
		let cells = 0;
		let spaceAt = -1;
		let spaceCells = 0;
		let j = i;
		while (j < segments.length) {
			const w = graphemeWidth(segments[j].segment);
			if (cells + w > width) break;
			cells += w;
			if (isBreakOpportunity(segments[j].segment)) {
				spaceAt = j;
				spaceCells = cells;
			}
			j++;
		}
		if (j === segments.length) {
			// The remainder fits — the last row is the exact tail of the line.
			rows.push({ start: rowStart, end: lineEnd, width: cells });
			break;
		}
		if (j === i) {
			// The first grapheme alone overflows the box: place it on its own row.
			const w = graphemeWidth(segments[i].segment);
			rows.push({ start: rowStart, end: rowStart + segments[i].segment.length, width: w });
			i++;
			continue;
		}
		if (spaceAt >= 0) {
			// Break AFTER the space so the wrapped row keeps its trailing space.
			const end = segments[spaceAt].offset + 1 + lineStart;
			rows.push({ start: rowStart, end, width: spaceCells });
			i = spaceAt + 1;
		} else {
			// Hard break at the last grapheme that fits.
			const last = segments[j - 1];
			rows.push({ start: rowStart, end: last.offset + last.segment.length + lineStart, width: cells });
			i = j;
		}
	}
	return rows;
}

/**
 * Greedy cell-aware wrap. Explicit newlines are HARD row boundaries: each
 * logical line is wrapped independently, wrapped rows never cross a newline,
 * and empty logical lines produce empty rows. The newline code unit itself is
 * never part of any row — rows are exact source slices of the line text only.
 */
function computeRows(source: string, width: number): LayoutRow[] {
	if (source.length === 0) return [{ start: 0, end: 0, width: 0 }];
	const rows: LayoutRow[] = [];
	let lineStart = 0;
	for (let i = 0; i <= source.length; i++) {
		if (i === source.length || source[i] === "\n") {
			rows.push(...wrapLine(source, lineStart, i, width));
			lineStart = i + 1;
		}
	}
	return rows;
}

/**
 * Cell-aware wrapped layout of one source string at a fixed box width.
 * Immutable: rows and mapping helpers are derived once in the constructor.
 */
export class CellLayout {
	readonly source: string;
	readonly width: number;
	readonly rows: readonly LayoutRow[];

	constructor(source: string, width: number) {
		this.source = source;
		this.width = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1;
		this.rows = computeRows(source, this.width);
	}

	/** Number of wrapped display rows. */
	get rowCount(): number {
		return this.rows.length;
	}

	/** Index of the row containing `offset` (clamped to the source bounds). */
	rowIndexAt(offset: number): number {
		const off = clampInt(offset, 0, this.source.length);
		const rows = this.rows;
		let lo = 0;
		let hi = rows.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (rows[mid].start <= off) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	}

	/**
	 * Display cell column of the grapheme containing `offset` (row end maps to
	 * the row's total width; an offset inside a wide grapheme maps to its first
	 * cell).
	 */
	cellAt(offset: number): CellPosition {
		const row = this.rowIndexAt(offset);
		const bounds = this.rows[row];
		const off = clampInt(offset, bounds.start, bounds.end);
		let cell = 0;
		for (const part of graphemeSegments(this.source.slice(bounds.start, bounds.end))) {
			if (bounds.start + part.offset + part.segment.length > off) break;
			cell += graphemeWidth(part.segment);
		}
		return { row, cell };
	}

	/**
	 * Source offset of the grapheme covering cell column `cell` in `row`
	 * (clamped: negative cells map to the row start, cells past the row width
	 * map to the row end).
	 */
	offsetAt(row: number, cell: number): number {
		const r = clampInt(row, 0, this.rows.length - 1);
		const bounds = this.rows[r];
		if (!Number.isFinite(cell)) return bounds.start;
		const c = Math.max(0, Math.trunc(cell));
		if (c >= bounds.width) return bounds.end;
		let acc = 0;
		for (const part of graphemeSegments(this.source.slice(bounds.start, bounds.end))) {
			const w = graphemeWidth(part.segment);
			if (c < acc + w) return bounds.start + part.offset;
			acc += w;
		}
		return bounds.end;
	}

	/** Bounds (start/end/width) of the row containing `offset`. */
	rowBoundsAt(offset: number): LayoutRow {
		return this.rows[this.rowIndexAt(offset)];
	}
}

/**
 * Legacy compatibility wrapper: flat display lines as exact source slices.
 * ASCII wrapping matches the historical code-unit wrapText except for rows
 * that begin with a space, where the whole following word moves to the next
 * row instead of hard-splitting a trailing character. Wide CJK/emoji and
 * combining sequences wrap by display cells, U+3000 is a break opportunity,
 * and grapheme clusters are never split.
 */
export function wrapText(text: string, width: number): string[] {
	const layout = new CellLayout(text, width);
	return layout.rows.map((row) => text.slice(row.start, row.end));
}
