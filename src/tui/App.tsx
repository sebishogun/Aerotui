/**
 * Main AeroTUI Application Component
 */

import { useKeyboard, useRenderer } from "@opentui/solid";
import {
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
	untrack,
} from "solid-js";
import type { TabId } from "../core/types";
import { isCfdEngine } from "../core/engines";
import { closePersistentSession } from "../analysis/xfoil/persistent-wrapper";
import { shutdownXfoilPool } from "../analysis/xfoil/pool";
import { terminateAllXfoil } from "../analysis/xfoil/wrapper";
import { shutdownNeuralFoil } from "../analysis/neuralfoil/python-bridge";
import { clearVspSessionModel, shutdownVSPAero } from "../integrations/openvsp/service";
import {
	closeXfoilGraphics,
	showCpPlot,
	showGeometry,
	showPolarPlot,
} from "../visualization/xfoil-graphics";
import { CommandMode } from "./components/CommandMode";
import { GlobalSearchOverlay } from "./components/GlobalSearchOverlay";
import { ModelPalette } from "./components/ModelPalette";
import type { AICliTool } from "../integrations/ai-cli";
import { prefetchAgentCommandHelp } from "../integrations/ai-cli/commands";
import { handleExerciseChooserCtrlCKey, handleGlobalCtrlCKey, handleGlobalEscapeKey, handleGlobalVimModeKey } from "./global-interrupt-keys";
import {
	handleAnalysisGraphicsChord,
	type AnalysisGraphicsDeps,
} from "./analysis-graphics-keys";
import { installAppShutdown } from "./shutdown";
import { shutdownSetupSessions } from "./setup-session";
import { SetupOverlay } from "./components/SetupOverlay";
import { ExerciseChooser } from "./components/ExerciseChooser";
import { ExportOverlay } from "./components/ExportOverlay";
import { PparOverlay } from "./components/PparOverlay";
import { PointEditorOverlay } from "./components/PointEditorOverlay";
import { ScreenerOverlay } from "./components/ScreenerOverlay";
import { WingLltOverlay } from "./components/WingLltOverlay";
import { MissionOverlay } from "./components/MissionOverlay";
import { StabilityOverlay } from "./components/StabilityOverlay";
import { HelpOverlay } from "./components/HelpOverlay";
import { GuideOverlay } from "./components/GuideOverlay";
import { LearnOverlay } from "./components/LearnOverlay";
import {
	createSessionPersistenceScheduler,
	loadSession,
	mergeAnalysisSettings,
	type TuiSession,
} from "./session";
import { loadConfig, saveThemePreference } from "../config/loader";
import { SnapshotGallery } from "./components/design/SnapshotGallery";
import { FeaHistoryOverlay } from "./components/FeaHistoryOverlay";
import { FeaExplainOverlay } from "./components/FeaExplainOverlay";
import { DesignCompare } from "./components/design/DesignCompare";
import { AlphaDistEditor } from "./components/AlphaDistEditor";
import { FigureStudio } from "./components/FigureStudio";
import { createAirfoil } from "../core/airfoil";
import { Layout } from "./components/Layout";
import { SettingsOverlay } from "./components/SettingsOverlay";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import {
	bumpLayoutEpoch,
	closeCommandMode,
	closeGlobalSearch,
	openGlobalSearch,
	closeModelPalette,
	setAgentModel,
	agentModels,
	openTutorialList,
	restoreExerciseChooser,
	closeTutorialList,
	cycleDisplayMode,
	cycleFocusLeft,
	cycleFocusRight,
	engageFocusedPanelFromKeyboard,
	fetchBoundaryLayerData,
	nextTab,
	openCommandMode,
	openExport,
	openSettings,
	prevTab,
	runPolarAnalysis,
	runQuickAnalysis,
	selectAirfoil,
	setFigureSettings,
	setActiveTab,
	setAnalysisSetting,
	setEditorVimMode,
	setStatusMessage,
	shouldRunAirfoilActionKey,
	isPanelEngaged,
	state,
	batchState,
	toggleHelp,
	toggleGuide,
	toggleZenMode,
	openLearn,
	setSessionRestored,
	isAnyOverlayOpen,
	cancelActiveChatRequest,
} from "./stores/appStore";
import { cancelCfdRun } from "./stores/cfdViewerStore";
import { cfdControls } from "./stores/cfdControlsStore";
import { AirfoilsTab } from "./tabs/AirfoilsTab";
import { AnalysisTab } from "./tabs/AnalysisTab";
import { ChatTab } from "./tabs/ChatTab";
import { CfdTab } from "./tabs/CfdTab";
import { DesignTab } from "./tabs/DesignTab";
import { GitTab } from "./tabs/GitTab";
import { VaultTab } from "./tabs/VaultTab";
import { VSPTab } from "./tabs/VSPTab";
import { restoreTerminalAfterShutdown, syncTerminalBackgroundForTheme } from "./terminalBackground";
import { cycleTheme } from "../config/theme";
import { TutorialOverlay, TutorialList } from "./components/TutorialOverlay";
import { startTutorial, isTutorialActive, handleTutorialEvent } from "../tutorials/store";

export { AnalysisTab };

// =============================================================================
// Tab Content Selector
// =============================================================================

// GitTab is now imported from './tabs/GitTab'

const analysisGraphicsDeps: AnalysisGraphicsDeps = {
	fetchBoundaryLayerData,
	showCpPlot,
	showPolarPlot,
	setStatusMessage,
};

function getTabContent(tabId: TabId) {
	// Each tab is a function that builds its {browser, main, results} panels and
	// owns its internal signals. Call it untracked so this memo depends only on
	// `tabId` — otherwise a tab's own state changes would recompute the memo and
	// re-run the tab from scratch, wiping its local state (this is what made the
	// Design tab revert to "modify" the instant you pressed `i` for inverse mode,
	// because handleModeChange touched state the re-run then reset).
	switch (tabId) {
		case "airfoils":
			return untrack(AirfoilsTab);
		case "analysis":
			return untrack(AnalysisTab);
		case "design":
			return untrack(DesignTab);
		case "vault":
			return untrack(VaultTab);
		case "vsp":
			return untrack(VSPTab);
		case "git":
			return untrack(GitTab);
		case "chat":
			return untrack(ChatTab);
		case "cfd":
			return untrack(CfdTab);
		default:
			return untrack(AirfoilsTab);
	}
}

// =============================================================================
// Main App Component
// =============================================================================

export function App() {
	const renderer = useRenderer();
	// App mounts >10 listeners across persistent overlays and active tabs (both
	// keyboard handlers on keyInput and resize handlers on renderer); raise the
	// Node EventEmitter warning ceiling so stderr never writes into the live PTY.
	renderer.setMaxListeners?.(64);
	renderer.keyInput.setMaxListeners?.(64);

	const [sessionLoaded, setSessionLoaded] = createSignal(false);
	const sessionPersistence = createSessionPersistenceScheduler();
	// One shutdown path for the in-app quit and the terminal signals (wired in
	// src/index.tsx): flush the session BEFORE the renderer is destroyed, run
	// each cleanup step once, restore the terminal, set the conventional exit
	// status. Re-entrant: a second request (a signal while quitting, or a quit
	// while a signal shuts down) joins the same in-flight shutdown.
	const shutdown = installAppShutdown({
		renderer,
		shutdownOwnedWork: terminateAllXfoil,
		flushSession: sessionPersistence.flush,
		cleanup: async () => {
			cancelActiveChatRequest();
			cancelCfdRun();
			closeXfoilGraphics();
			shutdownNeuralFoil();
			await Promise.allSettled([closePersistentSession(), shutdownXfoilPool(), shutdownVSPAero(), shutdownSetupSessions(), cfdControls.dispose()]);
			clearVspSessionModel();
		},
		restoreTerminal: () => restoreTerminalAfterShutdown(),
		setExitCode: (code) => {
			process.exitCode = code;
		},
	});
	const requestExit = (code = 0): void => {
		void shutdown.requestShutdown(code);
	};
	// Persist the session (debounced) whenever tab / airfoil / settings change.
	createEffect(() => {
		const snapshot: TuiSession = {
			activeTab: state.activeTab,
			airfoilName: state.selectedAirfoil?.name,
			analysisSettings: { ...state.analysisSettings },
			figureSettings: JSON.parse(JSON.stringify(state.figureSettings)),
			editorVimMode: state.editorVimMode,
			exerciseChooserDismissed: state.exerciseChooserDismissed,
		};
		if (!sessionLoaded()) return;
		sessionPersistence.schedule(snapshot);
	});
	onCleanup(() => {
		void sessionPersistence.flush().catch(() => {});
	});

	// On airfoil selection, preview only ordinary engines. Restoring a saved CFD
	// selection must wait for an explicit Analyze/Generate action.
	// Results panel never empty: on airfoil selection run one cheap point
	// (analytical/NeuralFoil answer in ~ms; the honest source tag shows which).
	// Keyed on "no result yet", NOT the airfoil name: selectAirfoil always
	// clears currentResult, so a name-dedup left the panel blank forever when
	// the user re-selected the airfoil they were already on.
	// Auto-analyze a freshly-selected airfoil ONCE. Without the per-airfoil guard the
	// effect re-fired on every loading flip while currentResult stayed null, so a
	// persistent failure (xfoil with no binary, a Kulfan-fit failure, an airfoil with
	// no coordinates) span in a hot retry loop spamming errors.
	let lastAutoAnalyzedId: string | null = null;
	createEffect(() => {
		const af = state.selectedAirfoil;
		if (!sessionLoaded() || !state.exerciseChooserDismissed || isAnyOverlayOpen() || !af || isCfdEngine(state.analysisSettings.engine)) return;
		if (!state.currentResult && !state.loading && af.id !== lastAutoAnalyzedId) {
			lastAutoAnalyzedId = af.id;
			void runQuickAnalysis(5);
		}
	});

	onMount(() => {
		// Set up renderer options
		renderer.setBackgroundColor("#0a0a1a");

		// --- Session restore ("remember, don't reset") -------------------------
		// Reopen on the last tab with the last airfoil + analysis settings;
		// first run preselects NACA 2412 so a/p work immediately instead of the
		// analysis keys being dead until something is browsed.
		void loadSession().then((sess) => {
			// Precedence: built-in defaults < ~/.config/aerotui/config.toml
			// [analysis] (the user's chosen defaults, incl. default engine) <
			// session.json (last-used state). Delete session.json to fall back
			// to your configured defaults.
			const cfg = loadConfig();
			const fileDefaults = cfg.analysis ?? {};
			if (cfg.figures) setFigureSettings(cfg.figures);
			const merged = mergeAnalysisSettings({
				...fileDefaults,
				...(sess.analysisSettings ?? {}),
			});
			for (const [k, v] of Object.entries(merged))
				setAnalysisSetting(k as keyof typeof merged, v as never);
			if (sess.figureSettings) setFigureSettings(sess.figureSettings);
			if (sess.activeTab) setActiveTab(sess.activeTab);
			// Booleans only: parseSession already dropped anything else.
			if (sess.editorVimMode !== undefined) setEditorVimMode(sess.editorVimMode);
			if (sess.airfoilName && !state.selectedAirfoil) {
				try {
					selectAirfoil(createAirfoil(sess.airfoilName));
				} catch {
					/* library-only name and no database yet — skip the restore */
				}
			}
			restoreExerciseChooser(sess.exerciseChooserDismissed);
			setSessionLoaded(true);
			setSessionRestored();
		});

		// Re-paint in-terminal images after a window resize/maximise SETTLES. The box
		// layout lags the resize event, so debounce: bump the layout epoch ~150 ms
		// after the last resize, by which point boxes have their final size AND
		// position and every painter can re-measure + re-paint at the right place.
		let resizeSettle: ReturnType<typeof setTimeout> | undefined;
		const onResize = (): void => {
			if (resizeSettle) clearTimeout(resizeSettle);
			resizeSettle = setTimeout(() => bumpLayoutEpoch(), 150);
		};
		const emitter = renderer as unknown as {
			on?: (event: string, cb: () => void) => void;
			off?: (event: string, cb: () => void) => void;
		};
		emitter.on?.("resize", onResize);
		onCleanup(() => {
			if (resizeSettle) clearTimeout(resizeSettle);
			emitter.off?.("resize", onResize);
		});
	});

	// Agent help is useful after choosing Chat; other exercises need no agent probes.
	let agentHelpPrefetched = false;
	createEffect(() => {
		if (!sessionLoaded() || !state.exerciseChooserDismissed || state.activeTab !== "chat" || agentHelpPrefetched) return;
		agentHelpPrefetched = true;
		void prefetchAgentCommandHelp().catch(() => { /* Chat can refresh this later. */ });
	});

	// Global keyboard handler
	useKeyboard((key) => {
		// Alt+V toggles the GLOBAL editor vim mode (chat composer + note editors)
		// from anywhere — free navigation, focused inputs, blocking overlays and
		// note editors included. Runs FIRST so it wins over the git-diff guard
		// below (which only means to protect plain 'v' display-cycling), the
		// overlay early-return and the input-mode block; stopPropagation keeps
		// the open overlay's / input's own handler from double-toggling.
		if (handleGlobalVimModeKey(key)) return;

		// The git tab's native diff view is modal: q must CLOSE the diff (the tab
		// handles it), and t/v/e must not open overlays / cycle the display over
		// it. Without this, `q` while viewing a diff QUIT the whole app.
		if (state.gitDiffOpen && (key.name === "q" || key.name === "t" || key.name === "v" || key.name === "e")) {
			return;
		}
		if (handleGlobalEscapeKey(key)) return;

		// The chooser rejects control chords itself. Route its Ctrl+C before
		// the overlay return, retaining the shared interrupt policy and any
		// higher overlay's keyboard ownership.
		if (handleExerciseChooserCtrlCKey(key, requestExit)) return;

		// Don't process other keys when overlays are open — this prevents keys
		// leaking to underlying views ('t' opening the tutorial list, digits
		// switching tabs, 'q' QUITTING, all while an overlay is up). Derived
		// from the same single source of truth as the painters/keyboard guards;
		// the old hand-maintained list here was missing every overlay added
		// since (gallery, compare, figure studio) — the third copy of this bug.
		if (isAnyOverlayOpen()) {
			return;
		}

		// Tutorial mode - send events to tutorial system but DON'T block normal key handling
		// This allows actions like 'a' (analyze), '/' (search), etc. to work during tutorial
		if (isTutorialActive()) {
			// Send key to tutorial system for trigger matching (may advance tutorial)
			handleTutorialEvent({
				type: "key",
				key: key.name,
				ctrl: key.ctrl,
				shift: key.shift,
			});
			// Don't return - let keys fall through to normal handlers so actions work
		}

		// Block panel navigation during input mode (e.g., search)
		if (state.inputMode) {
			if (handleGlobalCtrlCKey(key, requestExit)) return;
			// When numeric input is active (typing a value), block ALL keys here
			// so digits 1-7 pass through to the component's typing handler
			if (state.numericInputActive) {
				return;
			}
			// Allow Tab-key tab switching and command mode during input mode.
			// Digits deliberately DO NOT switch tabs here: they belong to the
			// focused input — airfoil names are full of them ("naca 2412",
			// "ag18") and this hijack was the second half of the "typed ag18,
			// analyzed ag19" bug (the browser had its own copy, also removed).
			switch (key.name) {
				case "tab":
					if (key.shift) {
						prevTab();
					} else {
						nextTab();
					}
					return;
			}
			// Do NOT open the command palette from inside a focused text input: ':'
			// is a printable character (it was being inserted into the chat/search box
			// AND popping the palette over it), and Ctrl+P belongs to the input. Esc
			// out first — the base handler below opens the palette when not in input.
			return;
		}

		// Help toggle - check sequence for shifted '?' character
		if (key.sequence === "?") {
			toggleHelp();
			return;
		}

		// Learn (theory + tool manuals reader) — Shift+L, or :learn. Works
		// everywhere (lowercase 'l' is panel focus, so the reader uses Shift).
		if (key.sequence === "L") {
			openLearn();
			return;
		}

		// Panel guide ('i' = intro/info). Only in free-nav (no panel locked) and not
		// on tabs where `i` is already a tab action (git=init, vsp=install,
		// design=inverse). `:guide` works everywhere regardless.
		if (
			key.name === "i" &&
			!state.inputMode &&
			!state.selectedPanel &&
			state.activeTab !== "git" &&
			state.activeTab !== "vsp" &&
			state.activeTab !== "design" &&
			state.activeTab !== "cfd"
		) {
			toggleGuide();
			return;
		}

		// Tab switching
		switch (key.name) {
			case "1":
				setActiveTab("airfoils");
				break;
			case "2":
				setActiveTab("analysis");
				break;
			case "3":
				setActiveTab("design");
				break;
			case "4":
				setActiveTab("vsp");
				break;
			case "5":
				setActiveTab("cfd");
				break;
			case "6":
				setActiveTab("vault");
				break;
			case "7":
				setActiveTab("chat");
				break;
			case "8":
				setActiveTab("git");
				break;
			case "tab":
				// Block global tab navigation when a component handles Tab locally
				if (state.tabKeyLocal) break;
				if (key.shift) {
					prevTab();
				} else {
					nextTab();
				}
				break;

			// Panel focus. cycleFocusLeft/Right already no-op during input mode and
			// while a panel is selected (h/l then fall through to the locked panel's
			// own handler), so we do NOT gate on tabKeyLocal here: that flag only
			// claims the Tab key, and gating h/l on it stranded you on a focused-but-
			// unlocked centre panel (e.g. after Esc on the VSP create screen, where
			// the view keeps tabKeyLocal set while focused — h/l then did nothing).
			case "h":
			case "left":
				if (!key.ctrl) cycleFocusLeft();
				break;
			case "l":
			case "right":
				if (!key.ctrl) cycleFocusRight();
				break;

			// Enter locks the focused panel for interaction (lazygit "enter a
			// pane"): nav locks, the panel's own controls take over. Only fires in
			// free-nav mode — once engaged, Enter falls through to the panel.
			case "return":
				if (engageFocusedPanelFromKeyboard()) {
					key.stopPropagation();
				}
				break;

			// Command mode (vim-style :). Ctrl+p is the documented "command
			// palette" chord — the ':' CommandMode absorbed the old palette.
			case ":":
				openCommandMode();
				break;


			// Settings
			case "s":
				if (key.ctrl) {
					openSettings();
				}
				break;

			// Tutorial selector
			case "t":
				// On the Analysis tab with the main panel engaged, `t` is the polar
				// points toggle (toggleShowAllPoints) — don't ALSO open the tutorial
				// list (both handlers used to fire on the same key). Esc/back out of
				// the panel, or use `:help` on other tabs, to reach the tutorials.
				if (
					!key.ctrl &&
					!key.shift &&
					!(state.activeTab === "analysis" && isPanelEngaged("main"))
				) {
					openTutorialList();
				}
				break;

			// Quit
			case "q":
				// The Git tab's native diff claims q (and d) to CLOSE the diff —
				// both handlers fire for the same key (all global listeners run),
				// so without this guard pressing q in the diff QUITS the app too.
				if (!key.ctrl && !key.shift && !(state.activeTab === "git" && state.gitDiffOpen)) {
					requestExit();
				}
				break;

			// Global display mode toggle [v]
			// Note: In analysis tab browser panel, 'v' toggles viscous mode instead
			// Note: In design tab, 'v' is handled locally with its own modes
			// Note: On the CFD tab, 'v' opens ParaView (CfdTab) — don't ALSO cycle here
			case "v":
				if (
					state.activeTab !== "design" &&
					state.activeTab !== "cfd" &&
					!(state.activeTab === "analysis" && isPanelEngaged("browser"))
				) {
					cycleDisplayMode();
				}
				break;

			// Airfoil actions (works on airfoils OR analysis tab). Batch mode owns
			// these keys in the browser ('a' selects all, Shift+P runs the batch
			// polar) — both global listeners fire for the same key, so the guard
			// here is the single-owner contract.
			case "a":
				if (shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
					runQuickAnalysis();
				}
				break;

			case "p":
				// Ctrl+p = the documented "command palette" chord; the ':'
				// CommandMode absorbed the old palette. (Still global in batch mode.)
				if (key.ctrl) {
					openCommandMode();
					return;
				}
				// Shift+P = native XFOIL polar (VPLO) window. The standard
				// shifted-letter parse arrives here as { name: "p", shift: true },
				// so the graphics chord must run BEFORE the plain in-TUI polar —
				// the old inline branch under case "P" never fired for that parse
				// and Shift+P silently re-ran the polar instead.
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				if (shouldRunAirfoilActionKey(state.activeTab, batchState.batchMode, state.selectedAirfoil !== null)) {
					// Generate the polar with the selected engine and render it IN the
					// TUI (cycle the plots with "."). We deliberately do NOT pop XFOIL's
					// native X11 graphics windows here: on a floating WM they sit ON TOP
					// of the terminal and hide the in-TUI plots — which is exactly why
					// `x` then `p` looked like "the graphs don't draw". The XFOIL native
					// windows are still available explicitly via Shift+O/C/P.
					runPolarAnalysis();
				}
				break;
			case "e":
				// Only the free-nav export shortcut; when a panel is engaged, `e` is
				// the panel's own (e.g. the Chat agent's effort cycle).
				if (state.selectedAirfoil && !state.selectedPanel) {
					openExport();
				}
				break;

			// [Shift+G] Go-to-last in browser (handled by AirfoilBrowser)
			// Note: lowercase 'g' is left to components (browser=gg, git=lazygit)
			case "G":
				// Let browser handle G (go to last item) - do nothing here
				// The AirfoilBrowser component handles this
				break;

			// XFOIL Graphics: [Shift+O] for geometry, [Shift+C] for Cp.
			// Gated to airfoils/analysis like Shift+C — the same key on other
			// tabs belongs to that tab (the Shift+C/Design-Compare collision).
			case "O":
			case "o":
				if (state.activeTab !== "airfoils" && state.activeTab !== "analysis") break;
				if (key.shift && state.selectedAirfoil) {
					setStatusMessage("Opening XFOIL geometry window...");
					showGeometry(state.selectedAirfoil)
						.then((gfx) => {
							// A bad-DISPLAY spawn leaves the process dead — report the
							// failure instead of a false "window open" (isRunning is the
							// liveness signal the callers used to ignore).
							setStatusMessage(
								gfx.isRunning()
									? "XFOIL geometry window open (close with 'q' in XFOIL)"
									: "XFOIL window failed to open (no display? check $DISPLAY)",
							);
						})
						.catch((err) => {
							setStatusMessage(`XFOIL error: ${err.message}`);
						});
				}
				break;
			case "C":
			case "c":
			case "B":
			case "b":
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				break;
			case "P":
				// Uppercase-name compatibility: some terminals report Shift+P as
				// { name: "P", shift: true }. Same single-owner chord — the launch
				// logic lives in handleAnalysisGraphicsChord, not here.
				if (handleAnalysisGraphicsChord(key, analysisGraphicsDeps)) return;
				break;

			// Zen / maximize viewport toggle — hides Browser + Results so Main fills 100% width
			case "z":
				if (!key.ctrl && !key.shift && !key.meta) {
					toggleZenMode();
				}
				break;
		}

		if (handleGlobalCtrlCKey(key, requestExit)) return;

		// Ctrl+T cycles curated themes reactively & persists to config.toml
		if (key.ctrl && key.name === "t") {
			const next = cycleTheme(1);
			syncTerminalBackgroundForTheme(next.palette.bg);
			saveThemePreference(next.name);
			setStatusMessage(`Theme: ${next.label} (${next.name})`);
		}

		// Ctrl+F — global fuzzy finder (airfoils + tabs) from anywhere
		if (key.ctrl && key.name === "f") {
			openGlobalSearch();
		}

	});

	// Get current tab content
	const tabContent = createMemo(() => getTabContent(state.activeTab));

	// Overlay content
	const overlay = createMemo(() => {
		if (state.setupOpen) return <SetupOverlay />;
		if (state.exerciseChooserOpen) return <ExerciseChooser />;
		if (state.helpOpen) {
			return <HelpOverlay />;
		}
		if (state.designSnapshotsOpen) {
			return <SnapshotGallery />;
		}
		if (state.feaHistoryOpen) {
			return <FeaHistoryOverlay />;
		}
		if (state.feaExplainOpen) {
			return <FeaExplainOverlay />;
		}
		if (state.designCompareOpen) {
			return <DesignCompare />;
		}
		if (state.alphaDistOpen) {
			return <AlphaDistEditor />;
		}
		if (state.figureStudioOpen) {
			return <FigureStudio />;
		}
		if (state.guideOpen) {
			return <GuideOverlay />;
		}
		if (state.learnOpen) {
			return <LearnOverlay />;
		}
		if (state.settingsOpen) {
			return <SettingsOverlay />;
		}
		if (state.exportOpen) {
			return <ExportOverlay />;
		}
		if (state.pparOpen) {
			return <PparOverlay />;
		}
		if (state.pointEditorOpen) {
			return <PointEditorOverlay />;
		}
		if (state.screenerOpen) {
			return <ScreenerOverlay />;
		}
		if (state.wingLltOpen) {
			return <WingLltOverlay />;
		}
		if (state.missionOpen) {
			return <MissionOverlay />;
		}
		if (state.stabilityOpen) {
			return <StabilityOverlay />;
		}
		return null;
	});

	return (
		<>
			<Layout
				tabBar={<TabBar />}
				leftPanel={tabContent().browser}
				centerPanel={tabContent().main}
				rightPanel={tabContent().results}
				statusBar={<StatusBar />}
				overlay={overlay()}
			/>
			<Show when={state.commandModeOpen}>
				<CommandMode
					onClose={closeCommandMode}
					onQuit={requestExit}
				/>
			</Show>
			<Show when={state.globalSearchOpen}>
				<GlobalSearchOverlay onClose={closeGlobalSearch} />
			</Show>
			<Show when={state.modelPaletteOpen && state.modelPaletteTool}>
				<ModelPalette
					tool={state.modelPaletteTool as AICliTool}
					current={agentModels()[state.modelPaletteTool as string]}
					onSelect={(model) => setAgentModel(state.modelPaletteTool as string, model)}
					onClose={closeModelPalette}
				/>
			</Show>
			{/* Tutorial overlays */}
			<TutorialOverlay />
			<Show when={state.tutorialListOpen}>
				<TutorialList
					onSelect={(tutorialId) => {
						closeTutorialList();
						startTutorial(tutorialId);
					}}
					onClose={closeTutorialList}
				/>
			</Show>
		</>
	);
}
