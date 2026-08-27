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
import { createSignal, createEffect, createMemo, onCleanup, Show, For, untrack } from "solid-js";
import { useKeyboard, usePaste, useRenderer } from "@opentui/solid";
import {
	isAnyOverlayOpen,
	registerSharedVimEditorFocus,
	setStatusMessage,
} from "../stores/appStore";
import {
	createEditorState,
	reconcileEditorValue,
	setEditorVimEnabled,
	transitionEditor,
	type EditorState,
} from "./vim-editor-core";
import { CellLayout, splitAtGrapheme } from "./vim-input-layout";
import { readSystemClipboard } from "../../learn/clipboard";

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

export { wrapText } from "./vim-input-layout";

// =============================================================================
// Component
// =============================================================================

export function VimInput(props: VimInputProps) {
	const renderer = useRenderer();
	const vimOn = () => props.vimMode !== false;
	const noteProfile = () => props.profile === "note";
	const [editorState, setEditorState] = createSignal<EditorState>(
		createEditorState(props.value, { note: noteProfile() }),
	);
	const editorValue = () => editorState().value;
	const mode = () => editorState().mode;
	const cursor = () => editorState().cursor;
	const visualStart = () => editorState().visualAnchor ?? editorState().cursor;
	const selectionAnchor = () => editorState().insertAnchor;
	const exActive = () => editorState().exActive;
	const exBuffer = () => editorState().exBuffer;
	const pendingDisplay = () => {
		const current = editorState();
		const prefix = current.operatorCountExplicit ? String(current.operatorCount) : "";
		return `${prefix}${current.commandBuffer}${current.countBuffer}`;
	};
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
	// not on every keystroke/render. Display lines are derived from it.
	const layout = createMemo(() => new CellLayout(editorValue(), wrapWidth()));
	const lines = createMemo(() =>
		layout().rows.map((row) => layout().source.slice(row.start, row.end)),
	);
	const applyCoreState = (next: EditorState): void => {
		setEditorState(next);
	};

	const applyEditorTransition = (key: Parameters<typeof transitionEditor>[1]): void => {
		const core = editorState();
		const result = transitionEditor(core, key, layout());
		applyCoreState(result.state);
		if (result.state.value !== core.value) emitInput(result.state.value);
		if (result.status) setStatusMessage(result.status);
		if (result.effect === "submit" && core.value.trim() && !props.isStreaming) {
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

	// Reconcile controlled updates while treating an echoed internal value as
	// acknowledgement of the core state already applied for that key.
	createEffect(() => {
		const value = props.value;
		if (value !== previousValue) {
			const internalEdit = pendingInputValue === value;
			previousValue = value;
			pendingInputValue = null;
			if (!internalEdit) {
				applyCoreState(reconcileEditorValue(untrack(editorState), value));
			}
		}
	});

	// Turning vim off must always restore the plain insert editor, even if the
	// toggle happened while VimInput was in normal/visual mode.
	let previousVimOn = vimOn();
	createEffect(() => {
		const enabled = vimOn();
		if (enabled !== previousVimOn) {
			applyCoreState(setEditorVimEnabled(untrack(editorState), enabled));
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
				pendingDisplay() !== "");
		if (ownsChord) {
			onCleanup(registerSharedVimEditorFocus());
		}
	});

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
		applyEditorTransition({ sequence: text, paste: true });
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

		// Plain mode remains insert-only. Escape belongs to the parent (for
		// example, leaving Chat) but still clears an active insert selection.
		if (!vimOn() && keyName === "escape") {
			setEditorState((current) =>
				current.insertAnchor === null ? current : { ...current, insertAnchor: null },
			);
			return;
		}
		// In plain mode Ctrl+C remains available to the app-level exit handler.
		if (
			!vimOn() &&
			key.ctrl &&
			!key.meta &&
			!key.option &&
			keyName.toLowerCase() === "c"
		) {
			return;
		}
		applyEditorTransition(key);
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
		const anchor = selectionAnchor();
		if (mode() !== "insert" || anchor === null || anchor === cursor()) return null;
		return {
			start: Math.min(anchor, cursor()),
			end: Math.max(anchor, cursor()) - 1,
			background: "#7aa2f7",
		};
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
					borderColor={props.focused ? (vimOn() ? "#7aa2f7" : "#00aaff") : "#555555"}
					flexDirection="column"
					paddingLeft={1}
					paddingRight={1}
					height={view().visible + 2}
				>
					<Show
						when={editorValue() !== ""}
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
					<Show when={vimOn() && pendingDisplay()}>
						<text fg="#ffaa00">{pendingDisplay().slice(-4)}</text>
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
