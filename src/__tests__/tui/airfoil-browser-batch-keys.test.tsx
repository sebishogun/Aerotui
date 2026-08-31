/**
 * Batch-mode key ownership for the airfoil browser — the F3 regression.
 *
 * Every global `useKeyboard` listener runs for the same key, so in batch mode
 * the App's 'a' (quick analysis) and 'p' (polar) handlers used to fire ALONGSIDE
 * the browser's own handlers. The browser owns those keys in batch mode ('a' =
 * select all, Shift+P = batch polar); this harness mirrors App's routing with
 * the real predicate and drives the REAL browser, asserting each key fires its
 * one owner exactly once.
 *
 * Shift+P receiving side: the standard OpenTUI parse of Shift+P is
 * { name: "p", shift: true } — the browser's old `case "P"` never fired for it,
 * so the batch run was dead on real terminals. These tests drive the batch
 * path using dependency injection (passing a counting batch runner to
 * AirfoilBrowser — no XFOIL process ever spawns) and prove the standard parse
 * runs the batch exactly once while plain p and the App-side single polar never
 * fire.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import type { Airfoil } from "../../core/types";
import { handleAnalysisGraphicsChord } from "../../tui/analysis-graphics-keys";
import { AirfoilBrowser } from "../../tui/components/AirfoilBrowser";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import * as store from "../../tui/stores/appStore";
import { resetAirfoilDatabase } from "../../../tests/golden/renderFrame";

const {
	batchState,
	getBatchSelectionCount,
	isAutoSaveEnabled,
	selectAirfoil,
	setAutoSavePolars,
	setFocusedPanel,
	setStatusMessage,
	shouldRunAirfoilActionKey,
	state,
	toggleBatchMode,
} = store;

type BatchRunnerMode = "injected" | "production-default";

let batchRuns = 0;

function countingBatchRunner(airfoils: Airfoil[]): void {
	batchRuns++;
	const addedToComparison = Math.max(0, airfoils.length - 1);
	setStatusMessage(
		`Batch complete: ${airfoils.length} polars generated, ${addedToComparison} added to comparison`,
	);
}

let setup: TestRendererSetup | undefined;
let initialAutoSave = isAutoSaveEnabled();

beforeEach(() => {
	initialAutoSave = isAutoSaveEnabled();
});

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	store.setStatusMessage(null);
	store.selectAirfoil(null);
	store.setCurrentPolar(null);
	store.clearComparisonPolars();
	store.resetAnalysisSettings();
	store.setActiveTab("airfoils");
	if (batchState.batchMode) toggleBatchMode();
	store.clearBatchSelection();
	setAutoSavePolars(initialAutoSave);
	batchRuns = 0;
});

/** Mirrors App's routing for the keys under test — the real graphics chord
 *  runs FIRST (single-owner contract), then the single-airfoil predicate.
 *  Both global listeners (this harness and the browser) see every key, so the
 *  chord must return false before the batch reaches the browser. */
function RoutingHarness(props: {
	onQuick: () => void;
	onPolar: () => void;
	onCommandMode: () => void;
	onNativePolar: () => void;
	runnerMode: BatchRunnerMode;
}) {
	useKeyboard((key) => {
		if (
			handleAnalysisGraphicsChord(key, {
				fetchBoundaryLayerData: () => {},
				showCpPlot: async () => ({ isRunning: () => true }),
				showPolarPlot: async () => {
					props.onNativePolar();
					return { isRunning: () => true };
				},
				setStatusMessage,
			})
		) {
			return;
		}
		if (key.name === "a" && shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
			props.onQuick();
		}
		if (key.name === "p") {
			if (key.ctrl) {
				props.onCommandMode();
			} else if (shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
				props.onPolar();
			}
		}
	});
	return props.runnerMode === "injected"
		? <AirfoilBrowser runBatchPolar={countingBatchRunner} />
		: <AirfoilBrowser />;
}

async function renderInBatchMode(
	batchMode: boolean,
	runnerMode: BatchRunnerMode = "injected",
): Promise<void> {
	await resetAirfoilDatabase();
	// Batch runs from the Airfoils tab; a completed batch (or any prior test)
	// may have left activeTab elsewhere, so pin it for tab isolation.
	store.setActiveTab("airfoils");
	if (batchState.batchMode !== batchMode) toggleBatchMode();
	setFocusedPanel("browser");
	setup = await testRender(() => (
		<RoutingHarness
			onQuick={onQuick}
			onPolar={onPolar}
			onCommandMode={onCommandMode}
			onNativePolar={onNativePolar}
			runnerMode={runnerMode}
		/>
	), { ...TUI_RENDER_OPTIONS, width: 120, height: 40 });
	await setup.flush();
}

let onQuick: () => void = () => {};
let onPolar: () => void = () => {};
let onCommandMode: () => void = () => {};
let onNativePolar: () => void = () => {};

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

/** Send a hand-built parsed key (uppercase-name variant some terminals emit). */
function pressParsedKey(name: string, shift: boolean): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence: name,
		raw: name,
		ctrl: false,
		meta: false,
		shift,
		option: false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

/** Batch mode on, exactly ONE airfoil selected. */
async function renderWithOneBatchSelection(
	runnerMode: BatchRunnerMode = "injected",
): Promise<void> {
	await renderInBatchMode(true, runnerMode);
	press(" "); // toggle-select the highlighted first item
	await setup?.flush();
	expect(getBatchSelectionCount()).toBe(1);
}

/** runBatchPolarAnalysis is fire-and-forget with a few real async hops before
 *  the per-airfoil loop — poll until the condition holds instead of guessing
 *  the drain depth. Bounded: throws after 2s. */
async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!cond()) {
		if (Date.now() > deadline) throw new Error("waitFor: condition never held");
		await new Promise((r) => setTimeout(r, 5));
	}
}

async function pressAndCompleteBatch(): Promise<void> {
	await waitFor(() => batchRuns === 1);
	expect(batchRuns).toBe(1);
	await waitFor(() => (state.statusMessage ?? "").includes("Batch complete"));
}

test("batch mode: 'a' selects all exactly once and never starts a quick analysis", async () => {
	let quick = 0;
	onQuick = () => quick++;
	await renderInBatchMode(true);

	press("a");
	await setup?.flush();

	expect(quick).toBe(0); // App's quick-analysis handler did not fire
	// Select-all ran exactly once: a second toggle-pass would have deselected
	// everything, so a full-list selection count proves single dispatch.
	expect(getBatchSelectionCount()).toBeGreaterThan(0);
});

test("batch mode: 'p' never starts a single-airfoil polar (Shift+P owns the batch)", async () => {
	let polar = 0;
	onPolar = () => polar++;
	await renderInBatchMode(true);

	press("p");
	await setup?.flush();

	expect(polar).toBe(0);
	expect(getBatchSelectionCount()).toBe(0); // 'p' must not select anything either
});

test("batch mode: Ctrl+P still opens the command palette (global chord, not batch's)", async () => {
	let command = 0;
	onCommandMode = () => command++;
	await renderInBatchMode(true);

	press("\u0010"); // Ctrl+P
	await setup?.flush();

	expect(command).toBe(1);
});

test("normal mode: 'a' runs exactly one quick analysis and selects nothing", async () => {
	let quick = 0;
	onQuick = () => quick++;
	await renderInBatchMode(false);
	selectAirfoil(generateNACA4("0012"));

	press("a");
	await setup?.flush();

	expect(quick).toBe(1);
	expect(getBatchSelectionCount()).toBe(0);
});

test("normal mode: 'p' runs exactly one polar", async () => {
	let polar = 0;
	onPolar = () => polar++;
	await renderInBatchMode(false);
	selectAirfoil(generateNACA4("0012"));

	press("p");
	await setup?.flush();

	expect(polar).toBe(1);
});

test("batch mode: standard Shift+P ({name:'p',shift:true}) runs exactly one batch and never a single polar", async () => {
	let polar = 0;
	let nativePolar = 0;
	onPolar = () => polar++;
	onNativePolar = () => nativePolar++;
	await renderWithOneBatchSelection();
	selectAirfoil(generateNACA4("2412")); // the chord only acts with a selection

	press("P"); // standard parse → { name: "p", shift: true }
	await pressAndCompleteBatch();

	// One batch run over one selection = exactly one batch dispatch.
	expect(batchRuns).toBe(1);
	expect(polar).toBe(0); // App's single-airfoil polar never fired
	expect(nativePolar).toBe(0); // the graphics chord never opened a native polar
	expect(state.statusMessage).toContain("Batch complete: 1 polars generated");
});

test("batch mode: browser focused but unengaged with a selected airfoil — ONE batch, zero native polars", async () => {
	// The reviewer blocker: AirfoilBrowser gates on focusedPanel === "browser",
	// NOT on engagement, so the graphics chord must defer on focus too — or the
	// same Shift+P would run the batch AND open a native polar.
	let polar = 0;
	let nativePolar = 0;
	onPolar = () => polar++;
	onNativePolar = () => nativePolar++;
	await renderWithOneBatchSelection();
	selectAirfoil(generateNACA4("2412"));
	expect(state.selectedPanel).toBeNull(); // focused, deliberately unengaged

	press("P"); // standard parse
	await pressAndCompleteBatch();

	expect(batchRuns).toBe(1);
	expect(nativePolar).toBe(0);
	expect(polar).toBe(0);
	expect(state.statusMessage).toContain("Batch complete: 1 polars generated");
});

test("batch mode: uppercase-name Shift+P ({name:'P',shift:true}) compatibility also runs the batch", async () => {
	let polar = 0;
	onPolar = () => polar++;
	await renderWithOneBatchSelection();

	pressParsedKey("P", true); // some terminals report the shifted letter's name
	await pressAndCompleteBatch();

	expect(batchRuns).toBe(1);
	expect(polar).toBe(0);
	expect(state.statusMessage).toContain("Batch complete: 1 polars generated");
});

test("batch mode: plain p never runs the batch (shift required)", async () => {
	let polar = 0;
	onPolar = () => polar++;
	await renderWithOneBatchSelection();

	press("p"); // no shift
	// Give any (wrongly) started batch time to construct its wrapper.
	await new Promise((r) => setTimeout(r, 50));
	await setup?.flush();

	expect(batchRuns).toBe(0);
	expect(polar).toBe(0);
	expect(getBatchSelectionCount()).toBe(1); // selection untouched
	expect(state.loading).toBe(false);
});

test("batch mode: default wiring (no injected runner) invokes real store runBatchPolarAnalysis with analytical engine", async () => {
	let polar = 0;
	let nativePolar = 0;
	onPolar = () => polar++;
	onNativePolar = () => nativePolar++;

	const previousAutoSave = isAutoSaveEnabled();
	setAutoSavePolars(false);
	try {
		store.setAnalysisSetting("engine", "analytical");
		await renderWithOneBatchSelection("production-default");

		press("P"); // standard parse → { name: "p", shift: true }
		await waitFor(() => (state.statusMessage ?? "").includes("Batch complete: 1 polars generated"));

		// Real store batch run over one selection:
		// - Injected counting runner was not used (batchRuns === 0)
		// - Real store analytical polar generated and stored in currentPolar
		// - App-side polar handlers never fired (polar === 0, nativePolar === 0)
		// - State transitioned to analysis tab and exited batch mode
		expect(batchRuns).toBe(0);
		expect(polar).toBe(0);
		expect(nativePolar).toBe(0);
		expect(state.currentPolar).not.toBeNull();
		expect(state.currentPolar?.source).toBe("analytical");
		expect(state.currentPolar?.airfoil.id).toBeDefined();
		expect(state.activeTab).toBe("analysis");
		expect(state.loading).toBe(false);
		expect(batchState.batchMode).toBe(false);
	} finally {
		setAutoSavePolars(previousAutoSave);
	}
});
