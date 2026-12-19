/**
 * Zed-style Command Mode
 * 
 * A centered modal command palette activated with ':' key.
 * Combines command execution with fuzzy search.
 * 
 * Features:
 * - Centered modal design (like Zed/VSCode)
 * - Fuzzy filtering of commands as you type
 * - Argument support for commands with parameters
 * - Inline help hints
 * - Tab completion
 * - Command history
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { PANEL_PRESETS, type PanelPreset } from "../../core/types";
import { ENGINES, AUTO_ENGINE_VALUES, isAutoEngine, engineByCommand, type EngineDef } from "../../core/engines";
import {
	openFigureStudio,
	openAlphaDist,
	addPolarToComparison,
	clearComparisonPolars,
	cycleDisplayMode,
	getBatchState,
	openExport,
	openHelp,
	openSettings,
	openSetup,
	openExerciseChooser,
	openPpar,
	openPointEditor,
	openScreener,
	openWingLlt,
	openMission,
	openStability,
	refineCurrentAirfoil,
	smoothCurrentAirfoil,
	runBatchPolarAnalysis,
	runEngineValidationComparison,
	runPolarAnalysis,
	runQuickAnalysis,
	selectAirfoil,
	setActiveTab,
	setChatShowTimestamps,
	setChatShowThinking,
	setEditorVimMode,
	setAlphaRange,
	setClRange,
	setDisplayMode,
	setEngine,
	setAutoEngine,
	setForcedTransition,
	setHingeX,
	setMach,
	setNcrit,
	setPanelPreset,
	setReynolds,
	setStatusMessage,
	setSweepMode,
	setReSweepRange,
	setMachSweepRange,
	setSweepAlpha,
	setVacc,
	setWakeLength,
	setViscousMode,
	setZenMode,
	state,
	toggleBatchMode,
	toggleZenMode,
	validationReport,
} from "../stores/appStore";
import { saveThemePreference } from "../../config/loader";
import {
	THEME_LIST,
	cycleTheme,
	getPalette,
	resolveThemeName,
	setTheme,
} from "../../config/theme";
import { syncTerminalBackgroundForTheme } from "../terminalBackground";
import { displayState, layoutEpoch } from "../stores/appStore";
import {
	closeXfoilGraphics,
	getLastActiveGraphics,
	showCpPlot,
	showGeometry,
	showPolarPlot,
	XFOIL_PLOT_LABELS,
	type XfoilPlotType,
} from "../../visualization/xfoil-graphics";
import { renderAirfoil } from "../../visualization/airfoil-renderer";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	type KittyPlacement,
	cellGridPaintDelayMs,
	clearCellGridImage,
	computePreviewPlacement,
} from "../utils/preview-placement";
import {
	deleteKittyImage,
	renderAirfoilToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import {
	ensureDatabaseInitialized,
	getAirfoilDatabase,
	toAirfoil,
	type AirfoilEntry,
} from "../../data/airfoil-database";
import { savePolarToVault, deletePolarFromVault } from "../stores/appStore";
import { scaleThickness, scaleCamber, setThickness, deflectFlap } from "../../core/geometry";
import type { Airfoil, AirfoilCoordinates, SweepVar } from "../../core/types";
import { getChatHistoryDB } from "../../data/chat-history-db";
import { isFeatureId } from "../../integrations/deps/catalog";
import {
	deleteAllChatSessions,
	deleteChatSession,
	loadChatSession,
} from "../chat-session-actions";

// =============================================================================
// Types
// =============================================================================

interface CommandDef {
	name: string;
	aliases: string[];
	description: string;
	usage: string;
	category: "nav" | "analysis" | "settings" | "compare" | "xfoil" | "file" | "app" | "vault" | "design" | "vsp" | "chat";
	hasArgs?: boolean;
	argHint?: string;
	action: (args: string[], close: () => void, quit: () => void) => void | Promise<void>;
}

export function parseFiniteNumber(value: string | undefined): number | null {
	if (value === undefined || value.trim() === "") return null;
	const parsed = Number(value.trim());
	return Number.isFinite(parsed) ? parsed : null;
}

let commandGeometryRevision = 0;

function applyCommandGeometry(
	airfoil: Airfoil,
	coordinates: AirfoilCoordinates,
	operation: string,
): Airfoil {
	commandGeometryRevision += 1;
	const modified: Airfoil = {
		...airfoil,
		id: `${airfoil.id}-${operation}-${commandGeometryRevision}`,
		name: `${airfoil.name} (${operation})`,
		source: "custom",
		coordinates,
		kulfan: undefined,
		metadata: undefined,
	};
	selectAirfoil(modified);
	return modified;
}

// =============================================================================
// Command Registry
// =============================================================================

/** A `:` command that sets the analysis engine, built from a registry entry. */
function engineCommand(e: EngineDef): CommandDef {
	return {
		name: e.command,
		aliases: [...e.aliases],
		description: `Set analysis engine to ${e.label} — ${e.blurb}`,
		usage: `:${e.command}`,
		category: "analysis",
		action: async (_args, close) => {
			setEngine(e.value);
			setStatusMessage(`Engine = ${e.value} (${e.blurb})`);
			close();
		},
	};
}

const COMMANDS: CommandDef[] = [
	{
		name: "start", aliases: ["exercises"], description: "Choose a student exercise, read offline or set up its tools",
		usage: ":start", category: "app",
		action: (_args, close) => { close(); openExerciseChooser(); },
	},
	{
		name: "setup", aliases: ["doctor"], description: "Check feature setup or select a verified CFD installation",
		usage: ":setup [feature]", category: "app", hasArgs: true, argHint: "su2, openfoam, neuralfoil, ...",
		action: (args, close) => {
			if (args.length > 1 || args[0] && !isFeatureId(args[0])) { setStatusMessage("Unknown feature. Use :setup, then f to choose a feature."); return; }
			close(); openSetup(args[0]);
		},
	},
	// Navigation
	{
		name: "airfoils",
		aliases: ["1", "af"],
		description: "Go to Airfoils tab",
		usage: ":airfoils",
		category: "nav",
		action: (_, close) => { setActiveTab("airfoils"); close(); },
	},
	{
		name: "analysis",
		aliases: ["2"],
		description: "Go to Analysis tab",
		usage: ":analysis",
		category: "nav",
		action: (_, close) => { setActiveTab("analysis"); close(); },
	},
	{
		name: "design",
		aliases: ["3", "de"],
		description: "Go to Design tab",
		usage: ":design",
		category: "nav",
		action: (_, close) => { setActiveTab("design"); close(); },
	},
	{
		name: "cfd",
		aliases: ["5"],
		description: "Go to CFD tab",
		usage: ":cfd",
		category: "nav",
		action: (_, close) => { setActiveTab("cfd"); close(); },
	},
	{
		name: "vault",
		aliases: ["6", "va"],
		description: "Go to Vault tab",
		usage: ":vault",
		category: "nav",
		action: (_, close) => { setActiveTab("vault"); close(); },
	},
	{
		name: "chat",
		aliases: ["7", "ai"],
		description: "Go to AI Chat tab",
		usage: ":chat",
		category: "nav",
		action: (_, close) => { setActiveTab("chat"); close(); },
	},
	{
		name: "git",
		aliases: ["8"],
		description: "Go to Git tab",
		usage: ":git",
		category: "nav",
		action: (_, close) => { setActiveTab("git"); close(); },
	},
	{
		name: "airfoil",
		aliases: ["pick", "selaf"],
		description: "Select airfoil by name/id",
		usage: ":airfoil <query>",
		category: "nav",
		hasArgs: true,
		argHint: "name fragment or id",
		action: (args) => {
			const query = args.join(" ").trim().toLowerCase();
			if (!query) {
				setStatusMessage("Usage: :airfoil <query>");
				return;
			}

			const entries = getAirfoilEntriesSafe();
			if (entries.length === 0) {
				setStatusMessage("Airfoil database not loaded");
				return;
			}

			const matches = findAirfoilMatches(entries, query, entries.length);

			if (matches.length === 0) {
				setStatusMessage(`No airfoil match: ${query}`);
				return;
			}

			const selected = toAirfoil(matches[0]);
			selectAirfoil(selected);
			if (matches.length > 1) {
				setStatusMessage(`Airfoil: ${selected.name} (${matches.length} matches, using first)`);
			} else {
				setStatusMessage(`Airfoil: ${selected.name}`);
			}
		},
	},
	{
		name: "afnext",
		aliases: ["nextaf"],
		description: "Select next airfoil",
		usage: ":afnext",
		category: "nav",
		action: () => {
			const entries = getAirfoilEntriesSafe();
			if (entries.length === 0) {
				setStatusMessage("Airfoil database not loaded");
				return;
			}

			const currentId = state.selectedAirfoil?.id;
			const currentIndex = currentId
				? entries.findIndex((entry) => entry.id === currentId)
				: -1;
			const nextIndex = currentIndex >= 0
				? (currentIndex + 1) % entries.length
				: 0;
			const selected = toAirfoil(entries[nextIndex]);
			selectAirfoil(selected);
			setStatusMessage(`Airfoil: ${selected.name}`);
		},
	},
	{
		name: "afprev",
		aliases: ["prevaf"],
		description: "Select previous airfoil",
		usage: ":afprev",
		category: "nav",
		action: () => {
			const entries = getAirfoilEntriesSafe();
			if (entries.length === 0) {
				setStatusMessage("Airfoil database not loaded");
				return;
			}

			const currentId = state.selectedAirfoil?.id;
			const currentIndex = currentId
				? entries.findIndex((entry) => entry.id === currentId)
				: -1;
			const prevIndex = currentIndex >= 0
				? (currentIndex - 1 + entries.length) % entries.length
				: entries.length - 1;
			const selected = toAirfoil(entries[prevIndex]);
			selectAirfoil(selected);
			setStatusMessage(`Airfoil: ${selected.name}`);
		},
	},

	// Analysis
	{
		name: "analyze",
		aliases: ["a"],
		description: "Quick single-point analysis",
		usage: ":analyze [alpha]",
		category: "analysis",
		hasArgs: true,
		argHint: "alpha (default: 5)",
		action: (args, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			const alpha = args[0] === undefined ? 5 : parseFiniteNumber(args[0]);
			if (alpha === null) {
				setStatusMessage("Invalid alpha value");
				close();
				return;
			}
			close();
			runQuickAnalysis(alpha);
		},
	},
	{
		name: "polar",
		aliases: ["p", "pol"],
		description: "Generate full polar sweep",
		usage: ":polar",
		category: "analysis",
		action: (_, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			close();
			runPolarAnalysis();
		},
	},
	{
		name: "validate",
		aliases: ["nfxf", "crosscheck"],
		description: "Run live NeuralFoil vs XFOIL side-by-side validation at current conditions",
		usage: ":validate",
		category: "analysis",
		action: async (_, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("Select an airfoil first");
				close();
				return;
			}
			setActiveTab("analysis");
			close();
			await runEngineValidationComparison();
		},
	},
	{
		name: "report",
		aliases: ["dossier"],
		description: "Export a self-contained engineering report (HTML with inline SVG / Markdown)",
		usage: ":report [html|md|both] [dir]",
		category: "file",
		hasArgs: true,
		argHint: "html | md | both [output dir]",
		action: async (args, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("Select an airfoil first to export a report");
				close();
				return;
			}
			const rawFmt = (args[0] ?? "html").toLowerCase();
			if (rawFmt !== "html" && rawFmt !== "md" && rawFmt !== "both") {
				setStatusMessage("Usage: :report [html|md|both] [dir]");
				return;
			}
			close();
			try {
				const { ensureDir, getExportDir } = await import("../../core/paths");
				const { writeEngineeringReport } = await import("../../export/engineering-report");
				const dir = args[1]?.trim() || getExportDir();
				ensureDir(dir);
				const written = await writeEngineeringReport(
					{
						airfoil: state.selectedAirfoil,
						polar: state.currentPolar,
						comparisonPolars: state.comparisonPolars,
						validation: validationReport(),
					},
					dir,
					rawFmt,
				);
				setStatusMessage(`Engineering report saved: ${written.join(", ")}`);
			} catch (err) {
				setStatusMessage(
					`Report export failed: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		},
	},
	{
		name: "batch",
		aliases: ["b", "multi"],
		description: "Toggle batch selection mode",
		usage: ":batch",
		category: "analysis",
		action: (_, close) => {
			setActiveTab("airfoils");
			toggleBatchMode();
			close();
		},
	},
	{
		name: "batchrun",
		aliases: ["br", "runbatch"],
		description: "Run batch analysis on selected airfoils",
		usage: ":batchrun",
		category: "analysis",
		action: async (_, close) => {
			const batchState = getBatchState();
			if (batchState.selectedAirfoils.size === 0) {
				setStatusMessage("No airfoils selected for batch. Use :batch first.");
				close();
				return;
			}
			const db = getAirfoilDatabase();
			const airfoils = Array.from(batchState.selectedAirfoils)
				.map(id => db.find(entry => entry.id === id))
				.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
				.map(entry => toAirfoil(entry));
			close();
			await runBatchPolarAnalysis(airfoils);
		},
	},

	// Settings
	{
		name: "set",
		aliases: ["s"],
		description: "Set analysis parameter",
		usage: ":set <param> <value>",
		category: "settings",
		hasArgs: true,
		argHint: "re|mach|ncrit|xtr|vacc|wake|engine|alpha|cl|sweep|rerange|machrange|sweepalpha|preset|timestamps|thinking|vim",
		action: (args, close) => {
			if (args.length < 2) {
				setStatusMessage("Usage: :set <param> <value>");
				return; // Don't close - let user fix
			}
			const param = args[0].toLowerCase();
			const value = args[1];
			
			switch (param) {
				case "re":
				case "reynolds": {
					// Require the entire token to be a finite number; partial values and
					// Infinity would poison every later polar run.
					const re = parseFiniteNumber(value);
					if (re === null || re <= 0) {
						setStatusMessage("Invalid Re (must be positive number)");
						return;
					}
					setReynolds(re);
					setStatusMessage(`Re = ${re >= 1e6 ? `${(re/1e6).toFixed(1)}M` : `${(re/1e3).toFixed(0)}k`}`);
					close();
					break;
				}
				case "mach":
				case "m": {
					const mach = parseFiniteNumber(value);
					if (mach === null || mach < 0 || mach > 1) {
						setStatusMessage("Invalid Mach (0-1)");
						return;
					}
					setMach(mach);
					setStatusMessage(`Mach = ${mach}`);
					close();
					break;
				}
				case "ncrit":
				case "n": {
					const ncrit = parseFiniteNumber(value);
					if (ncrit === null || ncrit < 1 || ncrit > 14) {
						setStatusMessage("Invalid Ncrit (1-14)");
						return;
					}
					setNcrit(ncrit);
					setStatusMessage(`Ncrit = ${ncrit}`);
					close();
					break;
				}
				case "xtr":
				case "trip": {
					if (["free", "off", "none"].includes(value.toLowerCase())) {
						setForcedTransition(1, 1);
						setStatusMessage("Forced transition: free (both surfaces)");
						close();
						break;
					}
					const xtrTop = parseFiniteNumber(value);
					const xtrBot = parseFiniteNumber(args[2] ?? "1");
					if (
						xtrTop === null || xtrTop < 0 || xtrTop > 1 ||
						xtrBot === null || xtrBot < 0 || xtrBot > 1
					) {
						setStatusMessage("Usage: :set xtr <top 0-1> [bot 0-1]  (1=free, or 'free')");
						return;
					}
					setForcedTransition(xtrTop, xtrBot);
					setStatusMessage(`Trip: top ${xtrTop.toFixed(2)}, bot ${xtrBot.toFixed(2)} (1=free)`);
					close();
					break;
				}
				case "vacc": {
					const v = parseFiniteNumber(value);
					if (v === null || v <= 0 || v > 1) {
						setStatusMessage("Usage: :set vacc <0.0001-1>  (XFOIL default 0.01)");
						return;
					}
					setVacc(v);
					setStatusMessage(`VPAR Vacc = ${v} (Newton accel; lower = more robust, slower)`);
					close();
					break;
				}
				case "wake":
				case "wakelength": {
					const w = parseFiniteNumber(value);
					if (w === null || w < 0.5 || w > 20) {
						setStatusMessage("Usage: :set wake <0.5-20>  (wake length/chord, default 1.0)");
						return;
					}
					setWakeLength(w);
					setStatusMessage(`VPAR wake length = ${w} chords`);
					close();
					break;
				}
				case "engine":
				case "e": {
					// Resolve against the shared registry (command name or alias).
					const def = engineByCommand(value);
					if (!def) {
						setStatusMessage(
							`Engine: ${ENGINES.map((x) => x.command).join("|")}`,
						);
						return;
					}
					setEngine(def.value);
					setStatusMessage(`Engine = ${def.value} (${def.blurb})`);
					close();
					break;
				}
				case "autoengine":
				case "auto": {
					// Automatic section analysis excludes expensive CFD engines.
					const def = engineByCommand(value);
					if (!def || !isAutoEngine(def.value)) {
						setStatusMessage(
							`Auto resolves to: ${AUTO_ENGINE_VALUES.join("|")}. Select CFD explicitly.`,
						);
						return;
					}
					setAutoEngine(def.value);
					setStatusMessage(`Auto → ${def.value} (${def.blurb})`);
					close();
					break;
				}
				case "viscous":
				case "visc":
				case "v": {
					const v = value.toLowerCase();
					const on = ["true", "1", "on", "yes"];
					const off = ["false", "0", "off", "no"];
					if (![...on, ...off].includes(v)) {
						// Was: anything unrecognized silently turned viscous OFF.
						setStatusMessage(`Invalid viscous value '${value}' (use on/off)`);
						close();
						break;
					}
					const visc = on.includes(v);
					setViscousMode(visc);
					setStatusMessage(`Viscous = ${visc ? "ON" : "OFF"}`);
					close();
					break;
				}
				case "timestamps":
				case "time": {
					const t = value.toLowerCase();
					const on = ["true", "1", "on", "yes"];
					const off = ["false", "0", "off", "no"];
					if (![...on, ...off].includes(t)) {
						setStatusMessage(`Invalid timestamps value '${value}' (use on/off)`);
						close();
						break;
					}
					const show = on.includes(t);
					setChatShowTimestamps(show);
					setStatusMessage(`Chat timestamps = ${show ? "ON" : "OFF"}`);
					close();
					break;
				}
				case "thinking": {
					const t = value.toLowerCase();
					const on = ["true", "1", "on", "yes"];
					const off = ["false", "0", "off", "no"];
					if (![...on, ...off].includes(t)) {
						setStatusMessage(`Invalid thinking value '${value}' (use on/off)`);
						close();
						break;
					}
					const show = on.includes(t);
					setChatShowThinking(show);
					setStatusMessage(`Chat thinking = ${show ? "ON" : "OFF"}`);
					close();
					break;
				}
				case "vim": {
					// The GLOBAL editor vim mode (chat composer + note editors) —
					// same shared flag as Alt+V and the settings overlay.
					const v = value.toLowerCase();
					const on = ["true", "1", "on", "yes"];
					const off = ["false", "0", "off", "no"];
					if (![...on, ...off].includes(v)) {
						setStatusMessage(`Invalid vim value '${value}' (use on/off)`);
						close();
						break;
					}
					const enabled = on.includes(v);
					setEditorVimMode(enabled);
					setStatusMessage(`Vim mode ${enabled ? "ON" : "OFF"}`);
					close();
					break;
				}
				case "alpha":
				case "a": {
					const alphaMin = parseFiniteNumber(value);
					const alphaMax = parseFiniteNumber(args[2] || "15");
					const alphaStep = parseFiniteNumber(args[3] || "1");
					if (alphaMin === null || alphaMax === null) {
						setStatusMessage("Usage: :set alpha <min> <max> [step]");
						return;
					}
					// Guard step: a NaN (e.g. ":set alpha -5 15 abc") or ≤0 step
					// would persist into settings and poison every polar sweep count.
					if (alphaStep === null || alphaStep <= 0) {
						setStatusMessage("Invalid alpha step (must be a positive number)");
						return;
					}
					setAlphaRange(alphaMin, alphaMax, alphaStep);
					setStatusMessage(`Alpha: ${alphaMin} to ${alphaMax} (step ${alphaStep})`);
					close();
					break;
				}
				case "cl": {
					const clMin = parseFiniteNumber(value);
					const clMax = parseFiniteNumber(args[2] || "1.5");
					const clStep = parseFiniteNumber(args[3] || "0.1");
					if (clMin === null || clMax === null) {
						setStatusMessage("Usage: :set cl <min> <max> [step]");
						return;
					}
					if (clStep === null || clStep <= 0) {
						setStatusMessage("Invalid CL step (must be a positive number)");
						return;
					}
					setClRange(clMin, clMax, clStep);
					setStatusMessage(`CL: ${clMin} to ${clMax} (step ${clStep})`);
					close();
					break;
				}
				case "sweep":
				case "sw": {
					const mode = value.toLowerCase();
					const map: Record<string, SweepVar> = {
						alpha: "alpha", a: "alpha",
						cl: "cl", c: "cl",
						re: "re", reynolds: "re", r: "re",
						mach: "mach", m: "mach",
					};
					const sweepMode = map[mode];
					if (!sweepMode) {
						setStatusMessage("Sweep mode: alpha | cl | re | mach");
						return;
					}
					setSweepMode(sweepMode);
					const label = {
						alpha: "Alpha (°)",
						cl: "CL (XFOIL CSEQ)",
						re: "Reynolds (log)",
						mach: "Mach (linear)",
					}[sweepMode];
					setStatusMessage(`Sweep mode: ${label}`);
					close();
					break;
				}
				case "rerange":
				case "resweep": {
					const min = parseFiniteNumber(value);
					const max = parseFiniteNumber(args[2]);
					const pts = args[3] === undefined ? undefined : parseFiniteNumber(args[3]);
					if (
						min === null || max === null || min <= 0 || max <= 0 ||
						(pts !== undefined && (pts === null || pts < 2))
					) {
						setStatusMessage("Usage: :set rerange <min> <max> [points]  (e.g. 2e5 3e6 6)");
						return;
					}
					setReSweepRange(min, max, pts);
					setStatusMessage(
						`Re sweep: ${(Math.min(min, max) / 1e6).toFixed(2)}M→${(Math.max(min, max) / 1e6).toFixed(2)}M` +
							(pts ? ` (${pts} pts)` : "") + " — :set sweep re to use",
					);
					close();
					break;
				}
				case "machrange":
				case "machsweep": {
					const min = parseFiniteNumber(value);
					const max = parseFiniteNumber(args[2]);
					const step = args[3] === undefined ? undefined : parseFiniteNumber(args[3]);
					if (
						min === null || max === null || min < 0 || max > 0.95 ||
						(step !== undefined && (step === null || step <= 0))
					) {
						setStatusMessage("Usage: :set machrange <min> <max> [step]  (0-0.95)");
						return;
					}
					setMachSweepRange(min, max, step);
					setStatusMessage(
						`Mach sweep: ${Math.min(min, max)}→${Math.max(min, max)}` +
							(step ? ` (step ${step})` : "") + " — :set sweep mach to use",
					);
					close();
					break;
				}
				case "sweepalpha":
				case "swa": {
					const a = parseFiniteNumber(value);
					if (a === null || a < -20 || a > 25) {
						setStatusMessage("Usage: :set sweepalpha <deg>  (-20 to 25)");
						return;
					}
					setSweepAlpha(a);
					setStatusMessage(`Sweep alpha (fixed for Re/Mach sweep) = ${a}°`);
					close();
					break;
				}
				case "preset":
				case "panels": {
					const presetName = value.toLowerCase() as PanelPreset;
					if (!(presetName in PANEL_PRESETS)) {
						const presets = Object.keys(PANEL_PRESETS).join("|");
						setStatusMessage(`Preset: ${presets}`);
						return;
					}
					const preset = PANEL_PRESETS[presetName];
					setPanelPreset(presetName);
					setStatusMessage(`Preset: ${presetName} (${preset.numPanels} panels)`);
					close();
					break;
				}
				default:
					setStatusMessage(`Unknown: ${param}. Try: re|mach|ncrit|engine|viscous|alpha|cl|sweep|preset`);
			}
		},
	},
	{
		name: "display",
		aliases: ["view", "mode"],
		description: "Set or cycle display mode",
		usage: ":display [cycle|braille|line|halfblock|points|graphics|webgpu|block]",
		category: "settings",
		hasArgs: true,
		argHint: "cycle|braille|line|halfblock|points|graphics|webgpu|block",
		action: (args) => {
			const sub = args[0]?.toLowerCase();
			if (!sub || sub === "cycle" || sub === "next") {
				cycleDisplayMode();
				return;
			}

			const validModes = new Set([
				"braille",
				"line",
				"halfblock",
				"points",
				"graphics",
				"webgpu",
				"block",
			]);

			if (!validModes.has(sub)) {
				setStatusMessage("Display modes: cycle|braille|line|halfblock|points|graphics|webgpu|block");
				return;
			}

			setDisplayMode(sub as typeof displayState.mode);
		},
	},
	{
		name: "settings",
		aliases: ["config", "options"],
		description: "Open settings panel",
		usage: ":settings",
		category: "settings",
		action: (_, close) => { close(); openSettings(); },
	},
	{
		name: "ppar",
		aliases: ["panels", "paneling"],
		description: "XFOIL panel control (N/P/T/R) with a live density preview",
		usage: ":ppar",
		category: "settings",
		action: (_, close) => { close(); openPpar(); },
	},
	{
		name: "screen",
		aliases: ["screener"],
		description: "Open interactive Mission-Constrained Airfoil Screener over the UIUC catalogue",
		usage: ":screen",
		category: "analysis",
		action: (_, close) => { close(); openScreener(); },
	},
	{
		name: "wing",
		aliases: ["llt"],
		description: "Open interactive 3D Prandtl Lifting-Line & ISA Flight Loads studio",
		usage: ":wing",
		category: "analysis",
		action: (_, close) => { close(); openWingLlt(); },
	},
	{
		name: "mission",
		aliases: ["breguet"],
		description: "Open interactive Mission Performance & Breguet Range/Endurance studio",
		usage: ":mission",
		category: "analysis",
		action: (_, close) => { close(); openMission(); },
	},
	{
		name: "stability",
		aliases: ["trim"],
		description: "Open interactive Longitudinal Static Stability & Trim studio (x_np, SM, δ_e)",
		usage: ":stability",
		category: "analysis",
		action: (_, close) => { close(); openStability(); },
	},
	{
		name: "refine",
		aliases: ["repanel"],
		description: "Refine the airfoil to finer geometry → saved as a new library airfoil",
		usage: ":refine [points] [name]",
		category: "design",
		action: (args, close) => {
			let n = 200;
			let nameStart = 0;
			if (args[0] && Number.isFinite(Number(args[0]))) {
				n = Number(args[0]);
				nameStart = 1;
			}
			const name = args.slice(nameStart).join(" ") || undefined;
			close();
			void refineCurrentAirfoil(n, name);
		},
	},
	{
		name: "smooth",
		aliases: ["smoo"],
		description: "Smooth the airfoil surface (GDES SMOO) — de-noise → saved as a new library airfoil",
		usage: ":smooth [strength 0-1] [iterations] [name]",
		category: "design",
		action: (args, close) => {
			// Optional leading numeric args: strength then iterations.
			let strength = 0.5;
			let iterations = 2;
			let nameStart = 0;
			if (args[0] && Number.isFinite(Number(args[0]))) {
				strength = Number(args[0]);
				nameStart = 1;
				if (args[1] && Number.isFinite(Number(args[1]))) {
					iterations = Number(args[1]);
					nameStart = 2;
				}
			}
			const name = args.slice(nameStart).join(" ") || undefined;
			close();
			void smoothCurrentAirfoil(strength, iterations, name);
		},
	},
	{
		name: "edit",
		// NOT "points" — that alias shadowed the real `:points` (AlphaDist editor), since
		// findCommand is first-match-wins and `:edit` is defined earlier.
		aliases: ["coords"],
		description: "Open the airfoil point editor (coordinate table) to edit/add points",
		usage: ":edit",
		category: "design",
		action: (_, close) => {
			close();
			if (!state.selectedAirfoil) {
				setStatusMessage("Select an airfoil first to edit its points");
				return;
			}
			openPointEditor();
		},
	},

	// Comparison
	{
		name: "compare",
		aliases: ["cmp", "comp"],
		description: "Manage polar comparison",
		usage: ":compare [add|clear|view]",
		category: "compare",
		hasArgs: true,
		argHint: "add|clear|view",
		action: (args, close) => {
			const subCmd = args[0]?.toLowerCase() || "view";
			
			switch (subCmd) {
				case "add":
				case "+":
					if (!state.currentPolar) {
						setStatusMessage("No polar to add. Generate one first with :polar");
					} else {
						addPolarToComparison();
					}
					close();
					break;
				case "clear":
				case "reset":
					clearComparisonPolars();
					close();
					break;
				default:
					// view, show, or no arg
					setActiveTab("analysis");
					setStatusMessage("Press 'c' to toggle comparison view");
					close();
					break;
			}
		},
	},
	{
		name: "add",
		aliases: ["+"],
		description: "Add current polar to comparison",
		usage: ":add",
		category: "compare",
		action: (_, close) => {
			if (!state.currentPolar) {
				setStatusMessage("No polar to add. Generate one first with :polar");
			} else {
				addPolarToComparison();
			}
			close();
		},
	},
	{
		name: "clear",
		aliases: ["clr"],
		description: "Clear comparison polars",
		usage: ":clear",
		category: "compare",
		action: (_, close) => { clearComparisonPolars(); close(); },
	},

	// Engine shortcuts — one `:` command per engine, GENERATED from the shared
	// registry so the palette always matches the settings overlay / analysis
	// panel. `:xfoil` is defined separately (it doubles as the graphics command)
	// but sets the same engine, so every engine has a discoverable `:` form.
	...ENGINES.filter((e) => e.command !== "xfoil").map(engineCommand),

	// XFOIL Graphics
	{
		name: "xfoil",
		aliases: ["xf", "x"],
		description: "Set analysis engine to XFOIL (bare) · graphics: geom/cp/polar/bl",
		usage: ":xfoil <geom|cp|cpv|polar|bl|h|ue|cf|cd|n|dt|db|close> [alpha]",
		category: "xfoil",
		hasArgs: true,
		argHint: "geom|cp|polar|bl|h|ue|cf|n|close",
		action: async (args, close) => {
			if (!args[0]) {
				// Bare `:xfoil` is what users type to mean "analyze with XFOIL" —
				// so it now SETS THE ANALYSIS ENGINE (it used to only print a
				// graphics-usage hint, leaving the engine on auto→NeuralFoil, so
				// the next `a` ran NeuralFoil despite the user "selecting" XFOIL).
				// The graphics views are still `:xfoil geom|cp|polar|bl|...`.
				setEngine("xfoil");
				setStatusMessage(
					"Engine = xfoil (analysis). Graphics: :xfoil geom|cp|polar|bl|close",
				);
				close();
				return;
			}

			const subCmd = args[0].toLowerCase();
			const airfoil = state.selectedAirfoil;

			// Export the selected airfoil to a .dat for use in your own XFOIL session.
			if (subCmd === "dat" || subCmd === "export" || subCmd === "load") {
				close();
				const { exportSelectedAirfoilForXfoil } = await import("../stores/appStore");
				await exportSelectedAirfoilForXfoil();
				return;
			}

			// Map sub-commands to XfoilPlotType for view switching on active session
			const plotTypeMap: Record<string, XfoilPlotType> = {
				h: "bl_h", ue: "bl_ue", cf: "bl_cf", cd: "bl_cd",
				n: "bl_n", dt: "bl_dt", db: "bl_db", ct: "bl_ct", rt: "bl_rt",
				cpv: "cpv",
			};

			// Check if this is a view-switch on an active XFOIL session
			const activeGfx = getLastActiveGraphics();
			if (activeGfx && (subCmd in plotTypeMap || subCmd === "cp" || subCmd === "polar" || subCmd === "bl")) {
				close();

				// Handle optional alpha parameter for cp/bl commands
				const alphaArg = args[1] === undefined ? null : parseFiniteNumber(args[1]);
				if (args[1] !== undefined && alphaArg === null) {
					setStatusMessage("Invalid alpha value");
					return;
				}
				if (alphaArg !== null && (subCmd === "cp" || subCmd === "bl" || subCmd in plotTypeMap)) {
					setStatusMessage(`Switching to alpha=${alphaArg}...`);
					await activeGfx.changeAlpha(alphaArg);
					await new Promise(r => setTimeout(r, 500)); // Wait for XFOIL to compute
				}

				let plotType: XfoilPlotType;
				if (subCmd === "cp") plotType = "cp";
				else if (subCmd === "polar") plotType = "polar";
				else if (subCmd === "bl") plotType = "bl";
				else plotType = plotTypeMap[subCmd];

				const label = XFOIL_PLOT_LABELS[plotType];
				setStatusMessage(`XFOIL: ${label}...`);
				try {
					await activeGfx.showPlot(plotType);
					setStatusMessage(`XFOIL: ${label}`);
				} catch (err) {
					setStatusMessage(`XFOIL error: ${err instanceof Error ? err.message : "Unknown"}`);
				}
				return;
			}

			// No active session — spawn a new one
			switch (subCmd) {
				case "geom":
				case "geometry":
				case "g":
					if (!airfoil) {
						setStatusMessage("No airfoil selected");
						close();
						return;
					}
					close();
					setStatusMessage("Opening XFOIL geometry...");
					try {
						const gfx = await showGeometry(airfoil);
						setStatusMessage(
							gfx.isRunning()
								? "XFOIL geometry window open"
								: "XFOIL window failed to open (no display? check $DISPLAY)",
						);
					} catch (err) {
						setStatusMessage(`XFOIL error: ${err instanceof Error ? err.message : "Unknown"}`);
					}
					break;
					
				case "cp":
				case "pressure": {
					if (!airfoil) {
						setStatusMessage("No airfoil selected");
						close();
						return;
					}
					const cpAlpha =
						args[1] === undefined
							? (state.currentResult?.alpha ?? 5)
							: parseFiniteNumber(args[1]);
					if (cpAlpha === null) {
						setStatusMessage("Invalid alpha value");
						return;
					}
					close();
					setStatusMessage(`Opening XFOIL Cp plot (alpha=${cpAlpha})...`);
					try {
						const gfx = await showCpPlot(airfoil, cpAlpha, state.analysisSettings.Re, {
							Mach: state.analysisSettings.Mach,
							Ncrit: state.analysisSettings.Ncrit,
						});
						setStatusMessage(
							gfx.isRunning()
								? "XFOIL Cp plot open — :xfoil polar/bl/h/cf/n to switch"
								: "XFOIL Cp plot failed to open (no display? check $DISPLAY)",
						);
					} catch (err) {
						setStatusMessage(`XFOIL error: ${err instanceof Error ? err.message : "Unknown"}`);
					}
					break;
				}
					
				case "polar":
				case "pol":
				case "p": {
					if (!airfoil) {
						setStatusMessage("No airfoil selected");
						close();
						return;
					}
					const s = state.analysisSettings;
					close();
					setStatusMessage("Opening XFOIL polar...");
					try {
						const gfx = await showPolarPlot(airfoil, { start: s.alphaMin, end: s.alphaMax, step: s.alphaStep }, s.Re, { Mach: s.Mach, Ncrit: s.Ncrit });
						setStatusMessage(
							gfx.isRunning()
								? "XFOIL polar open — :xfoil cp/bl/h/cf/n to switch view"
								: "XFOIL polar failed to open (no display? check $DISPLAY)",
						);
					} catch (err) {
						setStatusMessage(`XFOIL error: ${err instanceof Error ? err.message : "Unknown"}`);
					}
					break;
				}
					
				case "close":
				case "quit":
					closeXfoilGraphics();
					setStatusMessage("XFOIL windows closed");
					close();
					break;

				// BL plots need an active session (they require a computed solution)
				case "bl": case "h": case "ue": case "cf": case "cd":
				case "n": case "dt": case "db": case "ct": case "rt": case "cpv":
					setStatusMessage("No active XFOIL session. Run :xfoil polar or :xfoil cp first.");
					close();
					break;
					
				default:
					setStatusMessage("Usage: :xfoil <geom|cp|polar|bl|h|ue|cf|n|close> [alpha]");
			}
		},
	},

	{
		name: "figures",
		aliases: ["fig", "plots"],
		description: "Fullscreen 2×2 figure board of the current polar (also Shift+F)",
		usage: ":figures",
		category: "analysis",
		action: (_, close) => {
			close();
			openFigureStudio();
		},
	},
	{
		name: "points",
		aliases: ["dist", "distribution"],
		description: "Alpha point-distribution editor — place polar points per region (also Shift+D)",
		usage: ":points",
		category: "analysis",
		action: (_, close) => {
			close();
			openAlphaDist();
		},
	},
	// File
	{
		name: "export",
		aliases: ["exp"],
		description: "Export dialog, or direct: :export <csv|json|xlsx|py|plr|dat|png|svg|all> [path]",
		usage: ":export [format] [path]",
		category: "file",
		action: (args, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			// Direct one-shot export: `:export xlsx`, `:export py ~/plots`, `:export all`
			const fmt = args[0]?.toLowerCase();
			if (fmt) {
				close();
				void (async () => {
					try {
						const { exportDirect } = await import("../export-direct");
						const written = await exportDirect(fmt, args[1]);
						setStatusMessage(
							written.length
								? `Exported: ${written.join(", ")}`
								: "Nothing to export for that format (need a polar? run :polar first)",
						);
					} catch (e) {
						setStatusMessage(`Export failed: ${e instanceof Error ? e.message : e}`);
					}
				})();
				return;
			}
			close();
			openExport();
		},
	},
	{
		name: "write",
		aliases: ["w", "save"],
		description: "Export current data",
		usage: ":write, :w",
		category: "file",
		action: (_, close) => {
			if (!state.selectedAirfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			close();
			openExport();
		},
	},

	// App
	{
		name: "theme",
		aliases: ["palette"],
		description: "Switch color theme (aero-dark, terminal-native, catppuccin-mocha, tokyo-night, gruvbox-dark, light) or cycle",
		usage: ":theme [name]",
		category: "app",
		hasArgs: true,
		argHint: "aero-dark | terminal-native | catppuccin-mocha | tokyo-night | gruvbox-dark | light",
		action: (args, close) => {
			const raw = args.join(" ").trim();
			if (!raw || raw.toLowerCase() === "cycle" || raw.toLowerCase() === "next") {
				const next = cycleTheme(1);
				syncTerminalBackgroundForTheme(next.palette.bg);
				saveThemePreference(next.name);
				setStatusMessage(`Theme: ${next.label} (${next.name})`);
				close();
				return;
			}
			if (raw.toLowerCase() === "list") {
				setStatusMessage(`Themes: ${THEME_LIST.map((t) => t.id).join(", ")}`);
				close();
				return;
			}
			const resolved = resolveThemeName(raw);
			if (!resolved) {
				setStatusMessage(
					`Unknown theme "${raw}". Available: ${THEME_LIST.map((t) => t.id).join(", ")}`,
				);
				return;
			}
			const applied = setTheme(resolved);
			syncTerminalBackgroundForTheme(applied.palette.bg);
			saveThemePreference(applied.name);
			setStatusMessage(`Theme: ${applied.label} (${applied.name})`);
			close();
		},
	},
	{
		name: "zen",
		aliases: ["zoom", "maximize"],
		description: "Toggle Zen maximize mode — expand center Main viewport to full terminal width (also z)",
		usage: ":zen [on|off]",
		category: "app",
		hasArgs: true,
		argHint: "on | off (omit to toggle)",
		action: (args, close) => {
			const arg = args[0]?.trim().toLowerCase();
			if (arg === "on" || arg === "1" || arg === "true") setZenMode(true);
			else if (arg === "off" || arg === "0" || arg === "false") setZenMode(false);
			else toggleZenMode();
			close();
		},
	},
	{
		name: "quit",
		aliases: ["q", "exit"],
		description: "Quit application",
		usage: ":quit, :q",
		category: "app",
		action: (_, close, quit) => { close(); quit(); },
	},
	{
		name: "help",
		aliases: ["h", "?"],
		description: "Show help overlay",
		usage: ":help",
		category: "app",
		action: (_, close) => {
			close();
			openHelp();
		},
	},
	{
		name: "guide",
		aliases: ["overview", "about", "info"],
		description: "Show the panel guide (what this tab is + how to use it)",
		usage: ":guide",
		category: "app",
		action: async (_, close) => {
			close();
			const { toggleGuide } = await import("../stores/appStore");
			toggleGuide();
		},
	},
	{
		name: "mcp-setup",
		aliases: [],
		description: "Explicitly register AeroTUI's MCP server with supported AI agents",
		usage: ":mcp-setup",
		category: "app",
		action: async (_, close) => {
			close();
			setStatusMessage("Configuring AeroTUI MCP integrations...");
			try {
				const { setupSystemWideMCP } = await import("../../integrations/ai-cli/context");
				const result = await setupSystemWideMCP();
				if (result.errors.length > 0) {
					setStatusMessage(
						`MCP setup wrote ${result.locations.length} location(s); ${result.errors.length} failed: ${result.errors.join("; ")}`,
					);
				} else {
					setStatusMessage(
						`MCP setup complete in ${result.locations.length} location(s). Restart running AI agents to reload config.`,
					);
				}
			} catch (error) {
				setStatusMessage(`MCP setup failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		},
	},
	{
		name: "learn",
		aliases: ["theory", "manual", "docs", "curriculum"],
		description: "Open the Learn reader — aerospace theory + tool manuals (also Shift+L)",
		usage: ":learn [module-id]  (e.g. :learn how-wings-lift, :learn boundary-layer)",
		category: "app",
		hasArgs: true,
		argHint: "module id (optional — see :learnmodules)",
		action: async (args, close) => {
			close();
			const { openLearn } = await import("../stores/appStore");
			openLearn(args[0]?.trim() || undefined);
		},
	},
	{
		name: "learnmodules",
		aliases: ["lmodules"],
		description: "List the Learn course modules (ids for :learn <id>)",
		usage: ":learnmodules",
		category: "app",
		action: async (_, close) => {
			close();
			const { COURSE } = await import("../../learn/content");
			setStatusMessage(
				`Learn modules: ${COURSE.modules.map((m) => m.id).join(", ")}`,
			);
		},
	},

	// Vault commands
	{
		name: "vsave",
		aliases: ["vs"],
		description: "Save current polar to vault",
		usage: ":vsave [notes]",
		category: "vault",
		hasArgs: true,
		argHint: "notes (optional)",
		action: async (args, close) => {
			if (!state.currentPolar || !state.selectedAirfoil) {
				setStatusMessage("No polar to save. Generate one first with :polar");
				close();
				return;
			}
			const notes = args.join(" ") || "";
			close();
			try {
				const polar = await savePolarToVault(notes);
				if (polar) {
					setStatusMessage(`Saved polar to vault (${state.currentPolar.points.length} pts)`);
				} else {
					setStatusMessage("Save failed");
				}
			} catch (err) {
				setStatusMessage(`Save failed: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "vdelete",
		aliases: ["vd", "vdel"],
		description: "Delete polar from vault by ID",
		usage: ":vdelete <id>",
		category: "vault",
		hasArgs: true,
		argHint: "polar-id",
		action: async (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :vdelete <polar-id>");
				return;
			}
			const id = args[0];
			close();
			try {
				const success = await deletePolarFromVault(id);
				if (success) {
					setStatusMessage(`Deleted polar ${id}`);
				} else {
					setStatusMessage(`Polar ${id} not found`);
				}
			} catch (err) {
				setStatusMessage(`Delete failed: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},

	// Design commands (apply geometry modifications)
	{
		name: "tfac",
		aliases: ["thickness-scale"],
		description: "Scale thickness (XFOIL TFAC t/c)",
		usage: ":tfac <factor>",
		category: "design",
		hasArgs: true,
		argHint: "factor (0.5-2.0)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :tfac <factor> (e.g., :tfac 1.2)");
				return;
			}
			const factor = parseFiniteNumber(args[0]);
			if (factor === null || factor <= 0 || factor > 3) {
				setStatusMessage("Factor must be 0.1-3.0");
				return;
			}
			const airfoil = state.selectedAirfoil;
			if (!airfoil?.coordinates) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			try {
				const modified = scaleThickness(airfoil.coordinates, factor);
				applyCommandGeometry(airfoil, modified, `tfac-${factor}`);
				setStatusMessage(`Applied thickness scale ${factor}x (${modified.x.length} pts)`);
				close();
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
				close();
			}
		},
	},
	{
		name: "cfac",
		aliases: ["camber-scale"],
		description: "Scale camber (XFOIL TFAC camber)",
		usage: ":cfac <factor>",
		category: "design",
		hasArgs: true,
		argHint: "factor (0.0-3.0)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :cfac <factor> (e.g., :cfac 1.5)");
				return;
			}
			const factor = parseFiniteNumber(args[0]);
			if (factor === null || factor < 0 || factor > 3) {
				setStatusMessage("Factor must be 0.0-3.0");
				return;
			}
			const airfoil = state.selectedAirfoil;
			if (!airfoil?.coordinates) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			try {
				const modified = scaleCamber(airfoil.coordinates, factor);
				applyCommandGeometry(airfoil, modified, `cfac-${factor}`);
				setStatusMessage(`Applied camber scale ${factor}x (${modified.x.length} pts)`);
				close();
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
				close();
			}
		},
	},
	{
		name: "tset",
		aliases: ["thickness-set"],
		description: "Set thickness percentage (XFOIL TSET)",
		usage: ":tset <percent>",
		category: "design",
		hasArgs: true,
		argHint: "thickness% (4-25)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :tset <percent> (e.g., :tset 12)");
				return;
			}
			const percent = parseFiniteNumber(args[0]);
			if (percent === null || percent < 1 || percent > 30) {
				setStatusMessage("Thickness must be 1-30%");
				return;
			}
			const airfoil = state.selectedAirfoil;
			if (!airfoil?.coordinates) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			try {
				const modified = setThickness(airfoil.coordinates, percent / 100);
				applyCommandGeometry(airfoil, modified, `tset-${percent}`);
				setStatusMessage(`Applied thickness ${percent}% (${modified.x.length} pts)`);
				close();
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
				close();
			}
		},
	},
	{
		name: "flap",
		aliases: ["deflect"],
		description: "Deflect trailing edge flap",
		usage: ":flap <angle> [hinge]",
		category: "design",
		hasArgs: true,
		argHint: "angle (-25 to 25), hinge (0.6-0.95)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :flap <angle> [hinge] (e.g., :flap 10 0.75)");
				return;
			}
			const angle = parseFiniteNumber(args[0]);
			const hingeX = args[1] === undefined ? 0.75 : parseFiniteNumber(args[1]);
			if (angle === null || angle < -30 || angle > 30) {
				setStatusMessage("Angle must be -30 to 30 degrees");
				return;
			}
			if (hingeX === null || hingeX < 0.5 || hingeX > 0.99) {
				setStatusMessage("Hinge must be 0.5-0.99 chord");
				return;
			}
			const airfoil = state.selectedAirfoil;
			if (!airfoil?.coordinates) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			try {
				// hingeY defaults to 0 (on chord line)
				const modified = deflectFlap(airfoil.coordinates, hingeX, 0, angle);
				applyCommandGeometry(airfoil, modified, `flap-${angle}`);
				setStatusMessage(`Applied flap ${angle}° at ${(hingeX * 100).toFixed(0)}% chord (${modified.x.length} pts)`);
				close();
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
				close();
			}
		},
	},
	{
		name: "hmom",
		aliases: ["hinge"],
		description: "Flap hinge moment (Ch) — real viscous XFOIL FMOM",
		usage: ":hmom [hinge] [alpha]",
		category: "design",
		hasArgs: true,
		argHint: "hinge x/c (0.5-0.99, default 0.75) [alpha]",
		action: async (args, close) => {
			const hinge = args[0] === undefined ? 0.75 : parseFiniteNumber(args[0]);
			if (hinge === null || hinge < 0.5 || hinge > 0.99) {
				setStatusMessage("Hinge must be 0.5-0.99 chord");
				return;
			}
			const alpha =
				args[1] === undefined
					? (state.currentResult?.alpha ?? 5)
					: parseFiniteNumber(args[1]);
			if (alpha === null) {
				setStatusMessage("Invalid alpha value");
				return;
			}
			setHingeX(hinge);
			close();
			// Real viscous Ch via XFOIL (FNEW/FMOM); falls back to the Cp estimate.
			const { fetchHingeMoment } = await import("../stores/appStore");
			await fetchHingeMoment(alpha, hinge);
		},
	},

	// VSP (OpenVSP) commands
	{
		name: "vsp",
		aliases: ["4", "openvsp"],
		description: "Go to VSP (OpenVSP) tab",
		usage: ":vsp",
		category: "nav",
		action: (_, close) => { setActiveTab("vsp"); close(); },
	},
	{
		name: "vspstatus",
		aliases: ["vsps"],
		description: "Check OpenVSP availability",
		usage: ":vspstatus",
		category: "vsp",
		action: async (_, close) => {
			close();
			setStatusMessage("Checking OpenVSP...");
			try {
				const { VSPService } = await import("../../integrations/openvsp/service");
				const vsp = new VSPService();
				const status = await vsp.checkAvailability();
				if (status.available) {
					setStatusMessage(`OpenVSP v${status.version} available at ${status.executablePath}`);
				} else {
					setStatusMessage(`OpenVSP not available: ${status.error}`);
				}
			} catch (err) {
				setStatusMessage(`Error checking VSP: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "vspload",
		aliases: ["vspl"],
		description: "Load VSP model from file",
		usage: ":vspload <path>",
		category: "vsp",
		hasArgs: true,
		argHint: "filepath.vsp3",
		action: async (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :vspload <filepath.vsp3>");
				return;
			}
			close();
			setStatusMessage(`Loading VSP model: ${args[0]}...`);
			try {
				const { loadVspModelIntoStore } = await import("../stores/vspStore");
				await loadVspModelIntoStore(args[0]);
				setActiveTab("vsp");
				setStatusMessage(`Loaded VSP model: ${args[0]}`);
			} catch (err) {
				setStatusMessage(`Error loading VSP model: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "vspexport",
		aliases: ["vspe"],
		description: "Export current airfoil to .dat file",
		usage: ":vspexport",
		category: "vsp",
		action: async (_, close) => {
			const airfoil = state.selectedAirfoil;
			if (!airfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			close();
			setStatusMessage("Exporting airfoil...");
			try {
				const { exportAirfoilDat } = await import("../../core/airfoil");
				const { writeFileSync } = await import("fs");
				const { join } = await import("node:path");
				// Export dir (not /tmp): survives reboots, works on Windows, and
				// matches where every other export lands.
				const { getExportDir, ensureDir } = await import("../../core/paths");
				const tmpPath = join(
					ensureDir(getExportDir()),
					`${airfoil.name.replace(/\s+/g, "_")}.dat`,
				);
				const datContent = exportAirfoilDat(airfoil);
				writeFileSync(tmpPath, datContent);
				setStatusMessage(`Exported ${airfoil.name} to ${tmpPath}`);
			} catch (err) {
				setStatusMessage(`Export error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},

	// Load an external OpenFOAM case into the CFD viewer.
	{
		name: "foam",
		aliases: ["foamopen", "foamload"],
		description: "Load an OpenFOAM case to view in the CFD tab",
		usage: ":foam <case-dir-or-.foam>",
		category: "analysis",
		hasArgs: true,
		argHint: "path/to/case",
		action: async (args, close) => {
			const path = args.join(" ").trim();
			if (!path) {
				setStatusMessage("Usage: :foam <case-dir or .foam file>");
				return;
			}
			close();
			setStatusMessage(`Loading OpenFOAM case: ${path}…`);
			try {
				const { inspectCase } = await import("../../integrations/openfoam/service");
				const { setLoadedFoamCase } = await import("../stores/cfdViewerStore");
				const info = await inspectCase(path);
				if (!info.ok) {
					setStatusMessage(`Foam load failed: ${info.error}`);
					return;
				}
				setLoadedFoamCase({ dir: info.dir, fields: info.fields, label: path });
				setActiveTab("cfd");
				setStatusMessage(
					`Loaded ${info.fields.length} fields — CFD tab · f: view · Shift+F: field`,
				);
			} catch (err) {
				setStatusMessage(`Foam load error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},

	// BL Analysis command
	{
		name: "bl",
		aliases: ["boundary"],
		description: "Analyze boundary layer at current alpha",
		usage: ":bl [alpha]",
		category: "xfoil",
		hasArgs: true,
		argHint: "alpha (default: 5)",
		action: async (args, close) => {
			const airfoil = state.selectedAirfoil;
			if (!airfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			const alpha = args[0] === undefined ? 5 : parseFiniteNumber(args[0]);
			if (alpha === null) {
				setStatusMessage("Invalid alpha value");
				return;
			}
			close();
			setStatusMessage(`Analyzing BL at α=${alpha}°...`);
			try {
				const { fetchBoundaryLayerData } = await import("../stores/appStore");
				await fetchBoundaryLayerData(alpha);
				setStatusMessage(`BL analysis complete at α=${alpha}°`);
			} catch (err) {
				setStatusMessage(`BL error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "crit",
		aliases: ["cpmin", "mcrit"],
		description: "CPmin (suction peak) + critical Mach from the Cp distribution",
		usage: ":crit [alpha]",
		category: "xfoil",
		hasArgs: true,
		argHint: "alpha (default: 5)",
		action: async (args, close) => {
			const airfoil = state.selectedAirfoil;
			if (!airfoil) {
				setStatusMessage("No airfoil selected");
				close();
				return;
			}
			const alpha = args[0] === undefined ? 5 : parseFiniteNumber(args[0]);
			if (alpha === null) {
				setStatusMessage("Invalid alpha value");
				return;
			}
			close();
			setStatusMessage(`Computing CPmin / Mcrit at α=${alpha}°...`);
			try {
				// fetchCpDistribution computes CPmin + Mcrit and surfaces them.
				const { fetchCpDistribution } = await import("../stores/appStore");
				await fetchCpDistribution(alpha);
			} catch (err) {
				setStatusMessage(`Crit error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},

	// Chat History commands
	{
		name: "savechat",
		aliases: ["sc", "chatsave"],
		description: "Save current chat session",
		usage: ":savechat [name]",
		category: "chat",
		hasArgs: true,
		argHint: "session name (optional)",
		action: (args, close) => {
			close();
			// Sessions auto-persist; "save" here NAMES the current one. With no name it
			// just opens the Chat tab (was a dead command that only switched tabs).
			const name = args.join(" ").trim();
			try {
				const chatDB = getChatHistoryDB();
				if (name) {
					chatDB.updateSessionName(chatDB.getCurrentSessionId(), name);
					setStatusMessage(`Renamed current chat session to "${name}"`);
				} else {
					setActiveTab("chat");
					setStatusMessage("Use `:savechat <name>` to name the current session");
				}
			} catch (err) {
				setStatusMessage(`Save error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "loadchat",
		aliases: ["lc", "chatload"],
		description: "Load a stored chat session",
		usage: ":loadchat <id>",
		category: "chat",
		hasArgs: true,
		argHint: "session-id (number)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :loadchat <session-id>");
				return;
			}
			const sessionId = parseFiniteNumber(args[0]);
			if (sessionId === null || !Number.isInteger(sessionId) || sessionId <= 0) {
				setStatusMessage("Session ID must be a positive integer");
				return;
			}
			close();
			try {
				const session = loadChatSession(sessionId);
				if (session) {
					setActiveTab("chat");
					setStatusMessage(`Loaded session: ${session.name}`);
				} else {
					setStatusMessage(`Session not found: ${sessionId}`);
				}
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "deletechat",
		aliases: ["dc", "chatdel"],
		description: "Delete a stored chat session",
		usage: ":deletechat <id>",
		category: "chat",
		hasArgs: true,
		argHint: "session-id (number)",
		action: (args, close) => {
			if (!args[0]) {
				setStatusMessage("Usage: :deletechat <session-id>");
				return;
			}
			const sessionId = parseFiniteNumber(args[0]);
			if (sessionId === null || !Number.isInteger(sessionId) || sessionId <= 0) {
				setStatusMessage("Session ID must be a positive integer");
				return;
			}
			close();
			try {
				const result = deleteChatSession(sessionId);
				if (result.deleted) {
					setStatusMessage(
						`Deleted session: ${sessionId}${result.newSessionId ? " (started a new one)" : ""}`,
					);
				} else {
					setStatusMessage(`Session not found: ${sessionId}`);
				}
			} catch (err) {
				setStatusMessage(`Delete error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "clearchats",
		aliases: ["cc", "chatclear"],
		description: "Delete all stored chat sessions",
		usage: ":clearchats",
		category: "chat",
		action: (_, close) => {
			close();
			try {
				const result = deleteAllChatSessions();
				setStatusMessage(`Deleted ${result.deleted} chat sessions`);
			} catch (err) {
				setStatusMessage(`Clear error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "listchats",
		aliases: ["lsc", "chats"],
		description: "List all stored chat sessions",
		usage: ":listchats",
		category: "chat",
		action: (_, close) => {
			close();
			try {
				const chatDB = getChatHistoryDB();
				const sessions = chatDB.listSessions();
				if (sessions.length === 0) {
					setStatusMessage("No stored chat sessions");
				} else {
					setStatusMessage(`${sessions.length} sessions - go to Chat > History to view`);
					setActiveTab("chat");
				}
			} catch (err) {
				setStatusMessage(`List error: ${err instanceof Error ? err.message : "Unknown"}`);
			}
		},
	},
	{
		name: "chatsearch",
		aliases: ["cs", "findchat"],
		description: "Search the full chat history (also / in the chat tab)",
		usage: ":chatsearch <query>",
		category: "chat",
		hasArgs: true,
		argHint: "text to find in the history",
		action: async (args, close) => {
			close();
			setActiveTab("chat");
			const { openChatSearch } = await import("../stores/appStore");
			openChatSearch(args.join(" ").trim());
		},
	},
];

export function assertUniqueCommandKeys(
	commands: ReadonlyArray<Pick<CommandDef, "name" | "aliases">> = COMMANDS,
): void {
	const owners = new Map<string, string>();
	for (const command of commands) {
		for (const key of [command.name, ...command.aliases]) {
			const normalized = key.trim().toLowerCase();
			const owner = owners.get(normalized);
			if (owner) {
				throw new Error(`Duplicate command key '${key}' on '${owner}' and '${command.name}'`);
			}
			owners.set(normalized, command.name);
		}
	}
}

assertUniqueCommandKeys();

// Category labels for display
const CATEGORY_LABELS: Record<string, string> = {
	nav: "Navigation",
	analysis: "Analysis",
	settings: "Settings",
	compare: "Comparison",
	xfoil: "XFOIL",
	file: "File",
	app: "Application",
	vault: "Vault",
	design: "Design",
	vsp: "OpenVSP",
	chat: "Chat History",
};

const CATEGORY_COLORS: Record<string, string> = {
	nav: "#60a5fa",      // Blue
	analysis: "#34d399", // Green
	settings: "#fbbf24", // Amber
	compare: "#c084fc",  // Purple
	xfoil: "#f472b6",    // Pink
	file: "#22d3ee",     // Cyan
	app: "#9ca3af",      // Gray
	vault: "#fb7185",    // Rose
	design: "#a78bfa",   // Violet
	vsp: "#f97316",      // Orange
	chat: "#22d3ee",     // Cyan (same as file, for AI/chat)
};

// =============================================================================
// Helper Functions
// =============================================================================

function parseInput(input: string): { command: string; args: string[] } {
	const trimmed = input.trim().replace(/^:/, "");
	if (!trimmed) return { command: "", args: [] };

	// Support command:arg style (e.g. :airfoil:clarky)
	if (!trimmed.includes(" ") && trimmed.includes(":")) {
		const parts = trimmed.split(":");
		const command = (parts.shift() ?? "").toLowerCase();
		const remainder = parts.join(":").trim();
		return {
			command,
			args: remainder ? [remainder] : [],
		};
	}
	
	const parts = trimmed.split(/\s+/);
	return { command: parts[0].toLowerCase(), args: parts.slice(1) };
}

function findCommand(name: string): CommandDef | undefined {
	return COMMANDS.find(cmd => cmd.name === name || cmd.aliases.includes(name));
}

// How many command rows visible at once
const VISIBLE_ROWS = 10;

// Command preview visibility thresholds (terminal cells)
const MIN_PREVIEW_TERMINAL_WIDTH = 110;
const MIN_PREVIEW_TERMINAL_HEIGHT = 34;

// Minimum box size for Kitty overlay (terminal cells)
const MIN_KITTY_PREVIEW_WIDTH_CELLS = 36;
const MIN_KITTY_PREVIEW_HEIGHT_CELLS = 10;

// Kitty image IDs for command preview overlays
// Fixed id for the command-palette airfoil preview: re-transmitting the same id
// replaces the placement, so redraws can't leave stale duplicates smeared over
// the palette text (the "writing all over the place" / tearing).
const COMMAND_PREVIEW_IMAGE_ID = 40000;

function writeTerminalRaw(
	renderer: ReturnType<typeof useRenderer>,
	data: string,
): void {
	const internal = renderer as unknown as {
		realStdoutWrite?: (
			this: typeof process.stdout,
			chunk: string,
			encoding?: BufferEncoding,
		) => boolean;
	};

	if (typeof internal.realStdoutWrite === "function") {
		internal.realStdoutWrite.call(process.stdout, data, "utf8");
		return;
	}

	process.stdout.write(data);
}

// Get commands grouped by category
function getGroupedCommands(): { category: string; commands: CommandDef[] }[] {
	const categoryOrder = ["nav", "analysis", "settings", "compare", "xfoil", "vsp", "vault", "design", "chat", "file", "app"];
	const groups: { category: string; commands: CommandDef[] }[] = [];

	for (const cat of categoryOrder) {
		const cmds = COMMANDS.filter(c => c.category === cat);
		if (cmds.length > 0) {
			groups.push({ category: cat, commands: cmds });
		}
	}
	return groups;
}

function filterCommands(query: string): CommandDef[] {
	if (!query) return COMMANDS;
	
	const q = query.toLowerCase();
	
	return COMMANDS.filter(cmd => {
		if (cmd.name.toLowerCase().startsWith(q)) return true;
		if (cmd.aliases.some(a => a.toLowerCase().startsWith(q))) return true;
		if (cmd.description.toLowerCase().includes(q)) return true;
		return false;
	});
}

function normalizeAirfoilQuery(value: string): string {
	return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function compactAirfoilText(value: string): string {
	return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getAirfoilEntriesSafe(): AirfoilEntry[] {
	try {
		return getAirfoilDatabase();
	} catch {
		return [];
	}
}

function scoreAirfoilEntry(entry: AirfoilEntry, query: string): number {
	const id = normalizeAirfoilQuery(entry.id);
	const name = normalizeAirfoilQuery(entry.name);
	const q = normalizeAirfoilQuery(query);

	if (!q) return 0;

	const qCompact = compactAirfoilText(q);
	const idCompact = compactAirfoilText(id);
	const nameCompact = compactAirfoilText(name);

	if (id === q || idCompact === qCompact) return 1000;
	if (name === q || nameCompact === qCompact) return 950;
	if (id.startsWith(q) || idCompact.startsWith(qCompact)) return 850;
	if (name.startsWith(q) || nameCompact.startsWith(qCompact)) return 800;

	const nameWords = name.split(" ");
	if (nameWords.some((word) => word.startsWith(q))) return 740;

	if (id.includes(q) || idCompact.includes(qCompact)) return 680;
	if (name.includes(q) || nameCompact.includes(qCompact)) return 620;

	return -1;
}

function findAirfoilMatches(
	entries: AirfoilEntry[],
	query: string,
	limit = 25,
): AirfoilEntry[] {
	const q = normalizeAirfoilQuery(query);
	if (!q) return [];

	const ranked = entries
		.map((entry) => ({
			entry,
			score: scoreAirfoilEntry(entry, q),
		}))
		.filter((item) => item.score >= 0)
		.sort((a, b) => {
			if (b.score !== a.score) return b.score - a.score;
			if (a.entry.name.length !== b.entry.name.length) {
				return a.entry.name.length - b.entry.name.length;
			}
			return a.entry.name.localeCompare(b.entry.name);
		});

	return ranked.slice(0, limit).map((item) => item.entry);
}

function completionSuffix(typed: string, completion: string): string {
	const rawTyped = typed.trim();
	if (!rawTyped) return "";

	const typedLower = rawTyped.toLowerCase();
	const completionLower = completion.toLowerCase();

	if (completionLower.startsWith(typedLower)) {
		return completion.slice(rawTyped.length);
	}

	return "";
}

// =============================================================================
// Component
// =============================================================================

interface CommandModeProps {
	onClose: () => void;
	onQuit: () => void;
}

export function CommandMode(props: CommandModeProps) {
	const renderer = useRenderer();
	const terminalDimensions = useTerminalDimensions();
	const [input, setInput] = createSignal("");
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	const [scrollOffset, setScrollOffset] = createSignal(0);
	const [history, setHistory] = createSignal<string[]>([]);
	const [historyIndex, setHistoryIndex] = createSignal(-1);
	const [error, setError] = createSignal<string | null>(null);
	const [airfoilDbReadyTick, setAirfoilDbReadyTick] = createSignal(0);
	const [previewLayoutTick, setPreviewLayoutTick] = createSignal(0);
	const [previewTextSize, setPreviewTextSize] = createSignal({
		width: 56,
		height: 12,
	});
	let activeKittyPreviewImageId: number | null = null;
	let activeCellRect: KittyPlacement | null = null;
	let kittyWriteTimer: ReturnType<typeof setTimeout> | undefined;

	const clearCommandPreviewGraphics = (): void => {
		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
			kittyWriteTimer = undefined;
		}
		if (activeKittyPreviewImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
			activeKittyPreviewImageId = null;
		}
		if (activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}
	};

	const showPreviewPanel = createMemo(() => {
		const dims = terminalDimensions();
		return (
			dims.width >= MIN_PREVIEW_TERMINAL_WIDTH
			&& dims.height >= MIN_PREVIEW_TERMINAL_HEIGHT
		);
	});

	const previewAirfoil = createMemo(() => state.selectedAirfoil);
	const previewProtocol = createMemo(() => {
		if (displayState.mode !== "graphics") return "none";
		return getProtocol();
	});

	createEffect(() => {
		previewLayoutTick();
		const previewBox = renderer.root.findDescendantById("command-preview-box");
		if (!previewBox) return;

		setPreviewTextSize({
			width: Math.max(26, previewBox.width - 4),
			height: Math.max(8, previewBox.height - 3),
		});
	});

	// Crisp Kitty preview for the palette's airfoil panel, painted into the
	// (blank) command-preview-box with the same centered, border-clearing,
	// box-filling placement as the Airfoils tab (unit-tested). The list-overflow
	// fix (visibleRows) is what stopped the palette text tearing — not this.
	createEffect(() => {
		previewLayoutTick();
		void layoutEpoch(); // re-paint at the new box position after a resize settles
		showPreviewPanel();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const coords = previewAirfoil()?.coordinates;
		const shouldUseKittyOverlay =
			showPreviewPanel() &&
			state.commandModeOpen &&
			mode === "graphics" &&
			isInlineGraphicsProtocol(protocol) &&
			!!coords;

		if (!shouldUseKittyOverlay) {
			clearCommandPreviewGraphics();
			return;
		}

		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
			kittyWriteTimer = undefined;
		}

		const previousImageId = activeKittyPreviewImageId;
		const delayMs =
			protocol === "kitty" ? 32 : Math.max(50, cellGridPaintDelayMs());
		kittyWriteTimer = setTimeout(() => {
			const latestMode = displayState.mode;
			const latestProtocol = latestMode === "graphics" ? getProtocol() : "none";
			const latestCoords = previewAirfoil()?.coordinates;
			const stillValid =
				showPreviewPanel() &&
				state.commandModeOpen &&
				latestMode === "graphics" &&
				isInlineGraphicsProtocol(latestProtocol) &&
				!!latestCoords;

			if (!stillValid) {
				if (previousImageId !== null) {
					writeTerminalRaw(renderer, deleteKittyImage(previousImageId));
				}
				activeKittyPreviewImageId = null;
				if (activeCellRect !== null) {
					clearCellGridImage(renderer, activeCellRect, (d) =>
						writeTerminalRaw(renderer, d),
					);
					activeCellRect = null;
				}
				return;
			}

			const previewBox = renderer.root.findDescendantById("command-preview-box");
			if (
				!previewBox ||
				previewBox.width < MIN_KITTY_PREVIEW_WIDTH_CELLS ||
				previewBox.height < MIN_KITTY_PREVIEW_HEIGHT_CELLS
			) {
				if (previousImageId !== null) {
					writeTerminalRaw(renderer, deleteKittyImage(previousImageId));
				}
				activeKittyPreviewImageId = null;
				return;
			}

			const placement = computePreviewPlacement(previewBox);
			const imageWidthPx = Math.max(120, placement.cols * 10);
			const imageHeightPx = Math.max(72, placement.rows * 20);

			const proto = latestProtocol;
			const buf = renderAirfoilToBuffer(latestCoords, {
				width: imageWidthPx,
				height: imageHeightPx,
				showChord: true,
				lineColor: "#00ff88",
				chordColor: "#444444",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
				interpolationPoints: 1200,
			});
			const overlay = rgbaToPositionedGraphics(
				buf,
				proto,
				placement.row,
				placement.col,
				{
					cols: placement.cols,
					rows: placement.rows,
					zIndex: -5,
					imageId: COMMAND_PREVIEW_IMAGE_ID,
				},
			);

			const preDelete =
				proto === "kitty" ? deleteKittyImage(COMMAND_PREVIEW_IMAGE_ID) : "";
			writeTerminalRaw(renderer, preDelete + overlay);
			activeKittyPreviewImageId =
				proto === "kitty" ? COMMAND_PREVIEW_IMAGE_ID : null;
			activeCellRect = proto !== "kitty" ? placement : null;
		}, delayMs);
	});

	onCleanup(clearCommandPreviewGraphics);

	const previewLines = createMemo(() => {
		if (!showPreviewPanel()) return [];

		const a = previewAirfoil();
		if (!a?.coordinates) {
			return ["", "  No airfoil selected", "  Pick an airfoil in [1] Airfoils tab", ""];
		}

		const mode = displayState.mode;
		const size = previewTextSize();

		if (mode === "graphics") {
			const proto = previewProtocol();
			if (isInlineGraphicsProtocol(proto)) {
				// Box left blank; painted by the centered image overlay above.
				return Array.from({ length: size.height }, () => " ");
			}
			// Non-image protocol fallback: braille inside the modal.
			return renderAirfoil(a.coordinates, {
				mode: "braille",
				width: size.width,
				height: size.height,
				showChord: true,
				interpolationPoints: 800,
			});
		}

		const interpolationPoints = mode === "points" ? 0 : 800;
		return renderAirfoil(a.coordinates, {
			mode,
			width: size.width,
			height: size.height,
			showChord: true,
			interpolationPoints,
		});
	});

	const previewModeLabel = createMemo(() => {
		if (displayState.mode !== "graphics") return displayState.mode;
		const protocol = previewProtocol();
		if (protocol === "kitty") return "graphics (kitty)";
		if (protocol === "sixel") return "graphics (sixel)";
		if (protocol === "iterm") return "graphics (iterm)";
		return "graphics (text fallback)";
	});

	const previewModeColor = createMemo(() => {
		if (displayState.mode !== "graphics") return "#6b7280";
		const protocol = previewProtocol();
		if (protocol === "kitty" || protocol === "iterm") return "#22d3ee";
		if (protocol === "sixel") return "#f59e0b";
		return "#9ca3af";
	});

	const inputBody = createMemo(() => input().slice(1));

	const airfoilEntries = createMemo(() => {
		airfoilDbReadyTick();
		return getAirfoilEntriesSafe();
	});

	const airfoilInputContext = createMemo(() => {
		const raw = inputBody().trim();
		if (!raw) return null as null | { command: string; query: string };

		// Accept both command styles:
		// - :airfoil clarky
		// - :airfoil:clarky
		const match = raw.match(/^(airfoil|pick|selaf)(?:[\s:]+(.*))?$/i);
		if (!match) return null;

		return {
			command: match[1].toLowerCase(),
			query: (match[2] ?? "").trimStart(),
		};
	});

	const isAirfoilAutocompleteContext = createMemo(() => airfoilInputContext() !== null);

	const airfoilQueryRaw = createMemo(() => airfoilInputContext()?.query ?? "");

	const airfoilAutocompleteMatches = createMemo(() => {
		if (!isAirfoilAutocompleteContext()) return [] as AirfoilEntry[];
		const entries = airfoilEntries();
		return findAirfoilMatches(entries, airfoilQueryRaw(), entries.length);
	});

	const [airfoilSuggestionIndex, setAirfoilSuggestionIndex] = createSignal(0);

	createEffect(() => {
		airfoilQueryRaw();
		setAirfoilSuggestionIndex(0);
	});

	createEffect(() => {
		const matches = airfoilAutocompleteMatches();
		const maxIndex = Math.max(0, matches.length - 1);
		if (airfoilSuggestionIndex() > maxIndex) {
			setAirfoilSuggestionIndex(maxIndex);
		}
	});

	const showAirfoilSuggestions = createMemo(() => {
		return isAirfoilAutocompleteContext() && normalizeAirfoilQuery(airfoilQueryRaw()).length > 0;
	});

	const selectedAirfoilSuggestion = createMemo(() => {
		const matches = airfoilAutocompleteMatches();
		if (matches.length === 0) return null;
		return matches[Math.min(airfoilSuggestionIndex(), matches.length - 1)] ?? null;
	});

	const topAirfoilSuggestion = createMemo(() => {
		const matches = airfoilAutocompleteMatches();
		return matches.length > 0 ? matches[0] : null;
	});

	const inlineAirfoilCompletion = createMemo(() => {
		if (!isAirfoilAutocompleteContext()) return "";
		const query = airfoilQueryRaw();
		if (!normalizeAirfoilQuery(query)) return "";

		const top = selectedAirfoilSuggestion() ?? topAirfoilSuggestion();
		if (!top) return "";

		return completionSuffix(query, top.name);
	});

	const airfoilAutocompleteHint = createMemo(() => {
		if (!isAirfoilAutocompleteContext()) return null;
		const query = airfoilQueryRaw();
		if (!normalizeAirfoilQuery(query)) {
			return "Type airfoil name/id";
		}

		const matches = airfoilAutocompleteMatches();
		if (matches.length === 0) return "No matches";
		const active = selectedAirfoilSuggestion() ?? matches[0];
		return `Tab: ${active.name} (${matches.length} matches)`;
	});
	
	// Parse current input
	const parsed = createMemo(() => parseInput(input()));
	
	// Filter commands based on input
	const filteredCommands = createMemo(() => {
		const { command, args } = parsed();
		// If we have a complete command with args, show just that command
		const exactCmd = findCommand(command);
		if (exactCmd && args.length > 0) {
			return [exactCmd];
		}
		// Otherwise filter by partial match
		return filterCommands(command);
	});

	const commandOrSuggestionCountLabel = createMemo(() => {
		if (showAirfoilSuggestions()) {
			return `${airfoilAutocompleteMatches().length} airfoils`;
		}
		return `${filteredCommands().length} commands`;
	});
	
	// Group filtered commands by category
	const groupedCommands = createMemo(() => {
		const cmds = filteredCommands();
		const categoryOrder = ["nav", "analysis", "settings", "compare", "xfoil", "vsp", "vault", "design", "chat", "file", "app"];
		const groups: { category: string; label: string; commands: CommandDef[] }[] = [];

		for (const cat of categoryOrder) {
			const catCmds = cmds.filter(c => c.category === cat);
			if (catCmds.length > 0) {
				groups.push({
					category: cat,
					label: CATEGORY_LABELS[cat] || cat,
					commands: catCmds
				});
			}
		}
		return groups;
	});
	
	// Flatten to a list of items (headers + commands) for navigation
	type ListItem = { type: "header"; category: string; label: string } | { type: "command"; cmd: CommandDef };
	
	const flatList = createMemo((): ListItem[] => {
		const items: ListItem[] = [];
		for (const group of groupedCommands()) {
			items.push({ type: "header", category: group.category, label: group.label });
			for (const cmd of group.commands) {
				items.push({ type: "command", cmd });
			}
		}
		return items;
	});

	const visibleRows = createMemo(() => {
		// Fit the command list inside the 76%-height palette (minus header/title/
		// input/footer chrome) so it can NEVER overflow past the bottom and
		// collide with the status bar underneath. Was hardcoded 24, which spilled
		// on shorter terminals ("writing all over the place" when scrolling).
		const paletteRows = Math.floor(terminalDimensions().height * 0.76);
		const chrome = 11; // border + header + title bar + input + footer
		const fit = Math.max(4, paletteRows - chrome);
		return showPreviewPanel() ? Math.min(VISIBLE_ROWS, fit) : fit;
	});
	
	// Currently selected command (skip headers)
	const selectedCommand = createMemo(() => {
		const item = flatList()[selectedIndex()];
		if (item?.type === "command") return item.cmd;
		return undefined;
	});
	
	// Find next/previous command index (skipping headers)
	const findNextCommandIndex = (fromIndex: number, direction: 1 | -1): number => {
		const list = flatList();
		let idx = fromIndex + direction;
		while (idx >= 0 && idx < list.length) {
			if (list[idx].type === "command") return idx;
			idx += direction;
		}
		return fromIndex; // Stay in place if no command found
	};
	
	// Keep scroll in sync with selection
	const updateScroll = (newIndex: number) => {
		const rowCount = visibleRows();
		const halfVisible = Math.floor(rowCount / 2);
		let newOffset = Math.max(0, newIndex - halfVisible);
		const maxOffset = Math.max(0, flatList().length - rowCount);
		newOffset = Math.min(newOffset, maxOffset);
		setScrollOffset(newOffset);
	};
	
	// Execute command
	const executeCommand = () => {
		const { command, args } = parsed();
		
		// If no command typed, execute the selected command from the list
		if (!command) {
			const selected = selectedCommand();
			if (selected) {
				// Add to history
				const historyEntry = `:${selected.name}`;
				const newHistory = [historyEntry, ...history().filter(h => h !== historyEntry)].slice(0, 50);
				setHistory(newHistory);
				setHistoryIndex(-1);
				setError(null);
				selected.action([], props.onClose, props.onQuit);
			} else {
				props.onClose();
			}
			return;
		}
		
		// Add to history
		const newHistory = [input(), ...history().filter(h => h !== input())].slice(0, 50);
		setHistory(newHistory);
		setHistoryIndex(-1);
		
		// Find and execute
		const cmd = findCommand(command);
		if (cmd) {
			setError(null);
			if (isAirfoilAutocompleteContext()) {
				const suggestion = selectedAirfoilSuggestion();
				if (suggestion) {
					cmd.action([suggestion.name], props.onClose, props.onQuit);
					return;
				}
			}
			cmd.action(args, props.onClose, props.onQuit);
		} else {
			// Abbreviated/partial command (e.g. ":pp" while ":ppar" is highlighted):
			// run the focused suggestion shown in the list instead of erroring.
			// Any typed args are passed straight through (e.g. ":ref 200").
			const selected = selectedCommand();
			if (selected) {
				setError(null);
				selected.action(args, props.onClose, props.onQuit);
			} else {
				setError(`Unknown command: ${command}`);
			}
		}
	};
	
	// Tab completion
	const applyCompletion = () => {
		if (isAirfoilAutocompleteContext()) {
			const suggestion = selectedAirfoilSuggestion() ?? topAirfoilSuggestion();
			if (suggestion) {
				setInput(`:airfoil ${suggestion.name}`);
				setError(null);
				return;
			}
		}

		const cmd = selectedCommand();
		if (cmd) {
			const { args } = parsed();
			if (args.length > 0) {
				setInput(`:${cmd.name} ${args.join(" ")}`);
			} else {
				setInput(`:${cmd.name}${cmd.hasArgs ? " " : ""}`);
			}
		}
	};
	
	// Move selection
	const moveSelection = (direction: 1 | -1) => {
		const list = flatList();
		if (list.length === 0) return;
		
		// Find next command in direction
		const newIdx = findNextCommandIndex(selectedIndex(), direction);
		if (newIdx !== selectedIndex()) {
			setSelectedIndex(newIdx);
			updateScroll(newIdx);
		}
	};
	
	// Keyboard handler - MUST consume all keys to prevent leaking to other views
	useKeyboard((key) => {
		// Command-mode-local shortcuts. NOTE: Ctrl+V is deliberately NOT bound
		// here — Task 4 binds it to paste inside the shared editors.
		if (key.ctrl && (key.name === "j" || key.name === "down")) {
			const entries = getAirfoilEntriesSafe();
			if (entries.length === 0) {
				setStatusMessage("Airfoil database not loaded");
				return;
			}

			const currentId = state.selectedAirfoil?.id;
			const currentIndex = currentId
				? entries.findIndex((entry) => entry.id === currentId)
				: -1;
			const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % entries.length : 0;
			const selected = toAirfoil(entries[nextIndex]);
			selectAirfoil(selected);
			setStatusMessage(`Airfoil: ${selected.name}`);
			return;
		}

		if (key.ctrl && (key.name === "k" || key.name === "up")) {
			const entries = getAirfoilEntriesSafe();
			if (entries.length === 0) {
				setStatusMessage("Airfoil database not loaded");
				return;
			}

			const currentId = state.selectedAirfoil?.id;
			const currentIndex = currentId
				? entries.findIndex((entry) => entry.id === currentId)
				: -1;
			const prevIndex = currentIndex >= 0
				? (currentIndex - 1 + entries.length) % entries.length
				: entries.length - 1;
			const selected = toAirfoil(entries[prevIndex]);
			selectAirfoil(selected);
			setStatusMessage(`Airfoil: ${selected.name}`);
			return;
		}

		// Handle all navigation keys - consume them here
		switch (key.name) {
			case "escape":
				props.onClose();
				return;
				
			case "return":
				executeCommand();
				return;
				
			case "tab":
				applyCompletion();
				return;
				
			case "up":
				if (showAirfoilSuggestions()) {
					setAirfoilSuggestionIndex((idx) => Math.max(0, idx - 1));
					return;
				}
				moveSelection(-1);
				return;

			case "down":
				if (showAirfoilSuggestions()) {
					const matches = airfoilAutocompleteMatches();
					setAirfoilSuggestionIndex((idx) => Math.min(matches.length - 1, idx + 1));
					return;
				}
				moveSelection(1);
				return;

			case "k":
				if (key.ctrl) return;
				if (input() === ":" || input() === "") {
					moveSelection(-1);
					return;
				}
				break;
				
			case "j":
				if (key.ctrl) return;
				if (input() === ":" || input() === "") {
					moveSelection(1);
					return;
				}
				break;
				
			case "backspace":
				if (input().length > 1) {
					setInput(input().slice(0, -1));
				} else {
					setInput(":");
				}
				setSelectedIndex(0);
				setScrollOffset(0);
				setError(null);
				return;
		}
		
		// Handle text input
		if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
			if (input() === "" && key.sequence === ":") {
				setInput(":");
			} else {
				setInput(input() + key.sequence);
			}
			// Reset selection to first command when typing
			const list = flatList();
			const firstCmdIdx = list.findIndex(item => item.type === "command");
			setSelectedIndex(firstCmdIdx >= 0 ? firstCmdIdx : 0);
			setScrollOffset(0);
			setError(null);
		}
	});
	
	// Initialize with : and select first command
	onMount(() => {
		if (!input()) setInput(":");
		// Select first command (skip first header)
		const list = flatList();
		const firstCmdIdx = list.findIndex(item => item.type === "command");
		if (firstCmdIdx >= 0) setSelectedIndex(firstCmdIdx);

		void (async () => {
			try {
				await ensureDatabaseInitialized();
				setAirfoilDbReadyTick((value) => value + 1);
			} catch {
				// Database may be unavailable in minimal/testing environments.
			}
		})();
	});
	
	// Visible slice of the list
	const visibleItems = createMemo(() => {
		const list = flatList();
		const start = scrollOffset();
		return list.slice(start, start + visibleRows());
	});
	
	// Check if we can scroll
	const canScrollUp = () => !showAirfoilSuggestions() && scrollOffset() > 0;
	const canScrollDown = () => !showAirfoilSuggestions() && scrollOffset() + visibleRows() < flatList().length;
	const palette = () => getPalette();
	const modalBg = () => palette().bg ?? palette().surface;
	
	return (
		<box
			position="absolute"
			top="12%"
			left="12%"
			width="76%"
			height="76%"
			zIndex={200}
			border
			borderColor={palette().borderFocused}
			backgroundColor={modalBg()}
			flexDirection="column"
			overflow="hidden"
		>
			{/* Header */}
			<box
				height={1}
				backgroundColor={palette().secondary}
				paddingLeft={2}
				paddingRight={2}
				flexDirection="row"
				justifyContent="space-between"
				flexShrink={0}
			>
				<text fg={palette().onAccent} flexShrink={0} attributes={TextAttributes.BOLD}>Command Mode</text>
				<text fg={palette().onAccent} flexShrink={0}>
					{terminalDimensions().width >= 140
						? "↑/↓:navigate  Ctrl+J/K:airfoil  Tab:complete  Enter:run  Esc:close"
						: "Tab:complete Enter:run Esc:close"}
				</text>
			</box>
			
			{/* Input line */}
			<box
				height={3}
				paddingLeft={2}
				paddingRight={2}
				paddingTop={1}
				borderColor={palette().border}
				border={["bottom"]}
				backgroundColor={palette().surface}
				flexDirection="column"
			>
				<box flexDirection="row">
					<text fg={palette().accent} attributes={TextAttributes.BOLD}>:</text>
					<text fg={palette().primary} attributes={TextAttributes.BOLD}>{inputBody()}</text>
					<text fg={palette().primary} attributes={TextAttributes.BOLD}>█</text>
					<Show when={inlineAirfoilCompletion().length > 0}>
						<text fg={palette().dim}>{inlineAirfoilCompletion()}</text>
					</Show>
					<box flexGrow={1} />
					<Show when={airfoilAutocompleteHint() ?? selectedCommand()?.hasArgs}>
						<text fg={palette().muted}>{airfoilAutocompleteHint() ?? selectedCommand()?.argHint}</text>
					</Show>
				</box>
				<Show when={error()}>
					<text fg={palette().error}>{error()}</text>
				</Show>
			</box>
			
			{/* Scroll up indicator (always reserved to keep preview position stable) */}
			<box height={1} paddingLeft={2} backgroundColor={modalBg()}>
				<Show
					when={canScrollUp()}
					fallback={<text fg={palette().dim}>{"  "}</text>}
				>
					<text fg={palette().secondary}>{"  ▲ more above"}</text>
				</Show>
			</box>
			
			{/* Command list with category headers */}
			<box
				flexDirection="column"
				paddingLeft={1}
				paddingRight={1}
				backgroundColor={modalBg()}
				height={showPreviewPanel() ? visibleRows() + 1 : undefined}
				flexGrow={showPreviewPanel() ? undefined : 1}
			>
				<Show
					when={showAirfoilSuggestions()}
					fallback={
						<>
							<For each={visibleItems()}>
								{(item) => {
									if (item.type === "header") {
										const catColor = CATEGORY_COLORS[item.category] || "#888888";
										return (
											<box height={1} paddingLeft={1}>
												<text fg={catColor} attributes={TextAttributes.BOLD}>
													{"━━━ "}{item.label}{" ━━━"}
												</text>
											</box>
										);
									}

									const cmd = item.cmd;
									const itemIndex = flatList().indexOf(item);
									const isSelected = () => itemIndex === selectedIndex();
									const catColor = CATEGORY_COLORS[cmd.category] || "#888888";

									return (
										<box
											height={1}
											paddingLeft={2}
											paddingRight={1}
											backgroundColor={isSelected() ? "#3730a3" : "transparent"}
											flexDirection="row"
											alignItems="center"
										>
											<text fg={isSelected() ? "#fbbf24" : "#4b5563"}>
												{isSelected() ? "▸" : " "}
											</text>
											<text fg={isSelected() ? "#fbbf24" : catColor} attributes={isSelected() ? TextAttributes.BOLD : 0}>
												{" :"}{cmd.name}
											</text>
											<Show when={cmd.aliases.length > 0 && cmd.aliases[0] !== cmd.name}>
												<text fg={isSelected() ? "#a78bfa" : "#6b7280"}>{" "}:{cmd.aliases[0]}</text>
											</Show>
											<text fg={isSelected() ? "#818cf8" : "#4b5563"}>{" — "}</text>
											<text fg={isSelected() ? "#e0e7ff" : "#9ca3af"}>{cmd.description}</text>
											<box flexGrow={1} />
										</box>
									);
								}}
							</For>

							<Show when={filteredCommands().length === 0}>
								<box paddingLeft={2} paddingTop={1}>
									<text fg="#6b7280">No matching commands</text>
								</box>
							</Show>
						</>
					}
				>
					<For each={airfoilAutocompleteMatches().slice(0, visibleRows())}>
						{(entry, idx) => {
							const isSelected = () => idx() === airfoilSuggestionIndex();
							return (
								<box
									height={1}
									paddingLeft={2}
									paddingRight={1}
									backgroundColor={isSelected() ? "#0d3b2e" : "transparent"}
									flexDirection="row"
									alignItems="center"
								>
									<text fg={isSelected() ? "#34d399" : "#4b5563"}>{isSelected() ? "▸" : " "}</text>
									<text fg={isSelected() ? "#34d399" : "#9ca3af"} attributes={isSelected() ? TextAttributes.BOLD : TextAttributes.NONE}>
										{entry.name}
									</text>
									<text fg="#4b5563">{"  ["}{entry.id}{"]"}</text>
								</box>
							);
						}}
					</For>

					<Show when={airfoilAutocompleteMatches().length > visibleRows()}>
						<box height={1} paddingLeft={2}>
							<text fg="#6b7280">...
								 {airfoilAutocompleteMatches().length - visibleRows()} more matches
							</text>
						</box>
					</Show>
				</Show>
			</box>
			
			{/* Scroll down indicator (always reserved to keep preview position stable) */}
			<box height={1} paddingLeft={2} backgroundColor={modalBg()}>
				<Show
					when={canScrollDown()}
					fallback={<text fg={palette().dim}>{"  "}</text>}
				>
					<text fg={palette().secondary}>{"  ▼ more below"}</text>
				</Show>
			</box>

			{/* Airfoil preview area (uses remaining vertical space when terminal allows) */}
			<Show when={showPreviewPanel()}>
				<box
					id="command-preview-box"
					flexGrow={1}
					border
					borderColor="#2b2b45"
					marginLeft={1}
					marginRight={1}
					marginTop={1}
					paddingLeft={1}
					paddingRight={1}
					overflow="hidden"
					onSizeChange={() => setPreviewLayoutTick((value) => value + 1)}
				>
					<box
						height={1}
						paddingTop={0}
						flexDirection="row"
						justifyContent="space-between"
					>
						<text fg="#34d399" attributes={TextAttributes.BOLD}>
							Preview
						</text>
						<text fg={previewModeColor()}>{previewModeLabel()}</text>
					</box>

					<Show
						when={previewAirfoil()?.coordinates}
						fallback={
							<box flexGrow={1} justifyContent="center" alignItems="center">
								<text fg="#6b7280">
									Select an airfoil in [1] Airfoils to preview here
								</text>
							</box>
						}
					>
						<box flexDirection="column" flexGrow={1} overflow="hidden">
							<For each={previewLines()}>
								{(line) => <text fg="#00ff88">{line}</text>}
							</For>
						</box>
					</Show>
				</box>
			</Show>

			{/* Footer with context */}
			<box
				height={2}
				paddingLeft={2}
				paddingRight={2}
				paddingTop={1}
				borderColor={palette().border}
				border={["top"]}
				backgroundColor={palette().surface}
				flexDirection="row"
				justifyContent="space-between"
			>
				<box flexDirection="row" gap={2}>
					<Show when={state.selectedAirfoil}>
						<text fg="#34d399">{state.selectedAirfoil?.name}</text>
					</Show>
					<Show when={!state.selectedAirfoil}>
						<text fg="#6b7280">(no airfoil)</text>
					</Show>
					<Show when={state.currentPolar}>
						<text fg="#60a5fa">│ polar ready</text>
					</Show>
					<Show when={state.comparisonPolars.length > 0}>
						<text fg="#c084fc">│ {state.comparisonPolars.length} comparing</text>
					</Show>
				</box>
				<text fg="#6b7280">{commandOrSuggestionCountLabel()} │ Re={state.analysisSettings.Re >= 1e6 ? `${(state.analysisSettings.Re/1e6).toFixed(1)}M` : `${(state.analysisSettings.Re/1e3).toFixed(0)}k`}</text>
			</box>
		</box>
	);
}

// =============================================================================
// Exports
// =============================================================================

export { COMMANDS, parseInput, findCommand, filterCommands };
