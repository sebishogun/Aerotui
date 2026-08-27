import { afterEach, describe, expect, test } from "bun:test";
import { parseKeypress, type CapturedSpan } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal, type Accessor, type Setter } from "solid-js";
import { VimInput } from "../../tui/components/VimInput";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	closeSettings,
	openSettings,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;
let value: Accessor<string>;
let setValue: Setter<string>;
let vimMode: Accessor<boolean>;
let setVimMode: Setter<boolean>;

interface RenderOptions {
	vimMode?: boolean;
	width?: number;
	height?: number;
	maxRows?: number;
	profile?: "composer" | "note";
	onSave?: () => unknown;
	onClose?: (options?: { discard?: boolean }) => void;
	onSubmit?: () => void;
	dirty?: boolean;
	allowInOverlay?: boolean;
	readClipboard?: () => Promise<string | null>;
}

afterEach(() => {
	setStatusMessage(null);
	closeSettings();
	setup?.renderer.destroy?.();
	setup = undefined;
});

async function renderInput(
	initialValue = "",
	options: RenderOptions = {},
): Promise<void> {
	const width = options.width ?? 80;
	const height = options.height ?? 8;
	setup = await testRender(() => {
		const [text, setText] = createSignal(initialValue);
		const [vimEnabled, setVimEnabled] = createSignal(options.vimMode ?? false);
		value = text;
		setValue = setText;
		vimMode = vimEnabled;
		setVimMode = setVimEnabled;
		return (
			<box width="100%" height={height}>
				<VimInput
					value={text()}
					onInput={setText}
					onSubmit={options.onSubmit ?? (() => {})}
					enabled={true}
					focused={true}
					vimMode={vimEnabled()}
					maxRows={options.maxRows}
					profile={options.profile}
					onSave={options.onSave}
					onClose={options.onClose}
					dirty={options.dirty}
					allowInOverlay={options.allowInOverlay}
					readClipboard={options.readClipboard}
				/>
			</box>
		);
	}, { ...TUI_RENDER_OPTIONS, width, height });
	await setup.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key sequence ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

function type(text: string): void {
	for (const char of text) press(char);
}

function paste(text: string): void {
	setup?.renderer.keyInput.processPaste(new TextEncoder().encode(text));
}

function selectedSpan(text: string): CapturedSpan | undefined {
	return setup
		?.captureSpans()
		.lines.flatMap((line) => line.spans)
		.find(
			(span) =>
				span.text === text &&
				Math.round(span.bg.r * 255) === 0x7a &&
				Math.round(span.bg.g * 255) === 0xa2 &&
				Math.round(span.bg.b * 255) === 0xf7,
		);
}

function visualSpan(text: string): CapturedSpan | undefined {
	return setup
		?.captureSpans()
		.lines.flatMap((line) => line.spans)
		.find(
			(span) =>
				span.text === text &&
				Math.round(span.bg.r * 255) === 0xbb &&
				Math.round(span.bg.g * 255) === 0x9a &&
				Math.round(span.bg.b * 255) === 0xf7,
		);
}

function insertCursorSpan(text: string): CapturedSpan | undefined {
	return setup
		?.captureSpans()
		.lines.flatMap((line) => line.spans)
		.find(
			(span) =>
				span.text === text &&
				Math.round(span.bg.r * 255) === 0x9e &&
				Math.round(span.bg.g * 255) === 0xce &&
				Math.round(span.bg.b * 255) === 0x6a,
		);
}

function normalCursorSpan(text: string): CapturedSpan | undefined {
	return setup
		?.captureSpans()
		.lines.flatMap((line) => line.spans)
		.find(
			(span) =>
				span.text === text &&
				Math.round(span.bg.r * 255) === 0xff &&
				Math.round(span.bg.g * 255) === 0xff &&
				Math.round(span.bg.b * 255) === 0xff,
		);
}

/** Counts process-level unhandled promise rejections while armed. */
function trackUnhandledRejections(): { count: () => number; dispose: () => void } {
	let count = 0;
	const listener = () => {
		count++;
	};
	process.on("unhandledRejection", listener);
	return {
		count: () => count,
		dispose: () => process.off("unhandledRejection", listener),
	};
}

describe("VimInput insert-mode terminal editing", () => {
	test("Alt+Left and Alt+Right move across word boundaries", async () => {
		await renderInput();
		type("alpha beta gamma");

		press("\x1b[1;3D"); // Alt+Left
		type("X");
		press("\x1b[1;3C"); // Alt+Right
		type("!");

		expect(value()).toBe("alpha beta Xgamma!");
	});

	test("Alt+Backspace deletes the previous word", async () => {
		await renderInput();
		type("alpha beta gamma");

		press("\x1b\x7f");

		expect(value()).toBe("alpha beta ");
	});

	test("Alt+Delete deletes the next word", async () => {
		await renderInput();
		type("alpha beta gamma");
		press("\x01"); // Ctrl+A: beginning of line

		press("\x1b[3;3~");

		expect(value()).toBe(" beta gamma");
	});

	test("Ctrl+A/E and Home/End jump to line boundaries", async () => {
		await renderInput();
		type("alpha beta");

		press("\x01"); // Ctrl+A
		type("<");
		press("\x05"); // Ctrl+E
		type(">");
		press("\x1b[H"); // Home
		type("[");
		press("\x1b[F"); // End
		type("]");

		expect(value()).toBe("[<alpha beta>]");
	});

	test("Ctrl+U/K/W and forward Delete edit around the cursor", async () => {
		await renderInput();
		type("alpha beta gamma");
		press("\x17"); // Ctrl+W
		expect(value()).toBe("alpha beta ");

		press("\x01"); // Ctrl+A
		press("\x1b[3~"); // Delete
		expect(value()).toBe("lpha beta ");

		press("\x05"); // Ctrl+E
		type("gamma");
		press("\x1b[1;5D"); // Ctrl+Left
		press("\x0b"); // Ctrl+K
		expect(value()).toBe("lpha beta ");

		press("\x15"); // Ctrl+U
		expect(value()).toBe("");
	});

	test("Ctrl+Shift+Left highlights a word and typing replaces it", async () => {
		await renderInput();
		type("alpha beta");

		press("\x1b[1;6D");
		await setup?.flush();
		expect(selectedSpan("beta")).toBeDefined();

		type("X");
		expect(value()).toBe("alpha X");
	});

	test("an externally replaced value moves the insert cursor to its end", async () => {
		await renderInput();
		type("/he");
		press("\x01"); // Ctrl+A: leave the old cursor at the beginning

		setValue("/help ");
		await setup?.flush();
		type("topic");

		expect(value()).toBe("/help topic");
	});

	test("a non-empty controlled value mounts with the cursor at its end", async () => {
		await renderInput("saved draft ");
		type("continued");

		expect(value()).toBe("saved draft continued");
	});
});

describe("VimInput normal-mode integration", () => {
	test("Ctrl+C leaves insert mode without changing the draft", async () => {
		await renderInput("keep this draft", { vimMode: true, width: 40 });

		press("\x03");
		await setup?.flush();

		expect(value()).toBe("keep this draft");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test("Ctrl+C leaves visual mode for normal mode", async () => {
		await renderInput("keep this draft", { vimMode: true, width: 40 });
		press("\x1b");
		press("v");

		press("\x03");
		await setup?.flush();

		expect(value()).toBe("keep this draft");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test("typing replaces a Vim insert-mode Shift selection", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40 });

		press("\x1b[1;6D"); // Ctrl+Shift+Left
		await setup?.flush();
		expect(selectedSpan("beta")).toBeDefined();
		type("X");

		expect(value()).toBe("alpha X");
	});

	test("pasting replaces a Vim insert-mode Shift selection", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40 });

		press("\x1b[1;6D"); // Ctrl+Shift+Left
		await setup?.flush();
		expect(selectedSpan("beta")).toBeDefined();
		paste("Y");
		await setup?.flush();

		expect(value()).toBe("alpha Y");
	});

	test("the real OpenTUI Shift+A event appends at the wrapped-row end", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("A");
		type("X");

		expect(value()).toBe("alpha betaX");
	});

	test("expanded normal-mode commands run through the component", async () => {
		await renderInput("one two three", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		type("2dw");
		expect(value()).toBe("three");

		press("u");
		expect(value()).toBe("one two three");
		press(".");
		expect(value()).toBe("three");
	});

	test("Vim insert readline and Alt motions remain synchronized with the core", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40 });
		press("\x01"); // Ctrl+A
		type("<");
		press("\x1b[1;3C"); // Alt+Right
		type(">");

		expect(value()).toBe("<alpha >beta");
	});

	test("Vim insert wrapped-row arrows remain synchronized with the core", async () => {
		await renderInput("abcdefghijklmnop", { vimMode: true, width: 24 });
		press("\x1b[A");
		type("X");

		expect(value()).toBe("abcdefgXhijklmnop");
	});

	test("switching INS off and back on synchronizes the Vim core cursor", async () => {
		await renderInput("abc", { vimMode: true, width: 40 });
		setVimMode(false);
		await setup?.flush();
		press("\x01"); // plain-mode Ctrl+A
		type("X");
		expect(value()).toBe("Xabc");

		setVimMode(true);
		await setup?.flush();
		type("Y");
		expect(value()).toBe("XYabc");
		expect(vimMode()).toBe(true);
	});
});

describe("VimInput authoritative core adapter", () => {
	test("renders the complete pending command", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40 });
		press("\x1b");

		type("3f");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("3f");

		press("\x1b");
		type("2d3");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("2d3");

		press("\x1b");
		type("4g");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("4g");
	});

	test("plain Shift+Left selects and replaces one whole emoji", async () => {
		await renderInput("a😀b", { vimMode: false, width: 40 });
		press("\x1b[D");
		press("\x1b[1;2D");
		await setup?.flush();

		expect(selectedSpan("😀")).toBeDefined();
		type("X");
		expect(value()).toBe("aXb");
	});

	test("Kitty Shift+G lands on the last rendered-row start", async () => {
		await renderInput("aa\nbb\ncc", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		type("gg");
		press("\x1b[71;2u"); // Kitty Shift+G
		press("i");
		type("X");

		expect(value()).toBe("aa\nbb\nXcc");
	});

	test("gg and dG compose through real OpenTUI events", async () => {
		await renderInput("aa\nbb\ncc", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		type("ggd");
		press("\x1b[71;2u"); // Kitty Shift+G

		expect(value()).toBe("");
	});

	test("vG extends to the last rendered-row start", async () => {
		await renderInput("aa\nbb\ncc", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		type("ggv");
		press("\x1b[71;2u"); // Kitty Shift+G
		press("d");

		expect(value()).toBe("c");
	});
});

describe("VimInput kitty CSI-u text objects", () => {
	test("real kitty Shift+9 ci( changes the text inside the parens", async () => {
		await renderInput("f(a + b) tail", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("w");
		press("l");
		press("c");
		press("i");
		press("\x1b[40;2u"); // Shift+9 -> "("
		await setup?.flush();

		expect(value()).toBe("f() tail");
	});

	test("real kitty vi( selects only the inner content", async () => {
		await renderInput("f(a + b) tail", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("w");
		press("l");
		press("v");
		press("i");
		press("\x1b[40;2u"); // Shift+9 -> "("
		await setup?.flush();

		expect(visualSpan("a + b")).toBeDefined();
		expect(visualSpan("(a + b)")).toBeUndefined();
		press("d");
		await setup?.flush();
		expect(value()).toBe("f() tail");
	});

	test("real kitty shifted brace ci{ changes the inner text", async () => {
		await renderInput("a{b}c", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("l");
		press("c");
		press("i");
		press("\x1b[123;2u"); // Shift+[ -> "{"
		await setup?.flush();

		expect(value()).toBe("a{}c");
	});

	test("real kitty shifted angle da> deletes the angle pair", async () => {
		await renderInput("x <tag> y", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("w");
		press("l");
		press("d");
		press("a");
		press("\x1b[62;2u"); // Shift+. -> ">"
		await setup?.flush();

		expect(value()).toBe("x  y");
	});

	test("real kitty shifted quote di\" ignores the escaped quote", async () => {
		await renderInput('say "h\\"i" now', { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("w");
		press("l");
		press("d");
		press("i");
		press("\x1b[34;2u"); // Shift+' -> '"'
		await setup?.flush();

		expect(value()).toBe('say "" now');
	});
});

describe("VimInput paste and wrapping reactivity", () => {
	function spanWithText(text: string): CapturedSpan | undefined {
		// Spans are padded to the full row width; compare trimmed content.
		return setup
			?.captureSpans()
			.lines.flatMap((line) => line.spans)
			.find((span) => span.text.trim() === text.trim());
	}

	test("pasting multiline clipboard text folds line breaks and tabs into spaces", async () => {
		await renderInput();
		type("go:");
		paste("line1\nline2\ttab\r\nend");
		await setup?.flush();

		expect(value()).toBe("go:line1 line2 tab end");
	});

	test("the wrapped layout reflows immediately when its own box width changes", async () => {
		const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda";
		await renderInput(text, { width: 64, height: 10 });
		const narrowFrame = setup?.captureCharFrame() ?? "";

		setup?.resize(128, 10);
		await setup?.flush();
		const wideFrame = setup?.captureCharFrame() ?? "";

		expect(value()).toBe(text);
		expect(narrowFrame).not.toBe(wideFrame);
		expect(spanWithText(` ${text}`)).toBeDefined();
	});

	test("a long wrapped draft keeps both right border corners on-screen", async () => {
		const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda ".repeat(4);
		await renderInput(text, { width: 64, height: 16, maxRows: 6 });

		const frame = setup?.captureCharFrame() ?? "";
		const borderLines = frame
			.split("\n")
			.filter((line) => line.includes("┌") || line.includes("└"));

		expect(borderLines).toHaveLength(2);
		expect(borderLines[0].trimEnd().endsWith("┐")).toBe(true);
		expect(borderLines[1].trimEnd().endsWith("┘")).toBe(true);
	});

	test("maxRows controls how much of a long draft is visible", async () => {
		await renderInput("abcdefghijklmnopqrstuvwxyz".repeat(8), {
			width: 28,
			height: 14,
			maxRows: 6,
		});
		const frame = setup?.captureCharFrame() ?? "";
		const frameLines = frame.split("\n");
		const topBorder = frameLines.findIndex((line) => line.includes("┌"));
		const bottomBorder = frameLines.findIndex((line) => line.includes("└"));
		expect(topBorder).toBeGreaterThanOrEqual(0);
		expect(bottomBorder - topBorder - 1).toBe(6);
	});
});

describe("VimInput note profile — multiline editing", () => {
	test("Enter inserts a newline in note vim insert mode", async () => {
		await renderInput("line one", { vimMode: true, profile: "note", width: 40 });
		press("\r");
		type("line two");
		await setup?.flush();

		expect(value()).toBe("line one\nline two");
	});

	test("Enter inserts a newline in note plain mode", async () => {
		await renderInput("line one", { profile: "note", width: 40 });
		press("\r");
		type("line two");
		await setup?.flush();

		expect(value()).toBe("line one\nline two");
	});

	test("composer Enter still submits without inserting a newline", async () => {
		let submitted = 0;
		await renderInput("send me", { vimMode: true, width: 40, onSubmit: () => { submitted++; } });
		press("\x1b");
		press("\r");
		await setup?.flush();

		expect(submitted).toBe(1);
		expect(value()).toBe("send me");
	});

	test("note paste normalizes CRLF/CR to LF and folds tabs, preserving newlines", async () => {
		await renderInput("go:", { profile: "note", width: 40 });
		paste("line1\r\nline2\rline3\tend");
		await setup?.flush();

		expect(value()).toBe("go:line1\nline2\nline3 end");
	});

	test("composer paste still folds every newline and tab to spaces", async () => {
		await renderInput("go:", { width: 40 });
		paste("line1\r\nline2\rline3\tend");
		await setup?.flush();

		expect(value()).toBe("go:line1 line2 line3 end");
	});

	test("multiline notes render each logical line as its own visible row", async () => {
		await renderInput("alpha\n\nbeta", { profile: "note", width: 40, height: 10 });
		await setup?.flush();

		const frame = setup?.captureCharFrame() ?? "";
		expect(frame).toContain("alpha");
		expect(frame).toContain("beta");
	});

	test("up/down arrows move across hard newlines in note insert mode", async () => {
		await renderInput("ab\ncd", { profile: "note", width: 40 });
		press("\x1b[A"); // up from the end of "cd" -> end of "ab"
		type("X");
		await setup?.flush();
		expect(value()).toBe("abX\ncd");

		setValue("ab\ncd");
		await setup?.flush();
		press("\x01"); // Ctrl+A: plain-mode cursor to the start of the note
		press("\x1b[B"); // down from the start of "ab" -> start of "cd"
		type("Y");
		await setup?.flush();
		expect(value()).toBe("ab\nYcd");
	});

	test("note dd consumes the hard newline of the row it deletes", async () => {
		await renderInput("line one\nline two", { vimMode: true, profile: "note", width: 40 });
		press("\x1b"); // insert -> normal (cursor on the last row)
		press("k"); // up to the first row
		press("d");
		press("d");
		await setup?.flush();

		expect(value()).toBe("line two");

		press("d");
		press("d"); // delete the now-last row: converges to empty
		await setup?.flush();
		expect(value()).toBe("");
	});
});

describe("VimInput Ctrl+S save in every mode", () => {
	test("Ctrl+S saves from insert mode without changing the value or mode", async () => {
		let saved = 0;
		await renderInput("draft", { vimMode: true, profile: "note", onSave: () => { saved++; } });

		press("\x13");
		await setup?.flush();
		type("!");

		expect(saved).toBe(1);
		expect(value()).toBe("draft!");
		expect(setup?.captureCharFrame()).toContain("[I]");
	});

	test("Ctrl+S saves from normal mode and stays in normal mode", async () => {
		let saved = 0;
		await renderInput("draft", { vimMode: true, profile: "note", onSave: () => { saved++; } });

		press("\x1b");
		press("\x13");
		await setup?.flush();

		expect(saved).toBe(1);
		expect(value()).toBe("draft");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test("Ctrl+S saves from visual mode and stays in visual mode", async () => {
		let saved = 0;
		await renderInput("draft", { vimMode: true, profile: "note", onSave: () => { saved++; } });

		press("\x1b");
		press("v");
		press("\x13");
		await setup?.flush();

		expect(saved).toBe(1);
		expect(value()).toBe("draft");
		expect(setup?.captureCharFrame()).toContain("[V]");
	});

	test("Ctrl+S saves from plain mode", async () => {
		let saved = 0;
		await renderInput("draft", { profile: "note", onSave: () => { saved++; } });

		press("\x13");
		await setup?.flush();

		expect(saved).toBe(1);
		expect(value()).toBe("draft");
	});
});

describe("VimInput note-profile Ex commands", () => {
	test("normal-mode colon renders a visible editor-local command line", async () => {
		await renderInput("note body", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press(":");
		press("w");
		await setup?.flush();

		expect(value()).toBe("note body");
		expect(setup?.captureCharFrame()).toContain(":w");
	});

	test(":w calls onSave and stays open", async () => {
		let saved = 0;
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => { saved++; },
		});
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(saved).toBe(1);
		expect(value()).toBe("note body");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test(":q closes when the note is clean", async () => {
		let closed: unknown[] = [];
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			dirty: false,
			onClose: (options) => { closed.push(options); },
		});
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await setup?.flush();

		expect(closed).toHaveLength(1);
		expect(closed[0]).toBeUndefined();
	});

	test(":q on a dirty note stays open and publishes a status message", async () => {
		let closed = 0;
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			dirty: true,
			onClose: () => { closed++; },
		});
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await setup?.flush();

		expect(closed).toBe(0);
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(state.statusMessage).toContain(":q");
	});

	test(":q! closes with discard regardless of dirty", async () => {
		let closed: unknown[] = [];
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			dirty: true,
			onClose: (options) => { closed.push(options); },
		});
		press("\x1b");
		press(":");
		press("q");
		press("!");
		press("\r");
		await setup?.flush();

		expect(closed).toHaveLength(1);
		expect(closed[0]).toEqual({ discard: true });
	});

	test(":wq saves and then closes", async () => {
		let saved = 0;
		let closed = 0;
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => { saved++; },
			onClose: () => { closed++; },
		});
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(saved).toBe(1);
		expect(closed).toBe(1);
	});

	test(":wq awaits an async onSave before closing", async () => {
		let resolveSave: (() => void) | undefined;
		const savePromise = new Promise<void>((resolve) => { resolveSave = resolve; });
		let saved = 0;
		let closed = 0;
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => { saved++; return savePromise; },
			onClose: () => { closed++; },
		});
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(saved).toBe(1);
		expect(closed).toBe(0);

		resolveSave?.();
		await setup?.flush();
		await Promise.resolve();
		expect(closed).toBe(1);
	});

	test("an unknown Ex command stays open and reports an error", async () => {
		await renderInput("note body", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press(":");
		press("x");
		press("\r");
		await setup?.flush();

		expect(value()).toBe("note body");
		expect(state.statusMessage).toContain(":x");
		expect(setup?.captureCharFrame()).toContain(":x"); // Ex line stays open
	});

	test("escape cancels the Ex command line", async () => {
		await renderInput("note body", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press(":");
		press("w");
		press("\x1b");
		await setup?.flush();

		expect(setup?.captureCharFrame()).not.toContain(":w");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test("backspace edits the Ex buffer", async () => {
		await renderInput("note body", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\x7f");
		await setup?.flush();

		expect(setup?.captureCharFrame()).toContain(":w");
		expect(setup?.captureCharFrame()).not.toContain(":wq");
	});
});

describe("VimInput overlay keyboard guard", () => {
	test("keys are blocked while an overlay is open", async () => {
		openSettings();
		await renderInput("abc", { vimMode: true, width: 40 });
		type("X");
		await setup?.flush();

		expect(value()).toBe("abc");

		closeSettings();
		await setup?.flush();
		type("X");
		expect(value()).toBe("abcX");
	});

	test("allowInOverlay lets a note editor own input over an overlay", async () => {
		openSettings();
		await renderInput("abc", { profile: "note", allowInOverlay: true, width: 40 });
		type("X");
		await setup?.flush();

		expect(value()).toBe("abcX");
	});
});

describe("VimInput grapheme-cursor rendering", () => {
	test("insert-mode cursor highlights one whole astral grapheme, never a surrogate half", async () => {
		await renderInput("a😀b", { vimMode: true, width: 40 });
		press("\x1b"); // insert -> normal, cursor on "b"
		press("h"); // cursor on 😀
		press("i"); // back to insert ON the emoji
		await setup?.flush();

		const frame = setup?.captureCharFrame() ?? "";
		expect(frame).not.toContain("\uFFFD");
		expect(insertCursorSpan("😀")).toBeDefined();
		expect(insertCursorSpan("a")).toBeUndefined();
		expect(insertCursorSpan("b")).toBeUndefined();
	});

	test("normal-mode cursor highlights exactly one whole astral grapheme", async () => {
		await renderInput("a😀b", { vimMode: true, width: 40 });
		press("\x1b");
		press("h"); // cursor on 😀
		await setup?.flush();

		const frame = setup?.captureCharFrame() ?? "";
		expect(frame).not.toContain("\uFFFD");
		expect(normalCursorSpan("😀")).toBeDefined();
		expect(normalCursorSpan("a")).toBeUndefined();
		expect(normalCursorSpan("b")).toBeUndefined();
	});

	test("normal-mode cursor over a ZWJ family renders it intact with no replacement chars", async () => {
		// NOTE: captureSpans() splits ZWJ families at the native-buffer level,
		// so the highlight assertion here is frame-based: the whole family must
		// survive rendering with exactly its original code units (the splitAtGrapheme
		// span-level guarantees are covered by the astral tests + unit tests).
		await renderInput("a👨\u200D👩\u200D👧b", { vimMode: true, width: 40 });
		press("\x1b");
		press("h"); // cursor on the family
		await setup?.flush();

		const frame = setup?.captureCharFrame() ?? "";
		expect(frame).not.toContain("\uFFFD");
		expect(frame).toContain("a👨\u200D👩\u200D👧b");
	});

	test("insert-mode cursor still highlights exactly one BMP CJK grapheme", async () => {
		await renderInput("中文", { vimMode: true, width: 40 });
		press("\x1b");
		press("h"); // cursor on 中
		press("i");
		await setup?.flush();

		expect(insertCursorSpan("中")).toBeDefined();
		expect(insertCursorSpan("文")).toBeUndefined();
	});

	test("note insert cursor on a hard-newline row highlights the right grapheme", async () => {
		await renderInput("ab\ncd", { vimMode: true, profile: "note", width: 40 });
		press("\x1b"); // insert -> normal, cursor on "d"
		press("h"); // cursor on "c" (row 1 start)
		press("i");
		await setup?.flush();

		expect(insertCursorSpan("c")).toBeDefined();
		expect(insertCursorSpan("d")).toBeUndefined();
	});

	test("note visual-line selection highlights the whole hard-newline row", async () => {
		await renderInput("ab\ncd", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press("V"); // visual-line on row 1
		await setup?.flush();

		expect(visualSpan("cd")).toBeDefined();
		expect(visualSpan("d")).toBeUndefined();
	});
});

describe("VimInput note normal-mode Enter", () => {
	test("note normal Enter never submits and stays in normal mode", async () => {
		let submitted = 0;
		await renderInput("ab\ncd\nef", {
			vimMode: true,
			profile: "note",
			width: 40,
			onSubmit: () => { submitted++; },
		});
		press("\x1b");
		press("\r");
		await setup?.flush();

		expect(submitted).toBe(0);
		expect(value()).toBe("ab\ncd\nef");
		expect(setup?.captureCharFrame()).toContain("[N]");
	});
});

describe("VimInput save failure handling", () => {
	test("a rejecting :w publishes Save failed and leaves no unhandled rejection", async () => {
		const tracker = trackUnhandledRejections();
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => Promise.reject(new Error("disk full")),
		});
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await setup?.flush();
		await Promise.resolve();
		await Promise.resolve();

		expect(state.statusMessage).toContain("Save failed: disk full");
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test("a rejecting :wq never closes and leaves the editor open", async () => {
		const tracker = trackUnhandledRejections();
		let closed = 0;
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => Promise.reject(new Error("disk full")),
			onClose: () => { closed++; },
		});
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await setup?.flush();
		await Promise.resolve();
		await Promise.resolve();

		expect(closed).toBe(0);
		expect(state.statusMessage).toContain("Save failed: disk full");
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(value()).toBe("note body");
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test("a rejecting Ctrl+S publishes Save failed and keeps the draft", async () => {
		const tracker = trackUnhandledRejections();
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => Promise.reject(new Error("io error")),
		});
		press("\x13");
		await setup?.flush();
		await Promise.resolve();
		await Promise.resolve();

		expect(state.statusMessage).toContain("Save failed: io error");
		expect(value()).toBe("note body");
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test(":w without an onSave handler never claims success", async () => {
		await renderInput("note body", { vimMode: true, profile: "note" });
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(state.statusMessage).toBeNull();
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test(":w publishes the success message returned by onSave", async () => {
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: async () => "Note cleared",
		});
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(state.statusMessage).toBe("Note cleared");
	});

	test(":w with a generic void onSave still publishes Note saved", async () => {
		await renderInput("note body", {
			vimMode: true,
			profile: "note",
			onSave: () => {},
		});
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await setup?.flush();
		await Promise.resolve();

		expect(state.statusMessage).toBe("Note saved");
	});

	test("Ctrl+S publishes the success message returned by onSave", async () => {
		await renderInput("note body", {
			profile: "note",
			onSave: async () => "Note cleared",
		});
		press("\x13");
		await setup?.flush();
		await Promise.resolve();

		expect(state.statusMessage).toBe("Note cleared");
	});

	test("Ctrl+S with a generic void onSave publishes nothing", async () => {
		await renderInput("note body", {
			profile: "note",
			onSave: () => {},
		});
		press("\x13");
		await setup?.flush();
		await Promise.resolve();

		expect(state.statusMessage).toBeNull();
	});
});

describe("VimInput Ctrl+V system-clipboard paste", () => {
	/** Flush the renderer and let the async clipboard read settle. */
	async function settle(): Promise<void> {
		await setup?.flush();
		await Promise.resolve();
		await Promise.resolve();
	}

	test("Ctrl+V in plain mode inserts at the moved cursor", async () => {
		await renderInput("abc", { readClipboard: async () => "XY" });

		press("\x01"); // Ctrl+A: cursor to the start
		press("\x16"); // Ctrl+V
		await settle();

		expect(value()).toBe("XYabc");
	});

	test("Ctrl+V in plain mode replaces an active Shift-selection", async () => {
		await renderInput("alpha beta", { readClipboard: async () => "Y" });

		press("\x1b[1;6D"); // Ctrl+Shift+Left
		await setup?.flush();
		expect(selectedSpan("beta")).toBeDefined();

		press("\x16");
		await settle();

		expect(value()).toBe("alpha Y");
	});

	test("Ctrl+V in Vim insert mode inserts at the moved cursor", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40, readClipboard: async () => ">>" });

		press("\x1b"); // normal
		press("0"); // cursor to the start
		press("i"); // insert at the start
		press("\x16");
		await settle();

		expect(value()).toBe(">>alpha beta");
	});

	test("Ctrl+V in Vim insert mode replaces an active Shift-selection", async () => {
		await renderInput("alpha beta", { vimMode: true, width: 40, readClipboard: async () => "Y" });

		press("\x1b[1;6D"); // Ctrl+Shift+Left
		await setup?.flush();
		expect(selectedSpan("beta")).toBeDefined();

		press("\x16");
		await settle();

		expect(value()).toBe("alpha Y");
	});

	test("Ctrl+V composer paste folds CR/LF/tabs to spaces", async () => {
		await renderInput("go:", { readClipboard: async () => "line1\r\nline2\ttab" });

		type(" ");
		press("\x16");
		await settle();

		expect(value()).toBe("go: line1 line2 tab");
	});

	test("Ctrl+V note paste preserves newlines and folds tabs only", async () => {
		await renderInput("go:", { profile: "note", readClipboard: async () => "line1\r\nline2\tend" });

		press("\x16");
		await settle();

		expect(value()).toBe("go:line1\nline2 end");
	});

	test("an empty clipboard is a no-op with no status and no mutation", async () => {
		await renderInput("abc", { readClipboard: async () => "" });

		press("\x16");
		await settle();

		expect(value()).toBe("abc");
		expect(state.statusMessage).toBeNull();
	});

	test("a clipboard of exactly one newline pastes as text in note Vim insert mode", async () => {
		await renderInput("a", { vimMode: true, profile: "note", width: 40, readClipboard: async () => "\n" });

		press("\x16");
		await settle();

		expect(value()).toBe("a\n");
		expect(setup?.captureCharFrame()).toContain("[I]");
	});

	test("a clipboard of exactly one tab pastes as a normalized space in note Vim insert mode", async () => {
		await renderInput("a", { vimMode: true, profile: "note", width: 40, readClipboard: async () => "\t" });

		press("\x16");
		await settle();

		expect(value()).toBe("a ");
	});

	test("a single-newline paste in note Vim insert mode is undoable", async () => {
		await renderInput("a", { vimMode: true, profile: "note", width: 40, readClipboard: async () => "\n" });

		press("\x16");
		await settle();
		expect(value()).toBe("a\n");

		press("\x1b"); // insert -> normal commits the edit
		press("u"); // undo
		await setup?.flush();

		expect(value()).toBe("a");
	});

	test("a single-newline clipboard stays composer-normalized and Enter still submits", async () => {
		let submitted = 0;
		await renderInput("send", {
			vimMode: true,
			width: 40,
			readClipboard: async () => "\n",
			onSubmit: () => { submitted++; },
		});

		press("\x16");
		await settle();
		expect(value()).toBe("send "); // folded to a space, no submit

		press("\r");
		await settle();
		expect(submitted).toBe(1); // physical Enter still submits
		expect(value()).toBe("send ");
	});

	test("a Ctrl+V read resolving after unmount never touches onInput or the status", async () => {
		const tracker = trackUnhandledRejections();
		let resolveRead: ((text: string | null) => void) | undefined;
		const deferred = new Promise<string | null>((resolve) => { resolveRead = resolve; });
		await renderInput("abc", { readClipboard: () => deferred });

		press("\x16");
		await setup?.flush();

		setup?.renderer.destroy(); // unmount while the read is in flight
		resolveRead?.("LATE");
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();

		expect(value()).toBe("abc");
		expect(state.statusMessage).toBeNull();
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test("an unavailable clipboard publishes a status, keeps the text, no unhandled rejection", async () => {
		const tracker = trackUnhandledRejections();
		await renderInput("abc", { readClipboard: async () => null });

		press("\x16");
		await settle();

		expect(value()).toBe("abc");
		expect(state.statusMessage).toContain("Clipboard unavailable");
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test("a rejecting clipboard reader publishes a status with no unhandled rejection", async () => {
		const tracker = trackUnhandledRejections();
		await renderInput("abc", {
			readClipboard: async () => {
				throw new Error("boom");
			},
		});

		press("\x16");
		await settle();

		expect(value()).toBe("abc");
		expect(state.statusMessage).toContain("Clipboard unavailable");
		expect(tracker.count()).toBe(0);
		tracker.dispose();
	});

	test("Ctrl+V in normal mode is a no-op: value, mode and the global flag stay put", async () => {
		await renderInput("abc", { vimMode: true, width: 40, readClipboard: async () => "PASTE" });
		const flagBefore = state.editorVimMode;

		press("\x1b"); // insert -> normal
		press("\x16");
		await settle();

		expect(value()).toBe("abc");
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(state.editorVimMode).toBe(flagBefore);
		expect(state.statusMessage).toBeNull();
	});

	test("Ctrl+V in visual mode is a no-op: selection, value and mode stay put", async () => {
		await renderInput("abc", { vimMode: true, width: 40, readClipboard: async () => "PASTE" });
		const flagBefore = state.editorVimMode;

		press("\x1b"); // normal
		press("v"); // visual
		press("\x16");
		await settle();

		expect(value()).toBe("abc");
		expect(setup?.captureCharFrame()).toContain("[V]");
		expect(state.editorVimMode).toBe(flagBefore);
		expect(state.statusMessage).toBeNull();
	});
});

describe("VimInput core-backed insert selection and reconciliation", () => {
	test("typing replaces a Vim Shift-selection of one whole emoji", async () => {
		await renderInput("a😀b", { vimMode: true, width: 40 });
		press("\x1b"); // insert -> normal, cursor on "b"
		press("h"); // cursor on the emoji
		press("i"); // insert ON the emoji
		press("\x1b[1;2C"); // Shift+Right: select the emoji
		await setup?.flush();

		expect(selectedSpan("😀")).toBeDefined();
		type("X");
		expect(value()).toBe("aXb");
	});

	test("paste replaces a Vim Shift-selection of one whole emoji", async () => {
		await renderInput("a😀b", { vimMode: true, width: 40 });
		press("\x1b");
		press("h");
		press("i");
		press("\x1b[1;2C");
		await setup?.flush();

		expect(selectedSpan("😀")).toBeDefined();
		paste("Y");
		await setup?.flush();
		expect(value()).toBe("aYb");
	});

	test("an external replacement is undoable and redoable from Vim normal mode", async () => {
		await renderInput("abc", { vimMode: true, width: 40 });
		press("\x1b"); // normal
		setValue("xyz"); // external replacement
		await setup?.flush();

		expect(value()).toBe("xyz");
		press("u");
		await setup?.flush();
		expect(value()).toBe("abc");
		press("\x12"); // Ctrl+R
		await setup?.flush();
		expect(value()).toBe("xyz");
	});

	test("parent echoes of internal edits never add replacement history", async () => {
		await renderInput("ab", { vimMode: true, width: 40 });
		type("X"); // internal edit -> "abX" (parent echoes)
		press("\x1b"); // commit the insert session
		press("u");
		await setup?.flush();
		expect(value()).toBe("ab");
		press("u"); // no phantom replacement entry: second undo is a no-op
		await setup?.flush();
		expect(value()).toBe("ab");
		press("\x12"); // redo still replays the committed session
		await setup?.flush();
		expect(value()).toBe("abX");
	});

	test("toggling Vim off and on preserves undo, register, and cursor", async () => {
		await renderInput("abc", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("y");
		press("y"); // register "abc", cursor at 0
		setVimMode(false);
		await setup?.flush();
		setVimMode(true);
		await setup?.flush();
		type("X"); // insert at the preserved cursor -> "Xabc"
		expect(value()).toBe("Xabc");
		press("\x1b"); // commit the session
		press("u"); // undo history survived the toggle
		await setup?.flush();
		expect(value()).toBe("abc");
		press("$");
		press("p"); // register survived the toggle
		await setup?.flush();
		expect(value()).toBe("abcabc");
	});

	test("a counted over-limit put publishes Vim count too large and the next key works", async () => {
		await renderInput("ab", { vimMode: true, width: 40 });
		press("\x1b");
		press("0");
		press("y");
		press("y"); // register "ab"
		type("999999999");
		press("p");
		await setup?.flush();

		expect(value()).toBe("ab");
		expect(state.statusMessage).toBe("Vim count too large");
		press("i");
		type("X");
		expect(value()).toBe("Xab");
	});

	test("disabling Vim closes an active Ex line before plain typing", async () => {
		await renderInput("note", { vimMode: true, profile: "note", width: 40 });
		press("\x1b");
		press(":");
		type("w");
		setVimMode(false);
		await setup?.flush();

		expect(setup?.captureCharFrame()).not.toContain(":w");
		setVimMode(true);
		await setup?.flush();
		type("X");
		expect(value()).toBe("notXe");
	});

	test("plain Escape clears a selection before Vim is re-enabled", async () => {
		await renderInput("alpha beta", { vimMode: false, width: 40 });
		press("\x1b[1;6D"); // Ctrl+Shift+Left selects beta
		press("\x1b");
		setVimMode(true);
		await setup?.flush();

		type("X");
		expect(value()).toBe("alpha Xbeta");
	});

	test("re-enabling Vim clamps a plain cursor to an emoji boundary", async () => {
		await renderInput("a😀b", { vimMode: false, width: 40 });
		press("\x1b[D");
		press("\x1b[D"); // legacy plain cursor is now inside the surrogate pair
		setVimMode(true);
		await setup?.flush();

		type("X");
		expect(value()).toBe("aX😀b");
		expect(value()).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
	});
});
