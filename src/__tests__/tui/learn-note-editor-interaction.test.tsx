/**
 * Learn note editor — the REAL LearnOverlay flow, not a bare VimInput mount:
 * `n` opens the shared VimInput (note profile) bound to the global vim flag,
 * Enter makes newlines instead of saving, Esc / :q / :q! / :w / :wq / Ctrl+S
 * separate save from close, a dirty :q refuses, empty saves delete, and block
 * anchors pin the NoteMap key. Filesystem is isolated via AEROTUI_HOME and
 * every store global is restored after each test.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { parseKeypress } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LearnOverlay, setLearnNotesPersistence } from "../../tui/components/LearnOverlay";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	closeLearn,
	openLearn,
	setEditorVimMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";
import { persistNotes, type NoteMap } from "../../learn/notes";

const FIRST_SECTION_KEY = "setup/orientation";
const savedHome = process.env.AEROTUI_HOME;

let setup: TestRendererSetup | undefined;
let tmpHome: string;

beforeEach(async () => {
	tmpHome = await mkdtemp(join(tmpdir(), "aerotui-learn-note-"));
	process.env.AEROTUI_HOME = tmpHome;
	setEditorVimMode(false);
	setStatusMessage(null);
});

afterEach(async () => {
	closeLearn();
	setEditorVimMode(false);
	setStatusMessage(null);
	setLearnNotesPersistence(persistNotes);
	setup?.renderer.destroy?.();
	setup = undefined;
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	await rm(tmpHome, { recursive: true, force: true });
});

const notesFile = (): string => join(tmpHome, "learn-notes.json");

async function notesOnDisk(): Promise<Record<string, { text: string; updatedAt: number }>> {
	try {
		return JSON.parse(await readFile(notesFile(), "utf8")).notes ?? {};
	} catch {
		return {};
	}
}

async function seedNote(key: string, text: string): Promise<void> {
	const notes: Record<string, { text: string; updatedAt: number }> = {};
	notes[key] = { text, updatedAt: 1 };
	await writeFile(notesFile(), JSON.stringify({ version: 1, notes }, null, 2));
}

/** Mount the real overlay. learnOpen must be true before testRender. */
async function mountLearn(): Promise<void> {
	openLearn();
	setup = await testRender(() => <LearnOverlay />, {
		...TUI_RENDER_OPTIONS,
		width: 110,
		height: 32,
	});
	await settle();
}

/** Flush the renderer and let focus timers + async loads (notes/progress) land. */
async function settle(): Promise<void> {
	await setup?.flush();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await setup?.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key sequence ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

function type(text: string): void {
	for (const char of text) press(char);
}

/** Press `n` to open the note editor and wait for the input to take focus. */
async function openNoteEditor(): Promise<void> {
	press("n");
	await settle();
}

describe("Learn note editor — shared VimInput note profile", () => {
	test("the note editor is the shared VimInput bound to the global vim flag", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();

		type("abc");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("abc");
		expect(setup?.captureCharFrame()).toContain("[I]");

		// Esc reaches VimInput (insert -> normal) and never closes the editor.
		press("\x1b");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("[N]");

		// :q! closes without saving anything.
		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await notesOnDisk()).toEqual({});
	});

	test("with vim off, Esc cancels the editor without saving", async () => {
		await mountLearn();
		await openNoteEditor();
		type("unsaved");
		press("\x1b");
		await settle();

		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(await notesOnDisk()).toEqual({});

		// Reopening starts from the saved state (empty), not the draft.
		await openNoteEditor();
		expect(setup?.captureCharFrame()).not.toContain("unsaved");
	});

	test("Enter inserts a newline in the note instead of saving", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("line one");
		press("\r");
		type("line two");
		press("\x13"); // Ctrl+S persists while the editor stays open
		await settle();

		const disk = await notesOnDisk();
		expect(disk[FIRST_SECTION_KEY]?.text).toBe("line one\nline two");
		expect(setup?.captureCharFrame()).toContain("[I]");
	});

	test("Ctrl+S persists while the editor stays open and clean", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("persist me");
		press("\x13");
		await settle();

		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("persist me");
		expect(state.statusMessage).toContain("Note saved");
		expect(setup?.captureCharFrame()).toContain("[I]");

		// Clean now: :q closes without a fight.
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test(":w saves while open; :wq saves then closes", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("draft");
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await settle();
		await setup?.flush();

		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("draft");
		expect(setup?.captureCharFrame()).toContain("[N]"); // still open

		press("A"); // append at the end of the line
		type(" more");
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await settle();

		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("draft more");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test("a dirty :q refuses and stays open; :q! discards without saving", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("dirty text");
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();

		expect(setup?.captureCharFrame()).toContain("[N]"); // still open
		expect(state.statusMessage).toContain(":q"); // refused with a status

		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await notesOnDisk()).toEqual({});
	});

	test("a clean :q closes the editor without writing", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();

		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await notesOnDisk()).toEqual({});
	});

	test("an existing note loads and an empty save deletes it", async () => {
		setEditorVimMode(true);
		await seedNote(FIRST_SECTION_KEY, "existing text");
		await mountLearn();
		await openNoteEditor();

		expect(setup?.captureCharFrame()).toContain("existing text");

		press("\x01"); // Ctrl+A: cursor to the start
		press("\x0b"); // Ctrl+K: delete to the end
		press("\x13"); // Ctrl+S: save the (empty) note -> deletion
		await settle();

		expect(await notesOnDisk()).toEqual({});
		expect(state.statusMessage).toContain("Note cleared");
	});

	test("a note taken from content focus anchors on its block", async () => {
		setEditorVimMode(true);
		await mountLearn();
		press("\r"); // Enter: lock into content focus (block cursor 0)
		await settle();
		await openNoteEditor(); // `n`: note anchors on the focused block
		type("block note");
		press("\x13");
		await settle();

		expect((await notesOnDisk())[`${FIRST_SECTION_KEY}#0`]?.text).toBe("block note");
		expect(await notesOnDisk()).not.toHaveProperty(FIRST_SECTION_KEY);
	});

	test("ci( changes text inside parens through the real editor", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("f(a + b)");
		press("\x1b");
		press("0");
		press("w");
		press("l");
		press("c");
		press("i");
		press("\x1b[40;2u"); // Shift+9 -> "("
		await setup?.flush();

		expect(setup?.captureCharFrame()).toContain("f()");
		type("x");
		press("\x13");
		await settle();
		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("f(x)");
	});

	test("up/down arrows move across hard newlines in the mounted editor", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("ab");
		press("\r");
		type("cd");
		press("\x01"); // Ctrl+A: cursor to the start of "ab"
		press("\x1b[B"); // down: to the start of "cd"
		type("X");
		press("\x13");
		await settle();

		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("ab\nXcd");
	});

	test("bracketed paste inserts multiline text while the learn overlay is open", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor();
		type("go:");
		setup?.renderer.keyInput.processPaste(new TextEncoder().encode("line1\r\nline2"));
		await settle();
		press("\x13");
		await settle();

		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("go:line1\nline2");
	});

	test("closing the overlay while editing never persists the draft", async () => {
		await mountLearn();
		await openNoteEditor();
		type("will be lost");
		closeLearn();
		await settle();

		expect(await notesOnDisk()).toEqual({});
	});

	test(":w on an emptied note publishes Note cleared, not the generic Note saved", async () => {
		setEditorVimMode(true);
		await seedNote(FIRST_SECTION_KEY, "existing text");
		await mountLearn();
		await openNoteEditor();
		press("\x01"); // Ctrl+A: cursor to the start
		press("\x0b"); // Ctrl+K: delete to the end
		press("\x1b"); // normal mode: :w from the Ex line
		press(":");
		press("w");
		press("\r");
		await settle();

		expect(state.statusMessage).toBe("Note cleared");
		expect(await notesOnDisk()).toEqual({});
	});

	test("overlapping saves serialize — a slow earlier save never clobbers a newer draft", async () => {
		setEditorVimMode(true);
		// The fake records each persistence on COMPLETION (like a real disk
		// write), and the FIRST write is delayed longer than the second would
		// have been. Without serialization the second save completes first and
		// the first save's late completion overwrites both disk and baseline.
		const persistOrder: string[] = [];
		let releaseFirst: (() => void) | undefined;
		let call = 0;
		setLearnNotesPersistence(async (map: NoteMap) => {
			call++;
			const text = map[FIRST_SECTION_KEY]?.text ?? "";
			if (call === 1) {
				await new Promise<void>((resolve) => { releaseFirst = resolve; });
			}
			persistOrder.push(text);
		});
		await mountLearn();
		await openNoteEditor();
		type("first draft");
		press("\x13"); // save A — its persistence is now blocked
		await setup?.flush();
		type(" second");
		press("\x13"); // save B — must wait for A to finish
		await setup?.flush();
		releaseFirst?.();
		await settle();
		await settle();

		// Writes land in call order; the final write holds the newest draft.
		expect(persistOrder).toEqual(["first draft", "first draft second"]);
		// The baseline tracks the newest saved draft — the editor is clean, so
		// :q closes instead of refusing.
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test("a failed save publishes Save failed, stays dirty, and a later save succeeds", async () => {
		setEditorVimMode(true);
		let call = 0;
		const persisted: string[] = [];
		setLearnNotesPersistence(async (map: NoteMap) => {
			call++;
			if (call <= 2) throw new Error("disk full");
			persisted.push(map[FIRST_SECTION_KEY]?.text ?? "");
		});
		await mountLearn();
		await openNoteEditor();
		type("draft one");
		press("\x13"); // Ctrl+S — fails
		await settle();
		expect(state.statusMessage).toContain("Save failed: disk full");

		// The failed save did not advance the baseline: still dirty, :q refuses.
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).toContain("[N]");

		// A failing :wq must not close either.
		press(":");
		press("w");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(state.statusMessage).toContain("Save failed: disk full");

		// A subsequent save succeeds, advances the baseline and cleans the editor.
		press("\x13"); // Ctrl+S — succeeds now
		await settle();
		expect(state.statusMessage).toContain("Note saved");
		expect(persisted).toEqual(["draft one"]);
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test("each editor session targets its own anchor — no stale capture across sessions", async () => {
		setEditorVimMode(true);
		await mountLearn();
		await openNoteEditor(); // nav focus: section-level anchor
		type("section note");
		press("\x13");
		await settle();
		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("section note");

		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();

		press("\r"); // content focus, block cursor 0
		await settle();
		await openNoteEditor(); // block-anchored session
		type("block note");
		press("\x13");
		await settle();

		expect((await notesOnDisk())[`${FIRST_SECTION_KEY}#0`]?.text).toBe("block note");
		expect((await notesOnDisk())[FIRST_SECTION_KEY]?.text).toBe("section note");
	});
});
