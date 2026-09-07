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
	closeChatHelp,
	closeChatSearch,
	closeHelp,
	closeSetup,
	closeGlobalSearch,
	closeLearn,
	closeModelPalette,
	closeSettings,
	closeTutorialList,
	getBatchSelectionCount,
	getComparisonPolars,
	inflateOlderChatBatch,
	isAutoSaveEnabled,
	isBatchSelected,
	nextTab,
	openChatHelp,
	openGlobalSearch,
	openHelp,
	openSetup,
	openLearn,
	openModelPalette,
	openSettings,
	openTutorialList,
	prevTab,
	setPanelParams,
	publishModelTriangles,
	removePolarFromComparison,
	resetChatScrollback,
	runBatchPolarAnalysis,
	setActiveTab,
	setAlphaRange,
	setAutoSavePolars,
	setChatLastParametric,
	setChatMessages,
	setChatShowTimestamps,
	setChatShowThinking,
	setChatStreaming,
	setChatStreamingResponse,
	setChatSessionId,
	setEditorVimMode,
	setEngine,
	appendChatThinking,
	resetChatThinking,
	advanceWorkingFrame,
	WORKING_SPINNER_GLYPHS,
	selectAirfoil,
	selectFocusedPanel,
	setCurrentPolar,
	setFocusedPanel,
	setGitDiffOpen,
	setInputMode,
	setReynolds,
	setSettingsEditing,
	setStatusMessage,
	state,
	toggleBatchMode,
	toggleBatchSelect,
	toggleHelp,
	toggleSettings,
	topOverlayScope,
} from "../../tui/stores/appStore";
import type { ChatArtifactModelState } from "../../chat/artifacts";
import { generateNACA4 } from "../../core/airfoil";
import type { PanelParameters, Polar } from "../../core/types";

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
	closeChatHelp();
	closeChatSearch();
	closeHelp();
	closeGlobalSearch();
	closeLearn();
	closeModelPalette();
	closeSettings();
	closeTutorialList();
}

beforeEach(() => {
	closeSetup();
	closeAllOverlays();
	clearComparisonPolars();
	clearBatchSelection();
	setCurrentPolar(null);
	if (getBatchState().batchMode) toggleBatchMode();
	setActiveTab("airfoils");
});

describe("overlay predicates (useGuardedKeyboard's source of truth)", () => {
	test("setup blocks base keys and graphics above other overlays", () => {
		openHelp(); openSetup("su2");
		expect(anyBlockingOverlayOpen()).toBe(true);
		expect(topOverlayScope()).toBe("setup");
		closeSetup(); expect(topOverlayScope()).toBe("help"); closeHelp();
	});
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

	test("global search, model palette, and tutorial list block base handlers", () => {
		openGlobalSearch();
		expect(topOverlayScope()).toBe("global-search");
		closeGlobalSearch();

		openModelPalette("opencode");
		expect(topOverlayScope()).toBe("model-palette");
		closeModelPalette();

		openTutorialList();
		expect(topOverlayScope()).toBe("tutorial-list");
		closeTutorialList();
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

describe("settings editing flag (Section-8 F7 authoritative scope)", () => {
	test("setSettingsEditing flips the authoritative flag", () => {
		expect(state.settingsEditingOpen).toBe(false);
		setSettingsEditing(true);
		expect(state.settingsEditingOpen).toBe(true);
		setSettingsEditing(false);
		expect(state.settingsEditingOpen).toBe(false);
	});

	test("close/open/toggle/tab-transition all clear the flag (no stale Esc deferral)", () => {
		openSettings();
		setSettingsEditing(true);
		closeSettings();
		expect(state.settingsEditingOpen).toBe(false);

		openSettings();
		setSettingsEditing(true);
		toggleSettings();
		expect(state.settingsEditingOpen).toBe(false);
		expect(state.settingsOpen).toBe(false);

		openSettings();
		setSettingsEditing(true);
		setActiveTab("vault");
		expect(state.settingsEditingOpen).toBe(false);

		openSettings();
		setSettingsEditing(true);
		openSettings();
		expect(state.settingsEditingOpen).toBe(false);
		expect(state.settingsOpen).toBe(true);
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

	test("nextTab and prevTab use the full tab cleanup action", () => {
		for (const cycle of [nextTab, prevTab]) {
			setActiveTab("analysis");
			setFocusedPanel("main");
			selectFocusedPanel();
			setInputMode(true);
			setGitDiffOpen(true);

			cycle();

			expect(state.selectedPanel).toBeNull();
			expect(state.inputMode).toBe(false);
			expect(state.gitDiffOpen).toBe(false);
		}
	});
});

describe("tab switch closes chat-owned blocking overlays", () => {
	test("leaving Chat closes the agent-help overlay so base keys stay unblocked", () => {
		setActiveTab("chat");
		openChatHelp("resolve");
		expect(state.chatHelpOpen).toBe(true);
		expect(state.chatHelpTool).toBe("resolve");
		expect(anyBlockingOverlayOpen()).toBe(true);
		expect(topOverlayScope()).toBe("chat-help");

		setActiveTab("analysis");

		expect(state.chatHelpOpen).toBe(false);
		expect(state.chatHelpTool).toBeNull();
		expect(anyBlockingOverlayOpen()).toBe(false);
	});

	test("nextTab/prevTab route through the same cleanup — chat help cannot survive a cycle", () => {
		setActiveTab("chat");
		openChatHelp("resolve");
		nextTab();
		expect(state.chatHelpOpen).toBe(false);
		expect(state.chatHelpTool).toBeNull();
		expect(anyBlockingOverlayOpen()).toBe(false);

		setActiveTab("chat");
		openChatHelp("resolve");
		prevTab();
		expect(state.chatHelpOpen).toBe(false);
		expect(state.chatHelpTool).toBeNull();
		expect(anyBlockingOverlayOpen()).toBe(false);
	});

	test("re-entering Chat does not resurrect a closed help overlay", () => {
		setActiveTab("chat");
		openChatHelp("resolve");
		setActiveTab("git");
		expect(state.chatHelpOpen).toBe(false);

		setActiveTab("chat");
		expect(state.chatHelpOpen).toBe(false);
		expect(state.chatHelpTool).toBeNull();
		expect(anyBlockingOverlayOpen()).toBe(false);
	});
});

describe("chat request cancellation", () => {
	test("keeps one active controller and ignores stale completion cleanup", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			beginChatRequest: () => AbortController;
			cancelActiveChatRequest: () => boolean;
			completeChatRequest: (controller: AbortController) => boolean;
			isChatRequestActive: (controller: AbortController) => boolean;
		};
		expect(store.beginChatRequest).toBeFunction();
		expect(store.cancelActiveChatRequest).toBeFunction();
		expect(store.completeChatRequest).toBeFunction();
		expect(store.isChatRequestActive).toBeFunction();

		const first = store.beginChatRequest();
		const second = store.beginChatRequest();
		expect(first.signal.aborted).toBe(true);
		expect(store.isChatRequestActive(second)).toBe(true);
		expect(store.completeChatRequest(first)).toBe(false);
		expect(store.isChatRequestActive(second)).toBe(true);
		expect(store.completeChatRequest(second)).toBe(true);
		expect(store.isChatRequestActive(second)).toBe(false);
	});

	test("reports active requests and cancellation is idempotent", async () => {
		const store = await import("../../tui/stores/appStore");
		expect(store.hasActiveChatRequest()).toBe(false);
		const controller = store.beginChatRequest();
		expect(store.hasActiveChatRequest()).toBe(true);
		expect(store.cancelActiveChatRequest()).toBe(true);
		expect(controller.signal.aborted).toBe(true);
		expect(store.hasActiveChatRequest()).toBe(false);
		expect(store.cancelActiveChatRequest()).toBe(false);
	});

	test("leaving Chat aborts its active request and clears streaming state", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			beginChatRequest: () => AbortController;
		};
		expect(store.beginChatRequest).toBeFunction();
		setActiveTab("chat");
		setChatStreaming(true);
		setChatStreamingResponse("partial");
		const controller = store.beginChatRequest();

		setActiveTab("analysis");

		expect(controller.signal.aborted).toBe(true);
		expect(state.chatStreaming).toBe(false);
		expect(state.chatStreamingResponse).toBe("");
	});

	test("replacing the Chat session aborts its active request even when the ID is unchanged", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			beginChatRequest: () => AbortController;
		};
		expect(store.beginChatRequest).toBeFunction();
		setChatSessionId(1);
		const controller = store.beginChatRequest();

		setChatSessionId(1);

		expect(controller.signal.aborted).toBe(true);
	});
});

describe("airfoil result ownership", () => {
	test("selecting another airfoil clears the previous polar", () => {
		const first = generateNACA4("0012");
		selectAirfoil(first);
		setCurrentPolar(polar(first.name));
		expect(state.currentPolar?.airfoil.name).toBe(first.name);

		selectAirfoil(generateNACA4("2412"));
		expect(state.currentPolar).toBeNull();
	});

	test("selection and condition changes invalidate captured analysis context", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			captureAnalysisContext: () => { generation: number; airfoilId: string } | null;
			isAnalysisContextCurrent: (context: { generation: number; airfoilId: string }) => boolean;
		};
		expect(store.captureAnalysisContext).toBeFunction();
		expect(store.isAnalysisContextCurrent).toBeFunction();
		selectAirfoil(generateNACA4("0012"));
		const selectedContext = store.captureAnalysisContext();
		expect(selectedContext).not.toBeNull();
		expect(store.isAnalysisContextCurrent(selectedContext!)).toBe(true);

		selectAirfoil(generateNACA4("2412"));
		expect(store.isAnalysisContextCurrent(selectedContext!)).toBe(false);

		const conditionContext = store.captureAnalysisContext();
		expect(conditionContext).not.toBeNull();
		setReynolds(state.analysisSettings.Re + 1);
		expect(store.isAnalysisContextCurrent(conditionContext!)).toBe(false);
	});

	test("changing analysis conditions clears results computed for old conditions", () => {
		const airfoil = generateNACA4("0012");
		selectAirfoil(airfoil);
		setCurrentPolar(polar(airfoil.name));
		expect(state.currentPolar).not.toBeNull();

		setReynolds(state.analysisSettings.Re + 1);
		expect(state.currentPolar).toBeNull();
	});

	test("late analysis publishers are ignored after their context becomes stale", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			publishIfAnalysisCurrent: (
				context: { generation: number; airfoilId: string },
				publish: () => void,
			) => boolean;
		};
		expect(store.publishIfAnalysisCurrent).toBeFunction();
		selectAirfoil(generateNACA4("0012"));
		const context = store.captureAnalysisContext()!;
		selectAirfoil(generateNACA4("2412"));
		let published = false;

		expect(store.publishIfAnalysisCurrent(context, () => (published = true))).toBe(false);
		expect(published).toBe(false);
	});
});

describe("panel parameter changes invalidate results (F6)", () => {
	const panelParams = (): PanelParameters => ({
		numPanels: 200,
		bunching: 1,
		teLeDensityRatio: 1,
		refinedAreaLocation: 0,
	});

	test("setPanelParams clears the current result and polar before publishing", () => {
		const airfoil = generateNACA4("0012");
		selectAirfoil(airfoil);
		setCurrentPolar(polar(airfoil.name));
		expect(state.currentPolar).not.toBeNull();

		setPanelParams(panelParams());

		expect(state.currentPolar).toBeNull();
		expect(state.analysisSettings.panelParams).toEqual(panelParams());
	});

	test("setPanelParams(null) clears the override AND invalidates like every other setting", () => {
		const airfoil = generateNACA4("0012");
		selectAirfoil(airfoil);
		setCurrentPolar(polar(airfoil.name));
		setPanelParams(panelParams());
		expect(state.analysisSettings.panelParams).toEqual(panelParams());

		setPanelParams(null);

		expect(state.analysisSettings.panelParams).toBeUndefined();
		expect(state.currentPolar).toBeNull();
	});

	test("an equal (no-op) change still invalidates — matching setMach/setNcrit policy", () => {
		const airfoil = generateNACA4("0012");
		selectAirfoil(airfoil);
		setCurrentPolar(polar(airfoil.name));
		setPanelParams(panelParams());
		setCurrentPolar(polar(airfoil.name));
		expect(state.currentPolar).not.toBeNull();

		setPanelParams(panelParams()); // same value again

		expect(state.currentPolar).toBeNull();
	});
});

describe("airfoil action key ownership (F3)", () => {
	test("batch mode takes 'a'/'p' away from the App's single-airfoil handlers", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			shouldRunAirfoilActionKey: (tab: string, batchMode: boolean, hasSelected: boolean) => boolean;
		};
		expect(store.shouldRunAirfoilActionKey).toBeFunction();

		// Batch mode on: the browser owns 'a' (select all) and Shift+P (batch
		// polar) — the App's quick-analysis/polar handlers must not fire at all.
		expect(store.shouldRunAirfoilActionKey("airfoils", true, true)).toBe(false);
		expect(store.shouldRunAirfoilActionKey("analysis", true, true)).toBe(false);

		// Batch mode off: airfoils/analysis with a selection run the actions.
		expect(store.shouldRunAirfoilActionKey("airfoils", false, true)).toBe(true);
		expect(store.shouldRunAirfoilActionKey("analysis", false, true)).toBe(true);

		// Other tabs or no selection never run them.
		expect(store.shouldRunAirfoilActionKey("design", false, true)).toBe(false);
		expect(store.shouldRunAirfoilActionKey("vault", false, true)).toBe(false);
		expect(store.shouldRunAirfoilActionKey("airfoils", false, false)).toBe(false);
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

describe("global editor vim mode", () => {
	test("defaults off and setEditorVimMode flips it", () => {
		expect(state.editorVimMode).toBe(false);
		setEditorVimMode(true);
		expect(state.editorVimMode).toBe(true);
		setEditorVimMode(false);
		expect(state.editorVimMode).toBe(false);
	});

	test("the chat-only vim flag no longer exists", () => {
		expect("chatVimMode" in state).toBe(false);
		expect((state as unknown as Record<string, unknown>).chatVimMode).toBeUndefined();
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

	test("batch completion selects the airfoil that owns the published polar", async () => {
		const previous = { ...state.analysisSettings };
		const previousAutoSave = isAutoSaveEnabled();
		const previousTab = state.activeTab;
		const previousStatus = state.statusMessage;
		const previousComparisons = [...getComparisonPolars()];
		selectAirfoil(generateNACA4("0012"));
		setAutoSavePolars(false);
		setEngine("analytical");
		setAlphaRange(0, 0, 1);
		try {
			await runBatchPolarAnalysis([generateNACA4("2412")]);
			expect(state.currentPolar).not.toBeNull();
			expect(state.selectedAirfoil?.id).toBe(state.currentPolar?.airfoil.id);
			expect(state.selectedAirfoil?.name).toBe("NACA 2412");
		} finally {
			setAutoSavePolars(previousAutoSave);
			setEngine(previous.engine);
			setAlphaRange(previous.alphaMin, previous.alphaMax, previous.alphaStep);
			selectAirfoil(null);
			setCurrentPolar(null);
			clearComparisonPolars();
			for (const polar of previousComparisons) addPolarToComparison(polar);
			setStatusMessage(previousStatus);
			setActiveTab(previousTab);
		}
	});
});

describe("batch Vault auto-save", () => {
	test("initializes Vault once when auto-save is enabled but Vault is not ready", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			prepareBatchVaultAutoSave: (options: {
				enabled: boolean;
				initialized: boolean;
				initialize: () => Promise<boolean>;
			}) => Promise<boolean>;
		};
		expect(store.prepareBatchVaultAutoSave).toBeFunction();
		let initializeCalls = 0;

		const ready = await store.prepareBatchVaultAutoSave({
			enabled: true,
			initialized: false,
			initialize: async () => {
				initializeCalls++;
				return true;
			},
		});

		expect(ready).toBe(true);
		expect(initializeCalls).toBe(1);
	});

	test("skips initialization when auto-save is disabled or Vault is already ready", async () => {
		const store = (await import("../../tui/stores/appStore")) as typeof import("../../tui/stores/appStore") & {
			prepareBatchVaultAutoSave: (options: {
				enabled: boolean;
				initialized: boolean;
				initialize: () => Promise<boolean>;
			}) => Promise<boolean>;
		};
		expect(store.prepareBatchVaultAutoSave).toBeFunction();
		let initializeCalls = 0;
		const initialize = async () => {
			initializeCalls++;
			return true;
		};

		expect(await store.prepareBatchVaultAutoSave({ enabled: false, initialized: false, initialize })).toBe(false);
		expect(await store.prepareBatchVaultAutoSave({ enabled: true, initialized: true, initialize })).toBe(true);
		expect(initializeCalls).toBe(0);
	});
});

describe("overlay-clear contract (the painter-over-carousel bug)", () => {
	test("isAnyOverlayOpen sees the design gallery, compare and figure studio", async () => {
		const store = await import("../../tui/stores/appStore");
		expect(store.isAnyOverlayOpen()).toBe(false);
		store.openExerciseChooser();
		expect(store.isAnyOverlayOpen()).toBe(true);
		expect(store.topOverlayScope()).toBe("exercise-chooser");
		store.closeExerciseChooser();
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
