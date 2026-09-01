/**
 * Vault load/export ordering — the REAL VaultTab flow: `Enter` from the
 * engaged actions panel loads the selected polar into analysis, `e` opens the
 * export overlay. Both MUST publish the stored polar AFTER selectAirfoil():
 * selectAirfoil's documented invalidation clears currentPolar (and result/Cp/
 * BL) for the PREVIOUS airfoil, so publishing before selecting loses the polar
 * — the analysis tab would land on an airfoil with no polar, and the export
 * overlay would degrade to airfoil-only content. These regressions use real
 * store semantics (the actual selectAirfoil invalidation) and real component
 * handlers: the old setCurrentPolar-then-selectAirfoil order fails them.
 * Also covered: with no polar selected the actions are no-ops — no navigation,
 * no overlay, no mismatched currentPolar publish.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { parseKeypress } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultTab } from "../../tui/tabs/VaultTab";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import { generateMockPolar } from "../utils/test-helpers";
import { getVaultManager } from "../../core/vault";
import { DEFAULT_ANALYSIS_SETTINGS } from "../../core/types";
import {
	closeExport,
	focusAndEngagePanel,
	getStoredPolars,
	initializeVault,
	refreshStoredPolars,
	selectAirfoil,
	setActiveTab,
	setCurrentPolar,
	setEditorVimMode,
	setInputMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";

const savedHome = process.env.AEROTUI_HOME;

let setup: TestRendererSetup | undefined;
let tmpHome: string;
let tmpVault: string;
let seededId: string;

beforeEach(async () => {
	tmpHome = await mkdtemp(join(tmpdir(), "aerotui-vault-load-"));
	process.env.AEROTUI_HOME = tmpHome;
	tmpVault = join(tmpHome, "workspace");
	seededId = "";
	// Full store reset — a prior test's load/export leaves selectedAirfoil and
	// currentPolar populated (the no-selection test asserts on both).
	selectAirfoil(null);
	setCurrentPolar(null);
	setActiveTab("airfoils");
	setEditorVimMode(false);
	setInputMode(false);
	setStatusMessage(null);
	closeExport();
});

afterEach(async () => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setInputMode(false);
	setEditorVimMode(false);
	setStatusMessage(null);
	closeExport();
	if (savedHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = savedHome;
	await rm(tmpHome, { recursive: true, force: true });
});

/** Create the workspace config (skips migrateLegacyCwdVault seeding). */
async function createEmptyWorkspace(): Promise<void> {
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
	refreshStoredPolars();
}

/** Point the app store's vault at the temp workspace and seed one polar. */
async function seedPolar(): Promise<void> {
	await createEmptyWorkspace();
	const polar = generateMockPolar();
	const stored = await getVaultManager().storePolar(polar, polar.airfoil.id);
	seededId = stored.id;
	refreshStoredPolars();
}

/**
 * Mount the REAL vault panels inside a harness that mirrors App's global key
 * routing (registration order) so the engaged actions panel's Enter/e handlers
 * are the same code paths a user drives.
 */
function VaultHarness() {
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

async function mountVault(): Promise<void> {
	setActiveTab("vault");
	// The pre-mount reactive list (the seeded array) — the tab's onMount vault
	// reload REPLACES it once its async load fully lands, so waiting for the
	// replacement guarantees every assertion below targets the object the list
	// actually holds (a publish before that would be shadowed by a stale copy).
	const preMountList = getStoredPolars();
	setup = await testRender(() => <VaultHarness />, {
		...TUI_RENDER_OPTIONS,
		width: 120,
		height: 40,
	});
	await settle();
	await setup.waitFor(() => setup!.captureCharFrame().includes("Vault"));
	await setup.waitFor(() => getStoredPolars() !== preMountList);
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

function engageActionsPanel(): void {
	focusAndEngagePanel("results");
}

describe("Vault load/export publish the polar AFTER airfoil selection", () => {
	test("Enter loads: airfoil selected first, polar survives, analysis tab navigated", async () => {
		await seedPolar();
		await mountVault();
		engageActionsPanel();

		press("\r");
		await settle();

		// Navigated to analysis WITH the polar intact — selectAirfoil's
		// invalidation must have run BEFORE the publish, not after.
		expect(state.activeTab).toBe("analysis");
		expect(state.currentPolar).not.toBeNull();
		expect(state.currentPolar!.airfoil.name).toBe("Test Airfoil");
		expect(state.currentPolar!.points.length).toBe(21);
		expect(state.selectedAirfoil?.name).toBe("Test Airfoil");
		expect(state.statusMessage).toContain("Loaded polar: Test Airfoil");
	});

	test("e exports: airfoil selected first, polar available to the overlay", async () => {
		await seedPolar();
		await mountVault();
		engageActionsPanel();

		press("e");
		await settle();

		// The overlay is open AND the stored polar is available to it — with
		// the old order the overlay would open with currentPolar cleared and
		// degrade to airfoil-only content.
		expect(state.exportOpen).toBe(true);
		expect(state.currentPolar).not.toBeNull();
		expect(state.currentPolar!.airfoil.name).toBe("Test Airfoil");
		expect(state.selectedAirfoil?.name).toBe("Test Airfoil");
	});

	test("a second load replaces the previous polar with the stored one", async () => {
		await seedPolar();
		await mountVault();
		engageActionsPanel();

		// Load once (lands in analysis), come back and load again — the second
		// Enter must re-publish the stored polar after the fresh invalidation.
		press("\r");
		await settle();
		expect(state.activeTab).toBe("analysis");
		expect(state.currentPolar).not.toBeNull();

		setActiveTab("vault");
		await settle();
		engageActionsPanel();
		press("\r");
		await settle();

		expect(state.activeTab).toBe("analysis");
		expect(state.currentPolar).not.toBeNull();
		expect(state.currentPolar!.airfoil.name).toBe("Test Airfoil");
		expect(state.selectedAirfoil?.name).toBe("Test Airfoil");
	});

	test("no selection: Enter and e are no-ops — no navigation, overlay, or publish", async () => {
		await createEmptyWorkspace();
		await mountVault();
		engageActionsPanel();

		expect(getStoredPolars().length).toBe(0);

		press("\r");
		await settle();
		expect(state.activeTab).toBe("vault");
		expect(state.currentPolar).toBeNull();

		press("e");
		await settle();
		expect(state.exportOpen).toBe(false);
		expect(state.currentPolar).toBeNull();
		expect(state.selectedAirfoil).toBeNull();
	});

	test("load keeps the stored polar's identity (same object the vault holds)", async () => {
		await seedPolar();
		await mountVault();
		engageActionsPanel();

		press("\r");
		await settle();

		const stored = getStoredPolars().find((p) => p.id === seededId);
		expect(stored).toBeDefined();
		expect(state.currentPolar).toBe(stored!.polar);
	});
});