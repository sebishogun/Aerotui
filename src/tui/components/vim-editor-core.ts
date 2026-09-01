import { CellLayout } from "./vim-input-layout";

export type EditorMode = "normal" | "insert" | "visual" | "visual-line";

export interface EditorKey {
	readonly name?: string;
	readonly sequence?: string;
	readonly shift?: boolean;
	readonly ctrl?: boolean;
	readonly meta?: boolean;
	readonly option?: boolean;
	/**
	 * Explicit paste marker (bracketed paste / Ctrl+V): `sequence` is pasted
	 * TEXT even when it is a single "\n" or "\t" — it must never be
	 * reinterpreted as a physical key (Enter would submit; a tab would be
	 * dropped by the printable-text filter). Length heuristics cannot tell a
	 * one-character clipboard from a one-character keypress.
	 */
	readonly paste?: boolean;
}

interface EditorSnapshot {
	readonly value: string;
	readonly cursor: number;
	readonly mode: EditorMode;
	readonly visualAnchor: number | null;
	readonly register: string;
}

export interface FindMotion {
	readonly kind: "f" | "F" | "t" | "T";
	readonly target: string;
	readonly count: number;
}

export interface EditorState {
	readonly value: string;
	readonly cursor: number;
	readonly mode: EditorMode;
	readonly visualAnchor: number | null;
	/**
	 * Insert-mode selection anchor. When non-null, the selection spans
	 * `min(insertAnchor, cursor)..max(insertAnchor, cursor)` and BOTH endpoints
	 * are Intl.Segmenter grapheme boundaries. Only meaningful while
	 * `mode === "insert"`: every mode exit, undo/redo restore, pending clean,
	 * external reconciliation, and create clears it so a stale selection can
	 * never be resurrected.
	 */
	readonly insertAnchor: number | null;
	readonly register: string;
	readonly commandBuffer: string;
	readonly countBuffer: string;
	readonly operatorCount: number;
	/**
	 * Whether the pending operator/g/find/replace command captured an
	 * EXPLICIT count prefix (e.g. `2d` sets it, bare `d` does not). G needs
	 * this to distinguish `2dG` (target row 2) from `dG` (default last row):
	 * operatorCount alone cannot, since it defaults to 1 on every press.
	 */
	readonly operatorCountExplicit: boolean;
	readonly pendingKeys: readonly EditorKey[];
	readonly undoStack: readonly EditorSnapshot[];
	readonly redoStack: readonly EditorSnapshot[];
	readonly lastChange: readonly EditorKey[] | null;
	readonly recording: readonly EditorKey[] | null;
	readonly insertStart: EditorSnapshot | null;
	readonly lastFind: FindMotion | null;
	readonly emptyVisualSelection: boolean;
	/** Note profile: multiline Enter, hard-newline rows, editor-local Ex input. */
	readonly note: boolean;
	/** Editor-local Ex command line open (note profile, normal-mode `:`). */
	readonly exActive: boolean;
	/** Current Ex command text (also carries the executed command once run). */
	readonly exBuffer: string;
}

export interface EditorTransition {
	readonly state: EditorState;
	readonly effect?: "submit" | "ex-command" | "ex-error";
	/** Recoverable rejection message; the state is valid and pending-clean. */
	readonly status?: string;
}

export interface CreateEditorStateOptions {
	readonly mode?: EditorMode;
	readonly cursor?: number;
	readonly register?: string;
	/** Note profile: multiline insert Enter + editor-local Ex commands. */
	readonly note?: boolean;
}

interface Grapheme {
	readonly text: string;
	readonly start: number;
	readonly end: number;
}

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const SMALL_WORD = /^[\p{L}\p{N}_]/u;
const HISTORY_LIMIT = 100;

export const MAX_VIM_COUNT = 2_147_483_647;
export const MAX_COUNTED_INSERT_CODE_UNITS = 4 * 1024 * 1024;
const VIM_COUNT_TOO_LARGE = "Vim count too large";

function pushHistory(
	stack: readonly EditorSnapshot[],
	entry: EditorSnapshot,
): readonly EditorSnapshot[] {
	return [...stack.slice(-(HISTORY_LIMIT - 1)), entry];
}

function graphemes(value: string): Grapheme[] {
	const result: Grapheme[] = [];
	for (const part of SEGMENTER.segment(value)) {
		result.push({
			text: part.segment,
			start: part.index,
			end: part.index + part.segment.length,
		});
	}
	return result;
}

function snapshot(state: EditorState): EditorSnapshot {
	return {
		value: state.value,
		cursor: state.cursor,
		mode: state.mode,
		visualAnchor: state.visualAnchor,
		register: state.register,
	};
}

function restore(
	state: EditorState,
	from: EditorSnapshot,
	overrides: Partial<EditorState> = {},
): EditorState {
	return {
		...state,
		...from,
		commandBuffer: "",
		countBuffer: "",
		operatorCount: 1,
		operatorCountExplicit: false,
		pendingKeys: [],
		recording: null,
		insertStart: null,
		insertAnchor: null,
		emptyVisualSelection: false,
		...overrides,
	};
}

function normalCursorAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return 0;
	const clamped = Math.max(0, Math.min(offset, gs[gs.length - 1].end));
	return gs[graphemeIndexAt(gs, clamped)].start;
}

function normalCursor(value: string, offset: number): number {
	return normalCursorAt(graphemes(value), offset);
}

function insertCursor(value: string, offset: number): number {
	if (offset <= 0) return 0;
	if (offset >= value.length) return value.length;
	const gs = graphemes(value);
	for (const g of gs) {
		if (offset <= g.start) return g.start;
		if (offset < g.end) return g.start;
	}
	return value.length;
}

function previousGraphemeAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0 || offset <= 0) return 0;
	const index = graphemeIndexAt(gs, offset);
	if (gs[index].start === offset) return index > 0 ? gs[index - 1].start : 0;
	return gs[index].start;
}

function nextGraphemeAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return 0;
	if (offset < gs[0].start) return gs[0].start;
	const index = graphemeIndexAt(gs, offset);
	return index + 1 < gs.length ? gs[index + 1].start : gs[gs.length - 1].end;
}

function afterGraphemeAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return 0;
	const index = graphemeIndexAt(gs, offset);
	if (offset < gs[index].end) return gs[index].end;
	if (index + 1 < gs.length) return gs[index + 1].end;
	return gs[index].end;
}

function previousGrapheme(value: string, offset: number): number {
	return previousGraphemeAt(graphemes(value), offset);
}

function nextGrapheme(value: string, offset: number): number {
	return nextGraphemeAt(graphemes(value), offset);
}

function afterGrapheme(value: string, offset: number): number {
	return afterGraphemeAt(graphemes(value), offset);
}

function lastGraphemeBefore(value: string, end: number): number {
	if (!value || end <= 0) return 0;
	return previousGrapheme(value, end);
}

function isAscii(value: string): boolean {
	for (let index = 0; index < value.length; index++) {
		if (value.charCodeAt(index) > 0x7f) return false;
	}
	return true;
}

function lastRepeatedAsciiGrapheme(register: string, count: number, end: number): number {
	const last = register.charCodeAt(register.length - 1);
	const previous = register.length > 1
		? register.charCodeAt(register.length - 2)
		: count > 1
			? last
			: -1;
	return end - (last === 10 && previous === 13 ? 2 : 1);
}

function lastCursorInRow(
	value: string,
	row: { readonly start: number; readonly end: number },
): number {
	return row.start === row.end ? row.start : lastGraphemeBefore(value, row.end);
}

function keyToken(key: EditorKey): string {
	const rawName = key.name ?? "";
	if (/^[a-z]$/i.test(rawName)) {
		if (rawName === rawName.toUpperCase() || key.shift) return rawName.toUpperCase();
		return rawName.toLowerCase();
	}
	// Kitty reports shifted punctuation by its base key name (for example,
	// Shift+9 is name "9" with sequence "("). Commands need the printable form.
	if (key.shift && key.sequence?.length === 1 && printableText(key)) return key.sequence;
	if (rawName) return rawName;
	if (key.sequence?.length === 1 && !key.ctrl && !key.meta && !key.option) {
		return key.sequence;
	}
	return "";
}

function printableText(key: EditorKey): string {
	if (key.ctrl || key.meta || key.option) return "";
	const candidate = key.sequence?.length
		? key.sequence
		: key.name?.length === 1
			? key.name
			: "";
	if (!candidate || candidate === "\r" || candidate === "\n" || candidate === "\t") return "";
	if ([...candidate].some((char) => char < " " || char === "\x7f")) return "";
	return candidate;
}

function cleanPending(state: EditorState): EditorState {
	return {
		...state,
		commandBuffer: "",
		countBuffer: "",
		operatorCount: 1,
		operatorCountExplicit: false,
		pendingKeys: [],
		emptyVisualSelection: false,
		insertAnchor: null,
	};
}

function countOf(state: EditorState): number {
	const count = Number.parseInt(state.countBuffer, 10);
	if (!Number.isFinite(count) || count <= 0) return 1;
	return Math.min(MAX_VIM_COUNT, count);
}

function appendCountDigit(buffer: string, digit: string): string {
	const current = buffer ? Number(buffer) : 0;
	if (current >= MAX_VIM_COUNT) return buffer;
	const next = Math.min(MAX_VIM_COUNT, current * 10 + Number(digit));
	return String(next);
}

function multiplyCounts(left: number, right: number): number {
	if (left >= MAX_VIM_COUNT || right >= MAX_VIM_COUNT) return MAX_VIM_COUNT;
	if (left > Math.floor(MAX_VIM_COUNT / right)) return MAX_VIM_COUNT;
	return Math.max(1, left * right);
}

function normalCount(state: EditorState): number {
	return Math.max(1, countOf(state));
}

function recipe(state: EditorState, key: EditorKey): EditorKey[] {
	return [...state.pendingKeys, key];
}

function wordClass(text: string, big: boolean): "space" | "word" | "punct" {
	if (/^\s$/u.test(text)) return "space";
	if (big || SMALL_WORD.test(text)) return "word";
	return "punct";
}

function graphemeIndexAt(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return -1;
	let low = 0;
	let high = gs.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (gs[middle].start <= offset) low = middle;
		else high = middle - 1;
	}
	return low;
}

function nextWordStartAt(gs: readonly Grapheme[], offset: number, big: boolean): number {
	if (gs.length === 0) return 0;
	const index = graphemeIndexAt(gs, offset);
	const currentClass = wordClass(gs[index].text, big);
	let end = index;
	while (end < gs.length && wordClass(gs[end].text, big) === currentClass) end++;
	while (end < gs.length && wordClass(gs[end].text, big) === "space") end++;
	return end < gs.length ? gs[end].start : gs[gs.length - 1].end;
}

function previousWordStartAt(gs: readonly Grapheme[], offset: number, big: boolean): number {
	if (gs.length === 0 || offset <= 0) return 0;
	let index = graphemeIndexAt(gs, offset);
	if (gs[index].start === offset && index > 0) index--;
	while (index > 0 && wordClass(gs[index].text, big) === "space") index--;
	const targetClass = wordClass(gs[index].text, big);
	while (index > 0 && wordClass(gs[index - 1].text, big) === targetClass) index--;
	return gs[index].start;
}

function wordEndAt(gs: readonly Grapheme[], offset: number, big: boolean): number {
	if (gs.length === 0) return 0;
	let index = graphemeIndexAt(gs, offset);
	if (index < 0) return 0;
	const last = gs[gs.length - 1].start;
	let currentClass = wordClass(gs[index].text, big);
	if (currentClass === "space") {
		while (index < gs.length && wordClass(gs[index].text, big) === "space") index++;
		if (index >= gs.length) return last;
		currentClass = wordClass(gs[index].text, big);
	} else {
		let end = index;
		while (end + 1 < gs.length && wordClass(gs[end + 1].text, big) === currentClass) end++;
		if (index < end) return gs[end].start;
		index = end + 1;
		while (index < gs.length && wordClass(gs[index].text, big) === "space") index++;
		if (index >= gs.length) return last;
		currentClass = wordClass(gs[index].text, big);
	}
	while (index + 1 < gs.length && wordClass(gs[index + 1].text, big) === currentClass) index++;
	return gs[index].start;
}

function previousWordEndAt(gs: readonly Grapheme[], offset: number, big: boolean): number {
	if (gs.length === 0 || offset <= 0) return 0;
	let index = graphemeIndexAt(gs, offset);
	const currentClass = wordClass(gs[index].text, big);
	if (currentClass !== "space") {
		while (index > 0 && wordClass(gs[index - 1].text, big) === currentClass) index--;
		index--;
	}
	while (index > 0 && wordClass(gs[index].text, big) === "space") index--;
	return gs[Math.max(0, index)].start;
}

function repeatMotion(
	gs: readonly Grapheme[],
	cursor: number,
	count: number,
	motion: (gs: readonly Grapheme[], offset: number) => number,
): number {
	let target = cursor;
	const steps = Math.min(count, gs.length + 1);
	for (let i = 0; i < steps; i++) {
		const next = motion(gs, target);
		if (next === target) break;
		target = next;
	}
	return target;
}

function forwardGraphemeEnd(gs: readonly Grapheme[], offset: number, count: number): number {
	if (gs.length === 0) return offset;
	const index = graphemeIndexAt(gs, offset);
	if (index < 0) return offset;
	const steps = Math.max(1, count);
	const end = index + steps - 1;
	return end < gs.length ? gs[end].end : gs[gs.length - 1].end;
}

function backwardGraphemeStart(gs: readonly Grapheme[], offset: number, count: number): number {
	if (gs.length === 0 || offset <= 0) return 0;
	const index = graphemeIndexAt(gs, offset);
	if (index < 0) return 0;
	const steps = Math.max(1, count);
	const start = gs[index].start === offset ? index - steps : index - steps + 1;
	return start < 0 ? 0 : gs[start].start;
}

function moveRows(state: EditorState, layout: CellLayout, direction: -1 | 1, count: number): number {
	const position = layout.cellAt(state.cursor);
	const targetRow = Math.max(0, Math.min(position.row + direction * count, layout.rowCount - 1));
	const row = layout.rows[targetRow];
	const target = layout.offsetAt(targetRow, position.cell);
	return row.start === row.end ? row.start : normalCursor(state.value, target);
}

/**
 * One-based rendered-row jump target for gg/G: clamped target row index.
 * Shared by plain, counted, visual, and operator jump forms. Not moveRows —
 * jumps land at the row start, never at the prior display column.
 */
function jumpRow(layout: CellLayout, oneBasedRow: number): number {
	return Math.max(0, Math.min(oneBasedRow - 1, layout.rowCount - 1));
}

/**
 * Linewise operator application over rows `cursorRow..targetRow` in either
 * direction. Delete consumes hard-newline separators via hardRowDeleteRange;
 * change/yank intentionally use only the CONTENT span between the first
 * row's start and the last row's end — internal hard newlines are included,
 * but no outer separator is ever consumed (unlike delete), so the edited
 * region keeps a stable row boundary and the register never carries an
 * unrelated trailing/leading newline.
 */
function linewiseOperator(
	state: EditorState,
	operation: string,
	layout: CellLayout,
	targetRow: number,
	keys: readonly EditorKey[],
): EditorState {
	const row = layout.rowIndexAt(state.cursor);
	const first = Math.min(row, targetRow);
	const last = Math.max(row, targetRow);
	if (operation === "d") {
		const range = hardRowDeleteRange(layout, first, last);
		return deleteNormal(state, range.start, range.end, keys);
	}
	const range = { start: layout.rows[first].start, end: layout.rows[last].end };
	if (operation === "c") return deleteForInsert(state, range.start, range.end, keys);
	return yankRange(state, range.start, range.end);
}

function rowRange(layout: CellLayout, cursor: number, count = 1): { start: number; end: number } {
	const row = layout.rowIndexAt(cursor);
	const last = Math.min(layout.rowCount - 1, row + Math.max(1, count) - 1);
	return { start: layout.rows[row].start, end: layout.rows[last].end };
}

/**
 * Linewise deletion range for hard-row operations (dd, counted dd, visual-line
 * d/x): the selected rows' content PLUS exactly one hard-newline separator.
 * Rows never contain the newline code unit (CellLayout invariant), so:
 * - a range ending before a `\n` consumes that trailing newline;
 * - a single-row range ending the document consumes its PRECEDING newline
 *   instead (deleting the last line leaves no phantom empty row);
 * - anything else is content-only — wrapped rows that do not reach a
 *   hard-line end must not consume unrelated text, and a multi-row selection
 *   reaching the document end has no separator of its own to remove.
 */
function hardRowDeleteRange(
	layout: CellLayout,
	firstRow: number,
	lastRow: number,
): { start: number; end: number } {
	const source = layout.source;
	const start = layout.rows[firstRow].start;
	const end = layout.rows[lastRow].end;
	if (end < source.length && source[end] === "\n") {
		return { start, end: end + 1 };
	}
	if (end === source.length && start > 0 && source[start - 1] === "\n") {
		return { start: start - 1, end };
	}
	return { start, end };
}

function commitValue(
	state: EditorState,
	value: string,
	cursor: number,
	register: string,
	change: readonly EditorKey[],
	mode: EditorMode = "normal",
): EditorState {
	return cleanPending({
		...state,
		value,
		cursor: mode === "insert" ? insertCursor(value, cursor) : normalCursor(value, cursor),
		mode,
		visualAnchor: null,
		register,
		undoStack: pushHistory(state.undoStack, snapshot(state)),
		redoStack: [],
		lastChange: [...change],
		recording: null,
		insertStart: null,
	});
}

function deleteForInsert(
	state: EditorState,
	start: number,
	end: number,
	keys: readonly EditorKey[],
): EditorState {
	const from = Math.max(0, Math.min(start, state.value.length));
	const to = Math.max(from, Math.min(end, state.value.length));
	const deleted = state.value.slice(from, to);
	return cleanPending({
		...state,
		value: state.value.slice(0, from) + state.value.slice(to),
		cursor: from,
		mode: "insert",
		visualAnchor: null,
		register: deleted,
		recording: [...keys],
		insertStart: snapshot(state),
	});
}

function deleteNormal(
	state: EditorState,
	start: number,
	end: number,
	keys: readonly EditorKey[],
): EditorState {
	const from = Math.max(0, Math.min(start, state.value.length));
	const to = Math.max(from, Math.min(end, state.value.length));
	if (from === to) return cleanPending(state);
	const deleted = state.value.slice(from, to);
	const value = state.value.slice(0, from) + state.value.slice(to);
	return commitValue(state, value, from, deleted, keys);
}

function yankRange(state: EditorState, start: number, end: number): EditorState {
	const from = Math.max(0, Math.min(start, state.value.length));
	const to = Math.max(from, Math.min(end, state.value.length));
	return cleanPending({
		...state,
		register: state.value.slice(from, to),
		mode: "normal",
		visualAnchor: null,
	});
}

function enterInsert(state: EditorState, cursor: number, keys: readonly EditorKey[]): EditorState {
	return cleanPending({
		...state,
		cursor: insertCursor(state.value, cursor),
		mode: "insert",
		visualAnchor: null,
		recording: [...keys],
		insertStart: snapshot(state),
	});
}

interface BalancedPair {
	readonly open: number;
	readonly close: number;
}

const PAIR_OBJECTS: Record<string, readonly [string, string]> = {
	"(": ["(", ")"],
	")": ["(", ")"],
	"[": ["[", "]"],
	"]": ["[", "]"],
	"{": ["{", "}"],
	"}": ["{", "}"],
	"<": ["<", ">"],
	">": ["<", ">"],
	b: ["(", ")"],
	B: ["{", "}"],
};

const QUOTE_OBJECTS = new Set(['"', "'", "`"]);

function balancedPairs(
	value: string,
	open: string,
	close: string,
): BalancedPair[] {
	const pairs: BalancedPair[] = [];
	const stack: number[] = [];
	for (let i = 0; i < value.length; i++) {
		const char = value[i];
		if (char === open) {
			stack.push(i);
		} else if (char === close && stack.length > 0) {
			pairs.push({ open: stack.pop() as number, close: i });
		}
	}
	return pairs;
}

function unescapedQuotePositions(value: string, quote: string): number[] {
	const positions: number[] = [];
	for (let i = 0; i < value.length; i++) {
		if (value[i] !== quote) continue;
		let backslashes = 0;
		for (let j = i - 1; j >= 0 && value[j] === "\\"; j--) backslashes++;
		if (backslashes % 2 === 0) positions.push(i);
	}
	return positions;
}

function selectPair(
	pairs: readonly BalancedPair[],
	cursor: number,
): BalancedPair | null {
	let containing: BalancedPair | null = null;
	for (const pair of pairs) {
		if (pair.open <= cursor && cursor <= pair.close) {
			if (
				!containing ||
				pair.close - pair.open < containing.close - containing.open
			) {
				containing = pair;
			}
		}
	}
	if (containing) return containing;
	let nearest: BalancedPair | null = null;
	let nearestDistance = Infinity;
	for (const pair of pairs) {
		const distance = pair.open > cursor
			? pair.open - cursor
			: cursor - pair.close - 1;
		if (distance < nearestDistance) {
			nearest = pair;
			nearestDistance = distance;
		}
	}
	return nearest;
}

function wordObjectRange(
	value: string,
	cursor: number,
	inner: boolean,
	big: boolean,
): { start: number; end: number } | null {
	const gs = graphemes(value);
	if (gs.length === 0) return null;
	let index = graphemeIndexAt(gs, cursor);
	while (index < gs.length && wordClass(gs[index].text, big) !== "word") index++;
	if (index >= gs.length) return null;
	let first = index;
	let last = index;
	while (first > 0 && wordClass(gs[first - 1].text, big) === "word") first--;
	while (last + 1 < gs.length && wordClass(gs[last + 1].text, big) === "word") last++;
	if (inner) return { start: gs[first].start, end: gs[last].end };
	const wordEnd = gs[last].end;
	let end = wordEnd;
	while (last + 1 < gs.length && wordClass(gs[last + 1].text, big) === "space") {
		last++;
		end = gs[last].end;
	}
	if (end > wordEnd) return { start: gs[first].start, end };
	while (first > 0 && wordClass(gs[first - 1].text, big) === "space") first--;
	return { start: gs[first].start, end };
}

export function resolveTextObject(
	value: string,
	cursor: number,
	inner: boolean,
	object: string,
): { start: number; end: number } | null {
	if (object === "w" || object === "W") {
		return wordObjectRange(value, cursor, inner, object === "W");
	}
	const pair = PAIR_OBJECTS[object];
	if (pair) {
		const found = selectPair(balancedPairs(value, pair[0], pair[1]), cursor);
		if (!found) return null;
		return inner
			? { start: found.open + 1, end: found.close }
			: { start: found.open, end: found.close + 1 };
	}
	if (QUOTE_OBJECTS.has(object)) {
		const positions = unescapedQuotePositions(value, object);
		const pairs: BalancedPair[] = [];
		for (let i = 0; i + 1 < positions.length; i++) {
			pairs.push({ open: positions[i], close: positions[i + 1] });
		}
		const found = selectPair(pairs, cursor);
		if (!found) return null;
		return inner
			? { start: found.open + 1, end: found.close }
			: { start: found.open, end: found.close + 1 };
	}
	return null;
}

function applyObject(
	state: EditorState,
	operation: string,
	range: { start: number; end: number },
	keys: readonly EditorKey[],
): EditorState {
	if (range.start === range.end) {
		if (operation === "v") {
			const point = normalCursor(state.value, range.start);
			return {
				...cleanPending(state),
				mode: "visual",
				visualAnchor: point,
				cursor: point,
				emptyVisualSelection: true,
			};
		}
		return cleanPending(state);
	}
	if (operation === "d") return deleteNormal(state, range.start, range.end, keys);
	if (operation === "c") return deleteForInsert(state, range.start, range.end, keys);
	if (operation === "y") return yankRange(state, range.start, range.end);
	return {
		...cleanPending({
			...state,
			mode: "visual",
			visualAnchor: range.start,
			cursor: normalCursor(state.value, lastGraphemeBefore(state.value, range.end)),
		}),
		pendingKeys: [...keys],
	};
}

function findTarget(
	state: EditorState,
	layout: CellLayout,
	motion: FindMotion,
	count: number,
): number {
	const row = layout.rowBoundsAt(state.cursor);
	const gs = graphemes(state.value).filter((g) => g.start >= row.start && g.end <= row.end);
	const current = gs.findIndex((g) => g.start === normalCursorAt(gs, state.cursor));
	const forward = motion.kind === "f" || motion.kind === "t";
	let index = current;
	let found = -1;
	for (let occurrence = 0; occurrence < count; occurrence++) {
		found = -1;
		if (forward) {
			for (let i = index + 1; i < gs.length; i++) {
				if (gs[i].text === motion.target) {
					found = i;
					break;
				}
			}
		} else {
			for (let i = index - 1; i >= 0; i--) {
				if (gs[i].text === motion.target) {
					found = i;
					break;
				}
			}
		}
		if (found < 0) return state.cursor;
		index = found;
	}
	if (motion.kind === "t") return found > 0 ? gs[found - 1].start : state.cursor;
	if (motion.kind === "T") return found + 1 < gs.length ? gs[found + 1].start : state.cursor;
	return gs[found].start;
}

function inverseFind(motion: FindMotion): FindMotion {
	const inverse = motion.kind === "f" ? "F" : motion.kind === "F" ? "f" : motion.kind === "t" ? "T" : "t";
	return { ...motion, kind: inverse };
}

function applyOperatorMotion(
	state: EditorState,
	operation: string,
	motion: string,
	count: number,
	layout: CellLayout,
	keys: readonly EditorKey[],
): EditorState {
	const gs = graphemes(state.value);
	let start = state.cursor;
	let end = state.cursor;
	if (motion === "w" || motion === "W") {
		end = repeatMotion(gs, state.cursor, count, (index, offset) =>
			nextWordStartAt(index, offset, motion === "W"));
	} else if (motion === "e" || motion === "E") {
		const target = repeatMotion(gs, state.cursor, count, (index, offset) =>
			wordEndAt(index, offset, motion === "E"));
		end = afterGraphemeAt(gs, target);
	} else if (motion === "b" || motion === "B") {
		start = repeatMotion(gs, state.cursor, count, (index, offset) =>
			previousWordStartAt(index, offset, motion === "B"));
		end = state.cursor;
	} else if (motion === "$" || motion === "D") {
		end = layout.rowBoundsAt(state.cursor).end;
	} else if (motion === "0") {
		start = layout.rowBoundsAt(state.cursor).start;
		end = state.cursor;
	} else if (motion === "h") {
		start = repeatMotion(gs, state.cursor, count, previousGraphemeAt);
		end = state.cursor;
	} else if (motion === "l") {
		end = forwardGraphemeEnd(gs, state.cursor, count);
	} else {
		return cleanPending(state);
	}
	if (operation === "d") return deleteNormal(state, start, end, keys);
	if (operation === "c") {
		if ((motion === "w" || motion === "W") && wordClass(gs[graphemeIndexAt(gs, state.cursor)]?.text ?? "", motion === "W") !== "space") {
			let target = state.cursor;
			for (let i = 0; i < count; i++) {
				const index = graphemeIndexAt(gs, target);
				const klass = wordClass(gs[index]?.text ?? "", motion === "W");
				const atClassEnd = index < 0 || index + 1 >= gs.length ||
					wordClass(gs[index + 1].text, motion === "W") !== klass;
				if (!atClassEnd) target = wordEndAt(gs, target, motion === "W");
				if (i + 1 < count) {
					const next = wordEndAt(gs, nextWordStartAt(gs, target, motion === "W"), motion === "W");
					if (next === target) break;
					target = next;
				}
			}
			end = afterGraphemeAt(gs, target);
		}
		return deleteForInsert(state, start, end, keys);
	}
	return yankRange(state, start, end);
}

function replayLastChange(state: EditorState, layout: CellLayout): EditorState {
	const change = state.lastChange;
	if (!change?.length) return cleanPending(state);
	const before = snapshot(state);
	let replayed = cleanPending({ ...state, recording: null, insertStart: null });
	for (const key of change) {
		const nextLayout = new CellLayout(replayed.value, layout.width);
		replayed = transitionEditor(replayed, key, nextLayout, true).state;
	}
	if (replayed.value === state.value) return cleanPending(state);
	return {
		...replayed,
		undoStack: pushHistory(state.undoStack, before),
		redoStack: [],
		lastChange: change,
	};
}

export function createEditorState(
	value = "",
	options: CreateEditorStateOptions = {},
): EditorState {
	const mode = options.mode ?? "insert";
	const requested = options.cursor ?? (mode === "insert" ? value.length : Math.max(0, value.length - 1));
	const state: EditorState = {
		value,
		cursor: mode === "insert" ? insertCursor(value, requested) : normalCursor(value, requested),
		mode,
		visualAnchor: null,
		insertAnchor: null,
		register: options.register ?? "",
		commandBuffer: "",
		countBuffer: "",
		operatorCount: 1,
		operatorCountExplicit: false,
		pendingKeys: [],
		undoStack: [],
		redoStack: [],
		lastChange: null,
		recording: mode === "insert" ? [{ name: "i", sequence: "i" }] : null,
		insertStart: null,
		lastFind: null,
		emptyVisualSelection: false,
		note: options.note ?? false,
		exActive: false,
		exBuffer: "",
	};
	if (mode !== "insert") return state;
	return {
		...state,
		insertStart: {
			value,
			cursor: normalCursor(value, Math.max(0, requested - 1)),
			mode: "normal",
			visualAnchor: null,
			register: state.register,
		},
	};
}

/** Half-open insert selection `[start, end)`, or null when none is active. */
function insertSelectionRange(state: EditorState): { start: number; end: number } | null {
	const anchor = state.insertAnchor;
	if (state.mode !== "insert" || anchor === null || anchor === state.cursor) return null;
	return { start: Math.min(anchor, state.cursor), end: Math.max(anchor, state.cursor) };
}

/**
 * Insert-mode wrapped-row movement preserving the terminal-cell column.
 * Unlike normal-mode moveRows the result is NOT clamped to a grapheme START:
 * an insert cursor may rest at the row end. offsetAt already returns grapheme
 * boundaries, so the raw offset is used without re-segmenting the value.
 */
function insertMoveRows(state: EditorState, layout: CellLayout, direction: -1 | 1): number {
	const position = layout.cellAt(state.cursor);
	const targetRow = Math.max(0, Math.min(position.row + direction, layout.rowCount - 1));
	return layout.offsetAt(targetRow, position.cell);
}

function isInsertWord(grapheme: Grapheme): boolean {
	return SMALL_WORD.test(grapheme.text);
}

/** Previous word start for an insert cursor, preserving legacy word/nonword behavior. */
function previousInsertWordBoundary(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0 || offset <= 0) return 0;
	let index = graphemeIndexAt(gs, previousGraphemeAt(gs, offset));
	while (index >= 0 && !isInsertWord(gs[index])) index--;
	while (index >= 0 && isInsertWord(gs[index])) index--;
	return index + 1 < gs.length ? gs[index + 1].start : 0;
}

/** Next word start, or the text end after the final word. */
function nextInsertWordBoundary(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0 || offset >= gs[gs.length - 1].end) {
		return gs.length === 0 ? 0 : gs[gs.length - 1].end;
	}
	let index = graphemeIndexAt(gs, offset);
	while (index < gs.length && isInsertWord(gs[index])) index++;
	while (index < gs.length && !isInsertWord(gs[index])) index++;
	return index < gs.length ? gs[index].start : gs[gs.length - 1].end;
}

/** Forward word-delete boundary for insert mode (Alt/Ctrl+Delete). */
function insertWordDeleteEnd(gs: readonly Grapheme[], offset: number): number {
	if (gs.length === 0) return 0;
	if (offset >= gs[gs.length - 1].end) return gs[gs.length - 1].end;
	let index = graphemeIndexAt(gs, offset);
	while (index < gs.length && !isInsertWord(gs[index])) index++;
	while (index < gs.length && isInsertWord(gs[index])) index++;
	return index < gs.length ? gs[index].start : gs[gs.length - 1].end;
}

/**
 * Insert-mode cursor/anchor move. `extend` grows the selection from the old
 * cursor (or anchors there); without it the selection collapses, and when a
 * collapse edge is given the cursor lands on that edge instead of `target`.
 */
function moveInsert(
	state: EditorState,
	target: number,
	extend: boolean,
	collapse?: "start" | "end",
): EditorState {
	const anchor = state.insertAnchor;
	const range = anchor === null
		? null
		: { start: Math.min(anchor, state.cursor), end: Math.max(anchor, state.cursor) };
	let next = target;
	if (!extend && range && collapse) next = range[collapse];
	const nextAnchor = extend ? (anchor ?? state.cursor) : null;
	if (next === state.cursor && nextAnchor === state.insertAnchor) return state;
	return {
		...state,
		cursor: next,
		insertAnchor: nextAnchor,
	};
}

function transitionInsert(
	state: EditorState,
	key: EditorKey,
	token: string,
	layout: CellLayout,
): EditorTransition {
	const alt = Boolean(key.meta || key.option || (key as { alt?: boolean }).alt);
	const extend = key.shift === true;
	const name = (key.name ?? "").toLowerCase();
	/** Record the key into the live insert session for dot replay. */
	const withKey = (next: EditorState): EditorState =>
		state.recording && next !== state
			? { ...next, recording: [...state.recording, key] }
			: next;
	/** Delete `[from, to)` (selection-aware callers pass the range directly). */
	const deleteSpan = (from: number, to: number): EditorTransition => {
		const value = state.value.slice(0, from) + state.value.slice(to);
		return {
			state: withKey({ ...state, value, cursor: from, insertAnchor: null }),
		};
	};
	/** Replace the active selection, or delete the given span when there is none. */
	const deleteSelectionOr = (from: number, to: number): EditorTransition => {
		const range = insertSelectionRange(state);
		if (range) return deleteSpan(range.start, range.end);
		if (from === to) return { state };
		return deleteSpan(from, to);
	};

	if (key.paste) {
		// Paste marker: insert the sequence verbatim at the insert cursor,
		// replacing an active selection. The content is already
		// profile-normalized upstream; it records into the insert session like
		// any typed text, so Esc commits it to history and "." can replay it.
		const text = key.sequence ?? "";
		if (!text) return { state };
		const range = insertSelectionRange(state);
		if (range) {
			const value = state.value.slice(0, range.start) + text + state.value.slice(range.end);
			return {
				state: withKey({
					...state,
					value,
					cursor: insertCursor(value, range.start + text.length),
					insertAnchor: null,
				}),
			};
		}
		const value = state.value.slice(0, state.cursor) + text + state.value.slice(state.cursor);
		return {
			state: withKey({
				...state,
				value,
				cursor: insertCursor(value, state.cursor + text.length),
			}),
		};
	}
	if (token === "escape") {
		const cursor = state.value
			? previousGraphemeAt(graphemes(state.value), state.cursor)
			: 0;
		const changed = state.insertStart !== null && state.value !== state.insertStart.value;
		return {
			state: cleanPending({
				...state,
				cursor,
				mode: "normal",
				visualAnchor: null,
				undoStack: changed
					? pushHistory(state.undoStack, state.insertStart as EditorSnapshot)
					: state.undoStack,
				redoStack: changed ? [] : state.redoStack,
				lastChange: changed && state.recording ? [...state.recording, key] : state.lastChange,
				recording: null,
				insertStart: null,
			}),
		};
	}
	if (token === "return" || token === "enter") {
		if (state.note) {
			// Note profile: Enter inserts a newline at the insert cursor
			// (replacing an active selection like any typing).
			const range = insertSelectionRange(state);
			const value = range
				? state.value.slice(0, range.start) + "\n" + state.value.slice(range.end)
				: state.value.slice(0, state.cursor) + "\n" + state.value.slice(state.cursor);
			return {
				state: withKey({
					...state,
					value,
					cursor: range ? insertCursor(value, range.start + 1) : state.cursor + 1,
					insertAnchor: range ? null : state.insertAnchor,
				}),
			};
		}
		return { state, effect: "submit" };
	}
	// Handle ordinary typing before indexing the existing value. Clamping the
	// resulting cursor segments the new value, so indexing both would scan the
	// full document twice for every inserted character.
	if (!key.ctrl && !alt) {
		const text = printableText(key);
		if (text) {
			const range = insertSelectionRange(state);
			if (range) {
				const value = state.value.slice(0, range.start) + text + state.value.slice(range.end);
				return {
					state: withKey({
						...state,
						value,
						cursor: insertCursor(value, range.start + text.length),
						insertAnchor: null,
					}),
				};
			}
			const value = state.value.slice(0, state.cursor) + text + state.value.slice(state.cursor);
			return {
				state: withKey({
					...state,
					value,
					cursor: insertCursor(value, state.cursor + text.length),
				}),
			};
		}
	}
	const gs = graphemes(state.value);
	if (key.ctrl) {
		switch (name) {
			case "a":
				return { state: withKey(moveInsert(state, 0, extend)) };
			case "e":
				return { state: withKey(moveInsert(state, state.value.length, extend)) };
			case "left":
				return { state: withKey(moveInsert(state, previousInsertWordBoundary(gs, state.cursor), extend, "start")) };
			case "right":
				return { state: withKey(moveInsert(state, nextInsertWordBoundary(gs, state.cursor), extend, "end")) };
			case "b":
				return { state: withKey(moveInsert(state, previousGraphemeAt(gs, state.cursor), extend, "start")) };
			case "f":
				return { state: withKey(moveInsert(state, nextGraphemeAt(gs, state.cursor), extend, "end")) };
			case "h":
				return deleteSelectionOr(previousGraphemeAt(gs, state.cursor), state.cursor);
			case "d":
				return deleteSelectionOr(state.cursor, afterGraphemeAt(gs, state.cursor));
			case "w":
			case "backspace":
				return deleteSelectionOr(previousInsertWordBoundary(gs, state.cursor), state.cursor);
			case "delete":
				return deleteSelectionOr(state.cursor, insertWordDeleteEnd(gs, state.cursor));
			case "u":
				return deleteSelectionOr(0, state.cursor);
			case "k":
				return deleteSelectionOr(state.cursor, state.value.length);
		}
	}
	if (alt) {
		switch (name) {
			case "left":
			case "b":
				return { state: withKey(moveInsert(state, previousInsertWordBoundary(gs, state.cursor), extend, "start")) };
			case "right":
			case "f":
				return { state: withKey(moveInsert(state, nextInsertWordBoundary(gs, state.cursor), extend, "end")) };
			case "backspace":
				return deleteSelectionOr(previousInsertWordBoundary(gs, state.cursor), state.cursor);
			case "delete":
			case "d":
				return deleteSelectionOr(state.cursor, insertWordDeleteEnd(gs, state.cursor));
		}
	}
	if (token === "backspace") {
		return deleteSelectionOr(previousGraphemeAt(gs, state.cursor), state.cursor);
	}
	if (token === "delete") {
		return deleteSelectionOr(state.cursor, afterGraphemeAt(gs, state.cursor));
	}
	if (token === "left") {
		return { state: withKey(moveInsert(state, previousGraphemeAt(gs, state.cursor), extend, "start")) };
	}
	if (token === "right") {
		const next = nextGraphemeAt(gs, state.cursor);
		return { state: withKey(moveInsert(state, next < state.cursor ? state.value.length : next, extend, "end")) };
	}
	if (token === "home") {
		return { state: withKey(moveInsert(state, 0, extend)) };
	}
	if (token === "end") {
		return { state: withKey(moveInsert(state, state.value.length, extend)) };
	}
	if (token === "up") {
		return { state: withKey(moveInsert(state, insertMoveRows(state, layout, -1), extend)) };
	}
	if (token === "down") {
		return { state: withKey(moveInsert(state, insertMoveRows(state, layout, 1), extend)) };
	}

	return { state };
}

function transitionVisual(
	state: EditorState,
	key: EditorKey,
	token: string,
	layout: CellLayout,
): EditorTransition {
	if (token === "escape") {
		return { state: cleanPending({ ...state, mode: "normal", visualAnchor: null }) };
	}
	if ((token === "i" || token === "a") && state.commandBuffer === "") {
		return {
			state: { ...state, commandBuffer: `v${token}`, pendingKeys: [...state.pendingKeys, key] },
		};
	}
	if (state.commandBuffer === "vi" || state.commandBuffer === "va") {
		const range = resolveTextObject(state.value, state.cursor, state.commandBuffer === "vi", token);
		return { state: range ? applyObject(state, "v", range, [...state.pendingKeys, key]) : cleanPending(state) };
	}
	if (state.commandBuffer === "g") {
		if (token === "g") {
			const cursor = layout.rows[jumpRow(layout, countOf(state))].start;
			return {
				state: {
					...cleanPending({ ...state, cursor }),
					pendingKeys: [...state.pendingKeys, key],
				},
			};
		}
		return { state: cleanPending(state) };
	}
	if (token === "g") {
		return {
			state: { ...state, commandBuffer: "g", pendingKeys: [...state.pendingKeys, key] },
		};
	}
	if (token === "G") {
		const explicit = state.countBuffer !== "";
		const cursor = layout.rows[jumpRow(layout, explicit ? countOf(state) : layout.rowCount)].start;
		return {
			state: {
				...cleanPending({ ...state, cursor }),
				pendingKeys: [...state.pendingKeys, key],
			},
		};
	}
	if (/^[1-9]$/.test(token) || (token === "0" && state.countBuffer)) {
		const countBuffer = appendCountDigit(state.countBuffer, token);
		return {
			state: {
				...state,
				countBuffer,
				pendingKeys: countBuffer === state.countBuffer
					? state.pendingKeys
					: [...state.pendingKeys, key],
			},
		};
	}

	const count = normalCount(state);
	let cursor = state.cursor;
	if (token === "h" || token === "left") {
		cursor = repeatMotion(graphemes(state.value), cursor, count, previousGraphemeAt);
	} else if (token === "l" || token === "right") {
		cursor = repeatMotion(graphemes(state.value), cursor, count, (index, offset) =>
			normalCursorAt(index, nextGraphemeAt(index, offset)));
	} else if (token === "j" || token === "down") {
		cursor = state.mode === "visual-line"
			? lastCursorInRow(state.value, layout.rows[Math.min(layout.rowCount - 1, layout.rowIndexAt(state.cursor) + count)])
			: moveRows(state, layout, 1, count);
	} else if (token === "k" || token === "up") {
		cursor = state.mode === "visual-line"
			? lastCursorInRow(state.value, layout.rows[Math.max(0, layout.rowIndexAt(state.cursor) - count)])
			: moveRows(state, layout, -1, count);
	} else if (token === "w" || token === "W") {
		const gs = graphemes(state.value);
		cursor = normalCursorAt(gs, repeatMotion(gs, cursor, count, (index, offset) =>
			nextWordStartAt(index, offset, token === "W")));
	} else if (token === "b" || token === "B") {
		const gs = graphemes(state.value);
		cursor = repeatMotion(gs, cursor, count, (index, offset) =>
			previousWordStartAt(index, offset, token === "B"));
	} else if (token === "e" || token === "E") {
		const gs = graphemes(state.value);
		cursor = repeatMotion(gs, cursor, count, (index, offset) =>
			wordEndAt(index, offset, token === "E"));
	} else if (token === "0") {
		cursor = layout.rowBoundsAt(cursor).start;
	} else if (token === "$") {
		cursor = lastCursorInRow(state.value, layout.rowBoundsAt(cursor));
	} else if (["d", "x", "y", "c"].includes(token)) {
		const anchor = state.visualAnchor ?? state.cursor;
		if (state.emptyVisualSelection) {
			return { state: cleanPending({ ...state, mode: "normal", visualAnchor: null }) };
		}
		const linewise = state.mode === "visual-line";
		const startRow = linewise
			? Math.min(layout.rowIndexAt(anchor), layout.rowIndexAt(state.cursor))
			: 0;
		const endRow = linewise
			? Math.max(layout.rowIndexAt(anchor), layout.rowIndexAt(state.cursor))
			: 0;
		const start = linewise
			? layout.rows[startRow].start
			: Math.min(anchor, state.cursor);
		const end = linewise
			? layout.rows[endRow].end
			: afterGrapheme(state.value, Math.max(anchor, state.cursor));
		const keys = [...state.pendingKeys, key];
		if (token === "y") return { state: yankRange(state, start, end) };
		if (token === "c") return { state: deleteForInsert(state, start, end, keys) };
		const range = linewise ? hardRowDeleteRange(layout, startRow, endRow) : { start, end };
		return { state: deleteNormal(state, range.start, range.end, keys) };
	} else {
		return { state: cleanPending(state) };
	}
	return {
		state: {
			...cleanPending({ ...state, cursor }),
			pendingKeys: [...state.pendingKeys, key],
		},
	};
}

function handlePending(
	state: EditorState,
	key: EditorKey,
	token: string,
	layout: CellLayout,
): EditorTransition | null {
	const command = state.commandBuffer;
	if (!command) return null;

	if (["f", "F", "t", "T"].includes(command)) {
		const target = printableText(key);
		if (!target) return { state: cleanPending(state) };
		const count = multiplyCounts(state.operatorCount, countOf(state));
		const motion: FindMotion = { kind: command as FindMotion["kind"], target, count };
		const cursor = findTarget(state, layout, motion, count);
		return { state: cleanPending({ ...state, cursor, lastFind: motion }) };
	}
	if (command === "r") {
		const replacement = printableText(key);
		if (!replacement || !state.value) return { state: cleanPending(state) };
		const count = multiplyCounts(state.operatorCount, countOf(state));
		const gs = graphemes(state.value);
		let index = graphemeIndexAt(gs, state.cursor);
		const start = gs[index]?.start ?? 0;
		let end = start;
		let inserted = "";
		for (let i = 0; i < count && index < gs.length; i++, index++) {
			end = gs[index].end;
			inserted += replacement;
		}
		return {
			state: commitValue(
				state,
				state.value.slice(0, start) + inserted + state.value.slice(end),
				start,
				state.register,
				[...state.pendingKeys, key],
			),
		};
	}
	if (command === "g") {
		if (token === "g") {
			const cursor = layout.rows[jumpRow(layout, multiplyCounts(state.operatorCount, countOf(state)))].start;
			return { state: cleanPending({ ...state, cursor }) };
		}
		if (token !== "e") return { state: cleanPending(state) };
		const cursor = repeatMotion(graphemes(state.value), state.cursor, multiplyCounts(state.operatorCount, countOf(state)), (index, offset) =>
			previousWordEndAt(index, offset, false));
		return { state: cleanPending({ ...state, cursor }) };
	}

	const operation = command[0];
	if (!["d", "c", "y"].includes(operation)) return null;
	if (command.length === 1 && (token === "i" || token === "a")) {
		return {
			state: {
				...state,
				commandBuffer: operation + token,
				pendingKeys: [...state.pendingKeys, key],
			},
		};
	}
	if (command.length === 2 && (command[1] === "i" || command[1] === "a")) {
		const range = resolveTextObject(state.value, state.cursor, command[1] === "i", token);
		return {
			state: range
				? applyObject(state, operation, range, [...state.pendingKeys, key])
				: cleanPending(state),
		};
	}
	if (command.length === 2 && command[1] === "g") {
		if (token !== "g") return { state: cleanPending(state) };
		return {
			state: linewiseOperator(
				state,
				operation,
				layout,
				jumpRow(layout, multiplyCounts(state.operatorCount, countOf(state))),
				[...state.pendingKeys, key],
			),
		};
	}
	if (/^[1-9]$/.test(token) || (token === "0" && state.countBuffer)) return null;
	if (token === operation) {
		const count = multiplyCounts(state.operatorCount, countOf(state));
		const keys = [...state.pendingKeys, key];
		const row = layout.rowIndexAt(state.cursor);
		const last = Math.min(layout.rowCount - 1, row + Math.max(1, count) - 1);
		if (operation === "d") {
			const range = hardRowDeleteRange(layout, row, last);
			return { state: deleteNormal(state, range.start, range.end, keys) };
		}
		const range = rowRange(layout, state.cursor, count);
		if (operation === "c") return { state: deleteForInsert(state, range.start, range.end, keys) };
		return { state: yankRange(state, range.start, range.end) };
	}
	if (token === "g") {
		return {
			state: {
				...state,
				commandBuffer: operation + "g",
				pendingKeys: [...state.pendingKeys, key],
			},
		};
	}
	if (token === "G") {
		// Explicit when a count preceded the operator (captured at operator
		// press into operatorCountExplicit) or sits between operator and
		// motion (countBuffer). Bare `dG` has neither and defaults to the
		// last row; `1dG`/`2dG`/`d2G` target that explicit row.
		const explicit = state.operatorCountExplicit || state.countBuffer !== "";
		return {
			state: linewiseOperator(
				state,
				operation,
				layout,
				explicit
					? jumpRow(layout, multiplyCounts(state.operatorCount, countOf(state)))
					: jumpRow(layout, layout.rowCount),
				[...state.pendingKeys, key],
			),
		};
	}
	return {
		state: applyOperatorMotion(
			state,
			operation,
			token,
			multiplyCounts(state.operatorCount, countOf(state)),
			layout,
			[...state.pendingKeys, key],
		),
	};
}

/** Editor-local Ex commands the note profile understands. */
const EX_COMMANDS = new Set(["w", "q", "q!", "wq"]);

/**
 * Editor-local Ex command line (note profile, opened by normal-mode `:`).
 * Printable keys append, Backspace edits, Escape cancels, Enter executes.
 * Known commands produce an "ex-command" effect (the component runs the
 * save/close callback); anything else keeps the line open with an error.
 */
function transitionEx(state: EditorState, key: EditorKey, token: string): EditorTransition {
	if (token === "escape") {
		return { state: cleanPending({ ...state, exActive: false, exBuffer: "" }) };
	}
	if (token === "backspace") {
		if (!state.exBuffer) return { state };
		return { state: { ...state, exBuffer: state.exBuffer.slice(0, -1) } };
	}
	if (token === "return" || token === "enter") {
		const buffer = state.exBuffer;
		if (EX_COMMANDS.has(buffer)) {
			return {
				state: cleanPending({ ...state, exActive: false, exBuffer: buffer }),
				effect: "ex-command",
			};
		}
		return {
			state: { ...state, exActive: true, exBuffer: buffer },
			effect: "ex-error",
		};
	}
	const text = printableText(key);
	if (!text) return { state };
	return { state: { ...state, exBuffer: state.exBuffer + text } };
}

function transitionNormal(
	state: EditorState,
	key: EditorKey,
	token: string,
	layout: CellLayout,
): EditorTransition {
	const pending = handlePending(state, key, token, layout);
	if (pending) return pending;

	// Note profile: normal-mode ':' opens the editor-local Ex command line.
	// It stays local — it never touches the app's global CommandMode.
	if (state.note && token === ":" && !state.exActive) {
		return { state: cleanPending({ ...state, exActive: true, exBuffer: "" }) };
	}

	if (/^[1-9]$/.test(token) || (token === "0" && state.countBuffer)) {
		const countBuffer = appendCountDigit(state.countBuffer, token);
		return {
			state: {
				...state,
				countBuffer,
				pendingKeys: countBuffer === state.countBuffer
					? state.pendingKeys
					: [...state.pendingKeys, key],
			},
		};
	}

	const count = normalCount(state);
	const currentRecipe = recipe(state, key);
	if (token === "return" || token === "enter") {
		if (state.note) {
			// Note profile: Enter behaves like j (one rendered row down) and
			// must NEVER submit — the composer's submit stays composer-only.
			return {
				state: cleanPending({ ...state, cursor: moveRows(state, layout, 1, count) }),
			};
		}
		return { state, effect: "submit" };
	}
	if (token === "escape") return { state: cleanPending(state) };
	if (token === "i") return { state: enterInsert(state, state.cursor, currentRecipe) };
	if (token === "a") return { state: enterInsert(state, afterGrapheme(state.value, state.cursor), currentRecipe) };
	if (token === "A") return { state: enterInsert(state, layout.rowBoundsAt(state.cursor).end, currentRecipe) };
	if (token === "I") return { state: enterInsert(state, layout.rowBoundsAt(state.cursor).start, currentRecipe) };
	if (token === "v") {
		return {
			state: {
				...cleanPending({ ...state, mode: "visual", visualAnchor: state.cursor }),
				pendingKeys: currentRecipe,
			},
		};
	}
	if (token === "V") {
		const row = layout.rowBoundsAt(state.cursor);
		return {
			state: {
				...cleanPending({
					...state,
					mode: "visual-line",
					visualAnchor: row.start,
					cursor: lastCursorInRow(state.value, row),
				}),
				pendingKeys: currentRecipe,
			},
		};
	}

	let cursor = state.cursor;
	if (token === "h" || token === "left") {
		cursor = repeatMotion(graphemes(state.value), cursor, count, previousGraphemeAt);
	} else if (token === "l" || token === "right") {
		cursor = repeatMotion(graphemes(state.value), cursor, count, (index, offset) =>
			normalCursorAt(index, nextGraphemeAt(index, offset)));
	} else if (token === "j" || token === "down") {
		cursor = moveRows(state, layout, 1, count);
	} else if (token === "k" || token === "up") {
		cursor = moveRows(state, layout, -1, count);
	} else if (token === "0") {
		cursor = layout.rowBoundsAt(cursor).start;
	} else if (token === "$") {
		cursor = lastCursorInRow(state.value, layout.rowBoundsAt(cursor));
	} else if (token === "w" || token === "W") {
		const gs = graphemes(state.value);
		cursor = normalCursorAt(gs, repeatMotion(gs, cursor, count, (index, offset) =>
			nextWordStartAt(index, offset, token === "W")));
	} else if (token === "b" || token === "B") {
		const gs = graphemes(state.value);
		cursor = repeatMotion(gs, cursor, count, (index, offset) =>
			previousWordStartAt(index, offset, token === "B"));
	} else if (token === "e" || token === "E") {
		const gs = graphemes(state.value);
		cursor = repeatMotion(gs, cursor, count, (index, offset) =>
			wordEndAt(index, offset, token === "E"));
	} else if (token === "g") {
		return {
			state: {
				...state,
				commandBuffer: "g",
				operatorCount: count,
				operatorCountExplicit: state.countBuffer !== "",
				countBuffer: "",
				pendingKeys: currentRecipe,
			},
		};
	} else if (token === "G") {
		const explicit = state.countBuffer !== "";
		const cursor = layout.rows[jumpRow(layout, explicit ? count : layout.rowCount)].start;
		return { state: cleanPending({ ...state, cursor }) };
	} else if (["f", "F", "t", "T", "r"].includes(token)) {
		return {
			state: {
				...state,
				commandBuffer: token,
				operatorCount: count,
				operatorCountExplicit: state.countBuffer !== "",
				countBuffer: "",
				pendingKeys: currentRecipe,
			},
		};
	} else if (token === ";" || token === ",") {
		if (!state.lastFind) return { state: cleanPending(state) };
		const motion = token === ";" ? state.lastFind : inverseFind(state.lastFind);
		cursor = findTarget(state, layout, motion, count);
	} else if (["d", "c", "y"].includes(token)) {
		return {
			state: {
				...state,
				commandBuffer: token,
				operatorCount: count,
				operatorCountExplicit: state.countBuffer !== "",
				countBuffer: "",
				pendingKeys: currentRecipe,
			},
		};
	} else if (token === "x") {
		const gs = graphemes(state.value);
		return { state: deleteNormal(state, state.cursor, forwardGraphemeEnd(gs, state.cursor, count), currentRecipe) };
	} else if (token === "X") {
		const gs = graphemes(state.value);
		return { state: deleteNormal(state, backwardGraphemeStart(gs, state.cursor, count), state.cursor, currentRecipe) };
	} else if (token === "s") {
		const gs = graphemes(state.value);
		return { state: deleteForInsert(state, state.cursor, forwardGraphemeEnd(gs, state.cursor, count), currentRecipe) };
	} else if (token === "S") {
		const range = rowRange(layout, state.cursor);
		return { state: deleteForInsert(state, range.start, range.end, currentRecipe) };
	} else if (token === "D" || token === "C") {
		const end = layout.rowBoundsAt(state.cursor).end;
		return {
			state: token === "D"
				? deleteNormal(state, state.cursor, end, currentRecipe)
				: deleteForInsert(state, state.cursor, end, currentRecipe),
		};
	} else if (token === "p" || token === "P") {
		if (!state.register) return { state: cleanPending(state) };
		// An EXPLICIT count drives allocation here. Check by division before
		// String.repeat: reject counted inserts that would add more than 4 MiB
		// of UTF-16 code units, atomically — no text, register, or history
		// change, and no dot recipe recorded. An uncounted single put is
		// always allowed, regardless of register size.
		if (
			state.countBuffer !== "" &&
			count > Math.floor(MAX_COUNTED_INSERT_CODE_UNITS / state.register.length)
		) {
			return { state: cleanPending(state), status: VIM_COUNT_TOO_LARGE };
		}
		const at = token === "p" ? afterGrapheme(state.value, state.cursor) : state.cursor;
		const inserted = state.register.repeat(count);
		const value = state.value.slice(0, at) + inserted + state.value.slice(at);
		const insertedEnd = at + inserted.length;
		const cursor = inserted.length > 1 && isAscii(state.register)
			? lastRepeatedAsciiGrapheme(state.register, count, insertedEnd)
			: lastGraphemeBefore(value, insertedEnd);
		return {
			state: commitValue(
				state,
				value,
				cursor,
				state.register,
				currentRecipe,
			),
		};
	} else if (token === "~") {
		const gs = graphemes(state.value);
		if (gs.length === 0) return { state: cleanPending(state) };
		const index = graphemeIndexAt(gs, state.cursor);
		const steps = Math.min(count, gs.length - index);
		const toggled: string[] = [];
		let toggledLength = 0;
		for (let i = 0; i < steps; i++) {
			const g = gs[index + i];
			const replacement = g.text === g.text.toLocaleUpperCase()
				? g.text.toLocaleLowerCase()
				: g.text.toLocaleUpperCase();
			toggled.push(replacement);
			toggledLength += replacement.length;
		}
		const start = gs[index].start;
		const end = gs[index + steps - 1].end;
		const finalCursor = start + toggledLength - toggled[toggled.length - 1].length;
		const value = state.value.slice(0, start) + toggled.join("") + state.value.slice(end);
		return {
			state: value === state.value
				? cleanPending(state)
				: commitValue(state, value, finalCursor, state.register, currentRecipe),
		};
	} else if (token === "u") {
		const previous = state.undoStack[state.undoStack.length - 1];
		if (!previous) return { state: cleanPending(state) };
		return {
			state: restore(state, previous, {
				undoStack: state.undoStack.slice(0, -1),
				redoStack: pushHistory(state.redoStack, snapshot(state)),
				mode: "normal",
				visualAnchor: null,
				register: state.register,
				lastChange: state.lastChange,
				lastFind: state.lastFind,
			}),
		};
	} else if (token === ".") {
		return { state: replayLastChange(state, layout) };
	} else {
		return { state: cleanPending(state) };
	}
	return { state: cleanPending({ ...state, cursor }) };
}

export function transitionEditor(
	state: EditorState,
	key: EditorKey,
	layout: CellLayout,
	replaying = false,
): EditorTransition {
	if (
		key.ctrl &&
		!key.meta &&
		!key.option &&
		(key.name ?? "").toLowerCase() === "c"
	) {
		if (state.exActive) {
			// Ctrl+C cancels the editor-local Ex line like Escape.
			return { state: cleanPending({ ...state, exActive: false, exBuffer: "" }) };
		}
		if (state.mode === "insert") return transitionInsert(state, key, "escape", layout);
		if (state.mode === "visual" || state.mode === "visual-line") {
			return transitionVisual(state, key, "escape", layout);
		}
		return transitionNormal(state, key, "escape", layout);
	}
	if (key.ctrl && state.mode === "normal" && (key.name ?? "").toLowerCase() === "r") {
		const next = state.redoStack[state.redoStack.length - 1];
		if (!next) return { state: cleanPending(state) };
		return {
			state: restore(state, next, {
				undoStack: pushHistory(state.undoStack, snapshot(state)),
				redoStack: state.redoStack.slice(0, -1),
				mode: "normal",
				visualAnchor: null,
				register: state.register,
				lastChange: state.lastChange,
				lastFind: state.lastFind,
			}),
		};
	}
	// Paste is an insert-mode text insertion. In normal/visual modes it is a
	// safe no-op that never toggles anything (the component also guards this).
	if (key.paste) {
		if (state.mode !== "insert") return { state: cleanPending(state) };
		return transitionInsert(state, key, "", layout);
	}
	if (state.mode !== "insert" && (key.ctrl || key.meta || key.option)) {
		return { state: cleanPending(state) };
	}
	const token = keyToken(key);
	if (state.exActive) return transitionEx(state, key, token);
	if (state.mode === "insert") return transitionInsert(state, key, token, layout);
	if (state.mode === "visual" || state.mode === "visual-line") {
		return transitionVisual(state, key, token, layout);
	}
	const result = transitionNormal(state, key, token, layout);
	if (!replaying) return result;
	return { ...result, state: { ...result.state, lastChange: state.lastChange } };
}

const INSERT_SESSION_KEY: EditorKey = { name: "i", sequence: "i" };

/**
 * Reconcile a controlled external value into the editor. Equal values return
 * the SAME state object. A genuine replacement is exactly one undoable
 * replacement: it commits an in-progress CHANGED insert session first (so the
 * prior insert edit stays separately undoable), pushes one bounded snapshot,
 * clears redo and pending/visual/insert/Ex state, preserves
 * register/lastChange/lastFind/profile/current mode, and clamps the cursor
 * grapheme-safely (insert at the new end, noninsert at the final grapheme).
 * Later insert typing starts a FRESH session — one undo unit, dot-repeatable.
 */
export function reconcileEditorValue(state: EditorState, value: string): EditorState {
	if (state.value === value) return state;
	let undoStack = state.undoStack;
	if (
		state.mode === "insert" &&
		state.insertStart !== null &&
		state.value !== state.insertStart.value
	) {
		undoStack = pushHistory(undoStack, state.insertStart);
	}
	const next = cleanPending({
		...state,
		value,
		cursor: state.mode === "insert"
			? insertCursor(value, value.length)
			: normalCursor(value, value.length),
		visualAnchor: null,
		undoStack: pushHistory(undoStack, snapshot(state)),
		redoStack: [],
		exActive: false,
		exBuffer: "",
		recording: state.mode === "insert" ? [INSERT_SESSION_KEY] : null,
		insertStart: state.mode === "insert"
			? {
					value,
					cursor: normalCursor(value, Math.max(0, value.length - 1)),
					mode: "normal",
					visualAnchor: null,
					register: state.register,
				}
			: null,
	});
	return next;
}

/**
 * Toggle Vim editing on/off without recreating the state. Disabling from
 * normal/visual enters insert presentation (clearing pending/visual/Ex
 * selections, preserving value/cursor/register/undo/redo/lastChange);
 * disabling from insert mode is a no-op that keeps the live selection.
 * Re-enabling preserves the current state, including an insert session that
 * may contain plain-mode edits.
 */
export function setEditorVimEnabled(state: EditorState, enabled: boolean): EditorState {
	if (!enabled) {
		if (state.mode === "insert") {
			if (!state.exActive && !state.exBuffer) return state;
			return { ...state, exActive: false, exBuffer: "" };
		}
		return enterInsert(
			{ ...state, exActive: false, exBuffer: "" },
			state.cursor,
			[INSERT_SESSION_KEY],
		);
	}
	if (state.mode !== "insert") return state;
	const cursor = insertCursor(state.value, state.cursor);
	if (
		cursor === state.cursor &&
		state.insertAnchor === null &&
		!state.exActive &&
		!state.exBuffer
	) {
		return state;
	}
	return {
		...state,
		cursor,
		insertAnchor: null,
		exActive: false,
		exBuffer: "",
	};
}
