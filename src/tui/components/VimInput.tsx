/**
 * VimInput - Full vim emulation for text input, with visual line wrapping.
 *
 * Features:
 * - Normal mode: h/l/w/b/e navigation, x/d deletion, y/p yank/paste
 * - Text objects: d/c/y/v with i/a + w ( ) [ ] { } " ' — diw, ci(, yiw, va", viB …
 * - Insert mode: typing at the VIM cursor (the old code delegated to a native
 *   <input> whose cursor was pinned to the END, so `cw` deleted the word and
 *   then typed at the end of the line)
 * - Visual mode: selection with v/V + text objects (vi(, va", viw)
 * - Wrapping: the text wraps at the panel width and the box grows up to
 *   MAX_ROWS; beyond that the viewport pins to the edit line and a scrollbar
 *   appears on the right. Up/down arrows move across wrapped lines.
 * - Paste support (OS paste via the usePaste hook, inserted at the cursor)
 * - vimMode=false: plain insert-only editing (no normal/visual commands) —
 *   the Chat tab's VIM/INS mouse toggle switches between the two.
 */

import { TextAttributes } from "@opentui/core";
import { createSignal, createEffect, Show, For } from "solid-js";
import { useKeyboard, usePaste, useRenderer } from "@opentui/solid";
import { isAnyOverlayOpen } from "../stores/appStore";

type VimMode = "normal" | "insert" | "visual" | "visual-line";

interface VimInputProps {
	value: string;
	onInput: (value: string) => void;
	onSubmit: () => void;
	enabled: boolean;
	focused: boolean;
	placeholder?: string;
	isStreaming?: boolean;
	/** false = plain insert-only editing (the chat's VIM/INS mouse toggle). */
	vimMode?: boolean;
}

// Word boundary helpers
function isWordChar(c: string): boolean {
	return /[\w]/.test(c);
}

function findWordEnd(text: string, pos: number): number {
	if (pos >= text.length - 1) return text.length - 1;
	let i = pos + 1;
	// Skip current word
	while (i < text.length && isWordChar(text[i])) i++;
	// Skip whitespace
	while (i < text.length && !isWordChar(text[i])) i++;
	// Find end of next word
	while (i < text.length && isWordChar(text[i])) i++;
	return Math.max(0, i - 1);
}

function findWordStart(text: string, pos: number): number {
	if (pos <= 0) return 0;
	let i = pos - 1;
	// Skip whitespace before
	while (i > 0 && !isWordChar(text[i])) i--;
	// Find start of word
	while (i > 0 && isWordChar(text[i - 1])) i--;
	return i;
}

function findNextWord(text: string, pos: number): number {
	if (pos >= text.length - 1) return text.length - 1;
	let i = pos;
	// Skip current word
	while (i < text.length && isWordChar(text[i])) i++;
	// Skip whitespace
	while (i < text.length && !isWordChar(text[i])) i++;
	return Math.min(i, text.length - 1);
}

/** Previous word start for an insert cursor (whose range is 0..text.length). */
function previousWordBoundary(text: string, pos: number): number {
	let i = Math.max(0, Math.min(pos, text.length));
	while (i > 0 && !isWordChar(text[i - 1])) i--;
	while (i > 0 && isWordChar(text[i - 1])) i--;
	return i;
}

/** Next word start, or text.length after the final word. */
function nextWordBoundary(text: string, pos: number): number {
	let i = Math.max(0, Math.min(pos, text.length));
	while (i < text.length && isWordChar(text[i])) i++;
	while (i < text.length && !isWordChar(text[i])) i++;
	return i;
}

/** End of the word at/after an insert cursor, used by Alt/Ctrl+Delete. */
function nextWordDeleteBoundary(text: string, pos: number): number {
	let i = Math.max(0, Math.min(pos, text.length));
	while (i < text.length && !isWordChar(text[i])) i++;
	while (i < text.length && isWordChar(text[i])) i++;
	return i;
}

// =============================================================================
// Text objects — diw/daw, ci(/ca(, yi"/ya", vi{/va{ …
// =============================================================================

/** The word under (or after) the cursor. */
function wordRange(text: string, pos: number): { start: number; end: number } | null {
	// Cursor on whitespace → the NEXT word (the old code walked back over the
	// preceding word instead, so diw from a space deleted the previous word).
	if (!isWordChar(text[pos] ?? "")) {
		const next = findNextWord(text, pos);
		if (!isWordChar(text[next] ?? "")) return null;
		pos = next;
	}
	let start = pos;
	while (start > 0 && isWordChar(text[start - 1])) start--;
	let end = pos;
	while (end < text.length - 1 && isWordChar(text[end + 1])) end++;
	return { start, end };
}

/** Nearest matching delimiter pair enclosing (at or before) pos. */
function enclosingPair(
	text: string,
	pos: number,
	open: string,
	close: string,
): { start: number; end: number } | null {
	let openIdx = -1;
	for (let i = pos; i >= 0; i--) {
		if (text[i] === open) {
			openIdx = i;
			break;
		}
	}
	if (openIdx < 0) return null;
	let depth = 0;
	for (let i = openIdx; i < text.length; i++) {
		if (text[i] === open) depth++;
		else if (text[i] === close) {
			depth--;
			if (depth === 0) return { start: openIdx, end: i };
		}
	}
	return null;
}

/** Nearest enclosing quote pair (the quote at/before pos, then its mate). */
function enclosingQuotes(
	text: string,
	pos: number,
	q: string,
): { start: number; end: number } | null {
	let openIdx = -1;
	for (let i = pos; i >= 0; i--) {
		if (text[i] === q) {
			openIdx = i;
			break;
		}
	}
	if (openIdx < 0) return null;
	const closeIdx = text.indexOf(q, openIdx + 1);
	if (closeIdx < 0) return null;
	return { start: openIdx, end: closeIdx };
}

/**
 * Resolve a text object at `pos` to an inclusive [start, end] range.
 * `inner` = the i (inside) variant; `a` (around) includes the delimiters /
 * trailing whitespace. Returns null when the object isn't present.
 */
function resolveObject(
	text: string,
	pos: number,
	inner: boolean,
	obj: string,
): { start: number; end: number } | null {
	switch (obj) {
		case "w": {
			const w = wordRange(text, pos);
			if (!w) return null;
			if (inner) return w;
			// Around the word: include trailing whitespace (vim: one run), else
			// the leading whitespace when the word ends the line.
			let end = w.end;
			while (end < text.length - 1 && !isWordChar(text[end + 1])) end++;
			if (end > w.end) return { start: w.start, end };
			let start = w.start;
			while (start > 0 && !isWordChar(text[start - 1])) start--;
			return { start, end: w.end };
		}
		case "(":
		case ")":
		case "b": {
			const p = enclosingPair(text, pos, "(", ")");
			if (!p) return null;
			return inner ? { start: p.start + 1, end: Math.max(p.start, p.end - 1) } : p;
		}
		case "[":
		case "]": {
			const p = enclosingPair(text, pos, "[", "]");
			if (!p) return null;
			return inner ? { start: p.start + 1, end: Math.max(p.start, p.end - 1) } : p;
		}
		case "{":
		case "}":
		case "B": {
			const p = enclosingPair(text, pos, "{", "}");
			if (!p) return null;
			return inner ? { start: p.start + 1, end: Math.max(p.start, p.end - 1) } : p;
		}
		case '"':
		case "'": {
			const q = enclosingQuotes(text, pos, obj);
			if (!q) return null;
			return inner ? { start: q.start + 1, end: Math.max(q.start, q.end - 1) } : q;
		}
	}
	return null;
}

const OBJECT_KEYS = new Set(["w", "(", ")", "b", "[", "]", "{", "}", "B", '"', "'"]);

// =============================================================================
// Wrapping — the input grows with the message, then scrolls internally.
// =============================================================================

const MAX_ROWS = 4;

/**
 * Greedy word-wrap of the flat value into display lines. Breaks at the last
 * space inside each width-wide chunk (hard-breaks overlong words). Lines are
 * EXACT slices of the original, so a flat cursor index maps 1:1 to (row, col).
 */
function wrapText(text: string, width: number): string[] {
	if (!text) return [""];
	if (text.length <= width) return [text];
	const lines: string[] = [];
	let start = 0;
	while (start < text.length) {
		const chunk = text.slice(start, start + width);
		if (chunk.length < width) {
			lines.push(chunk);
			break;
		}
		const sp = chunk.lastIndexOf(" ");
		if (sp > 0) {
			// Break AFTER the space — the wrapped line keeps its trailing space
			// (a leading-space next line is ugly and breaks the 1:1 mapping).
			lines.push(chunk.slice(0, sp + 1));
			start += sp + 1;
		} else {
			lines.push(chunk);
			start += width;
		}
	}
	return lines.length ? lines : [""];
}

/** Line start offsets for a wrapped set (flat position → line lookup). */
function lineOffsets(lines: string[]): number[] {
	const offs: number[] = [];
	let acc = 0;
	for (const l of lines) {
		offs.push(acc);
		acc += l.length;
	}
	return offs;
}

/**
 * Move the flat cursor one VISUAL line up (dir=-1) or down (dir=1) across the
 * wrapped text, preserving the column and clamping to the target line's end
 * (vim j/k semantics). No-op on the first/last line or single-line text.
 */
export function moveAcrossLines(
	flat: number,
	dir: -1 | 1,
	lines: string[],
	offsets: number[],
): number {
	if (lines.length <= 1) return flat;
	let line = 0;
	for (let i = 0; i < offsets.length; i++) {
		if (flat < offsets[i]) break;
		line = i;
	}
	const col = Math.max(0, Math.min(flat - offsets[line], lines[line].length));
	const target = Math.max(0, Math.min(line + dir, lines.length - 1));
	return offsets[target] + Math.max(0, Math.min(col, lines[target].length));
}

// Exported for unit tests (the text-object + motion geometry is pure).
export {
	resolveObject,
	findNextWord,
	findWordStart,
	findWordEnd,
	previousWordBoundary,
	nextWordBoundary,
	nextWordDeleteBoundary,
	wrapText,
};

// =============================================================================
// Component
// =============================================================================

export function VimInput(props: VimInputProps) {
	const renderer = useRenderer();
	const vimOn = () => props.vimMode !== false;
	const [mode, setMode] = createSignal<VimMode>("insert");
	const [cursor, setCursor] = createSignal(props.value.length);
	const [visualStart, setVisualStart] = createSignal(0);
	const [selectionAnchor, setSelectionAnchor] = createSignal<number | null>(null);
	const [register, setRegister] = createSignal("");
	const [commandBuffer, setCommandBuffer] = createSignal("");
	let previousValue = props.value;
	let pendingInputValue: string | null = null;

	const emitInput = (value: string): void => {
		pendingInputValue = value;
		props.onInput(value);
	};

	// Wrap width: the chat panel is the centre of a 3-panel layout. Terminal
	// widths vary 80-200+, so derive from the renderer and clamp.
	const wrapWidth = () => Math.max(24, Math.min(72, renderer.width - 64));

	// Wrapped display lines + flat↔(row,col) mapping (recomputed per render).
	const lines = () => wrapText(props.value || "", wrapWidth());
	const offsets = () => lineOffsets(lines());

	const flatToLineCol = (pos: number): { line: number; col: number } => {
		const offs = offsets();
		const ls = lines();
		if (offs.length === 0) return { line: 0, col: 0 };
		let line = 0;
		for (let i = 0; i < offs.length; i++) {
			if (pos < offs[i]) break;
			line = i;
		}
		const col = Math.max(0, Math.min(pos - offs[line], ls[line].length));
		return { line, col };
	};

	const lineColToFlat = (line: number, col: number): number => {
		const offs = offsets();
		const ls = lines();
		const li = Math.max(0, Math.min(line, ls.length - 1));
		return offs[li] + Math.max(0, Math.min(col, ls[li].length));
	};

	// Sync cursor when value changes externally
	createEffect(() => {
		const value = props.value;
		const valueChanged = value !== previousValue;
		if (valueChanged) {
			const internalEdit = pendingInputValue === value;
			previousValue = value;
			pendingInputValue = null;
			if (!internalEdit) {
				setCursor(mode() === "insert" ? value.length : Math.max(0, value.length - 1));
				setSelectionAnchor(null);
				return;
			}
		}
		const len = value.length;
		const maxCursor = mode() === "insert" ? len : Math.max(0, len - 1);
		if (cursor() > maxCursor) setCursor(maxCursor);
		const anchor = selectionAnchor();
		if (anchor !== null && anchor > len) setSelectionAnchor(len);
	});

	// Turning vim off must always restore the plain insert editor, even if the
	// toggle happened while VimInput was in normal/visual mode.
	createEffect(() => {
		if (vimOn() || mode() === "insert") return;
		setMode("insert");
		setCommandBuffer("");
		setSelectionAnchor(null);
	});

	// Core operations
	const insertSelection = (): { start: number; end: number } | null => {
		const anchor = selectionAnchor();
		if (mode() !== "insert" || anchor === null || anchor === cursor()) return null;
		return {
			start: Math.min(anchor, cursor()),
			end: Math.max(anchor, cursor()),
		};
	};

	const deleteInsertRange = (start: number, end: number): boolean => {
		const from = Math.max(0, Math.min(start, props.value.length));
		const to = Math.max(from, Math.min(end, props.value.length));
		if (from === to) return false;
		emitInput(props.value.slice(0, from) + props.value.slice(to));
		setCursor(from);
		setSelectionAnchor(null);
		return true;
	};

	const deleteInsertSelection = (): boolean => {
		const range = insertSelection();
		return range ? deleteInsertRange(range.start, range.end) : false;
	};

	const moveInsertCursor = (
		target: number,
		extend: boolean,
		collapse?: "start" | "end",
	) => {
		let next = Math.max(0, Math.min(target, props.value.length));
		const range = insertSelection();
		if (!extend && range && collapse) next = range[collapse];
		if (extend) {
			if (selectionAnchor() === null) setSelectionAnchor(cursor());
		} else {
			setSelectionAnchor(null);
		}
		setCursor(next);
	};

	const deleteRange = (start: number, end: number) => {
		const text = props.value;
		const deleted = text.slice(start, end + 1);
		const newText = text.slice(0, start) + text.slice(end + 1);
		emitInput(newText);
		setRegister(deleted);
		// Cursor sits at the deletion point, clamped into the text. The old
		// Math.min(start, len - 1) went to -1 when the text became empty.
		setCursor(Math.max(0, Math.min(start, Math.max(0, newText.length - 1))));
	};

	const yank = (start: number, end: number) => {
		const text = props.value;
		setRegister(text.slice(Math.min(start, end), Math.max(start, end) + 1));
	};

	const paste = (after: boolean) => {
		const text = props.value;
		const reg = register();
		if (!reg) return;
		const pos = after ? cursor() + 1 : cursor();
		const newText = text.slice(0, pos) + reg + text.slice(pos);
		emitInput(newText);
		setCursor(pos + reg.length - 1);
	};

	const insertAt = (pos: number, text: string) => {
		const cur = props.value;
		const range = insertSelection();
		const start = range?.start ?? pos;
		const end = range?.end ?? pos;
		const newText = cur.slice(0, start) + text + cur.slice(end);
		emitInput(newText);
		setCursor(start + text.length);
		setSelectionAnchor(null);
	};

	const insertChar = (char: string) => insertAt(cursor(), char);

	const backspace = () => {
		if (deleteInsertSelection()) return;
		const text = props.value;
		const pos = cursor();
		if (pos > 0) {
			const newText = text.slice(0, pos - 1) + text.slice(pos);
			emitInput(newText);
			setCursor(pos - 1);
		}
	};

	const deleteForward = () => {
		if (deleteInsertSelection()) return;
		deleteInsertRange(cursor(), cursor() + 1);
	};

	const deleteWordBackward = () => {
		if (deleteInsertSelection()) return;
		deleteInsertRange(previousWordBoundary(props.value, cursor()), cursor());
	};

	const deleteWordForward = () => {
		if (deleteInsertSelection()) return;
		deleteInsertRange(cursor(), nextWordDeleteBoundary(props.value, cursor()));
	};

	/** Apply an object command (d/c/y/v + object range). */
	const applyObject = (op: string, range: { start: number; end: number }) => {
		switch (op) {
			case "d":
				deleteRange(range.start, range.end);
				break;
			case "c":
				deleteRange(range.start, range.end);
				setMode("insert"); // insert at the deletion point
				break;
			case "y":
				yank(range.start, range.end);
				break;
			case "v":
				setVisualStart(range.start);
				setCursor(range.end);
				setMode("visual");
				break;
		}
	};

	/** Process the pending command buffer (multi-key commands: dd, dw, di(, ca", …). */
	const processCommandBuffer = (key: { name?: string; sequence?: string }): boolean => {
		const cmd = commandBuffer();
		const keyName = key.name || key.sequence || "";

		// Text objects: d/c/y/v + i/a + object — diw, da(, ci", ya{…
		if ((cmd === "d" || cmd === "c" || cmd === "y" || cmd === "v") && (keyName === "i" || keyName === "a")) {
			setCommandBuffer(cmd + keyName);
			return true;
		}
		if (cmd.length === 2 && (cmd[1] === "i" || cmd[1] === "a") && OBJECT_KEYS.has(keyName)) {
			const range = resolveObject(props.value, cursor(), cmd[1] === "i", keyName);
			if (range) applyObject(cmd[0], range);
			setCommandBuffer("");
			return true;
		}

		if (cmd === "d") {
			switch (keyName) {
				case "d": // dd - delete line (entire content for single-line input)
					setRegister(props.value);
					emitInput("");
					setCursor(0);
					break;
				case "w": // dw - delete word
					const endW = findNextWord(props.value, cursor());
					deleteRange(cursor(), endW - 1);
					break;
				case "e": // de - delete to end of word
					const endE = findWordEnd(props.value, cursor());
					deleteRange(cursor(), endE);
					break;
				case "b": // db - delete backward word
					const startB = findWordStart(props.value, cursor());
					deleteRange(startB, cursor() - 1);
					break;
				case "$": // d$ - delete to end of line
					deleteRange(cursor(), props.value.length - 1);
					break;
				case "0": // d0 - delete to start of line
					deleteRange(0, cursor() - 1);
					break;
			}
			setCommandBuffer("");
			return true;
		}

		if (cmd === "c") {
			switch (keyName) {
				case "c": // cc - change entire line
					setRegister(props.value);
					emitInput("");
					setCursor(0);
					setMode("insert");
					break;
				case "w": // cw - change word
					const endW = findNextWord(props.value, cursor());
					deleteRange(cursor(), endW - 1);
					setMode("insert");
					break;
				case "e": // ce - change to end of word
					const endE = findWordEnd(props.value, cursor());
					deleteRange(cursor(), endE);
					setMode("insert");
					break;
				case "$": // c$ - change to end of line
					deleteRange(cursor(), props.value.length - 1);
					setMode("insert");
					break;
				case "b": // cb - change backward word
					const startB = findWordStart(props.value, cursor());
					deleteRange(startB, cursor() - 1);
					setMode("insert");
					break;
			}
			setCommandBuffer("");
			return true;
		}

		if (cmd === "y") {
			switch (keyName) {
				case "y": // yy - yank entire line
					setRegister(props.value);
					break;
				case "w": // yw - yank word
					const endW = findNextWord(props.value, cursor());
					yank(cursor(), endW - 1);
					break;
				case "e": // ye - yank to end of word
					const endE = findWordEnd(props.value, cursor());
					yank(cursor(), endE);
					break;
				case "$": // y$ - yank to end
					yank(cursor(), props.value.length - 1);
					break;
			}
			setCommandBuffer("");
			return true;
		}

		return false;
	};

	useKeyboard((key) => {
		// Skip if not enabled or focused
		if (!props.enabled || !props.focused) return;

		// Block when overlays are open — derived from the overlay registry
		// (hand-written boolean lists here missed every newly added overlay).
		if (isAnyOverlayOpen()) return;

		// Multi-key commands (vim mode only)
		if (vimOn() && commandBuffer() && processCommandBuffer(key)) {
			return;
		}

		const keyName = key.name || "";
		const keySequence = key.sequence || "";
		const alt = Boolean(key.meta || key.option || (key as { alt?: boolean }).alt);

		// NORMAL MODE (vim only)
		if (vimOn() && mode() === "normal") {
			switch (keyName) {
				// Mode switches
				case "i":
					setMode("insert");
					return;
				case "a":
					setCursor((c) => Math.min(c + 1, props.value.length));
					setMode("insert");
					return;
				case "A":
					setCursor(props.value.length);
					setMode("insert");
					return;
				case "I":
					setCursor(0);
					setMode("insert");
					return;
				case "v":
					setVisualStart(cursor());
					setMode("visual");
					return;
				case "V":
					setVisualStart(0);
					setCursor(props.value.length - 1);
					setMode("visual-line");
					return;

				// Movement
				case "h":
				case "left":
					setCursor((c) => Math.max(0, c - 1));
					return;
				case "l":
				case "right":
					setCursor((c) => Math.min(props.value.length - 1, c + 1));
					return;
				case "j":
				case "down":
					setCursor((c) => moveAcrossLines(c, 1, lines(), offsets()));
					return;
				case "k":
				case "up":
					setCursor((c) => moveAcrossLines(c, -1, lines(), offsets()));
					return;
				case "0":
					setCursor(0);
					return;
				case "$":
					setCursor(Math.max(0, props.value.length - 1));
					return;
				case "w":
					setCursor(findNextWord(props.value, cursor()));
					return;
				case "b":
					setCursor(findWordStart(props.value, cursor()));
					return;
				case "e":
					setCursor(findWordEnd(props.value, cursor()));
					return;

				// Editing
				case "x":
					if (props.value.length > 0) {
						deleteRange(cursor(), cursor());
					}
					return;
				case "X":
					if (cursor() > 0) {
						deleteRange(cursor() - 1, cursor() - 1);
					}
					return;
				case "d":
					setCommandBuffer("d");
					return;
				case "c":
					setCommandBuffer("c");
					return;
				case "y":
					setCommandBuffer("y");
					return;
				case "p":
					paste(true);
					return;
				case "P":
					paste(false);
					return;
				case "s": // substitute character
					if (props.value.length > 0) {
						deleteRange(cursor(), cursor());
					}
					setMode("insert");
					return;
				case "S": // substitute line
					setRegister(props.value);
					emitInput("");
					setCursor(0);
					setMode("insert");
					return;
				case "C": // change to end of line
					deleteRange(cursor(), props.value.length - 1);
					setMode("insert");
					return;
				case "D": // delete to end of line
					deleteRange(cursor(), props.value.length - 1);
					return;

				// Submit on Enter in normal mode
				case "return":
					if (props.value.trim() && !props.isStreaming) {
						props.onSubmit();
					}
					return;
			}
		}

		// INSERT MODE — WE handle text entry, at the VIM cursor. The old code
		// delegated to a focused native <input> whose cursor is pinned to the
		// END of the value, so after `cw`/`ci(` at a mid-line position the
		// replacement text landed at the end of the line.
		else if (mode() === "insert") {
			if (keyName === "escape") {
				setSelectionAnchor(null);
				if (!vimOn()) {
					return; // plain mode: let the Chat tab's Esc (leave) handle it
				}
				setMode("normal");
				setCursor((c) => Math.max(0, c - 1)); // Vim moves cursor back on Esc
				return;
			}

			if (keyName === "return") {
				if (props.value.trim() && !props.isStreaming) {
					props.onSubmit();
				}
				return;
			}

			const extend = key.shift;

			// Readline/common terminal shortcuts. The custom editor replaced the
			// native input, so these must be implemented here rather than delegated.
			if (key.ctrl) {
				switch (keyName) {
					case "a":
						moveInsertCursor(0, extend);
						return;
					case "e":
						moveInsertCursor(props.value.length, extend);
						return;
					case "left":
						moveInsertCursor(previousWordBoundary(props.value, cursor()), extend, "start");
						return;
					case "right":
						moveInsertCursor(nextWordBoundary(props.value, cursor()), extend, "end");
						return;
					case "b":
						moveInsertCursor(cursor() - 1, extend, "start");
						return;
					case "f":
						moveInsertCursor(cursor() + 1, extend, "end");
						return;
					case "h":
						backspace();
						return;
					case "d":
						deleteForward();
						return;
					case "w":
						deleteWordBackward();
						return;
					case "backspace":
						deleteWordBackward();
						return;
					case "delete":
						deleteWordForward();
						return;
					case "u":
						if (!deleteInsertSelection()) deleteInsertRange(0, cursor());
						return;
					case "k":
						if (!deleteInsertSelection()) deleteInsertRange(cursor(), props.value.length);
						return;
				}
			}

			if (alt) {
				switch (keyName) {
					case "left":
					case "b":
						moveInsertCursor(previousWordBoundary(props.value, cursor()), extend, "start");
						return;
					case "right":
					case "f":
						moveInsertCursor(nextWordBoundary(props.value, cursor()), extend, "end");
						return;
					case "backspace":
						deleteWordBackward();
						return;
					case "delete":
					case "d":
						deleteWordForward();
						return;
				}
			}

			if (keyName === "home") {
				moveInsertCursor(0, extend);
				return;
			}
			if (keyName === "end") {
				moveInsertCursor(props.value.length, extend);
				return;
			}
			if (keyName === "backspace") {
				backspace();
				return;
			}
			if (keyName === "delete") {
				deleteForward();
				return;
			}

			// Wrapped-line navigation: arrows move between display lines; Shift
			// extends a standard insert-mode selection.
			if (keyName === "left") {
				moveInsertCursor(cursor() - 1, extend, "start");
				return;
			}
			if (keyName === "right") {
				moveInsertCursor(cursor() + 1, extend, "end");
				return;
			}
			if (keyName === "up") {
				moveInsertCursor(moveAcrossLines(cursor(), -1, lines(), offsets()), extend);
				return;
			}
			if (keyName === "down") {
				moveInsertCursor(moveAcrossLines(cursor(), 1, lines(), offsets()), extend);
				return;
			}

			// Printable character — insert at the vim cursor.
			const ch = keySequence.length === 1 ? keySequence : keyName.length === 1 ? keyName : "";
			if (ch && ch >= " " && !key.ctrl && !alt) {
				insertChar(ch);
				return;
			}
			return;
		}

		// VISUAL MODE (vim only)
		else if (vimOn() && (mode() === "visual" || mode() === "visual-line")) {
			if (keyName === "escape") {
				setMode("normal");
				return;
			}

			// Text objects inside visual: vi(, va", viw — select the object.
			if (keyName === "i" || keyName === "a") {
				setCommandBuffer("v" + keyName);
				return;
			}

			// Movement extends selection
			switch (keyName) {
				case "h":
				case "left":
					setCursor((c) => Math.max(0, c - 1));
					return;
				case "l":
				case "right":
					setCursor((c) => Math.min(props.value.length - 1, c + 1));
					return;
				case "w":
					setCursor(findNextWord(props.value, cursor()));
					return;
				case "b":
					setCursor(findWordStart(props.value, cursor()));
					return;
				case "e":
					setCursor(findWordEnd(props.value, cursor()));
					return;
				case "0":
					setCursor(0);
					return;
				case "$":
					setCursor(Math.max(0, props.value.length - 1));
					return;

				// Operations on selection
				case "d":
				case "x":
					const start = Math.min(visualStart(), cursor());
					const end = Math.max(visualStart(), cursor());
					deleteRange(start, end);
					setMode("normal");
					return;
				case "y":
					yank(visualStart(), cursor());
					setMode("normal");
					return;
				case "c":
					const cStart = Math.min(visualStart(), cursor());
					const cEnd = Math.max(visualStart(), cursor());
					deleteRange(cStart, cEnd);
					setMode("insert");
					return;
			}
		}
	});

	// Paste (OS clipboard) inserts at the vim cursor in insert mode — the old
	// native-input delegation was the only paste path, and it landed at the end.
	usePaste((ev: { bytes: Uint8Array }) => {
		if (!props.enabled || !props.focused) return;
		if (isAnyOverlayOpen()) return;
		if (mode() !== "insert") return;
		const text = new TextDecoder().decode(ev.bytes);
		if (text) insertAt(cursor(), text);
	});

	const getModeColor = () => {
		switch (mode()) {
			case "normal": return "#7aa2f7";   // Blue
			case "insert": return "#9ece6a";   // Green
			case "visual": return "#bb9af7";   // Purple
			case "visual-line": return "#bb9af7";
		}
	};

	const getModeLabel = () => {
		switch (mode()) {
			case "normal": return "N";
			case "insert": return "I";
			case "visual": return "V";
			case "visual-line": return "VL";
		}
	};

	// Keep the cursor line in view in every mode. Typing at the end still pins
	// the viewport to the bottom, while arrow/word navigation can now reveal an
	// earlier wrapped line instead of leaving the cursor off-screen.
	const view = () => {
		const ls = lines();
		const total = ls.length;
		const visible = Math.min(total, MAX_ROWS);
		const target = flatToLineCol(cursor()).line;
		const scrollTop = Math.max(0, Math.min(target, Math.max(0, total - visible)));
		return { ls, total, visible, scrollTop };
	};

	const selectionRange = () => {
		if (mode() === "visual" || mode() === "visual-line") {
			const start = Math.min(visualStart(), cursor());
			const end = Math.max(visualStart(), cursor());
			return { start, end, background: "#bb9af7" };
		}
		const range = insertSelection();
		if (!range) return null;
		return { start: range.start, end: range.end - 1, background: "#7aa2f7" };
	};

	return (
		<box flexDirection="column" width="100%">
			<box flexDirection="row" width="100%">
				{/* Mode indicator */}
				<box width={3} marginRight={1}>
					<text fg={getModeColor()} attributes={TextAttributes.BOLD}>
						[{getModeLabel()}]
					</text>
				</box>

				{/* Wrapped text area — our own cursor overlay, no native input */}
				<box
					flexGrow={1}
					border
					borderColor={props.focused ? (props.vimMode ? "#7aa2f7" : "#00aaff") : "#555555"}
					flexDirection="column"
					paddingLeft={1}
					paddingRight={1}
					height={view().visible + 2}
				>
					<Show
						when={props.value !== ""}
						fallback={
							<text fg="#888888">
								{props.isStreaming ? "Waiting..." : props.placeholder}
							</text>
						}
					>
						{(() => {
							const { ls, scrollTop } = view();
							const offs = offsets();
							const c = flatToLineCol(cursor());
							const vis = selectionRange();
							const showCursor =
								mode() === "insert" || mode() === "normal";
							const showSelection = vis !== null;

							return (
								<For each={ls.slice(scrollTop, scrollTop + MAX_ROWS)}>
									{(lineText, index) => {
										const row = index() + scrollTop;
										const rowStart = offs[row] ?? 0;
										const rowEnd = rowStart + lineText.length;

										// Cursor block on this row?
										let before = "", at = "", after = "", atEnd = false;
										if (showCursor && row === c.line) {
											before = lineText.slice(0, c.col);
											at = lineText[c.col] ?? "";
											after = lineText.slice(c.col + 1);
											atEnd = c.col >= lineText.length;
										}

										// Visual selection intersection with this row.
										let selBefore = "", selText = "", selAfter = "";
										if (showSelection) {
											const s = Math.max(vis.start, rowStart);
											const e = Math.min(vis.end + 1, rowEnd);
											if (s < e) {
												selBefore = lineText.slice(0, s - rowStart);
												selText = lineText.slice(s - rowStart, e - rowStart);
												selAfter = lineText.slice(e - rowStart);
											}
										}

										return (
											<box height={1} flexDirection="row">
											{showSelection && selText ? (
												<>
													<text>{selBefore}</text>
													<text bg={vis.background} fg="#000000">{selText}</text>
													<text>{selAfter}</text>
													</>
												) : mode() === "insert" && showCursor && row === c.line ? (
													<>
														<text>{before}</text>
														{atEnd ? (
															<text bg="#9ece6a" fg="#000000"> </text>
														) : (
															<text bg="#9ece6a" fg="#000000">{at}</text>
														)}
														<text>{after}</text>
													</>
												) : mode() === "normal" && showCursor && row === c.line ? (
													<>
														<text>{before}</text>
														<text bg="#ffffff" fg="#000000">{at || " "}</text>
														<text>{after}</text>
													</>
												) : (
													<text>{lineText}</text>
												)}
											</box>
										);
									}}
								</For>
							);
						})()}
					</Show>
				</box>

				{/* Scrollbar — appears when the wrapped text exceeds the box */}
				<Show when={view().total > MAX_ROWS}>
					<box width={1} marginLeft={1} flexDirection="column">
						{(() => {
							const { total, visible, scrollTop } = view();
							const range = total - visible;
							const thumbRow = range > 0 ? Math.round((scrollTop * (visible - 1)) / range) : 0;
							return (
								<For each={Array.from({ length: visible })}>
									{(_, i) => (
										<text fg={i() === thumbRow ? "#00aaff" : "#333333"}>
											{i() === thumbRow ? "█" : "│"}
										</text>
									)}
								</For>
							);
						})()}
					</box>
				</Show>

				{/* Command buffer indicator */}
				<Show when={vimOn() && commandBuffer()}>
					<box marginLeft={1}>
						<text fg="#ffaa00">{commandBuffer()}</text>
					</box>
				</Show>
			</box>
		</box>
	);
}

export default VimInput;
