/**
 * SettingsOverlay Escape dispatch — Section-8 F7.
 *
 * Esc while editing a numeric field must cancel ONLY the edit (Settings stays
 * open); the NEXT Esc closes the overlay. The overlay's edit state is mirrored
 * in an authoritative store flag (settingsEditingOpen) so the global interrupt
 * router (App's first-registered handler) defers Esc to the overlay instead of
 * closing over the edit. These tests dispatch REAL keys through the OpenTUI
 * pipeline (testRender + processParsedKey) with App's registration order:
 * global router first, then the overlay's guarded handler.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { SettingsOverlay } from "../../tui/components/SettingsOverlay";
import {
	closeSettings,
	openSettings,
	state,
} from "../../tui/stores/appStore";
import { handleGlobalEscapeKey } from "../../tui/global-interrupt-keys";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	closeSettings();
});

function SettingsHarness() {
	// Mirror App's registration order: the global interrupt router registers
	// first (App mounts before the overlay) and sees every key.
	useKeyboard((key) => {
		if (handleGlobalEscapeKey(key)) return;
	});
	return <SettingsOverlay />;
}

function press(name: string, sequence: string): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence,
		raw: sequence,
		ctrl: false,
		meta: false,
		shift: false,
		option: false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

const pressEscape = (): void => press("escape", "\x1b");
const pressI = (): void => press("i", "i");

describe("SettingsOverlay Escape dispatch (Section-8 F7)", () => {
	test("Esc while editing a numeric field cancels only the edit; the next Esc closes", async () => {
		setup = await testRender(() => <SettingsHarness />, {
			width: 120,
			height: 40,
		});
		await setup.flush();

		openSettings();
		await setup.flush();
		expect(state.settingsOpen).toBe(true);

		// `i` on the Reynolds section starts the numeric edit.
		pressI();
		await setup.flush();
		expect(state.settingsEditingOpen).toBe(true);

		// First Esc: the overlay cancels the edit, Settings stays open.
		pressEscape();
		await setup.flush();
		expect(state.settingsOpen).toBe(true);
		expect(state.settingsEditingOpen).toBe(false);

		// Second Esc: no edit active — the overlay closes.
		pressEscape();
		await setup.flush();
		expect(state.settingsOpen).toBe(false);
	});

	test("Esc with no edit active closes settings immediately", async () => {
		setup = await testRender(() => <SettingsHarness />, {
			width: 120,
			height: 40,
		});
		await setup.flush();

		openSettings();
		await setup.flush();
		expect(state.settingsOpen).toBe(true);

		pressEscape();
		await setup.flush();
		expect(state.settingsOpen).toBe(false);
		expect(state.settingsEditingOpen).toBe(false);
	});
});