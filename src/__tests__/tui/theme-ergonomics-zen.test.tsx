/**
 * End-to-end TUI ergonomics & live reactive theming tests:
 * - Clickable TabBar switches tabs
 * - Responsive StatusBar retains airfoil & engine on 120-col laptop widths
 * - Context-aware per-tab panel titles replace generic Browser/Main/Results
 * - Zen / Maximize mode hides side panels, widens Main, bumps layoutEpoch, and restores
 * - Live theme switching updates rendered cell colors immediately without remounting
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { setTheme } from "../../config/theme";
import { Layout, TAB_PANEL_TITLES } from "../../tui/components/Layout";
import { StatusBar } from "../../tui/components/StatusBar";
import { TabBar } from "../../tui/components/TabBar";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import { generateNACA4 } from "../../core/airfoil";
import {
	layoutEpoch,
	selectAirfoil,
	setActiveTab,
	setEngine,
	setStatusMessage,
	setZenMode,
	state,
	toggleZenMode,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

beforeEach(() => {
	setTheme("aero-dark");
	setZenMode(false);
	setActiveTab("airfoils");
	setEngine("auto");
	setStatusMessage(null);
	selectAirfoil(generateNACA4("2412"));
});

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setTheme("aero-dark");
	setZenMode(false);
	setStatusMessage(null);
});

function ShellHarness() {
	return (
		<Layout
			tabBar={<TabBar />}
			leftPanel={<box><text>LEFT_MARKER</text></box>}
			centerPanel={<box><text>CENTER_MARKER</text></box>}
			rightPanel={<box><text>RIGHT_MARKER</text></box>}
			statusBar={<StatusBar />}
		/>
	);
}

describe("TUI ergonomics, clickable chrome, context titles, Zen zoom & reactive themes", () => {
	test("renders context-aware per-tab panel titles and updates on tab switch", async () => {
		setup = await testRender(() => <ShellHarness />, {
			...TUI_RENDER_OPTIONS,
			width: 120,
			height: 36,
		});
		await setup.flush();

		let frame = setup.captureCharFrame();
		expect(frame).toContain(TAB_PANEL_TITLES.airfoils.browser);
		expect(frame).toContain(TAB_PANEL_TITLES.airfoils.main);
		expect(frame).toContain(TAB_PANEL_TITLES.airfoils.results);

		setActiveTab("analysis");
		await setup.flush();
		frame = setup.captureCharFrame();
		expect(frame).toContain(TAB_PANEL_TITLES.analysis.browser);
		expect(frame).toContain(TAB_PANEL_TITLES.analysis.main);
		expect(frame).toContain(TAB_PANEL_TITLES.analysis.results);
	});

	test("clicking a tab in TabBar switches activeTab", async () => {
		setup = await testRender(() => <ShellHarness />, {
			...TUI_RENDER_OPTIONS,
			width: 120,
			height: 36,
		});
		await setup.flush();

		const lines = setup.captureCharFrame().split("\n");
		const tabRow = lines.findIndex((l) => l.includes("Analysis") && l.includes("Design"));
		expect(tabRow).toBeGreaterThan(-1);
		const col = lines[tabRow]!.indexOf("Design");
		expect(col).toBeGreaterThan(-1);

		await setup.mockMouse.click(col + 1, tabRow);
		await setup.flush();

		expect(state.activeTab).toBe("design");
		expect(setup.captureCharFrame()).toContain(TAB_PANEL_TITLES.design.main);
	});

	test("120-col laptop StatusBar retains active airfoil and clickable engine chip", async () => {
		setup = await testRender(() => <ShellHarness />, {
			...TUI_RENDER_OPTIONS,
			width: 120,
			height: 36,
		});
		await setup.flush();

		const lines = setup.captureCharFrame().split("\n");
		const statusRow = lines.findIndex((l) => l.includes("NORMAL"));
		expect(statusRow).toBeGreaterThan(-1);
		const statusText = lines[statusRow]!;
		expect(statusText).toContain("NACA 2412");
		expect(statusText).toContain("⚙ auto");

		// Clicking the engine chip cycles to the next selectable engine
		const engineCol = statusText.indexOf("⚙ auto");
		expect(engineCol).toBeGreaterThan(-1);
		await setup.mockMouse.click(engineCol + 2, statusRow);
		await setup.flush();
		expect(state.analysisSettings.engine).not.toBe("auto");
	});

	test("Zen maximize hides side panels, shows ZEN indicator, bumps layoutEpoch, and restores", async () => {
		setup = await testRender(() => <ShellHarness />, {
			...TUI_RENDER_OPTIONS,
			width: 120,
			height: 36,
		});
		await setup.flush();

		expect(setup.captureCharFrame()).toContain("LEFT_MARKER");
		expect(setup.captureCharFrame()).toContain("CENTER_MARKER");
		expect(setup.captureCharFrame()).toContain("RIGHT_MARKER");

		const beforeEpoch = layoutEpoch();
		expect(toggleZenMode()).toBe(true);
		await setup.flush();

		const zenFrame = setup.captureCharFrame();
		expect(layoutEpoch()).toBeGreaterThan(beforeEpoch);
		expect(zenFrame).not.toContain("LEFT_MARKER");
		expect(zenFrame).toContain("CENTER_MARKER");
		expect(zenFrame).not.toContain("RIGHT_MARKER");
		expect(zenFrame).toContain("ZEN");

		expect(toggleZenMode()).toBe(false);
		await setup.flush();
		const restoredFrame = setup.captureCharFrame();
		expect(restoredFrame).toContain("LEFT_MARKER");
		expect(restoredFrame).toContain("RIGHT_MARKER");
	});

	test("switching themes reactively updates rendered cell colors without remounting", async () => {
		setup = await testRender(() => <ShellHarness />, {
			...TUI_RENDER_OPTIONS,
			width: 120,
			height: 36,
		});
		await setup.flush();
		const darkSpans = JSON.stringify(setup.captureSpans().lines[0]);

		setTheme("light");
		await setup.flush();
		const lightSpans = JSON.stringify(setup.captureSpans().lines[0]);

		setTheme("catppuccin-mocha");
		await setup.flush();
		const mochaSpans = JSON.stringify(setup.captureSpans().lines[0]);

		expect(lightSpans).not.toBe(darkSpans);
		expect(mochaSpans).not.toBe(darkSpans);
		expect(mochaSpans).not.toBe(lightSpans);
	});
});
