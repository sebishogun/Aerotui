#!/usr/bin/env bun
/**
 * AeroTUI Standalone CLI Entry Point
 *
 * This is the compiled binary entry point that doesn't include the TUI.
 * For the full TUI experience, run: bun run dev
 *
 * Usage:
 *   aerotui analyze "NACA 2412" -a 5 -r 1e6
 *   aerotui polar "NACA 0012" -r 1e6
 *   aerotui render "NACA 0012"
 *   aerotui completion install
 */

import { parseArgs } from "util";
import { DEFAULT_PANEL_PARAMETERS } from "../core/types";

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		// Mode flags
		mcp: {
			type: "boolean",
			short: "m",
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
		"xtr-top": {
			type: "string",
		},
		"xtr-bot": {
			type: "string",
		},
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
		// Design mode
		mode: {
			type: "string",
		},
		// Output
		output: {
			type: "string",
			short: "o",
		},
		json: {
			type: "boolean",
			default: false,
		},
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
		"show-chord": {
			type: "boolean",
			default: true,
		},
		"show-camber": {
			type: "boolean",
			default: false,
		},
		// Completion command options
		shell: {
			type: "string",
		},
	},
	allowPositionals: true,
});

// Version
if (values.version) {
	console.log("AeroTUI v0.1.0");
	process.exit(0);
}

// Help
if (values.help) {
	console.log(`
AeroTUI - Terminal UI for Aerodynamic Analysis

Usage:
  aerotui <command>    Run command-line tools
  bun run dev          Launch the Terminal UI (requires source)

Global Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  --json               Output results as JSON
  -o, --output <file>  Write output to file

Flow Conditions:
  -a, --alpha <deg>    Angle of attack (degrees)
  -r, --re <number>    Reynolds number (e.g., 1e6)
  -M, --mach <number>  Mach number (default: 0)
  -n, --ncrit <number> Transition N-factor (default: 9)

Commands:
  analyze <airfoil>    Single-point analysis
  polar <airfoil>      Alpha-sweep polar generation
  clpolar <airfoil>    CL-sweep polar generation
  cp <airfoil>         Cp distribution extraction
  bl <airfoil>         Boundary layer data
  design <airfoil>     Inverse design (MDES/QDES)
  inviscid <airfoil>   Inviscid analysis
  compare <a1> <a2>    Compare airfoils
  stall <airfoil>      Stall analysis
  render <airfoil>     Render as Kitty/Sixel graphics
  completion           Generate shell completions

Examples:
  aerotui analyze "NACA 2412" -a 5 -r 1e6
  aerotui polar "NACA 0012" -r 1e6 -e xfoil
  aerotui render "NACA 0012"
  aerotui completion install

For the full TUI experience, run from source:
  bun run dev
`);
	process.exit(0);
}

// =============================================================================
// Helper Functions
// =============================================================================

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
	};
}

function getAnalysisConfig() {
	return {
		engine:
			(values.engine as "auto" | "neuralfoil" | "xfoil" | "analytical") ||
			"auto",
		fallbackToNeuralFoil: values.fallback,
		panelParams: values.panels
			? {
					...DEFAULT_PANEL_PARAMETERS,
					numPanels: Number.parseInt(values.panels),
				}
			: undefined,
	};
}

async function outputResult(result: unknown, name: string) {
	const output = values.json
		? JSON.stringify(result, null, 2)
		: String(result);

	if (values.output) {
		await Bun.write(values.output, output);
		console.log(`Output written to ${values.output}`);
	} else {
		console.log(output);
	}
}

// =============================================================================
// Command Router
// =============================================================================

const command = positionals[0];

if (values.mcp) {
	await import("../mcp/server");
} else if (command === "analyze") {
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyze } = await import("../core/polar");
	const { validateAeroResult } = await import("../analysis/validation");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		const result = await analyze(airfoilObj, conditions, config);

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
  L/D = ${(result.CL / result.CD).toFixed(1)}

Transition:
  Top: ${(result.Top_Xtr * 100).toFixed(1)}% chord
  Bot: ${(result.Bot_Xtr * 100).toFixed(1)}% chord

Source: ${result.source}${result.analysis_confidence !== undefined ? `\nConfidence: ${(result.analysis_confidence * 100).toFixed(0)}%` : ""}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "polar") {
	const airfoilName = positionals[1];
	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { generatePolar, analyzePolar } = await import("../core/polar");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		const alphaRange = {
			start: parseNumber(values["alpha-start"], -5),
			end: parseNumber(values["alpha-end"], 15),
			step: parseNumber(values["alpha-step"], 1),
		};

		const polar = await generatePolar(
			airfoilObj,
			alphaRange,
			conditions.Re,
			config,
		);
		const chars = analyzePolar(polar);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, polar, characteristics: chars },
				airfoilName,
			);
		} else {
			let table =
				"  α[°]     CL       CD        L/D      CM      Xtr_top  Xtr_bot\n";
			table +=
				"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const p of polar.points) {
				const ld = p.CL / p.CD;
				table += `${p.alpha.toFixed(1).padStart(6)}  ${p.CL.toFixed(4).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}  ${(p.Top_Xtr * 100).toFixed(1).padStart(6)}%  ${(p.Bot_Xtr * 100).toFixed(1).padStart(6)}%\n`;
			}

			console.log(`
Polar: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━
Re = ${conditions.Re.toExponential(2)}, Mach = ${conditions.Mach}, Ncrit = ${conditions.Ncrit}
Engine: ${polar.source}

${table}
Key Characteristics:
  CL_max = ${chars.CL_max.toFixed(3)} at α = ${chars.alpha_CLmax.toFixed(1)}°
  (L/D)_max = ${chars.LD_max.toFixed(1)} at α = ${chars.alpha_LDmax.toFixed(1)}° (CL = ${chars.CL_LDmax.toFixed(3)})
  α₀ (zero-lift) = ${chars.alpha_0.toFixed(2)}°
  CL_α = ${chars.CL_alpha.toFixed(4)} per degree
  CD_min = ${chars.CD_min.toFixed(5)}
  CM₀ = ${chars.CM_0.toFixed(4)}
`);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "render") {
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

	try {
		const airfoilObj = createAirfoil(airfoilName);

		let protocol = values.protocol as "kitty" | "sixel" | "auto" | undefined;
		if (!protocol || protocol === "auto") {
			const detection = await detectGraphicsProtocol();
			// In compiled binary, force Kitty protocol (Sixel has bundling issues)
			// Kitty protocol is supported by: kitty, ghostty, WezTerm, etc.
			protocol = detection.protocol === "none" ? "none" : "kitty";
		}

		const width = parseNumber(values.width, 600);
		const height = parseNumber(values.height, 200);
		const showChord = values["show-chord"] !== false;

		if (protocol === "sixel") {
			// Sixel requires the 'sixel' npm package which can't be bundled
			console.error(`
Sixel protocol is not available in the compiled binary due to packaging constraints.

Alternatives:
  1. Use Kitty protocol (supported by kitty, ghostty, WezTerm):
     aerotui render "${airfoilName}" --protocol kitty

  2. Run from source for Sixel support:
     bun run src/cli/standalone.ts render "${airfoilName}" --protocol sixel
     OR
     bun run dev  (for the interactive TUI)
`);
			process.exit(1);
		}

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
		} else {
			console.error(
				"Error: No graphics protocol available. Use a terminal with Kitty graphics support (kitty, ghostty, WezTerm).",
			);
			console.error("For Sixel terminals, run from source: bun run dev");
			process.exit(1);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "completion") {
	const { handleCompletion } = await import("./completions/index");
	await handleCompletion(positionals[1], values.shell);
} else if (!command) {
	console.log(`
AeroTUI - Aerodynamic Analysis CLI

Usage: aerotui <command> [options]

Commands:
  analyze    Single-point analysis
  polar      Generate polar
  render     Render as graphics
  completion Shell completions

Run 'aerotui --help' for full usage.

For the interactive TUI, run from source:
  bun run dev
`);
} else {
	console.error(`Error: Unknown command "${command}"`);
	console.log('Run "aerotui --help" for usage information.');
	process.exit(1);
}
