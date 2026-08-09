import { afterEach, describe, expect, test } from "bun:test";
import { parseKeypress, type CapturedSpan } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal, type Accessor, type Setter } from "solid-js";
import { VimInput } from "../../tui/components/VimInput";

let setup: TestRendererSetup | undefined;
let value: Accessor<string>;
let setValue: Setter<string>;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
});

async function renderInput(initialValue = ""): Promise<void> {
	setup = await testRender(() => {
		const [text, setText] = createSignal(initialValue);
		value = text;
		setValue = setText;
		return (
			<box width={80} height={8}>
				<VimInput
					value={text()}
					onInput={setText}
					onSubmit={() => {}}
					enabled={true}
					focused={true}
					vimMode={false}
				/>
			</box>
		);
	}, { width: 80, height: 8 });
	await setup.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence);
	if (!key) throw new Error(`OpenTUI did not parse key sequence ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

function type(text: string): void {
	for (const char of text) press(char);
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
