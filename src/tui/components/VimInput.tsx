/**
 * VimInput - Full vim emulation for text input
 *
 * Features:
 * - Normal mode: h/l/w/b/e navigation, x/d deletion, y/p yank/paste
 * - Text objects: d/c/y/v with i/a + w ( ) [ ] { } " ' — diw, ci(, yiw, va", viB …
 * - Insert mode: typing at the VIM cursor (the old code delegated to a native
 *   <input> whose cursor was pinned to the END, so `cw` deleted the word and
 *   then typed at the end of the line)
 * - Visual mode: selection with v/V + text objects (vi(, va", viw)
 * - Paste support (OS paste via the usePaste hook, inserted at the cursor)
 */

import { TextAttributes } from "@opentui/core";
import { createSignal, createEffect, Show } from "solid-js";
import { useKeyboard, usePaste } from "@opentui/solid";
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

// Exported for unit tests (the text-object + motion geometry is pure).
export { resolveObject, findNextWord, findWordStart, findWordEnd };

// =============================================================================
// Component
// =============================================================================

export function VimInput(props: VimInputProps) {
	const [mode, setMode] = createSignal<VimMode>("insert");
	const [cursor, setCursor] = createSignal(0);
	const [visualStart, setVisualStart] = createSignal(0);
	const [register, setRegister] = createSignal("");
	const [commandBuffer, setCommandBuffer] = createSignal("");
	const [lastEscTime, setLastEscTime] = createSignal(0);

	// Sync cursor when value changes externally
	createEffect(() => {
		const len = props.value.length;
		if (cursor() > len) {
			setCursor(Math.max(0, len - 1));
		}
	});

	// Core operations
	const deleteRange = (start: number, end: number) => {
		const text = props.value;
		const deleted = text.slice(start, end + 1);
		const newText = text.slice(0, start) + text.slice(end + 1);
		props.onInput(newText);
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
		props.onInput(newText);
		setCursor(pos + reg.length - 1);
	};

	const insertAt = (pos: number, text: string) => {
		const cur = props.value;
		const newText = cur.slice(0, pos) + text + cur.slice(pos);
		props.onInput(newText);
		setCursor(pos + text.length);
	};

	const insertChar = (char: string) => insertAt(cursor(), char);

	const backspace = () => {
		const text = props.value;
		const pos = cursor();
		if (pos > 0) {
			const newText = text.slice(0, pos - 1) + text.slice(pos);
			props.onInput(newText);
			setCursor(pos - 1);
		}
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
					props.onInput("");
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
					props.onInput("");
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

		// Check if we're processing a multi-key command
		if (commandBuffer() && processCommandBuffer(key)) {
			return;
		}

		const keyName = key.name || "";
		const keySequence = key.sequence || "";

		// NORMAL MODE
		if (mode() === "normal") {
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
					props.onInput("");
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

			if (keyName === "backspace") {
				backspace();
				return;
			}

			if (keyName === "left") {
				setCursor((c) => Math.max(0, c - 1));
				return;
			}
			if (keyName === "right") {
				setCursor((c) => Math.min(props.value.length, c + 1));
				return;
			}

			// Printable character — insert at the vim cursor.
			const ch = keySequence.length === 1 ? keySequence : keyName.length === 1 ? keyName : "";
			if (ch && ch >= " " && !key.ctrl && !key.meta && !(key as { alt?: boolean }).alt) {
				insertChar(ch);
				return;
			}
			return;
		}

		// VISUAL MODE
		else if (mode() === "visual" || mode() === "visual-line") {
			if (keyName === "escape") {
				setMode("normal");
				return;
			}

			// Text objects inside visual: vi(, va", viw — select the object.
			if ((keyName === "i" || keyName === "a") ) {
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

	// Build the display with a cursor block. Insert mode gets a bar/block at the
	// VIM cursor position (so `cw` visibly leaves you where the word was), the
	// other modes a highlighted char under the cursor.
	const getDisplayParts = () => {
		const text = props.value || "";
		if (text.length === 0) return null;

		if (mode() === "insert") {
			const c = Math.min(cursor(), text.length);
			return {
				before: text.slice(0, c),
				at: text[c] ?? "",
				after: text.slice(c + 1),
				atEnd: c >= text.length,
			};
		}

		const c = Math.min(cursor(), text.length - 1);
		return {
			before: text.slice(0, c),
			at: text[c] || " ",
			after: text.slice(c + 1),
			atEnd: false,
		};
	};

	const getVisualRange = () => {
		if (mode() !== "visual" && mode() !== "visual-line") return null;
		const start = Math.min(visualStart(), cursor());
		const end = Math.max(visualStart(), cursor());
		return { start, end };
	};

	return (
		<box flexDirection="row" width="100%">
			{/* Mode indicator */}
			<box width={3} marginRight={1}>
				<text fg={getModeColor()} attributes={TextAttributes.BOLD}>
					[{getModeLabel()}]
				</text>
			</box>

			{/* Input area — fully rendered by us (cursor overlay), no native input */}
			<box flexGrow={1} flexDirection="row">
				{(() => {
					const text = props.value || "";
					if (text.length === 0) {
						return (
							<text fg="#888888">
								{props.isStreaming ? "Waiting..." : props.placeholder}
							</text>
						);
					}
					const visual = getVisualRange();
					const parts = getDisplayParts();
					if (!parts) return null;

					if (visual && mode() !== "insert") {
						const before = text.slice(0, visual.start);
						const selected = text.slice(visual.start, visual.end + 1);
						const after = text.slice(visual.end + 1);
						return (
							<>
								<text>{before}</text>
								<text bg="#bb9af7" fg="#000000">{selected}</text>
								<text>{after}</text>
							</>
						);
					}

					// Insert mode: a block at the vim cursor (a bar at end-of-line).
					if (mode() === "insert") {
						return (
							<>
								<text>{parts.before}</text>
								{parts.atEnd ? (
									<text bg="#9ece6a" fg="#000000"> </text>
								) : (
									<text bg="#9ece6a" fg="#000000">{parts.at}</text>
								)}
								<text>{parts.after}</text>
							</>
						);
					}

					// Normal mode: highlighted char under the cursor.
					return (
						<>
							<text>{parts.before}</text>
							<text bg="#ffffff" fg="#000000">{parts.at}</text>
							<text>{parts.after}</text>
						</>
					);
				})()}
			</box>

			{/* Command buffer indicator */}
			<Show when={commandBuffer()}>
				<box marginLeft={1}>
					<text fg="#ffaa00">{commandBuffer()}</text>
				</box>
			</Show>
		</box>
	);
}

export default VimInput;
