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
	clearChatMessages,
	clearComparisonPolars,
	closeHelp,
	closeLearn,
	closeSettings,
	getBatchSelectionCount,
	getComparisonPolars,
	inflateOlderChatBatch,
	isBatchSelected,
	nextTab,
	openHelp,
	openLearn,
	openSettings,
	prevTab,
	publishModelTriangles,
	removePolarFromComparison,
	resetChatScrollback,
	setActiveTab,
	setChatLastParametric,
	setChatMessages,
	setChatShowTimestamps,
	setChatShowThinking,
	setChatStreaming,
	appendChatThinking,
	resetChatThinking,
	advanceWorkingFrame,
	WORKING_SPINNER_GLYPHS,
	state,
	toggleBatchMode,
	toggleBatchSelect,
	toggleHelp,
	topOverlayScope,
} from "../../tui/stores/appStore";
import type { ChatArtifactModelState } from "../../chat/artifacts";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";

const artifactState = (png: string, at: number): ChatArtifactModelState => ({
	kind: "model",
	png,
	stage: "after",
	at,
});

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

describe("chat thinking stream + working spinner", () => {
	test("setChatShowThinking flips the store flag (default off)", () => {
		expect(state.chatShowThinking).toBe(false);
		setChatShowThinking(true);
		expect(state.chatShowThinking).toBe(true);
	});

	test("appendChatThinking accumulates and caps; reset clears", () => {
		appendChatThinking("first ");
		appendChatThinking("second");
		expect(state.chatThinking).toBe("first second");
		appendChatThinking("x".repeat(7000));
		expect(state.chatThinking.length).toBeLessThanOrEqual(6000);
		expect(state.chatThinking.endsWith("x".repeat(6000))).toBe(true);
		resetChatThinking();
		expect(state.chatThinking).toBe("");
	});

	test("advanceWorkingFrame cycles 0..N-1; reset returns to 0", () => {
		resetChatThinking();
		expect(state.chatWorkingFrame).toBe(0);
		for (let i = 0; i < WORKING_SPINNER_GLYPHS.length - 1; i++) advanceWorkingFrame();
		expect(state.chatWorkingFrame).toBe(WORKING_SPINNER_GLYPHS.length - 1);
		advanceWorkingFrame();
		expect(state.chatWorkingFrame).toBe(0);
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

describe("chat scrollback windowing", () => {
	beforeEach(() => {
		resetChatScrollback();
		setChatStreaming(false);
	});

	const chatMsg = (i: number, artifacts?: ChatArtifactModelState[]) => ({
		role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
		content: `message ${i} `.repeat(5),
		timestamp: new Date(1000 + i * 1000),
		...(artifacts ? { artifacts } : {}),
	});
	const many = (n: number, artifacts?: (i: number) => ChatArtifactModelState[] | undefined) =>
		Array.from({ length: n }, (_, i) => chatMsg(i, artifacts?.(i)));

	test("keeps the newest window uncompressed and compresses the rest", () => {
		setChatMessages(many(150));
		expect(state.chatMessages.length).toBe(100);
		expect(Object.keys(state.chatCompressedOld).length).toBe(50);
		expect(state.chatOldestVisible).toBe(50);
		// newest message is in the window, oldest is compressed
		expect(state.chatMessages[99]?.content).toBe(chatMsg(149).content);
		expect(state.chatMessages.find((m) => m.content === chatMsg(0).content)).toBeUndefined();
	});

	test("scroll-up inflates the previous batch into the window", () => {
		setChatMessages(many(150));
		expect(inflateOlderChatBatch(25)).toBe(25);
		expect(state.chatMessages.length).toBe(125);
		expect(Object.keys(state.chatCompressedOld).length).toBe(25);
		expect(state.chatOldestVisible).toBe(25);
		expect(state.chatMessages[0]?.content).toBe(chatMsg(25).content);
		// remaining inflation drains the compressed map
		expect(inflateOlderChatBatch(100)).toBe(25);
		expect(state.chatMessages.length).toBe(150);
		expect(Object.keys(state.chatCompressedOld).length).toBe(0);
		expect(state.chatOldestVisible).toBe(0);
	});

	test("inflating with nothing compressed is a no-op", () => {
		setChatMessages([chatMsg(0)]);
		expect(inflateOlderChatBatch()).toBe(0);
		expect(state.chatMessages.length).toBe(1);
	});

	test("session switch resets the scrollback state", () => {
		setChatMessages(many(150, (i) => (i === 0 ? [artifactState("PNG-FIRST", 1000)] : undefined)));
		expect(state.chatAllArtifactStates.length).toBe(1);
		clearChatMessages();
		expect(state.chatMessages.length).toBe(0);
		expect(Object.keys(state.chatCompressedOld).length).toBe(0);
		expect(state.chatOldestVisible).toBe(0);
		expect(state.chatAllArtifactStates.length).toBe(0);
		// a fresh load re-windows from scratch
		setChatMessages(many(120));
		expect(state.chatMessages.length).toBe(100);
		expect(Object.keys(state.chatCompressedOld).length).toBe(20);
	});

	test("does not compress while a stream is in progress", () => {
		setChatMessages(many(150));
		expect(Object.keys(state.chatCompressedOld).length).toBe(50);
		// the final assistant push lands while streaming is still true — no new
		// compression runs, the existing compressed map stays untouched
		setChatStreaming(true);
		setChatMessages([...state.chatMessages, chatMsg(150)]);
		expect(state.chatMessages.length).toBe(101);
		expect(Object.keys(state.chatCompressedOld).length).toBe(50);
		// the next push after the stream re-windows everything
		setChatStreaming(false);
		setChatMessages([...state.chatMessages, chatMsg(151)]);
		expect(state.chatMessages.length).toBe(100);
		expect(Object.keys(state.chatCompressedOld).length).toBe(52);
	});

	test("filmstrip index survives compression of its source message", () => {
		setChatMessages(many(150, (i) => (i === 0 ? [artifactState("PNG-FIRST", 1000)] : undefined)));
		expect(state.chatAllArtifactStates.map((s) => s.png)).toEqual(["PNG-FIRST"]);
		expect(state.chatMessages.find((m) => m.content === chatMsg(0).content)).toBeUndefined();
		// a later duplicate of the same fingerprint does not double-enter the index
		setChatMessages([...state.chatMessages, chatMsg(150, [artifactState("PNG-FIRST", 1000)])]);
		expect(state.chatAllArtifactStates).toHaveLength(1);
	});

	test("pushing after a scroll-up re-windows incrementally without loss", () => {
		setChatMessages(many(150));
		inflateOlderChatBatch(25);
		expect(state.chatMessages.length).toBe(125);
		expect(Object.keys(state.chatCompressedOld).length).toBe(25);
		// a new push re-windows: overflow moves into compression, the old
		// compressed messages stay compressed — nothing is dropped
		setChatMessages([...state.chatMessages, chatMsg(150)]);
		expect(state.chatMessages.length).toBe(100);
		expect(Object.keys(state.chatCompressedOld).length).toBe(51);
		expect(state.chatMessages[0]?.content).toBe(chatMsg(51).content);
	});

	test("parametric provenance: publish alone keeps it, explicit clear drops it", () => {
		// the VSPTab binding pairs these — a non-designer site (demo/import/GUI
		// reload) publishes triangles without a definition, which must NOT leave
		// stale provenance behind; the binding clears it via setChatLastParametric(null)
		const def = { name: "W", stations: [{ airfoil: "NACA 2412", chord: 1 }], segments: [{ span: 2 }] };
		setChatLastParametric(def);
		publishModelTriangles([1, 2, 3]);
		expect(state.chatLastModelTriangles).toEqual([1, 2, 3]);
		expect(state.chatLastParametric).toEqual(def);
		setChatLastParametric(null);
		expect(state.chatLastParametric).toBeNull();
	});
});
