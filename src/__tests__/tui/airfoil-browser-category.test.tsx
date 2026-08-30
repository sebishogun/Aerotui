/**
 * Category cycling in the real browser — the F4 regression.
 *
 * The old `c` handler named the status from `categoryIndex() + 1` AFTER
 * `setCategoryIndex(...)`, so the message announced the category that would be
 * applied on the NEXT press. From "all", the first `c` applied "symmetric" but
 * reported "General Aviation". These tests drive the real component and assert
 * the status always names the category just applied (including wrap-around).
 */

import { afterEach, describe, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { resetAirfoilDatabase } from "../../../tests/golden/renderFrame";
import { AirfoilBrowser } from "../../tui/components/AirfoilBrowser";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import { batchState, closeChatHelp, closeChatSearch, closeGlobalSearch, closeHelp, closeLearn, closeModelPalette, closeSettings, closeTutorialList, setActiveTab, setFocusedPanel, setInputMode, setStatusMessage, state, toggleBatchMode } from "../../tui/stores/appStore";
import { BROWSER_CATEGORIES, categoryName } from "../../tui/utils/airfoil-category-cycle";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setStatusMessage(null);
	resetBrowserStoreState();
});

function resetBrowserStoreState(): void {
	closeChatHelp();
	closeChatSearch();
	closeGlobalSearch();
	closeHelp();
	closeLearn();
	closeModelPalette();
	closeSettings();
	closeTutorialList();
	setInputMode(false);
	setFocusedPanel("browser");
	setActiveTab("airfoils");
	if (batchState.batchMode) toggleBatchMode();
}

async function renderBrowser(): Promise<void> {
	await resetAirfoilDatabase();
	resetBrowserStoreState();
	setup = await testRender(() => <AirfoilBrowser />, { ...TUI_RENDER_OPTIONS, width: 120, height: 40 });
	await setup.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

// Shift+C over the kitty protocol arrives as name "C" — the browser's reverse
// cycle branch (`case "C"`). Legacy terminals send name "c" + shift, which the
// `c` case's `if (key.shift) break` guard keeps out of the forward cycle.
const SHIFT_C = "\x1b[67;2u"; // kitty CSI-u: 'C' (code 67) with shift modifier 2

describe("airfoil browser category cycling", () => {
	test("'c' reports the category it just applied, not the next one", async () => {
		await renderBrowser();
		setStatusMessage(null);

		press("c");
		expect(state.statusMessage).toBe("Category: Symmetric"); // applied = symmetric

		press("c");
		expect(state.statusMessage).toBe("Category: General Aviation");
	});

	test("cycling wraps around and reports 'All' back at the start", async () => {
		await renderBrowser();
		// BROWSER_CATEGORIES.length presses from "all": the (N-1)th lands on the
		// last category ("Historic"), the Nth wraps back to "All".
		const last = categoryName(BROWSER_CATEGORIES[BROWSER_CATEGORIES.length - 1]);
		for (let i = 1; i < BROWSER_CATEGORIES.length; i++) press("c");
		expect(state.statusMessage).toBe(`Category: ${last}`);
		press("c");
		expect(state.statusMessage).toBe("Category: All");
	});

	test("Shift+C (reverse cycle) reports the category it just applied", async () => {
		await renderBrowser();
		press("c"); // -> symmetric
		setStatusMessage(null);

		press(SHIFT_C); // back to all

		expect(state.statusMessage).toBe("Category: All");
	});
});