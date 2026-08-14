/**
 * VimInput - Vim-style text input with visual line wrapping.
 *
 * Features:
 * - Normal mode: motions, counts, operators, text objects, undo/redo and repeat
 * - Text objects: d/c/y/v with i/a + w ( ) [ ] { } " ' — diw, ci(, yiw, va", viB …
 * - Insert mode: typing at the VIM cursor (the old code delegated to a native
 *   <input> whose cursor was pinned to the END, so `cw` deleted the word and
 *   then typed at the end of the line)
 * - Visual mode: selection with v/V + text objects (vi(, va", viw)
 * - Wrapping: the text wraps at the measured input width and the box grows up
 *   to the caller's responsive row cap; beyond that it scrolls internally
 *   appears on the right. Up/down arrows move across wrapped lines.
 * - Paste support (OS paste via the usePaste hook, inserted at the cursor)
 * - vimMode=false: plain insert-only editing (no normal/visual commands) —
 *   the Chat tab's VIM/INS mouse toggle switches between the two.
 */

import { TextAttributes } from "@opentui/core";
import { createSignal, createEffect, createMemo, onCleanup, Show, For } from "solid-js";
import { useKeyboard, usePaste, useRenderer } from "@opentui/solid";
import {
	isAnyOverlayOpen,
	registerSharedVimEditorFocus,
	setStatusMessage,
} from "../stores/appStore";
import {
	createEditorState,
	transitionEditor,
	type EditorState,
} from "./vim-editor-core";
import { CellLayout, splitAtGrapheme } from "./vim-input-layout";
import { readSystemClipboard } from "../../learn/clipboard";

type VimMode = "normal" | "insert" | "visual" | "visual-line";
type VimInputProfile = "composer" | "note";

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
	/** Maximum visible wrapped rows before the prompt scrolls internally. */
	maxRows?: number;
	/**
	 * "composer" (default) keeps the one-logical-line prompt: Enter submits and
	 * pasted line breaks fold to spaces. "note" is a multiline editor: Enter
	 * inserts \n, paste preserves newlines, rows break at hard newlines, and
	 * normal-mode `:` opens an editor-local Ex command line (:w/:q/:q!/:wq).
	 */
	profile?: VimInputProfile;
	/**
	 * Note profile: persist the current note; leave open. May resolve with a
	 * success message (e.g. "Note cleared") that is published INSTEAD of the
	 * generic "Note saved"; a void resolution keeps the generic message.
	 * Rejections publish "Save failed: <message>".
	 */
	onSave?: () => unknown;
	/** Note profile: close the editor (optionally discarding changes). */
	onClose?: (options?: { discard?: boolean }) => void;
	/** Note profile: unsaved changes exist (refuses :q, publishes a status). */
	dirty?: boolean;
	/**
	 * Note profile: bypass VimInput's isAnyOverlayOpen keyboard/paste guard so
	 * a top-level note editor mounted inside an overlay can own input.
	 */
	allowInOverlay?: boolean;
	/**
	 * System-clipboard reader for Ctrl+V. Defaults to the dependency-free
	 * platform helper chain in learn/clipboard; injectable for tests.
	 * Resolves the clipboard text (possibly "") or null when unavailable.
	 */
	readClipboard?: () => Promise<string | null>;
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

const DEFAULT_MAX_ROWS = 4;

/**
 * Normalize pasted text for a one-logical-line prompt: line breaks (CRLF, CR,
 * LF) and tabs become spaces so multiline clipboard content can never corrupt
 * the single-row rendering. Ordinary spaces and every other grapheme pass
 * through untouched.
 */
export function normalizePastedText(text: string): string {
	return text.replace(/\r\n|[\r\n\t]/g, " ");
}

/**
 * Normalize pasted text for the multiline note profile: CRLF/CR become LF and
 * newlines are preserved (tabs still fold to spaces so no row can widen).
 */
export function normalizePastedTextNote(text: string): string {
	return text.replace(/\r\n|\r/g, "\n").replace(/\t/g, " ");
}

// wrapText (re-exported from ./vim-input-layout) is the greedy cell-aware
// word-wrap: rows are EXACT slices of the original, so a flat cursor index
// maps 1:1 to (row, col). Wide CJK/emoji and combining sequences wrap by
// terminal cells without splitting graphemes. ASCII output matches the old
// code-unit slicing except for rows that begin with a space, where the whole
// following word moves to the next row instead of hard-splitting a trailing
// character.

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
};
export { wrapText } from "./vim-input-layout";

// =============================================================================
// Component
// =============================================================================

export function VimInput(props: VimInputProps) {
	const renderer = useRenderer();
	const vimOn = () => props.vimMode !== false;
	const noteProfile = () => props.profile === "note";
	const [mode, setMode] = createSignal<VimMode>("insert");
	const [cursor, setCursor] = createSignal(props.value.length);
	const [visualStart, setVisualStart] = createSignal(0);
	const [selectionAnchor, setSelectionAnchor] = createSignal<number | null>(null);
	const [register, setRegister] = createSignal("");
	const [commandBuffer, setCommandBuffer] = createSignal("");
	const [exActive, setExActive] = createSignal(false);
	const [exBuffer, setExBuffer] = createSignal("");
	const [editorState, setEditorState] = createSignal<EditorState>(
		createEditorState(props.value, { note: noteProfile() }),
	);
	const [measuredTextBoxWidth, setMeasuredTextBoxWidth] = createSignal(0);
	let textBox: { width: number } | null = null;
	let previousValue = props.value;
	let pendingInputValue: string | null = null;

	// A Ctrl+V clipboard read resolves AFTER the await, so the editor may have
	// unmounted/closed by then. Never touch the parent onInput or the status
	// bar from a completion that lands after disposal.
	let disposed = false;
	onCleanup(() => {
		disposed = true;
	});

	const emitInput = (value: string): void => {
		pendingInputValue = value;
		props.onInput(value);
	};

	// Wrap against the laid-out text box, not the terminal. The fallback is used
	// only before OpenTUI's first layout pass; onSizeChange publishes the real
	// width on initial layout and every panel/terminal resize.
	const wrapWidth = () => Math.max(1, (measuredTextBoxWidth() || renderer.width) - 4);
	const maxRows = () => Math.max(1, Math.floor(props.maxRows ?? DEFAULT_MAX_ROWS));

	// The cell-aware layout is memoized on (value, width): the full
	// Intl.Segmenter wrap only re-runs when the text or the width changes,
	// not on every keystroke/render. lines/offsets are derived from it.
	const layout = createMemo(() => new CellLayout(props.value || "", wrapWidth()));
	const lines = createMemo(() =>
		layout().rows.map((row) => layout().source.slice(row.start, row.end)),
	);
	const offsets = createMemo(() => lineOffsets(lines()));

	const applyEditorTransition = (key: Parameters<typeof transitionEditor>[1]): void => {
		const core = editorState();
		const current: EditorState = {
			...core,
			value: props.value,
			// Core-dispatched keys use the immutable core as their authoritative
			// state. Solid/OpenTUI may batch the mirrored rendering signals until
			// after the key callback; reading those here made an immediate `A` then
			// character insert use the pre-A cursor.
			cursor: core.cursor,
			mode: core.mode,
			visualAnchor: core.visualAnchor,
			register: core.register,
			commandBuffer: core.commandBuffer,
		};
		const result = transitionEditor(current, key, layout());
		setEditorState(result.state);
		if (result.state.value !== props.value) emitInput(result.state.value);
		setCursor(result.state.cursor);
		setMode(result.state.mode);
		setVisualStart(result.state.visualAnchor ?? result.state.cursor);
		setRegister(result.state.register);
		setCommandBuffer(result.state.commandBuffer || result.state.countBuffer);
		setExActive(result.state.exActive);
		setExBuffer(result.state.exBuffer);
		setSelectionAnchor(null);
		if (result.effect === "submit" && props.value.trim() && !props.isStreaming) {
			props.onSubmit();
		}
		if (result.effect === "ex-command") handleExCommand(result.state.exBuffer);
		if (result.effect === "ex-error") {
			setStatusMessage(`Unknown Ex command: :${result.state.exBuffer}`);
		}
	};

	interface SaveOutcome {
		ok: boolean;
		message?: string;
	}

	/**
	 * Shared save path for :w, :wq, and Ctrl+S. Resolves { ok: true } only when
	 * an onSave handler is present AND completes; rejections (sync throws too)
	 * are caught — never an unhandled rejection — and published as
	 * "Save failed: <message>". Absence of a save handler never claims success.
	 * An onSave that resolves with a string carries that as the success
	 * message; a void resolution has no message (callers fall back to the
	 * generic "Note saved" where the flow always publishes).
	 */
	const saveNote = async (): Promise<SaveOutcome> => {
		if (!props.onSave) return { ok: false };
		try {
			const result = await props.onSave();
			return { ok: true, message: typeof result === "string" ? result : undefined };
		} catch (error) {
			setStatusMessage(
				`Save failed: ${error instanceof Error ? error.message : String(error)}`,
			);
			return { ok: false };
		}
	};

	/**
	 * Run a completed editor-local Ex command (:w/:q/:q!/:wq). Save/close
	 * ordering matters: :wq awaits a SUCCESSFUL save before onClose, and :q
	 * refuses while dirty, publishing a status instead of closing.
	 */
	const handleExCommand = (cmd: string): void => {
		if (cmd === "w") {
			void saveNote().then((result) => {
				if (result.ok) setStatusMessage(result.message ?? "Note saved");
			});
			return;
		}
		if (cmd === "q") {
			if (props.dirty) {
				setStatusMessage("Unsaved changes — :w saves, :q! discards");
				return;
			}
			props.onClose?.();
			return;
		}
		if (cmd === "q!") {
			props.onClose?.({ discard: true });
			return;
		}
		if (cmd === "wq") {
			void saveNote().then((result) => {
				if (result.ok) props.onClose?.();
			});
			return;
		}
	};

	const syncCoreFromView = (): void => {
		setEditorState((current) => ({
			...current,
			value: props.value,
			cursor: cursor(),
			mode: mode(),
			visualAnchor:
				mode() === "visual" || mode() === "visual-line" ? visualStart() : null,
			register: register(),
			commandBuffer: commandBuffer(),
			exActive: exActive(),
			exBuffer: exBuffer(),
		}));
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
				const nextCursor = mode() === "insert" ? value.length : Math.max(0, value.length - 1);
				setCursor(nextCursor);
				setSelectionAnchor(null);
				setEditorState(createEditorState(value, { mode: mode(), cursor: nextCursor, note: noteProfile() }));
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
	let previousVimOn = vimOn();
	createEffect(() => {
		const enabled = vimOn();
		if (!enabled && mode() !== "insert") {
			setMode("insert");
			setCommandBuffer("");
			setSelectionAnchor(null);
			setExActive(false);
			setExBuffer("");
		}
		if (enabled && !previousVimOn) {
			setEditorState(createEditorState(props.value, { mode: "insert", cursor: cursor(), note: noteProfile() }));
		}
		previousVimOn = enabled;
	});

	// Shared-editor Ctrl+C registration: while this editor is enabled, focused
	// and in vim mode it owns Ctrl+C ONLY when the chord means something to it —
	// the App's global listener runs FIRST, so without this registration the
	// chord would exit the app instead of reaching the editor. The editor needs
	// the chord in insert/visual modes (first Ctrl+C returns to normal, exactly
	// like Esc), while its editor-local Ex command line is open (Ctrl+C cancels
	// it), and while a normal-mode operator/count is pending (Ctrl+C clears the
	// pending input). Idle normal mode never registers, so the NEXT Ctrl+C
	// reaches the App and exits. The effect registers on enter and unregisters
	// on cleanup (mode change, focus loss, disable, unmount); the store's
	// counter means one editor's cleanup can never clear another active
	// editor's registration.
	createEffect(() => {
		const ownsChord =
			props.enabled &&
			props.focused &&
			vimOn() &&
			(mode() === "insert" ||
				mode() === "visual" ||
				mode() === "visual-line" ||
				exActive() ||
				commandBuffer() !== "");
		if (ownsChord) {
			onCleanup(registerSharedVimEditorFocus());
		}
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
		if (vimOn()) syncCoreFromView();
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
		if (vimOn()) syncCoreFromView();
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
		if (vimOn()) syncCoreFromView();
	};

	const insertChar = (char: string) => insertAt(cursor(), char);

	/**
	 * Shared paste landing path for bracketed paste AND Ctrl+V: normalize per
	 * profile (composer folds CR/LF/tab to spaces; note preserves LF, folds
	 * tabs), then insert at the CURRENT cursor — or replace an active
	 * Shift-selection — re-reading the live mode/cursor at application time so
	 * an async clipboard read that resolves after a mode change can never
	 * insert into the wrong mode. The explicit `paste` core marker keeps a
	 * single-char clipboard ("\n", "\t") from being reinterpreted as a key.
	 */
	const applyPastedText = (raw: string): void => {
		if (mode() !== "insert") return;
		const text = noteProfile() ? normalizePastedTextNote(raw) : normalizePastedText(raw);
		if (!text) return;
		if (vimOn() && !insertSelection()) applyEditorTransition({ sequence: text, paste: true });
		else insertAt(cursor(), text);
	};

	const backspace = () => {
		if (deleteInsertSelection()) return;
		const text = props.value;
		const pos = cursor();
		if (pos > 0) {
			const newText = text.slice(0, pos - 1) + text.slice(pos);
			emitInput(newText);
			setCursor(pos - 1);
			if (vimOn()) syncCoreFromView();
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
		// allowInOverlay opts a top-level note editor into owning input even
		// when it is mounted inside an overlay.
		if (isAnyOverlayOpen() && !props.allowInOverlay) return;

		const keyName = key.name || "";
		const keySequence = key.sequence || "";

		// Ctrl+S saves from EVERY mode (insert, normal, visual, plain) without
		// changing mode or value, and stops propagation so nothing downstream
		// treats it as a global shortcut. A message returned by onSave is
		// published here too; a void onSave publishes nothing.
		if (key.ctrl && !key.meta && !key.option && keyName.toLowerCase() === "s") {
			key.stopPropagation();
			void saveNote().then((result) => {
				if (result.ok && result.message) setStatusMessage(result.message);
			});
			return;
		}

		// Ctrl+V reads the SYSTEM clipboard (bracketed paste covers the
		// terminal's own paste path; OpenTUI parses the Ctrl+V byte as a plain
		// keypress, so the two never double-fire). In Vim insert mode and plain
		// mode it pastes at the current editor cursor (replacing an active
		// Shift-selection); in normal/visual Vim mode it is a safe no-op — it
		// never toggles Vim. The read is async: failures publish a status and
		// never touch the text, and every rejection is caught.
		if (key.ctrl && !key.meta && !key.option && keyName.toLowerCase() === "v") {
			key.stopPropagation();
			if (vimOn() && mode() !== "insert") return;
			const reader = props.readClipboard ?? readSystemClipboard;
			void (async () => {
				try {
					const text = await reader();
					if (disposed) return;
					if (text === null) {
						setStatusMessage("Clipboard unavailable");
						return;
					}
					applyPastedText(text);
				} catch {
					if (!disposed) setStatusMessage("Clipboard unavailable");
				}
			})();
			return;
		}

		const alt = Boolean(key.meta || key.option || (key as { alt?: boolean }).alt);
		const vimCtrlC = key.ctrl && !alt && keyName.toLowerCase() === "c";
		const selectionEdit = insertSelection() !== null && (
			keyName === "backspace" ||
			keyName === "delete" ||
			(!key.ctrl && !alt && keySequence.length === 1 && keySequence >= " " && keySequence !== "\x7f")
		);
		if (vimOn() && mode() !== "insert") {
			applyEditorTransition(key);
			return;
		}
		if (
			vimOn() &&
			mode() === "insert" &&
			!selectionEdit &&
			(vimCtrlC || (!key.ctrl && !alt)) &&
			!(key.shift && ["left", "right", "up", "down", "home", "end"].includes(keyName)) &&
			keyName !== "up" &&
			keyName !== "down"
		) {
			applyEditorTransition(key);
			return;
		}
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
				if (noteProfile()) {
					// Note profile: Enter starts a new line even in plain mode.
					insertAt(cursor(), "\n");
					return;
				}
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
				// Note profile: exact CellLayout rows (hard newlines are rows too).
				// Composer keeps the legacy flat-lines navigation untouched.
				if (noteProfile()) {
					const pos = layout().cellAt(cursor());
					moveInsertCursor(layout().offsetAt(Math.max(0, pos.row - 1), pos.cell), extend);
				} else {
					moveInsertCursor(moveAcrossLines(cursor(), -1, lines(), offsets()), extend);
				}
				return;
			}
			if (keyName === "down") {
				if (noteProfile()) {
					const pos = layout().cellAt(cursor());
					moveInsertCursor(
						layout().offsetAt(Math.min(layout().rowCount - 1, pos.row + 1), pos.cell),
						extend,
					);
				} else {
					moveInsertCursor(moveAcrossLines(cursor(), 1, lines(), offsets()), extend);
				}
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
	// Line breaks and tabs are folded to spaces so a multiline clipboard can
	// never break the one-logical-line prompt (Enter is the submit key).
	// Ctrl+V shares this landing path (applyPastedText) so both paste sources
	// normalize identically and replace Shift-selections the same way.
	usePaste((ev: { bytes: Uint8Array }) => {
		if (!props.enabled || !props.focused) return;
		if (isAnyOverlayOpen() && !props.allowInOverlay) return;
		if (mode() !== "insert") return;
		const raw = new TextDecoder().decode(ev.bytes);
		applyPastedText(raw);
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
		const visible = Math.min(total, maxRows());
		const target = layout().rowIndexAt(cursor());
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
					ref={(renderable) => {
						textBox = renderable;
						setMeasuredTextBoxWidth(renderable.width);
					}}
					onSizeChange={() => setMeasuredTextBoxWidth(textBox?.width ?? 0)}
					flexBasis={0}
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
						const layoutRows = layout().rows;
						// Exact layout row bounds: the cursor column and selection
						// edges are SOURCE offsets, so hard-newline rows and wrapped
						// rows both map 1:1 (cumulative line lengths would drift by
						// the newline count).
						const cursorRow = layout().rowIndexAt(cursor());
						const cursorBounds = layoutRows[cursorRow];
						const c = {
							line: cursorRow,
							col: Math.max(
								0,
								Math.min(cursor() - cursorBounds.start, cursorBounds.end - cursorBounds.start),
							),
						};
						const vis = selectionRange();
						const showCursor =
							mode() === "insert" || mode() === "normal";
						const showSelection = vis !== null;

						return (
							<For each={ls.slice(scrollTop, scrollTop + maxRows())}>
								{(lineText, index) => {
									const row = index() + scrollTop;
									const rowStart = layoutRows[row].start;
									const rowEnd = layoutRows[row].end;

									// Cursor block on this row? Split at GRAPHEME
									// boundaries so an astral surrogate pair, ZWJ
									// family or combining sequence under the cursor
									// is highlighted whole — never a lone half.
									let before = "", at = "", after = "", atEnd = false;
									if (showCursor && row === c.line) {
										const split = splitAtGrapheme(lineText, c.col);
										before = split.before;
										at = split.at;
										after = split.after;
										atEnd = at === "";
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

				{/* Reserve scrollbar width so showing it cannot trigger wrap oscillation. */}
				<box width={1} marginLeft={1} flexDirection="column">
					<Show when={view().total > maxRows()}>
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
					</Show>
				</box>

				{/* Fixed reservation keeps command counts from changing wrap width. */}
				<box width={4} marginLeft={1}>
					<Show when={vimOn() && commandBuffer()}>
						<text fg="#ffaa00">{commandBuffer().slice(-4)}</text>
					</Show>
				</box>
			</box>

			{/* Editor-local Ex command line (note profile, normal-mode `:`). Rendered
			    visibly; stays local — it never reaches the app's CommandMode. */}
			<Show when={exActive()}>
				<box width="100%">
					<text fg="#ffaa00" attributes={TextAttributes.BOLD}>:{exBuffer()}</text>
				</box>
			</Show>
		</box>
	);
}

export default VimInput;
