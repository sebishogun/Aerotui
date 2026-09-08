/**
 * F1 — the Analysis tab's data view must own a REAL laid-out host box for the
 * kitty/sixel airfoil painter.
 *
 * KittyPlotImage(boxId="analysis-airfoil-box") measures its host via
 * `renderer.root.findDescendantById` and paints the airfoil into it. Without a
 * real `<box id="analysis-airfoil-box">` in the tree the lookup returns null,
 * the painter reports "not-laid-out" and retries 12×50ms then gives up — the
 * airfoil never draws. These tests lock the rendered tree (host present, no
 * duplicate ids, no view overlap with the polar plot box) and the placement
 * (≥4×4 interior cells, the painter's paint threshold).
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";
import { AnalysisTab } from "../../tui/App";
import {
	clearComparisonPolars,
	closeHelp,
	closeSettings,
	deselectPanel,
	selectAirfoil,
	setActiveTab,
	setCurrentPolar,
	setEngine,
	setDisplayMode,
	setFocusedPanel,
	setInputMode,
	setStatusMessage,
} from "../../tui/stores/appStore";
import { computePreviewPlacement } from "../../tui/utils/preview-placement";

let setup: TestRendererSetup | undefined;

function resetAnalysisState(): void {
	closeHelp();
	closeSettings();
	clearComparisonPolars();
	deselectPanel();
	setFocusedPanel("browser");
	setInputMode(false);
	setActiveTab("airfoils");
	setStatusMessage(null);
	setCurrentPolar(null);
	setEngine("auto");
	// Non-graphics — the kitty/sixel painters never draw (no raw writes).
	setDisplayMode("braille");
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

/** Renders just the Analysis tab's main panel, exactly like getTabContent does. */
function AnalysisMainHarness() {
	const tab = AnalysisTab();
	return (
		<box width="100%" height="100%" flexDirection="column" backgroundColor="#0a0a1a">
			{tab.main}
		</box>
	);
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

/** Recursively count renderables with a given id (findDescendantById stops at the first). */
function countNodesWithId(
	node: { id?: string; getChildren(): unknown[] },
	id: string,
): number {
	let n = node.id === id ? 1 : 0;
	for (const child of node.getChildren()) {
		if (child && typeof (child as { getChildren?: unknown }).getChildren === "function") {
			n += countNodesWithId(child as { id?: string; getChildren(): unknown[] }, id);
		}
	}
	return n;
}

describe("Analysis data-view airfoil host box (F1)", () => {
	test("renders a laid-out analysis-airfoil-box the painter can measure", async () => {
		resetAnalysisState();
		setActiveTab("analysis");
		selectAirfoil(generateNACA4("2412"));

		setup = await testRender(() => <AnalysisMainHarness />, { width: 120, height: 40 });
		await setup.flush();

		// The painter's exact host lookup: findDescendantById("analysis-airfoil-box").
		const host = setup.renderer.root.findDescendantById("analysis-airfoil-box");
		expect(host).toBeDefined();

		// The box must be laid out big enough to paint: KittyPlotImage refuses to
		// paint below 4×4 interior cells and retries (churn) instead.
		const placement = computePreviewPlacement(host as never);
		expect(placement.cols).toBeGreaterThanOrEqual(4);
		expect(placement.rows).toBeGreaterThanOrEqual(4);
	});

	test("hosts exactly one analysis-airfoil-box (no duplicate ids)", async () => {
		resetAnalysisState();
		setActiveTab("analysis");
		selectAirfoil(generateNACA4("2412"));

		setup = await testRender(() => <AnalysisMainHarness />, { width: 120, height: 40 });
		await setup.flush();

		expect(countNodesWithId(setup.renderer.root as never, "analysis-airfoil-box")).toBe(1);
	});

	test("the data view shows the airfoil host and no polar-plot box (no view overlap)", async () => {
		resetAnalysisState();
		setActiveTab("analysis");
		selectAirfoil(generateNACA4("2412"));
		setCurrentPolar(polarFixture());

		setup = await testRender(() => <AnalysisMainHarness />, { width: 120, height: 40 });
		await setup.flush();

		// plotIdx === 0 (data view): airfoil host present, plot box absent.
		expect(setup.renderer.root.findDescendantById("analysis-airfoil-box")).toBeDefined();
		expect(setup.renderer.root.findDescendantById("analysis-plot-box")).toBeUndefined();
	});

	test("cycling to a polar plot swaps the hosts (airfoil box unmounts, plot box mounts)", async () => {
		resetAnalysisState();
		setActiveTab("analysis");
		selectAirfoil(generateNACA4("2412"));
		setCurrentPolar(polarFixture());

		setup = await testRender(() => <AnalysisMainHarness />, { width: 120, height: 40 });
		await setup.flush();

		press(".", ".");
		await setup.flush();
		expect(setup.renderer.root.findDescendantById("analysis-plot-box")).toBeDefined();
		expect(setup.renderer.root.findDescendantById("analysis-airfoil-box")).toBeUndefined();

		press(",", ",");
		await setup.flush();
		expect(setup.renderer.root.findDescendantById("analysis-airfoil-box")).toBeDefined();
		expect(setup.renderer.root.findDescendantById("analysis-plot-box")).toBeUndefined();
	});
});

describe("compact Analysis and CFD diagnostics", () => {
	test("80x24 keeps engine selection, flow fields and empty-state guidance readable", async () => {
		resetAnalysisState(); selectAirfoil(generateNACA4("0012")); setEngine("su2"); setActiveTab("analysis");
		setup = await testRender(() => {
			const tab = AnalysisTab();
			return <box flexDirection="row" height={20}>
				<box width={31} border>{tab.browser}</box>
				<box width={27} border>{tab.main}</box>
				<box width={22} border>{tab.results}</box>
			</box>;
		}, { width: 80, height: 24 });
		await setup.flush();
		const frame = setup.captureCharFrame();
		for (const text of ["Engine: CFD (SU2)", "Ctrl+S: choose engine", "Mach:", "Ncrit: n/a (CFD)", "Enter: edit flow settings", "No polar yet.", "p: generate polar", "Ctrl+S: settings"]) expect(frame).toContain(text);
		const lines = frame.split("\n");
		expect(lines.findIndex(line => line.includes("No polar yet."))).toBeLessThan(lines.findIndex(line => line.includes("p: generate polar")));
		expect(lines.findIndex(line => line.includes("p: generate polar"))).toBeLessThan(lines.findIndex(line => line.includes("Ctrl+S: settings")));
	});
	test("unconverged CFD retains its raw table but cannot populate performance panels", async () => {
		resetAnalysisState(); const polar = polarFixture();
		polar.source = "openfoam";
		polar.cfd = { requestedPoints: 3, completedPoints: 3, failures: [], remainingAlphas: [] };
		polar.convergenceStats = { totalPoints: 3, convergedPoints: 0, failedAlphas: [-5, 0, 5] };
		polar.points = polar.points.map(point => ({ ...point, source: "openfoam", converged: false,
			cfd: { resultId: "a".repeat(32), status: "completed", convergence: "unconverged", support: "diagnostic-only", reasons: ["forces not settled"], physicalContract: "test" } }));
		selectAirfoil(polar.airfoil); setCurrentPolar(polar); setActiveTab("analysis");
		setup = await testRender(() => {
			const tab = AnalysisTab();
			return <box flexDirection="row"><box width={85}>{tab.main}</box><box width={35}>{tab.results}</box></box>;
		}, { width: 120, height: 40 });
		await setup.flush();
		const frame = setup.captureCharFrame();
		expect(frame).toContain("0/3 converged"); expect(frame).toContain("diagnostic-only");
		expect(frame).toContain("0.7000"); expect(frame).toContain("3 raw points retained.");
		expect(frame).not.toContain("CL_max:"); expect(frame).not.toContain("L/D_max:");
	});
});
