/**
 * Snapshot note editor — REAL SnapshotGallery + DesignCompare flows, both
 * mounting the SAME shared SnapshotNoteEditor (VimInput note profile) bound to
 * the global editorVimMode flag. `n` opens it from gallery DETAIL only (never
 * the carousel), and from Compare for the ACTIVE marker (A or B — the editor
 * title says which). Saves are synchronous + git-versioned: multiline notes
 * persist with :wq, a dirty :q refuses, :q! discards, an empty save clears,
 * save failures (corrupt/missing sidecar) surface loudly and keep the editor
 * open + dirty, and there is never an implicit save when the overlay closes or
 * unmounts. While the editor is open the global inputMode is set so parent
 * navigation/restore/overlay-close keys are blocked, and Ctrl+C passes through
 * the App-level handler because the focused editor registered as a shared Vim
 * editor (VimInput's own registry — nothing duplicated here).
 *
 * Filesystem is isolated via AEROTUI_SNAPSHOT_DIR (a temp dir with a real git
 * repo, the same pattern as the storage tests); every store global is restored
 * and every renderer destroyed after each test.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { parseKeypress } from "@opentui/core";
import { testRender, useKeyboard } from "@opentui/solid";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotGallery } from "../../tui/components/design/SnapshotGallery";
import { DesignCompare } from "../../tui/components/design/DesignCompare";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	handleGlobalCtrlCKey,
	handleGlobalEscapeKey,
	handleGlobalVimModeKey,
} from "../../tui/global-interrupt-keys";
import {
	closeDesignCompare,
	closeDesignSnapshots,
	isAnyOverlayOpen,
	openDesignCompare,
	openDesignSnapshots,
	setEditorVimMode,
	setInputMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";
import {
	type DesignSnapshot,
	deleteSnapshot,
	saveSnapshot,
} from "../../tui/design-snapshots";
import { generateNACA4 } from "../../core/airfoil";

const savedHome = process.env.AEROTUI_HOME;

let setup: TestRendererSetup | undefined;
let snapDir: string;

beforeEach(async () => {
	snapDir = await mkdtemp(join(tmpdir(), "aerotui-snap-note-"));
	process.env.AEROTUI_SNAPSHOT_DIR = snapDir;
	setEditorVimMode(false);
	setInputMode(false);
	setStatusMessage(null);
});

afterEach(async () => {
	setup?.renderer.destroy?.();
	setup = undefined;
	closeDesignSnapshots();
	closeDesignCompare();
	setInputMode(false);
	setEditorVimMode(false);
	setStatusMessage(null);
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	delete process.env.AEROTUI_SNAPSHOT_DIR;
	await rm(snapDir, { recursive: true, force: true });
});

/** Seed a real git-versioned snapshot with a distinct name + note. */
async function seedSnapshot(
	designation: string,
	opts: { note?: string; now: number; parentId?: string } = { now: 0 },
): Promise<DesignSnapshot> {
	const outcome = await saveSnapshot(generateNACA4(designation), {
		note: opts.note,
		now: opts.now,
		parentId: opts.parentId,
		result: {
			alpha: 5,
			CL: 0.8,
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 0.5,
			Bot_Xtr: 1,
			source: "analytical",
		},
	});
	if (!outcome.ok) throw new Error(`seed save failed: ${outcome.reason}`);
	return outcome.snapshot!;
}

/** The sidecar of a seeded snapshot as persisted on disk. */
async function diskMeta(id: string): Promise<Record<string, unknown>> {
	return JSON.parse(
		await readFile(join(snapDir, `${id}.json`), "utf8"),
	) as Record<string, unknown>;
}

/**
 * Harness mirroring App's global key routing: Alt+V, Esc, the overlay guard
 * and the Ctrl+C handler run BEFORE the overlays' own guarded handlers
 * (registration order), exactly the ordering the note editor relies on.
 */
function GlobalHarness(props: {
	kind: "gallery" | "compare";
	onExit: () => void;
}) {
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
	return (
		<box width={120} height={40} flexDirection="column">
			{props.kind === "gallery" ? <SnapshotGallery /> : <DesignCompare />}
		</box>
	);
}

async function mount(kind: "gallery" | "compare", onExit: () => void = () => {}): Promise<void> {
	setup = await testRender(() => <GlobalHarness kind={kind} onExit={onExit} />, {
		...TUI_RENDER_OPTIONS,
		width: 120,
		height: 40,
	});
	await settle();
}

/** Flush the renderer and let focus timers + async fs land. */
async function settle(): Promise<void> {
	await setup?.flush();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await setup?.flush();
}

/** settle + enough time for the snapshot write queue's git commits to land. */
async function gitSettle(): Promise<void> {
	await settle();
	await new Promise((resolve) => setTimeout(resolve, 300));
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

/** Open the gallery, enter DETAIL on the first card, press `n`. */
async function openGalleryEditor(): Promise<void> {
	openDesignSnapshots();
	await settle();
	press("\r"); // carousel → detail
	await settle();
	press("n");
	await settle();
}

describe("SnapshotGallery note editing", () => {
	test("n opens the shared editor from DETAIL only, bound to the global vim flag", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { now: 1000 });
		await mount("gallery");
		openDesignSnapshots();
		await settle();
		expect(setup?.captureCharFrame()).toContain("NACA 2412");

		// n in the carousel does nothing.
		press("n");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[I]");
		expect(state.inputMode).toBe(false);

		// n in DETAIL opens the shared editor (VimInput mode indicator).
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).toContain("n edit note");
		press("n");
		await settle();
		expect(setup?.captureCharFrame()).toContain("[I]");
		expect(state.inputMode).toBe(true);

		type("abc");
		await setup?.flush();
		expect(setup?.captureCharFrame()).toContain("abc");

		// Esc reaches VimInput (insert → normal) and never closes the editor.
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
		expect(state.inputMode).toBe(false);
		expect((await diskMeta(snap.id)).note).toBeUndefined();
	});

	test("a multiline note saves via :wq and the gallery shows it immediately", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { now: 2000 });
		await mount("gallery");
		openDesignSnapshots();
		await settle();
		press("\r"); // detail
		await settle();
		press("n");
		await settle();

		type("line one");
		press("\r"); // newline in the note profile
		type("line two");
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await gitSettle();

		// Persisted + committed.
		expect(await diskMeta(snap.id)).toMatchObject({
			id: snap.id,
			name: "NACA 2412",
			note: "line one\nline two",
			savedAt: 2000,
		});

		// Detail: header shows the whitespace-normalized ONE-LINE summary; the
		// note body renders as separate rows.
		const detailLines = setup!.captureCharFrame().split("\n");
		const headerY = detailLines.findIndex((l) => l.includes("line one line two"));
		expect(headerY).toBeGreaterThan(-1);
		// Note rows are separate lines (the header holds BOTH words, so
		// excluding the other word isolates the body rows).
		const y1 = detailLines.findIndex((l) => l.includes("line one") && !l.includes("line two"));
		const y2 = detailLines.findIndex((l) => l.includes("line two") && !l.includes("line one"));
		expect(y1).toBeGreaterThan(-1);
		expect(y2).toBeGreaterThan(y1);

		// Carousel card: the note is still one normalized row (both words on
		// the same line, never a raw embedded newline).
		press("\x1b");
		await settle();
		const carouselLines = setup!.captureCharFrame().split("\n");
		const cardY = carouselLines.findIndex((l) => l.includes("line one"));
		expect(cardY).toBeGreaterThan(-1);
		expect(carouselLines[cardY]).toContain("line two");
	});

	test("a dirty :q refuses and stays open; :q! discards without saving", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { note: "keep me", now: 3000 });
		await mount("gallery");
		await openGalleryEditor();
		type(" extra");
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
		expect(setup?.captureCharFrame()).not.toContain("[N]");
		expect(await diskMeta(snap.id)).toMatchObject({ note: "keep me" });
	});

	test("text object editing (ci() works through the real editor", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { now: 4000 });
		await mount("gallery");
		await openGalleryEditor();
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
		press("\x13"); // Ctrl+S
		await gitSettle();

		expect(await diskMeta(snap.id)).toMatchObject({ note: "f(x)" });
		expect(state.statusMessage).toContain("Snapshot note saved");
	});

	test("an empty note clears on save with the Snapshot note cleared status", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { note: "to clear", now: 5000 });
		await mount("gallery");
		await openGalleryEditor();
		expect(setup?.captureCharFrame()).toContain("to clear");

		press("\x01"); // Ctrl+A: cursor to the start
		press("\x0b"); // Ctrl+K: delete to the end
		press("\x13"); // Ctrl+S: save the (empty) note -> clear
		await gitSettle();

		expect(await diskMeta(snap.id)).toMatchObject({ note: "" });
		expect(state.statusMessage).toContain("Snapshot note cleared");

		// Clean close; the detail no longer shows a note section.
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("to clear");
	});

	test("closing the editor restores inputMode; overlay close never implicitly saves", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { now: 6000 });
		await mount("gallery");
		await openGalleryEditor();
		expect(state.inputMode).toBe(true);

		// A clean :q (untouched draft) restores the global input mode.
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(state.inputMode).toBe(false);

		// Reopen the editor (still in DETAIL), type, then close the overlay
		// programmatically — the draft is dropped with no implicit save and
		// inputMode is restored.
		press("n");
		await settle();
		type("doomed again");
		expect(state.inputMode).toBe(true);
		closeDesignSnapshots();
		await settle();
		expect(state.inputMode).toBe(false);
		expect(setup?.captureCharFrame()).not.toContain("doomed");
		expect((await diskMeta(snap.id)).note).toBeUndefined();
	});

	test("a corrupt sidecar fails the save loudly and :wq does not close", async () => {
		setEditorVimMode(true);
		const snap = await seedSnapshot("2412", { now: 7000 });
		await mount("gallery");
		await openGalleryEditor();
		type("draft");
		press("\x13"); // Ctrl+S — succeeds first (baseline advances)
		await gitSettle();
		type(" more");
		// Corrupt the sidecar on disk while the editor is open.
		await writeFile(join(snapDir, `${snap.id}.json`), "{corrupt", "utf8");
		press("\x13"); // Ctrl+S — must fail loudly
		await settle();

		expect(state.statusMessage).toContain("Save failed");
		expect(setup?.captureCharFrame()).toContain("[I]"); // still open

		// Still dirty: :q refuses.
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
		expect(state.statusMessage).toContain("Save failed");

		// :q! recovers.
		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");
	});

	test("Ctrl+C while editing passes through the shared registry (no exit)", async () => {
		setEditorVimMode(true);
		let exits = 0;
		await seedSnapshot("2412", { now: 8000 });
		await mount("gallery", () => exits++);
		await openGalleryEditor();
		type("abc");
		press("\x03"); // Ctrl+C
		await setup?.flush();

		expect(exits).toBe(0);
		// The editor received the chord (insert -> normal) — the App-level
		// handler did not exit or swallow it.
		expect(setup?.captureCharFrame()).toContain("[N]");
	});

	test("the clickable note affordance in DETAIL opens the editor", async () => {
		setEditorVimMode(true);
		await seedSnapshot("2412", { note: "click me", now: 9000 });
		await mount("gallery");
		openDesignSnapshots();
		await settle();
		press("\r"); // detail
		await settle();

		const lines = setup!.captureCharFrame().split("\n");
		const y = lines.findIndex((line) => line.includes("[n] Edit note"));
		expect(y).toBeGreaterThan(-1);
		const x = lines[y]!.indexOf("[n] Edit note");
		await setup!.mockMouse.click(x + 1, y);
		await setup!.flush();
		await settle();

		expect(setup?.captureCharFrame()).toContain("[I]");
		expect(setup?.captureCharFrame()).toContain("click me");
	});
});

describe("DesignCompare note editing", () => {
	test("n edits the ACTIVE marker — B by default, A after Tab; the title shows the target", async () => {
		setEditorVimMode(true);
		await seedSnapshot("0012", { now: 1000 }); // newest -> B
		await seedSnapshot("2412", { now: 900 }); // -> A
		await seedSnapshot("4412", { now: 800 }); // unmarked
		await mount("compare");
		openDesignCompare();
		await settle();

		press("n");
		await settle();
		expect(setup?.captureCharFrame()).toContain("[I]");
		expect(setup?.captureCharFrame()).toContain("— B");
		expect(setup?.captureCharFrame()).toContain("NACA 0012");

		// :q closes cleanly (untouched draft == baseline).
		press("\x1b");
		press(":");
		press("q");
		press("\r");
		await settle();
		expect(setup?.captureCharFrame()).not.toContain("[N]");

		// Tab flips the active marker to A — n now targets A.
		press("\t");
		await settle();
		press("n");
		await settle();
		expect(setup?.captureCharFrame()).toContain("— A");
		expect(setup?.captureCharFrame()).toContain("NACA 2412");
		expect(setup?.captureCharFrame()).toContain("[I]");

		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
	});

	test("a saved note reloads Compare immediately without changing order or indices", async () => {
		setEditorVimMode(true);
		await seedSnapshot("0012", { note: "b old", now: 1000 }); // newest -> B
		await seedSnapshot("2412", { note: "a old", now: 900 }); // -> A
		await mount("compare");
		openDesignCompare();
		await settle();

		press("n"); // B (active default)
		await settle();
		type("b note");
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await gitSettle();

		const frame = setup!.captureCharFrame();
		// Headers show the fresh note, one-line, in the same A-then-B order.
		const header = frame.split("\n").find((l) => l.includes("A · NACA 2412"));
		expect(header).toBeDefined();
		expect(header).toContain("a old");
		expect(header).toContain("B · NACA 0012");
		expect(header).toContain("b note");
		// Timeline still newest-first: B before A.
		const timeline = frame.split("\n").find((l) => l.includes("newest"));
		expect(timeline).toContain("B");
		expect(timeline!.indexOf("B") < timeline!.indexOf("A")).toBe(true);
		// Compare still open; editor closed.
		expect(frame).not.toContain("[N]");
	});

	test("parent keys are blocked while the editor is open", async () => {
		setEditorVimMode(true);
		await seedSnapshot("0012", { now: 1000 });
		await seedSnapshot("2412", { now: 900 });
		await mount("compare");
		openDesignCompare();
		await settle();
		press("n");
		await settle();

		// h/l/tab/s/Enter all belong to the editor (typing/newline), never to
		// Compare's marker moves / swap / restore.
		press("h");
		press("l");
		press("\t");
		press("s");
		press("\r");
		await settle();

		expect(setup?.captureCharFrame()).toContain("[I]"); // still editing
		// Markers never moved: B still targets the newest snapshot.
		press("\x1b");
		press(":");
		press("q");
		press("!");
		press("\r");
		await settle();
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("A · NACA 2412");
		expect(frame).toContain("B · NACA 0012");
	});
});

describe("DesignCompare selection persistence", () => {
	/** Three seeds: 0012 newest, 2412, 4412 oldest. */
	async function seedTimeline(): Promise<void> {
		await seedSnapshot("0012", { now: 1000 });
		await seedSnapshot("2412", { now: 900 });
		await seedSnapshot("4412", { now: 800 });
	}

	/** Open the note editor on the ACTIVE marker and save `note` via :wq. */
	async function saveNoteOnActive(note: string): Promise<void> {
		press("n");
		await settle();
		type(note);
		press("\x1b");
		press(":");
		press("w");
		press("q");
		press("\r");
		await gitSettle();
	}

	test("moved A/B survive a note save on A — no selection reset on reload", async () => {
		setEditorVimMode(true);
		await seedTimeline();
		await mount("compare");
		openDesignCompare();
		await settle();

		// B (active) 0012 → 2412 → 4412; A stays on 2412.
		press("h");
		press("h");
		await settle();
		press("\t"); // active → A
		await settle();
		expect(setup?.captureCharFrame()).toContain("B · NACA 4412");
		expect(setup?.captureCharFrame()).toContain("A · NACA 2412");

		// Saving a note on A re-lists the store — the moved markers must survive.
		await saveNoteOnActive("a note");
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("B · NACA 4412");
		expect(frame).toContain("A · NACA 2412");
	});

	test("moved markers survive a note save on B (the default active marker)", async () => {
		setEditorVimMode(true);
		await seedTimeline();
		await mount("compare");
		openDesignCompare();
		await settle();

		press("h");
		press("h");
		await settle(); // B → 4412
		await saveNoteOnActive("b note");
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("B · NACA 4412");
		expect(frame).toContain("A · NACA 2412");
	});

	test("a seeded selection applies once and survives a note reload", async () => {
		setEditorVimMode(true);
		const parent = await seedSnapshot("0012", { now: 1000 });
		const seed = await seedSnapshot("2412", { now: 900, parentId: parent.id });
		await seedSnapshot("4412", { now: 800 });
		await mount("compare");

		// "c" from the gallery: B = the seeded snapshot, A = its parent.
		openDesignCompare(seed.id);
		await settle();
		expect(setup?.captureCharFrame()).toContain("B · NACA 2412");
		expect(setup?.captureCharFrame()).toContain("A · NACA 0012");

		// A note save re-lists — the seeded selection survives and is NOT
		// re-resolved from defaults.
		await saveNoteOnActive("seed note");
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("B · NACA 2412");
		expect(frame).toContain("A · NACA 0012");
	});

	test("deleting the B snapshot falls back deterministically and keeps A/B distinct", async () => {
		setEditorVimMode(true);
		const bSnap = await seedSnapshot("0012", { now: 1000 });
		await seedSnapshot("2412", { now: 900 });
		await seedSnapshot("4412", { now: 800 });
		await mount("compare");
		openDesignCompare();
		await settle();
		expect(setup?.captureCharFrame()).toContain("B · NACA 0012");
		expect(setup?.captureCharFrame()).toContain("A · NACA 2412");

		// Delete B from the store; a note save on A triggers the re-list.
		expect(await deleteSnapshot(bSnap.id)).toBe(true);
		press("\t"); // active → A
		await settle();
		await saveNoteOnActive("x");

		const frame = setup!.captureCharFrame();
		// B fell back to the NEW newest (2412); A cannot stay on B, so it takes
		// the older neighbour (4412) — distinct and deterministic.
		expect(frame).toContain("B · NACA 2412");
		expect(frame).toContain("A · NACA 4412");
	});

	test("closing and reopening resets to open defaults when no seed applies", async () => {
		await seedTimeline();
		await mount("compare");
		openDesignCompare();
		await settle();

		// Move the markers away from the defaults.
		press("h");
		press("h");
		await settle(); // B → 4412
		press("\t");
		await settle();

		closeDesignCompare();
		await settle();
		openDesignCompare(); // genuine closed→open transition, no seed
		await settle();

		const frame = setup!.captureCharFrame();
		expect(frame).toContain("B · NACA 0012");
		expect(frame).toContain("A · NACA 2412");
	});
});
