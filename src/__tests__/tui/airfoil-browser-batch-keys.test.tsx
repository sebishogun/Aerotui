/**
 * Batch-mode key ownership for the airfoil browser — the F3 regression.
 *
 * Every global `useKeyboard` listener runs for the same key, so in batch mode
 * the App's 'a' (quick analysis) and 'p' (polar) handlers used to fire ALONGSIDE
 * the browser's own handlers. The browser owns those keys in batch mode ('a' =
 * select all, Shift+P = batch polar); this harness mirrors App's routing with
 * the real predicate and drives the REAL browser, asserting each key fires its
 * one owner exactly once.
 */

import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { resetAirfoilDatabase } from "../../../tests/golden/renderFrame";
import { generateNACA4 } from "../../core/airfoil";
import { AirfoilBrowser } from "../../tui/components/AirfoilBrowser";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	batchState,
	getBatchSelectionCount,
	selectAirfoil,
	setFocusedPanel,
	setStatusMessage,
	shouldRunAirfoilActionKey,
	state,
	toggleBatchMode,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setStatusMessage(null);
	selectAirfoil(null);
	if (batchState.batchMode) toggleBatchMode();
});

/** Mirrors App's routing for the keys under test — the predicate is the same
 *  exported decision App uses, so this pins the real wiring. */
function RoutingHarness(props: { onQuick: () => void; onPolar: () => void; onCommandMode: () => void }) {
	useKeyboard((key) => {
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
	return <AirfoilBrowser />;
}

async function renderInBatchMode(batchMode: boolean): Promise<void> {
	await resetAirfoilDatabase();
	if (batchState.batchMode !== batchMode) toggleBatchMode();
	setFocusedPanel("browser");
	setup = await testRender(() => (
		<RoutingHarness onQuick={onQuick} onPolar={onPolar} onCommandMode={onCommandMode} />
	), { ...TUI_RENDER_OPTIONS, width: 120, height: 40 });
	await setup.flush();
}

let onQuick: () => void = () => {};
let onPolar: () => void = () => {};
let onCommandMode: () => void = () => {};

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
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