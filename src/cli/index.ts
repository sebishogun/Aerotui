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
  aerotui              Launch the Terminal UI
  aerotui --mcp        Start MCP server for AI agent integration
  aerotui <command>    Run command-line tools

Global Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  -m, --mcp            Run as MCP server (stdio transport)
  --json               Output results as JSON
  -o, --output <file>  Write output to file

Flow Conditions:
  -a, --alpha <deg>    Angle of attack (degrees)
  -r, --re <number>    Reynolds number (e.g., 1e6)
  -M, --mach <number>  Mach number (default: 0)
  -n, --ncrit <number> Transition N-factor (default: 9)
  --xtr-top <x/c>      Force upper transition (0-1)
  --xtr-bot <x/c>      Force lower transition (0-1)

Engine Configuration:
  -e, --engine <type>  Analysis engine: auto, neuralfoil, xfoil, analytical
  --fallback           Enable NeuralFoil fallback on XFOIL failure
  --validate           Enable result validation
  -p, --panels <num>   XFOIL panel count (default: 160)

Commands:
  analyze <airfoil>    Single-point analysis
    aerotui analyze "NACA 2412" -a 5 -r 1e6

  polar <airfoil>      Alpha-sweep polar generation
    --alpha-start      Starting alpha (default: -5)
    --alpha-end        Ending alpha (default: 15)
    --alpha-step       Alpha increment (default: 1)
    aerotui polar "NACA 0012" -r 1e6 --alpha-start -2 --alpha-end 12

  clpolar <airfoil>    CL-sweep polar generation (CSEQ mode)
    --cl-start         Starting CL (default: 0)
    --cl-end           Ending CL (default: 1.5)
    --cl-step          CL increment (default: 0.1)
    aerotui clpolar "NACA 2412" -r 1e6 --cl-start 0 --cl-end 1.2

  cp <airfoil>         Cp distribution extraction
    aerotui cp "NACA 2412" -a 5 -r 1e6

  bl <airfoil>         Boundary layer data extraction
    aerotui bl "NACA 0012" -a 5 -r 1e6

  design <airfoil>     Inverse design (MDES/QDES)
    --mode <type>      Design mode: mdes (full) or qdes (mixed)
    aerotui design "NACA 2412" --mode mdes

  inviscid <airfoil>   Inviscid analysis (no BL)
    aerotui inviscid "NACA 0012" -a 5

  compare <a1> <a2>    Compare airfoils
    aerotui compare "NACA 0012" "NACA 2412" -a 5 -r 1e6

  render <airfoil>     Render airfoil as Kitty/Sixel graphics
    --width <px>       Image width in pixels (default: 600)
    --height <px>      Image height in pixels (default: 200)
    --protocol <type>  Graphics protocol: auto, kitty, sixel (default: auto)
    --show-chord       Show chord line (default: true)
    --show-camber      Show camber line (default: false)
    aerotui render "NACA 0012"
    aerotui render "NACA 2412" --width 800 --height 300
    aerotui render clark-y --protocol kitty

  completion           Generate shell completion scripts
    --shell <type>     Shell type: bash, zsh, fish, powershell (auto-detected)
    install            Install completions to shell config
    aerotui completion                        # Output for detected shell
    aerotui completion --shell bash           # Output bash completion
    aerotui completion install                # Install to shell config

Environment Variables:
  AEROTUI_ENGINE       Default analysis engine
  AEROTUI_DEBUG        Enable debug output
  XFOIL_PATH           Custom XFOIL binary path

Examples:
  aerotui                                          # Launch TUI
  aerotui --mcp                                    # Start MCP server
  aerotui analyze "NACA 2412" -a 5 -r 1e6          # Single-point
  aerotui polar "NACA 0012" -r 1e6 -e xfoil        # Polar with XFOIL
  aerotui cp "NACA 4412" -a 8 -r 2e6 --json        # Cp as JSON
  aerotui bl "NACA 0012" -a 10 -r 1e6              # BL data
  aerotui design "NACA 0012" --mode qdes           # Inverse design
  aerotui render "NACA 0012"                       # Kitty/Sixel graphics
  aerotui completion install                       # Install shell completions

Documentation:
  https://github.com/sebishogun/aerotui

Powered by: NeuralFoil (~0.9ms) | XFOIL | OpenVSP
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

// MCP Server mode
if (values.mcp) {
	await import("../mcp/server");
	// Server will handle its own lifecycle
} else if (command === "analyze") {
	// Single-point analysis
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
	// Alpha-sweep polar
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

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		const clRange = {
			start: parseNumber(values["cl-start"], 0),
			end: parseNumber(values["cl-end"], 1.5),
			step: parseNumber(values["cl-step"], 0.1),
		};

		console.log(`Generating CL-sweep polar for ${airfoilObj.name}...`);
		const result = await generateCLPolarWithXfoil(
			airfoilObj,
			clRange,
			conditions.Re,
			{
				Mach: conditions.Mach,
				Ncrit: conditions.Ncrit,
			},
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
				const ld = p.CL / p.CD;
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
		const result = await xfoil.analyze(airfoilObj, {
			alpha: conditions.alpha,
			Re: conditions.Re,
			Mach: conditions.Mach,
			Ncrit: conditions.Ncrit,
		});

		if (!result.cpDistribution) {
			console.error("Error: Cp distribution not available");
			process.exit(1);
		}

		const cp = result.cpDistribution;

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
  CL = ${result.CL.toFixed(4)}, CD = ${result.CD.toFixed(5)}, CM = ${result.CM.toFixed(4)}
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

		console.log(`Extracting boundary layer data for ${airfoilObj.name}...`);
		const blData = await getBoundaryLayerData(
			airfoilObj,
			conditions.alpha,
			conditions.Re,
			{
				Mach: conditions.Mach,
				Ncrit: conditions.Ncrit,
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
				table += "     x/c      δ*        θ         Cf        H\n";
				table += "  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
				const points = surface.slice(0, 12);
				for (const p of points) {
					table += `  ${p.x.toFixed(4).padStart(6)}  ${(p.deltaStar * 1000).toFixed(3).padStart(7)}  ${(p.theta * 1000).toFixed(4).padStart(8)}  ${p.Cf.toFixed(5).padStart(8)}  ${p.H.toFixed(2).padStart(6)}\n`;
				}
				if (surface.length > 12) table += "  ...\n";
				return table;
			};

			console.log(`
Boundary Layer Data: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(2)}

${formatBLTable(blData.upper, "Upper")}

${formatBLTable(blData.lower, "Lower")}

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

		// First, get the current Cp distribution
		console.log(`Getting baseline Cp for ${airfoilObj.name}...`);
		const xfoil = new XfoilWrapper();
		const baseline = await xfoil.analyze(airfoilObj, {
			alpha: conditions.alpha,
			Re: conditions.Re,
		});

		if (!baseline.cpDistribution) {
			console.error("Error: Could not get baseline Cp distribution");
			process.exit(1);
		}

		// For demo, scale the Cp slightly
		const { scaleCpDistribution, cpToTargetCp } = await import(
			"../analysis/xfoil/wrapper"
		);
		const targetCp = scaleCpDistribution(
			cpToTargetCp(baseline.cpDistribution),
			0.95,
		);

		console.log(`Running ${mode.toUpperCase()} inverse design...`);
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
} else if (command === "compare") {
	// Compare airfoils
	const airfoils = positionals.slice(1);
	if (airfoils.length < 2) {
		console.error("Error: Please specify at least 2 airfoils to compare");
		process.exit(1);
	}

	const { createAirfoil } = await import("../core/airfoil");
	const { analyze } = await import("../core/polar");

	try {
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();
		const results: Array<{
			name: string;
			CL: number;
			CD: number;
			CM: number;
			LD: number;
		}> = [];

		for (const name of airfoils) {
			const airfoilObj = createAirfoil(name);
			const result = await analyze(airfoilObj, conditions, config);
			results.push({
				name: airfoilObj.name,
				CL: result.CL,
				CD: result.CD,
				CM: result.CM,
				LD: result.CL / result.CD,
			});
		}

		// Sort by L/D
		results.sort((a, b) => b.LD - a.LD);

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
Best L/D: ${results[0].name} with L/D = ${results[0].LD.toFixed(1)}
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
	const { generatePolar } = await import("../core/polar");
	const { getStallAnalysisSummary, detectPreStallWarnings, detectStall } =
		await import("../analysis/stall-detection");

	try {
		const airfoilObj = createAirfoil(airfoilName);
		const conditions = getFlowConditions();
		const config = getAnalysisConfig();

		console.log(`Generating polar for stall analysis...`);
		const polar = await generatePolar(
			airfoilObj,
			{ start: -2, end: 20, step: 0.5 },
			conditions.Re,
			config,
		);

		const stall = detectStall(polar);
		const warnings = detectPreStallWarnings(polar);

		if (values.json) {
			await outputResult(
				{ airfoil: airfoilName, conditions, stall, warnings },
				airfoilName,
			);
		} else {
			console.log(`
${getStallAnalysisSummary(polar)}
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
	const { renderSixel } = await import(
		"../visualization/sixel-airfoil-renderer"
	);

	try {
		const airfoilObj = createAirfoil(airfoilName);

		// Detect or use specified protocol
		let protocol = values.protocol as "kitty" | "sixel" | "auto" | undefined;
		if (!protocol || protocol === "auto") {
			const detection = await detectGraphicsProtocol();
			protocol = detection.protocol as "kitty" | "sixel";
		}

		const width = parseNumber(values.width, 600);
		const height = parseNumber(values.height, 200);
		const showChord = values["show-chord"] !== false;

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
} else if (command === "completion") {
	// Generate shell completion scripts
	const { handleCompletion } = await import("./completions/index");
	await handleCompletion(positionals[1], values.shell);
} else if (!command) {
	// Launch TUI directly (requires bun runtime for JSX)
	await import("../index");
} else {
	console.error(`Error: Unknown command "${command}"`);
	console.log('Run "aerotui --help" for usage information.');
	process.exit(1);
}
