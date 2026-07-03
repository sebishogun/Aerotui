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
import {
	DEFAULT_PANEL_PARAMETERS,
	PANEL_PRESETS,
	type PanelPreset,
} from "../core/types";
import { AEROTUI_VERSION_LABEL } from "../version";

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
		preset: {
			type: "string",
			short: "P",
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
		// Inverse design
		"cp-scale": {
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
		// VSP geometry options
		span: {
			type: "string",
		},
		chord: {
			type: "string",
		},
		// VSP FEA options
		root: {
			type: "string",
		},
		tip: {
			type: "string",
		},
		ribs: {
			type: "string",
		},
		spar: {
			type: "string",
		},
		material: {
			type: "string",
		},
		loadfactor: {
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
		// Vault options
		polars: {
			type: "boolean",
			default: false,
		},
	},
	allowPositionals: true,
});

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

Panel Settings:
  -p, --panels <num>   Number of panels (default: 160)
  -P, --preset <name>  Panel preset: quick (80), default (160),
                       high_fidelity (300), le_focus, te_focus,
                       transition, separation

Commands:
  doctor               Check dependencies (XFOIL, NeuralFoil, OpenVSP, ...)
  analyze <airfoil>    Single-point analysis
  polar <airfoil>      Alpha-sweep polar generation
  render <airfoil>     Render as Kitty/Sixel graphics
  completion           Generate shell completions

  Vault Commands:
    vault init <path>     Initialize new workspace
    vault list [--polars] List airfoils or polars
    vault export <id>     Export polar to file
    vault delete <id>     Delete polar from vault

  Design Commands:
    tfac <airfoil> <factor>       Scale thickness (e.g., 1.5)
    tset <airfoil> <percent>      Set thickness (e.g., 12)
    flap <airfoil> <angle> [loc]  Deflect flap (e.g., 10 0.75)
    camber <airfoil> <factor>     Scale camber (e.g., 2.0)
    blend <a1> <a2> [--weight]    Blend two airfoils (0-1, default: 0.5)
    inverse <airfoil> [--mode]    Inverse design (mdes/qdes, default: mdes)

  Batch Commands:
    batch analyze <pattern>   Analyze matching airfoils
    batch polar <pattern>     Generate polars for matching airfoils

  OpenVSP Commands (3D Aircraft Geometry):
    vsp status                Check OpenVSP availability
    vsp install               Install OpenVSP (AUR/download)
    vsp install-python        Build and install Python API
    vsp open                  Launch OpenVSP GUI
    vsp demo <type>           Create demo model (glider/cessna/uav)
    vsp load <file.vsp3>      Load OpenVSP model
    vsp export <file.vsp3>    Export to STL/OBJ/STEP (-o output.stl)
    vsp fea                   Aero-structural sizing: build wing + ribs/spar,
                              mesh, CalculiX solve, report stress/SF
                              (--span --root --tip --ribs --spar --material
                               --weight --loadfactor [--json])
    vsp analyze <file.vsp3>   Run VSPAERO analysis
    vsp wing <name> [span] [chord]     Create wing geometry
    vsp fuselage <name> [len] [dia]    Create fuselage geometry
    vsp mass <file.vsp3>      Compute mass properties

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
	// Determine panel parameters: preset takes precedence, then explicit panels count
	let panelParams: typeof DEFAULT_PANEL_PARAMETERS | undefined;
	if (values.preset) {
		const presetName = values.preset as PanelPreset;
		if (presetName in PANEL_PRESETS) {
			panelParams = PANEL_PRESETS[presetName];
		} else {
			console.error(
				`Unknown preset: ${values.preset}. Available: ${Object.keys(PANEL_PRESETS).join(", ")}`,
			);
			process.exit(1);
		}
	} else if (values.panels) {
		panelParams = {
			...DEFAULT_PANEL_PARAMETERS,
			numPanels: Number.parseInt(values.panels),
		};
	}

	return {
		engine:
			(values.engine as "auto" | "neuralfoil" | "xfoil" | "analytical") ||
			"auto",
		fallbackToNeuralFoil: values.fallback,
		panelParams,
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
	const { analyze } = await import("../analysis/router");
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
	const { analyzePolar } = await import("../core/polar");
	const { generatePolar } = await import("../analysis/router");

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

			// Save to CSV if output specified
			if (values.output) {
				const csvHeader = "alpha,CL,CD,CM,L/D,Top_Xtr,Bot_Xtr\n";
				const csvData = polar.points
					.map((p) => `${p.alpha},${p.CL},${p.CD},${p.CM},${p.CL / p.CD},${p.Top_Xtr},${p.Bot_Xtr}`)
					.join("\n");
				await Bun.write(values.output, csvHeader + csvData);
				console.log(`\nSaved to: ${values.output}`);
			}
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
			protocol = detection.protocol === "none" ? undefined : "kitty";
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
} else if (command === "doctor") {
	const { runDoctor } = await import("./doctor");
	await runDoctor(values.json ?? false);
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
		if (py && verifyNeuralFoilImport()) {
			console.log(`✓ NeuralFoil ML engine installed (${py})`);
		} else if (py) {
			console.log("✗ venv present but `import neuralfoil` fails — reinstall:");
			console.log("  Run 'aerotui neuralfoil install'.");
		} else {
			console.log("✗ NeuralFoil ML engine not installed.");
			console.log("  Run 'aerotui neuralfoil install' for high-fidelity results.");
			console.log("  Without it, analysis uses the analytical thin-airfoil estimate.");
			console.log(`  (managed venv: ${NEURALFOIL_VENV_DIR})`);
		}
	} else {
		console.error(`Unknown subcommand 'neuralfoil ${sub}'. Use: install | status`);
		process.exit(1);
	}
} else if (command === "vault") {
	const subcommand = positionals[1];
	const { VaultManager } = await import("../core/vault");

	// Default workspace path (can be overridden with --output)
	const workspacePath = values.output || "./aerotui-vault";
	const vault = new VaultManager(workspacePath);

	if (subcommand === "init") {
		const name = positionals[2] || "AeroTUI Workspace";
		try {
			await vault.initializeWorkspace(name);
			console.log(`Workspace initialized at: ${workspacePath}`);
		} catch (error) {
			console.error("Error initializing workspace:", error);
			process.exit(1);
		}
	} else if (subcommand === "list") {
		try {
			const workspace = await vault.loadWorkspace();
			if (!workspace) {
				console.error(`No workspace found at: ${workspacePath}`);
				console.log('Run "aerotui vault init" to create a new workspace.');
				process.exit(1);
			}

			const polars = vault.listPolars();
			if (polars.length === 0) {
				console.log("No polars stored in vault.");
			} else {
				console.log(`\nVault Polars (${polars.length}):`);
				console.log("━".repeat(60));
				for (const p of polars) {
					const date = new Date(p.createdAt).toLocaleDateString();
					console.log(`  ${p.id.slice(0, 8)}  ${p.polar.airfoil.name.padEnd(20)}  Re=${(p.polar.Re / 1e6).toFixed(1)}M  ${date}`);
				}
			}
		} catch (error) {
			console.error("Error listing vault:", error);
			process.exit(1);
		}
	} else if (subcommand === "export") {
		const polarId = positionals[2];
		if (!polarId) {
			console.error("Error: Please specify a polar ID to export.");
			process.exit(1);
		}
		try {
			const workspace = await vault.loadWorkspace();
			if (!workspace) {
				console.error(`No workspace found at: ${workspacePath}`);
				process.exit(1);
			}

			const stored = vault.getPolar(polarId);
			if (!stored) {
				// Try partial match
				const all = vault.listPolars();
				const match = all.find((p) => p.id.startsWith(polarId));
				if (match) {
					const filename = `${match.polar.airfoil.name.replace(/\s+/g, "_")}_Re${(match.polar.Re / 1e6).toFixed(1)}M.csv`;
					const filePath = await vault.exportPolar(match.polar, filename, "csv");
					console.log(`Exported to: ${filePath}`);
				} else {
					console.error(`Error: Polar "${polarId}" not found.`);
					process.exit(1);
				}
			} else {
				const filename = `${stored.polar.airfoil.name.replace(/\s+/g, "_")}_Re${(stored.polar.Re / 1e6).toFixed(1)}M.csv`;
				const filePath = await vault.exportPolar(stored.polar, filename, "csv");
				console.log(`Exported to: ${filePath}`);
			}
		} catch (error) {
			console.error("Error exporting polar:", error);
			process.exit(1);
		}
	} else if (subcommand === "delete") {
		const polarId = positionals[2];
		if (!polarId) {
			console.error("Error: Please specify a polar ID to delete.");
			process.exit(1);
		}
		try {
			const workspace = await vault.loadWorkspace();
			if (!workspace) {
				console.error(`No workspace found at: ${workspacePath}`);
				process.exit(1);
			}

			// Try partial match
			const all = vault.listPolars();
			const match = all.find((p) => p.id.startsWith(polarId));
			if (match) {
				const deleted = await vault.deletePolar(match.id);
				if (deleted) {
					console.log(`Deleted polar: ${match.id}`);
				} else {
					console.error(`Error: Could not delete polar "${match.id}".`);
					process.exit(1);
				}
			} else {
				console.error(`Error: Polar "${polarId}" not found.`);
				process.exit(1);
			}
		} catch (error) {
			console.error("Error deleting polar:", error);
			process.exit(1);
		}
	} else {
		console.error(`Unknown vault subcommand: ${subcommand}`);
		console.log("Available: init, list, export, delete");
		process.exit(1);
	}
} else if (command === "tfac") {
	// Thickness scale command
	const airfoilName = positionals[1];
	const factor = parseNumber(positionals[2], 1.0);

	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification, computeGeometryProperties } = await import("../core/geometry");

	try {
		const original = createAirfoil(airfoilName);
		const { airfoil: modified } = applyModification(original, "thickness_scale", { thicknessFactor: factor });
		const props = computeGeometryProperties(modified.coordinates!);

		if (values.json) {
			await outputResult({ original: airfoilName, factor, result: modified, properties: props }, airfoilName);
		} else {
			console.log(`\nThickness Scale: ${airfoilName}`);
			console.log(`Factor: ${factor}x`);
			console.log(`New t/c: ${(props.maxThickness * 100).toFixed(2)}%`);
			console.log(`Max thickness at: ${(props.maxThicknessLocation * 100).toFixed(1)}% chord`);

			if (values.output) {
				const content = exportAirfoilDat(modified);
				await Bun.write(values.output, content);
				console.log(`\nSaved to: ${values.output}`);
			}
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "tset") {
	// Set thickness command
	const airfoilName = positionals[1];
	const thickness = parseNumber(positionals[2], 12) / 100; // Convert percent to fraction

	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification, computeGeometryProperties } = await import("../core/geometry");

	try {
		const original = createAirfoil(airfoilName);
		const { airfoil: modified } = applyModification(original, "thickness_set", { targetThickness: thickness });
		const props = computeGeometryProperties(modified.coordinates!);

		if (values.json) {
			await outputResult({ original: airfoilName, targetThickness: thickness, result: modified, properties: props }, airfoilName);
		} else {
			console.log(`\nSet Thickness: ${airfoilName}`);
			console.log(`Target t/c: ${(thickness * 100).toFixed(2)}%`);
			console.log(`Actual t/c: ${(props.maxThickness * 100).toFixed(2)}%`);

			if (values.output) {
				const content = exportAirfoilDat(modified);
				await Bun.write(values.output, content);
				console.log(`\nSaved to: ${values.output}`);
			}
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "flap") {
	// Flap deflection command
	const airfoilName = positionals[1];
	const angle = parseNumber(positionals[2], 0);
	const hingeLoc = parseNumber(positionals[3], 0.75);

	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification } = await import("../core/geometry");

	try {
		const original = createAirfoil(airfoilName);
		const { airfoil: modified } = applyModification(original, "flap_deflection", {
			flapDeflection: angle,
			flapHingeX: hingeLoc,
			flapHingeY: 0,
		});

		if (values.json) {
			await outputResult({ original: airfoilName, angle, hingeLoc, result: modified }, airfoilName);
		} else {
			console.log(`\nFlap Deflection: ${airfoilName}`);
			console.log(`Deflection: ${angle}°`);
			console.log(`Hinge location: ${(hingeLoc * 100).toFixed(0)}% chord`);

			if (values.output) {
				const content = exportAirfoilDat(modified);
				await Bun.write(values.output, content);
				console.log(`\nSaved to: ${values.output}`);
			}
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "camber") {
	// Camber scale command
	const airfoilName = positionals[1];
	const factor = parseNumber(positionals[2], 1.0);

	if (!airfoilName) {
		console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { applyModification, computeGeometryProperties } = await import("../core/geometry");

	try {
		const original = createAirfoil(airfoilName);
		const { airfoil: modified } = applyModification(original, "camber_scale", { camberFactor: factor });
		const props = computeGeometryProperties(modified.coordinates!);

		if (values.json) {
			await outputResult({ original: airfoilName, factor, result: modified, properties: props }, airfoilName);
		} else {
			console.log(`\nCamber Scale: ${airfoilName}`);
			console.log(`Factor: ${factor}x`);
			console.log(`New camber: ${(props.maxCamber * 100).toFixed(2)}%`);

			if (values.output) {
				const content = exportAirfoilDat(modified);
				await Bun.write(values.output, content);
				console.log(`\nSaved to: ${values.output}`);
			}
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "blend") {
	// Blend two airfoils together
	const airfoil1Name = positionals[1];
	const airfoil2Name = positionals[2];
	const weight = parseNumber(values["weight"] as string | undefined, 0.5);

	if (!airfoil1Name || !airfoil2Name) {
		console.error('Error: Usage: aerotui blend "NACA 0012" "NACA 4412" --weight=0.5');
		console.log("  --weight  Blend weight 0-1 (0 = 100% first, 1 = 100% second, default: 0.5)");
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { blendAirfoils, computeGeometryProperties } = await import("../core/geometry");

	try {
		const airfoil1 = createAirfoil(airfoil1Name);
		const airfoil2 = createAirfoil(airfoil2Name);
		const result = blendAirfoils(airfoil1, airfoil2, weight);

		if (!result) {
			console.error("Error: Could not blend airfoils (missing coordinates or mismatched points)");
			process.exit(1);
		}

		const props = computeGeometryProperties(result.coordinates!);

		if (values.json) {
			await outputResult({ airfoil1: airfoil1Name, airfoil2: airfoil2Name, weight, result, properties: props }, result.name);
		} else {
			console.log(`\nBlend: ${airfoil1Name} + ${airfoil2Name}`);
			console.log(`Weight: ${Math.round((1 - weight) * 100)}% / ${Math.round(weight * 100)}%`);
			console.log(`Result: ${result.name}`);
			console.log(`Thickness: ${(props.maxThickness * 100).toFixed(2)}%`);
			console.log(`Camber: ${(props.maxCamber * 100).toFixed(2)}%`);

			if (values.output) {
				const content = exportAirfoilDat(result);
				await Bun.write(values.output, content);
				console.log(`\nSaved to: ${values.output}`);
			}
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "inverse") {
	// Inverse design using XFOIL MDES/QDES
	const airfoilName = positionals[1];
	const mode = (values.mode as string)?.toLowerCase() || "mdes";
	const cpScale = parseNumber(values["cp-scale"] as string | undefined, 1.0);

	if (!airfoilName) {
		console.error('Error: Usage: aerotui inverse "NACA 0012" [--mode=mdes|qdes] [--cp-scale=1.0]');
		console.log("  --mode      Inverse design mode: mdes (full) or qdes (mixed)");
		console.log("  --cp-scale  Scale factor for target Cp (default: 1.0)");
		process.exit(1);
	}

	if (mode !== "mdes" && mode !== "qdes") {
		console.error('Error: Invalid mode. Use --mode=mdes or --mode=qdes');
		process.exit(1);
	}

	const { createAirfoil, exportAirfoilDat } = await import("../core/airfoil");
	const { XfoilWrapper, designWithMdes, designWithQdes, cpToTargetCp, scaleCpDistribution } = await import("../analysis/xfoil/wrapper");

	try {
		const airfoil = createAirfoil(airfoilName);
		const conditions = getFlowConditions();

		console.log(`\nInverse Design: ${airfoilName}`);
		console.log(`Mode: ${mode.toUpperCase()}`);
		console.log(`Re = ${conditions.Re.toExponential(2)}, α = ${conditions.alpha}°`);
		console.log(`Cp Scale: ${cpScale}x`);
		console.log("─".repeat(40));

		// Get current Cp distribution as starting point using XfoilWrapper
		console.log("Getting baseline Cp distribution...");
		const xfoil = new XfoilWrapper();
		const baseline = await xfoil.analyze(airfoil, {
			alpha: conditions.alpha,
			Re: conditions.Re,
		});

		if (!baseline.cpDistribution) {
			console.error("Error: Could not compute Cp distribution for inverse design");
			process.exit(1);
		}

		// Create scaled target Cp
		const baseCp = cpToTargetCp(baseline.cpDistribution);
		const targetCp = cpScale !== 1.0 ? scaleCpDistribution(baseCp, cpScale) : baseCp;

		console.log(`Running ${mode.toUpperCase()} inverse design...`);
		let result;
		if (mode === "mdes") {
			result = await designWithMdes(airfoil, targetCp, conditions.Re);
		} else {
			result = await designWithQdes(airfoil, targetCp, conditions.Re, {
				iterations: 2,
				segments: [{ xStart: 0, xEnd: 1, isUpper: true }],
			});
		}

		console.log("─".repeat(40));
		if (result.converged) {
			console.log(`Status: Converged`);
			console.log(`RMS Error: ${result.rmsError.toFixed(6)}`);
			console.log(`Iterations: ${result.iterations}`);
			console.log(`New Airfoil: ${result.airfoil.name}`);
			console.log(`Points: ${result.airfoil.coordinates?.x.length || 0}`);

			if (values.output) {
				const content = exportAirfoilDat(result.airfoil);
				await Bun.write(values.output, content);
				console.log(`\nSaved modified airfoil to: ${values.output}`);
			}
		} else {
			console.log(`Status: Did not converge`);
			console.log(`Iterations: ${result.iterations}`);
			console.log(`RMS Error: ${result.rmsError.toFixed(6)}`);
		}

		if (values.json) {
			await outputResult({ airfoil: airfoilName, mode, conditions, cpScale, result }, airfoilName);
		}
	} catch (error) {
		console.error("Error:", error);
		process.exit(1);
	}
} else if (command === "batch") {
	// Batch processing commands
	const subcommand = positionals[1];
	const pattern = positionals[2];

	if (!pattern) {
		console.error('Error: Please specify an airfoil pattern (e.g., "NACA*" or "e*")');
		process.exit(1);
	}

	const { searchAirfoilsAsync, ensureDatabaseInitialized, toAirfoil } = await import("../data/airfoil-database");
	const { analyze } = await import("../analysis/router");
	const { analyzePolar } = await import("../core/polar");
	const { generatePolar } = await import("../analysis/router");

	await ensureDatabaseInitialized();

	// Search for matching airfoils using the pattern as a query
	const matches = await searchAirfoilsAsync(pattern, { limit: 50 });

	if (matches.length === 0) {
		console.error(`No airfoils matching pattern "${pattern}" found.`);
		process.exit(1);
	}

	console.log(`Found ${matches.length} airfoils matching "${pattern}"\n`);

	const conditions = getFlowConditions();
	const config = getAnalysisConfig();

	if (subcommand === "analyze") {
		// Batch single-point analysis
		const results: Array<{
			name: string;
			CL: number;
			CD: number;
			CM: number;
			LD: number;
			source: string;
			error?: string;
		}> = [];

		console.log("Running batch analysis...\n");
		console.log(`Conditions: α = ${conditions.alpha}°, Re = ${conditions.Re.toExponential(1)}, M = ${conditions.Mach}`);
		console.log("─".repeat(80));

		for (let i = 0; i < matches.length; i++) {
			const entry = matches[i];
			process.stdout.write(`[${i + 1}/${matches.length}] ${entry.name.padEnd(30)} `);
			try {
				const airfoil = toAirfoil(entry);
				const result = await analyze(airfoil, conditions, config);
				const LD = result.CL / result.CD;
				results.push({
					name: entry.name,
					CL: result.CL,
					CD: result.CD,
					CM: result.CM,
					LD,
					source: result.source,
				});
				console.log(`CL=${result.CL.toFixed(4)}  CD=${result.CD.toFixed(5)}  L/D=${LD.toFixed(1)}`);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				results.push({
					name: entry.name,
					CL: 0,
					CD: 0,
					CM: 0,
					LD: 0,
					source: "error",
					error: msg,
				});
				console.log(`ERROR: ${msg.slice(0, 40)}`);
			}
		}

		// Summary
		const successful = results.filter((r) => !r.error);
		if (successful.length > 0) {
			const best = successful.reduce((a, b) => (a.LD > b.LD ? a : b));
			const worst = successful.reduce((a, b) => (a.LD < b.LD ? a : b));

			console.log("\n" + "═".repeat(80));
			console.log("Summary:");
			console.log(`  Analyzed: ${successful.length}/${matches.length} airfoils`);
			console.log(`  Best L/D: ${best.name} (L/D = ${best.LD.toFixed(1)})`);
			console.log(`  Worst L/D: ${worst.name} (L/D = ${worst.LD.toFixed(1)})`);
		}

		if (values.json) {
			await outputResult({ pattern, conditions, results }, pattern);
		}
	} else if (subcommand === "polar") {
		// Batch polar generation
		const alphaRange = {
			start: parseNumber(values["alpha-start"], -5),
			end: parseNumber(values["alpha-end"], 15),
			step: parseNumber(values["alpha-step"], 1),
		};

		const results: Array<{
			name: string;
			CL_max: number;
			alpha_CLmax: number;
			LD_max: number;
			alpha_LDmax: number;
			CD_min: number;
			points: number;
			source: string;
			error?: string;
		}> = [];

		console.log("Running batch polar generation...\n");
		console.log(`Conditions: Re = ${conditions.Re.toExponential(1)}, M = ${conditions.Mach}`);
		console.log(`Alpha range: ${alphaRange.start}° to ${alphaRange.end}° (step ${alphaRange.step}°)`);
		console.log("─".repeat(80));

		for (let i = 0; i < matches.length; i++) {
			const entry = matches[i];
			process.stdout.write(`[${i + 1}/${matches.length}] ${entry.name.padEnd(30)} `);
			try {
				const airfoil = toAirfoil(entry);
				const polar = await generatePolar(airfoil, alphaRange, conditions.Re, config);
				const chars = analyzePolar(polar);
				results.push({
					name: entry.name,
					CL_max: chars.CL_max,
					alpha_CLmax: chars.alpha_CLmax,
					LD_max: chars.LD_max,
					alpha_LDmax: chars.alpha_LDmax,
					CD_min: chars.CD_min,
					points: polar.points.length,
					source: polar.source,
				});
				console.log(`CL_max=${chars.CL_max.toFixed(3)}  L/D_max=${chars.LD_max.toFixed(1)}  CD_min=${chars.CD_min.toFixed(5)}`);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				results.push({
					name: entry.name,
					CL_max: 0,
					alpha_CLmax: 0,
					LD_max: 0,
					alpha_LDmax: 0,
					CD_min: 0,
					points: 0,
					source: "error",
					error: msg,
				});
				console.log(`ERROR: ${msg.slice(0, 40)}`);
			}
		}

		// Summary
		const successful = results.filter((r) => !r.error);
		if (successful.length > 0) {
			const bestLD = successful.reduce((a, b) => (a.LD_max > b.LD_max ? a : b));
			const bestCL = successful.reduce((a, b) => (a.CL_max > b.CL_max ? a : b));
			const lowestCD = successful.reduce((a, b) => (a.CD_min < b.CD_min ? a : b));

			console.log("\n" + "═".repeat(80));
			console.log("Summary:");
			console.log(`  Generated: ${successful.length}/${matches.length} polars`);
			console.log(`  Best L/D: ${bestLD.name} (L/D_max = ${bestLD.LD_max.toFixed(1)})`);
			console.log(`  Best CL: ${bestCL.name} (CL_max = ${bestCL.CL_max.toFixed(3)})`);
			console.log(`  Lowest CD: ${lowestCD.name} (CD_min = ${lowestCD.CD_min.toFixed(5)})`);
		}

		if (values.json) {
			await outputResult({ pattern, conditions, alphaRange, results }, pattern);
		}
	} else {
		console.error(`Unknown batch subcommand: ${subcommand}`);
		console.log("Available: analyze, polar");
		process.exit(1);
	}
} else if (command === "vsp") {
	// OpenVSP integration commands
	const subcommand = positionals[1];
	const { VSPService } = await import("../integrations/openvsp/service");
	const vsp = new VSPService();

	if (subcommand === "install") {
		// Install OpenVSP
		const { VSPInstaller } = await import("../integrations/openvsp/installer");

		// Progress callback for CLI output
		const showProgress = (progress: { step: string; progress: number; message: string }) => {
			const bar = "█".repeat(Math.floor(progress.progress / 5)) + "░".repeat(20 - Math.floor(progress.progress / 5));
			process.stdout.write(`\r[${bar}] ${progress.progress}% - ${progress.message}`);
			if (progress.step === "complete" || progress.step === "failed") {
				console.log("");
			}
		};

		const installer = new VSPInstaller({ onProgress: showProgress });

		console.log("\nOpenVSP Installation");
		console.log("━".repeat(40));
		console.log(`Platform: ${installer.platform.os} (${installer.platform.distro || "unknown"})`);
		console.log(`Recommended method: ${installer.getRecommendedMethod()}`);
		console.log("");

		console.log("Starting installation...\n");
		const success = await installer.install({
			onProgress: showProgress,
		});

		if (success) {
			console.log("\n✓ OpenVSP installed successfully!");
			console.log("  Run 'aerotui vsp status' to verify installation.");
		} else {
			console.error("\n✗ Installation failed.");
			process.exit(1);
		}
	} else if (subcommand === "install-python") {
		// Install Python API
		const { VSPInstaller } = await import("../integrations/openvsp/installer");

		// Progress callback for CLI output
		const showProgress = (progress: { step: string; progress: number; message: string }) => {
			const bar = "█".repeat(Math.floor(progress.progress / 5)) + "░".repeat(20 - Math.floor(progress.progress / 5));
			process.stdout.write(`\r[${bar}] ${progress.progress}% - ${progress.message}`);
			if (progress.step === "complete" || progress.step === "failed") {
				console.log("");
			}
		};

		const installer = new VSPInstaller({ onProgress: showProgress });

		console.log("\nOpenVSP Python API Installation");
		console.log("━".repeat(40));
		console.log("This will build the Python API from source.");
		console.log("This may take several minutes...\n");

		const success = await installer.installPythonAPI((line) => {
			if (values.json) return;
			// Show build output on separate lines
			process.stdout.write(line);
		});

		if (success) {
			console.log("\n✓ Python API installed successfully!");
		} else {
			console.error("\n✗ Python API installation failed.");
			process.exit(1);
		}
	} else if (subcommand === "open") {
		// Launch OpenVSP GUI
		const { launchVSPWithFixes, detectDisplay } = await import("../integrations/openvsp/display-fix");

		const status = await vsp.checkAvailability();
		if (!status.available || !status.executablePath) {
			console.error("OpenVSP is not installed. Run 'aerotui vsp install' first.");
			process.exit(1);
		}

		const display = detectDisplay();
		console.log(`\nLaunching OpenVSP...`);
		console.log(`  Display: ${display.server} @ ${display.resolution.width}x${display.resolution.height}`);
		if (display.scaleFactor > 1) {
			console.log(`  Scale factor: ${display.scaleFactor}x (applying fixes)`);
		}

		const filePath = positionals[2];
		const args = filePath ? [filePath] : [];

		launchVSPWithFixes(status.executablePath, args, {
			forceX11: display.server === "wayland",
		});

		console.log("  OpenVSP launched in background.");
	} else if (subcommand === "demo") {
		// Create demo model
		const demoType = positionals[2] as "glider" | "cessna" | "uav";
		if (!demoType || !["glider", "cessna", "uav"].includes(demoType)) {
			console.error("Error: Please specify demo type: glider, cessna, or uav");
			process.exit(1);
		}

		const { VSPScriptBridge } = await import("../integrations/openvsp/script-bridge");
		const bridge = new VSPScriptBridge();

		if (!bridge.isAvailable()) {
			console.error("Error: vspscript not found. Install OpenVSP first.");
			process.exit(1);
		}

		const outputPath = values.output || `./${demoType}_demo.vsp3`;
		console.log(`\nCreating ${demoType} demo model...`);

		const result = await bridge.createDemoModel(demoType, outputPath);
		if (result.success) {
			console.log(`✓ Demo model created: ${outputPath}`);
			if (result.output) {
				console.log(result.output);
			}
		} else {
			console.error(`✗ Failed to create demo model: ${result.error}`);
			process.exit(1);
		}
	} else if (subcommand === "status") {
		// Check OpenVSP availability
		const status = await vsp.checkAvailability();
		if (values.json) {
			await outputResult(status, "vsp-status");
		} else {
			console.log("\nOpenVSP Status");
			console.log("━".repeat(40));
			console.log(`  Available: ${status.available ? "Yes" : "No"}`);
			if (status.version) console.log(`  Version: ${status.version}`);
			if (status.executablePath) console.log(`  Path: ${status.executablePath}`);
			console.log(`  Python API: ${status.pythonApiAvailable ? "Yes" : "No"}`);
			console.log(`  VSPAERO: ${status.vspaeroAvailable ? "Yes" : "No"}`);
			if (status.error) console.log(`  Error: ${status.error}`);
		}
	} else if (subcommand === "load") {
		const filePath = positionals[2];
		if (!filePath) {
			console.error("Error: Please specify a .vsp3 file to load.");
			process.exit(1);
		}
		try {
			const model = await vsp.loadModel(filePath);
			if (values.json) {
				await outputResult(model, "vsp-model");
			} else {
				console.log(`\nLoaded: ${model.name}`);
				console.log("━".repeat(40));
				console.log(`  File: ${model.filePath}`);
				console.log(`  Geometries: ${model.geometries.length}`);
				for (const geom of model.geometries) {
					console.log(`    - ${geom.name} (${geom.type})`);
				}
			}
		} catch (error) {
			console.error("Error loading model:", error);
			process.exit(1);
		}
	} else if (subcommand === "export") {
		const inputFile = positionals[2];
		const outputFile = positionals[3];
		const format = values.output?.split(".").pop() || "stl";

		if (!inputFile) {
			console.error("Error: Please specify a .vsp3 file to export.");
			process.exit(1);
		}
		if (!outputFile && !values.output) {
			console.error("Error: Please specify output file with -o <file>.");
			process.exit(1);
		}

		try {
			await vsp.loadModel(inputFile);
			const result = await vsp.exportModel({
				format: format as "stl" | "obj" | "step" | "iges" | "dxf",
				outputPath: outputFile || values.output!,
			});
			console.log(`Exported: ${result}`);
		} catch (error) {
			console.error("Error exporting model:", error);
			process.exit(1);
		}
	} else if (subcommand === "analyze") {
		const filePath = positionals[2];
		if (!filePath) {
			console.error("Error: Please specify a .vsp3 file to analyze.");
			process.exit(1);
		}

		try {
			await vsp.loadModel(filePath);

			const alpha = parseNumber(values.alpha, 5);
			const mach = parseNumber(values.mach, 0.3);

			console.log(`\nRunning VSPAERO Analysis...`);
			console.log(`  Alpha: ${alpha}°`);
			console.log(`  Mach: ${mach}`);
			console.log("━".repeat(40));

			const result = await vsp.runVSPAero({
				analysisType: "vortex_lattice",
				alpha,
				mach,
			});

			if (values.json) {
				await outputResult(result, "vspaero-result");
			} else {
				console.log("\nVSPAERO Results:");
				for (const r of result.results) {
					console.log(`\n  Alpha = ${r.alpha.toFixed(1)}°`);
					console.log(`    CL = ${r.CL.toFixed(4)}`);
					console.log(`    CDi = ${r.CDi.toFixed(5)}`);
					console.log(`    L/D = ${r.E.toFixed(1)}`);
					console.log(`    CMy = ${r.CMy.toFixed(4)}`);
				}
				console.log(`\n  Analysis time: ${result.analysisTime.toFixed(1)}s`);
			}
		} catch (error) {
			console.error("Error running analysis:", error);
			process.exit(1);
		}
	} else if (subcommand === "wing") {
		// Create a simple wing geometry
		const name = positionals[2] || "Wing";
		const span = parseNumber(positionals[3], 10);
		const chord = parseNumber(positionals[4], 2);

		try {
			await vsp.createModel("WingModel");
			const geomId = await vsp.addWing({
				name,
				span,
				rootChord: chord,
				tipChord: chord * 0.5, // Default taper
			});

			if (values.output) {
				await vsp.saveModel(values.output);
				console.log(`Created wing "${name}" and saved to: ${values.output}`);
			} else {
				console.log(`Created wing "${name}" (ID: ${geomId})`);
				console.log("Use -o <file>.vsp3 to save the model.");
			}
		} catch (error) {
			console.error("Error creating wing:", error);
			process.exit(1);
		}
	} else if (subcommand === "fuselage") {
		// Create a simple fuselage geometry
		const name = positionals[2] || "Fuselage";
		const length = parseNumber(positionals[3], 15);
		const diameter = parseNumber(positionals[4], 2);

		try {
			await vsp.createModel("FuselageModel");
			const geomId = await vsp.addFuselage({
				name,
				length,
				diameter,
			});

			if (values.output) {
				await vsp.saveModel(values.output);
				console.log(`Created fuselage "${name}" and saved to: ${values.output}`);
			} else {
				console.log(`Created fuselage "${name}" (ID: ${geomId})`);
				console.log("Use -o <file>.vsp3 to save the model.");
			}
		} catch (error) {
			console.error("Error creating fuselage:", error);
			process.exit(1);
		}
	} else if (subcommand === "mass") {
		const filePath = positionals[2];
		if (!filePath) {
			console.error("Error: Please specify a .vsp3 file.");
			process.exit(1);
		}

		try {
			await vsp.loadModel(filePath);
			const mass = await vsp.computeMassProperties();

			if (values.json) {
				await outputResult(mass, "vsp-mass");
			} else {
				console.log("\nMass Properties:");
				console.log("━".repeat(40));
				console.log(`  Mass: ${mass.mass.toFixed(2)} kg`);
				console.log(`  CG Location: (${mass.cgX.toFixed(3)}, ${mass.cgY.toFixed(3)}, ${mass.cgZ.toFixed(3)})`);
				console.log(`  Ixx: ${mass.ixx.toFixed(2)}`);
				console.log(`  Iyy: ${mass.iyy.toFixed(2)}`);
				console.log(`  Izz: ${mass.izz.toFixed(2)}`);
			}
		} catch (error) {
			console.error("Error computing mass properties:", error);
			process.exit(1);
		}
	} else if (subcommand === "fea") {
		// One-shot aero-structural sizing: build a wing + internal structure,
		// mesh it, and solve for a flight load. Self-contained + headless.
		//   aerotui vsp fea --span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.35 \
		//                   --material steel --weight 120 --loadfactor 2.5 [--json]
		const { addStructure, addPart, computeMesh } = await import(
			"../integrations/openvsp/fea"
		);
		const { aeroStructuralSolve, FEA_MATERIALS, safetyFactor } = await import(
			"../integrations/openvsp/fea-solve"
		);
		const span = parseNumber(values.span as string | undefined, 8);
		const root = parseNumber(values.root as string | undefined, 1.2);
		const tip = parseNumber(values.tip as string | undefined, 0.8);
		const nRibs = Math.max(1, Math.round(parseNumber(values.ribs as string | undefined, 3)));
		const sparLoc = parseNumber(values.spar as string | undefined, 0.35);
		const weightKg = parseNumber(values.weight as string | undefined, 100);
		const loadFactor = parseNumber(values.loadfactor as string | undefined, 2.5);
		const matName = (values.material as string | undefined) ?? "Aluminum";
		const material =
			FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(matName.toLowerCase())) ??
			FEA_MATERIALS[0];
		try {
			await vsp.createModel("FEA");
			const geomId = await vsp.addWing({ name: "Wing", span, rootChord: root, tipChord: tip });
			const s = await addStructure(geomId, { name: "Main" });
			if (!s.success || !s.data) throw new Error(s.error ?? "addStructure failed");
			const si = s.data.index;
			for (let i = 0; i < nRibs; i++) {
				await addPart(geomId, si, "rib", { location: (i + 1) / (nRibs + 1) });
			}
			await addPart(geomId, si, "spar", { location: Math.min(0.45, sparLoc) });
			if (!values.json) console.error("Meshing + solving (CalculiX)…");
			const mesh = await computeMesh(geomId, si, {});
			if (!mesh.success || !mesh.data) throw new Error(mesh.error ?? "mesh failed");
			const r = await aeroStructuralSolve(mesh.data.calculixPath, {
				weightKg,
				loadFactor,
				material,
			});
			if (!r.success) throw new Error(r.error ?? "solve failed");
			const sf = safetyFactor(r);
			const report = {
				wing: { span, rootChord: root, tipChord: tip },
				structure: { ribs: nRibs, spar: Math.min(0.45, sparLoc) },
				material: material.name,
				mesh: { nodes: r.nodes, elements: r.elements },
				designLoad_N: r.designLoad,
				loadFactor: r.loadFactor,
				maxVonMises_MPa: (r.maxVonMises ?? 0) / 1e6,
				maxDisplacement_mm: (r.maxDisp ?? 0) * 1000,
				safetyFactor: sf,
				targetSafetyFactor: r.targetSF,
				pass: r.pass,
			};
			if (values.json) {
				console.log(JSON.stringify(report, null, 2));
			} else {
				console.log(`\nAero-structural sizing — ${material.name}`);
				console.log("━".repeat(46));
				console.log(`Wing       : span ${span} m, chord ${root}→${tip} m`);
				console.log(`Structure  : ${nRibs} ribs + spar @ ${Math.min(0.45, sparLoc).toFixed(2)} chord`);
				console.log(`Mesh       : ${r.nodes} nodes, ${r.elements} elements`);
				console.log(`Design load: ${(r.designLoad! / 1000).toFixed(2)} kN  (${weightKg} kg × ${loadFactor} g)`);
				console.log(`Max stress : ${((r.maxVonMises ?? 0) / 1e6).toFixed(1)} MPa von Mises`);
				console.log(`Max defl.  : ${((r.maxDisp ?? 0) * 1000).toFixed(1)} mm`);
				console.log(`Safety fac.: ${sf?.toFixed(1)} (target ${r.targetSF})`);
				console.log(`Verdict    : ${r.pass ? "PASS ✓" : "FAIL ✗"}`);
			}
		} catch (error) {
			console.error("Error in FEA sizing:", error);
			process.exit(1);
		}
	} else {
		console.error(`Unknown vsp subcommand: ${subcommand}`);
		console.log("Available: install, install-python, open, demo, status, load, export, analyze, wing, fuselage, mass, fea");
		process.exit(1);
	}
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
