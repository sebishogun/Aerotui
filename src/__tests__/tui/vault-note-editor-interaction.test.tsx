/**
 * Vault polar note editor — the REAL VaultTab flow: `n` from the engaged
 * actions panel (or a click on the Edit Notes affordance in the details panel)
 * opens the shared VimInput (note profile) bound to the global vim flag.
 * Enter makes newlines, Ctrl+S/:w persist while staying open, :wq saves then
 * closes, a dirty :q refuses, :q! discards, an empty save clears the note.
 * Overlapping saves serialize (a slow earlier save never clobbers a newer
 * draft), failed saves surface without advancing the baseline or closing,
 * and there is never an implicit save on navigation/unmount. While the editor
 * is open the global inputMode is set so App tab/panel shortcuts can't leak,
 * and Ctrl+C passes through the App-level handler (no exit) because the
 * focused editor registered as a shared Vim editor. Filesystem is isolated
 * via AEROTUI_HOME + an explicit temp vault path; every store global is
 * restored after each test.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { parseKeypress } from "@opentui/core";
import { testRender, useKeyboard } from "@opentui/solid";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultTab } from "../../tui/tabs/VaultTab";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	handleGlobalCtrlCKey,
	handleGlobalEscapeKey,
	handleGlobalVimModeKey,
} from "../../tui/global-interrupt-keys";
import { generateMockPolar } from "../utils/test-helpers";
import { getVaultManager } from "../../core/vault";
import { DEFAULT_ANALYSIS_SETTINGS } from "../../core/types";
import {
	closeLearn,
	focusAndEngagePanel,
	getStoredPolars,
	initializeVault,
	isAnyOverlayOpen,
	refreshStoredPolars,
	setActiveTab,
	setEditorVimMode,
	setInputMode,
	setStatusMessage,
	setVaultNotePersistOverride,
	state,
} from "../../tui/stores/appStore";

const savedHome = process.env.AEROTUI_HOME;

let setup: TestRendererSetup | undefined;
let tmpHome: string;
let tmpVault: string;
let seededId: string;

beforeEach(async () => {
	tmpHome = await mkdtemp(join(tmpdir(), "aerotui-vault-note-"));
	process.env.AEROTUI_HOME = tmpHome;
	tmpVault = join(tmpHome, "workspace");
	seededId = "";
	setEditorVimMode(false);
	setInputMode(false);
	setStatusMessage(null);
	setVaultNotePersistOverride(null);
});

afterEach(async () => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setVaultNotePersistOverride(null);
	setInputMode(false);
	setEditorVimMode(false);
	closeLearn();
	setStatusMessage(null);
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	await rm(tmpHome, { recursive: true, force: true });
});

/** Point the app store's vault at the temp workspace and seed one polar. */
async function seedPolar(notes = ""): Promise<void> {
	// Pre-create the workspace config so migrateLegacyCwdVault skips seeding the
	// temp workspace from the repo's OWN legacy cwd vault (the repo root is one
	// — it holds hundreds of e2e polars that would otherwise drown the seed).
	await mkdir(join(tmpVault, "polars"), { recursive: true });
	await writeFile(
		join(tmpVault, "aerotui.json"),
		JSON.stringify(
			{
				version: "1.0.0",
				name: "AeroTUI Workspace",
				defaultSettings: DEFAULT_ANALYSIS_SETTINGS,
				gitEnabled: false,
			},
			null,
			2,
		),
	);
	await initializeVault(tmpVault);
	const polar = generateMockPolar();
	const stored = await getVaultManager().storePolar(polar, polar.airfoil.id, notes);
	seededId = stored.id;
	// Make the seeded polar visible in the reactive list IMMEDIATELY — the
	// tab's onMount initializeVault() is async and would otherwise race the
	// first openNoteEditor (a too-slow reload left the list empty and `n`
	// silently did nothing).
	refreshStoredPolars();
}

/** Notes of the seeded polar as persisted on disk ("" when the file is gone). */
async function diskNotes(): Promise<string> {
	try {
		const raw = await readFile(join(tmpVault, "polars", `${seededId}.json`), "utf8");
		return (JSON.parse(raw) as { notes?: string }).notes ?? "";
	} catch {
		return "";
	}
}

/**
 * Mount the REAL vault panels (browser/details/actions) inside a harness that
 * mirrors App's global key routing — Alt+V, Esc, the overlay guard and the
 * Ctrl+C handler all run BEFORE the tab panels' handlers (registration order),
 * which is exactly the ordering the note editor's Ctrl+C pass-through relies
 * on.
 */
function VaultHarness(props: { onExit: () => void }) {
	useKeyboard((key) => {
		if (handleGlobalVimModeKey(key)) return;
		if (handleGlobalEscapeKey(key)) return;
		if (isAnyOverlayOpen()) return;
		if (state.inputMode) {
			if (handleGlobalCtrlCKey(key, props.onExit)) return;
			return;
		}
		if (handleGlobalCtrlCKey(key, props.onExit)) return;
	});
	const tab = VaultTab();
	return (
		<box width={120} height={40} flexDirection="row">
			<box width={34} height={40} flexDirection="column">
				{tab.browser}
			</box>
			<box width={52} height={40} flexDirection="column">
				{tab.main}
			</box>
			<box width={34} height={40} flexDirection="column">
				{tab.results}
			</box>
		</box>
	);
}

async function waitForCondition(
	predicate: () => boolean,
	timeoutMs = 4_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() <= deadline) {
		await setup?.flush();
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 15));
	}
	await setup?.flush();
	if (predicate()) return;
	throw new Error(
		`waitForCondition timed out after ${timeoutMs}ms\nFrame:\n${setup?.captureCharFrame() ?? "<none>"}`,
	);
}

async function mountVault(onExit: () => void = () => {}): Promise<void> {
	setActiveTab("vault");
	// The pre-mount reactive list (the seeded array) — the tab's onMount vault
	// reload REPLACES it once its async load fully lands, so waiting for the
	// replacement guarantees every save below targets the object the list
	// actually holds (a save before that would be shadowed by a stale copy).
	const preMountList = getStoredPolars();
	setup = await testRender(() => <VaultHarness onExit={onExit} />, {
		...TUI_RENDER_OPTIONS,
		width: 120,
		height: 40,
	});
	await settle();
	// Wait until the seeded polar actually rendered (the tab's onMount vault
	// reload is async) — the editor can only open on a visible polar.
	await waitForCondition(() => setup!.captureCharFrame().includes("Test Airfoil"));
	await waitForCondition(() => getStoredPolars() !== preMountList);
	await setup?.flush();
}

/** Flush the renderer and let focus timers + async loads (vault init) land. */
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

/** Engage the actions panel and press `n` to open the note editor. */
async function openNoteEditor(): Promise<void> {
	focusAndEngagePanel("results");
	press("n");
	await settle();
}

describe("Vault polar note editor — shared VimInput note profile", () => {
	test("the note editor is the shared VimInput bound to the global vim flag", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();

		type("abc");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("abc");
		expect(setup?.captureCharFrame()).toContain("[I]");

		// Esc reaches VimInput (insert -> normal) and never closes the editor.
		press("\x1b");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(setup?.captureCharFrame()).toContain("abc");

		// :q! closes without saving anything.
		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await diskNotes()).toBe("");
	});

	test("with vim off, Esc cancels the editor without saving", async () => {
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("unsaved");
		press("\x1b");
		await settle();

		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(await diskNotes()).toBe("");

		// Reopening starts from the saved state (empty), not the draft.
		await openNoteEditor();
		expect(setup?.captureCharFrame()).not.toContain("unsaved");
	});

	test("Enter inserts a newline in the note; Ctrl+S persists while the editor stays open", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("line one");
		press("\r");
		type("line two");
		press("\x13"); // Ctrl+S
		await settle();

		expect(await diskNotes()).toBe("line one\nline two");
		expect(setup?.captureCharFrame()).toContain("[I]");
	});

	test("Ctrl+S publishes Polar note saved and refreshes the reactive list", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("persist me");
		press("\x13");
		await settle();

		expect(await diskNotes()).toBe("persist me");
		expect(state.statusMessage).toContain("Polar note saved");
		expect(getStoredPolars().find((p) => p.id === seededId)?.notes).toBe("persist me");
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
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("draft");
		press("\x1b");
		press(":");
		press("w");
		press("\r");
		await settle();
		await setup?.flush();

		expect(await diskNotes()).toBe("draft");
		expect(setup?.captureCharFrame()).toContain("[N]"); // still open

		press("A"); // append at the end of the line
		type(" more");
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await settle();

		expect(await diskNotes()).toBe("draft more");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test("a dirty :q refuses and stays open; :q! discards without saving", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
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
		expect(await diskNotes()).toBe("");
	});

	test("a clean :q closes the editor without writing", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();

		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await diskNotes()).toBe("");
	});

	test("an existing note loads into the draft and an empty save clears it", async () => {
		setEditorVimMode(true);
		await seedPolar("existing text");
		await mountVault();
		await openNoteEditor();

		expect(setup?.captureCharFrame()).toContain("existing text");

		press("\x01"); // Ctrl+A: cursor to the start
		press("\x0b"); // Ctrl+K: delete to the end
		press("\x13"); // Ctrl+S: save the (empty) note -> clear
		await settle();

		expect(await diskNotes()).toBe("");
		expect(state.statusMessage).toContain("Polar note cleared");
		expect(getStoredPolars().find((p) => p.id === seededId)?.notes).toBe("");
	});

	test("clicking the Edit Notes affordance opens the editor", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();

		const frame = setup!.captureCharFrame();
		const lines = frame.split("\n");
		const y = lines.findIndex((line) => line.includes("Edit Notes"));
		expect(y).toBeGreaterThan(-1);
		const x = lines[y]!.indexOf("Edit Notes");
		await setup!.mockMouse.click(x + 1, y);
		await setup!.flush();

		type("clicked note");
		press("\x13");
		await settle();

		expect(await diskNotes()).toBe("clicked note");
	});

	test("clicking the active note affordance does not reset the draft", async () => {
		setEditorVimMode(true);
		await seedPolar("existing note");
		await mountVault();
		await openNoteEditor();
		type(" draft");

		const frame = setup!.captureCharFrame();
		const lines = frame.split("\n");
		const y = lines.findIndex((line) => line.includes("Editing note"));
		expect(y).toBeGreaterThan(-1);
		const x = lines[y]!.indexOf("Editing note");
		await setup!.mockMouse.click(x + 1, y);
		await setup!.flush();

		expect(setup!.captureCharFrame()).toContain("existing note draft");
		expect(await diskNotes()).toBe("existing note");
	});

	test("ci( changes text inside parens through the real editor", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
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
		expect(await diskNotes()).toBe("f(x)");
	});

	test("multiline notes render as separate readable rows in the details panel", async () => {
		await seedPolar("first line\nsecond line");
		await mountVault();

		const lines = setup!.captureCharFrame().split("\n");
		const y1 = lines.findIndex((line) => line.includes("first line"));
		const y2 = lines.findIndex((line) => line.includes("second line"));
		expect(y1).toBeGreaterThan(-1);
		expect(y2).toBeGreaterThan(y1);
	});

	test("Ctrl+C while the note editor is focused passes through instead of exiting", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");
		press("\x03"); // Ctrl+C
		await setup?.flush();

		expect(exits).toBe(0);
		// The editor received the chord: vim Ctrl+C behaves like Esc (insert ->
		// normal) — proving the App-level handler did not exit or swallow it.
		expect(setup?.captureCharFrame()).toContain("[N]");
		expect(await diskNotes()).toBe("");
	});

	test("Ctrl+C with the vim preference OFF exits even with the note editor open", async () => {
		setEditorVimMode(false);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");
		press("\x03");
		await setup?.flush();

		expect(exits).toBe(1);
	});

	test("insert-mode Vim editor owns Ctrl+C once: first goes to normal, second exits", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");

		press("\x03"); // insert -> normal (the editor owns the chord)
		await settle();
		expect(exits).toBe(0);
		expect(setup?.captureCharFrame()).toContain("[N]");

		press("\x03"); // idle normal mode: the App handler exits
		await settle();
		expect(exits).toBe(1);
	});

	test("visual-mode Vim editor owns Ctrl+C once: first cancels the selection, second exits", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");
		press("\x1b"); // normal
		press("v"); // visual
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("[V]");

		press("\x03"); // visual -> normal
		await settle();
		expect(exits).toBe(0);
		expect(setup?.captureCharFrame()).toContain("[N]");

		press("\x03"); // idle normal mode: exit
		await settle();
		expect(exits).toBe(1);
	});

	test("a pending normal-mode operator owns Ctrl+C once to clear it, then Ctrl+C exits", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");
		press("\x1b"); // normal
		press("d"); // pending operator
		await setup?.flush();

		press("\x03"); // clears the pending operator, stays in the editor
		await settle();
		expect(exits).toBe(0);
		expect(setup?.captureCharFrame()).toContain("[N]");

		press("\x03"); // idle normal mode: exit
		await settle();
		expect(exits).toBe(1);
	});

	test("an active Ex line owns Ctrl+C once: first cancels Ex, then Ctrl+C exits", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedPolar();
		await mountVault(() => exits++);
		await openNoteEditor();
		type("abc");
		press("\x1b"); // normal
		press(":"); // open the editor-local Ex line
		press("w");
		await setup?.flush();

		press("\x03"); // Ctrl+C cancels the Ex line (never exits)
		await settle();
		expect(exits).toBe(0);
		expect(setup?.captureCharFrame()).toContain("[N]");
		press("x"); // probe: a normal-mode x must delete, proving Ex is closed
		await setup?.flush();
		expect(setup?.captureCharFrame()).not.toContain("abc"); // draft is now "ab"

		press("\x03"); // idle normal mode: exit
		await settle();
		expect(exits).toBe(1);
	});

	test("closing the editor restores the global input mode", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		expect(state.inputMode).toBe(true);

		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(state.inputMode).toBe(false);
	});

	test("navigation away never implicitly saves the dirty draft", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("will be lost");
		expect(state.inputMode).toBe(true);

		// Tab/digit navigation switches tabs — the editor unmounts with the tab.
		setActiveTab("airfoils");
		await settle();

		expect(state.inputMode).toBe(false);
		expect(await diskNotes()).toBe("");
	});

	test("unmounting the tab while editing never persists the draft and restores inputMode", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("will be lost");
		expect(state.inputMode).toBe(true);

		setup?.renderer.destroy?.();
		setup = undefined;
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(state.inputMode).toBe(false);
		expect(await diskNotes()).toBe("");
	});

	test("a saved note survives vault reload from disk", async () => {
		setEditorVimMode(true);
		await seedPolar();
		await mountVault();
		await openNoteEditor();
		type("persist me");
		press("\x13");
		await settle();

		// Re-init the vault from disk as a fresh session would.
		await initializeVault(tmpVault);
		expect(getStoredPolars().find((p) => p.id === seededId)?.notes).toBe("persist me");
	});

	test("overlapping saves serialize — a slow earlier save never clobbers a newer draft", async () => {
		setEditorVimMode(true);
		// The fake records each save on COMPLETION and blocks the FIRST one —
		// without serialization the second save would complete first and the
		// first save's late completion would overwrite disk and baseline.
		const persistOrder: string[] = [];
		let releaseFirst: (() => void) | undefined;
		let call = 0;
		setVaultNotePersistOverride(async (_id, notes) => {
			call++;
			if (call === 1) {
				await new Promise<void>((resolve) => {
					releaseFirst = resolve;
				});
			}
			persistOrder.push(notes);
		});
		await seedPolar();
		await mountVault();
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
		setVaultNotePersistOverride(async (id, notes) => {
			call++;
			if (call <= 2) throw new Error("disk full");
			persisted.push(notes);
			const polar = getVaultManager().getPolar(id);
			if (polar) polar.notes = notes;
		});
		await seedPolar();
		await mountVault();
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
		expect(await diskNotes()).toBe("");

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
		expect(state.statusMessage).toContain("Polar note saved");
		expect(persisted).toEqual(["draft one"]);
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});
});
