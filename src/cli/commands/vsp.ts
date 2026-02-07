/**
 * OpenVSP CLI Commands
 *
 * Commands for OpenVSP integration - model loading, export, and analysis.
 * Note: Each command is stateless - model file path must be provided when needed.
 */

import { VSPScriptBridge } from "../../integrations/openvsp/script-bridge";
import {
	checkVSPAvailability,
	loadModel,
	exportModel,
	runVSPAero,
	computeMassProperties,
} from "../../integrations/openvsp/service";
import type { ExportFormat } from "../../integrations/openvsp/types";

export interface VSPCommandOptions {
	json?: boolean;
	output?: string;
	alpha?: number;
	mach?: number;
	span?: number;
	chord?: number;
	length?: number;
	diameter?: number;
	file?: string; // Model file path for commands that need it
}

const scriptBridge = new VSPScriptBridge();

/**
 * Show OpenVSP status
 */
export async function showStatus(options: VSPCommandOptions): Promise<void> {
	const status = await checkVSPAvailability();

	if (options.json) {
		console.log(JSON.stringify(status, null, 2));
		return;
	}

	console.log(`
OpenVSP Status
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Executable available: ${status.available ? "Yes" : "No"}
Python API available: ${status.pythonApiAvailable ? "Yes" : "No"}
VSPAERO available: ${status.vspaeroAvailable ? "Yes" : "No"}
${status.executablePath ? `Path: ${status.executablePath}` : ""}
${status.version ? `Version: ${status.version}` : ""}
${status.error ? `Error: ${status.error}` : ""}
`);
}

/**
 * Load and display info about a VSP model
 */
export async function showModel(
	filePath: string,
	options: VSPCommandOptions
): Promise<void> {
	const result = await loadModel(filePath);

	if (!result.success) {
		console.error(`Error loading model: ${result.error}`);
		process.exit(1);
	}

	if (options.json) {
		console.log(JSON.stringify(result.data, null, 2));
		return;
	}

	const model = result.data!;
	console.log(`
Loaded: ${model.name}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
File: ${model.filePath}
Geometries: ${model.geometries.length}
`);

	for (const geom of model.geometries) {
		console.log(`  ${geom.type.padEnd(12)} ${geom.name}`);
	}
}

/**
 * Export a VSP model to different format
 */
export async function exportVSPModel(
	filePath: string,
	format: string,
	options: VSPCommandOptions
): Promise<void> {
	// First load the model
	const loadResult = await loadModel(filePath);
	if (!loadResult.success) {
		console.error(`Error loading model: ${loadResult.error}`);
		process.exit(1);
	}

	const validFormats = ["stl", "obj", "step", "iges", "tri", "gmsh"];
	if (!validFormats.includes(format.toLowerCase())) {
		console.error(`Invalid format: ${format}`);
		console.log(`Valid formats: ${validFormats.join(", ")}`);
		process.exit(1);
	}

	const outputPath = options.output || `output.${format.toLowerCase()}`;
	const result = await exportModel({
		format: format.toLowerCase() as ExportFormat,
		outputPath,
	});

	if (!result.success) {
		console.error(`Export failed: ${result.error}`);
		process.exit(1);
	}

	console.log(`Exported to: ${outputPath}`);
}

/**
 * Run VSPAERO analysis
 */
export async function runAnalysis(
	filePath: string,
	options: VSPCommandOptions
): Promise<void> {
	// First load the model
	const loadResult = await loadModel(filePath);
	if (!loadResult.success) {
		console.error(`Error loading model: ${loadResult.error}`);
		process.exit(1);
	}

	const alpha = options.alpha ?? 5;
	const mach = options.mach ?? 0.3;

	console.log(`Running VSPAERO analysis: α=${alpha}°, M=${mach}`);

	const result = await runVSPAero({
		analysisType: "panel",
		alpha,
		mach,
		refArea: 1.0,
		refChord: 1.0,
		refSpan: 1.0,
	});

	if (!result.success) {
		console.error(`Analysis failed: ${result.error}`);
		process.exit(1);
	}

	if (options.json) {
		console.log(JSON.stringify(result.data, null, 2));
		return;
	}

	const data = result.data!;
	// VSPAeroPolar has results array, extract first result
	const firstResult = data.results?.[0];
	if (firstResult) {
		const cd = firstResult.CDtot ?? firstResult.CDi;
		console.log(`
VSPAERO Results
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CL = ${firstResult.CL?.toFixed(4) || "N/A"}
CDi = ${firstResult.CDi?.toFixed(5) || "N/A"}
${firstResult.CDtot ? `CDtot = ${firstResult.CDtot.toFixed(5)}` : ""}
CM = ${firstResult.CMy?.toFixed(4) || "N/A"}
L/D = ${firstResult.CL && cd ? (firstResult.CL / cd).toFixed(2) : "N/A"}
`);
	} else {
		console.log("No results available");
	}
}

/**
 * Compute mass properties
 */
export async function showMassProperties(
	filePath: string,
	options: VSPCommandOptions
): Promise<void> {
	// First load the model
	const loadResult = await loadModel(filePath);
	if (!loadResult.success) {
		console.error(`Error loading model: ${loadResult.error}`);
		process.exit(1);
	}

	const result = await computeMassProperties();

	if (!result.success) {
		console.error(`Mass properties failed: ${result.error}`);
		process.exit(1);
	}

	if (options.json) {
		console.log(JSON.stringify(result.data, null, 2));
		return;
	}

	const data = result.data!;
	console.log(`
Mass Properties
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Mass: ${data.mass?.toFixed(4) || "N/A"} kg
CG: (${data.cgX?.toFixed(4) || "?"}, ${data.cgY?.toFixed(4) || "?"}, ${data.cgZ?.toFixed(4) || "?"})
Inertia (Ixx, Iyy, Izz): (${data.ixx?.toFixed(4) || "?"}, ${data.iyy?.toFixed(4) || "?"}, ${data.izz?.toFixed(4) || "?"})
`);
}

/**
 * List geometries in a model
 */
export async function listGeometries(
	filePath: string,
	options: VSPCommandOptions
): Promise<void> {
	const result = await loadModel(filePath);

	if (!result.success) {
		console.error(`Error loading model: ${result.error}`);
		process.exit(1);
	}

	const model = result.data!;

	if (options.json) {
		console.log(JSON.stringify(model.geometries, null, 2));
		return;
	}

	console.log(`\nGeometries in ${model.name}:`);
	console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

	for (const geom of model.geometries) {
		console.log(`  ${geom.id.slice(0, 8)}  ${geom.type.padEnd(12)}  ${geom.name}`);
	}
	console.log("");
}

/**
 * Add a geometry using script bridge (creates new model if needed)
 */
export async function addGeometry(
	geomType: string,
	name: string,
	options: VSPCommandOptions
): Promise<void> {
	const type = geomType.toLowerCase();

	if (type === "wing") {
		const span = options.span ?? 10;
		const chord = options.chord ?? 2;

		const result = await scriptBridge.createWing({
			name,
			span,
			rootChord: chord,
			tipChord: chord * 0.6,
			sweep: 0,
			dihedral: 0,
		});

		if (!result.success) {
			console.error(`Failed to create wing: ${result.error}`);
			process.exit(1);
		}

		console.log(`Created wing: ${name} (span=${span}m, chord=${chord}m)`);
	} else if (type === "fuselage") {
		const length = options.length ?? 10;
		const diameter = options.diameter ?? 2;

		const result = await scriptBridge.createFuselage({
			name,
			length,
			diameter,
		});

		if (!result.success) {
			console.error(`Failed to create fuselage: ${result.error}`);
			process.exit(1);
		}

		console.log(`Created fuselage: ${name} (length=${length}m, diameter=${diameter}m)`);
	} else {
		console.error(`Unknown geometry type: ${type}`);
		console.log("Available: wing, fuselage");
		process.exit(1);
	}
}

/**
 * Create a demo model
 */
export async function createDemo(
	demoType: string,
	options: VSPCommandOptions
): Promise<void> {
	const type = demoType.toLowerCase();
	const validTypes = ["glider", "cessna", "uav"];

	if (!validTypes.includes(type)) {
		console.error(`Unknown demo type: ${type}`);
		console.log(`Available: ${validTypes.join(", ")}`);
		process.exit(1);
	}

	const outputPath = options.output || `${type}_demo.vsp3`;

	console.log(`Creating ${type} demo model...`);

	const result = await scriptBridge.createDemoModel(
		type as "glider" | "cessna" | "uav",
		outputPath
	);

	if (!result.success) {
		console.error(`Failed to create demo: ${result.error}`);
		process.exit(1);
	}

	console.log(`Created: ${outputPath}`);
	if (result.output) {
		console.log(result.output);
	}
}

/**
 * Show VSP help
 */
export function showVSPHelp(): void {
	console.log(`
OpenVSP Commands:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  vsp status                    Show OpenVSP availability
  vsp load <file.vsp3>          Load and show VSP model info
  vsp export <file> <format>    Export to STL/OBJ/STEP/IGES
  vsp analyze <file.vsp3>       Run VSPAERO analysis
  vsp mass <file.vsp3>          Compute mass properties
  vsp geom list <file.vsp3>     List geometries
  vsp geom add wing <name>      Add wing geometry
  vsp geom add fuselage <name>  Add fuselage geometry
  vsp demo <type>               Create demo model (glider/cessna/uav)

Options:
  -a, --alpha <deg>     Angle of attack (default: 5)
  -M, --mach <num>      Mach number (default: 0.3)
  --span <m>            Wing span (default: 10)
  --chord <m>           Root chord (default: 2)
  --length <m>          Fuselage length (default: 10)
  --diameter <m>        Fuselage diameter (default: 2)
  -o, --output <file>   Output file path
  --json                Output as JSON

Examples:
  aerotui vsp status
  aerotui vsp load aircraft.vsp3
  aerotui vsp analyze aircraft.vsp3 -a 5 -M 0.3
  aerotui vsp export aircraft.vsp3 stl -o model.stl
  aerotui vsp demo glider -o my_glider.vsp3
`);
}
