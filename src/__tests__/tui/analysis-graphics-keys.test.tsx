/**
 * Shift+B / Shift+C / Shift+P — the XFOIL-graphics chords are App-owned,
 * single-dispatch keys.
 *
 * Shift+B (boundary layer) must be fetched by the App handler ONLY.
 * BLAnalysisPanel used to register its own Shift+B owner, so one keypress
 * ran fetchBoundaryLayerData twice: the second call hit the in-flight guard
 * and flashed a false "Analysis already in progress" status. The panel keeps
 * its plain/local keys (Esc clears the BL view).
 *
 * Shift+C (Cp plot) must reach the App handler and open the documented
 * XFOIL Cp plot ONCE — including with the Analysis main panel engaged — while
 * plain `c` keeps toggling the comparison view. AnalysisTab must never consume
 * Shift+C (no view toggle, no comparison add); `+` stays the comparison-add.
 *
 * Shift+P (native XFOIL polar / VPLO window): the standard shifted-letter
 * parse is { name: "p", shift: true }, so the key lands in App's case "p" —
 * which used to treat it as plain p and RE-RAN the in-TUI polar. This handler
 * owns Shift+P before that branch; the in-TUI polar stays owned by App's plain
 * p. Airfoil browser batch mode keeps its Shift+P (the batch run) — the
 * graphics helper must not consume it there.
 *
 * The panel-owner test drives the REAL store fetch to observe the duplicate
 * dispatch, so the XFOIL wrapper is swapped for a counting stub — no process
 * ever spawns. mock.module must run before appStore loads, hence every import
 * below that touches the store is dynamic.
 */

import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { JSX } from "solid-js";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import type { Airfoil, BoundaryLayerData, Polar } from "../../core/types";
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

interface PolarPlotCall {
	airfoil: Airfoil | string;
	range: { start: number; end: number; step: number };
	Re: number;
	options?: { Mach?: number; Ncrit?: number };
}

function stubDeps(opts: { polarRunning?: boolean; polarError?: Error } = {}): {
	deps: AnalysisGraphicsDeps;
	fetches: () => number;
	plots: () => number;
	polars: () => PolarPlotCall[];
	messages: () => (string | null)[];
} {
	let fetches = 0;
	let plots = 0;
	const polarCalls: PolarPlotCall[] = [];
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
			showPolarPlot: async (airfoil, range, Re, options) => {
				polarCalls.push({ airfoil, range, Re, options });
				if (opts.polarError) throw opts.polarError;
				return { isRunning: () => opts.polarRunning ?? true };
			},
			setStatusMessage: (m) => {
				messages.push(m);
			},
		},
		fetches: () => fetches,
		plots: () => plots,
		polars: () => polarCalls,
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

	test("plain p is never consumed (App's in-TUI polar stays the owner)", () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: false }, stub.deps)).toBe(false);
		expect(stub.polars().length).toBe(0);
		expect(stub.fetches()).toBe(0);
		expect(stub.plots()).toBe(0);
	});

	test("standard Shift+P ({name:'p', shift:true}) opens exactly one native polar with the current alpha range, Re, Mach, Ncrit", () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		store.setAnalysisSetting("alphaMin", -3);
		store.setAnalysisSetting("alphaMax", 12);
		store.setAnalysisSetting("alphaStep", 0.25);
		store.setAnalysisSetting("Re", 2e6);
		store.setAnalysisSetting("Mach", 0.3);
		store.setAnalysisSetting("Ncrit", 7);
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(true);
		const calls = stub.polars();
		expect(calls.length).toBe(1);
		const selected = state.selectedAirfoil as Airfoil;
		expect(calls[0].airfoil).toBe(selected);
		expect(calls[0].range).toEqual({ start: -3, end: 12, step: 0.25 });
		expect(calls[0].Re).toBe(2e6);
		expect(calls[0].options).toEqual({ Mach: 0.3, Ncrit: 7 });
		expect(stub.fetches()).toBe(0);
	});

	test("uppercase-name Shift+P ({name:'P', shift:true}) compatibility opens the native polar too", () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "P", shift: true }, stub.deps)).toBe(true);
		expect(stub.polars().length).toBe(1);
	});

	test("Shift+P on other tabs is not consumed (VSP owns p there)", () => {
		setActiveTab("vsp");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(false);
		expect(stub.polars().length).toBe(0);
	});

	test("Shift+P with no airfoil selected is not consumed", () => {
		setActiveTab("analysis");
		store.selectAirfoil(null);
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(false);
		expect(stub.polars().length).toBe(0);
	});

	test("Shift+P in Airfoils browser batch mode is not consumed (AirfoilBrowser owns the batch)", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		store.focusAndEngagePanel("browser");
		store.toggleBatchMode();
		try {
			const stub = stubDeps();

			expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(false);
			expect(stub.polars().length).toBe(0);
		} finally {
			if (store.batchState.batchMode) store.toggleBatchMode();
		}
	});

	test("Shift+P with the browser FOCUSED but unengaged in batch mode is not consumed (browser owns the batch on focus, not engagement)", () => {
		// AirfoilBrowser gates its handler on focusedPanel === "browser" — NOT on
		// engagement — so a focused-but-unengaged browser still runs the batch.
		// The graphics helper must defer on the same predicate, or one Shift+P
		// would run the batch AND open a native polar on the same keypress.
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		store.setFocusedPanel("browser"); // focused, deliberately NOT engaged
		store.toggleBatchMode();
		try {
			const stub = stubDeps();

			expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(false);
			expect(stub.polars().length).toBe(0);
		} finally {
			if (store.batchState.batchMode) store.toggleBatchMode();
		}
	});

	test("Shift+P on the airfoils tab outside batch mode opens the native polar", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(true);
		expect(stub.polars().length).toBe(1);
	});

	test("Shift+P on the airfoils tab with the browser focused but batch OFF still opens the native polar", () => {
		setActiveTab("airfoils");
		store.selectAirfoil(generateNACA4("2412"));
		store.setFocusedPanel("browser");
		const stub = stubDeps();

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(true);
		expect(stub.polars().length).toBe(1);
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
			showPolarPlot: async () => ({ isRunning: () => true }),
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
			showPolarPlot: async () => ({ isRunning: () => true }),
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

// =============================================================================
// Shift+P status parity: same isRunning success/failure reporting as App's
// old inline case "P" branch, plus the async error path.
// =============================================================================

describe("Shift+P completion status (isRunning parity with the old App branch)", () => {
	test("running graphics reports the open message; dead graphics reports the failure", async () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));

		const ok = stubDeps();
		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, ok.deps)).toBe(true);
		expect(ok.messages()).toContain("Opening XFOIL polar plot (CL vs CD)...");
		await Promise.resolve();
		await Promise.resolve();
		expect(ok.messages()).toContain("XFOIL polar open — :xfoil cp/bl/h/cf/n to switch view");

		const dead = stubDeps({ polarRunning: false });
		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, dead.deps)).toBe(true);
		await Promise.resolve();
		await Promise.resolve();
		expect(dead.messages()).toContain("XFOIL polar failed to open (no display? check $DISPLAY)");
	});

	test("native polar rejection reports the XFOIL error", async () => {
		setActiveTab("analysis");
		store.selectAirfoil(generateNACA4("2412"));
		const stub = stubDeps({ polarError: new Error("DISPLAY not set") });

		expect(handleAnalysisGraphicsChord({ name: "p", shift: true }, stub.deps)).toBe(true);
		await Promise.resolve();
		await Promise.resolve();
		expect(stub.messages()).toContain("XFOIL error: DISPLAY not set");
	});
});

// =============================================================================
// App routing: standard shifted p must invoke the graphics helper BEFORE the
// plain in-TUI polar branch. App itself cannot be mounted in a unit test —
// its onMount restores the session from disk and installs the shutdown
// coordinator, and every tab (VSP, Git, Chat, CFD) runs side-effectful onMount
// work — so the ordering is pinned on App.tsx's switch source. Narrow and
// brittle by design; it exists to prove the one-liner routing contract.
// =============================================================================

describe("App routes Shift+P through the graphics chord before the in-TUI polar (source-order)", () => {
	const appSrc = (): string => readFileSync(new URL("../../tui/App.tsx", import.meta.url), "utf8");

	test("case 'p': Ctrl+P first, then the graphics chord, then runPolarAnalysis", () => {
		const src = appSrc();
		const start = src.indexOf('case "p":');
		const end = src.indexOf('case "e":');
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const block = src.slice(start, end);

		expect(block.indexOf("openCommandMode()")).toBeGreaterThan(-1);
		const chord = block.indexOf("handleAnalysisGraphicsChord(key, analysisGraphicsDeps)");
		const inTui = block.indexOf("runPolarAnalysis()");
		expect(chord).toBeGreaterThan(-1);
		expect(chord).toBeLessThan(inTui);
	});

	test("case 'P' forwards to the chord — no duplicated inline launch", () => {
		const src = appSrc();
		const start = src.indexOf('case "P":');
		expect(start).toBeGreaterThan(-1);
		const end = src.lastIndexOf("handleGlobalCtrlCKey");
		expect(end).toBeGreaterThan(start);
		const block = src.slice(start, end);

		expect(block).toContain("handleAnalysisGraphicsChord(key, analysisGraphicsDeps)");
		expect(block).not.toContain("showPolarPlot(");
		expect(block).not.toContain("runPolarAnalysis");
	});
});