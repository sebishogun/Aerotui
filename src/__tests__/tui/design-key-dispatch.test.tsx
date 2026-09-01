/**
 * Design tab key dispatch — Section-8 F2.
 *
 * When the Results panel is ENGAGED, `a` and Shift+S must have exactly ONE
 * handler:
 *   - `a` performs only the Results action (open the modified airfoil in the
 *     Analysis tab). It must NOT also run the in-place analysis + auto-snapshot
 *     that the any-panel shortcut fires — before the fix one keypress ran the
 *     analysis, wrote a snapshot AND switched tabs together.
 *   - Shift+S writes exactly ONE intended snapshot (the snapshot shortcut).
 *     It must NOT also hit the Actions panel's plain-`s` save-version handler
 *     (which used to write a SECOND snapshot and reset the design state).
 * When the Results panel is NOT engaged, the in-place `a` and the Shift+S
 * snapshot shortcut keep their existing behavior.
 *
 * Shift-variants are accounted for in BOTH spellings terminals deliver them:
 * `{name: "s", shift: true}` (kitty/raw) and `{name: "S"}` (uppercase name,
 * no flag) — see the isShiftedKey unit tests below.
 *
 * The harness mounts the REAL DesignTab (all three panels) and drives real
 * keys through the renderer; analyses run on the pure-TS analytical engine
 * (set via the store) and snapshots land in an isolated temp git repo
 * (AEROTUI_SNAPSHOT_DIR), so "analysis ran", "navigated" and "saved" are
 * counted by their real side effects: status messages, activeTab, and the
 * number of .json snapshot sidecars on disk (one per save commit).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { parseKeypress, type ParsedKey } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { DesignTab } from "../../tui/tabs/DesignTab";
import { isShiftedKey } from "../../tui/tabs/design-helpers";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	deselectPanel,
	selectAirfoil,
	selectFocusedPanel,
	setActiveTab,
	setDesignLineageHead,
	setEngine,
	setFocusedPanel,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;
let snapDir: string;

// =============================================================================
// Harness — the REAL DesignTab, all three panels mounted
// =============================================================================

function DesignHarness() {
	const panels = DesignTab();
	return (
		<box width={120} height={40} flexDirection="row">
			<box flexDirection="column" width={40} height={40}>
				{panels.browser}
			</box>
			<box flexDirection="column" width={40} height={40}>
				{panels.main}
			</box>
			<box flexDirection="column" width={40} height={40}>
				{panels.results}
			</box>
		</box>
	);
}

async function mount(): Promise<void> {
	setup = await testRender(() => <DesignHarness />, {
		...TUI_RENDER_OPTIONS,
		width: 120,
		height: 40,
	});
	await settle();
}

/** Flush the renderer, then wait long enough for a buggy async analysis +
 *  auto-snapshot (git init + commit) to LAND before counting side effects. */
async function settle(): Promise<void> {
	await setup?.flush();
	await new Promise((resolve) => setTimeout(resolve, 150));
	await setup?.flush();
}

async function waitFor(label: string, predicate: (frame: string) => boolean, timeoutMs = 10_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let frame = "";
	while (Date.now() <= deadline) {
		await setup?.flush();
		frame = setup?.captureCharFrame() ?? "";
		if (predicate(frame)) return;
		await Bun.sleep(25);
	}
	throw new Error(
		`timed out waiting for ${label}; snapshots=${snapshotCount()} activeTab=${state.activeTab} status=${JSON.stringify(state.statusMessage)}\n${frame}`,
	);
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) {
		throw new Error(`OpenTUI did not parse key sequence ${JSON.stringify(sequence)}`);
	}
	setup?.renderer.keyInput.processParsedKey(key);
}

/** A raw parsed key with an UPPERCASE name and no shift flag — the spelling
 *  some terminals use for shifted chords (name "S"/"A" instead of
 *  `{name: "s", shift: true}`). */
function pressUppercaseName(name: string): void {
	const key: ParsedKey = {
		name,
		ctrl: false,
		meta: false,
		shift: false,
		option: false,
		sequence: name,
		number: false,
		raw: name,
		eventType: "press",
		source: "raw",
	};
	setup?.renderer.keyInput.processParsedKey(key);
}

/** Snapshots committed to the isolated repo (one .json sidecar per save). */
function snapshotCount(): number {
	return readdirSync(snapDir).filter((f) => f.endsWith(".json")).length;
}

/** Engage the Results panel (free-nav → focused → locked). */
function engageResults(): void {
	setFocusedPanel("results");
	selectFocusedPanel();
}

/**
 * Drive a real modification through the keyboard: engage the browser → Enter
 * (edit mode) → l (thickness slider up → modified airfoil) → Esc (exit edit).
 * After this the design has pending changes but is back in modify mode.
 */
async function makeModification(): Promise<void> {
	setFocusedPanel("browser");
	selectFocusedPanel();
	press("\r");
	await setup?.flush();
	press("l");
	await setup?.flush();
	press("\x1b");
	await settle();
	await waitFor("pending design changes", (frame) => frame.includes("Unsaved changes"));
}

// Graphics-protocol env vars — the Design preview defaults to the kitty/sixel
// image mode when the CI shell reports them, which makes the test terminal emit
// raw image escapes. Force the text fallback for the whole suite.
const GRAPHICS_ENV_VARS = [
	"KITTY_WINDOW_ID",
	"TERM_PROGRAM",
	"WT_SESSION",
	"ITERM_SESSION_ID",
	"KONSOLE_VERSION",
] as const;
const savedTerm = process.env.TERM;

beforeEach(() => {
	snapDir = mkdtempSync(join(tmpdir(), "aerotui-design-keys-"));
	process.env.AEROTUI_SNAPSHOT_DIR = snapDir;
	process.env.TERM = "linux";
	for (const v of GRAPHICS_ENV_VARS) delete process.env[v];
	setEngine("analytical");
	setStatusMessage(null);
	selectAirfoil(generateNACA4("2412"));
	setActiveTab("design");
	setFocusedPanel("browser");
	deselectPanel();
	setDesignLineageHead("NACA 2412", null);
	setDesignLineageHead("NACA 0012", null);
});

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setStatusMessage(null);
	delete process.env.AEROTUI_SNAPSHOT_DIR;
	if (savedTerm === undefined) delete process.env.TERM;
	else process.env.TERM = savedTerm;
	for (const v of GRAPHICS_ENV_VARS) delete process.env[v];
	rmSync(snapDir, { recursive: true, force: true });
});

// =============================================================================
// isShiftedKey — name/shift/sequence variant accounting
// =============================================================================

describe("isShiftedKey (key.name/shift variants)", () => {
	test("the shift flag marks a chord as shifted", () => {
		expect(isShiftedKey({ name: "s", shift: true })).toBe(true);
		expect(isShiftedKey({ name: "a", shift: true })).toBe(true);
		expect(isShiftedKey({ name: "d", shift: true })).toBe(true);
	});

	test("an uppercase NAME marks a shifted chord even without the flag", () => {
		expect(isShiftedKey({ name: "S", shift: false })).toBe(true);
		expect(isShiftedKey({ name: "A", shift: false })).toBe(true);
		expect(isShiftedKey({ name: "D", shift: false })).toBe(true);
	});

	test("plain lowercase keys are never shifted", () => {
		expect(isShiftedKey({ name: "s", shift: false })).toBe(false);
		expect(isShiftedKey({ name: "a" })).toBe(false);
		expect(isShiftedKey({ name: "d" })).toBe(false);
		expect(isShiftedKey({ name: "return" })).toBe(false);
		expect(isShiftedKey({ name: "escape" })).toBe(false);
	});

	test("multi-char names (arrow/tab) are never treated as shifted chords", () => {
		expect(isShiftedKey({ name: "tab", shift: false })).toBe(false);
		expect(isShiftedKey({ name: "up", shift: false })).toBe(false);
	});
});

// =============================================================================
// Rendered key dispatch — Results panel ENGAGED
// =============================================================================

describe("DesignTab `a` with the Results panel engaged", () => {
	test("performs ONLY the Results action — no in-place analysis, no snapshot, no double navigation", async () => {
		await mount();
		await makeModification();
		expect(setup!.captureCharFrame()).toContain("Unsaved changes");
		engageResults();
		await setup?.flush();

		press("a");
		await waitFor(
			"analysis-tab navigation",
			() => state.activeTab === "analysis" && state.statusMessage === "Switched to Analysis tab",
		);
		await settle();

		// The Results action: open the modified airfoil in the Analysis tab.
		expect(state.activeTab).toBe("analysis");
		expect(state.statusMessage).toBe("Switched to Analysis tab");
		// The in-place analyze + auto-snapshot must NOT have fired alongside it —
		// an async analysis + git save would land within settle().
		expect(snapshotCount()).toBe(0);
	}, 15_000);

	test("Shift+A (the shift variant of `a`) navigates once and never analyzes in place", async () => {
		await mount();
		await makeModification();
		engageResults();
		await setup?.flush();

		press("A");
		await waitFor("Shift+A navigation", () => state.activeTab === "analysis");
		await settle();

		expect(state.activeTab).toBe("analysis");
		expect(snapshotCount()).toBe(0);
	}, 15_000);

	test("an uppercase-name Shift+A event (name \"A\", no flag) navigates once and never analyzes in place", async () => {
		await mount();
		await makeModification();
		engageResults();
		await setup?.flush();

		pressUppercaseName("A");
		await waitFor("uppercase Shift+A navigation", () => state.activeTab === "analysis");
		await settle();

		expect(state.activeTab).toBe("analysis");
		expect(snapshotCount()).toBe(0);
	}, 15_000);
});

describe("DesignTab Shift+S with the Results panel engaged", () => {
	test("writes exactly ONE snapshot — the Actions panel save-version must not fire too", async () => {
		await mount();
		await makeModification();
		engageResults();
		await setup?.flush();

		press("S");
		await waitFor(
			"snapshot save",
			(frame) => snapshotCount() === 1 && state.statusMessage?.includes("Snapshot saved") === true && frame.includes("Unsaved changes"),
		);
		await settle();

		expect(snapshotCount()).toBe(1);
		expect(state.activeTab).toBe("design");
		expect(state.statusMessage).toContain("Snapshot saved");
		// The Actions-panel `s` (save version) resets the design state — it must
		// not have run, so the pending changes survive the snapshot.
		expect(setup!.captureCharFrame()).toContain("Unsaved changes");
	}, 15_000);

	test("an uppercase-name Shift+S event (name \"S\", no flag) still writes exactly one snapshot", async () => {
		await mount();
		await makeModification();
		engageResults();
		await setup?.flush();

		pressUppercaseName("S");
		await waitFor(
			"uppercase snapshot save",
			(frame) => snapshotCount() === 1 && state.statusMessage?.includes("Snapshot saved") === true && frame.includes("Unsaved changes"),
		);
		await settle();

		expect(snapshotCount()).toBe(1);
		expect(state.statusMessage).toContain("Snapshot saved");
		expect(setup!.captureCharFrame()).toContain("Unsaved changes");
	}, 15_000);

	test("plain `s` keeps the Actions-panel save-version: one save, state reset, no tab switch", async () => {
		await mount();
		await makeModification();
		engageResults();
		await setup?.flush();

		press("s");
		await waitFor(
			"saved design version",
			(frame) => snapshotCount() === 1 && state.statusMessage?.includes("Saved") === true && !frame.includes("Unsaved changes"),
		);

		expect(snapshotCount()).toBe(1);
		expect(state.activeTab).toBe("design");
		expect(state.statusMessage).toContain("Saved");
		expect(setup!.captureCharFrame()).not.toContain("Unsaved changes");
	}, 15_000);
});

// =============================================================================
// Rendered key dispatch — Results panel NOT engaged
// =============================================================================

describe("DesignTab `a` with the Results panel NOT engaged", () => {
	test("keeps the in-place analyze + auto-snapshot on the design tab", async () => {
		await mount();
		await makeModification();
		// Browser still engaged (makeModification never leaves it).
		expect(state.activeTab).toBe("design");

		press("a");
		await waitFor(
			"in-place analysis snapshot",
			() => snapshotCount() === 1 && state.statusMessage?.includes("Design analysis") === true,
		);

		// In-place analysis ran (status) and auto-versioned the modified
		// geometry (one snapshot), and did NOT leave the tab.
		expect(state.activeTab).toBe("design");
		expect(snapshotCount()).toBe(1);
		expect(state.statusMessage).toContain("Design analysis");
	}, 15_000);
});

describe("DesignTab Shift+S with the Results panel NOT engaged", () => {
	test("keeps the plain snapshot shortcut — exactly one snapshot, no analysis", async () => {
		await mount();
		await makeModification();

		press("S");
		await waitFor(
			"unengaged snapshot save",
			(frame) => snapshotCount() === 1 && state.statusMessage?.includes("Snapshot saved") === true && frame.includes("Unsaved changes"),
		);

		expect(snapshotCount()).toBe(1);
		expect(state.activeTab).toBe("design");
		expect(state.statusMessage).toContain("Snapshot saved");
		expect(setup!.captureCharFrame()).toContain("Unsaved changes");
	}, 15_000);
});
