/**
 * appStore action + overlay-predicate tests — the state spine.
 *
 * Covers the keyboard-blocking overlay predicates behind useGuardedKeyboard
 * (BLOCKING_OVERLAYS priority order), overlay open/close/toggle actions, tab
 * cycling, comparison-polar management (dedupe, cap, snapshot isolation) and
 * batch selection. Panel focus and tab order live in their own test files.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import {
	addPolarToComparison,
	anyBlockingOverlayOpen,
	clearBatchSelection,
	getBatchState,
	clearComparisonPolars,
	closeHelp,
	closeLearn,
	closeSettings,
	getBatchSelectionCount,
	getComparisonPolars,
	isBatchSelected,
	nextTab,
	openHelp,
	openLearn,
	openSettings,
	prevTab,
	removePolarFromComparison,
	setActiveTab,
	setChatShowTimestamps,
	state,
	toggleBatchMode,
	toggleBatchSelect,
	toggleHelp,
	topOverlayScope,
} from "../../tui/stores/appStore";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";

function polar(name: string, Re = 1e6): Polar {
	return {
		airfoil: { ...generateNACA4(name.replace("NACA ", "")), name },
		Re,
		Mach: 0,
		Ncrit: 9,
		points: [{ alpha: 0, CL: 0.2, CD: 0.008, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" }],
		source: "xfoil",
		timestamp: new Date(0),
	};
}

function closeAllOverlays(): void {
	closeHelp();
	closeLearn();
	closeSettings();
}

beforeEach(() => {
	closeAllOverlays();
	clearComparisonPolars();
	clearBatchSelection();
	if (getBatchState().batchMode) toggleBatchMode();
	setActiveTab("airfoils");
});

describe("overlay predicates (useGuardedKeyboard's source of truth)", () => {
	test("no overlay open → base handlers run", () => {
		expect(anyBlockingOverlayOpen()).toBe(false);
		expect(topOverlayScope()).toBeNull();
	});

	test("each overlay blocks base and reports its scope", () => {
		openHelp();
		expect(anyBlockingOverlayOpen()).toBe(true);
		expect(topOverlayScope()).toBe("help");
		closeHelp();

		openLearn();
		expect(topOverlayScope()).toBe("learn");
		closeLearn();

		openSettings();
		expect(topOverlayScope()).toBe("settings");
		closeSettings();

		expect(anyBlockingOverlayOpen()).toBe(false);
	});

	test("priority: settings outranks help outranks learn when stacked", () => {
		// BLOCKING_OVERLAYS order is the contract: command-mode > point-editor >
		// ppar > settings > help > guide > learn > export.
		openLearn();
		openHelp();
		expect(topOverlayScope()).toBe("help"); // help above learn
		openSettings();
		expect(topOverlayScope()).toBe("settings"); // settings above both
		closeSettings();
		expect(topOverlayScope()).toBe("help"); // falls back down the stack
		closeHelp();
		expect(topOverlayScope()).toBe("learn");
	});

	test("toggleHelp flips open/closed", () => {
		toggleHelp();
		expect(topOverlayScope()).toBe("help");
		toggleHelp();
		expect(topOverlayScope()).toBeNull();
	});
});

describe("tab cycling", () => {
	test("nextTab wraps around the canonical order", () => {
		setActiveTab("git"); // last in the cycle (matches the 1-8 / TabBar order)
		nextTab();
		expect(state.activeTab).toBe("airfoils");
	});

	test("prevTab wraps backwards", () => {
		setActiveTab("airfoils");
		prevTab();
		expect(state.activeTab).toBe("git");
	});

	test("changing tabs releases any locked panel", () => {
		setActiveTab("analysis");
		expect(state.selectedPanel).toBeNull();
	});
});

describe("comparison polars", () => {
	test("adds a polar and returns true", () => {
		expect(addPolarToComparison(polar("NACA 0012"))).toBe(true);
		expect(getComparisonPolars()).toHaveLength(1);
	});

	test("dedupes by airfoil + Re + source", () => {
		addPolarToComparison(polar("NACA 0012"));
		expect(addPolarToComparison(polar("NACA 0012"))).toBe(false);
		expect(getComparisonPolars()).toHaveLength(1);
		// same airfoil at a DIFFERENT Re is a distinct entry
		expect(addPolarToComparison(polar("NACA 0012", 5e5))).toBe(true);
		expect(getComparisonPolars()).toHaveLength(2);
	});

	test("stores an independent snapshot, not a live reference", () => {
		const p = polar("NACA 2412");
		addPolarToComparison(p);
		p.Re = 9e9; // mutate the original after adding
		expect(getComparisonPolars()[0].Re).toBe(1e6);
	});

	test("enforces the comparison cap", () => {
		const codes = ["0012", "2412", "4412", "0015", "2415", "4415", "0018", "2418", "4418", "0021"];
		let accepted = 0;
		for (const c of codes) if (addPolarToComparison(polar(`NACA ${c}`))) accepted++;
		expect(accepted).toBeLessThan(codes.length); // the cap rejected some
		expect(getComparisonPolars().length).toBe(accepted);
	});

	test("remove by index; out-of-range is a no-op", () => {
		addPolarToComparison(polar("NACA 0012"));
		addPolarToComparison(polar("NACA 2412"));
		removePolarFromComparison(0);
		expect(getComparisonPolars().map((p) => p.airfoil.name)).toEqual(["NACA 2412"]);
		removePolarFromComparison(5);
		expect(getComparisonPolars()).toHaveLength(1);
	});

	test("returns false with nothing to add", () => {
		expect(addPolarToComparison()).toBe(false); // no arg, no currentPolar
	});
});

describe("buildAnalysisConfig — the engine-honoring bug", () => {
	test("passes the SELECTED engine plus Mach/Ncrit/modelSize to the service", async () => {
		const { buildAnalysisConfig } = await import("../../tui/stores/appStore");
		const cfg = buildAnalysisConfig({
			...state.analysisSettings,
			engine: "analytical",
			Mach: 0.3,
			Ncrit: 7,
		});
		// the old quick/polar paths sent NO config here, so any non-xfoil
		// selection silently became auto → NeuralFoil
		expect(cfg.engine).toBe("analytical");
		expect(cfg.Mach).toBe(0.3);
		expect(cfg.Ncrit).toBe(7);
	});
});

describe("chat timestamps toggle", () => {
	test("setChatShowTimestamps flips the store flag", () => {
		setChatShowTimestamps(false);
		expect(state.chatShowTimestamps).toBe(false);
		setChatShowTimestamps(true);
		expect(state.chatShowTimestamps).toBe(true);
	});
});

describe("batch selection", () => {
	test("toggle mode, select and count", () => {
		toggleBatchMode();
		expect(getBatchState().batchMode).toBe(true);
		toggleBatchSelect("naca0012");
		toggleBatchSelect("naca2412");
		expect(isBatchSelected("naca0012")).toBe(true);
		expect(getBatchSelectionCount()).toBe(2);
		toggleBatchSelect("naca0012"); // toggle off
		expect(isBatchSelected("naca0012")).toBe(false);
		expect(getBatchSelectionCount()).toBe(1);
	});

	test("clear empties the selection", () => {
		toggleBatchSelect("a");
		toggleBatchSelect("b");
		clearBatchSelection();
		expect(getBatchSelectionCount()).toBe(0);
	});
});

describe("overlay-clear contract (the painter-over-carousel bug)", () => {
	test("isAnyOverlayOpen sees the design gallery, compare and figure studio", async () => {
		const store = await import("../../tui/stores/appStore");
		expect(store.isAnyOverlayOpen()).toBe(false);
		store.openDesignSnapshots();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeDesignSnapshots();
		store.openDesignCompare();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeDesignCompare();
		store.openAlphaDist();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeAlphaDist();
		store.openFeaHistory();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeFeaHistory();
		store.openFeaExplain();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeFeaExplain();
		store.openFeaSettings();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeFeaSettings();
		store.openWingDesigner();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeWingDesigner();
		store.openAircraftDesigner();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeAircraftDesigner();
		store.requestAirfoilPick("NACA 2412", () => {});
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeAirfoilPicker();
		store.openVspPrompt();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeVspPrompt();
		store.openFigureStudio();
		expect(store.isAnyOverlayOpen()).toBe(true);
		store.closeFigureStudio();
		expect(store.isAnyOverlayOpen()).toBe(false);
	});
});
