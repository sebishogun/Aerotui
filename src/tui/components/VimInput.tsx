/**
 * VimInput - Full vim emulation for text input
 *
 * Features:
 * - Normal mode: h/l/w/b/e navigation, x/d deletion, y/p yank/paste
 * - Insert mode: Regular typing with i/a/A/I
 * - Visual mode: Selection with v/V
 * - Mode indicator display
 */

import { TextAttributes } from "@opentui/core";
import { createSignal, createEffect, Show } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import { state } from "../stores/appStore";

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
		setCursor(Math.min(start, newText.length - 1));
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

	const insertChar = (char: string) => {
		const text = props.value;
		const pos = cursor();
		const newText = text.slice(0, pos) + char + text.slice(pos);
		props.onInput(newText);
		setCursor(pos + 1);
	};

	const backspace = () => {
		const text = props.value;
		const pos = cursor();
		if (pos > 0) {
			const newText = text.slice(0, pos - 1) + text.slice(pos);
			props.onInput(newText);
			setCursor(pos - 1);
		}
	};

	// Process pending command buffer (for multi-key commands like dd, dw, yy)
	const processCommandBuffer = (key: { name?: string; sequence?: string }) => {
		const cmd = commandBuffer();
		const keyName = key.name || key.sequence || "";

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

		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		) return;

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
					setCursor(c => Math.min(c + 1, props.value.length));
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
					setCursor(c => Math.max(0, c - 1));
					return;
				case "l":
				case "right":
					setCursor(c => Math.min(props.value.length - 1, c + 1));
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

		// INSERT MODE
		else if (mode() === "insert") {
			if (keyName === "escape") {
				setMode("normal");
				setCursor(c => Math.max(0, c - 1)); // Vim moves cursor back on Esc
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
				setCursor(c => Math.max(0, c - 1));
				return;
			}

			if (keyName === "right") {
				setCursor(c => Math.min(props.value.length, c + 1));
				return;
			}

			// Regular character input
			if (keySequence && keySequence.length === 1 && !key.ctrl && !key.meta) {
				insertChar(keySequence);
				return;
			}

			if (keyName === "space") {
				insertChar(" ");
				return;
			}
		}

		// VISUAL MODE
		else if (mode() === "visual" || mode() === "visual-line") {
			if (keyName === "escape") {
				setMode("normal");
				return;
			}

			// Movement extends selection
			switch (keyName) {
				case "h":
				case "left":
					setCursor(c => Math.max(0, c - 1));
					return;
				case "l":
				case "right":
					setCursor(c => Math.min(props.value.length - 1, c + 1));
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

	// Build display string with cursor visualization
	const getDisplayText = () => {
		const text = props.value || "";
		if (text.length === 0) return props.placeholder || "";

		if (mode() === "insert") {
			return text;
		}

		// In normal/visual mode, show cursor position
		const c = Math.min(cursor(), text.length - 1);
		const before = text.slice(0, c);
		const at = text[c] || " ";
		const after = text.slice(c + 1);

		// For visual mode, we'd need more complex highlighting
		// For now, just show cursor position
		return { before, at, after };
	};

	// Visual mode selection range
	const getVisualRange = () => {
		if (mode() !== "visual" && mode() !== "visual-line") return null;
		const start = Math.min(visualStart(), cursor());
		const end = Math.max(visualStart(), cursor());
		return { start, end };
	};

	// Render the input with vim mode visualization
	return (
		<box flexDirection="row" width="100%">
			{/* Mode indicator */}
			<box width={3} marginRight={1}>
				<text fg={getModeColor()} attributes={TextAttributes.BOLD}>
					[{getModeLabel()}]
				</text>
			</box>

			{/* Input area */}
			<box flexGrow={1} flexDirection="row">
				<Show
					when={mode() === "insert"}
					fallback={
						// Normal/Visual mode - show text with cursor overlay
						<box flexDirection="row">
							{(() => {
								const display = getDisplayText();
								if (typeof display === "string") {
									return <text fg="#888888">{display}</text>;
								}
								const visual = getVisualRange();
								const text = props.value;

								if (visual) {
									// Visual mode - highlight selection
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

								// Normal mode - show cursor block
								return (
									<>
										<text>{display.before}</text>
										<text bg="#ffffff" fg="#000000">{display.at}</text>
										<text>{display.after}</text>
									</>
								);
							})()}
						</box>
					}
				>
					{/* Insert mode - use regular input */}
					<input
						focused={props.focused}
						placeholder={props.isStreaming ? "Waiting..." : props.placeholder}
						value={props.value}
						onInput={(v) => {
							props.onInput(v);
							setCursor(v.length);
						}}
					/>
				</Show>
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
