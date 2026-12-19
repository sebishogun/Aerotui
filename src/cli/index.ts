#!/usr/bin/env bun
/**
 * AeroTUI CLI Entry Point
 *
 * Usage:
 *   aerotui           - Launch the TUI
 *   aerotui --mcp     - Start MCP server for AI integration
 *   aerotui analyze   - Command-line analysis tools
 *   aerotui polar     - Generate polar data
 *   aerotui cp        - Get Cp distribution
 *   aerotui bl        - Get boundary layer data
 *   aerotui design    - Inverse design
 */

import "./upng-shim"; // MUST be first — predefines the UPNG global the bundled `sixel` package needs (pass-9 #3)
import { parseArgs } from "util";
import { buildCommandsHelp } from "./registry";
import { DEFAULT_PANEL_PARAMETERS, type AeroResult, type EngineType, type Polar } from "../core/types";
import type { TerminalAbort } from "./abort";
import { cfdPointFailure, cfdPolarFailure } from "../core/cfd-status";
import { ENGINES, isCfdEngine } from "../core/engines";
import { getDefaultVaultDir } from "../core/paths";
import { AEROTUI_VERSION_LABEL } from "../version";

// node:util parseArgs rejects `--alpha-start -2` ("argument is ambiguous") because
// it reads a negative-number VALUE as an option. Re-attach such a value to its
// preceding value-flag as `--flag=-2` / `-a-2` (the documented workaround) so the
// user doesn't have to type the `=` themselves.
const NEGATIVE_POSITIONAL_PREFIX = "\0aerotui-negative:";

function fixNegativeArgs(argv: string[], valueTakingFlags: ReadonlySet<string>): string[] {
	const NEG = /^-\d*\.?\d+(?:e[+-]?\d+)?$/i;
	const out: string[] = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = argv[i + 1];
		if (a === "--") {
			for (; i < argv.length; i++) out.push(argv[i]);
			break;
		} else if (valueTakingFlags.has(a) && next && NEG.test(next)) {
			// long flag → `--flag=-2`; short flag → `-a-2` (parseArgs' inline form)
			out.push(a.startsWith("--") ? `${a}=${next}` : `${a}${next}`);
			i++; // consume the value
		} else if (NEG.test(a)) {
			// A NUL-prefixed token cannot collide with a real argv value. Restore it
			// after parseArgs has safely classified it as a positional.
			out.push(`${NEGATIVE_POSITIONAL_PREFIX}${a.slice(1)}`);
		} else {
			out.push(a);
		}
	}
	return out;
}

const CLI_OPTIONS = {
		executable: { type: "string" },
		bashrc: { type: "string" },
		gmsh: { type: "string" },
		apply: { type: "string" },
		// Environment doctor: opt into named features and functional probes.
		feature: { type: "string", multiple: true },
		verify: { type: "boolean", default: false },
		all: { type: "boolean", default: false },
		"check-timeout-ms": { type: "string" },
		// Mode flags
		mcp: {
			type: "boolean",
			short: "m",
			default: false,
		},
		web: {
			type: "boolean",
			default: false,
		},
		port: {
			type: "string",
		},
		host: {
			type: "string",
		},
		open: {
			type: "boolean",
			default: false,
		},
		help: {
			type: "boolean",
			short: "h",
			default: false,
		},
		version: {
			type: "boolean",
			short: "v",
			default: false,
		},
		// Flow conditions
		alpha: {
			type: "string",
			short: "a",
		},
		re: {
			type: "string",
			short: "r",
		},
		mach: {
			type: "string",
			short: "M",
		},
		ncrit: {
			type: "string",
			short: "n",
		},
		iterations: {
			type: "string",
			short: "i",
		},
		"xtr-top": {
			type: "string",
		},
		"xtr-bot": {
			type: "string",
		},
		// Shared CFD backend selection (separate from ordinary section analysis).
		backend: { type: "string" },
		mesh: { type: "string" },
		// Engine configuration
		engine: {
			type: "string",
			short: "e",
		},
		fallback: {
			type: "boolean",
			default: false,
		},
		validate: {
			type: "boolean",
			default: false,
		},
		// Panel control
		panels: {
			type: "string",
			short: "p",
		},
		// Polar-specific
		"alpha-start": {
			type: "string",
		},
		"alpha-end": {
			type: "string",
		},
		"alpha-step": {
			type: "string",
		},
		// CL-sequence
		"cl-start": {
			type: "string",
		},
		"cl-end": {
			type: "string",
		},
		"cl-step": {
			type: "string",
		},
		// XFOIL VPAR knobs
		vacc: { type: "string" },
		wake: { type: "string" },
		// Re/Mach parametric sweeps
		"re-min": { type: "string" },
		"re-max": { type: "string" },
		"re-points": { type: "string" },
		"mach-min": { type: "string" },
		"mach-max": { type: "string" },
		"mach-step": { type: "string" },
		// Design mode
		mode: {
			type: "string",
		},
		// Output
		output: {
			type: "string",
			short: "o",
		},
		format: {
			type: "string",
		},
		json: {
			type: "boolean",
			default: false,
		},
		// Learn command option (section slice for `learn read`)
		section: { type: "string" },
		// Render command options
		width: {
			type: "string",
		},
		height: {
			type: "string",
		},
		protocol: {
			type: "string",
		},
		cols: {
			type: "string",
		},
		rows: {
			type: "string",
		},
		yaw: {
			type: "string",
		},
		pitch: {
			type: "string",
		},
		"show-chord": {
			type: "boolean",
			default: true,
		},
		// parseArgs booleans can't take `=false`, so a `--no-show-chord` negation is
		// the only way to actually turn the chord line off.
		"no-show-chord": {
			type: "boolean",
			default: false,
		},
		// Confirmation gate for irreversible commands (e.g. `vault delete`).
		yes: {
			type: "boolean",
			default: false,
		},
		// Completion command options
		shell: {
			type: "string",
		},
		// VSP geometry options
		span: {
			type: "string",
		},
		chord: {
			type: "string",
		},
		length: {
			type: "string",
		},
		diameter: {
			type: "string",
		},
		// Blend options
		weight: {
			type: "string",
		},
		// FEA aero-structural options (vsp fea)
		root: { type: "string" },
		tip: { type: "string" },
		ribs: { type: "string" },
		spar: { type: "string" },
		material: { type: "string" },
		loadfactor: { type: "string" },
		// VSP section extraction (vsp extract)
		station: { type: "string" },
		cfd: { type: "boolean" },
		// VSP aircraft assembly (vsp aircraft)
		name: { type: "string" },
		// Optimizer (optimize) & CFD
		preset: { type: "string" },
		"physical-time": { type: "string" },
		objective: { type: "string" },
		"target-cl": { type: "string" },
		generations: { type: "string" },
		population: { type: "string" },
		// Custom alpha point-distribution (analyze/polar) + panel/PPAR knobs
		alphas: { type: "string" },
		bunch: { type: "string" },
		"te-ratio": { type: "string" },
		"refine-ratio": { type: "string" },
		"refine-start": { type: "string" },
		"refine-end": { type: "string" },
		// Airfoil catalogue search (search/list) and mission screening (screen)
		limit: { type: "string" },
		"min-thickness": { type: "string" },
		"max-thickness": { type: "string" },
		"min-camber": { type: "string" },
		"max-camber": { type: "string" },
		"min-clmax": { type: "string" },
		"max-abs-cm": { type: "string" },
		category: { type: "string" },
		query: { type: "string" },
		"max-candidates": { type: "string" },
		top: { type: "string" },
		// 3D Prandtl Lifting-Line & ISA atmosphere options (wing)
		taper: { type: "string" },
		"aspect-ratio": { type: "string" },
		twist: { type: "string" },
		planform: { type: "string" },
		airspeed: { type: "string" },
		altitude: { type: "string" },
		"delta-temp": { type: "string" },
		modes: { type: "string" },
		sweep: { type: "boolean", default: false },
		// Mission performance & Breguet options (mission)
		propulsion: { type: "string" },
		mass: { type: "string" },
		"battery-mass": { type: "string" },
		"battery-wh": { type: "string" },
		"specific-energy": { type: "string" },
		"fuel-mass": { type: "string" },
		bsfc: { type: "string" },
		tsfc: { type: "string" },
		"prop-eff": { type: "string" },
		"motor-eff": { type: "string" },
		"max-power": { type: "string" },
		"max-thrust": { type: "string" },
		area: { type: "string" },
		cd0: { type: "string" },
		"delta-cd0": { type: "string" },
		oswald: { type: "string" },
		clmax: { type: "string" },
		"cruise-speed": { type: "string" },
		// Longitudinal static stability & trim options (stability)
		"tail-area": { type: "string" },
		"tail-arm": { type: "string" },
		"tail-ar": { type: "string" },
		"tail-eff": { type: "string" },
		"tail-incidence": { type: "string" },
		"wing-incidence": { type: "string" },
		"elevator-ratio": { type: "string" },
		"max-elevator": { type: "string" },
		"fuselage-cm-alpha": { type: "string" },
		"cm-ac": { type: "string" },
		mac: { type: "string" },
		cg: { type: "string" },
		// OpenFOAM case inspection (foam) — foamToVTK cap, seconds
		"vtk-timeout": { type: "string" },
	} as const;

const valueTakingFlags = new Set<string>();
for (const [name, option] of Object.entries(CLI_OPTIONS)) {
	if (option.type !== "string") continue;
	valueTakingFlags.add(`--${name}`);
	if ("short" in option) valueTakingFlags.add(`-${option.short}`);
	}

/** parseArgs (strict mode) throws a TypeError with an ERR_PARSE_ARGS_* code on
 * unknown flags, missing values, and invalid option shapes. Catch exactly those
 * at the central boundary: one concise user-facing line + a usage hint, exit 1,
 * no Bun/source stack. Anything else (production/runtime errors after parsing)
 * is rethrown untouched. */
function isParseArgsError(error: unknown): boolean {
	if (!(error instanceof TypeError)) return false;
	const code = (error as { code?: unknown }).code;
	return typeof code === "string" && code.startsWith("ERR_PARSE_ARGS_");
}

function parseCliArgs(argv: string[]) {
	try {
		return parseArgs({
			args: fixNegativeArgs(argv, valueTakingFlags),
			options: CLI_OPTIONS,
			allowPositionals: true,
		});
	} catch (error) {
		if (!isParseArgsError(error)) throw error;
		console.error(`Error: ${(error as Error).message}`);
		console.error("Run 'aerotui --help' for usage.");
		process.exit(1);
	}
}

const parsedArgs = parseCliArgs(Bun.argv.slice(2));
const values = parsedArgs.values;
const positionals = parsedArgs.positionals.map((value) =>
	value.startsWith(NEGATIVE_POSITIONAL_PREFIX)
		? `-${value.slice(NEGATIVE_POSITIONAL_PREFIX.length)}`
		: value,
);

// Version
if (values.version) {
	console.log(`AeroTUI ${AEROTUI_VERSION_LABEL}`);
	process.exit(0);
}

// Help
if (values.help) {
	console.log(`
AeroTUI - Terminal UI for Aerodynamic Analysis

Usage:
  aerotui              Launch the Terminal UI
  aerotui --web        Serve the live Terminal UI in a browser (localhost)
  aerotui --mcp        Start MCP server for AI agent integration
  aerotui <command>    Run command-line tools

Global Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  -m, --mcp            Run as MCP server (stdio transport)
  --web                Serve the live TUI over localhost via WebSocket PTY
  --port <num>         Port for --web server (default: 4173)
  --host <addr>        Bind host for --web server (default: 127.0.0.1)
  --open               Open --web URL in the default browser
  --json               Output results as JSON
  -o, --output <file>  Write output to file (polar: .plr/.xlsx/.py,
                       case-insensitive; any other extension is rejected)

Flow Conditions:
  -a, --alpha <deg>    Angle of attack (degrees)
  -r, --re <number>    Reynolds number (e.g., 1e6)
  -M, --mach <number>  Mach number (default: 0)
  -n, --ncrit <number> Transition N-factor (default: 9)
  --xtr-top <x/c>      Force upper transition (0-1)
  --xtr-bot <x/c>      Force lower transition (0-1)

Engine Configuration:
  -e, --engine <type>  Analysis engine: ${ENGINES.map(engine => engine.value).join(", ")}
                       Default: auto = NeuralFoil (real ML when the Python
                       bridge is installed, else the analytical estimate —
                       check the result's "source" field); XFOIL only when
                       requested or required (inverse design)
  --fallback           Enable NeuralFoil fallback on XFOIL failure
  --validate           Enable result validation
  -p, --panels <num>   XFOIL panel count (default: 160)

Commands:
${buildCommandsHelp()}
Environment Variables:
  AEROTUI_ENGINE       Default analysis engine
  AEROTUI_DEBUG        Enable debug output
  XFOIL_PATH           Custom XFOIL binary path

Examples:
  aerotui                                          # Launch TUI
  aerotui --web                                    # Open live TUI in browser (http://127.0.0.1:4173)
  aerotui doctor                                   # Check detected engines & install tips
  aerotui --mcp                                    # Start MCP server
  aerotui analyze "NACA 2412" -a 5 -r 1e6          # Single-point
  aerotui polar "NACA 0012" -r 1e6 -e xfoil        # Polar with XFOIL
  aerotui cp "NACA 4412" -a 8 -r 2e6 --json        # Cp as JSON
  aerotui bl "NACA 0012" -a 10 -r 1e6              # BL data
  aerotui design "NACA 0012" --mode qdes           # Inverse design
  aerotui render "NACA 0012"                       # Kitty/Sixel graphics
  aerotui completion install                       # Install shell completions

Documentation:
  https://sebishogun.github.io/Aerotui/
  https://github.com/sebishogun/Aerotui

Powered by: NeuralFoil (~0.9ms) | XFOIL | OpenVSP
`);
	process.exit(0);
}

// =============================================================================
// Helper Functions
// =============================================================================

/** L/D that never prints "Infinity"/"NaN": 0 when CD is non-positive or non-finite. */
function safeLD(CL: number, CD: number): number {
	return Number.isFinite(CD) && CD > 0 && Number.isFinite(CL) ? CL / CD : 0;
}

function parseNumber(val: string | undefined, defaultVal: number): number {
	if (!val) return defaultVal;
	const parsed = Number.parseFloat(val);
	if (isNaN(parsed)) {
		console.error(`Error: Invalid number "${val}"`);
		process.exit(1);
	}
	return parsed;
}

function getFlowConditions() {
	return {
		alpha: parseNumber(values.alpha, 5),
		Re: parseNumber(values.re, 1e6),
		Mach: parseNumber(values.mach, 0),
		Ncrit: parseNumber(values.ncrit, 9),
		xtrTop: values["xtr-top"] ? parseNumber(values["xtr-top"], 1) : undefined,
		xtrBot: values["xtr-bot"] ? parseNumber(values["xtr-bot"], 1) : undefined,
		vacc: values.vacc ? parseNumber(values.vacc, 0.01) : undefined,
		wakeLength: values.wake ? parseNumber(values.wake, 1) : undefined,
	};
}

// Derived from the shared engine registry so the CLI never drifts from the TUI.
const ENGINE_VALUES = ENGINES.map((e) => e.value) as EngineType[];
type CliEngine = EngineType;

function resolveEngine(): CliEngine {
	// Precedence: -e flag > AEROTUI_ENGINE (documented in --help) > auto.
	const raw = values.engine || process.env.AEROTUI_ENGINE || "auto";
	if ((ENGINE_VALUES as readonly string[]).includes(raw)) return raw as CliEngine;
	console.error(`Error: Unknown engine "${raw}" (valid: ${ENGINE_VALUES.join(", ")})`);
	process.exit(1);
}

/** Build panelParams from --panels/--bunch/--te-ratio/--refine-* (any subset). */
function getPanelParams() {
	const anyPanelFlag =
		values.panels ||
		values.bunch ||
		values["te-ratio"] ||
		values["refine-ratio"] ||
		values["refine-start"] ||
		values["refine-end"];
	if (!anyPanelFlag) return undefined;
	return {
		...DEFAULT_PANEL_PARAMETERS,
		// Route through parseNumber (errors+exits on a non-numeric flag instead of
		// passing NaN into XFOIL's PPAR command), then round the panel count.
		numPanels: values.panels
			? Math.round(parseNumber(values.panels, DEFAULT_PANEL_PARAMETERS.numPanels))
			: DEFAULT_PANEL_PARAMETERS.numPanels,
		bunching: values.bunch
			? parseNumber(values.bunch, DEFAULT_PANEL_PARAMETERS.bunching)
			: DEFAULT_PANEL_PARAMETERS.bunching,
		teLeDensityRatio: values["te-ratio"]
			? parseNumber(values["te-ratio"], DEFAULT_PANEL_PARAMETERS.teLeDensityRatio)
			: DEFAULT_PANEL_PARAMETERS.teLeDensityRatio,
		refineRatio: values["refine-ratio"]
			? parseNumber(values["refine-ratio"], 1)
			: undefined,
		refineStart: values["refine-start"]
			? parseNumber(values["refine-start"], 0)
			: undefined,
		refineEnd: values["refine-end"] ? parseNumber(values["refine-end"], 1) : undefined,
	};
}

/** Parse an explicit --alphas "0,2,4,8,10,11,12" custom point-distribution. */
function getCustomAlphas(): number[] | undefined {
	if (!values.alphas) return undefined;
	const list = String(values.alphas)
		.split(",")
		.map((s) => Number.parseFloat(s.trim()))
		.filter((n) => Number.isFinite(n));
	if (list.length === 0) {
		console.error(`Error: --alphas got no valid numbers: "${values.alphas}"`);
		process.exit(1);
	}
	return list;
}

function getAnalysisConfig() {
	return {
		engine: resolveEngine(),
		// Mach/Ncrit must ride in config for the polar/sweep paths (the router
		// threads them into per-point conditions) — without them here, `aerotui
		// polar -M 0.3 -n 7` printed the requested values in the header while
		// actually running at Mach 0 / Ncrit 9.
		Mach: values.mach ? parseNumber(values.mach, 0) : undefined,
		Ncrit: values.ncrit ? parseNumber(values.ncrit, 9) : undefined,
		fallbackToNeuralFoil: values.fallback,
		panelParams: getPanelParams(),
		// Custom non-uniform alpha list (TUI point-distribution editor parity). The
		// router prefers config.alphas over the alpha range when present.
		alphas: getCustomAlphas(),
	};
}

/** Xtr cell: analytical/NF-TS points carry no transition data — print a dash
 * instead of "NaN%". */
function fmtXtr(v: number | undefined | null): string {
	return v == null || !Number.isFinite(v)
		? "    —"
		: `${(v * 100).toFixed(1).padStart(5)}%`;
}

async function outputResult(result: unknown, name: string) {
	// A file is machine-readable, so `-o` writes JSON even without `--json`
	// (previously `-o` alone was silently ignored on the analysis commands).
	const output =
		values.json || values.output
			? JSON.stringify(result, null, 2)
			: formatResult(result, name);

	if (values.output) {
		await Bun.write(values.output, output);
		console.log(`Output written to ${values.output}`);
	} else {
		console.log(output);
	}
}

function formatResult(result: unknown, name: string): string {
	// Type-specific formatting handled in each command
	return String(result);
}

// =============================================================================
// Command Router
// =============================================================================

const command = positionals[0];

// `-o <file>` on an analysis command means "write the structured result there" —
// these commands emit only via outputResult(), so without this `-o` alone was
// silently dropped (the human branch printed to the console, no file). Scoped to
// analysis commands so it never clobbers an artifact path (vsp `.vsp3`, `polar`
// `.plr/.xlsx/.py`, the `.dat` geometry writers, `batch`, `vault`).
const ANALYSIS_OUTPUT_COMMANDS = new Set([
	"analyze",
	"clpolar",
	"cp",
	"bl",
	"hmom",
	"design",
	"inviscid",
	"compare",
	"stall",
	"foampolar",
	"cfd",
	"resweep",
	"machsweep",
]);
if (values.output && !values.json && ANALYSIS_OUTPUT_COMMANDS.has(command ?? "")) {
	values.json = true;
}

// MCP Server mode
if (values.mcp) {
	// server.ts only auto-starts when run directly; start it explicitly here.
	const { startMcpServer } = await import("../mcp/server");
	await startMcpServer();
	// Server handles its own lifecycle from here.
} else if (values.web) {
	const rawPort = values.port;
	let port = 4173;
	if (rawPort !== undefined) {
		port = Number(rawPort);
		if (!Number.isInteger(port) || port < 0 || port > 65535) {
			console.error(`Error: Invalid --port "${rawPort}" (expected integer 0..65535).`);
			process.exit(1);
		}
	}
	const host = values.host?.trim() || "127.0.0.1";
	const { startWebServer } = await import("../web/server");
	const server = startWebServer({ host, port });
	console.log(`AeroTUI Web Terminal (${AEROTUI_VERSION_LABEL}) listening at ${server.url}`);
	console.log("Press Ctrl+C to stop.");

	if (values.open) {
		const opener =
			process.platform === "darwin"
				? ["open", server.url]
				: process.platform === "win32"
					? ["cmd", "/c", "start", "", server.url]
					: ["xdg-open", server.url];
		try {
			Bun.spawn(opener, { stdout: "ignore", stderr: "ignore" });
		} catch {
			/* best-effort browser launch */
		}
	}

	await new Promise<void>((resolveStop) => {
		let stopping = false;
		const shutdown = async () => {
			if (stopping) return;
			stopping = true;
			await server.stop();
			resolveStop();
		};
		process.once("SIGINT", () => {
			void shutdown();
		});
		process.once("SIGTERM", () => {
			void shutdown();
		});
	});
} else if (command === "analyze") {
	// Single-point analysis
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyze } = await import("../analysis/router");
	const { validateAeroResult } = await import("../analysis/validation");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		let result: AeroResult;
		if (isCfdEngine(config.engine)) {
			// Scoped terminal-signal abort: Ctrl-C/SIGTERM kill the detached solver
			// group (not just this process), report the interruption, exit 130/143.
			const { withTerminalAbort, reportInterrupted, interruptedExitCode } = await import("./abort");
			const outcome = await withTerminalAbort((term) =>
				analyze(airfoilObj, conditions, { ...config, signal: term.signal }),
			);
			if (outcome.interrupted) {
				console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
				process.exit(interruptedExitCode(outcome.terminatedBy ?? "SIGINT"));
			}
			result = outcome.result!;
		} else if (config.engine === "xfoil") {
			const { withXfoilTerminalAbort } = await import("./abort");
			result = await withXfoilTerminalAbort(signal => analyze(airfoilObj, conditions, { ...config, signal }));
		} else {
			result = await analyze(airfoilObj, conditions, config);
		}

		// Validate if requested
		if (values.validate) {
			const validation = validateAeroResult(result);
			if (!validation.valid) {
				console.warn(`Warning: ${validation.warnings.join(", ")}`);
			}
		}

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, result },
				airfoilName,
			);
		} else {
			console.log(`
Analysis: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━
Conditions:
  α = ${conditions.alpha}°
  Re = ${conditions.Re.toExponential(2)}
  Mach = ${conditions.Mach}
  Ncrit = ${conditions.Ncrit}

Results:
  CL = ${result.CL.toFixed(4)}
  CD = ${result.CD.toFixed(5)}
  CM = ${result.CM.toFixed(4)}
  L/D = ${(safeLD(result.CL, result.CD)).toFixed(1)}

Transition:
  Top: ${fmtXtr(result.Top_Xtr)} chord
  Bot: ${fmtXtr(result.Bot_Xtr)} chord

Source: ${result.source}${result.cfd ? `\nCFD: ${result.cfd.status} | ${result.cfd.convergence} | ${result.cfd.support}\nResult: ${result.cfd.resultId}\n${result.cfd.reasons.join("; ")}` : ""}${result.analysis_confidence !== undefined ? `\nConfidence: ${(result.analysis_confidence * 100).toFixed(0)}%` : ""}${result.converged !== undefined ? `\nConverged: ${result.converged ? "yes" : "no"}` : ""}
`);
		}
		if (cfdPointFailure(result)) process.exitCode = 1;
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "polar") {
	// Alpha-sweep polar
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	// `polar -o` is extension-routed (see the export block below): a path whose
	// extension is not a supported exporter is a user error — reject it BEFORE
	// the sweep runs or any console output is written, so nothing is analyzed
	// and no file is left behind. The match is case-insensitive (.PLR == .plr),
	// which is the same rule the routing block applies.
	const POLAR_OUTPUT_EXTENSIONS = [".plr", ".xlsx", ".py"];
	if (
		values.output &&
		!POLAR_OUTPUT_EXTENSIONS.some((ext) => values.output!.toLowerCase().endsWith(ext))
	) {
		console.error(
			`Error: Unsupported output extension for polar -o (got "${values.output}"). Supported: ${POLAR_OUTPUT_EXTENSIONS.join(", ")} (case-insensitive). No file was written.`,
		);
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { generatePolar } = await import("../analysis/router");
	const { tryAnalyzePolar, POLAR_CHARACTERISTICS_NOTE } = await import("../core/polar");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		const alphaRange = {
			start: parseNumber(values["alpha-start"], -5),
			end: parseNumber(values["alpha-end"], 15),
			step: parseNumber(values["alpha-step"], 0.5),
		};

		let polar: Polar;
		if (isCfdEngine(config.engine)) {
			// Scoped terminal-signal abort — same contract as `foampolar`: the
			// detached solver group is killed on Ctrl-C; a cancelled sweep keeps
			// its completed points, prints them with an explicit note, and exits
			// with the interruption status.
			const { withTerminalAbort, polarExitDisposition, renderFoamPolar, reportInterrupted } =
				await import("./abort");
			const outcome = await withTerminalAbort((term) =>
				generatePolar(airfoilObj, alphaRange, conditions.Re, { ...config, signal: term.signal }),
			);
			polar = outcome.result!;
			const disposition = polarExitDisposition(polar, outcome.terminatedBy);
			if (disposition.interrupted) {
				console.log(renderFoamPolar(polar, airfoilObj.name));
				console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
				process.exit(disposition.code);
			}
		} else if (config.engine === "xfoil") {
			const { withXfoilTerminalAbort } = await import("./abort");
			polar = await withXfoilTerminalAbort(signal =>
				generatePolar(airfoilObj, alphaRange, conditions.Re, { ...config, signal }),
			);
		} else {
			polar = await generatePolar(airfoilObj, alphaRange, conditions.Re, config);
		}

		// Characteristics are NON-throwing: a 1/2/0-valid-point polar keeps its
		// dataset, reports characteristics as null with the shared note, and
		// exits 0 (section-6 F4: short sweeps used to crash with an error exit).
		const chars = tryAnalyzePolar(polar);


		// Extension-routed dataset exports: .plr (XFOIL-native), .xlsx (Excel
		// workbook), .py (self-contained matplotlib script reproducing the app's
		// four headline figures).
		const outLower = values.output?.toLowerCase() ?? "";
		if (outLower.endsWith(".plr")) {
			const { formatPolarFile } = await import("../core/polar-file");
			await Bun.write(values.output!, formatPolarFile(polar));
			console.log(`Wrote XFOIL polar → ${values.output}`);
		} else if (outLower.endsWith(".xlsx")) {
			const { polarToXlsx } = await import("../visualization/dataset-export");
			await Bun.write(values.output!, polarToXlsx(polar));
			console.log(`Wrote Excel workbook → ${values.output}`);
		} else if (outLower.endsWith(".py")) {
			const { polarToMatplotlibScript } = await import("../visualization/dataset-export");
			await Bun.write(values.output!, polarToMatplotlibScript(polar));
			console.log(`Wrote matplotlib figure script → ${values.output}`);
		} else if (values.json) {
			// Short sweeps (1/2/0 valid points) report characteristics: null with
			// the shared note instead of failing; the note key is absent on normal
			// 3+ output so the established JSON shape is byte-for-byte unchanged.
			await outputResult(
				{
					airfoil: airfoilName,
					conditions,
					polar,
					characteristics: chars,
					...(chars ? {} : { note: POLAR_CHARACTERISTICS_NOTE }),
				},
				airfoilName,
			);
		} else {
			let table =
				"  α[°]     CL       CD        L/D      CM      Xtr_top  Xtr_bot\n";
			table +=
				"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const p of polar.points) {
				const ld = safeLD(p.CL, p.CD);
				table += `${p.alpha.toFixed(1).padStart(6)}  ${p.CL.toFixed(4).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}  ${fmtXtr(p.Top_Xtr).padStart(7)}  ${fmtXtr(p.Bot_Xtr).padStart(7)}\n`;
			}

			console.log(`
Polar: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━
Re = ${conditions.Re.toExponential(2)}, Mach = ${conditions.Mach}, Ncrit = ${polar.cfd ? "n/a (fully turbulent)" : conditions.Ncrit}
Engine: ${polar.source}${polar.cfd ? `\nCFD: ${polar.cfd.completedPoints}/${polar.cfd.requestedPoints} points completed; ${polar.convergenceStats?.convergedPoints ?? 0} converged\n${polar.points.map(point => `α=${point.alpha}: ${point.cfd?.support}; result ${point.cfd?.resultId}`).join("\n")}\n${polar.cfd.failures.map(failure => `α=${failure.alpha}: ${failure.error}`).join("\n")}` : ""}

${table}
Key Characteristics:
${chars
	? `  CL_max = ${chars.CL_max.toFixed(3)} at α = ${chars.alpha_CLmax.toFixed(1)}°
  (L/D)_max = ${chars.LD_max.toFixed(1)} at α = ${chars.alpha_LDmax.toFixed(1)}° (CL = ${chars.CL_LDmax.toFixed(3)})
  α₀ (zero-lift) = ${chars.alpha_0.toFixed(2)}°
  CL_α = ${chars.CL_alpha.toFixed(4)} per degree
  CD_min = ${chars.CD_min.toFixed(5)}
  CM₀ = ${chars.CM_0.toFixed(4)}`
	: `  ${POLAR_CHARACTERISTICS_NOTE}`}
`);
		}
		if (cfdPolarFailure(polar)) process.exitCode = 1;
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "clpolar") {
	// CL-sweep polar (CSEQ mode)
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { generateCLPolarWithXfoil } = await import(
		"../analysis/xfoil/wrapper"
	);
	const { withXfoilTerminalAbort } = await import("./abort");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		const clRange = {
			start: parseNumber(values["cl-start"], 0),
			end: parseNumber(values["cl-end"], 1.5),
			step: parseNumber(values["cl-step"], 0.1),
		};

		if (!values.json) console.log(`Generating CL-sweep polar for ${airfoilObj.name}...`);
		// Keep the terminal scope through the solver wait, not output writes.
		const result = await withXfoilTerminalAbort(signal =>
			generateCLPolarWithXfoil(
				airfoilObj,
				clRange,
				conditions.Re,
				{
					Mach: conditions.Mach,
					Ncrit: conditions.Ncrit,
					vacc: conditions.vacc,
					wakeLength: conditions.wakeLength,
				},
				{ signal },
			),
		);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, clRange, result },
				airfoilName,
			);
		} else {
			let table = "  CL       α[°]     CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const p of result.points) {
				const ld = safeLD(p.CL, p.CD);
				table += `${p.CL.toFixed(4).padStart(7)}  ${p.alpha.toFixed(2).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}\n`;
			}

			console.log(`
CL-Sweep Polar: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Re = ${conditions.Re.toExponential(2)}, Mach = ${conditions.Mach}
CL range: ${clRange.start} to ${clRange.end} (step ${clRange.step})

${table}
Converged: ${result.converged ? "Yes" : "No"} (${result.convergenceStats?.convergedCount || 0}/${result.convergenceStats?.totalPoints || 0} points)
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "resweep" || command === "machsweep") {
	// Parametric sweep: hold alpha fixed, vary Re (log) or Mach (linear).
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}
	const { createAirfoil } = await import("../core/airfoil");
	const { getAnalysisService } = await import("../analysis/index");
	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();
		const svc = getAnalysisService();
		const alpha = conditions.alpha ?? 5;
		const isRe = command === "resweep";
		const runSweep = (signal?: AbortSignal): Promise<Polar> =>
			isRe
				? svc.generateReSweep(
						airfoilObj,
						alpha,
						{
							min: parseNumber(values["re-min"], 2e5),
							max: parseNumber(values["re-max"], 3e6),
							points: parseNumber(values["re-points"], 6),
						},
						conditions.Mach,
						{ ...config, signal },
					)
				: svc.generateMachSweep(
						airfoilObj,
						alpha,
						conditions.Re,
						{
							min: parseNumber(values["mach-min"], 0),
							max: parseNumber(values["mach-max"], 0.6),
							step: parseNumber(values["mach-step"], 0.1),
						},
						{ ...config, signal },
					);
		let polar: Polar;
		if (isCfdEngine(config.engine)) {
			// Scoped terminal-signal abort: each sweep point is a detached RANS
			// solve — Ctrl-C must kill the in-flight group, not orphan it.
			const { withTerminalAbort, reportInterrupted, interruptedExitCode } = await import("./abort");
			const outcome = await withTerminalAbort((term) => runSweep(term.signal));
			if (outcome.interrupted) {
				console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
				process.exit(interruptedExitCode(outcome.terminatedBy ?? "SIGINT"));
			}
			polar = outcome.result!;
		} else if (config.engine === "xfoil") {
			const { withXfoilTerminalAbort } = await import("./abort");
			polar = await withXfoilTerminalAbort(runSweep);
		} else {
			polar = await runSweep();
		}

		if (values.json) {
			await outputResult({ airfoil: airfoilName, conditions, polar }, airfoilName);
		} else {
			const head = isRe ? "Re[×10⁶]" : "Mach   ";
			let table = `  ${head}  CL       CD        L/D      CM\n`;
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const p of polar.points) {
				const xv = isRe ? ((p.Re ?? 0) / 1e6).toFixed(2) : (p.Mach ?? 0).toFixed(2);
				const ld = p.CD !== 0 ? safeLD(p.CL, p.CD) : 0;
				table += `  ${xv.padStart(7)}  ${p.CL.toFixed(4).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}\n`;
			}
			console.log(`
${isRe ? "Reynolds" : "Mach"} Sweep: ${airfoilObj.name}  (α = ${alpha}° fixed)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${isRe ? `Mach = ${conditions.Mach}` : `Re = ${conditions.Re.toExponential(2)}`}, Engine: ${polar.source}${polar.cfd ? `\nCFD: ${polar.cfd.completedPoints}/${polar.cfd.requestedPoints} points completed; ${polar.convergenceStats?.convergedPoints ?? 0} converged\n${polar.points.map(point => `α=${point.alpha}: ${point.cfd?.support}; result ${point.cfd?.resultId}`).join("\n")}\n${polar.cfd.failures.map(failure => `α=${failure.alpha}: ${failure.error}`).join("\n")}` : ""}

${table}`);
		}
		if (cfdPolarFailure(polar)) process.exitCode = 1;
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "cp") {
	// Cp distribution
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { XfoilWrapper } = await import("../analysis/xfoil/wrapper");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		const xfoil = new XfoilWrapper();
		const xfOpts = {
			Mach: conditions.Mach,
			Ncrit: conditions.Ncrit,
			xtrTop: conditions.xtrTop,
			xtrBot: conditions.xtrBot,
			vacc: conditions.vacc,
			wakeLength: conditions.wakeLength,
		};
		// Canonical Cp path (CPWR) — also stamps CPmin (suction peak) + Mcrit.
		const cp = await xfoil.getCpDistribution(
			airfoilObj,
			conditions.alpha ?? 0,
			conditions.Re,
			xfOpts,
		);
		// Aero coefficients (best-effort — a failed solve still leaves a valid Cp).
		const result = await xfoil
			.analyze(airfoilObj, { alpha: conditions.alpha, Re: conditions.Re, ...xfOpts })
			.catch(() => null);
		const CPmin = cp.CPmin ?? Number.NaN;
		const Mcrit = cp.Mcrit ?? 1;

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, cp, aeroResult: result },
				airfoilName,
			);
		} else {
			console.log(`
Cp Distribution: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}

Upper Surface (${cp.x.length} points):
  x/c      Cp
  ━━━━━━━━━━━━━
${cp.x
	.slice(0, 15)
	.map(
		(x: number, i: number) =>
			`  ${x.toFixed(4).padStart(6)}  ${cp.cpUpper[i].toFixed(4).padStart(7)}`,
	)
	.join("\n")}
  ...

Lower Surface (${cp.x.length} points):
  x/c      Cp
  ━━━━━━━━━━━━━
${cp.x
	.slice(0, 15)
	.map(
		(x: number, i: number) =>
			`  ${x.toFixed(4).padStart(6)}  ${cp.cpLower[i].toFixed(4).padStart(7)}`,
	)
	.join("\n")}
  ...

Aerodynamic Results:
  ${result ? `CL = ${result.CL.toFixed(4)}, CD = ${result.CD.toFixed(5)}, CM = ${result.CM.toFixed(4)}` : "(coefficients unavailable — solve did not converge)"}
  CPmin = ${CPmin.toFixed(3)}${Mcrit < 1 ? `, Mcrit = ${Mcrit.toFixed(3)}` : ""}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "bl") {
	// Boundary layer data
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { getBoundaryLayerData } = await import("../analysis/xfoil/wrapper");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		if (!values.json) console.log(`Extracting boundary layer data for ${airfoilObj.name}...`);
		const blData = await getBoundaryLayerData(
			airfoilObj,
			conditions.alpha,
			conditions.Re,
			{
				Mach: conditions.Mach,
				Ncrit: conditions.Ncrit,
				xtrTop: conditions.xtrTop,
				xtrBot: conditions.xtrBot,
				vacc: conditions.vacc,
				wakeLength: conditions.wakeLength,
			},
		);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, blData },
				airfoilName,
			);
		} else {
			const formatBLTable = (surface: typeof blData.upper, name: string) => {
				let table = `${name} Surface (${surface.length} points):\n`;
				table += "     x/c      δ*        θ         Cf        H       Reθ        N\n";
				table += "  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
				const points = surface.slice(0, 12);
				for (const p of points) {
					const reT = p.ReTheta != null ? p.ReTheta.toFixed(0) : "-";
					const n = p.N != null ? p.N.toFixed(2) : "-";
					table += `  ${p.x.toFixed(4).padStart(6)}  ${(p.deltaStar * 1000).toFixed(3).padStart(7)}  ${(p.theta * 1000).toFixed(4).padStart(8)}  ${p.Cf.toFixed(5).padStart(8)}  ${p.H.toFixed(2).padStart(6)}  ${reT.padStart(7)}  ${n.padStart(6)}\n`;
				}
				if (surface.length > 12) table += "  ...\n";
				return table;
			};

			// e^N transition prediction from the computed amplification envelope.
			const { predictTransition } = await import("../analysis/transition");
			const ncrit = conditions.Ncrit ?? 9;
			const txu = predictTransition(blData.upper, ncrit);
			const txl = predictTransition(blData.lower, ncrit);
			const fmtTx = (t: { xTransition: number | null; nMax: number }) =>
				t.xTransition != null
					? `x/c = ${t.xTransition.toFixed(3)} (Nmax ${t.nMax.toFixed(1)})`
					: `none — laminar (Nmax ${t.nMax.toFixed(1)} < Ncrit ${ncrit})`;

			console.log(`
Boundary Layer Data: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}

${formatBLTable(blData.upper, "Upper")}

${formatBLTable(blData.lower, "Lower")}

Transition (e^N envelope, Ncrit=${ncrit}):
  Upper: ${fmtTx(txu)}
  Lower: ${fmtTx(txl)}

Separation Info:
  Upper: ${blData.separation.upperSeparation ? `Separated at x/c = ${blData.separation.upperSeparation.toFixed(3)}` : "No separation"}
  Lower: ${blData.separation.lowerSeparation ? `Separated at x/c = ${blData.separation.lowerSeparation.toFixed(3)}` : "No separation"}
  Stagnation: x/c = ${blData.separation.stagnationPoint?.toFixed(4) || "N/A"}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "hmom") {
	// Flap hinge moment (real viscous XFOIL FNEW/FMOM)
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 0012")');
		process.exit(1);
	}
	const hinge = parseNumber(positionals[2], 0.75);
	const { createAirfoil } = await import("../core/airfoil");
	const { XfoilWrapper } = await import("../analysis/xfoil/wrapper");
	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const xfoil = new XfoilWrapper();
		const hm = await xfoil.getHingeMoment(
			airfoilObj,
			conditions.alpha ?? 5,
			conditions.Re,
			hinge,
			0,
			{ Mach: conditions.Mach, Ncrit: conditions.Ncrit, xtrTop: conditions.xtrTop, xtrBot: conditions.xtrBot, vacc: conditions.vacc, wakeLength: conditions.wakeLength },
		);
		if (!hm.converged) {
			console.error("Error: XFOIL did not converge — no hinge moment");
			process.exit(1);
		}
		if (values.json) {
			await outputResult({ airfoil: airfoilName, conditions, hingeMoment: hm }, airfoilName);
		} else {
			console.log(`
Flap Hinge Moment: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}, hinge x/c = ${hinge.toFixed(3)}

  Ch (hinge moment/span) = ${hm.Ch.toFixed(5)}
  x-Force/span           = ${hm.xForce.toFixed(5)}
  y-Force/span           = ${hm.yForce.toFixed(5)}
  (real viscous — XFOIL FMOM, normalised by ½ρV²c²)
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "plr") {
	// Read an XFOIL-native .plr polar file (interop with XFOIL/XFLR5/pyXFOIL).
	const file = positionals[1];
	if (!file) {
		console.error("Error: Please specify a .plr file path");
		process.exit(1);
	}
	try {
		const { parsePolarFile } = await import("../core/polar-file");
		const text = await Bun.file(file).text();
		const p = parsePolarFile(text);
		if (values.output) {
			await Bun.write(values.output, JSON.stringify(p, null, 2));
			console.log(`Wrote polar JSON → ${values.output}`);
		} else if (values.json) {
			console.log(JSON.stringify(p, null, 2));
		} else {
			let table = "  α[°]     CL       CD        CDp       CM      Top_Xtr  Bot_Xtr\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const pt of p.points) {
				table += `${pt.alpha.toFixed(2).padStart(6)}  ${pt.CL.toFixed(4).padStart(7)}  ${pt.CD.toFixed(5).padStart(8)}  ${(pt.CDp ?? 0).toFixed(5).padStart(8)}  ${pt.CM.toFixed(4).padStart(7)}  ${fmtXtr(pt.Top_Xtr).padStart(7)}  ${fmtXtr(pt.Bot_Xtr).padStart(7)}\n`;
			}
			console.log(`
XFOIL Polar: ${p.airfoilName}
━━━━━━━━━━━━━━━━━━━━━━━━━
Re = ${p.Re.toExponential(2)}, Mach = ${p.Mach}, Ncrit = ${p.Ncrit}  (${p.points.length} points)

${table}`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "cfd") {
	const { runCfdCommand } = await import("./commands/cfd");
	process.exitCode = await runCfdCommand(positionals.slice(1), values, {
		writeJson: value => outputResult(value, "cfd"),
	});
} else if (command === "foam") {
	// INSPECT an existing OpenFOAM case (its point fields) — the CLI twin of the
	// TUI's `:foam <path>`, and what the help text promises. This used to run a CFD
	// SOLVE (treating the arg as an airfoil), so `aerotui foam ./case` crashed in
	// createAirfoil. Solving lives in `cfd run` / `foampolar`.
	const casePath = positionals[1];
	if (!casePath) {
		console.error("Usage: aerotui foam <case-dir-or-.foam> [--vtk-timeout <seconds>]   (inspect an OpenFOAM case's fields)");
		process.exit(1);
	}
	const { inspectCase } = await import("../integrations/openfoam/service");
	const { withTerminalAbort, reportInterrupted, interruptedExitCode } = await import("./abort");
	// The conversion is bounded by a finite timeout (default 120 s) — a hanging
	// foamToVTK is killed, never waited on silently — and streams progress.
	// Ctrl-C/SIGTERM abort the conversion the same way (kill-tree, not orphan).
	const timeoutMs = values["vtk-timeout"]
		? parseNumber(values["vtk-timeout"], 120) * 1000
		: undefined;
	const outcome = await withTerminalAbort((term) =>
		inspectCase(casePath, {
			timeoutMs,
			signal: term.signal,
			onLog: (line) => process.stderr.write(`  [foamToVTK] ${line}\n`),
		}),
	);
	if (outcome.interrupted) {
		console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
		process.exit(interruptedExitCode(outcome.terminatedBy ?? "SIGINT"));
	}
	const info = outcome.result!;
	if (values.json || values.output) {
		await outputResult(info, "foam-inspect");
	} else if (info.ok) {
		console.log(`\nOpenFOAM case: ${info.dir}`);
		console.log(`  point fields (${info.fields.length}): ${info.fields.join(", ")}`);
		console.log(`\n  Visualise it in the CFD tab: launch aerotui → 5 → :foam ${casePath}`);
	} else {
		console.error(`Cannot inspect case: ${info.error}`);
		process.exit(1);
	}
} else if (command === "foampolar") {
	// OpenFOAM RANS alpha-sweep → a polar (overlays on the XFOIL/NeuralFoil plots)
	const { detectOpenFOAMAsync, runAirfoilPolarCFD, validateCfdConditions } = await import(
		"../integrations/openfoam/service"
	);
	const { createAirfoil } = await import("../core/airfoil");
	const airfoil = createAirfoil(positionals[1] || "NACA 0012");
	const a0 = parseNumber(values["alpha-start"], -2);
	const a1 = parseNumber(values["alpha-end"], 10);
	const step = parseNumber(values["alpha-step"], 2);
	if (!(step > 0)) {
		console.error(
			`Error: --alpha-step must be > 0 (got ${step}); a zero/negative step never terminates.`,
		);
		process.exit(1);
	}
	const reynolds = parseNumber(values.re, 1e6);
	const mach = values.mach ? parseNumber(values.mach, 0) : undefined;
	// The shared boundary message (same wording as analyze/router/MCP): the
	// Tutorial API accepts only its Mach 0 request sentinel, before detection/spawn.
	const invalid = validateCfdConditions({ alpha: a0, reynolds, Mach: mach });
	if (invalid) {
		console.error(`Error: ${invalid}`);
		process.exit(1);
	}
	const status = await detectOpenFOAMAsync();
	if (!status.available) {
		console.error("OpenFOAM not found (detected via its etc/bashrc; see openfoam.org).");
		process.exit(1);
	}
	const iterations = parseNumber(values.iterations, 1500);
	const alphas: number[] = [];
	for (let a = a0; a <= a1 + 1e-9; a += step) alphas.push(Math.round(a * 100) / 100);
	if (!values.json) {
		console.log(
			`OpenFOAM ${status.version} — ${airfoil.name} polar: alpha ${a0}..${a1} step ${step}, ` +
				`Re ${reynolds.toExponential(1)}, ${iterations} iters/pt (${alphas.length} points)\n`,
		);
	}
	try {
		const { withTerminalAbort, polarExitDisposition, renderFoamPolar, reportInterrupted } =
			await import("./abort");
		// Scoped terminal-signal abort: Ctrl-C/SIGTERM stop the sweep; the polar
		// keeps the already-completed points (flagged cancelled) and the CLI
		// prints them with an explicit cancelled summary, then exits 130/143.
		const outcome = await withTerminalAbort((term) =>
			runAirfoilPolarCFD({
				alphas,
				reynolds,
				Mach: mach,
				iterations,
				airfoil,
				signal: term.signal,
				onPoint: values.json
					? undefined
					: (done, total, alpha, r) =>
							console.log(
								`  [${done}/${total}] alpha=${alpha}deg  CL=${r.Cl.toFixed(3)}  CD=${r.Cd.toFixed(4)}  ${r.completed ? "" : "(diverged — omitted)"}`,
							),
			}),
		);
		const polar = outcome.result!;
		const disposition = polarExitDisposition(polar, outcome.terminatedBy);
		if (values.json) {
			await outputResult(
				{ airfoil: airfoil.name, engine: "openfoam", Re: reynolds, polar },
				airfoil.name,
			);
		} else {
			console.log(renderFoamPolar(polar, airfoil.name));
		}
		if (disposition.interrupted) {
			// Retained completed points were printed above — report the
			// interruption with the conventional status, no stack noise.
			console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
		} else if (polar.points.length === 0) {
			console.error("No completed polar points — the sweep produced nothing usable.");
		}
		// Soft exit: `process.exit()` here would truncate the buffered polar
		// render when stdout is piped to a slow consumer. Set the exit code and
		// let the process drain naturally.
		process.exitCode = disposition.code;
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "design") {
	// Inverse design
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error(
			'Error: Please specify a baseline airfoil (e.g., "NACA 2412")',
		);
		process.exit(1);
	}

	const mode = values.mode || "qdes";
	if (mode !== "mdes" && mode !== "qdes") {
		console.error('Error: Mode must be "mdes" or "qdes"');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { designWithMdes, designWithQdes, XfoilWrapper } = await import(
		"../analysis/xfoil/wrapper"
	);

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		// First, get the current Cp distribution. analyze()'s result never carried Cp,
		// so the old `baseline.cpDistribution` was always undefined and this bailed out
		// every time — fetch the distribution explicitly.
		if (!values.json) console.log(`Getting baseline Cp for ${airfoilObj.name}...`);
		const xfoil = new XfoilWrapper();
		const baselineCp = await xfoil.getCpDistribution(
			airfoilObj,
			conditions.alpha,
			conditions.Re,
			{ Mach: conditions.Mach, Ncrit: conditions.Ncrit },
		);

		if (!baselineCp.x.length) {
			console.error("Error: Could not get baseline Cp distribution");
			process.exit(1);
		}

		// For demo, scale the Cp slightly
		const { scaleCpDistribution, cpToTargetCp } = await import(
			"../analysis/xfoil/wrapper"
		);
		const targetCp = scaleCpDistribution(cpToTargetCp(baselineCp), 0.95);

		if (!values.json) console.log(`Running ${mode.toUpperCase()} inverse design...`);
		const result =
			mode === "mdes"
				? await designWithMdes(airfoilObj, targetCp, conditions.Re)
				: await designWithQdes(airfoilObj, targetCp, conditions.Re);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, mode, result },
				airfoilName,
			);
		} else {
			console.log(`
Inverse Design: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Mode: ${mode.toUpperCase()}
Converged: ${result.converged ? "Yes" : "No"}
Iterations: ${result.iterations}
RMS Error: ${result.rmsError.toFixed(6)}

New Airfoil: ${result.airfoil.name}
  Points: ${result.airfoil.coordinates?.x.length || 0}
${result.note ? `\n⚠ ${result.note}\n` : ""}
Use --json for full coordinate output.
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "inviscid") {
	// Inviscid analysis
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyzeInviscid } = await import("../analysis/xfoil/wrapper");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const alpha = parseNumber(values.alpha, 5);

		const result = await analyzeInviscid(airfoilObj, alpha);

		if (values.json) {
			await outputResult({ airfoil: airfoilName, alpha, result }, airfoilName);
		} else {
			console.log(`
Inviscid Analysis: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${alpha}° (no boundary layer)

Results:
  CL = ${result.CL.toFixed(4)}
  CM = ${result.CM.toFixed(4)}

Note: No CD in inviscid mode (friction/pressure drag requires BL).
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "screen") {
	const {
		formatScreeningTable,
		SCREENING_OBJECTIVES,
		screenAirfoils,
	} = await import("../analysis/screener");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	const optNum = (raw: string | undefined, name: string): number | undefined => {
		if (raw === undefined) return undefined;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed)) {
			console.error(`Error: --${name} must be a finite number (got "${raw}")`);
			process.exit(1);
		}
		return parsed;
	};

	const rawObjective = (values.objective ?? "max-ld").toLowerCase();
	if (!(SCREENING_OBJECTIVES as readonly string[]).includes(rawObjective)) {
		console.error(
			`Error: --objective must be one of ${SCREENING_OBJECTIVES.join(", ")} (got "${rawObjective}")`,
		);
		process.exit(1);
	}
	const rawEngine = (values.engine ?? "auto").toLowerCase();
	if (!["auto", "neuralfoil", "xfoil", "analytical"].includes(rawEngine)) {
		console.error(
			`Error: screen supports engines auto, neuralfoil, xfoil, analytical (got "${rawEngine}")`,
		);
		process.exit(1);
	}

	const conditions = getFlowConditions();
	const outcome = await withTerminalAbort((term) =>
		screenAirfoils({
			Re: conditions.Re as number,
			Mach: conditions.Mach ?? 0,
			Ncrit: conditions.Ncrit ?? 9,
			engine: rawEngine as "auto" | "neuralfoil" | "xfoil" | "analytical",
			objective: rawObjective as Parameters<typeof screenAirfoils>[0]["objective"],
			targetCl: optNum(values["target-cl"], "target-cl"),
			minThicknessPct: optNum(values["min-thickness"], "min-thickness"),
			maxThicknessPct: optNum(values["max-thickness"], "max-thickness"),
			minCamberPct: optNum(values["min-camber"], "min-camber"),
			maxCamberPct: optNum(values["max-camber"], "max-camber"),
			minClMax: optNum(values["min-clmax"], "min-clmax"),
			maxAbsCm: optNum(values["max-abs-cm"], "max-abs-cm"),
			category: values.category,
			query: values.query ?? positionals[1],
			alphaStart: optNum(values["alpha-start"], "alpha-start"),
			alphaEnd: optNum(values["alpha-end"], "alpha-end"),
			alphaStep: optNum(values["alpha-step"], "alpha-step"),
			maxCandidates: optNum(values["max-candidates"], "max-candidates"),
			top: optNum(values.top ?? values.limit, "top"),
			signal: term.signal,
		}),
	);
	if (outcome.interrupted) interruptAndExit(outcome);
	const report = outcome.result;
	if (!report) process.exit(1);
	if (values.json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(formatScreeningTable(report));
	}
} else if (command === "wing") {
	const { analyzeWingLLT, formatWingReport } = await import("../analysis/lifting-line");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	const optNum = (raw: string | undefined, name: string): number | undefined => {
		if (raw === undefined) return undefined;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed)) {
			console.error(`Error: --${name} must be a finite number (got "${raw}")`);
			process.exit(1);
		}
		return parsed;
	};

	const span = optNum(values.span, "span");
	if (span === undefined) {
		console.error("Error: --span <meters> is required (e.g. aerotui wing \"NACA 2412\" --span 10 --aspect-ratio 8)");
		process.exit(1);
	}
	const rootChord = optNum(values.chord ?? values.root, "chord");
	const aspectRatio = optNum(values["aspect-ratio"], "aspect-ratio");
	if (rootChord === undefined && aspectRatio === undefined) {
		console.error("Error: specify either --chord <meters> or --aspect-ratio <AR>");
		process.exit(1);
	}

	const rawPlanform = (values.planform ?? "trapezoidal").toLowerCase();
	if (rawPlanform !== "trapezoidal" && rawPlanform !== "elliptic") {
		console.error(`Error: --planform must be trapezoidal or elliptic (got "${rawPlanform}")`);
		process.exit(1);
	}
	const rawEngine = (values.engine ?? "auto").toLowerCase();
	if (!["auto", "neuralfoil", "xfoil", "analytical"].includes(rawEngine)) {
		console.error(`Error: wing supports engines auto, neuralfoil, xfoil, analytical (got "${rawEngine}")`);
		process.exit(1);
	}

	const airfoilName = positionals[1];
	const doSweep =
		values.sweep === true ||
		values["alpha-start"] !== undefined ||
		values["alpha-end"] !== undefined;
	const sweep = doSweep
		? {
				start: optNum(values["alpha-start"], "alpha-start") ?? -4,
				end: optNum(values["alpha-end"], "alpha-end") ?? 14,
				step: optNum(values["alpha-step"], "alpha-step") ?? 1,
			}
		: undefined;

	const outcome = await withTerminalAbort((term) =>
		analyzeWingLLT({
			geometry: {
				span,
				rootChord,
				aspectRatio,
				taperRatio: optNum(values.taper, "taper"),
				twistDeg: optNum(values.twist, "twist"),
				planform: rawPlanform as "trapezoidal" | "elliptic",
			},
			airfoil: airfoilName,
			alphaDeg: optNum(values.alpha, "alpha") ?? 4,
			sweep,
			Re: optNum(values.re, "re"),
			Mach: optNum(values.mach, "mach"),
			airspeedMs: optNum(values.airspeed, "airspeed"),
			altitudeM: optNum(values.altitude, "altitude"),
			deltaTempK: optNum(values["delta-temp"], "delta-temp"),
			modes: optNum(values.modes, "modes"),
			engine: rawEngine as "auto" | "neuralfoil" | "xfoil" | "analytical",
			signal: term.signal,
		}),
	);
	if (outcome.interrupted) interruptAndExit(outcome);
	const report = outcome.result;
	if (!report) process.exit(1);
	if (values.json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(formatWingReport(report));
	}
} else if (command === "mission") {
	const {
		analyzeMissionPerformance,
		formatMissionReport,
		PROPULSION_TYPES,
	} = await import("../analysis/mission-performance");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	const optNum = (raw: string | undefined, name: string): number | undefined => {
		if (raw === undefined) return undefined;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed)) {
			console.error(`Error: --${name} must be a finite number (got "${raw}")`);
			process.exit(1);
		}
		return parsed;
	};

	const mass = optNum(values.mass, "mass");
	if (mass === undefined) {
		console.error(
			'Error: --mass <kg> is required (e.g. aerotui mission "NACA 2412" --propulsion electric --mass 12 --battery-mass 3.5 --span 3.4 --aspect-ratio 11)',
		);
		process.exit(1);
	}
	const rawProp = (values.propulsion ?? "electric").toLowerCase();
	if (!(PROPULSION_TYPES as readonly string[]).includes(rawProp)) {
		console.error(
			`Error: --propulsion must be one of ${PROPULSION_TYPES.join(", ")} (got "${rawProp}")`,
		);
		process.exit(1);
	}

	const span = optNum(values.span, "span");
	const rootChord = optNum(values.chord ?? values.root, "chord");
	const aspectRatio = optNum(values["aspect-ratio"], "aspect-ratio");
	const wingAreaM2 = optNum(values.area, "area");
	const airfoilName = positionals[1];
	const rawEngine = (values.engine ?? "auto").toLowerCase();
	if (!["auto", "neuralfoil", "xfoil", "analytical"].includes(rawEngine)) {
		console.error(`Error: mission supports engines auto, neuralfoil, xfoil, analytical (got "${rawEngine}")`);
		process.exit(1);
	}

	const wing =
		span !== undefined
			? {
					span,
					rootChord,
					aspectRatio,
					taperRatio: optNum(values.taper, "taper"),
					twistDeg: optNum(values.twist, "twist"),
					airfoil: airfoilName,
					engine: rawEngine as "auto" | "neuralfoil" | "xfoil" | "analytical",
				}
			: undefined;

	const outcome = await withTerminalAbort((term) =>
		analyzeMissionPerformance({
			aircraft: {
				takeoffMassKg: mass,
				wing,
				wingAreaM2,
				aspectRatio,
				cd0: optNum(values.cd0, "cd0"),
				parasiteDragDeltaCd0: optNum(values["delta-cd0"], "delta-cd0"),
				oswaldEfficiency: optNum(values.oswald, "oswald"),
				clMax: optNum(values.clmax, "clmax"),
			},
			propulsion: {
				type: rawProp as "electric" | "propeller" | "jet",
				batteryMassKg: optNum(values["battery-mass"], "battery-mass"),
				batteryEnergyWh: optNum(values["battery-wh"], "battery-wh"),
				specificEnergyWhKg: optNum(values["specific-energy"], "specific-energy"),
				fuelMassKg: optNum(values["fuel-mass"], "fuel-mass"),
				bsfcKgPerKwh: optNum(values.bsfc, "bsfc"),
				tsfcPerHr: optNum(values.tsfc, "tsfc"),
				propellerEfficiency: optNum(values["prop-eff"], "prop-eff"),
				motorEfficiency: optNum(values["motor-eff"], "motor-eff"),
				maxPowerW: optNum(values["max-power"], "max-power"),
				maxThrustN: optNum(values["max-thrust"], "max-thrust"),
			},
			altitudeM: optNum(values.altitude, "altitude"),
			deltaTempK: optNum(values["delta-temp"], "delta-temp"),
			cruiseAirspeedMs: optNum(values["cruise-speed"], "cruise-speed"),
			signal: term.signal,
		}),
	);
	if (outcome.interrupted) interruptAndExit(outcome);
	const report = outcome.result;
	if (!report) process.exit(1);
	if (values.json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(formatMissionReport(report));
	}
} else if (command === "stability") {
	const {
		analyzeLongitudinalStability,
		formatStabilityReport,
	} = await import("../analysis/stability");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	const optNum = (raw: string | undefined, name: string): number | undefined => {
		if (raw === undefined) return undefined;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed)) {
			console.error(`Error: --${name} must be a finite number (got "${raw}")`);
			process.exit(1);
		}
		return parsed;
	};

	const tailArea = optNum(values["tail-area"], "tail-area");
	const tailArm = optNum(values["tail-arm"], "tail-arm");
	if (tailArea === undefined || tailArm === undefined) {
		console.error(
			'Error: --tail-area <m2> and --tail-arm <m> are required (e.g. aerotui stability "NACA 2412" --span 10.5 --aspect-ratio 7.5 --tail-area 2.8 --tail-arm 4.2 --cg 0.30)',
		);
		process.exit(1);
	}

	const span = optNum(values.span, "span");
	const rootChord = optNum(values.chord ?? values.root, "chord");
	const aspectRatio = optNum(values["aspect-ratio"], "aspect-ratio");
	const airfoilName = positionals[1];
	const rawEngine = (values.engine ?? "auto").toLowerCase();
	if (!["auto", "neuralfoil", "xfoil", "analytical"].includes(rawEngine)) {
		console.error(`Error: stability supports engines auto, neuralfoil, xfoil, analytical (got "${rawEngine}")`);
		process.exit(1);
	}

	const outcome = await withTerminalAbort((term) =>
		analyzeLongitudinalStability({
			wing: {
				llt:
					span !== undefined
						? {
								span,
								rootChord,
								aspectRatio,
								taperRatio: optNum(values.taper, "taper"),
								twistDeg: optNum(values.twist, "twist"),
								airfoil: airfoilName,
								Re: optNum(values.re, "re"),
								engine: rawEngine as "auto" | "neuralfoil" | "xfoil" | "analytical",
							}
						: undefined,
				areaM2: optNum(values.area, "area"),
				macM: optNum(values.mac, "mac"),
				aspectRatio,
				cmAc: optNum(values["cm-ac"], "cm-ac"),
				incidenceDeg: optNum(values["wing-incidence"], "wing-incidence"),
			},
			tail: {
				areaM2: tailArea,
				armM: tailArm,
				aspectRatio: optNum(values["tail-ar"], "tail-ar"),
				efficiency: optNum(values["tail-eff"], "tail-eff"),
				incidenceDeg: optNum(values["tail-incidence"], "tail-incidence"),
				elevatorChordRatio: optNum(values["elevator-ratio"], "elevator-ratio"),
				maxElevatorDeflectionDeg: optNum(values["max-elevator"], "max-elevator"),
			},
			cgPositionMac: optNum(values.cg, "cg") ?? 0.3,
			fuselageCmAlphaPerRad: optNum(values["fuselage-cm-alpha"], "fuselage-cm-alpha"),
			targetCl: optNum(values["target-cl"], "target-cl"),
			signal: term.signal,
		}),
	);
	if (outcome.interrupted) interruptAndExit(outcome);
	const report = outcome.result;
	if (!report) process.exit(1);
	if (values.json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(formatStabilityReport(report));
	}
} else if (command === "compare") {
	// Compare airfoils
	const airfoils = positionals.slice(1);
	if (airfoils.length < 2) {
		console.error("Error: Please specify at least 2 airfoils to compare");
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyze } = await import("../analysis/router");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	try {
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();
		const results: Array<AeroResult & { name: string; LD: number; error?: string }> = [];
		let comparisonFailed = false;

		// ONE controller covers the whole comparison: each airfoil is a separate
		// analysis invocation, but a single scoped terminal abort stops the loop
		// on Ctrl-C — no later items, no orphaned detached solver group.
		const runComparison = async (term?: TerminalAbort): Promise<void> => {
			for (const name of airfoils) {
				if (term?.signal.aborted) return; // no later loop items
				// One bad airfoil must not crash the whole comparison — skip + warn and
				// compare the rest (matches `batch analyze`). createAirfoil throws on an
				// unknown name; analyze can fail too.
				try {
					const airfoilObj = createAirfoil(name);
					const result = await analyze(
						airfoilObj,
						conditions,
						term ? { ...config, signal: term.signal } : config,
					);
					const failure = cfdPointFailure(result);
					comparisonFailed ||= !!failure;
					results.push({
						...result,
						...(failure ? { error: failure } : {}),
						name: airfoilObj.name,
						LD: result.CD !== 0 ? safeLD(result.CL, result.CD) : 0,
					});
				} catch (e) {
					// A cancellation must not be swallowed as a skipped airfoil.
					if (term?.signal.aborted) throw e;
					comparisonFailed = true;
					console.warn(`✗ ${name}: ${e instanceof Error ? e.message : e}`);
				}
			}
		};

		if (isCfdEngine(config.engine)) {
			const outcome = await withTerminalAbort((term) => runComparison(term));
			if (outcome.interrupted) interruptAndExit(outcome);
		} else {
			// Non-CFD: no terminal listeners installed, behavior unchanged.
			await runComparison();
		}

		if (results.length === 0) {
			console.error("No airfoils could be analyzed.");
			process.exit(1);
		}

		// Sort by L/D
		results.sort((a, b) => Number(!!a.error) - Number(!!b.error) || b.LD - a.LD);
		const best = results.find(result => !result.error);
		if (isCfdEngine(config.engine) && comparisonFailed) process.exitCode = 1;

		if (values.json) {
			await outputResult({ conditions, results }, "comparison");
		} else {
			let table = "  Airfoil          CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results) {
				table += `  ${r.name.padEnd(15)} ${r.CL.toFixed(4).padStart(7)}  ${r.CD.toFixed(5).padStart(8)}  ${r.LD.toFixed(1).padStart(7)}  ${r.CM.toFixed(4).padStart(7)}\n`;
			}

			console.log(`
Airfoil Comparison
━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}

${table}
${results.filter(result => result.cfd).map(result => `${result.name}: ${result.cfd!.convergence}, ${result.cfd!.support}; result ${result.cfd!.resultId}${result.error ? `; ${result.error}` : ""}`).join("\n")}
${best ? `Best L/D: ${best.name} with L/D = ${best.LD.toFixed(1)}` : "Best L/D unavailable: no converged CFD results."}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "stall") {
	// Stall analysis
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { generatePolar } = await import("../analysis/router");
	const { getStallAnalysisSummary, detectPreStallWarnings, detectStall } =
		await import("../analysis/stall-detection");
	const { withTerminalAbort, interruptAndExit, renderFoamPolar } = await import("./abort");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		if (!values.json) console.log(`Generating polar for stall analysis...`);
		const stallStep = parseNumber(values["alpha-step"], 0.5);
		const range = {
			start: parseNumber(values["alpha-start"], -2),
			end: parseNumber(values["alpha-end"], 20),
			step: stallStep > 0 ? stallStep : 0.5,
		};

		let polar: Polar;
		if (isCfdEngine(config.engine)) {
			// Scoped terminal-signal abort — a cancelled polar must never feed a
			// stall verdict: retained points only, then interrupted exit.
			const outcome = await withTerminalAbort((term) =>
				generatePolar(airfoilObj, range, conditions.Re, { ...config, signal: term.signal }),
			);
			if (outcome.interrupted) {
				if (outcome.result && outcome.result.points.length > 0) {
					console.log(renderFoamPolar(outcome.result, airfoilObj.name));
				}
				interruptAndExit(outcome);
			}
			polar = outcome.result!;
		} else {
			polar = await generatePolar(airfoilObj, range, conditions.Re, config);
		}

		const cfdFailure = cfdPolarFailure(polar);
		if (cfdFailure) throw new Error(`Stall analysis unavailable: ${cfdFailure}`);
		const stall = detectStall(polar);
		const warnings = detectPreStallWarnings(polar);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, stall, warnings, ...(polar.cfd ? { cfd: polar.cfd, results: polar.points.map(point => point.cfd) } : {}) },
				airfoilName,
			);
		} else {
			console.log(`
${getStallAnalysisSummary(polar)}
${polar.cfd ? `CFD support: ${[...new Set(polar.points.map(point => point.cfd?.support))].join(", ")}` : ""}
Pre-stall Warnings:
${warnings.length > 0 ? warnings.map((w) => `  α = ${w.alpha}°: ${w.indicator}`).join("\n") : "  None detected"}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "render") {
	// Render airfoil as Kitty/Sixel graphics
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { detectGraphicsProtocol } = await import(
		"../visualization/terminal-graphics-detect"
	);
	const { renderKitty } = await import(
		"../visualization/kitty-airfoil-renderer"
	);
	const { renderIterm, renderSixel } = await import(
		"../visualization/sixel-airfoil-renderer"
	);

	try {
		const airfoilObj = createAirfoil(airfoilName);

		// Detect or use specified protocol
		let protocol = values.protocol as "kitty" | "sixel" | "iterm" | "auto" | undefined;
		if (!protocol || protocol === "auto") {
			const detection = await detectGraphicsProtocol();
			protocol = detection.protocol as "kitty" | "sixel" | "iterm";
		}

		const width = parseNumber(values.width, 600);
		const height = parseNumber(values.height, 200);
		const showChord =
			values["show-chord"] !== false && values["no-show-chord"] !== true;

		// Render based on protocol
		if (protocol === "kitty") {
			const output = renderKitty(airfoilObj.coordinates!, {
				width,
				height,
				showChord,
				lineColor: "#00ff88",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
			});
			process.stdout.write(`\x1b[1;36m${airfoilObj.name}\x1b[0m\n\n`);
			process.stdout.write(output);
			process.stdout.write("\n");
		} else if (protocol === "sixel") {
			const output = renderSixel(airfoilObj.coordinates!, {
				width,
				height,
				showChord,
				lineColor: "#00ff88",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
			});
			process.stdout.write(`\x1b[1;36m${airfoilObj.name}\x1b[0m\n\n`);
			process.stdout.write(output);
			process.stdout.write("\n");
		} else if (protocol === "iterm") {
			const output = renderIterm(airfoilObj.coordinates!, {
				width,
				height,
				showChord,
				lineColor: "#00ff88",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
			});
			process.stdout.write(`\x1b[1;36m${airfoilObj.name}\x1b[0m\n\n`);
			process.stdout.write(output);
			process.stdout.write("\n");
		} else {
			console.error(
				"Error: No graphics protocol available. Use a terminal with Kitty or Sixel support.",
			);
			console.error(
				"Supported terminals: Kitty, Ghostty, WezTerm, iTerm2, Windows Terminal 1.22+",
			);
			process.exit(1);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "wireframe") {
	// Render an STL mesh (e.g. an OpenVSP export) as a terminal braille wireframe.
	const file = positionals[1];
	if (!file) {
		console.error("Error: Please specify an STL file (e.g., aerotui wireframe model.stl)");
		process.exit(1);
	}
	const { readFileSync } = await import("node:fs");
	const { parseStl, renderWireframe } = await import(
		"../visualization/stl-wireframe"
	);
	try {
		const tris = parseStl(new Uint8Array(readFileSync(file)));
		if (!tris.length) {
			console.error(`Error: no triangles parsed from ${file}`);
			process.exit(1);
		}
		const cols = parseNumber(values.cols, 80);
		const rows = parseNumber(values.rows, 30);
		const yaw = (parseNumber(values.yaw, 40) * Math.PI) / 180;
		const pitch = (parseNumber(values.pitch, 25) * Math.PI) / 180;
		console.log(`${tris.length} triangles · ${file}`);
		console.log(renderWireframe(tris, { cols, rows, yaw, pitch }));
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "completion") {
	// Generate shell completion scripts
	const { handleCompletion } = await import("./completions/index");
	await handleCompletion(positionals[1], values.shell);
} else if (command === "learn") {
	// The Learn course — theory + tool manuals. The reader lives in the TUI
	// (Shift+L / `:learn`); the CLI exposes the same curriculum headlessly:
	//   learn list                     — the course index (module table)
	//   learn read <module> [--section <id>]  — one module as Markdown
	//   learn search <query>           — full-text search of the course
	//   learn notes [-o notes.md]      — export the reader's personal notes
	const sub = positionals[1];
	const { COURSE } = await import("../learn/content");
	if (sub === "list") {
		const { courseIndexToMarkdown } = await import("../learn/to-markdown");
		const md = courseIndexToMarkdown(COURSE);
		if (values.output) {
			await Bun.write(values.output, md);
			console.log(`Course index written to ${values.output}`);
		} else {
			console.log(md);
		}
	} else if (sub === "read") {
		const moduleId = positionals[2];
		const module = COURSE.modules.find((m) => m.id === moduleId);
		if (!moduleId || !module) {
			console.error(
				`Unknown module "${moduleId ?? ""}". Modules: ${COURSE.modules.map((m) => m.id).join(", ")}`,
			);
			process.exit(1);
		}
		const { moduleToMarkdown } = await import("../learn/to-markdown");
		// Plain-text links: asset/diagram hrefs are resolved to their repo paths
		// (the generated docs use relative hrefs; headless readers get the source path).
		const links = {
			assetHref: (asset: string) => `src/learn/assets/${asset}`,
			diagramHref: (diagramId: string) =>
				`src/learn/assets/diagrams/${diagramId}.png`,
		};
		const md = moduleToMarkdown(module, COURSE, links);
		if (values["section"]) {
			// Resolve the section by its ID, then slice the rendered markdown
			// between "## <title>" headers.
			const targetId = values["section"];
			const section = module.sections.find((s) => s.id === targetId);
			if (!section) {
				console.error(
					`Section "${targetId}" not found in ${module.id}. Sections: ${module.sections.map((s) => s.id).join(", ")}`,
				);
				process.exit(1);
			}
			const lines = md.split("\n");
			let start = -1;
			for (let i = 0; i < lines.length; i++) {
				if (lines[i].startsWith("## ") && lines[i].slice(3).trim() === section.title) {
					start = i;
					break;
				}
			}
			if (start < 0) {
				console.error(`Section "${targetId}" rendered without a heading — content bug`);
				process.exit(1);
			}
			let end = lines.length;
			for (let i = start + 1; i < lines.length; i++) {
				if (lines[i].startsWith("## ")) {
					end = i;
					break;
				}
			}
			if (values.output) {
				await Bun.write(values.output, lines.slice(start, end).join("\n"));
				console.log(`Section written to ${values.output}`);
			} else {
				console.log(lines.slice(start, end).join("\n"));
			}
		} else if (values.output) {
			await Bun.write(values.output, md);
			console.log(`Module written to ${values.output}`);
		} else {
			console.log(md);
		}
	} else if (sub === "search") {
		const query = positionals[2];
		if (!query) {
			console.error("Usage: aerotui learn search <query> [--limit N]");
			process.exit(1);
		}
		const { searchCourse } = await import("../learn/search");
		const limit = Math.min(50, Math.max(1, parseNumber(values.limit, 15)));
		const hits = searchCourse(COURSE, query, limit);
		if (hits.length === 0) {
			console.log(`No matches for "${query}" in the course.`);
		} else {
			console.log(`${hits.length} match${hits.length === 1 ? "" : "es"} for "${query}":\n`);
			for (const h of hits) {
				console.log(`  ${h.moduleId}/${h.sectionId}: ${h.sectionTitle}`);
				console.log(`    ${h.snippet}`);
			}
		}
	} else if (sub === "notes") {
		const { loadNotes } = await import("../learn/notes");
		const { notesToMarkdown } = await import("../learn/notes-export");
		const md = notesToMarkdown(COURSE, await loadNotes());
		if (values.output) {
			await Bun.write(values.output, md);
			console.log(`Notes written to ${values.output}`);
		} else {
			console.log(md);
		}
	} else {
		console.error(
			"Usage: aerotui learn <list | read <module> | search <query> | notes> [-o file.md] [--section <id>]",
		);
		process.exit(1);
	}
} else if (command === "setup") {
	const { runSetup } = await import("./setup");
	const { withTerminalAbort, interruptedExitCode } = await import("./abort");
	try {
		const outcome = await withTerminalAbort(async term => {
			return runSetup(positionals[1], { bashrc: values.bashrc, executable: values.executable, gmsh: values.gmsh, apply: values.apply, json: values.json, signal: term.signal });
		});
		process.exitCode = outcome.result?.applied ? 0 : outcome.interrupted ? interruptedExitCode(outcome.terminatedBy ?? "SIGINT") : 0;
	} catch (error) {
		console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	}
} else if (command === "doctor") {
	const { runDoctor } = await import("./doctor");
	const { withTerminalAbort, interruptedExitCode } = await import("./abort");
	try {
		const outcome = await withTerminalAbort(term => runDoctor(values.json ?? false, {
			features: values.feature, verify: values.verify,
			timeoutMs: values["check-timeout-ms"] === undefined ? undefined : Number(values["check-timeout-ms"]),
			signal: term.signal,
		}, { all: values.all ?? false }));
		process.exitCode = outcome.interrupted ? interruptedExitCode(outcome.terminatedBy ?? "SIGINT") : outcome.result ? 0 : 1;
	} catch (error) {
		console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	}
} else if (command === "neuralfoil") {
	// One-command install / status of the real NeuralFoil ML engine.
	const sub = positionals[1] ?? "status";
	const {
		installNeuralFoil,
		neuralFoilPython,
		verifyNeuralFoilImport,
		NEURALFOIL_VENV_DIR,
	} = await import("../integrations/neuralfoil/installer");
	if (sub === "install") {
		console.log("Installing the NeuralFoil ML engine into a managed venv…");
		const r = installNeuralFoil((line) => console.log(`  ${line}`));
		if (r.ok) {
			console.log(`\n✓ NeuralFoil ML installed (${r.python})`);
			console.log(
				"  AeroTUI now uses it automatically for the 'neuralfoil' and 'auto' engines.",
			);
		} else {
			console.error(`\n✗ ${r.error}`);
			process.exit(1);
		}
	} else if (sub === "status") {
		const py = neuralFoilPython();
		const installed = Boolean(py && verifyNeuralFoilImport());
		if (installed) {
			console.log(`✓ NeuralFoil ML engine installed (${py})`);
		} else if (py) {
			console.log("✗ venv present but `import neuralfoil` fails — reinstall:");
			console.log("  Run 'aerotui neuralfoil install'.");
		} else {
			console.log("✗ NeuralFoil ML engine not installed.");
			console.log("  Run 'aerotui neuralfoil install' for high-fidelity results.");
			console.log(
				"  Without it, analysis uses the analytical thin-airfoil estimate.",
			);
			console.log(`  (managed venv: ${NEURALFOIL_VENV_DIR})`);
		}
		// Exit non-zero when not usable, matching `doctor` / `cfd verify` so scripts can
		// gate on it (`aerotui neuralfoil status && …`).
		if (!installed) process.exit(1);
	} else {
		console.error(`Unknown subcommand 'neuralfoil ${sub}'. Use: install | status`);
		process.exit(1);
	}
} else if (command === "vault") {
	// Vault operations
	const subCommand = positionals[1];
	const { VaultManager, migrateLegacyCwdVault } = await import("../core/vault");
	const vaultPath = getDefaultVaultDir();
	if (!process.env.AEROTUI_VAULT) migrateLegacyCwdVault(vaultPath);
	const vault = new VaultManager(vaultPath);

	if (subCommand === "init") {
		// Initialize vault
		const name = positionals[2] || "My Workspace";
		await vault.initializeWorkspace(name);
		console.log(`Vault initialized at ${vaultPath}`);
	} else if (subCommand === "list" || subCommand === "ls") {
		// List stored polars
		const workspace = await vault.loadWorkspace();
		if (!workspace) {
			console.error("No vault found. Run 'aerotui vault init' first.");
			process.exit(1);
		}

		const polars = vault.listPolars();
		if (polars.length === 0) {
			console.log("No polars stored in vault.");
		} else {
			if (values.json) {
				await outputResult(polars, "polars");
			} else {
				console.log(`\nVault: ${workspace.name}`);
				console.log("━".repeat(50));
				console.log("ID                  Airfoil          Re        CL_max");
				console.log("━".repeat(50));
				for (const p of polars) {
					const clMax = p.characteristics?.CL_max?.toFixed(3) || "N/A";
					console.log(
						`${p.id.slice(0, 16).padEnd(18)}  ${p.polar.airfoil.name.padEnd(15)}  ${p.polar.Re.toExponential(1).padStart(8)}  ${clMax}`,
					);
				}
				console.log(`\nTotal: ${polars.length} polars`);
			}
		}
	} else if (subCommand === "show" || subCommand === "get") {
		// Show polar details
		const polarId = positionals[2];
		if (!polarId) {
			console.error("Error: Please specify a polar ID");
			process.exit(1);
		}

		if (!(await vault.loadWorkspace())) {
			console.error("No vault found. Run 'aerotui vault init' first.");
			process.exit(1);
		}
		const polar = vault.getPolar(polarId);
		if (!polar) {
			console.error(`Polar ${polarId} not found`);
			process.exit(1);
		}

		if (values.json) {
			await outputResult(polar, polar.polar.airfoil.name);
		} else {
			console.log(`\nPolar: ${polar.polar.airfoil.name}`);
			console.log("━".repeat(40));
			console.log(`ID: ${polar.id}`);
			console.log(`Re: ${polar.polar.Re.toExponential(2)}`);
			console.log(`Source: ${polar.polar.source}`);
			console.log(`Points: ${polar.polar.points.length}`);
			if (polar.characteristics) {
				console.log(`CL_max: ${polar.characteristics.CL_max?.toFixed(3)}`);
				console.log(`L/D_max: ${polar.characteristics.LD_max?.toFixed(1)}`);
			}
			if (polar.notes) {
				console.log(`Notes: ${polar.notes}`);
			}
		}
	} else if (subCommand === "delete" || subCommand === "rm") {
		// Delete polar
		const polarId = positionals[2];
		if (!polarId) {
			console.error("Error: Please specify a polar ID");
			process.exit(1);
		}

		if (!(await vault.loadWorkspace())) {
			console.error("No vault found. Run 'aerotui vault init' first.");
			process.exit(1);
		}
		// Deletion is irreversible — require an explicit --yes so a mistyped command
		// (or a shell glob) can't silently destroy a stored polar.
		if (!values.yes) {
			console.error(
				`Refusing to delete polar ${polarId} without --yes (this cannot be undone).`,
			);
			process.exit(1);
		}
		const deleted = await vault.deletePolar(polarId);
		if (deleted) {
			console.log(`Deleted polar ${polarId}`);
		} else {
			console.error(`Polar ${polarId} not found`);
			process.exit(1);
		}
	} else if (subCommand === "export") {
		// Export polar
		const polarId = positionals[2];
		if (!polarId) {
			console.error("Error: Please specify a polar ID");
			process.exit(1);
		}

		if (!(await vault.loadWorkspace())) {
			console.error("No vault found. Run 'aerotui vault init' first.");
			process.exit(1);
		}
		const polar = vault.getPolar(polarId);
		if (!polar) {
			console.error(`Polar ${polarId} not found`);
			process.exit(1);
		}

		// Export as CSV
		let csv = `# Polar for ${polar.polar.airfoil.name}\n`;
		csv += `# Re = ${polar.polar.Re.toExponential(2)}, Mach = ${polar.polar.Mach}\n`;
		csv += "alpha,CL,CD,CM,Top_Xtr,Bot_Xtr\n";
		for (const p of polar.polar.points) {
			csv += `${p.alpha},${p.CL},${p.CD},${p.CM},${p.Top_Xtr ?? ""},${p.Bot_Xtr ?? ""}\n`;
		}

		if (values.output) {
			await Bun.write(values.output, csv);
			console.log(`Exported to ${values.output}`);
		} else {
			console.log(csv);
		}
	} else {
		console.log(`
Vault Commands:
  aerotui vault init [name]    Initialize the configured default vault
  aerotui vault list           List all stored polars
  aerotui vault show <id>      Show polar details
  aerotui vault delete <id>    Delete a polar
  aerotui vault export <id>    Export polar as CSV

Environment:
  AEROTUI_VAULT    Path to vault directory (default: AEROTUI_HOME/workspace)
  AEROTUI_HOME     Root data directory (default: ~/.aerotui)
`);
	}
} else if (command === "smooth") {
	// Surface smoothing (GDES SMOO equivalent) — de-noise coordinates.
	const airfoilName = positionals[1];
	const strength = parseNumber(positionals[2], 0.5);
	const iterations = parseNumber(positionals[3], 2);
	if (!airfoilName) {
		console.error('Error: Usage: aerotui smooth "NACA 0012" [strength 0-1] [iters] -o out.dat');
		process.exit(1);
	}
	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { smoothSurface } = await import("../core/geometry");
	try {
		const airfoilObj = createAirfoil(airfoilName);
		if (!airfoilObj.coordinates || airfoilObj.coordinates.x.length < 5) {
			console.error("Error: airfoil has no coordinates to smooth");
			process.exit(1);
		}
		const smoothed = smoothSurface(airfoilObj.coordinates, strength, iterations);
		const out = { ...airfoilObj, name: `${airfoilObj.name} (smoothed)`, coordinates: smoothed };
		if (values.output) {
			await Bun.write(values.output, exportAirfoilDat(out));
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(out, out.name);
		} else {
			console.log(`Smoothed: ${out.name} (λ=${strength}, ${iterations} iters, ${smoothed.x.length} pts)`);
			console.log("Use -o <file>.dat to save");
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "tfac") {
	// Thickness factor modification
	const airfoilName = positionals[1];
	const factor = parseNumber(positionals[2], 1.0);
	if (!airfoilName) {
		console.error('Error: Usage: aerotui tfac "NACA 0012" 1.2');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification } = await import("../core/geometry");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const result = applyModification(airfoilObj, "thickness_scale", {
			thicknessFactor: factor,
		});

		if (values.output) {
			const dat = exportAirfoilDat(result.airfoil);
			await Bun.write(values.output, dat);
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(result.airfoil, result.airfoil.name);
		} else {
			console.log(`Modified: ${result.airfoil.name}`);
			console.log(`Thickness scaled by ${factor}x`);
			console.log(`Use -o <file>.dat to save`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "tset") {
	// Set thickness
	const airfoilName = positionals[1];
	const thickness = parseNumber(positionals[2], 12);
	if (!airfoilName) {
		console.error('Error: Usage: aerotui tset "NACA 0012" 15');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification } = await import("../core/geometry");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const result = applyModification(airfoilObj, "thickness_set", {
			targetThickness: thickness / 100,
		});

		if (values.output) {
			const dat = exportAirfoilDat(result.airfoil);
			await Bun.write(values.output, dat);
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(result.airfoil, result.airfoil.name);
		} else {
			console.log(`Modified: ${result.airfoil.name}`);
			console.log(`Thickness set to ${thickness}%`);
			console.log(`Use -o <file>.dat to save`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "flap") {
	// Flap deflection
	const airfoilName = positionals[1];
	const deflection = parseNumber(positionals[2], 10);
	const hingePos = parseNumber(positionals[3], 0.75);
	if (!airfoilName) {
		console.error('Error: Usage: aerotui flap "NACA 0012" 10 0.75');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification } = await import("../core/geometry");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const result = applyModification(airfoilObj, "flap_deflection", {
			flapDeflection: deflection,
			flapHingeX: hingePos,
		});

		if (values.output) {
			const dat = exportAirfoilDat(result.airfoil);
			await Bun.write(values.output, dat);
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(result.airfoil, result.airfoil.name);
		} else {
			console.log(`Modified: ${result.airfoil.name}`);
			console.log(`Flap: ${deflection}° at ${(hingePos * 100).toFixed(0)}% chord`);
			console.log(`Use -o <file>.dat to save`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "camber") {
	// Camber scale
	const airfoilName = positionals[1];
	const factor = parseNumber(positionals[2], 1.5);
	if (!airfoilName) {
		console.error('Error: Usage: aerotui camber "NACA 0012" 1.5');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification } = await import("../core/geometry");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const result = applyModification(airfoilObj, "camber_scale", {
			camberFactor: factor,
		});

		if (values.output) {
			const dat = exportAirfoilDat(result.airfoil);
			await Bun.write(values.output, dat);
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(result.airfoil, result.airfoil.name);
		} else {
			console.log(`Modified: ${result.airfoil.name}`);
			console.log(`Camber scaled by ${factor}x`);
			console.log(`Use -o <file>.dat to save`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "blend") {
	// Blend two airfoils
	const airfoil1Name = positionals[1];
	const airfoil2Name = positionals[2];
	const weight = parseNumber(values["weight"] as string | undefined, 0.5);

	if (!airfoil1Name || !airfoil2Name) {
		console.error('Error: Usage: aerotui blend "NACA 0012" "NACA 4412" --weight=0.5');
		console.log("  --weight  Blend weight 0-1 (0 = 100% first, 1 = 100% second, default: 0.5)");
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { blendAirfoils } = await import("../core/geometry");

	try {
		const airfoil1 = createAirfoil(airfoil1Name);
		const airfoil2 = createAirfoil(airfoil2Name);
		const result = blendAirfoils(airfoil1, airfoil2, weight);

		if (!result) {
			console.error("Error: Could not blend airfoils (missing coordinates or mismatched points)");
			process.exit(1);
		}

		if (values.output) {
			const dat = exportAirfoilDat(result);
			await Bun.write(values.output, dat);
			console.log(`Wrote ${values.output}`);
		} else if (values.json) {
			await outputResult(result, result.name);
		} else {
			console.log(`Blended: ${result.name}`);
			console.log(`Weight: ${Math.round(weight * 100)}% ${airfoil2Name}`);
			console.log(`Use -o <file>.dat to save`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "batch") {
	// Batch processing
	const subCommand = positionals[1];
	const airfoilArgs = positionals.slice(2);

	if (!subCommand || airfoilArgs.length === 0) {
		console.error('Error: Usage: aerotui batch <analyze|polar> <airfoil1> [airfoil2] ...');
		console.log('Example: aerotui batch analyze "NACA 0012" "NACA 2412" "NACA 4412" -r 1e6 -a 5');
		console.log('Example: aerotui batch polar "NACA 0012" "e423" -r 1e6');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyze, generatePolar } = await import("../analysis/router");
	const { withTerminalAbort, interruptAndExit } = await import("./abort");

	const conditions = getFlowConditions();
	const config = getAnalysisConfig();

	// Under --json, stdout must be ONLY the JSON document, so progress/status goes to
	// stderr (piping `batch … --json | jq` otherwise choked on the progress preamble).
	const note = (m: string) => (values.json ? console.error(m) : console.log(m));

	note(`Processing ${airfoilArgs.length} airfoils...`);

	const results: Array<{ name: string; result: unknown; error?: string }> = [];

	// ONE controller covers the whole batch (both sub-routes): a single scoped
	// terminal abort stops the loop on Ctrl-C — no later items, no orphaned
	// detached solver group, no partial results published.
	const alphaRange = {
		start: parseNumber(values["alpha-start"], -5),
		end: parseNumber(values["alpha-end"], 15),
		step: parseNumber(values["alpha-step"], 0.5),
	};

	const runBatch = async (term?: TerminalAbort): Promise<void> => {
		if (subCommand === "analyze") {
			// Batch single-point analysis
			for (const name of airfoilArgs) {
				if (term?.signal.aborted) return; // no later loop items
				try {
					const airfoil = createAirfoil(name);
					const result = await analyze(
						airfoil,
						conditions,
						term ? { ...config, signal: term.signal } : config,
					);
					const failure = cfdPointFailure(result);
					results.push({ name, result, ...(failure ? { error: failure } : {}) });
					note(failure ? `✗ ${name}: ${failure}` : `✓ ${name}: CL=${result.CL?.toFixed(4) ?? "N/A"} CD=${result.CD?.toFixed(5) ?? "N/A"}${result.cfd ? `; ${result.cfd.support}; result ${result.cfd.resultId}` : ""}`);
				} catch (error) {
					// A cancellation must not be recorded as a per-airfoil failure
					// (and the loop must stop, not continue).
					if (term?.signal.aborted) throw error;
					const errMsg = error instanceof Error ? error.message : String(error);
					results.push({ name, result: null, error: errMsg });
					note(`✗ ${name}: ${errMsg}`);
				}
			}
		} else if (subCommand === "polar") {
			// Batch polar generation
			for (const name of airfoilArgs) {
				if (term?.signal.aborted) return; // no later loop items
				try {
					const airfoil = createAirfoil(name);
					const polar = await generatePolar(
						airfoil,
						alphaRange,
						conditions.Re,
						term ? { ...config, signal: term.signal } : config,
					);
					// A cancelled polar RESOLVES — it must not be published as a
					// successful batch item, and the batch must not continue.
					if (term?.signal.aborted) return;
					const failure = cfdPolarFailure(polar);
					results.push({ name, result: polar, ...(failure ? { error: failure } : {}) });
					if (failure) { note(`✗ ${name}: ${failure}`); continue; }
					if (polar.cfd) note(`CFD support: ${[...new Set(polar.points.map(point => point.cfd?.support))].join(", ")}`);
					const maxPoint = polar.points.reduce((max, p) => p.CL > max.CL ? p : max, polar.points[0]);
					note(`✓ ${name}: CL_max=${maxPoint?.CL?.toFixed(3) ?? "N/A"} @ α=${maxPoint?.alpha?.toFixed(1) ?? "N/A"}°`);
				} catch (error) {
					if (term?.signal.aborted) throw error;
					const errMsg = error instanceof Error ? error.message : String(error);
					results.push({ name, result: null, error: errMsg });
					note(`✗ ${name}: ${errMsg}`);
				}
			}
		} else {
			console.error(`Unknown batch subcommand: ${subCommand}`);
			console.log('Available: analyze, polar');
			process.exit(1);
		}
	};

	if (isCfdEngine(config.engine)) {
		const outcome = await withTerminalAbort((term) => runBatch(term));
		if (outcome.interrupted) interruptAndExit(outcome);
	} else {
		// Non-CFD: no terminal listeners installed, behavior unchanged.
		await runBatch();
	}

	// Output results
	if (values.json) {
		console.log(JSON.stringify(results, null, 2));
	} else if (values.output) {
		await Bun.write(values.output, JSON.stringify(results, null, 2));
		console.log(`\nResults saved to ${values.output}`);
	}

	const nOk = results.filter((r) => !r.error).length;
	note(`\nCompleted: ${nOk}/${airfoilArgs.length} successful`);
	// Exit non-zero when nothing succeeded — consistent with compare / cfd verify, so
	// `aerotui batch … && <next>` doesn't proceed on a wholly-failed batch.
	if (airfoilArgs.length > 0 && (nOk === 0 || (isCfdEngine(config.engine) && nOk < airfoilArgs.length))) process.exitCode = 1;
} else if (command === "vsp") {
	// OpenVSP operations
	const subCommand = positionals[1];
	const { VSPService, checkVSPAvailability } = await import("../integrations/openvsp/service");
	const vsp = new VSPService();

	// Stateless session contract: analyze/export/mass operate on the SHARED
	// session model (`vsp load` persists it). With no session model they must
	// fail BEFORE OpenVSP is called — the old flow silently ran VSPAERO on an
	// empty model (minutes wasted), exported an empty geometry set, or reported
	// all-zero mass properties (round-1 finding).
	if (subCommand === "analyze" || subCommand === "export" || subCommand === "mass") {
		const { existsSync } = await import("node:fs");
		const { VSP_TEMP_MODEL_PATH } = await import("../integrations/openvsp/service");
		if (!existsSync(VSP_TEMP_MODEL_PATH)) {
			console.error("No model loaded. Use 'aerotui vsp load <file.vsp3>' or build one first.");
			process.exit(1);
		}
	}

	// Check availability first — but let `vsp status` through even when OpenVSP is
	// missing (it's the command that DIAGNOSES a missing/broken install).
	const status = await checkVSPAvailability();
	if (subCommand !== "status" && !status.available && !status.pythonApiAvailable) {
		console.error("Error: OpenVSP is not installed or not available.");
		console.log("Install OpenVSP from: https://openvsp.org");
		console.log("Or run: ./scripts/install.sh");
		process.exit(1);
	}

	if (subCommand === "load") {
		// Load a .vsp3 file
		const filePath = positionals[2];
		if (!filePath) {
			console.error("Error: Please specify a .vsp3 file to load");
			process.exit(1);
		}

		try {
			const model = await vsp.loadModel(filePath);
			// Publish as the session model so the NEXT CLI command (vsp analyze / mass /
			// extract) operates on it — each command is a separate process that reads
			// the shared session .vsp3, so a load that didn't persist was a no-op.
			const { publishModelToSession } = await import("../integrations/openvsp/service");
			const { resolve } = await import("node:path");
			publishModelToSession(resolve(filePath));
			if (values.json) {
				await outputResult(model, "model");
			} else {
				console.log(`\nLoaded: ${model.name}`);
				console.log("━".repeat(40));
				console.log(`Geometries: ${model.geometries.length}`);
				for (const geom of model.geometries) {
					console.log(`  - ${geom.name} (${geom.type})`);
				}
				console.log(`\nNow the working model — analyze with: aerotui vsp analyze`);
			}
		} catch (error) {
			console.error("Error loading model:", error);
			process.exit(1);
		}
	} else if (subCommand === "export") {
		// Export model
		const format = positionals[2] as "stl" | "obj" | "step" | "iges" | "dxf" | "svg";
		const outputPath = positionals[3] || values.output;

		if (!format || !outputPath) {
			console.error("Error: Usage: aerotui vsp export <format> <output>");
			console.log("Formats: stl, obj, step, iges, dxf, svg");
			process.exit(1);
		}

		try {
			const result = await vsp.exportModel({ format, outputPath });
			console.log(`Exported to: ${result}`);
		} catch (error) {
			console.error("Error exporting:", error);
			process.exit(1);
		}
	} else if (subCommand === "analyze") {
		// Run VSPAERO analysis
		const conditions = getFlowConditions();

		try {
			const { withTerminalAbort, interruptAndExit } = await import("./abort");
			const outcome = await withTerminalAbort(term => vsp.runVSPAero({
				alpha: conditions.alpha,
				mach: conditions.Mach,
				analysisType: "vortex_lattice",
			}, { signal: term.signal }));
			if (outcome.interrupted) interruptAndExit(outcome);
			const result = outcome.result!;

			if (values.json) {
				await outputResult(result, "vspaero");
			} else {
				console.log(`\nVSPAERO Analysis Results`);
				console.log("━".repeat(50));
				console.log(`Analysis time: ${result.analysisTime.toFixed(2)}s`);
				console.log("Convergence: unverified; inspect solver evidence before relying on the result.");
				console.log("\n  α[°]     CL        CDi       L/D      CMy");
				console.log("━".repeat(50));
				const { vspLiftToDrag } = await import("../integrations/openvsp/types");
				for (const r of result.results) {
					const ld = vspLiftToDrag(r)?.toFixed(1) ?? "n/a";
					console.log(`${r.alpha.toFixed(1).padStart(6)}  ${r.CL.toFixed(4).padStart(8)}  ${r.CDi.toFixed(5).padStart(8)}  ${ld.padStart(7)}  ${r.CMy.toFixed(4).padStart(7)}`);
				}
			}
		} catch (error) {
			console.error("Error running VSPAERO:", error);
			process.exit(1);
		}
	} else if (subCommand === "mass") {
		// Compute mass properties
		try {
			const mass = await vsp.computeMassProperties();
			if (values.json) {
				await outputResult(mass, "mass");
			} else {
				console.log(`\nMass Properties`);
				console.log("━".repeat(30));
				console.log(`Mass: ${mass.mass.toFixed(3)} kg`);
				console.log(`CG: (${mass.cgX.toFixed(4)}, ${mass.cgY.toFixed(4)}, ${mass.cgZ.toFixed(4)})`);
				console.log(`Ixx: ${mass.ixx.toExponential(3)}`);
				console.log(`Iyy: ${mass.iyy.toExponential(3)}`);
				console.log(`Izz: ${mass.izz.toExponential(3)}`);
			}
		} catch (error) {
			console.error("Error computing mass properties:", error);
			process.exit(1);
		}
	} else if (subCommand === "geom") {
		// Geometry operations
		const geomCommand = positionals[2];

		if (geomCommand === "list") {
			// Each CLI invocation is a fresh process, so getCurrentModel() is empty
			// unless we built in THIS process. Fall back to the shared session model
			// (what `vsp load`/`vsp aircraft`/… persisted) so `geom list` is honest.
			let model = vsp.getCurrentModel();
			if (!model) {
				const { existsSync } = await import("node:fs");
				const { VSP_TEMP_MODEL_PATH } = await import("../integrations/openvsp/service");
				if (existsSync(VSP_TEMP_MODEL_PATH)) {
					model = await vsp.loadModel(VSP_TEMP_MODEL_PATH);
				}
			}
			if (!model || model.geometries.length === 0) {
				console.log("No model loaded. Use 'aerotui vsp load <file.vsp3>' or build one first.");
			} else {
				console.log(`\nGeometries in ${model.name}:`);
				for (const geom of model.geometries) {
					console.log(`  ${geom.id.slice(0, 8)}: ${geom.name} (${geom.type})`);
				}
			}
		} else if (geomCommand === "add") {
			const geomType = positionals[3];
			if (geomType === "wing") {
				const span = parseNumber(values["span"] as string | undefined, 10);
				const chord = parseNumber(values["chord"] as string | undefined, 2);
				const name = positionals[4] || "Wing";

				try {
					const wingId = await vsp.addWing({
						name,
						span,
						rootChord: chord,
					});
					console.log(`Added wing: ${name} (ID: ${wingId.slice(0, 8)})`);
				} catch (error) {
					console.error("Error adding wing:", error);
					process.exit(1);
				}
			} else if (geomType === "fuselage") {
				const length = parseNumber(values["length"] as string | undefined, 10);
				const diameter = parseNumber(values["diameter"] as string | undefined, 2);
				const name = positionals[4] || "Fuselage";

				try {
					const fuseId = await vsp.addFuselage({
						name,
						length,
						diameter,
					});
					console.log(`Added fuselage: ${name} (ID: ${fuseId.slice(0, 8)})`);
				} catch (error) {
					console.error("Error adding fuselage:", error);
					process.exit(1);
				}
			} else {
				console.error(`Unknown geometry type: ${geomType}`);
				console.log("Available: wing, fuselage");
				process.exit(1);
			}
		} else {
			console.log(`
VSP Geometry Commands:
  aerotui vsp geom list                      List geometries in current model
  aerotui vsp geom add wing <name>           Add wing geometry
    --span=<meters>                          Wing span (default: 10)
    --chord=<meters>                         Root chord (default: 2)
  aerotui vsp geom add fuselage <name>       Add fuselage geometry
    --length=<meters>                        Fuselage length (default: 10)
    --diameter=<meters>                      Fuselage diameter (default: 2)
`);
		}
	} else if (subCommand === "demo") {
		// Create a ready-made demo aircraft — CLI/agent parity with the TUI's one-key
		// create. Same shared presets, so the geometry is identical everywhere.
		const type = positionals[2];
		const { DEMO_MODELS } = await import("../integrations/openvsp/demo-presets");
		if (!type) {
			console.error("Error: Usage: aerotui vsp demo <type> [-o out.vsp3]");
			console.log(`Types: ${DEMO_MODELS.map((d) => `${d.type} (${d.name})`).join(", ")}`);
			process.exit(1);
		}
		try {
			const def = await vsp.createDemo(type);
			const { getDataDir } = await import("../core/paths");
			const { join } = await import("node:path");
			const out = values.output || join(getDataDir(), "models", `${def.type}_demo.vsp3`);
			await vsp.saveModel(out);
			const model = vsp.getCurrentModel();
			if (values.json) {
				await outputResult(
					{ type: def.type, name: def.name, path: out, geometries: model?.geometries ?? [] },
					def.type,
				);
			} else {
				console.log(`\nCreated ${def.name} (${def.type})`);
				console.log("━".repeat(40));
				console.log(`Geometries: ${model?.geometries.length ?? 0}`);
				for (const g of model?.geometries ?? []) console.log(`  - ${g.name} (${g.type})`);
				console.log(`Saved: ${out}`);
			}
		} catch (error) {
			console.error("Error creating demo:", error instanceof Error ? error.message : error);
			process.exit(1);
		}
	} else if (subCommand === "wing") {
		// Build a multi-section wing lofted from library airfoils. Takes a JSON
		// WingDefinition — a file path, or inline JSON (starts with '{').
		const arg = positionals[2];
		if (!arg) {
			console.error("Error: Usage: aerotui vsp wing <def.json | inline-json>");
			console.log(
				'Example: aerotui vsp wing \'{"name":"W","stations":[{"airfoil":"NACA 2412","chord":1.6},{"airfoil":"NACA 0010","chord":0.6}],"segments":[{"span":4,"sweep":5,"dihedral":3}]}\'',
			);
			console.log("Each station = airfoil + chord (root→tip); each segment = span/sweep/dihedral/twist.");
			process.exit(1);
		}
		let def: import("../integrations/openvsp/wing-builder").WingDefinition;
		try {
			const raw = arg.trim().startsWith("{") ? arg : await Bun.file(arg).text();
			def = JSON.parse(raw);
		} catch (e) {
			console.error(`Error: invalid wing definition (${e instanceof Error ? e.message : e})`);
			process.exit(1);
		}
		try {
			const geom = await vsp.buildWing(def);
			const { getDataDir } = await import("../core/paths");
			const { join } = await import("node:path");
			const out = values.output || join(getDataDir(), "models", `${def.name || "wing"}.vsp3`);
			await vsp.saveModel(out);
			if (values.json) {
				await outputResult({ wing: geom.name, id: geom.id, stations: def.stations.length, path: out }, "wing");
			} else {
				console.log(`\nBuilt wing "${geom.name}" — ${def.stations.length} stations`);
				console.log("━".repeat(40));
				for (let i = 0; i < def.stations.length; i++) {
					console.log(`  station ${i + 1}: ${def.stations[i].airfoil} · chord ${def.stations[i].chord} m`);
				}
				console.log(`Saved: ${out}  ·  analyze with: aerotui vsp analyze`);
			}
		} catch (error) {
			console.error("Error building wing:", error instanceof Error ? error.message : error);
			process.exit(1);
		}
	} else if (subCommand === "aircraft") {
		// Assemble a full aircraft (wing + optional fuselage + H/V tails) into one
		// model from an AircraftPreset JSON — the CLI/agent twin of the Aircraft
		// Designer. Same buildAircraft path, so the geometry matches everywhere.
		const arg = positionals[2];
		if (!arg) {
			console.error("Error: Usage: aerotui vsp aircraft <preset.json | inline-json> [-o out.vsp3]");
			console.log(
				'Example: aerotui vsp aircraft \'{"wing":{"name":"Wing","span":9,"rootChord":1.4,"tipChord":0.7,"sweep":3,"dihedral":4},"fuselage":{"name":"Fuselage","length":7,"diameter":1},"hTail":{"name":"HTail","span":3,"rootChord":0.7,"xLoc":5.7},"vTail":{"name":"VTail","span":1.2,"rootChord":0.7,"xLoc":5.7,"vertical":true}}\'',
			);
			console.log("Preset = { wing, fuselage?, hTail?, vTail? }. Tails need xLoc (aft position, m).");
			process.exit(1);
		}
		let preset: import("../integrations/openvsp/param-geometry").AircraftPreset;
		try {
			const raw = arg.trim().startsWith("{") ? arg : await Bun.file(arg).text();
			preset = JSON.parse(raw);
		} catch (e) {
			console.error(`Error: invalid aircraft preset (${e instanceof Error ? e.message : e})`);
			process.exit(1);
		}
		const acName = (values.name as string) || "aircraft";
		try {
			await vsp.buildAircraft(acName, preset);
			const { getDataDir } = await import("../core/paths");
			const { join } = await import("node:path");
			const out = values.output || join(getDataDir(), "models", `${acName}.vsp3`);
			await vsp.saveModel(out);
			const model = vsp.getCurrentModel();
			const parts = ["wing", preset.fuselage && "fuselage", preset.hTail && "H-tail", preset.vTail && "V-tail"]
				.filter(Boolean)
				.join(" + ");
			if (values.json) {
				await outputResult(
					{ name: acName, parts, path: out, geometries: model?.geometries ?? [] },
					"aircraft",
				);
			} else {
				console.log(`\nBuilt aircraft "${acName}" — ${parts}`);
				console.log(`  ${model?.geometries.length ?? 0} geometries`);
				console.log(`Saved: ${out}  ·  analyze with: aerotui vsp analyze`);
			}
		} catch (error) {
			console.error("Error building aircraft:", error instanceof Error ? error.message : error);
			process.exit(1);
		}
	} else if (subCommand === "extract") {
		// Extract a wing section airfoil from a model → .dat, or run a CFD solve on it.
		// Model source: a positional .vsp3, else the shared session model (from a prior
		// TUI build/load or `vsp wing`/`vsp demo`). This is the headless VSP→CFD bridge.
		const { VSP_TEMP_MODEL_PATH, extractAirfoilFromWing } = await import(
			"../integrations/openvsp/service"
		);
		const { existsSync } = await import("node:fs");
		const modelArg = positionals[2];
		const modelPath = modelArg ?? VSP_TEMP_MODEL_PATH;
		const station = parseNumber(values.station, 0);
		if (!existsSync(modelPath)) {
			console.error(
				`Error: no model at ${modelPath}. Pass a .vsp3 (aerotui vsp extract model.vsp3) or build one first (aerotui vsp wing … / aerotui vsp demo …).`,
			);
			process.exit(1);
		}
		try {
			const model = await vsp.loadModel(modelPath);
			const wing =
				model.geometries.find((g) => g.type === "WING" || /wing/i.test(g.name)) ??
				model.geometries[0];
			if (!wing) {
				console.error("Error: model has no geometry to extract a section from.");
				process.exit(1);
			}
			const ex = await extractAirfoilFromWing(wing.id, station, modelPath);
			if (!ex.success || !ex.data) {
				console.error(`Error extracting section: ${ex.error ?? "unknown error"}`);
				process.exit(1);
			}
			const { coordinatesToAirfoil, exportAirfoilDat } = await import("../core/airfoil");
			const af = coordinatesToAirfoil(
				ex.data.x,
				ex.data.y,
				ex.data.name || `${wing.name}_${station.toFixed(2)}`,
			);

			if (values.cfd) {
				// Run a real OpenFOAM solve on the extracted section (the "ready for CFD" path).
				const { analyze } = await import("../analysis/router");
				const { withTerminalAbort, reportInterrupted, interruptedExitCode } = await import("./abort");
				const conditions = getFlowConditions();
				// Scoped terminal-signal abort — same contract as `cfd run`: the
				// detached solver group is killed on Ctrl-C, not orphaned.
				const outcome = await withTerminalAbort((term) =>
					analyze(af, conditions, {
						...getAnalysisConfig(),
						engine: "openfoam",
						signal: term.signal,
					}),
				);
				if (outcome.interrupted) {
					console.error(reportInterrupted(outcome.terminatedBy ?? "SIGINT"));
					process.exit(interruptedExitCode(outcome.terminatedBy ?? "SIGINT"));
				}
				const result = outcome.result!;
				if (values.json) {
					await outputResult(
						{ section: af.name, station, conditions, engine: "openfoam", result },
						"extract-cfd",
					);
				} else {
					console.log(`\nCFD (OpenFOAM) — ${af.name} (station ${station} of ${wing.name})`);
					console.log(
						`  α = ${conditions.alpha}° · Re = ${conditions.Re.toExponential(2)} · Mach = ${conditions.Mach}`,
					);
					console.log(
						`  CL = ${result.CL.toFixed(4)}  CD = ${result.CD.toFixed(5)}  L/D = ${(safeLD(result.CL, result.CD)).toFixed(1)}  (${result.source})`,
					);
				}
			} else {
				if (values.output) await Bun.write(values.output, exportAirfoilDat(af));
				if (values.json) {
					await outputResult(
						{
							section: af.name,
							station,
							numPoints: ex.data.x.length,
							coordinates: { x: ex.data.x, y: ex.data.y },
							dat: values.output ?? null,
						},
						"extract",
					);
				} else {
					console.log(`\nExtracted section "${af.name}" — station ${station} of ${wing.name}`);
					console.log(`  ${ex.data.x.length} points`);
					if (values.output) console.log(`  Saved: ${values.output}`);
					console.log("\nRun a CFD solve on this section:");
					console.log(
						`  aerotui vsp extract ${modelArg ? `${modelArg} ` : ""}--station ${station} --cfd -a 5 -r 1e6`,
					);
				}
			}
		} catch (error) {
			console.error("Error:", error instanceof Error ? error.message : error);
			process.exit(1);
		}
	} else if (subCommand === "fea") {
		// One-shot aero-structural sizing (headless): build a wing, brace it, mesh
		// and solve, report stress/deflection/SF + PASS/FAIL. Restored CLI path.
		const span = parseNumber(values.span, 8);
		const root = parseNumber(values.root, 1.2);
		const tip = parseNumber(values.tip, 0.8);
		const ribCount = Math.max(0, Math.floor(parseNumber(values.ribs, 3)));
		const sparLoc = parseNumber(values.spar, 0.3);
		const weight = parseNumber(values.weight, 100);
		const loadFactor = parseNumber(values.loadfactor, 2.5);
		const matArg = (values.material || "aluminum").toLowerCase();
		const { FEA_MATERIALS, aeroStructuralSolve, safetyFactor } = await import(
			"../integrations/openvsp/fea-solve"
		);
		const { addStructure, addPart, computeMesh, listGeoms } = await import(
			"../integrations/openvsp/fea"
		);
		const material = FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(matArg)) ?? FEA_MATERIALS[0];
		try {
			await vsp.createModel("fea-cli");
			await vsp.addWing({ name: "Wing", span, rootChord: root, tipChord: tip });
			const geoms = await listGeoms();
			const list = geoms.success ? (geoms.data ?? []) : [];
			const wing = list.find((g) => /wing/i.test(g.name)) ?? list[0];
			if (!wing) throw new Error("no wing geometry to attach a structure to");
			const sr = await addStructure(wing.id, { name: "Struct 1" });
			if (!sr.success || !sr.data) throw new Error(sr.error ?? "add structure failed");
			for (let i = 0; i < ribCount; i++) {
				await addPart(wing.id, sr.data.index, "rib", { location: (i + 1) / (ribCount + 1) });
			}
			await addPart(wing.id, sr.data.index, "spar", { location: sparLoc });
			const mesh = await computeMesh(wing.id, sr.data.index);
			if (!mesh.success || !mesh.data) throw new Error(mesh.error ?? "mesh failed");
			const r = await aeroStructuralSolve(mesh.data.calculixPath, {
				weightKg: weight,
				loadFactor,
				material,
				targetSF: 1.5,
			});
			if (!r.success) throw new Error(r.error ?? "solve failed");
			const sf = safetyFactor(r);
			if (values.json) {
				await outputResult(
					{
						material: material.name,
						mesh: { nodes: r.nodes, elements: r.elements },
						maxVonMises_MPa: r.maxVonMises != null ? r.maxVonMises / 1e6 : null,
						maxDeflection_mm: r.maxDisp != null ? r.maxDisp * 1000 : null,
						safetyFactor: sf,
						designLoad_N: r.designLoad,
						loadFactor: r.loadFactor,
						targetSF: r.targetSF,
						loadTransfer: r.loadTransfer ?? null,
						pass: r.pass,
					},
					"fea",
				);
			} else {
				console.log(`\nAero-structural sizing — ${material.name}`);
				console.log("━".repeat(50));
				console.log(`Wing: span ${span} m · root ${root} m · tip ${tip} m`);
				console.log(`Structure: ${ribCount} ribs + 1 spar @ ${sparLoc}c`);
				console.log(`Load: ${weight} kg × ${loadFactor} g = ${((r.designLoad ?? 0) / 1000).toFixed(1)} kN`);
				if (r.loadTransfer) {
					const lt = r.loadTransfer;
					console.log(
						`BCs: ${lt.spanTopology} · root @ y=${lt.rootY.toFixed(2)} m (${lt.rootNodeCount} clamped, ${lt.loadedFreeNodeCount} loaded free) · ${lt.appliedFreeLoadN.toFixed(0)} N free`,
					);
					console.log(
						`Moment: M_root ${lt.rootBendingMomentNm.toFixed(1)} N·m (analytical ${lt.theoreticalRootMomentNm.toFixed(1)} N·m, ${(lt.momentErrorFraction * 100).toFixed(1)}% diff) · ${lt.unitSystem}`,
					);
				}
				console.log(`Mesh: ${r.nodes} nodes · ${r.elements} elements`);
				console.log(`σ_vm max: ${(r.maxVonMises! / 1e6).toFixed(1)} MPa · δ max: ${(r.maxDisp! * 1000).toFixed(1)} mm`);
				console.log(`Safety factor: ${sf?.toFixed(1)} vs target ${r.targetSF}  →  ${r.pass ? "PASS" : "FAIL"}`);
			}
			if (!r.pass) process.exit(1);
		} catch (error) {
			console.error("Error in FEA sizing:", error instanceof Error ? error.message : error);
			process.exit(1);
		}
	} else if (subCommand === "status") {
		// Show OpenVSP status
		const { vspPythonApiLabel } = await import("../integrations/openvsp/types");
		console.log(`\nOpenVSP Status`);
		console.log("━".repeat(30));
		console.log(`Desktop GUI: ${status.executablePath ? "Found" : "Not found"}`);
		console.log(`Python API: ${vspPythonApiLabel(status)}`);
		console.log(`VSPAERO available: ${status.vspaeroAvailable ? "Yes" : "No"}`);
		if (status.pythonApiCheck && !status.pythonApiAvailable) {
			console.log(`Python API check: ${status.pythonApiCheck.reason}`);
		}
		if (status.version) {
			console.log(`Version: ${status.version}`);
		}
		if (status.executablePath) {
			console.log(`Path: ${status.executablePath}`);
		}
	} else {
		console.log(`
OpenVSP Commands:
  aerotui vsp load <file.vsp3>       Load an OpenVSP model
  aerotui vsp export <format> <out>  Export model (stl, obj, step, iges, dxf, svg)
  aerotui vsp analyze                Run VSPAERO analysis
    -a, --alpha <deg>                Angle of attack
    -M, --mach <number>              Mach number
  aerotui vsp mass                   Compute mass properties
  aerotui vsp geom list              List geometries
  aerotui vsp geom add wing <name>   Add wing geometry
  aerotui vsp geom add fuselage <n>  Add fuselage geometry
  aerotui vsp demo <type>            Create a demo aircraft (glider, cessna, uav, airliner, flyingwing)
  aerotui vsp wing <def.json>        Loft a multi-section wing from library airfoils (JSON def)
  aerotui vsp aircraft <preset.json> Assemble a full aircraft (wing + fuselage + tails) into one model
    --name <name>                    Model name (default: aircraft)
  aerotui vsp extract [model.vsp3]   Extract a wing section airfoil → .dat (the VSP→CFD bridge)
    --station <0..1>                 Spanwise station (0 = root, default)
    -o <file.dat>                    Write the section to a .dat file
    --cfd  -a <deg>  -r <Re>         Run a real CFD (OpenFOAM) solve on the section instead
  aerotui vsp fea [opts]             Aero-structural sizing: build+brace a wing, mesh, solve, PASS/FAIL
    --span --root --tip              Wing geometry (m)
    --ribs --spar                    Bracing (rib count, spar chord fraction)
    --material --weight --loadfactor Aluminum/Steel/Titanium/CFRP, kg, limit n
  aerotui vsp status                 Show OpenVSP availability

Note: OpenVSP Python API must be installed for most commands.
Install from: https://openvsp.org or run ./scripts/install.sh
`);
	}
} else if (command === "snapshots") {
	// Design snapshots (Design-tab S/V/Compare parity) — git-backed store.
	const sub = positionals[1] ?? "list";
	const { listSnapshots, saveSnapshot, restoreSnapshot, deleteSnapshot } = await import("../tui/design-snapshots");
	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	try {
		if (sub === "list") {
			const snaps = await listSnapshots();
			if (values.json) {
				console.log(JSON.stringify(snaps, null, 2));
			} else if (snaps.length === 0) {
				console.log('No snapshots (save one with: aerotui snapshots save "NACA 2412")');
			} else {
				console.log(`${snaps.length} snapshot${snaps.length === 1 ? "" : "s"}:`);
				for (const s of snaps) {
					const r = s.result ? ` CL=${s.result.CL.toFixed(3)} L/D=${safeLD(s.result.CL, s.result.CD).toFixed(1)}` : "";
					console.log(`  ${s.id}  ${s.name.padEnd(22)}${r}${s.note ? `  — ${s.note}` : ""}`);
				}
			}
		} else if (sub === "save") {
			const airfoilName = positionals[2];
			if (!airfoilName) {
				console.error('Error: Usage: aerotui snapshots save "NACA 2412" [note] [-a 5 -r 1e6]');
				process.exit(1);
			}
			const note = positionals.slice(3).join(" ") || undefined;
			const airfoilObj = createAirfoil(airfoilName);
			const config = getAnalysisConfig();
			const { analyze } = await import("../analysis/router");
			let result: Awaited<ReturnType<typeof import("../analysis/router").analyze>> | undefined;
			if (isCfdEngine(config.engine)) {
				// Scoped terminal-signal abort: a cancellation must NOT be swallowed
				// by the ordinary analysis fallback into a geometry-only snapshot —
				// abort is detected by the scoped terminal state, reported once,
				// and the command exits BEFORE saveSnapshot.
				const { runSnapshotAnalysis, interruptAndExit } = await import("./abort");
				const outcome = await runSnapshotAnalysis((signal) =>
					analyze(airfoilObj, getFlowConditions(), { ...config, signal }),
				);
				if (outcome.interrupted) interruptAndExit(outcome);
				result = outcome.result ?? undefined;
			} else {
				try {
					result = await analyze(airfoilObj, getFlowConditions(), config);
				} catch {
					// geometry-only snapshot when analysis fails
				}
			}
			const snapOutcome = await saveSnapshot(airfoilObj, { result, note });
			if (!snapOutcome.ok) {
				console.error(`Error: ${snapOutcome.reason ?? "snapshot save failed"}`);
				process.exit(1);
			}
			const snap = snapOutcome.snapshot;
			if (values.json) console.log(JSON.stringify(snap, null, 2));
			else console.log(`Saved snapshot ${snap.id} (${snap.name})${result?.cfd ? `; CFD ${result.cfd.convergence}, ${result.cfd.support}; result ${result.cfd.resultId}` : ""}`);
			if (result && cfdPointFailure(result)) process.exitCode = 1;
		} else if (sub === "restore") {
			const id = positionals[2];
			if (!id) {
				console.error("Error: Usage: aerotui snapshots restore <id> [-o out.dat]");
				process.exit(1);
			}
			const a = await restoreSnapshot(id);
			if (!a) {
				console.error(`Error: no snapshot "${id}" (see: aerotui snapshots list)`);
				process.exit(1);
			}
			if (values.output) {
				await Bun.write(values.output, exportAirfoilDat(a));
				console.log(`Restored ${id} → ${values.output}`);
			} else if (values.json) {
				console.log(JSON.stringify(a, null, 2));
			} else {
				console.log(exportAirfoilDat(a));
			}
		} else if (sub === "delete") {
			const id = positionals[2];
			if (!id) {
				console.error("Error: Usage: aerotui snapshots delete <id> --yes");
				process.exit(1);
			}
			if (!values.yes) {
				console.error(`Refusing to delete without --yes (removes snapshot ${id}; git-recoverable).`);
				process.exit(1);
			}
			const ok = await deleteSnapshot(id);
			console.log(ok ? `Deleted ${id}` : `No snapshot "${id}"`);
			if (!ok) process.exit(1);
		} else if (sub === "compare") {
			const idA = positionals[2];
			const idB = positionals[3];
			if (!idA || !idB) {
				console.error("Error: Usage: aerotui snapshots compare <idA> <idB>");
				process.exit(1);
			}
			const a = await restoreSnapshot(idA);
			const b = await restoreSnapshot(idB);
			if (!a || !b) {
				console.error(`Error: could not restore ${!a ? idA : idB}`);
				process.exit(1);
			}
			const { computeGeometryProperties } = await import("../core/geometry");
			const ga = a.coordinates ? computeGeometryProperties(a.coordinates) : null;
			const gb = b.coordinates ? computeGeometryProperties(b.coordinates) : null;
			const snaps = await listSnapshots();
			const sa = snaps.find((s) => s.id === idA);
			const sb = snaps.find((s) => s.id === idB);
			const cmp = {
				a: { id: idA, name: a.name, geometry: ga, result: sa?.result },
				b: { id: idB, name: b.name, geometry: gb, result: sb?.result },
				geometryDelta: ga && gb ? { maxThickness: gb.maxThickness - ga.maxThickness, maxCamber: gb.maxCamber - ga.maxCamber, teThickness: gb.teThickness - ga.teThickness } : null,
				resultDelta: sa?.result && sb?.result ? { CL: sb.result.CL - sa.result.CL, CD: sb.result.CD - sa.result.CD, LD: safeLD(sb.result.CL, sb.result.CD) - safeLD(sa.result.CL, sa.result.CD) } : null,
			};
			if (values.json) {
				console.log(JSON.stringify(cmp, null, 2));
			} else {
				console.log(`
Compare ${idA} → ${idB}
━━━━━━━━━━━━━━━━━━━━━━━━━
                   A (${a.name})        B (${b.name})`);
				if (ga && gb) {
					console.log(`  t/c            ${(ga.maxThickness * 100).toFixed(2)}%            ${(gb.maxThickness * 100).toFixed(2)}%   (Δ ${((gb.maxThickness - ga.maxThickness) * 100).toFixed(2)}%)`);
					console.log(`  camber         ${(ga.maxCamber * 100).toFixed(2)}%            ${(gb.maxCamber * 100).toFixed(2)}%   (Δ ${((gb.maxCamber - ga.maxCamber) * 100).toFixed(2)}%)`);
				}
				if (sa?.result && sb?.result) {
					console.log(`  CL             ${sa.result.CL.toFixed(4)}            ${sb.result.CL.toFixed(4)}   (Δ ${(sb.result.CL - sa.result.CL).toFixed(4)})`);
					console.log(`  L/D            ${safeLD(sa.result.CL, sa.result.CD).toFixed(1)}             ${safeLD(sb.result.CL, sb.result.CD).toFixed(1)}   (Δ ${(safeLD(sb.result.CL, sb.result.CD) - safeLD(sa.result.CL, sa.result.CD)).toFixed(1)})`);
				}
				console.log("");
			}
		} else {
			console.error(`Error: unknown subcommand "${sub}". Use: list, save, restore, delete, compare`);
			process.exit(1);
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "figures") {
	// Export the four headline polar figures as PNG/SVG (Figure Studio parity).
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Usage: aerotui figures "NACA 2412" [png|svg] [-o dir] -r 1e6');
		process.exit(1);
	}
	const fmt = (positionals[2] ?? "png").toLowerCase();
	if (fmt !== "png" && fmt !== "svg") {
		console.error(`Error: format must be png or svg (got "${fmt}")`);
		process.exit(1);
	}
	const { createAirfoil } = await import("../core/airfoil");
	const { generatePolar } = await import("../analysis/router");
	const { writePolarFigures, defaultExportBaseName } = await import("../visualization/figure-export");
	const { withTerminalAbort, interruptAndExit, renderFoamPolar } = await import("./abort");
	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();
		const alphaRange = {
			start: parseNumber(values["alpha-start"], -5),
			end: parseNumber(values["alpha-end"], 15),
			step: parseNumber(values["alpha-step"], 0.5),
		};

		let polar: Polar;
		if (isCfdEngine(config.engine)) {
			// Scoped terminal-signal abort — figures are never written from a
			// cancelled (partial) polar: retained points only, then interrupted.
			const outcome = await withTerminalAbort((term) =>
				generatePolar(airfoilObj, alphaRange, conditions.Re, { ...config, signal: term.signal }),
			);
			if (outcome.interrupted) {
				if (outcome.result && outcome.result.points.length > 0) {
					console.log(renderFoamPolar(outcome.result, airfoilObj.name));
				}
				interruptAndExit(outcome);
			}
			polar = outcome.result!;
		} else {
			polar = await generatePolar(airfoilObj, alphaRange, conditions.Re, config);
		}

		const cfdFailure = cfdPolarFailure(polar);
		if (cfdFailure) throw new Error(`Figure export unavailable: ${cfdFailure}`);
		const dir = values.output || ".";
		const base = defaultExportBaseName(airfoilObj.name, conditions.Re);
		const paths = await writePolarFigures(polar, base, dir, fmt as "png" | "svg");
		if (values.json) {
			console.log(JSON.stringify({ figures: paths }, null, 2));
		} else {
			console.log(`Wrote ${paths.length} ${fmt.toUpperCase()} figure${paths.length === 1 ? "" : "s"}:`);
			for (const p of paths) console.log(`  ${p}`);
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "search" || command === "list") {
	// Search / list the airfoil catalogue (MCP list_airfoils parity).
	const { searchAirfoilsAsync, getAirfoilDatabaseAsync } = await import("../data/airfoil-database");
	const query = positionals.slice(1).join(" ").trim();
	const limit = values.limit
		? Math.max(1, Math.round(parseNumber(values.limit, 30)))
		: query
			? 100
			: 30;
	try {
		const entries = (query ? await searchAirfoilsAsync(query, { limit }) : await getAirfoilDatabaseAsync()).slice(0, limit);
		if (values.json) {
			console.log(
				JSON.stringify(
					entries.map((e) => ({
						name: e.name,
						category: e.category,
						source: e.source,
						description: e.description,
					})),
					null,
					2,
				),
			);
		} else if (entries.length === 0) {
			console.log(query ? `No airfoils match "${query}"` : "No airfoils in the catalogue");
		} else {
			console.log(
				`${entries.length} airfoil${entries.length === 1 ? "" : "s"}${query ? ` matching "${query}"` : ""}${values.limit || !query ? "" : " (showing first 100 — use --limit)"}`,
			);
			for (const e of entries) {
				console.log(`  ${e.name.padEnd(26)} ${e.category.padEnd(20)} ${e.source}`);
			}
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "coords") {
	// Standalone coordinate export (MCP export_coordinates parity).
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Usage: aerotui coords "NACA 2412" [--json] [-o out.dat]');
		process.exit(1);
	}
	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	try {
		const a = createAirfoil(airfoilName);
		const wantJson = values.json || values.output?.toLowerCase().endsWith(".json");
		const out = wantJson
			? JSON.stringify({ name: a.name, coordinates: a.coordinates }, null, 2)
			: exportAirfoilDat(a);
		if (values.output) {
			await Bun.write(values.output, out);
			console.log(`Wrote ${values.output}`);
		} else {
			console.log(out);
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "sensitivity") {
	// Geometry sensitivity derivatives (MCP sensitivity_analysis parity).
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Usage: aerotui sensitivity "NACA 2412" -a 5 -r 1e6');
		process.exit(1);
	}
	const { computeSensitivity } = await import("../analysis/sensitivity");
	const conditions = getFlowConditions();
	try {
		const res = await computeSensitivity(
			airfoilName,
			conditions.alpha,
			conditions.Re,
			["thickness", "camber", "camber_pos"],
			0.01,
		);
		if (values.json) {
			console.log(JSON.stringify(res, null, 2));
		} else {
			let table = "  Variable       dCL/d(var)    dCD/d(var)    d(L/D)/d(var)\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const s of res.sensitivities) {
				table += `  ${s.variable.padEnd(12)}   ${s.dCL.toFixed(4).padStart(10)}   ${s.dCD.toFixed(6).padStart(12)}   ${s.dLD.toFixed(2).padStart(13)}\n`;
			}
			console.log(`
Sensitivity: ${airfoilName}
━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}, perturbation ${(res.delta * 100).toFixed(1)}%
Baseline: CL = ${res.baseline.CL.toFixed(4)}, CD = ${res.baseline.CD.toFixed(5)}, L/D = ${res.baseline.LD.toFixed(1)}

${table}`);
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "optimize") {
	// Genetic optimizer (Design-tab OptimizationPanel parity, headless).
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Usage: aerotui optimize "NACA 2412" [--preset cruise-efficiency] [--generations 15]');
		console.log("  Presets: cruise-efficiency, low-speed-climb, min-drag, glider");
		console.log("  Or: --objective maximize_ld|minimize_drag|maximize_cl|maximize_ld_range --target-cl 0.4 -r 1e6");
		process.exit(1);
	}
	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { runOptimizationHeadless } = await import("../optimization/headless");
	const OBJECTIVES = ["maximize_ld", "minimize_drag", "maximize_cl", "maximize_ld_range"];
	if (values.objective && !OBJECTIVES.includes(values.objective)) {
		console.error(`Error: Unknown --objective "${values.objective}" (valid: ${OBJECTIVES.join(", ")})`);
		process.exit(1);
	}
	try {
		const base = createAirfoil(airfoilName);
		const res = await runOptimizationHeadless(base, {
			preset: values.preset,
			objective: values.objective as
				| "maximize_ld"
				| "minimize_drag"
				| "maximize_cl"
				| "maximize_ld_range"
				| undefined,
			targetCL: values["target-cl"] ? parseNumber(values["target-cl"], 0.4) : undefined,
			Re: values.re ? parseNumber(values.re, 1e6) : undefined,
			Mach: values.mach ? parseNumber(values.mach, 0) : undefined,
			maxGenerations: values.generations
				? Math.round(parseNumber(values.generations, 15))
				: undefined,
			populationSize: values.population
				? Math.round(parseNumber(values.population, 20))
				: undefined,
		});
		if (values.output) {
			await Bun.write(values.output, exportAirfoilDat(res.bestAirfoil));
			console.log(`Wrote optimized airfoil → ${values.output}`);
		} else if (values.json) {
			console.log(JSON.stringify(res, null, 2));
		} else {
			const v = Object.entries(res.best.variables)
				.map(([k, val]) => `${k}=${val.toFixed(3)}`)
				.join("  ");
			console.log(`
Optimization: ${base.name}
━━━━━━━━━━━━━━━━━━━━━━━━━
Objective: ${res.target.objective}${res.target.targetCL != null ? ` @ CL=${res.target.targetCL}` : ""}
Re = ${res.target.Re.toExponential(2)}, Mach = ${res.target.Mach}
Variables optimized: ${res.activeVariables.join(", ")}

Best (fitness ${res.best.fitness.toFixed(2)}, ${res.improvementRatio.toFixed(3)}× gen-0):
  ${v}
  CL = ${res.best.CL?.toFixed(4) ?? "—"}   CD = ${res.best.CD?.toFixed(5) ?? "—"}   L/D = ${res.best.LD?.toFixed(1) ?? "—"}   CM = ${res.best.CM?.toFixed(4) ?? "—"}

Use -o <file>.dat to save the optimized geometry.`);
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (command === "report") {
	// Self-contained HTML (inline SVG) or Markdown aerodynamic engineering dossier.
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Usage: aerotui report "NACA 2412" [-r 1e6] [--format html|md|both] [-o report.html]');
		process.exit(1);
	}
	const fmt = (values.format ?? "html").toLowerCase();
	if (fmt !== "html" && fmt !== "md" && fmt !== "both") {
		console.error(`Error: Unknown --format "${values.format}" (valid: html, md, both)`);
		process.exit(1);
	}
	try {
		const { createAirfoil } = await import("../core/airfoil");
		const { generatePolar } = await import("../analysis/router");
		const { runEngineValidation } = await import("../analysis/engine-validation");
		const {
			buildEngineeringReportHtml,
			buildEngineeringReportMarkdown,
			writeEngineeringReport,
		} = await import("../export/engineering-report");
		const { ensureDir, getExportDir } = await import("../core/paths");

		const airfoil = createAirfoil(airfoilName);
		const Re = values.re ? parseNumber(values.re, 1e6) : 1e6;
		const Mach = values.mach ? parseNumber(values.mach, 0) : 0;
		const Ncrit = values.ncrit ? parseNumber(values.ncrit, 9) : 9;
		const alphaStart = values["alpha-start"] ? parseNumber(values["alpha-start"], -4) : -4;
		const alphaEnd = values["alpha-end"] ? parseNumber(values["alpha-end"], 14) : 14;
		const alphaStep = values["alpha-step"] ? parseNumber(values["alpha-step"], 1) : 1;
		const engine = (values.engine as EngineType | undefined) ?? "auto";

		const polar = await generatePolar(
			airfoil,
			{ start: alphaStart, end: alphaEnd, step: alphaStep },
			Re,
			{ Mach, Ncrit, engine },
		);

		let validation = null;
		if (values.validate) {
			const valOut = await runEngineValidation(airfoil, {
				Re,
				Mach,
				Ncrit,
				alphaMin: alphaStart,
				alphaMax: alphaEnd,
				alphaStep,
			});
			if (valOut.ok && valOut.report) validation = valOut.report;
		}

		const reportInput = { airfoil, polar, validation };
		if (values.output && fmt !== "both") {
			const content =
				fmt === "md"
					? buildEngineeringReportMarkdown(reportInput)
					: buildEngineeringReportHtml(reportInput);
			await Bun.write(values.output, content);
			console.log(`Wrote ${fmt.toUpperCase()} engineering report → ${values.output}`);
		} else {
			const outDir = values.output || getExportDir();
			ensureDir(outDir);
			const files = await writeEngineeringReport(reportInput, outDir, fmt);
			for (const f of files) {
				console.log(`Wrote engineering report → ${f}`);
			}
		}
	} catch (error) {
		console.error("Error:", error instanceof Error ? error.message : error);
		process.exit(1);
	}
} else if (!command) {
	// Launch TUI directly (requires the bun runtime for the SolidJS JSX
	// pipeline). In a compiled binary the preload/JSX machinery isn't
	// available — fail with guidance instead of a raw stack.
	try {
		await import("../index");
	} catch (err) {
		console.error(
			"The TUI needs the bun runtime (bun run dev / bunx aerotui). " +
				"This compiled binary provides the headless CLI — run `aerotui --help` for commands.",
		);
		if (process.env.AEROTUI_DEBUG) console.error(err);
		process.exit(1);
	}
} else {
	console.error(`Error: Unknown command "${command}"`);
	console.log('Run "aerotui --help" for usage information.');
	process.exit(1);
}
