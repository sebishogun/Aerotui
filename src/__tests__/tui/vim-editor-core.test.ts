import { describe, expect, test } from "bun:test";
import {
	createEditorState,
	reconcileEditorValue,
	resolveTextObject,
	setEditorVimEnabled,
	transitionEditor,
	MAX_VIM_COUNT,
	type EditorKey,
	type EditorState,
	type EditorTransition,
} from "../../tui/components/vim-editor-core";
import { CellLayout } from "../../tui/components/vim-input-layout";
import { mulberry32, seededInt } from "../utils/sim";

function normal(value: string, cursor = Math.max(0, value.length - 1)): EditorState {
	return createEditorState(value, { mode: "normal", cursor });
}

function press(
	state: EditorState,
	key: string | EditorKey,
	width = 80,
): EditorState {
	const input = typeof key === "string"
		? { name: key, sequence: key.length === 1 ? key : undefined }
		: key;
	return transitionEditor(state, input, new CellLayout(state.value, width)).state;
}

function keys(state: EditorState, input: string, width = 80): EditorState {
	for (const key of input) state = press(state, key, width);
	return state;
}

function step(
	state: EditorState,
	key: string | EditorKey,
	width = 80,
): EditorTransition {
	const input = typeof key === "string"
		? { name: key, sequence: key.length === 1 ? key : undefined }
		: key;
	return transitionEditor(state, input, new CellLayout(state.value, width));
}

describe("shifted commands and wrapped-row lines", () => {
	test("OpenTUI lowercase name plus shift makes A append at the current wrapped-row end", () => {
		let state = normal("alpha beta", 0);
		state = press(state, { name: "a", sequence: "A", shift: true }, 6);
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(6);
		state = press(state, "X", 6);
		expect(state.value).toBe("alpha Xbeta");
	});

	test("uppercase key names are normalized too", () => {
		const state = press(normal("alpha beta", 8), { name: "I", sequence: "I" }, 6);
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(6);
	});

	test("0, $, I, and A use the current visual row", () => {
		let state = normal("abcdefghijkl", 8);
		state = press(state, "0", 4);
		expect(state.cursor).toBe(8);
		state = press(state, "$", 4);
		expect(state.cursor).toBe(11);
		state = press(state, { name: "i", shift: true, sequence: "I" }, 4);
		expect(state.cursor).toBe(8);
	});

	test("V selects exactly the current wrapped row", () => {
		const state = press(normal("abcdefghijkl", 5), {
			name: "v",
			shift: true,
			sequence: "V",
		}, 4);
		expect(state.mode).toBe("visual-line");
		expect(state.visualAnchor).toBe(4);
		expect(state.cursor).toBe(7);
	});

	test("X and P use their shifted meanings", () => {
		let state = normal("abcd", 2);
		state = press(state, { name: "x", shift: true, sequence: "X" });
		expect(state.value).toBe("acd");
		expect(state.cursor).toBe(1);
		expect(state.register).toBe("b");
		state = { ...state, register: "Z" };
		state = press(state, { name: "p", shift: true, sequence: "P" });
		expect(state.value).toBe("aZcd");
	});

	test("S changes the current row and C/D operate to its end", () => {
		let state = press(normal("abcdefghijkl", 5), {
			name: "s",
			shift: true,
			sequence: "S",
		}, 4);
		expect(state.value).toBe("abcdijkl");
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(4);

		state = press(normal("abcdefghijkl", 5), {
			name: "d",
			shift: true,
			sequence: "D",
		}, 4);
		expect(state.value).toBe("abcdeijkl");

		state = press(normal("abcdefghijkl", 5), {
			name: "c",
			shift: true,
			sequence: "C",
		}, 4);
		expect(state.value).toBe("abcdeijkl");
		expect(state.mode).toBe("insert");
	});
});

describe("motions and counts", () => {
	test("e stops at the current word end before advancing to the next word", () => {
		let state = press(normal("hello world", 1), "e");
		expect(state.cursor).toBe(4);
		state = press(state, "e");
		expect(state.cursor).toBe(10);
	});

	test("W, B, E, and ge use whitespace-delimited WORDS", () => {
		let state = press(normal("aa-bb cc.dd ee", 0), { name: "w", shift: true, sequence: "W" });
		expect(state.cursor).toBe(6);
		state = press(state, { name: "e", shift: true, sequence: "E" });
		expect(state.cursor).toBe(10);
		state = press(state, { name: "b", shift: true, sequence: "B" });
		expect(state.cursor).toBe(6);
		state = keys(state, "ge");
		expect(state.cursor).toBe(4);
	});

	test("counts repeat motions and edits", () => {
		let state = keys(normal("one two three four", 0), "3w");
		expect(state.cursor).toBe(14);
		state = keys(normal("abcdef", 0), "3x");
		expect(state.value).toBe("def");
		state = keys(normal("abcdef", 4), "2X");
		expect(state.value).toBe("abef");
	});

	test("counts apply to substitute and ge", () => {
		let state = keys(normal("abcdef", 0), "3s");
		expect(state.value).toBe("def");
		expect(state.mode).toBe("insert");

		state = keys(normal("one two three four", 18), "2ge");
		expect(state.cursor).toBe(6);
	});

	test("j and k preserve terminal-cell columns across wrapped rows", () => {
		let state = press(normal("ab中cd文ef", 1), "j", 4);
		expect(state.cursor).toBe(4);
		state = press(state, "k", 4);
		expect(state.cursor).toBe(1);
	});
});

describe("count saturation and bounded put allocation", () => {
	test("count entry saturates count buffer to 2147483647", () => {
		const state = keys(normal("x", 0), "1".repeat(60));
		expect(state.countBuffer).toBe("2147483647");
		expect(state.pendingKeys).toHaveLength(String(MAX_VIM_COUNT).length + 1);
	});

	test("saturated count digits stop growing pending keys", () => {
		let state = keys(normal("x", 0), "9".repeat(10));
		expect(state.countBuffer).toBe("2147483647");
		const length = state.pendingKeys.length;
		state = keys(state, "9".repeat(50));
		expect(state.countBuffer).toBe("2147483647");
		expect(state.pendingKeys).toHaveLength(length);
	});

	test("visual mode counts saturate too", () => {
		let state = press(normal("abcdef", 1), "v");
		state = keys(state, "3".repeat(40));
		expect(state.mode).toBe("visual");
		expect(state.countBuffer).toBe("2147483647");
		const length = state.pendingKeys.length;
		state = keys(state, "3".repeat(20));
		expect(state.pendingKeys).toHaveLength(length);
	});

	test("saturated operator composition stays bounded and finite", () => {
		let state = keys(normal("line1\nline2", 0), "9999999999d");
		expect(state.operatorCount).toBe(MAX_VIM_COUNT);
		expect(state.commandBuffer).toBe("d");
		expect(state.countBuffer).toBe("");
		state = press(state, "d");
		expect(state.value).toBe("");
		expect(state.undoStack).toHaveLength(1);

		state = keys(normal("line1\nline2", 0), "2d9999999999d");
		expect(state.value).toBe("");
		expect(state.operatorCount).toBe(1);
	});

	test("rejects counted put over 4 MiB atomically", () => {
		let state = { ...normal("x", 0), register: "A" };
		state = keys(state, "5000000");
		const result = step(state, "p");
		expect(result.status).toBe("Vim count too large");
		expect(result.effect).toBeUndefined();
		expect(result.state.value).toBe("x");
		expect(result.state.register).toBe("A");
		expect(result.state.undoStack).toHaveLength(0);
		expect(result.state.lastChange).toBeNull();
		expect(result.state.countBuffer).toBe("");
		expect(result.state.commandBuffer).toBe("");
		expect(result.state.operatorCount).toBe(1);
		expect(result.state.pendingKeys).toHaveLength(0);
	});

	test("rejects a counted put just over 4 MiB and allows exactly 4 MiB", () => {
		const base = { ...normal("x", 0), register: "A" };
		const allowed = step(keys(base, "4194304"), "p");
		expect(allowed.status).toBeUndefined();
		expect(allowed.state.value.length).toBe(1 + 4194304);
		expect(allowed.state.cursor).toBe(4194304);

		const rejected = step(keys(base, "4194305"), "p");
		expect(rejected.status).toBe("Vim count too large");
		expect(rejected.state.value).toBe("x");

		const wide = { ...normal("x", 0), register: "AB" };
		const wideAllowed = step(keys(wide, "2097152"), "p");
		expect(wideAllowed.status).toBeUndefined();
		expect(wideAllowed.state.value.length).toBe(1 + 2 * 2097152);
		expect(wideAllowed.state.cursor).toBe(4194304);

		const wideRejected = step(keys(wide, "2097153"), "p");
		expect(wideRejected.status).toBe("Vim count too large");
		expect(wideRejected.state.value).toBe("x");
	});

	test("counted ASCII puts preserve CRLF grapheme cursor placement", () => {
		const base = { ...normal("x", 0), register: "\r\n" };
		const result = step(keys(base, "2"), "p");
		expect(result.state.value).toBe("x\r\n\r\n");
		expect(result.state.cursor).toBe(3);
	});

	test("allows an uncounted put of an over-4-MiB register", () => {
		const big = "A".repeat(5 * 1024 * 1024);
		const state = press({ ...normal("x", 0), register: big }, "p");
		expect(state.value).toBe("x" + big);
		expect(state.undoStack).toHaveLength(1);
		expect(state.lastChange).toHaveLength(1);
	});

	test("regression: 10^10 puts never reach String.repeat", () => {
		for (const put of ["p", "P"]) {
			let state = { ...normal("x", 0), register: "A" };
			state = keys(state, "10000000000");
			expect(state.countBuffer).toBe("2147483647");
			const result = step(state, put);
			expect(result.status, put).toBe("Vim count too large");
			expect(result.state.value, put).toBe("x");
			expect(result.state.countBuffer, put).toBe("");
			expect(result.state.operatorCount, put).toBe(1);
		}
	});

	test("rejection preserves text, register, history, and last change", () => {
		let initial = press(normal("xy", 0), "x");
		expect(initial.value).toBe("y");
		initial = { ...initial, register: "A" };
		let state = keys(initial, "5000000");
		const result = step(state, "p");
		expect(result.status).toBe("Vim count too large");
		expect(result.state.value).toBe(initial.value);
		expect(result.state.register).toBe(initial.register);
		expect(result.state.undoStack).toEqual(initial.undoStack);
		expect(result.state.redoStack).toEqual(initial.redoStack);
		expect(result.state.lastChange).toEqual(initial.lastChange);
		expect(result.state.mode).toBe("normal");
		expect(result.state.pendingKeys).toHaveLength(0);
		expect(result.state.commandBuffer).toBe("");
		expect(result.state.countBuffer).toBe("");
	});

	test("dot-repeat of a rejected put is a no-op without an undo entry", () => {
		let state = { ...normal("x", 0), register: "A" };
		state = keys(state, "5000000");
		const rejected = step(state, "p");
		expect(rejected.status).toBe("Vim count too large");
		expect(rejected.state.lastChange).toBeNull();
		let after = rejected.state;
		for (let i = 0; i < 3; i++) {
			const result = step(after, ".");
			after = result.state;
			expect(result.status).toBeUndefined();
			expect(after.value).toBe("x");
			expect(after.undoStack).toHaveLength(0);
		}
	});

	test("dot after a rejected put replays the prior accepted change, never the rejection", () => {
		let initial = press(normal("xy", 0), "x");
		expect(initial.value).toBe("y");
		initial = { ...initial, register: "A" };
		let state = keys(initial, "5000000");
		const rejected = step(state, "p");
		expect(rejected.status).toBe("Vim count too large");
		const repeated = press(rejected.state, ".");
		expect(repeated.value.length).toBeLessThan(100);
		expect(repeated.value).toBe("");
	});
});

describe("operators, text objects, and visual operations", () => {
	test("dd/cc/yy target the current wrapped row", () => {
		let state = keys(normal("abcdefghijkl", 5), "dd", 4);
		expect(state.value).toBe("abcdijkl");
		expect(state.register).toBe("efgh");

		state = keys(normal("abcdefghijkl", 5), "cc", 4);
		expect(state.value).toBe("abcdijkl");
		expect(state.mode).toBe("insert");

		state = keys(normal("abcdefghijkl", 5), "yy", 4);
		expect(state.value).toBe("abcdefghijkl");
		expect(state.register).toBe("efgh");
	});

	test("operator and motion counts compose", () => {
		let state = keys(normal("one two three four", 0), "d2w");
		expect(state.value).toBe("three four");
		state = keys(normal("one two three four", 0), "2dw");
		expect(state.value).toBe("three four");
	});

	test("cw changes through the word end but preserves trailing whitespace", () => {
		let state = keys(normal("one two three", 0), "cw");
		expect(state.value).toBe(" two three");
		expect(state.mode).toBe("insert");

		state = keys(normal("one two three", 0), "c2w");
		expect(state.value).toBe(" three");

		state = keys(normal("one two", 2), "cw");
		expect(state.value).toBe("on two");
		state = keys(normal("a bb", 0), "cw");
		expect(state.value).toBe(" bb");
	});

	test("d$, d0, and C use wrapped row bounds", () => {
		let state = keys(normal("abcdefghijkl", 5), "d$", 4);
		expect(state.value).toBe("abcdeijkl");
		state = keys(normal("abcdefghijkl", 6), "d0", 4);
		expect(state.value).toBe("abcdghijkl");
	});

	test("diw and ci( use text objects", () => {
		let state = keys(normal("say hello now", 5), "diw");
		expect(state.value).toBe("say  now");
		state = keys(normal("f(a + b) tail", 3), "ci(");
		expect(state.value).toBe("f() tail");
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(2);
	});

	test("ci( accepts the kitty-protocol Shift+9 key shape", () => {
		let state = keys(normal("f(a + b) tail", 3), "ci");
		state = press(state, { name: "9", sequence: "(", shift: true });

		expect(state.value).toBe("f() tail");
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(2);
	});

	test("visual delete, yank, and change operate on the selection", () => {
		let state = keys(normal("abcdef", 1), "vllx");
		expect(state.value).toBe("aef");
		expect(state.register).toBe("bcd");

		state = keys(normal("abcdef", 1), "vlly");
		expect(state.value).toBe("abcdef");
		expect(state.register).toBe("bcd");
		expect(state.mode).toBe("normal");

		state = keys(normal("abcdef", 1), "vllc");
		expect(state.value).toBe("aef");
		expect(state.mode).toBe("insert");
	});

	test("visual-line selection keeps whole wrapped rows when moving upward", () => {
		let state = press(normal("abcdefghijkl", 5), {
			name: "v",
			shift: true,
			sequence: "V",
		}, 4);
		state = press(state, "k", 4);
		state = press(state, "d", 4);
		expect(state.value).toBe("ijkl");
		expect(state.register).toBe("abcdefgh");
	});
});

describe("find, replace, case, history, and repeat", () => {
	test("kitty Shift+Backspace deletes instead of inserting DEL", () => {
		const state = press(createEditorState("abc"), {
			name: "backspace",
			sequence: "\x7f",
			shift: true,
		});

		expect(state.value).toBe("ab");
		expect(state.cursor).toBe(2);
	});

	test("f/F/t/T and ;/, find and repeat characters", () => {
		let state = keys(normal("a-b-c-b-a", 0), "fb");
		expect(state.cursor).toBe(2);
		state = press(state, ";");
		expect(state.cursor).toBe(6);
		state = press(state, ",");
		expect(state.cursor).toBe(2);
		state = keys(normal("a-b-c", 0), "tc");
		expect(state.cursor).toBe(3);
		state = keys(normal("a-b-c", 4), "Ta");
		expect(state.cursor).toBe(1);
	});

	test("semicolon and comma repeat one find unless they have their own count", () => {
		let state = keys(normal("a-b-b-b-b", 0), "2fb");
		expect(state.cursor).toBe(4);
		state = press(state, ";");
		expect(state.cursor).toBe(6);
		state = press(state, ",");
		expect(state.cursor).toBe(4);
		state = keys(state, "2;");
		expect(state.cursor).toBe(8);
	});

	test("f and F resolve row-locally when the cursor sits on a hard newline", () => {
		// Cursor 2 is the newline itself. It belongs to row 0 ("ab"), so f
		// searches beyond the row end (nothing to find: stays put) and F
		// searches backward within the row.
		let state = normal("ab\ncd", 2);
		state = keys(state, "fb");
		expect(state.cursor).toBe(2);
		state = keys(state, "Fa");
		expect(state.cursor).toBe(0);
		expect(state.value).toBe("ab\ncd");
	});

	test("r replaces and ~ toggles graphemes", () => {
		let state = keys(normal("abcde", 1), "2rX");
		expect(state.value).toBe("aXXde");
		state = keys(normal("aBcD", 0), "3~");
		expect(state.value).toBe("AbCD");
	});

	test("u and Ctrl+R undo and redo one user edit", () => {
		let state = press(normal("abcd", 1), "x");
		expect(state.value).toBe("acd");
		state = press(state, "u");
		expect(state.value).toBe("abcd");
		state = press(state, { name: "r", ctrl: true, sequence: "\u0012" });
		expect(state.value).toBe("acd");
	});

	test("dot repeats the last modifying command without replacing its recipe", () => {
		let state = press(normal("abcdef", 0), "x");
		state = press(state, ".");
		expect(state.value).toBe("cdef");
		state = press(state, ".");
		expect(state.value).toBe("def");
	});

	test("an insert session is one undo unit and dot-repeatable", () => {
		let state = keys(normal("ab", 0), "iXY");
		state = press(state, "escape");
		expect(state.value).toBe("XYab");
		state = press(state, "u");
		expect(state.value).toBe("ab");
		state = press(state, { name: "r", ctrl: true, sequence: "\u0012" });
		expect(state.value).toBe("XYab");
		state = press(state, ".");
		expect(state.value).toBe("XXYYab");
	});

	test("the initial insert-first chat session is undoable and dot-repeatable", () => {
		let state = createEditorState("ab");
		state = keys(state, "XY");
		state = press(state, "escape");
		expect(state.value).toBe("abXY");
		state = press(state, "u");
		expect(state.value).toBe("ab");
		expect(state.mode).toBe("normal");
		state = press(state, { name: "r", ctrl: true, sequence: "\u0012" });
		expect(state.value).toBe("abXY");
		state = press(state, ".");
		expect(state.value).toBe("abXXYY");
	});

	test("dot repeats visual character and visual-line changes", () => {
		let state = keys(normal("abcdefghi", 0), "vllx");
		expect(state.value).toBe("defghi");
		state = press(state, ".");
		expect(state.value).toBe("ghi");

		state = press(normal("abcdefghijkl", 1), {
			name: "v",
			shift: true,
			sequence: "V",
		}, 4);
		state = press(state, "d", 4);
		expect(state.value).toBe("efghijkl");
		state = press(state, ".", 4);
		expect(state.value).toBe("ijkl");
	});

	test("dot repeats visual text-object edits", () => {
		let state = keys(normal("one two three", 1), "viwd");
		expect(state.value).toBe(" two three");
		state = press(state, ".");
		expect(state.value).toBe("  three");

		state = keys(normal("f(a) f(b)", 2), "vi(cX");
		state = press(state, "escape");
		expect(state.value).toBe("f(X) f(b)");
		state = keys(state, "www");
		state = press(state, ".");
		expect(state.value).toBe("f(X) f(X)");
	});

	test("visual counts extend the selection and remain dot-repeatable", () => {
		let state = keys(normal("abcdefghi", 1), "v2ld");
		expect(state.value).toBe("aefghi");
		state = press(state, ".");
		expect(state.value).toBe("ahi");
	});

	test("a no-op dot does not add an undo entry", () => {
		const state = { ...normal("abc", 0), lastChange: [{ name: "z", sequence: "z" }] };
		const repeated = press(state, ".");
		expect(repeated.value).toBe("abc");
		expect(repeated.undoStack).toHaveLength(0);
	});
});

describe("empty, Unicode, and effects", () => {
	test("motions and edits do not create negative cursors on empty input", () => {
		let state = normal("", 0);
		for (const key of ["h", "l", "x", "X", "0", "$", "w", "b", "e", "~"]) {
			state = press(state, key, 3);
			expect(state.cursor).toBe(0);
			expect(state.value).toBe("");
		}
	});

	test("Ctrl-modified normal keys do not execute their unmodified commands", () => {
		const initial = normal("abcd", 1);
		for (const name of ["a", "u", "w", "x"]) {
			const state = press(initial, { name, ctrl: true, sequence: `ctrl-${name}` });
			expect(state.value).toBe("abcd");
			expect(state.cursor).toBe(1);
			expect(state.mode).toBe("normal");
		}
	});

	test("name-only special keys never insert their key names", () => {
		let state = createEditorState("");
		state = press(state, { name: "space" });
		state = press(state, { name: "tab" });
		expect(state.value).toBe("");
	});

	test("normal motions and x never split emoji or combining graphemes", () => {
		let state = press(normal("😀e\u0301中", 0), "l");
		expect(state.cursor).toBe(2);
		state = press(state, "x");
		expect(state.value).toBe("😀中");
		state = press(state, "h");
		expect(state.cursor).toBe(0);
		state = press(state, "x");
		expect(state.value).toBe("中");
	});

	test("Enter returns submit without changing state", () => {
		const state = normal("send me", 0);
		const result = transitionEditor(state, { name: "return", sequence: "\r" }, new CellLayout(state.value, 20));
		expect(result.effect).toBe("submit");
		expect(result.state).toEqual(state);
	});
});

describe("note profile — multiline insert and Ex commands", () => {
	function note(value: string, cursor = 0): EditorState {
		return createEditorState(value, { mode: "normal", cursor, note: true });
	}

	function noteInsert(value: string, cursor: number): EditorState {
		return createEditorState(value, { note: true, cursor });
	}

	function pressNote(
		state: EditorState,
		key: string | EditorKey,
		width = 80,
	): EditorState {
		const input = typeof key === "string"
			? { name: key, sequence: key.length === 1 ? key : undefined }
			: key;
		return transitionEditor(state, input, new CellLayout(state.value, width)).state;
	}

	function keysNote(state: EditorState, input: string, width = 80): EditorState {
		for (const key of input) state = pressNote(state, key, width);
		return state;
	}

	test("Enter in note insert mode inserts a newline instead of submitting", () => {
		let state = noteInsert("ab", 2);
		state = pressNote(state, { name: "return", sequence: "\r" });
		expect(state.value).toBe("ab\n");
		expect(state.cursor).toBe(3);
		expect(state.mode).toBe("insert");
	});

	test("Enter in note insert mode at mid-line splits the line", () => {
		let state = noteInsert("abcd", 2);
		state = pressNote(state, { name: "return", sequence: "\r" });
		expect(state.value).toBe("ab\ncd");
		expect(state.cursor).toBe(3);
	});

	test("the composer Enter still submits without mutating", () => {
		const result = transitionEditor(
			createEditorState("ab"),
			{ name: "return", sequence: "\r" },
			new CellLayout("ab", 20),
		);
		expect(result.effect).toBe("submit");
		expect(result.state.value).toBe("ab");
	});

	test("pasted sequences with newlines insert verbatim in note mode", () => {
		let state = noteInsert("a", 1);
		state = pressNote(state, { sequence: "b\nc", paste: true });
		expect(state.value).toBe("ab\nc");
		expect(state.cursor).toBe(4);
	});

	test("composer paste sequences without newlines insert verbatim too", () => {
		let state = createEditorState("a");
		state = pressNote(state, { sequence: "bcd", paste: true });
		expect(state.value).toBe("abcd");
	});

	test("a pasted single newline inserts as text in note mode — never an Enter", () => {
		let state = noteInsert("a", 1);
		const result = transitionEditor(
			state,
			{ sequence: "\n", paste: true },
			new CellLayout("a", 80),
		);
		state = result.state;
		expect(result.effect).toBeUndefined();
		expect(state.value).toBe("a\n");
		expect(state.cursor).toBe(2);
		expect(state.mode).toBe("insert");
	});

	test("a pasted single tab inserts verbatim in note mode — never dropped", () => {
		let state = noteInsert("a", 1);
		state = pressNote(state, { sequence: "\t", paste: true });
		expect(state.value).toBe("a\t");
		expect(state.cursor).toBe(2);
	});

	test("a pasted single newline inserts as text in the composer profile too", () => {
		// VimInput folds a composer single newline to a space before the core;
		// the core must then insert that single-char text as-is (no Enter).
		let state = createEditorState("a");
		const result = transitionEditor(
			state,
			{ sequence: " ", paste: true },
			new CellLayout("a", 80),
		);
		expect(result.effect).toBeUndefined();
		expect(result.state.value).toBe("a ");
	});

	test("a note-mode single-newline paste stays undoable", () => {
		let state = noteInsert("a", 1);
		state = pressNote(state, { sequence: "\n", paste: true });
		expect(state.value).toBe("a\n");
		state = pressNote(state, "escape");
		expect(state.mode).toBe("normal");
		state = pressNote(state, "u");
		expect(state.value).toBe("a");
	});

	test("a paste marker in normal mode is a no-op that never toggles anything", () => {
		const state = press(normal("ab"), { sequence: "hello", paste: true });
		expect(state.value).toBe("ab");
		expect(state.mode).toBe("normal");
		expect(state.commandBuffer).toBe("");
	});

	test("colon starts a note-profile Ex buffer in normal mode", () => {
		const state = pressNote(note("hello"), ":");
		expect(state.exActive).toBe(true);
		expect(state.exBuffer).toBe("");
		expect(state.mode).toBe("normal");
	});

	test("composer colon does not start an Ex buffer", () => {
		const state = press(normal("hello"), ":");
		expect(state.exActive).toBe(false);
		expect(state.exBuffer).toBe("");
	});

	test("Ex printable keys and backspace edit the buffer without touching the value", () => {
		let state = pressNote(note("hello"), ":");
		state = pressNote(state, "w");
		state = pressNote(state, "q");
		state = pressNote(state, "backspace");
		expect(state.exActive).toBe(true);
		expect(state.exBuffer).toBe("w");
		expect(state.value).toBe("hello");
	});

	test("escape cancels Ex input back to normal mode", () => {
		let state = pressNote(note("hello"), ":");
		state = pressNote(state, "w");
		state = pressNote(state, "escape");
		expect(state.exActive).toBe(false);
		expect(state.exBuffer).toBe("");
		expect(state.mode).toBe("normal");
	});

	test("Enter executes a known Ex command with an ex-command effect", () => {
		let state = pressNote(note("hello"), ":");
		state = pressNote(state, "w");
		const result = transitionEditor(
			state,
			{ name: "return", sequence: "\r" },
			new CellLayout(state.value, 80),
		);
		expect(result.effect).toBe("ex-command");
		expect(result.state.exActive).toBe(false);
		expect(result.state.exBuffer).toBe("w");
	});

	test("q! and wq are known Ex commands", () => {
		for (const cmd of ["q!", "wq"]) {
			let state = pressNote(note("hello"), ":");
			for (const ch of cmd) state = pressNote(state, ch);
			const result = transitionEditor(
				state,
				{ name: "return", sequence: "\r" },
				new CellLayout(state.value, 80),
			);
			expect(result.effect, cmd).toBe("ex-command");
			expect(result.state.exBuffer, cmd).toBe(cmd);
		}
	});

	test("unknown Ex commands stay open and report an ex-error effect", () => {
		let state = pressNote(note("hello"), ":");
		state = pressNote(state, "x");
		const result = transitionEditor(
			state,
			{ name: "return", sequence: "\r" },
			new CellLayout(state.value, 80),
		);
		expect(result.effect).toBe("ex-error");
		expect(result.state.exActive).toBe(true);
		expect(result.state.exBuffer).toBe("x");
	});

	test("j and k move across hard-newline rows preserving the cell column", () => {
		let state = note("ab\nwxyz", 1);
		state = pressNote(state, "j");
		expect(state.cursor).toBe(4);
		state = pressNote(state, "k");
		expect(state.cursor).toBe(1);
	});

	test("0, $, I, and A use the hard-newline row in notes", () => {
		let state = note("ab\nwxyz", 5);
		state = pressNote(state, "0");
		expect(state.cursor).toBe(3);
		state = pressNote(state, "$");
		expect(state.cursor).toBe(6);
		state = pressNote(state, { name: "a", shift: true, sequence: "A" });
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(7);
		state = pressNote(state, "escape");
		state = pressNote(state, { name: "i", shift: true, sequence: "I" });
		expect(state.cursor).toBe(3);
	});

	test("dd/cc/yy target the hard-newline row in notes", () => {
		let state = note("ab\nwxyz", 5);
		state = keysNote(state, "dd");
		expect(state.value).toBe("ab"); // last row: consumes its preceding newline
		expect(state.register).toBe("\nwxyz");

		state = note("ab\nwxyz", 5);
		state = keysNote(state, "yy");
		expect(state.value).toBe("ab\nwxyz");
		expect(state.register).toBe("wxyz");

		state = note("ab\nwxyz", 5);
		state = keysNote(state, "cc");
		expect(state.value).toBe("ab\n");
		expect(state.mode).toBe("insert");
	});

	test("V selects exactly the hard-newline row in notes", () => {
		let state = note("ab\nwxyz", 5);
		state = pressNote(state, { name: "v", shift: true, sequence: "V" });
		expect(state.mode).toBe("visual-line");
		expect(state.visualAnchor).toBe(3);
		expect(state.cursor).toBe(6);
	});

	test("insert-mode backspace across a newline joins the lines", () => {
		let state = noteInsert("ab\ncd", 3);
		state = pressNote(state, "backspace");
		expect(state.value).toBe("abcd");
		expect(state.cursor).toBe(2);
	});

	test("note Enter is dot-repeatable as a multiline insertion", () => {
		let state = note("ab", 2);
		state = pressNote(state, { name: "a", shift: true, sequence: "A" });
		state = pressNote(state, { name: "return", sequence: "\r" });
		state = pressNote(state, "X");
		state = pressNote(state, "escape");
		expect(state.value).toBe("ab\nX");
		state = pressNote(state, ".");
		expect(state.value).toBe("ab\nX\nX");
	});

	test("note normal-mode Enter moves down one rendered row and never submits", () => {
		const result = transitionEditor(
			note("ab\ncd\nef", 4),
			{ name: "return", sequence: "\r" },
			new CellLayout("ab\ncd\nef", 80),
		);
		expect(result.effect).toBeUndefined();
		expect(result.state.cursor).toBe(7); // row 2 (ef), cell 1
		expect(result.state.mode).toBe("normal");
		expect(result.state.value).toBe("ab\ncd\nef");
	});

	test("note normal-mode Enter on the last row is a safe no-op", () => {
		const result = transitionEditor(
			note("ab\ncd", 5),
			{ name: "return", sequence: "\r" },
			new CellLayout("ab\ncd", 80),
		);
		expect(result.effect).toBeUndefined();
		expect(result.state.cursor).toBe(4); // clamped to "d", stays on the last row
	});

	test("note normal-mode Enter with a count moves that many rows", () => {
		let state = note("ab\ncd\nef\ngh", 1);
		state = pressNote(state, "2");
		const result = transitionEditor(
			state,
			{ name: "return", sequence: "\r" },
			new CellLayout(state.value, 80),
		);
		expect(result.effect).toBeUndefined();
		expect(result.state.cursor).toBe(7); // row 2 (ef), cell 1
	});

	test("the composer normal-mode Enter still submits", () => {
		const result = transitionEditor(
			normal("send me"),
			{ name: "return", sequence: "\r" },
			new CellLayout("send me", 20),
		);
		expect(result.effect).toBe("submit");
		expect(result.state.value).toBe("send me");
	});
});

describe("hard-newline linewise delete separators", () => {
	function note(value: string, cursor = 0): EditorState {
		return createEditorState(value, { mode: "normal", cursor, note: true });
	}

	function keysNote(state: EditorState, input: string, width = 80): EditorState {
		for (const key of input) {
			state = transitionEditor(
				state,
				{ name: key, sequence: key.length === 1 ? key : undefined },
				new CellLayout(state.value, width),
			).state;
		}
		return state;
	}

	test("dd on the first hard row consumes its trailing newline", () => {
		let state = keysNote(note("line1\nline2", 0), "dd");
		expect(state.value).toBe("line2");
		expect(state.register).toBe("line1\n");

		state = keysNote(state, "dd");
		expect(state.value).toBe("");
	});

	test("dd on the last hard row consumes its preceding newline", () => {
		let state = keysNote(note("line1\nline2", 6), "dd");
		expect(state.value).toBe("line1");
		expect(state.register).toBe("\nline2");
	});

	test("counted dd consumes exactly one separator per deleted row", () => {
		let state = keysNote(note("line1\nline2\nline3", 0), "2dd");
		expect(state.value).toBe("line3");

		state = keysNote(note("line1\nline2\nline3", 7), "2dd");
		expect(state.value).toBe("line1");
	});

	test("dd on leading empty hard rows consumes their newlines", () => {
		let state = keysNote(note("\na", 0), "dd");
		expect(state.value).toBe("a");

		state = keysNote(note("a\n", 0), "dd");
		expect(state.value).toBe("");
	});

	test("dd on an empty middle hard row consumes only its own newline", () => {
		let state = keysNote(note("a\n\nb", 2), "dd");
		expect(state.value).toBe("a\nb");

		state = keysNote(note("a\n\nb", 3), "dd");
		expect(state.value).toBe("a\n");
	});

	test("dd on a wrapped row not reaching a hard-line end stays content-only", () => {
		let state = keysNote(note("abcdefgh\n", 1), "dd", 4);
		expect(state.value).toBe("efgh\n");
	});

	test("dd on a wrapped row reaching a hard-line end consumes the newline", () => {
		let state = keysNote(note("abcdef\nghi", 4), "dd", 4);
		expect(state.value).toBe("abcdghi");
	});

	test("visual-line d consumes the trailing newline of the selection", () => {
		let state = keysNote(note("a\nb\nc", 0), "Vjd");
		expect(state.value).toBe("c");
		expect(state.register).toBe("a\nb\n");
	});

	test("visual-line d on the last row consumes its preceding newline", () => {
		let state = keysNote(note("a\nb\nc", 4), "Vd");
		expect(state.value).toBe("a\nb");
		expect(state.register).toBe("\nc");
	});

	test("visual-line d on an empty row does not include the previous row", () => {
		let state = keysNote(note("a\n\nb", 2), "V");
		expect(state.visualAnchor).toBe(2);
		expect(state.cursor).toBe(2);
		state = keysNote(state, "d");
		expect(state.value).toBe("a\nb");
		expect(state.register).toBe("\n");

		state = keysNote(note("a\nb\n", 0), "GVd");
		expect(state.value).toBe("a\nb");
		expect(state.register).toBe("\n");

		state = keysNote(note("a\n\nb", 2), "Vy");
		expect(state.value).toBe("a\n\nb");
		expect(state.register).toBe("");

		state = keysNote(note("a\n\nb", 2), "Vc");
		expect(state.value).toBe("a\n\nb");
		expect(state.register).toBe("");
		expect(state.mode).toBe("insert");
	});

	test("visual-line movement can target an empty row", () => {
		let state = keysNote(note("a\n\nb", 0), "Vj");
		expect(state.visualAnchor).toBe(0);
		expect(state.cursor).toBe(2);
		state = keysNote(state, "d");
		expect(state.value).toBe("b");
		expect(state.register).toBe("a\n\n");
	});

	test("row-end motions stay on empty rows", () => {
		let state = keysNote(note("a\n\nb", 2), "$");
		expect(state.cursor).toBe(2);

		state = keysNote(note("a\nb\n", 0), "G");
		expect(state.cursor).toBe(4);
		state = keysNote(state, "j");
		expect(state.cursor).toBe(4);
		state = keysNote(state, "$");
		expect(state.cursor).toBe(4);
	});

	test("visual-line d spanning every row reaches an empty buffer", () => {
		const state = keysNote(note("a\nb", 0), "Vjd");
		expect(state.value).toBe("");
	});

	test("cc and visual-line c clear content but retain one editable line break", () => {
		let state = keysNote(note("line1\nline2", 0), "cc");
		expect(state.value).toBe("\nline2");
		expect(state.mode).toBe("insert");

		state = keysNote(note("a\nb\nc", 0), "Vjc");
		expect(state.value).toBe("\nc");
		expect(state.mode).toBe("insert");
	});

	test("dd undo restores the row content and its separator", () => {
		let state = keysNote(note("line1\nline2", 0), "dd");
		expect(state.value).toBe("line2");
		state = keysNote(state, "u");
		expect(state.value).toBe("line1\nline2");
	});

	test("dd dot-repeat converges to empty", () => {
		let state = keysNote(note("line1\nline2", 0), "dd");
		expect(state.value).toBe("line2");
		state = keysNote(state, ".");
		expect(state.value).toBe("");
	});
});

describe("resolveTextObject half-open ranges", () => {
	const OBJECT_RANGE_CASES: Array<{
		name: string;
		value: string;
		cursor: number;
		object: string;
		inner: [number, number];
		around: [number, number];
	}> = [
		// small words
		{ name: "w inside a word", value: "say hello now", cursor: 5, object: "w", inner: [4, 9], around: [4, 10] },
		{ name: "w on whitespace skips to the next word", value: "say hello now", cursor: 3, object: "w", inner: [4, 9], around: [4, 10] },
		{ name: "aw on the final word takes leading space at its end", value: "say hello now", cursor: 12, object: "w", inner: [10, 13], around: [9, 13] },
		{ name: "aw on the final word takes leading space from its start", value: "say hello now", cursor: 10, object: "w", inner: [10, 13], around: [9, 13] },
		{ name: "aw on the final word takes leading space mid-word", value: "say hello now", cursor: 11, object: "w", inner: [10, 13], around: [9, 13] },
		{ name: "w around includes trailing whitespace", value: "a b c", cursor: 2, object: "w", inner: [2, 3], around: [2, 4] },
		{ name: "w single-letter last word around takes leading space", value: "a b", cursor: 2, object: "w", inner: [2, 3], around: [1, 3] },
		{ name: "w on punctuation skips to the next word", value: "a-b c+d", cursor: 5, object: "w", inner: [6, 7], around: [6, 7] },
		// big words
		{ name: "W big word", value: "a-b c+d", cursor: 0, object: "W", inner: [0, 3], around: [0, 4] },
		{ name: "aW on the final big word takes leading space mid-word", value: "a-b c+d", cursor: 5, object: "W", inner: [4, 7], around: [3, 7] },
		{ name: "aW on the final big word takes leading space from its start", value: "a-b c+d", cursor: 4, object: "W", inner: [4, 7], around: [3, 7] },
		{ name: "aW on the final big word takes leading space at its end", value: "a-b c+d", cursor: 6, object: "W", inner: [4, 7], around: [3, 7] },
		{ name: "W on whitespace before the final big word includes it", value: "a-b c+d", cursor: 3, object: "W", inner: [4, 7], around: [3, 7] },
		// parens and the b alias
		{ name: "( inside", value: "f(a + b) tail", cursor: 3, object: "(", inner: [2, 7], around: [1, 8] },
		{ name: "( cursor on the opening delimiter", value: "f(a + b) tail", cursor: 1, object: "(", inner: [2, 7], around: [1, 8] },
		{ name: ") cursor on the closing delimiter", value: "f(a + b) tail", cursor: 7, object: ")", inner: [2, 7], around: [1, 8] },
		{ name: ") cursor before the pair picks the nearest pair", value: "f(a + b) tail", cursor: 0, object: ")", inner: [2, 7], around: [1, 8] },
		{ name: "b alias after the pair picks the nearest pair", value: "f(a + b) tail", cursor: 12, object: "b", inner: [2, 7], around: [1, 8] },
		{ name: "b alias for parens", value: "f(a + b) tail", cursor: 3, object: "b", inner: [2, 7], around: [1, 8] },
		// braces and the B alias
		{ name: "{ inside", value: "a{b}c", cursor: 2, object: "{", inner: [2, 3], around: [1, 4] },
		{ name: "} cursor on the closing delimiter", value: "a{b}c", cursor: 3, object: "}", inner: [2, 3], around: [1, 4] },
		{ name: "B alias for braces", value: "a{b}c", cursor: 2, object: "B", inner: [2, 3], around: [1, 4] },
		// brackets
		{ name: "[ inside", value: "x[one]y", cursor: 3, object: "[", inner: [2, 5], around: [1, 6] },
		{ name: "] cursor on the closing delimiter", value: "x[one]y", cursor: 4, object: "]", inner: [2, 5], around: [1, 6] },
		// angle brackets
		{ name: "< inside", value: "<tag>", cursor: 2, object: "<", inner: [1, 4], around: [0, 5] },
		{ name: "> cursor on the closing delimiter", value: "<tag>", cursor: 3, object: ">", inner: [1, 4], around: [0, 5] },
		// nesting
		{ name: "nested picks the smallest containing pair", value: "((a)b)", cursor: 2, object: "(", inner: [2, 3], around: [1, 4] },
		{ name: "nested cursor on the inner open uses the inner", value: "((a)b)", cursor: 1, object: "(", inner: [2, 3], around: [1, 4] },
		{ name: "nested cursor after the inner close uses the outer", value: "((a)b)", cursor: 4, object: "(", inner: [1, 5], around: [0, 6] },
		{ name: "nested cursor on the outer open uses the outer", value: "((a)b)", cursor: 0, object: "(", inner: [1, 5], around: [0, 6] },
		{ name: "nearest pair before the cursor", value: "(a) x (b)", cursor: 4, object: "(", inner: [1, 2], around: [0, 3] },
		{ name: "nearest pair after the cursor", value: "(a) x (b)", cursor: 9, object: "(", inner: [7, 8], around: [6, 9] },
		{ name: "cursor on the space after a close uses that pair", value: "(a) (b)", cursor: 3, object: "(", inner: [1, 2], around: [0, 3] },
		// quotes
		{ name: '" inside', value: 'say "hi" now', cursor: 5, object: '"', inner: [5, 7], around: [4, 8] },
		{ name: '" cursor on the opening quote', value: 'say "hi" now', cursor: 4, object: '"', inner: [5, 7], around: [4, 8] },
		{ name: '" cursor on the closing quote', value: 'say "hi" now', cursor: 7, object: '"', inner: [5, 7], around: [4, 8] },
		{ name: '" cursor before the pair', value: 'say "hi" now', cursor: 0, object: '"', inner: [5, 7], around: [4, 8] },
		{ name: '" cursor after the pair', value: 'say "hi" now', cursor: 12, object: '"', inner: [5, 7], around: [4, 8] },
		{ name: "escaped quotes are ignored", value: 'say "h\\"i" now', cursor: 5, object: '"', inner: [5, 9], around: [4, 10] },
		{ name: "odd backslashes escape the quote", value: '"a\\\\\\"b"', cursor: 3, object: '"', inner: [1, 7], around: [0, 8] },
		{ name: "' inside text with an apostrophe", value: "it's a 'cat'", cursor: 9, object: "'", inner: [8, 11], around: [7, 12] },
		{ name: "backtick quotes", value: "`code`", cursor: 2, object: "`", inner: [1, 5], around: [0, 6] },
		// empty objects
		{ name: "empty parens inner is empty and around is the pair", value: "()", cursor: 1, object: "(", inner: [1, 1], around: [0, 2] },
		{ name: "empty quotes inner is empty and around is the pair", value: '""', cursor: 1, object: '"', inner: [1, 1], around: [0, 2] },
	];

	test("inner and around resolve to half-open source ranges", () => {
		for (const c of OBJECT_RANGE_CASES) {
			expect(resolveTextObject(c.value, c.cursor, true, c.object), `${c.name} inner`).toEqual({
				start: c.inner[0],
				end: c.inner[1],
			});
			expect(resolveTextObject(c.value, c.cursor, false, c.object), `${c.name} around`).toEqual({
				start: c.around[0],
				end: c.around[1],
			});
		}
	});

	test("unmatched delimiters resolve to null", () => {
		const cases: Array<[string, number, string]> = [
			["(a", 1, "("],
			["a)", 1, ")"],
			["x[a", 2, "["],
			["a}b", 1, "}"],
			["<ab", 2, "<"],
			["a>b", 1, ">"],
			['"abc', 2, '"'],
			["abc'", 2, "'"],
			["`ab", 1, "`"],
			["(a)", 1, "{"],
			["(a", 1, "b"],
		];
		for (const [value, cursor, object] of cases) {
			expect(resolveTextObject(value, cursor, true, object), `${object} inner`).toBeNull();
			expect(resolveTextObject(value, cursor, false, object), `${object} around`).toBeNull();
		}
	});

	test("unknown objects resolve to null", () => {
		for (const object of ["x", "i", "a", "e", "E"]) {
			expect(resolveTextObject("(a)", 1, true, object)).toBeNull();
		}
	});
});

describe("text objects route through operators and visual mode", () => {
	test("c, d, y, and visual all apply the same resolver range", () => {
		const CASES: Array<{
			value: string;
			cursor: number;
			object: string;
			start: number;
			end: number;
		}> = [
			{ value: "f(a + b) tail", cursor: 3, object: "(", start: 2, end: 7 },
			{ value: "a{b}c", cursor: 2, object: "{", start: 2, end: 3 },
			{ value: "x[one]y", cursor: 3, object: "[", start: 2, end: 5 },
			{ value: "<tag>", cursor: 2, object: "<", start: 1, end: 4 },
			{ value: 'say "hi" now', cursor: 5, object: '"', start: 5, end: 7 },
			{ value: "it's a 'cat'", cursor: 9, object: "'", start: 8, end: 11 },
			{ value: "`code`", cursor: 2, object: "`", start: 1, end: 5 },
			{ value: "a-b c+d", cursor: 0, object: "W", start: 0, end: 3 },
			{ value: "say hello now", cursor: 5, object: "w", start: 4, end: 9 },
		];
		for (const c of CASES) {
			const expected = c.value.slice(0, c.start) + c.value.slice(c.end);
			const yanked = c.value.slice(c.start, c.end);
			let state = keys(normal(c.value, c.cursor), `di${c.object}`);
			expect(state.value, `di${c.object}`).toBe(expected);
			state = keys(normal(c.value, c.cursor), `ci${c.object}`);
			expect(state.value, `ci${c.object}`).toBe(expected);
			expect(state.mode, `ci${c.object}`).toBe("insert");
			state = keys(normal(c.value, c.cursor), `yi${c.object}`);
			expect(state.value, `yi${c.object}`).toBe(c.value);
			expect(state.register, `yi${c.object}`).toBe(yanked);
			state = keys(normal(c.value, c.cursor), `vi${c.object}d`);
			expect(state.value, `vi${c.object}d`).toBe(expected);
			state = keys(normal(c.value, c.cursor), `vi${c.object}y`);
			expect(state.value, `vi${c.object}y`).toBe(c.value);
			expect(state.register, `vi${c.object}y`).toBe(yanked);
		}
	});

	test("around text objects route through operators and visual mode", () => {
		let state = keys(normal("f(a + b) tail", 3), "ca(");
		expect(state.value).toBe("f tail");
		expect(state.mode).toBe("insert");
		state = keys(normal("a{b}c", 2), "da{");
		expect(state.value).toBe("ac");
		state = keys(normal('say "hi" now', 5), 'ya"');
		expect(state.value).toBe('say "hi" now');
		expect(state.register).toBe('"hi"');
		state = keys(normal("x[one]y", 3), "ca]");
		expect(state.value).toBe("xy");
		state = keys(normal("a-b c+d", 0), "daW");
		expect(state.value).toBe("c+d");
		state = keys(normal("<tag>", 2), "va>d");
		expect(state.value).toBe("");
		state = keys(normal("f(a + b) tail", 3), "va(");
		expect(state.mode).toBe("visual");
		expect(state.visualAnchor).toBe(1);
		expect(state.cursor).toBe(7);
		state = press(state, "d");
		expect(state.value).toBe("f tail");
	});

	test("b and B aliases work in operators", () => {
		let state = keys(normal("f(a + b) tail", 3), "dab");
		expect(state.value).toBe("f tail");
		state = keys(normal("a{b}c", 2), "ciB");
		expect(state.value).toBe("a{}c");
		expect(state.mode).toBe("insert");
	});

	test("nested pairs delete only the selected pair's content", () => {
		let state = keys(normal("((a)b)", 2), "di(");
		expect(state.value).toBe("(()b)");
		state = keys(normal("((a)b)", 4), "di(");
		expect(state.value).toBe("()");
		state = keys(normal("((a)b)", 0), "di(");
		expect(state.value).toBe("()");
	});

	test("empty objects cancel without mutating", () => {
		let state = keys(normal("()", 1), "ci(");
		expect(state.value).toBe("()");
		expect(state.mode).toBe("normal");
		state = keys(normal('""', 1), 'ci"');
		expect(state.value).toBe('""');
		expect(state.mode).toBe("normal");
		state = keys(normal("()", 1), "da(");
		expect(state.value).toBe("");
		state = keys(normal("()", 1), "vi(");
		expect(state.value).toBe("()");
		expect(state.mode).toBe("visual");
		expect(state.visualAnchor).toBe(1);
		expect(state.cursor).toBe(1);
	});

	test("aw/aW on final words include leading whitespace from any cursor position", () => {
		let state = keys(normal("say hello now", 10), "daw");
		expect(state.value).toBe("say hello");
		state = keys(normal("say hello now", 11), "daw");
		expect(state.value).toBe("say hello");
		state = keys(normal("a-b c+d", 4), "daW");
		expect(state.value).toBe("a-b");
		state = keys(normal("a-b c+d", 5), "daW");
		expect(state.value).toBe("a-b");
		state = keys(normal("a-b c+d", 6), "daW");
		expect(state.value).toBe("a-b");
	});

	test("empty visual objects cannot create destructive zero-width selections", () => {
		const CASES: Array<[string, number, string]> = [
			["()", 1, "("],
			["{}", 1, "{"],
			["[]", 1, "["],
			['""', 1, '"'],
		];
		for (const [value, cursor, object] of CASES) {
			for (const operator of ["d", "x", "c"]) {
				const state = keys(normal(value, cursor), `vi${object}${operator}`);
				expect(state.value, `vi${object}${operator}`).toBe(value);
				expect(state.mode, `vi${object}${operator}`).toBe("normal");
				expect(state.visualAnchor, `vi${object}${operator}`).toBeNull();
			}
		}
	});

	test("an empty visual object collapses a prior selection and makes operators inert", () => {
		const CASES: Array<{ value: string; start: number; keys: string }> = [
			{ value: "(())", start: 1, keys: "vlvi(" },
			{ value: 'a "" b', start: 1, keys: 'vlvi"' },
			{ value: "x [[]] y", start: 1, keys: "vllvi[" },
		];
		for (const c of CASES) {
			for (const operator of ["d", "x", "c"]) {
				const state = keys(normal(c.value, c.start), c.keys + operator);
				expect(state.value, `${c.keys}${operator}`).toBe(c.value);
				expect(state.mode, `${c.keys}${operator}`).toBe("normal");
				expect(state.visualAnchor, `${c.keys}${operator}`).toBeNull();
			}
		}
		for (const c of CASES) {
			const state = { ...normal(c.value, c.start), register: "saved" };
			const yanked = keys(state, c.keys + "y");
			expect(yanked.value, `${c.keys}y`).toBe(c.value);
			expect(yanked.register, `${c.keys}y`).toBe("saved");
			expect(yanked.mode, `${c.keys}y`).toBe("normal");
		}
	});

	test("a motion after an empty visual object clears the marker and restores operations", () => {
		let state = keys(normal("()", 1), "vi(");
		state = press(state, "l");
		state = press(state, "d");
		expect(state.value).toBe("(");
		state = keys(normal("()", 1), "vi(");
		state = press(state, "l");
		state = press(state, "y");
		expect(state.value).toBe("()");
		expect(state.register).toBe(")");
		state = keys(normal("a{b}c", 2), "vi{d");
		expect(state.value).toBe("a{}c");
	});

	test("unmatched delimiters cancel without mutation", () => {
		const cases: Array<[string, number, string]> = [
			["f(a", 2, "ci("],
			["a)b", 1, "d)"],
			["x[y", 2, "ci["],
			['say "hi', 4, 'di"'],
			["`ab", 1, "ci`"],
		];
		for (const [value, cursor, command] of cases) {
			const state = keys(normal(value, cursor), command);
			expect(state.value, command).toBe(value);
			expect(state.mode, command).toBe("normal");
		}
	});
});

describe("kitty shifted punctuation key shapes", () => {
	const SHIFTED_CASES: Array<{
		key: EditorKey;
		value: string;
		cursor: number;
		expected: string;
		expectedCursor: number;
	}> = [
		{ key: { name: "9", sequence: "(", shift: true }, value: "f(a + b) tail", cursor: 3, expected: "f() tail", expectedCursor: 2 },
		{ key: { name: "0", sequence: ")", shift: true }, value: "f(a + b) tail", cursor: 3, expected: "f() tail", expectedCursor: 2 },
		{ key: { name: "[", sequence: "[", shift: false }, value: "x[one]y", cursor: 3, expected: "x[]y", expectedCursor: 2 },
		{ key: { name: "]", sequence: "]", shift: false }, value: "x[one]y", cursor: 3, expected: "x[]y", expectedCursor: 2 },
		{ key: { name: "[", sequence: "{", shift: true }, value: "a{b}c", cursor: 2, expected: "a{}c", expectedCursor: 2 },
		{ key: { name: "]", sequence: "}", shift: true }, value: "a{b}c", cursor: 2, expected: "a{}c", expectedCursor: 2 },
		{ key: { name: ",", sequence: "<", shift: true }, value: "<tag>", cursor: 2, expected: "<>", expectedCursor: 1 },
		{ key: { name: ".", sequence: ">", shift: true }, value: "<tag>", cursor: 2, expected: "<>", expectedCursor: 1 },
		{ key: { name: "'", sequence: '"', shift: true }, value: 'say "hi" now', cursor: 5, expected: 'say "" now', expectedCursor: 5 },
		{ key: { name: "'", sequence: "'", shift: false }, value: "it's a 'cat'", cursor: 9, expected: "it's a ''", expectedCursor: 8 },
		{ key: { name: "`", sequence: "`", shift: false }, value: "`code`", cursor: 2, expected: "``", expectedCursor: 1 },
		{ key: { name: "w", sequence: "W", shift: true }, value: "a-b c+d", cursor: 5, expected: "a-b ", expectedCursor: 4 },
	];

	test("ci with each shifted object key shape changes the same range", () => {
		for (const c of SHIFTED_CASES) {
			let state = keys(normal(c.value, c.cursor), "ci");
			state = press(state, c.key);
			expect(state.value, `ci ${c.key.name}+shift=${c.key.sequence}`).toBe(c.expected);
			expect(state.mode, `ci ${c.key.name}+shift=${c.key.sequence}`).toBe("insert");
			expect(state.cursor, `ci ${c.key.name}+shift=${c.key.sequence}`).toBe(c.expectedCursor);
		}
	});

	test("vi with each shifted object key shape selects and deletes the same range", () => {
		for (const c of SHIFTED_CASES) {
			let state = keys(normal(c.value, c.cursor), "vi");
			state = press(state, c.key);
			expect(state.mode, `vi ${c.key.name}+shift=${c.key.sequence}`).toBe("visual");
			state = press(state, "d");
			expect(state.value, `vi ${c.key.name}+shift=${c.key.sequence}`).toBe(c.expected);
			expect(state.mode, `vi ${c.key.name}+shift=${c.key.sequence}`).toBe("normal");
		}
	});
});

describe("gg and G rendered-row jumps", () => {
	test("hard-newline rows: gg to first, G to last, counts to one-based rows", () => {
		const ROWS: Array<{ keys: string; from: number; expected: number }> = [
			{ keys: "gg", from: 6, expected: 0 },
			{ keys: "G", from: 0, expected: 6 },
			{ keys: "1gg", from: 6, expected: 0 },
			{ keys: "1G", from: 6, expected: 0 },
			{ keys: "2gg", from: 0, expected: 6 },
			{ keys: "2G", from: 0, expected: 6 },
			{ keys: "5gg", from: 0, expected: 6 },
			{ keys: "9G", from: 0, expected: 6 },
		];
		for (const c of ROWS) {
			const state = keys(normal("line1\nline2", c.from), c.keys);
			expect(state.cursor, `${c.keys} from ${c.from}`).toBe(c.expected);
			expect(state.value, c.keys).toBe("line1\nline2");
		}
	});

	test("width-4 wrapped rows: gg/G/counts/clamps share one one-based row", () => {
		const ROWS: Array<{ keys: string; from: number; expected: number }> = [
			{ keys: "gg", from: 5, expected: 0 },
			{ keys: "G", from: 0, expected: 8 },
			{ keys: "2gg", from: 9, expected: 4 },
			{ keys: "2G", from: 9, expected: 4 },
			{ keys: "3gg", from: 0, expected: 8 },
			{ keys: "3G", from: 0, expected: 8 },
			{ keys: "7gg", from: 0, expected: 8 },
			{ keys: "7G", from: 0, expected: 8 },
		];
		for (const c of ROWS) {
			const state = keys(normal("abcdefghijkl", c.from), c.keys, 4);
			expect(state.cursor, `${c.keys} from ${c.from}`).toBe(c.expected);
			expect(state.value, c.keys).toBe("abcdefghijkl");
		}
	});

	test("jumps land at the row start, never the prior display column", () => {
		let state = keys(normal("abcdefghijkl", 9), "gg", 4);
		expect(state.cursor).toBe(0);
		state = keys(normal("abcdefghijkl", 5), "G", 4);
		expect(state.cursor).toBe(8);
		state = keys(normal("abcdefghijkl", 2), "gg", 4);
		expect(state.cursor).toBe(0);
		state = keys(normal("abcdefghijkl", 11), "G", 4);
		expect(state.cursor).toBe(8);
		state = keys(normal("abcdefghijkl", 10), "2gg", 4);
		expect(state.cursor).toBe(4);
		state = keys(normal("abcdefghijkl", 0), "2G", 4);
		expect(state.cursor).toBe(4);
	});

	test("the real shifted OpenTUI key shape for G works in normal and visual mode", () => {
		const shifted = press(normal("line1\nline2", 0), { name: "g", sequence: "G", shift: true });
		expect(shifted.cursor).toBe(6);
		const capitalized = press(normal("line1\nline2", 0), { name: "G", sequence: "G" });
		expect(capitalized.cursor).toBe(6);

		let state = keys(normal("abcdefghijkl", 5), "v", 4);
		state = press(state, { name: "g", sequence: "G", shift: true }, 4);
		expect(state.mode).toBe("visual");
		expect(state.visualAnchor).toBe(5);
		expect(state.cursor).toBe(8);

		state = keys(normal("line1\nline2", 0), "d");
		state = press(state, { name: "g", sequence: "G", shift: true });
		expect(state.value).toBe("");
		expect(state.register).toBe("line1\nline2");
	});

	test("empty and blank rows stay at valid grapheme-boundary offsets", () => {
		let state = keys(normal("", 0), "gg");
		expect(state.cursor).toBe(0);
		state = press(state, "G");
		expect(state.cursor).toBe(0);

		state = keys(normal("\n", 0), "G");
		expect(state.cursor).toBe(1);
		state = keys(normal("\n", 0), "gg");
		expect(state.cursor).toBe(0);

		state = keys(normal("a\n", 0), "G");
		expect(state.cursor).toBe(2);

		state = keys(normal("a\n\nb", 0), "2gg");
		expect(state.cursor).toBe(2);
		state = keys(normal("a\n\nb", 0), "3gg");
		expect(state.cursor).toBe(3);
		state = keys(normal("a\n\nb", 0), "G");
		expect(state.cursor).toBe(3);
	});

	test("rows starting with emoji, CJK, and combining clusters are grapheme-safe targets", () => {
		const value = "😀e\u0301中"; // rows [0,2) [2,4) [4,5) at width 2
		let state = keys(normal(value, 0), "G", 2);
		expect(state.cursor).toBe(4);
		state = keys(normal(value, 4), "gg", 2);
		expect(state.cursor).toBe(0);
		state = keys(normal(value, 5), "2gg", 2);
		expect(state.cursor).toBe(2);
		state = keys(normal("🚀x", 0), "G", 2);
		expect(state.cursor).toBe(2);
	});

	test("vgg/vG extend the selection and v-ops use the whole range", () => {
		const CASES: Array<{
			keys: string;
			from: number;
			value: string;
			register: string;
			insert?: boolean;
		}> = [
			{ keys: "vggd", from: 5, value: "ghijkl", register: "abcdef" },
			{ keys: "vGd", from: 5, value: "abcdejkl", register: "fghi" },
			{ keys: "vGc", from: 5, value: "abcdejkl", register: "fghi", insert: true },
			{ keys: "vGy", from: 5, value: "abcdefghijkl", register: "fghi" },
			{ keys: "Vggd", from: 5, value: "ijkl", register: "abcdefgh" },
			{ keys: "Vggc", from: 5, value: "ijkl", register: "abcdefgh", insert: true },
			{ keys: "VGy", from: 5, value: "abcdefghijkl", register: "efghijkl" },
		];
		for (const c of CASES) {
			const state = keys(normal("abcdefghijkl", c.from), c.keys, 4);
			expect(state.value, c.keys).toBe(c.value);
			expect(state.register, c.keys).toBe(c.register);
			expect(state.mode, c.keys).toBe(c.insert ? "insert" : "normal");
		}
	});

	test("Vgg/VG on hard rows keep whole-row selection and separator behavior", () => {
		let state = keys(normal("line1\nline2", 0), "Vggd");
		expect(state.value).toBe("line2");
		expect(state.register).toBe("line1\n");

		state = keys(normal("line1\nline2", 0), "VGd");
		expect(state.value).toBe("");
		expect(state.register).toBe("line1\nline2");
	});

	test("visual counted G extends the selection to the counted row", () => {
		const v = keys(normal("abcdefghijkl", 5), "v2Gd", 4);
		expect(v.value).toBe("abcdghijkl");
		expect(v.register).toBe("ef");

		const V = keys(normal("abcdefghijkl", 5), "V2Gd", 4);
		expect(V.value).toBe("abcdijkl");
		expect(V.register).toBe("efgh");
	});

	test("invalid pending-g sequences clean up like other pendings", () => {
		let state = keys(normal("line1\nline2", 6), "gx");
		expect(state.cursor).toBe(6);
		expect(state.commandBuffer).toBe("");
		expect(state.pendingKeys).toHaveLength(0);

		state = keys(normal("line1\nline2", 6), "gG");
		expect(state.cursor).toBe(6);

		state = keys(normal("line1\nline2", 0), "dgx");
		expect(state.value).toBe("line1\nline2");
		expect(state.commandBuffer).toBe("");
		expect(state.pendingKeys).toHaveLength(0);
	});
});

describe("linewise jump operators (dG, dgg, cG, cgg, yG, ygg)", () => {
	test("all six operator forms work from above and below the target", () => {
		const DELETES: Array<{ keys: string; from: number; value: string; register: string }> = [
			{ keys: "dgg", from: 12, value: "", register: "line1\nline2\nline3" },
			{ keys: "dG", from: 0, value: "", register: "line1\nline2\nline3" },
			{ keys: "dG", from: 6, value: "line1", register: "\nline2\nline3" },
			{ keys: "dgg", from: 6, value: "line3", register: "line1\nline2\n" },
		];
		for (const c of DELETES) {
			const state = keys(normal("line1\nline2\nline3", c.from), c.keys);
			expect(state.value, c.keys).toBe(c.value);
			expect(state.register, c.keys).toBe(c.register);
		}
	});

	test("cG/cgg clear content but retain one editable line break", () => {
		const cG = keys(normal("line1\nline2\nline3", 6), "cG");
		expect(cG.value).toBe("line1\n");
		expect(cG.mode).toBe("insert");

		const cgg = keys(normal("line1\nline2\nline3", 6), "cgg");
		expect(cgg.value).toBe("\nline3");
		expect(cgg.mode).toBe("insert");
	});

	test("yG/ygg yank row content with internal newlines and no outer separator", () => {
		const whole = keys(normal("line1\nline2\nline3", 0), "yG");
		expect(whole.value).toBe("line1\nline2\nline3");
		expect(whole.register).toBe("line1\nline2\nline3");

		const mid = keys(normal("line1\nline2\nline3", 6), "yG");
		expect(mid.register).toBe("line2\nline3");

		const ygg = keys(normal("line1\nline2\nline3", 12), "ygg");
		expect(ygg.register).toBe("line1\nline2\nline3");

		const yggMid = keys(normal("line1\nline2\nline3", 6), "ygg");
		expect(yggMid.register).toBe("line1\nline2");
	});

	test("wrapped-row jump operators use whole rendered rows", () => {
		const state = keys(normal("abcdefghijkl", 5), "dG", 4);
		expect(state.value).toBe("abcd");
		expect(state.register).toBe("efghijkl");

		const dgg = keys(normal("abcdefghijkl", 5), "dgg", 4);
		expect(dgg.value).toBe("ijkl");
		expect(dgg.register).toBe("abcdefgh");

		const cG = keys(normal("abcdefghijkl", 5), "cG", 4);
		expect(cG.value).toBe("abcd");
		expect(cG.mode).toBe("insert");

		const yG = keys(normal("abcdefghijkl", 5), "yG", 4);
		expect(yG.register).toBe("efghijkl");

		const ygg = keys(normal("abcdefghijkl", 9), "ygg", 4);
		expect(ygg.register).toBe("abcdefghijkl");
	});

	test("operator and motion counts compose and clamp", () => {
		const doc = "l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8";
		const state = keys(normal(doc, 0), "2d3G");
		expect(state.value).toBe("l7\nl8");
		expect(state.register).toBe("l1\nl2\nl3\nl4\nl5\nl6\n");

		const swapped = keys(normal(doc, 0), "3d2G");
		expect(swapped.value).toBe("l7\nl8");

		const ggComposed = keys(normal(doc, 0), "2d3gg");
		expect(ggComposed.value).toBe("l7\nl8");

		const clamped = keys(normal(doc, 0), "2d9G");
		expect(clamped.value).toBe("");

		const prefixTargeted = keys(normal(doc, 0), "2dG");
		expect(prefixTargeted.value).toBe("l3\nl4\nl5\nl6\nl7\nl8");

		const yComposed = keys(normal(doc, 0), "2y3G");
		expect(yComposed.register).toBe("l1\nl2\nl3\nl4\nl5\nl6");

		const huge = keys(normal(doc, 0), `${"1".repeat(60)}G`);
		expect(huge.cursor).toBe(21);
		const hugeOperator = keys(normal(doc, 0), `${"1".repeat(60)}dG`);
		expect(hugeOperator.value).toBe("");
	});

	test("operator-prefix counts target an explicit row like a post-operator count", () => {
		const doc = "l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8";
		const d = keys(normal(doc, 0), "2dG");
		expect(d.value).toBe("l3\nl4\nl5\nl6\nl7\nl8");
		expect(d.register).toBe("l1\nl2\n");

		const dEquiv = keys(normal(doc, 0), "d2G");
		expect(dEquiv.value).toBe("l3\nl4\nl5\nl6\nl7\nl8");

		const c = keys(normal(doc, 0), "2cG");
		expect(c.value).toBe("\nl3\nl4\nl5\nl6\nl7\nl8");
		expect(c.mode).toBe("insert");

		const y = keys(normal(doc, 0), "2yG");
		expect(y.register).toBe("l1\nl2");

		const one = keys(normal(doc, 0), "1dG");
		expect(one.value).toBe("l2\nl3\nl4\nl5\nl6\nl7\nl8");
		expect(one.register).toBe("l1\n");

		const oneC = keys(normal(doc, 0), "1cG");
		expect(oneC.value).toBe("\nl2\nl3\nl4\nl5\nl6\nl7\nl8");
		expect(oneC.mode).toBe("insert");

		const oneY = keys(normal(doc, 0), "1yG");
		expect(oneY.register).toBe("l1");
	});

	test("operatorCountExplicit tracks an entered operator prefix through the lifecycle", () => {
		const doc = "l1\nl2\nl3\nl4";
		let state = keys(normal(doc, 0), "2d");
		expect(state.operatorCountExplicit).toBe(true);
		state = press(state, "G");
		expect(state.operatorCountExplicit).toBe(false);

		state = keys(normal(doc, 0), "d");
		expect(state.operatorCountExplicit).toBe(false);
		state = press(state, "3");
		expect(state.operatorCountExplicit).toBe(false);
		state = press(state, "G");
		expect(state.value).toBe("l4");

		state = keys(normal(doc, 0), "2dg");
		expect(state.operatorCountExplicit).toBe(true);
		state = keys(normal(doc, 0), "dg");
		expect(state.operatorCountExplicit).toBe(false);

		state = keys(normal(doc, 0), "2gx");
		expect(state.operatorCountExplicit).toBe(false);

		state = keys(normal(doc, 0), "2d");
		state = press(state, "escape");
		expect(state.operatorCountExplicit).toBe(false);

		state = keys(normal(doc, 0), "2dG");
		expect(state.value).toBe("l3\nl4");
		state = press(state, "u");
		expect(state.operatorCountExplicit).toBe(false);
		expect(state.value).toBe(doc);
		state = press(state, ".");
		expect(state.value).toBe("l3\nl4");
	});

	test("cG from the first row clears everything into insert mode", () => {
		const state = keys(normal("l1\nl2\nl3\nl4", 0), "cG");
		expect(state.value).toBe("");
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(0);
		expect(state.register).toBe("l1\nl2\nl3\nl4");
	});

	test("dG on the last row consumes its preceding separator", () => {
		const state = keys(normal("l1\nl2\nl3", 8), "dG");
		expect(state.value).toBe("l1\nl2");
		expect(state.register).toBe("\nl3");
	});

	test("0dG is a row-start motion followed by a bare dG to the last row", () => {
		const state = keys(normal("l1\nl2\nl3\nl4", 4), "0dG");
		expect(state.value).toBe("l1");
		expect(state.register).toBe("\nl2\nl3\nl4");
	});

	test("12dG and d12G target the same twelfth row", () => {
		const doc = Array.from({ length: 15 }, (_, i) => `l${i + 1}`).join("\n");
		const expected = Array.from({ length: 3 }, (_, i) => `l${i + 13}`).join("\n");
		const register = Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join("\n") + "\n";
		const twelve = keys(normal(doc, 0), "12dG");
		expect(twelve.value).toBe(expected);
		expect(twelve.register).toBe(register);
		const dTwelve = keys(normal(doc, 0), "d12G");
		expect(dTwelve.value).toBe(expected);
	});

	test("G on a trailing-newline document lands on the final empty rendered row", () => {
		let state = keys(normal("a\nb\n", 0), "G");
		expect(state.cursor).toBe(4);
		state = keys(normal("a\nb\n", 0), "2G");
		expect(state.cursor).toBe(2);
		state = keys(normal("a\nb\n", 2), "dG");
		expect(state.value).toBe("a");
		expect(state.register).toBe("\nb\n");
	});

	test("dot after cG replays the row-jump change once Esc commits it", () => {
		let state = keys(normal("l1\nl2\nl3\nl4", 3), "cG");
		expect(state.value).toBe("l1\n");
		expect(state.mode).toBe("insert");
		state = press(state, "escape");
		expect(state.mode).toBe("normal");
		state = press(state, ".");
		expect(state.value).toBe("");
		expect(state.mode).toBe("normal");
	});

	test("out-of-range dG on a single rendered row deletes it", () => {
		const single = keys(normal("single", 0), "dG");
		expect(single.value).toBe("");
		expect(single.register).toBe("single");
		const counted = keys(normal("single", 0), "5dG");
		expect(counted.value).toBe("");
	});

	test("undo restores jump-operator deletes", () => {
		let state = keys(normal("line1\nline2\nline3", 6), "dG");
		expect(state.value).toBe("line1");
		state = press(state, "u");
		expect(state.value).toBe("line1\nline2\nline3");

		state = keys(normal("line1\nline2\nline3", 6), "dgg");
		expect(state.value).toBe("line3");
		state = press(state, "u");
		expect(state.value).toBe("line1\nline2\nline3");
	});

	test("dot repeats dgg/dG linewise to exhaustion", () => {
		let state = keys(normal("line1\nline2\nline3", 6), "dgg");
		expect(state.value).toBe("line3");
		state = press(state, ".");
		expect(state.value).toBe("");
		state = press(state, ".");
		expect(state.value).toBe("");

		state = keys(normal("line1\nline2\nline3", 6), "dG");
		expect(state.value).toBe("line1");
		state = press(state, ".");
		expect(state.value).toBe("");

		state = keys(normal("l1\nl2\nl3\nl4\nl5\nl6", 0), "2dG");
		expect(state.value).toBe("l3\nl4\nl5\nl6");
		state = press(state, ".");
		expect(state.value).toBe("l5\nl6");
	});
});

describe("huge counts terminate and converge", () => {
	const HUGE = "10000000000";
	const FIXTURE = "one two three"; // words 0..2, 4..6, 8..12, length 13

	function rangeCheck(state: EditorState, label: string): void {
		expect(state.cursor, `${label} cursor`).toBeGreaterThanOrEqual(0);
		expect(state.cursor, `${label} cursor`).toBeLessThanOrEqual(state.value.length);
		expect(state.value, `${label} value`).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/);
	}

	test("huge count terminates for w", () => {
		const state = keys(normal(FIXTURE, 0), `${HUGE}w`);
		expect(state.value).toBe(FIXTURE);
		expect(state.mode).toBe("normal");
		expect(state.cursor).toBe(12); // clamped to the final grapheme start
	});

	test("huge counts terminate for b, e, ge, h, and l", () => {
		const cases: Array<[string, number, number]> = [
			["w", 0, 12],
			["b", 12, 0],
			["e", 0, 12],
			["ge", 12, 0],
			["h", 5, 0],
			["l", 0, 12],
		];
		for (const [command, cursor, expected] of cases) {
			const state = keys(normal(FIXTURE, cursor), `${HUGE}${command}`);
			expect(state.value, command).toBe(FIXTURE);
			expect(state.mode, command).toBe("normal");
			expect(state.cursor, command).toBe(expected);
			rangeCheck(state, command);
		}
	});

	test("huge counts terminate for x, X, and s", () => {
		const x = keys(normal(FIXTURE, 1), `${HUGE}x`);
		expect(x.value).toBe("o");
		expect(x.mode).toBe("normal");
		expect(x.cursor).toBe(0); // normal cursor clamps to the start of "o"
		expect(x.undoStack).toHaveLength(1);

		const bigX = keys(normal(FIXTURE, 12), `${HUGE}X`);
		expect(bigX.value).toBe("e");
		expect(bigX.mode).toBe("normal");
		expect(bigX.cursor).toBe(0);
		expect(bigX.undoStack).toHaveLength(1);

		const s = keys(normal(FIXTURE, 1), `${HUGE}s`);
		expect(s.value).toBe("o");
		expect(s.mode).toBe("insert");
		expect(s.cursor).toBe(1);
		expect(s.undoStack).toHaveLength(0); // insert session commits on Esc
	});

	test("huge counts terminate for operator-word and operator-l motions", () => {
		for (const command of ["d10000000000w", "10000000000dw", "2d10000000000w", "d10000000000l"]) {
			const state = keys(normal(FIXTURE, 0), command);
			expect(state.value, command).toBe("");
			expect(state.mode, command).toBe("normal");
			expect(state.cursor, command).toBe(0);
			expect(state.undoStack, command).toHaveLength(1);
		}
	});

	test("huge counts terminate for cw", () => {
		const state = keys(normal(FIXTURE, 0), `${HUGE}cw`);
		expect(state.value).toBe("");
		expect(state.mode).toBe("insert");
		expect(state.cursor).toBe(0);
		expect(state.undoStack).toHaveLength(0); // insert session commits on Esc

		const space = keys(normal("one two three", 3), `${HUGE}cw`);
		expect(space.value).toBe("one"); // cw on whitespace falls through to the plain w end
		expect(space.mode).toBe("insert");
		expect(space.cursor).toBe(3);
	});

	test("huge counts terminate for r and ~ with the same grapheme-capped result", () => {
		const r = keys(normal("abcde", 1), `${HUGE}rX`);
		expect(r.value).toBe("aXXXX");
		expect(r.cursor).toBe(1);

		const tilde = keys(normal("aBcD", 0), `${HUGE}~`);
		expect(tilde.value).toBe("AbCd");
		expect(tilde.cursor).toBe(3); // final toggled grapheme start
	});

	test("huge find counts stop when occurrences are exhausted", () => {
		const state = keys(normal("a-b-c", 0), `${HUGE}fb`);
		expect(state.value).toBe("a-b-c");
		expect(state.cursor).toBe(0);
	});

	test("huge counted motions never land mid-grapheme", () => {
		const value = "😀e\u0301中"; // graphemes: 😀(0-2), "e"+accent(2-4), 中(4-5)
		const forward = keys(normal(value, 0), `${HUGE}l`);
		expect(forward.cursor).toBe(4); // start of the final CJK grapheme
		rangeCheck(forward, "l");

		const backward = keys(forward, `${HUGE}h`);
		expect(backward.cursor).toBe(0);
		rangeCheck(backward, "h");

		const x = keys(normal(value, 0), `${HUGE}x`);
		expect(x.value).toBe("");
		expect(x.cursor).toBe(0);
	});

	test("a huge w over a 2000-word document converges on the final word start", () => {
		const fixture = Array.from({ length: 2000 }, () => "w").join(" ");
		const state = keys(normal(fixture, 0), "1000000w");
		expect(state.value).toBe(fixture);
		expect(state.cursor).toBe(fixture.length - 1); // final word "w" at 3998
	});

	test("huge counts terminate for backward and endpoint operator motions", () => {
		const db = keys(normal(FIXTURE, 12), `${HUGE}db`);
		expect(db.value).toBe("e");
		expect(db.mode).toBe("normal");
		expect(db.cursor).toBe(0);
		expect(db.undoStack).toHaveLength(1);

		const de = keys(normal(FIXTURE, 0), `${HUGE}de`);
		expect(de.value).toBe("");
		expect(de.mode).toBe("normal");
		expect(de.cursor).toBe(0);
		expect(de.undoStack).toHaveLength(1);

		const dh = keys(normal(FIXTURE, 5), `${HUGE}dh`);
		expect(dh.value).toBe("wo three");
		expect(dh.mode).toBe("normal");
		expect(dh.cursor).toBe(0);
		expect(dh.undoStack).toHaveLength(1);
	});

	test("huge counts terminate for ; and , repeat exhaustion", () => {
		let state = keys(normal("a-b-b", 0), "fb"); // first b at 2
		expect(state.cursor).toBe(2);
		state = press(state, ";"); // second b at 4
		expect(state.cursor).toBe(4);
		state = keys(state, `${HUGE};`); // no third b: stays put at 4
		expect(state.cursor).toBe(4);
		state = keys(state, `${HUGE},`); // backward hits 2, 0, then exhausts: returns
		expect(state.cursor).toBe(4);
		expect(state.value).toBe("a-b-b");
	});

	test("a huge ~ over a large input toggles once with exact output and cursor", () => {
		const value = "aB".repeat(2000);
		const state = keys(normal(value, 0), `${HUGE}~`);
		expect(state.value).toBe("Ab".repeat(2000));
		expect(state.mode).toBe("normal");
		expect(state.cursor).toBe(3999); // final toggled grapheme start
		expect(state.undoStack).toHaveLength(1);
	});

	test("~ preserves variable-length case mappings in one contiguous splice", () => {
		const state = keys(normal("ßxß", 0), `${HUGE}~`);
		expect(state.value).toBe("SSXSS");
		expect(state.cursor).toBe(3);
	});
});

describe("insert selection and terminal editing keys", () => {
	test("Shift+Left/Right extend a selection; plain moves collapse it", () => {
		let state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(10);
		expect(state.insertAnchor).toBe(11);
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(6);
		expect(state.insertAnchor).toBe(11);
		state = press(state, { name: "right" });
		expect(state.cursor).toBe(11);
		expect(state.insertAnchor).toBeNull();
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(7);
		expect(state.insertAnchor).toBe(11);
		state = press(state, { name: "home", shift: true });
		expect(state.cursor).toBe(0);
		expect(state.insertAnchor).toBe(11);
		state = press(state, { name: "end", shift: true });
		expect(state.cursor).toBe(11);
		expect(state.insertAnchor).toBe(11);
	});

	test("selection movements collapse to the anchor edge when unmodified", () => {
		let state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(8);
		expect(state.insertAnchor).toBe(11);
		// Unmodified Left collapses to the selection start instead of moving.
		state = press(state, { name: "left" });
		expect(state.cursor).toBe(8);
		expect(state.insertAnchor).toBeNull();
		// An unmodified Right after that collapses to the new selection edge.
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "right" });
		expect(state.cursor).toBe(8);
		expect(state.insertAnchor).toBeNull();
	});

	test("typing, paste, backspace, and delete replace the insert selection", () => {
		let state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(9);
		expect(state.insertAnchor).toBe(11);
		state = press(state, "X");
		expect(state.value).toBe("hello worX");
		expect(state.cursor).toBe(10);
		expect(state.insertAnchor).toBeNull();

		state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { sequence: "YZ", paste: true });
		expect(state.value).toBe("hello worYZ");
		expect(state.cursor).toBe(11);
		expect(state.insertAnchor).toBeNull();

		state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "backspace" });
		expect(state.value).toBe("hello wor");
		expect(state.cursor).toBe(9);
		expect(state.insertAnchor).toBeNull();

		state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "delete" });
		expect(state.value).toBe("hello wor");
		expect(state.cursor).toBe(9);
		expect(state.insertAnchor).toBeNull();
	});

	test("note-mode Enter replaces the insert selection with a newline", () => {
		let state = createEditorState("ab cd", { note: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(2);
		expect(state.insertAnchor).toBe(5);
		state = press(state, { name: "return", sequence: "\r" });
		expect(state.value).toBe("ab\n");
		expect(state.cursor).toBe(3);
		expect(state.insertAnchor).toBeNull();
	});

	test("Ctrl+A/E/Left/Right/B/F and Alt word keys move and extend", () => {
		let state = createEditorState("alpha beta gamma");
		state = press(state, { name: "a", ctrl: true, sequence: "\x01" });
		expect(state.cursor).toBe(0);
		state = press(state, { name: "e", ctrl: true, sequence: "\x05" });
		expect(state.cursor).toBe(16);
		state = press(state, { name: "left", ctrl: true, sequence: "\x1b[1;5D" });
		expect(state.cursor).toBe(11);
		state = press(state, { name: "right", ctrl: true, sequence: "\x1b[1;5C" });
		expect(state.cursor).toBe(16);
		state = press(state, { name: "b", ctrl: true, sequence: "\x02" });
		expect(state.cursor).toBe(15);
		state = press(state, { name: "f", ctrl: true, sequence: "\x06" });
		expect(state.cursor).toBe(16);
		state = press(state, { name: "left", meta: true, sequence: "\x1b[1;3D" });
		expect(state.cursor).toBe(11);
		state = press(state, { name: "right", meta: true, sequence: "\x1b[1;3C" });
		expect(state.cursor).toBe(16);
		state = press(state, { name: "b", meta: true });
		expect(state.cursor).toBe(11);
		state = press(state, { name: "f", meta: true });
		expect(state.cursor).toBe(16);
	});

	test("Ctrl+Shift+Left extends the selection by a word", () => {
		let state = createEditorState("alpha beta gamma");
		state = press(state, { name: "left", ctrl: true, shift: true, sequence: "\x1b[1;6D" });
		expect(state.cursor).toBe(11);
		expect(state.insertAnchor).toBe(16);
		state = press(state, { name: "left", ctrl: true, shift: true, sequence: "\x1b[1;6D" });
		expect(state.cursor).toBe(6);
		expect(state.insertAnchor).toBe(16);
		state = press(state, "X");
		expect(state.value).toBe("alpha X");
		expect(state.insertAnchor).toBeNull();
	});

	test("Ctrl+W/U/K/H/D and Alt word deletions", () => {
		let state = createEditorState("alpha beta gamma");
		state = press(state, { name: "w", ctrl: true, sequence: "\x17" });
		expect(state.value).toBe("alpha beta ");
		expect(state.cursor).toBe(11);
		state = press(state, { name: "u", ctrl: true, sequence: "\x15" });
		expect(state.value).toBe("");

		state = createEditorState("alpha beta gamma");
		state = press(state, { name: "a", ctrl: true, sequence: "\x01" });
		state = press(state, { name: "k", ctrl: true, sequence: "\x0b" });
		expect(state.value).toBe("");

		state = createEditorState("alpha beta gamma");
		state = press(state, { name: "h", ctrl: true, sequence: "\x08" });
		expect(state.value).toBe("alpha beta gamm");
		state = press(state, { name: "d", ctrl: true, sequence: "\x04" });
		expect(state.value).toBe("alpha beta gamm");

		state = createEditorState("alpha beta gamma");
		state = press(state, { name: "a", ctrl: true, sequence: "\x01" });
		state = press(state, { name: "delete", meta: true });
		expect(state.value).toBe(" beta gamma");

		state = createEditorState("alpha beta gamma");
		state = press(state, { name: "backspace", meta: true });
		expect(state.value).toBe("alpha beta ");

		state = createEditorState("alpha beta gamma");
		state = press(state, { name: "a", ctrl: true, sequence: "\x01" });
		state = press(state, { name: "d", meta: true });
		expect(state.value).toBe(" beta gamma");
		state = press(state, { name: "d", meta: true });
		expect(state.value).toBe(" gamma");
		state = press(state, { name: "d", meta: true });
		expect(state.value).toBe("");
	});

	test("Shift+Up/Down extend across wrapped rows", () => {
		let state = createEditorState("abcdefghijklmnop");
		state = press(state, { name: "up", shift: true, sequence: "\x1b[1;2A" }, 9);
		expect(state.cursor).toBe(7);
		expect(state.insertAnchor).toBe(16);
		state = press(state, { name: "down", shift: true, sequence: "\x1b[1;2B" }, 9);
		expect(state.cursor).toBe(16);
		expect(state.insertAnchor).toBe(16);
	});

	test("Shift+Up/Down extend across hard-newline rows in the note profile", () => {
		let state = createEditorState("ab\ncd", { note: true });
		state = press(state, { name: "up", shift: true });
		expect(state.cursor).toBe(2);
		expect(state.insertAnchor).toBe(5);
		state = press(state, { name: "down", shift: true });
		expect(state.cursor).toBe(5);
		expect(state.insertAnchor).toBe(5);
	});

	test("plain Up/Down move across wrapped rows without a selection", () => {
		let state = createEditorState("abcdefghijklmnop");
		state = press(state, { name: "up", sequence: "\x1b[A" }, 9);
		expect(state.cursor).toBe(7);
		expect(state.insertAnchor).toBeNull();
		state = press(state, { name: "down", sequence: "\x1b[B" }, 9);
		expect(state.cursor).toBe(16);
		expect(state.insertAnchor).toBeNull();
	});

	test("insert selection and deletion never split emoji, combining, or CJK graphemes", () => {
		const value = "a😀e\u0301中b";
		let state = createEditorState(value);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(6);
		expect(state.insertAnchor).toBe(7);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(5);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(3);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(1);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(0);
		state = press(state, "X");
		expect(state.value).toBe("X");
		expect(state.insertAnchor).toBeNull();

		state = createEditorState("a😀中");
		state = press(state, "backspace");
		expect(state.value).toBe("a😀");
		state = press(state, "backspace");
		expect(state.value).toBe("a");
		state = press(state, "delete");
		expect(state.value).toBe("a");

		state = createEditorState("a👨\u200D👩\u200D👧b");
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(9);
		expect(state.insertAnchor).toBe(10);
		state = press(state, { name: "left", shift: true });
		expect(state.cursor).toBe(1);
		state = press(state, "backspace");
		expect(state.value).toBe("a");
	});

	test("insert word movements treat CJK as words and emoji as nonwords", () => {
		let state = createEditorState("中文 word");
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(3);
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(0);
		state = press(state, { name: "right", meta: true });
		expect(state.cursor).toBe(3);
		state = press(state, { name: "right", meta: true });
		expect(state.cursor).toBe(7);

		state = createEditorState("😀😀 word");
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(5);
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(0);
		state = press(state, { name: "right", meta: true });
		expect(state.cursor).toBe(5);
		state = press(state, { name: "backspace", meta: true });
		expect(state.value).toBe("word");

		state = createEditorState("alpha--beta");
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(7);
		state = press(state, { name: "left", meta: true });
		expect(state.cursor).toBe(0);
		state = press(state, { name: "right", meta: true });
		expect(state.cursor).toBe(7);
	});

	test("selection replacement is one insert session: undoable and dot-repeatable", () => {
		let state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, "X");
		state = press(state, "escape");
		expect(state.value).toBe("hello worlX");
		state = press(state, "u");
		expect(state.value).toBe("hello world");
		state = press(state, ".");
		expect(state.value).toBe("hello worXd");
	});

	test("an insert selection never survives mode exits, undo, or redo", () => {
		let state = createEditorState("hello world");
		state = press(state, { name: "left", shift: true });
		state = press(state, { name: "left", shift: true });
		expect(state.insertAnchor).toBe(11);
		state = press(state, "X");
		state = press(state, "escape");
		expect(state.mode).toBe("normal");
		expect(state.insertAnchor).toBeNull();
		state = press(state, "u");
		expect(state.insertAnchor).toBeNull();
		state = press(state, { name: "r", ctrl: true, sequence: "\u0012" });
		expect(state.insertAnchor).toBeNull();
		state = press(state, "i");
		expect(state.insertAnchor).toBeNull();
	});
});

describe("controlled value reconciliation and Vim toggling", () => {
	test("reconcileEditorValue returns the same object for an equal value", () => {
		const state = createEditorState("abc");
		expect(reconcileEditorValue(state, "abc")).toBe(state);
	});

	test("reconcileEditorValue makes one undoable replacement and keeps an in-progress insert edit separate", () => {
		let state = createEditorState("ab");
		state = keys(state, "XY");
		expect(state.value).toBe("abXY");
		state = reconcileEditorValue(state, "hello");
		expect(state.value).toBe("hello");
		expect(state.cursor).toBe(5);
		expect(state.mode).toBe("insert");
		expect(state.insertAnchor).toBeNull();
		expect(state.undoStack).toHaveLength(2); // prior insert session + replacement
		state = press(state, "Z");
		state = press(state, "escape");
		expect(state.value).toBe("helloZ");
		expect(state.undoStack).toHaveLength(3);
		state = press(state, "u");
		expect(state.value).toBe("hello");
		state = press(state, "u");
		expect(state.value).toBe("abXY"); // the in-progress insert edit restored
		state = press(state, "u");
		expect(state.value).toBe("ab"); // the prior insert session separately undoable
		state = press(state, "u");
		expect(state.value).toBe("ab"); // exhausted: no-op
		state = press(state, ".");
		expect(state.value).toBe("aZb"); // dot replays at the restored normal cursor
	});

	test("a normal-mode external replacement clamps to the final grapheme", () => {
		const state = reconcileEditorValue(normal("abc", 0), "中😀中");
		expect(state.value).toBe("中😀中");
		expect(state.cursor).toBe(3); // UTF-16 start of the final 中
		expect(state.mode).toBe("normal");
		expect(state.undoStack).toHaveLength(1);
	});

	test("reconcileEditorValue clears pending, selection, and Ex state but preserves mode and history fields", () => {
		let state = createEditorState("ab", { mode: "normal", cursor: 1 });
		state = {
			...state,
			commandBuffer: "d",
			countBuffer: "3",
			operatorCount: 3,
			operatorCountExplicit: true,
			pendingKeys: [{ name: "d", sequence: "d" }],
			register: "R",
			lastChange: [{ name: "x", sequence: "x" }],
			lastFind: { kind: "f", target: "a", count: 1 },
			redoStack: [{ value: "ab", cursor: 0, mode: "normal", visualAnchor: null, register: "" }],
			exActive: true,
			exBuffer: "w",
		};
		const next = reconcileEditorValue(state, "new");
		expect(next.value).toBe("new");
		expect(next.commandBuffer).toBe("");
		expect(next.countBuffer).toBe("");
		expect(next.operatorCount).toBe(1);
		expect(next.operatorCountExplicit).toBe(false);
		expect(next.pendingKeys).toHaveLength(0);
		expect(next.visualAnchor).toBeNull();
		expect(next.insertAnchor).toBeNull();
		expect(next.exActive).toBe(false);
		expect(next.exBuffer).toBe("");
		expect(next.register).toBe("R");
		expect(next.lastChange).toEqual([{ name: "x", sequence: "x" }]);
		expect(next.lastFind).toEqual({ kind: "f", target: "a", count: 1 });
		expect(next.mode).toBe("normal");
		expect(next.redoStack).toHaveLength(0);
		expect(next.undoStack).toHaveLength(1);
	});

	test("reconcileEditorValue clears a visual selection while preserving the mode", () => {
		const state = reconcileEditorValue(
			createEditorState("abc", { mode: "visual", cursor: 2 }),
			"xyz",
		);
		expect(state.value).toBe("xyz");
		expect(state.mode).toBe("visual");
		expect(state.visualAnchor).toBeNull();
		expect(state.insertAnchor).toBeNull();
	});

	test("setEditorVimEnabled(false) from normal enters insert without history", () => {
		let state = normal("abc", 0);
		state = { ...state, register: "abc" };
		const off = setEditorVimEnabled(state, false);
		expect(off.mode).toBe("insert");
		expect(off.cursor).toBe(0);
		expect(off.value).toBe("abc");
		expect(off.register).toBe("abc");
		expect(off.undoStack).toHaveLength(0);
		expect(off.redoStack).toHaveLength(0);
		expect(off.insertAnchor).toBeNull();
		expect(off.commandBuffer).toBe("");
	});

	test("setEditorVimEnabled(false) from visual clears the selection into insert", () => {
		let state = createEditorState("abc", { mode: "visual", cursor: 2 });
		state = { ...state, visualAnchor: 0 };
		const off = setEditorVimEnabled(state, false);
		expect(off.mode).toBe("insert");
		expect(off.visualAnchor).toBeNull();
		expect(off.insertAnchor).toBeNull();
	});

	test("re-enabling preserves history and initializes a fresh insert session", () => {
		let state = press(normal("abc", 0), "x"); // one history entry
		expect(state.value).toBe("bc");
		expect(state.undoStack).toHaveLength(1);
		state = setEditorVimEnabled(state, false);
		expect(state.undoStack).toHaveLength(1);
		const on = setEditorVimEnabled(state, true);
		expect(on.value).toBe("bc");
		expect(on.mode).toBe("insert");
		expect(on.undoStack).toEqual(state.undoStack);
		expect(on.redoStack).toEqual(state.redoStack);
		expect(on.register).toBe(state.register);
		expect(on.insertAnchor).toBeNull();
		let typed = press(on, "X");
		typed = press(typed, "escape");
		expect(typed.undoStack).toHaveLength(2);
		typed = press(typed, "u");
		expect(typed.value).toBe("bc");
		typed = press(typed, "u");
		expect(typed.value).toBe("abc");
	});

	test("re-enabling from an untouched insert mode does not duplicate history", () => {
		let state = createEditorState("ab");
		state = keys(state, "XY");
		state = press(state, "escape");
		expect(state.undoStack).toHaveLength(1);
		state = setEditorVimEnabled(state, false);
		state = setEditorVimEnabled(state, true);
		expect(state.undoStack).toHaveLength(1);
		let typed = press(state, "Z");
		typed = press(typed, "escape");
		expect(typed.undoStack).toHaveLength(2);
		typed = press(typed, "u");
		expect(typed.value).toBe("abXY");
		typed = press(typed, "u");
		expect(typed.value).toBe("ab");
	});
});

const invariantSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const simulationSeeds = [1, 20_260_826, 2_147_483_647] as const;
const simulationExternalValues = [
	"",
	"alpha beta gamma",
	"中😀e\u0301",
	"one\ntwo\nthree",
	"a\n\nb",
	"a\nb\n",
	"👨\u200D👩\u200D👧 family",
	"say \"hi\" f(a[b]{c})",
] as const;
const simulationNormalKeys: readonly EditorKey[] = [
	...[
		"0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
		"h", "j", "k", "l", "w", "W", "b", "B", "e", "E", "g", "G", "$",
		"d", "c", "y", "x", "X", "s", "S", "C", "D", "p", "P", "~",
		"u", ".", "v", "V", "f", "F", "t", "T", "r", ";", ",", ":",
		"i", "I", "a", "A", "(", ")", "[", "]", "{", "}", "<", ">", "\"", "'",
	].map((token) => ({ name: token, sequence: token })),
	{ name: "return", sequence: "\r" },
	{ name: "escape", sequence: "\x1b" },
	{ name: "r", sequence: "\x12", ctrl: true },
	{ sequence: "中😀", paste: true },
];
const simulationVisualKeys: readonly EditorKey[] = [
	...[
		"0", "1", "2", "3", "9", "h", "j", "k", "l", "w", "W", "b", "B",
		"e", "E", "g", "G", "$", "d", "c", "y", "x", "v", "V", "i", "a", "(",
		")", "[", "]", "{", "}", "<", ">", "\"", "'",
	].map((token) => ({ name: token, sequence: token })),
	{ name: "escape", sequence: "\x1b" },
	{ sequence: "😀", paste: true },
];
const simulationInsertKeys: readonly EditorKey[] = [
	{ sequence: "a" },
	{ sequence: " " },
	{ sequence: "中" },
	{ sequence: "😀" },
	{ sequence: "e\u0301" },
	{ name: "escape", sequence: "\x1b" },
	{ name: "return", sequence: "\r" },
	{ name: "backspace", sequence: "\x7f" },
	{ name: "delete", sequence: "\x1b[3~" },
	{ name: "left", sequence: "\x1b[D" },
	{ name: "right", sequence: "\x1b[C" },
	{ name: "up", sequence: "\x1b[A" },
	{ name: "down", sequence: "\x1b[B" },
	{ name: "left", sequence: "\x1b[1;2D", shift: true },
	{ name: "right", sequence: "\x1b[1;2C", shift: true },
	{ name: "up", sequence: "\x1b[1;2A", shift: true },
	{ name: "down", sequence: "\x1b[1;2B", shift: true },
	{ name: "home", sequence: "\x1b[H" },
	{ name: "end", sequence: "\x1b[F" },
	{ name: "a", sequence: "\x01", ctrl: true },
	{ name: "e", sequence: "\x05", ctrl: true },
	{ name: "b", sequence: "\x02", ctrl: true },
	{ name: "f", sequence: "\x06", ctrl: true },
	{ name: "h", sequence: "\x08", ctrl: true },
	{ name: "d", sequence: "\x04", ctrl: true },
	{ name: "w", sequence: "\x17", ctrl: true },
	{ name: "u", sequence: "\x15", ctrl: true },
	{ name: "k", sequence: "\x0b", ctrl: true },
	{ name: "left", sequence: "\x1b[1;3D", meta: true },
	{ name: "right", sequence: "\x1b[1;3C", meta: true },
	{ name: "backspace", sequence: "\x1b\x7f", meta: true },
	{ name: "delete", sequence: "\x1b[3;3~", meta: true },
	{ sequence: "中\n😀", paste: true },
];
const simulationExKeys: readonly EditorKey[] = [
	{ sequence: "w" },
	{ sequence: "q" },
	{ sequence: "!" },
	{ sequence: "x" },
	{ name: "backspace", sequence: "\x7f" },
	{ name: "return", sequence: "\r" },
	{ name: "escape", sequence: "\x1b" },
];

function invariantBoundaries(value: string): Set<number> {
	const boundaries = new Set<number>([0, value.length]);
	for (const segment of invariantSegmenter.segment(value)) {
		boundaries.add(segment.index);
		boundaries.add(segment.index + segment.segment.length);
	}
	return boundaries;
}

function expectEditorInvariants(
	state: EditorState,
	width: number,
	context: string,
): void {
	const boundaries = invariantBoundaries(state.value);
	expect(state.cursor, `${context}: cursor >= 0`).toBeGreaterThanOrEqual(0);
	expect(state.cursor, `${context}: cursor <= value length`).toBeLessThanOrEqual(state.value.length);
	expect(boundaries.has(state.cursor), `${context}: cursor boundary`).toBe(true);
	if (state.visualAnchor !== null) {
		expect(boundaries.has(state.visualAnchor), `${context}: visual boundary`).toBe(true);
	}
	if (state.insertAnchor !== null) {
		expect(boundaries.has(state.insertAnchor), `${context}: insert boundary`).toBe(true);
	}
	expect(state.countBuffer.length, `${context}: count width`).toBeLessThanOrEqual(10);
	expect(state.operatorCount, `${context}: operator count`).toBeLessThanOrEqual(MAX_VIM_COUNT);
	expect(state.undoStack.length, `${context}: undo bound`).toBeLessThanOrEqual(100);
	expect(state.redoStack.length, `${context}: redo bound`).toBeLessThanOrEqual(100);
	expect(loneSurrogate.test(state.value), `${context}: complete surrogate pairs`).toBe(false);

	const layout = new CellLayout(state.value, width);
	let previousEnd = 0;
	for (const row of layout.rows) {
		expect(row.start, `${context}: ordered row start`).toBeGreaterThanOrEqual(previousEnd);
		expect(row.end, `${context}: ordered row end`).toBeGreaterThanOrEqual(row.start);
		expect(boundaries.has(row.start), `${context}: row-start boundary`).toBe(true);
		expect(boundaries.has(row.end), `${context}: row-end boundary`).toBe(true);
		previousEnd = row.end;
	}
}

function forceSimulationNormal(state: EditorState, width: number): EditorState {
	const insert = setEditorVimEnabled(state, false);
	return transitionEditor(
		insert,
		{ name: "escape", sequence: "\x1b" },
		new CellLayout(insert.value, width),
	).state;
}

function randomSimulationKey(state: EditorState, rng: () => number): EditorKey {
	const alphabet = state.exActive
		? simulationExKeys
		: state.mode === "insert"
			? simulationInsertKeys
			: state.mode === "normal"
				? simulationNormalKeys
				: simulationVisualKeys;
	return alphabet[seededInt(rng, 0, alphabet.length - 1)];
}

describe("state-machine invariants", () => {
	for (const seed of simulationSeeds) {
		test(`seed ${seed} survives 4000 transitions`, () => {
			const rng = mulberry32(seed);
			let state = createEditorState("alpha 😀\nbeta e\u0301 中", {
				mode: "normal",
				cursor: 0,
				note: true,
			});
			let forced = "";
			let forcedIndex = 0;
			const visitedModes = new Set<EditorState["mode"]>([state.mode]);
			let visitedEx = false;

			for (let stepIndex = 0; stepIndex < 4_000; stepIndex++) {
				const width = seededInt(rng, 1, 32);
				if (stepIndex === 0) {
					state = forceSimulationNormal(state, width);
					forced = `${"1".repeat(64)}w`;
					forcedIndex = 0;
				} else if (stepIndex === 1_000) {
					state = forceSimulationNormal(state, width);
					forced = "10000000000w";
					forcedIndex = 0;
				} else if (stepIndex === 2_000) {
					state = reconcileEditorValue(state, "alpha\nbeta\n😀 gamma");
					state = forceSimulationNormal(state, width);
					forced = "yy10000000000p";
					forcedIndex = 0;
				} else if (stepIndex === 3_000) {
					state = reconcileEditorValue(state, "one\ntwo\nthree");
					state = forceSimulationNormal(state, width);
					forced = "10000000000dG";
					forcedIndex = 0;
				}

				const hasForcedKey = forcedIndex < forced.length;
				if (!hasForcedKey && seededInt(rng, 0, 39) === 0) {
					state = reconcileEditorValue(
						state,
						simulationExternalValues[seededInt(rng, 0, simulationExternalValues.length - 1)],
					);
				}
				if (state.value.length > 512) {
					state = reconcileEditorValue(
						state,
						simulationExternalValues[seededInt(rng, 0, simulationExternalValues.length - 1)],
					);
				}

				const key = hasForcedKey
					? { name: forced[forcedIndex], sequence: forced[forcedIndex++] }
					: randomSimulationKey(state, rng);
				state = transitionEditor(state, key, new CellLayout(state.value, width)).state;
				expectEditorInvariants(state, width, `seed ${seed}, step ${stepIndex}`);
				visitedModes.add(state.mode);
				visitedEx ||= state.exActive;
			}
			expect(visitedModes).toEqual(new Set(["normal", "insert", "visual", "visual-line"]));
			expect(visitedEx).toBe(true);
		}, 5_000);
	}
});
