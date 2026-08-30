/**
 * F3 + F5 — the XFOIL-graphics chords are App-owned, single-dispatch keys.
 *
 * F3: Shift+B (boundary layer) must be fetched by the App handler ONLY.
 * BLAnalysisPanel used to register its own Shift+B owner, so one keypress
 * ran fetchBoundaryLayerData twice: the second call hit the in-flight guard
 * and flashed a false "Analysis already in progress" status. The panel keeps
 * its plain/local keys (Esc clears the BL view).
 *
 * F5: Shift+C (Cp plot) must reach the App handler and open the documented
 * XFOIL Cp plot ONCE — including with the Analysis main panel engaged — while
 * plain `c` keeps toggling the comparison view. AnalysisTab must never consume
 * Shift+C (no view toggle, no comparison add); `+` stays the comparison-add.
 *
 * The panel-owner test drives the REAL store fetch to observe the duplicate
 * dispatch, so the XFOIL wrapper is swapped for a counting stub — no process
 * ever spawns. mock.module must run before appStore loads, hence every import
 * below that touches the store is dynamic.
 */

import { afterEach, describe, expect, mock, test } from "bun:test";
import type { JSX } from "solid-js";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import type { BoundaryLayerData, Polar } from "../../core/types";
// The REAL wrapper exports must survive the mock below (appStore imports
// scaleCpDistribution & friends from the same module) — loading the real
// module is safe: nothing spawns until a wrapper is constructed, and the
// mock replaces the class so no real construction can ever happen.
import * as realWrapper from "../../analysis/xfoil/wrapper";
import { generateMockBLData } from "../utils/test-helpers";
import type { AnalysisGraphicsDeps } from "../../tui/analysis-graphics-keys";

let wrapperInstances = 0;

/** generateMockBLData() lacks alpha/Re/Mach and the boolean separation fields
 *  the panel renders — build the complete BoundaryLayerData shape. */
function fullMockBLData(): BoundaryLayerData {
	const mockData = generateMockBLData();
	return {
		...mockData,
		alpha: 5,
		Re: 1e6,
		Mach: 0,
		separation: {
			...mockData.separation,
			upperSeparated: false,
			lowerSeparated: false,
			upperSeparationX: mockData.separation.upperSeparation,
			lowerSeparationX: mockData.separation.lowerSeparation,
			trailingEdgeSeparation: false,
			laminarBubble: false,
		},
	};
}

mock.module("../../analysis/xfoil/wrapper", () => ({
	...realWrapper,
	XfoilWrapper: class {
		constructor() {
			wrapperInstances++;
		}
		async getBoundaryLayerData(): Promise<BoundaryLayerData> {
			return fullMockBLData();
		}
	},
}));

// Every module that transitively imports the wrapper loads AFTER mock.module
// above — dynamic imports only.
const store = await import("../../tui/stores/appStore");
const keysModule = await import("../../tui/analysis-graphics-keys");
const blPanel = await import("../../tui/components/BLAnalysisPanel");
const app = await import("../../tui/App");

const { handleAnalysisGraphicsChord } = keysModule;
const { state, setActiveTab, setStatusMessage, setCurrentResult, setCurrentBLData } = store;

let setup: TestRendererSetup | undefined;

function resetAnalysisState(): void {
	store.closeHelp();
	store.closeSettings();
	store.clearComparisonPolars();
	store.deselectPanel();
	store.setFocusedPanel("browser");
	store.setInputMode(false);
	setActiveTab("airfoils");
	store.setCurrentPolar(null);
	setCurrentBLData(null);
	// Non-graphics — the kitty/sixel painters never draw (no raw writes).
	// setDisplayMode publishes a status, so clear the status AFTER it.
	store.setDisplayMode("braille");
	setStatusMessage(null);
	wrapperInstances = 0;
}

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	resetAnalysisState();
});

function polarFixture(name = "NACA 2412", Re = 1e6): Polar {
	return {
		airfoil: { ...generateNACA4(name.replace("NACA ", "")), name },
		Re,
		Mach: 0,
		Ncrit: 9,
		points: [
			{ alpha: -5, CL: -0.4, CD: 0.009, CM: -0.04, Top_Xtr: 0.6, Bot_Xtr: 1, source: "xfoil" },
			{ alpha: 0, CL: 0.2, CD: 0.008, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" },
			{ alpha: 5, CL: 0.7, CD: 0.009, CM: -0.06, Top_Xtr: 0.4, Bot_Xtr: 1, source: "xfoil" },
		],
		source: "xfoil",
		timestamp: new Date(0),
	};
}

function press(name: string, sequence: string, shift = false): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence,
		raw: sequence,
		ctrl: false,
		meta: false,
		shift,
		option: false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

function stubDeps(): {
	deps: AnalysisGraphicsDeps;
	fetches: () => number;
	plots: () => number;
	messages: () => (string | null)[];
} {
	let fetches = 0;
	let plots = 0;
	const messages: (string | null)[] = [];
	return {
		deps: {
			fetchBoundaryLayerData: () => {
				fetches++;
			},
			showCpPlot: async () => {
				plots++;
				return { isRunning: () => true };
			},
			setStatusMessage: (m) => {
				messages.push(m);
			},
		},
		fetches: () => fetches,
		plots: () => plots,
		messages: () => messages,
	};
}

/** Mirrors App's wiring: the graphics chords are handled by the global
 *  handler, the panels never consume Shift+B / Shift+C themselves. */
function GraphicsChordHarness(props: {
	deps: AnalysisGraphicsDeps;
	children: JSX.Element;
}) {
	useKeyboard((key) => {
		handleAnalysisGraphicsChord(key, props.deps);
	});
	return (
		<box width="100%" height="100%" flexDirection="column" backgroundColor="#0a0a1a">
			{props.children}
		</box>
	);
}

function AnalysisMainHarness(deps: AnalysisGraphicsDeps) {
	return () => (
		<GraphicsChordHarness deps={deps}>
			{app.AnalysisTab().main}
		</GraphicsChordHarness>
	);
}

function BlPanelHarness(deps: AnalysisGraphicsDeps) {
	return () => (
		<GraphicsChordHarness deps={deps}>
			<blPanel.BLAnalysisPanel />
		</GraphicsChordHarness>
	);
}

// =============================================================================
// Pure handler: gating + single dispatch
// =============================================================================

describe("handleAnalysisGraphicsChord — pure routing (F3/F5)", () => {
	test("plain c is never consumed (the tab owns it) — no Cp plot", () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "c", shift: false }, stub.deps)).toBe(false);
		expect(stub.plots()).toBe(0);
		expect(stub.fetches()).toBe(0);
	});

	test("plain b is never consumed (panel-local keys preserved)", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "b", shift: false }, stub.deps)).toBe(false);
		expect(stub.fetches()).toBe(0);
		expect(stub.plots()).toBe(0);
	});

	test("Shift+C on the airfoils tab opens the Cp plot once with the result alpha", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		setCurrentResult({ alpha: 7 } as never);
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "c", shift: true }, stub.deps)).toBe(true);
		expect(stub.plots()).toBe(1);
		expect(stub.fetches()).toBe(0);
	});

	test("Shift+C on the analysis tab opens the Cp plot even with the main panel engaged (F5: no deferral)", () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		store.focusAndEngagePanel("main");
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "c", shift: true }, stub.deps)).toBe(true);
		expect(stub.plots()).toBe(1);
	});

	test("Shift+C on other tabs is not consumed (Design owns the chord there)", () => {
		setActiveTab("design");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "c", shift: true }, stub.deps)).toBe(false);
		expect(stub.plots()).toBe(0);
	});

	test("Shift+C with no airfoil selected is not consumed", () => {
		setActiveTab("analysis");
		store.selectAirfoil(null);
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "c", shift: true }, stub.deps)).toBe(false);
		expect(stub.plots()).toBe(0);
	});

	test("Shift+B on the airfoils tab fetches once and only once", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "b", shift: true }, stub.deps)).toBe(true);
		expect(handleAnalysisGraphicsChord({ name: "b", shift: true }, stub.deps)).toBe(true);
		expect(stub.fetches()).toBe(2); // one per keypress — never 3+ from the panel
		expect(stub.plots()).toBe(0);
	});

	test("Shift+B on non-analysis tabs is not consumed (VSP owns b there)", () => {
		setActiveTab("vsp");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "b", shift: true }, stub.deps)).toBe(false);
		expect(stub.fetches()).toBe(0);
	});
});

// =============================================================================
// F3 interaction: one Shift+B owner, one fetch, no false already-running
// =============================================================================

describe("Shift+B ownership (F3) — real store fetch, stubbed XFOIL wrapper", () => {
	async function renderBlPanel(): Promise<TestRendererSetup> {
		resetAnalysisState();
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		const s = await testRender(BlPanelHarness({
			// The App-equivalent handler drives the REAL store fetch, exactly
			// like production — the wrapper is the mocked one.
			fetchBoundaryLayerData: store.fetchBoundaryLayerData,
			showCpPlot: async () => ({ isRunning: () => true }),
			setStatusMessage,
		}), { width: 120, height: 40 });
		await s.flush();
		return s;
	}

	test("one Shift+B press = one fetch, no 'already in progress' flash", async () => {
		setup = await renderBlPanel();

		press("b", "b", true);

		// Synchronous, before any await can resolve: the single owner set the
		// fetching status; a duplicate owner would have flashed the guard message.
		expect(state.statusMessage).toBe("Fetching BL data at α=5° (XFOIL)...");
		expect(state.statusMessage).not.toBe("Analysis already in progress");
		expect(wrapperInstances).toBe(1);

		await setup.flush();
		expect(state.statusMessage).toBe("BL at α=5° (21+21 pts, attached)");
		expect(state.currentBLData).not.toBeNull();
		expect(state.loading).toBe(false);
		expect(wrapperInstances).toBe(1); // exactly one XFOIL session for one keypress
	});

	test("plain b stays inert on the BL panel (no fetch, no status)", async () => {
		setup = await renderBlPanel();

		press("b", "b");
		await setup.flush();

		expect(state.statusMessage).toBeNull();
		expect(wrapperInstances).toBe(0);
		expect(state.loading).toBe(false);
	});

	test("the panel keeps its local Esc key: clears BL data with the results panel focused", async () => {
		setup = await renderBlPanel();
		setCurrentBLData(fullMockBLData());
		store.setFocusedPanel("results");
		await setup.flush();

		press("escape", "\x1b");
		await setup.flush();

		expect(state.currentBLData).toBeNull();
	});
});

// =============================================================================
// F5 interaction: Shift+C reaches App once; plain c toggles the comparison view
// =============================================================================

describe("Shift+C vs plain c on the Analysis tab (F5)", () => {
	async function renderAnalysisMain(plots: () => number): Promise<TestRendererSetup> {
		resetAnalysisState();
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		store.setCurrentPolar(polarFixture());
		const s = await testRender(AnalysisMainHarness({
			fetchBoundaryLayerData: () => {},
			showCpPlot: async () => {
				plots();
				return { isRunning: () => true };
			},
			setStatusMessage,
		}), { width: 120, height: 40 });
		await s.flush();
		return s;
	}

	const frameText = (): string => setup?.captureCharFrame() ?? "";

	test("plain c toggles the comparison view without opening a Cp plot", async () => {
		let plots = 0;
		setup = await renderAnalysisMain(() => plots++);

		expect(frameText()).toContain("Polar Analysis");

		press("c", "c");
		await setup.flush();
		expect(frameText()).toContain("Comparison");
		expect(frameText()).not.toContain("Polar Analysis");

		press("c", "c");
		await setup.flush();
		expect(frameText()).toContain("Polar Analysis");

		expect(plots).toBe(0);
	});

	test("Shift+C opens the Cp plot once and never toggles the view or adds to comparison", async () => {
		let plots = 0;
		setup = await renderAnalysisMain(() => plots++);

		press("c", "c", true);
		await setup.flush();

		expect(plots).toBe(1);
		expect(state.comparisonPolars.length).toBe(0);
		expect(frameText()).toContain("Polar Analysis");
		expect(frameText()).not.toContain("Comparison");
	});

	test("Shift+C opens the Cp plot once even with the main panel engaged", async () => {
		let plots = 0;
		setup = await renderAnalysisMain(() => plots++);
		store.focusAndEngagePanel("main");

		press("c", "c", true);
		await setup.flush();

		expect(plots).toBe(1);
		expect(state.comparisonPolars.length).toBe(0);
		expect(frameText()).toContain("Polar Analysis");
		expect(frameText()).not.toContain("Comparison");
	});

	test("Shift+C in the comparison view does not toggle back to the table", async () => {
		let plots = 0;
		setup = await renderAnalysisMain(() => plots++);
		store.focusAndEngagePanel("main");

		press("c", "c"); // plain c → comparison view
		await setup.flush();
		expect(frameText()).toContain("Comparison");

		press("c", "c", true); // Shift+C → Cp plot only
		await setup.flush();

		expect(plots).toBe(1);
		expect(frameText()).toContain("Comparison");
		expect(frameText()).not.toContain("Polar Analysis");
	});

	test("+ keeps adding the current polar to comparison — no Cp plot involved", async () => {
		let plots = 0;
		setup = await renderAnalysisMain(() => plots++);
		store.focusAndEngagePanel("main");

		press("+", "+");
		await setup.flush();

		expect(state.comparisonPolars.length).toBe(1);
		expect(plots).toBe(0);
	});
});