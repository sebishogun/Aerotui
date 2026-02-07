/**
 * OpenVSP Service Layer
 * High-level TypeScript API for OpenVSP integration
 *
 * Uses Python subprocess to communicate with OpenVSP's Python API
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir, homedir } from "node:os";
import { findCompatiblePython } from "./installer";

// LD_LIBRARY_PATH with ~/.local/lib for libcminpack
const getLibraryPath = () => {
	const localLib = join(homedir(), ".local", "lib");
	const current = process.env.LD_LIBRARY_PATH || "";
	return current ? `${localLib}:${current}` : localLib;
};
import type {
	VSPServiceStatus,
	VSPModel,
	VSPGeomInfo,
	WingGeomParams,
	FuselageGeomParams,
	VSPAeroConfig,
	VSPAeroResult,
	VSPAeroPolar,
	ExportOptions,
	VSPMassProperties,
} from "./types";

// =============================================================================
// Service Configuration
// =============================================================================

const VSP_PYTHON_SCRIPT_DIR = join(dirname(import.meta.path), "scripts");
const DEFAULT_TIMEOUT = 60000; // 60 seconds

// Temp file for persisting OpenVSP model between Python subprocess calls
const VSP_TEMP_MODEL_PATH = join(tmpdir(), "aerotui-vsp-session.vsp3");

// =============================================================================
// Service Status
// =============================================================================

let cachedStatus: VSPServiceStatus | null = null;

/**
 * Check if OpenVSP is available on the system
 */
export async function checkVSPAvailability(): Promise<VSPServiceStatus> {
	if (cachedStatus) {
		return cachedStatus;
	}

	const status: VSPServiceStatus = {
		available: false,
		pythonApiAvailable: false,
		vspaeroAvailable: false,
	};

	// Check for vsp/vspscript executables
	const homeDir = process.env.HOME || process.env.USERPROFILE || "";
	const vspPaths = [
		join(homeDir, ".local/bin/vsp"),
		join(homeDir, ".local/bin/vspscript"),
		"/usr/bin/vsp",
		"/usr/local/bin/vsp",
		"/usr/bin/vspscript",
		"/usr/local/bin/vspscript",
		"/opt/openvsp/vsp",
		"/opt/OpenVSP/vsp",
	];

	for (const path of vspPaths) {
		if (existsSync(path)) {
			status.executablePath = path;
			status.available = true;
			break;
		}
	}

	// Check for vsp command in PATH
	if (!status.available) {
		const which = spawnSync("which", ["vsp"], { encoding: "utf-8" });
		if (which.status === 0 && which.stdout.trim()) {
			status.executablePath = which.stdout.trim();
			status.available = true;
		}
	}

	// Check for Python API using compatible Python version
	try {
		const compatiblePython = findCompatiblePython();
		if (compatiblePython) {
			const pythonCheck = spawnSync(compatiblePython.path, ["-c", "import openvsp; print(openvsp.GetVSPVersion())"], {
				encoding: "utf-8",
				timeout: 5000,
				env: {
					...process.env,
					LD_LIBRARY_PATH: getLibraryPath(),
				},
			});

			if (pythonCheck.status === 0) {
				status.pythonApiAvailable = true;
				status.version = pythonCheck.stdout.trim();
				status.pythonPath = compatiblePython.path;
				status.pythonSource = compatiblePython.source;
			}
		}
	} catch {
		// Python API not available
	}

	// Check for VSPAERO
	const vspaeroPaths = [
		join(homeDir, ".local/bin/vspaero"),
		"/usr/bin/vspaero",
		"/usr/local/bin/vspaero",
		"/opt/openvsp/vspaero",
		"/opt/OpenVSP/vspaero",
	];

	for (const path of vspaeroPaths) {
		if (existsSync(path)) {
			status.vspaeroAvailable = true;
			break;
		}
	}

	if (!status.vspaeroAvailable) {
		const which = spawnSync("which", ["vspaero"], { encoding: "utf-8" });
		if (which.status === 0) {
			status.vspaeroAvailable = true;
		}
	}

	cachedStatus = status;
	return status;
}

/**
 * Clear cached status (useful after installation)
 */
export function clearStatusCache(): void {
	cachedStatus = null;
}

// =============================================================================
// Python Script Execution
// =============================================================================

interface PythonScriptResult<T> {
	success: boolean;
	data?: T;
	error?: string;
	stdout?: string;
	stderr?: string;
}

/**
 * Execute a Python script that uses the OpenVSP API
 */
async function runVSPPythonScript<T>(
	script: string,
	args: Record<string, unknown> = {},
	timeout = DEFAULT_TIMEOUT,
): Promise<PythonScriptResult<T>> {
	const status = await checkVSPAvailability();

	if (!status.pythonApiAvailable) {
		return {
			success: false,
			error: "OpenVSP Python API not available. Install OpenVSP with Python support.",
		};
	}

	// Create temp file for script
	const tempDir = join(tmpdir(), "aerotui-vsp");
	if (!existsSync(tempDir)) {
		mkdirSync(tempDir, { recursive: true });
	}

	const scriptPath = join(tempDir, `vsp_script_${Date.now()}.py`);
	const argsPath = join(tempDir, `vsp_args_${Date.now()}.json`);
	const resultPath = join(tempDir, `vsp_result_${Date.now()}.json`);

	// Write args to JSON file
	writeFileSync(argsPath, JSON.stringify(args));

	// Create the Python script wrapper
	const wrappedScript = `
import sys
import json
import openvsp as vsp

# Load arguments
with open('${argsPath}', 'r') as f:
    args = json.load(f)

result = {"success": False, "data": None, "error": None}

try:
    # User script
${script.split('\n').map(line => '    ' + line).join('\n')}

    result["success"] = True
except Exception as e:
    result["error"] = str(e)

# Write result
with open('${resultPath}', 'w') as f:
    json.dump(result, f)
`;

	writeFileSync(scriptPath, wrappedScript);

	return new Promise((resolve) => {
		const proc = spawn("python3", [scriptPath], {
			timeout,
			stdio: ["pipe", "pipe", "pipe"],
			env: {
				...process.env,
				LD_LIBRARY_PATH: getLibraryPath(),
			},
		});

		let stdout = "";
		let stderr = "";

		proc.stdout?.on("data", (data) => {
			stdout += data.toString();
		});

		proc.stderr?.on("data", (data) => {
			stderr += data.toString();
		});

		proc.on("close", (code) => {
			// Read result
			try {
				if (existsSync(resultPath)) {
					const resultData = JSON.parse(readFileSync(resultPath, "utf-8"));
					// Cleanup
					try {
						unlinkSync(scriptPath);
						unlinkSync(argsPath);
						unlinkSync(resultPath);
					} catch { /* ignore cleanup errors */ }

					resolve({
						success: resultData.success,
						data: resultData.data,
						error: resultData.error,
						stdout,
						stderr,
					});
				} else {
					resolve({
						success: false,
						error: `Process exited with code ${code}`,
						stdout,
						stderr,
					});
				}
			} catch (e) {
				resolve({
					success: false,
					error: `Failed to parse result: ${e}`,
					stdout,
					stderr,
				});
			}
		});

		proc.on("error", (err) => {
			resolve({
				success: false,
				error: `Process error: ${err.message}`,
				stdout,
				stderr,
			});
		});
	});
}

// =============================================================================
// Model Operations
// =============================================================================

/**
 * Create a new empty OpenVSP model
 * Saves to temp file to persist state between Python subprocess calls
 */
export async function createModel(name = "Untitled"): Promise<PythonScriptResult<VSPModel>> {
	const script = `
vsp.ClearVSPModel()
vsp.SetVSP3FileName("${name}")

# Save to temp file to persist state between subprocess calls
vsp.WriteVSPFile("${VSP_TEMP_MODEL_PATH}", vsp.SET_ALL)

result["data"] = {
    "name": "${name}",
    "geometries": [],
    "modified": False,
    "version": vsp.GetVSPVersion(),
    "tempPath": "${VSP_TEMP_MODEL_PATH}"
}
`;

	return runVSPPythonScript<VSPModel>(script);
}

/**
 * Load an existing OpenVSP model
 */
export async function loadModel(filePath: string): Promise<PythonScriptResult<VSPModel>> {
	const script = `
vsp.ClearVSPModel()
vsp.ReadVSPFile("${filePath}")

geom_ids = vsp.FindGeoms()
geometries = []

for gid in geom_ids:
    geom_info = {
        "id": gid,
        "name": vsp.GetGeomName(gid),
        "type": vsp.GetGeomTypeName(gid),
        "parent": vsp.GetGeomParent(gid) if vsp.GetGeomParent(gid) else None,
        "children": list(vsp.GetGeomChildren(gid))
    }
    geometries.append(geom_info)

result["data"] = {
    "filePath": "${filePath}",
    "name": vsp.GetVSP3FileName(),
    "geometries": geometries,
    "modified": False,
    "version": vsp.GetVSPVersion()
}
`;

	return runVSPPythonScript<VSPModel>(script);
}

/**
 * Save current model to file
 * Loads from temp file, then saves to target path
 */
export async function saveModel(filePath: string): Promise<PythonScriptResult<boolean>> {
	const script = `
import os

# Load model from temp file if it exists
if os.path.exists("${VSP_TEMP_MODEL_PATH}"):
    vsp.ReadVSPFile("${VSP_TEMP_MODEL_PATH}")
else:
    result["error"] = "No model to save. Create a model first."
    result["data"] = False

if not result.get("error"):
    # Expand home directory if needed
    output_path = os.path.expanduser("${filePath}")
    vsp.WriteVSPFile(output_path, vsp.SET_ALL)
    result["data"] = True
`;

	return runVSPPythonScript<boolean>(script);
}

// =============================================================================
// Geometry Creation
// =============================================================================

/**
 * Add a wing geometry to the model
 * Loads from temp file, adds wing, saves back
 */
export async function addWing(params: WingGeomParams): Promise<PythonScriptResult<VSPGeomInfo>> {
	const script = `
import os

# Load existing model from temp file if it exists
if os.path.exists("${VSP_TEMP_MODEL_PATH}"):
    vsp.ReadVSPFile("${VSP_TEMP_MODEL_PATH}")

# Add wing
wing_id = vsp.AddGeom("WING", "")
vsp.SetGeomName(wing_id, "${params.name}")

# Set span
vsp.SetParmVal(wing_id, "TotalSpan", "WingGeom", ${params.span})

# Set root chord
vsp.SetParmVal(wing_id, "Root_Chord", "XSec_1", ${params.rootChord})

# Set tip chord
${params.tipChord ? `vsp.SetParmVal(wing_id, "Tip_Chord", "XSec_1", ${params.tipChord})` : ""}

# Set sweep
${params.sweep ? `vsp.SetParmVal(wing_id, "Sweep", "XSec_1", ${params.sweep})` : ""}

# Set dihedral
${params.dihedral ? `vsp.SetParmVal(wing_id, "Dihedral", "XSec_1", ${params.dihedral})` : ""}

# Set twist
${params.twist ? `vsp.SetParmVal(wing_id, "Twist", "XSec_1", ${params.twist})` : ""}

# Load airfoil if specified
${params.airfoilFile ? `
vsp.ChangeXSecShape(vsp.GetXSecSurf(wing_id, 0), 0, vsp.XS_FILE_AIRFOIL)
vsp.ChangeXSecShape(vsp.GetXSecSurf(wing_id, 0), 1, vsp.XS_FILE_AIRFOIL)
vsp.ReadFileAirfoil(vsp.GetXSec(vsp.GetXSecSurf(wing_id, 0), 0), "${params.airfoilFile}")
vsp.ReadFileAirfoil(vsp.GetXSec(vsp.GetXSecSurf(wing_id, 0), 1), "${params.airfoilFile}")
` : ""}

vsp.Update()

# Save back to temp file to persist state
vsp.WriteVSPFile("${VSP_TEMP_MODEL_PATH}", vsp.SET_ALL)

result["data"] = {
    "id": wing_id,
    "name": "${params.name}",
    "type": "WING",
    "children": []
}
`;

	return runVSPPythonScript<VSPGeomInfo>(script);
}

/**
 * Add a fuselage geometry to the model
 * Loads from temp file, adds fuselage, saves back
 */
export async function addFuselage(params: FuselageGeomParams): Promise<PythonScriptResult<VSPGeomInfo>> {
	const script = `
import os

# Load existing model from temp file if it exists
if os.path.exists("${VSP_TEMP_MODEL_PATH}"):
    vsp.ReadVSPFile("${VSP_TEMP_MODEL_PATH}")

# Add fuselage
fuse_id = vsp.AddGeom("FUSELAGE", "")
vsp.SetGeomName(fuse_id, "${params.name}")

# Set length
vsp.SetParmVal(fuse_id, "Length", "Design", ${params.length})

# Calculate diameter from cross-sections
# For simplicity, set max width
vsp.SetParmVal(fuse_id, "Ellipse_Width", "XSecCurve_1", ${params.diameter})
vsp.SetParmVal(fuse_id, "Ellipse_Height", "XSecCurve_1", ${params.diameter})

vsp.Update()

# Save back to temp file to persist state
vsp.WriteVSPFile("${VSP_TEMP_MODEL_PATH}", vsp.SET_ALL)

result["data"] = {
    "id": fuse_id,
    "name": "${params.name}",
    "type": "FUSELAGE",
    "children": []
}
`;

	return runVSPPythonScript<VSPGeomInfo>(script);
}

// =============================================================================
// Analysis Operations
// =============================================================================

/**
 * Run VSPAERO analysis
 * Loads model from temp file first
 */
export async function runVSPAero(config: VSPAeroConfig): Promise<PythonScriptResult<VSPAeroPolar>> {
	const alphas = Array.isArray(config.alpha) ? config.alpha : [config.alpha];
	const alphaList = `[${alphas.join(", ")}]`;

	const script = `
import time
import os

start_time = time.time()

# Load model from temp file if it exists
if os.path.exists("${VSP_TEMP_MODEL_PATH}"):
    vsp.ReadVSPFile("${VSP_TEMP_MODEL_PATH}")

# Set up analysis
analysis_name = "VSPAEROComputeGeometry"

# Compute geometry for VSPAERO
vsp.SetAnalysisInputDefaults(analysis_name)

# Set reference values
${config.refArea ? `vsp.SetParmVal(vsp.FindParm(vsp.FindContainer("VSPAEROSettings", 0), "Sref", "VSPAERO"), ${config.refArea})` : ""}
${config.refSpan ? `vsp.SetParmVal(vsp.FindParm(vsp.FindContainer("VSPAEROSettings", 0), "bref", "VSPAERO"), ${config.refSpan})` : ""}
${config.refChord ? `vsp.SetParmVal(vsp.FindParm(vsp.FindContainer("VSPAEROSettings", 0), "cref", "VSPAERO"), ${config.refChord})` : ""}

# Generate DegenGeom
vsp.ComputeDegenGeom(vsp.SET_ALL, vsp.DEGEN_GEOM_ONE)

# Set up sweep analysis
sweep_name = "VSPAEROSweep"
vsp.SetAnalysisInputDefaults(sweep_name)

# Set alphas
alphas = ${alphaList}
vsp.SetDoubleAnalysisInput(sweep_name, "AlphaStart", [alphas[0]], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "AlphaEnd", [alphas[-1] if len(alphas) > 1 else alphas[0]], 0)
vsp.SetIntAnalysisInput(sweep_name, "AlphaNpts", [len(alphas)], 0)

# Set Mach
vsp.SetDoubleAnalysisInput(sweep_name, "MachStart", [${config.mach}], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "MachEnd", [${config.mach}], 0)
vsp.SetIntAnalysisInput(sweep_name, "MachNpts", [1], 0)

# Set beta
vsp.SetDoubleAnalysisInput(sweep_name, "BetaStart", [${config.beta ?? 0}], 0)
vsp.SetDoubleAnalysisInput(sweep_name, "BetaEnd", [${config.beta ?? 0}], 0)
vsp.SetIntAnalysisInput(sweep_name, "BetaNpts", [1], 0)

# Analysis type
analysis_method = ${config.analysisType === "vortex_lattice" ? "vsp.VORTEX_LATTICE" : "vsp.PANEL"}
vsp.SetIntAnalysisInput(sweep_name, "AnalysisMethod", [analysis_method], 0)

# Number of threads
${config.numCpuThreads ? `vsp.SetIntAnalysisInput(sweep_name, "NCPU", [${config.numCpuThreads}], 0)` : ""}

# Run analysis
rid = vsp.ExecAnalysis(sweep_name)

# Get results
results = []
num_results = vsp.GetNumResults(rid)

for i in range(num_results):
    res_name = vsp.GetResultsName(rid, i)
    if "VSPAERO_History" in res_name or "VSPAERO_Rotor" in res_name:
        continue

    # Get data arrays
    try:
        alpha_data = vsp.GetDoubleResults(rid, "Alpha", i) if i == 0 else []
        cl_data = vsp.GetDoubleResults(rid, "CL", i) if i == 0 else []
        cdi_data = vsp.GetDoubleResults(rid, "CDi", i) if i == 0 else []
        cy_data = vsp.GetDoubleResults(rid, "CY", i) if i == 0 else []
        cmx_data = vsp.GetDoubleResults(rid, "CMx", i) if i == 0 else []
        cmy_data = vsp.GetDoubleResults(rid, "CMy", i) if i == 0 else []
        cmz_data = vsp.GetDoubleResults(rid, "CMz", i) if i == 0 else []
        e_data = vsp.GetDoubleResults(rid, "E", i) if i == 0 else []

        for j in range(len(alpha_data)):
            results.append({
                "alpha": alpha_data[j] if j < len(alpha_data) else 0,
                "beta": ${config.beta ?? 0},
                "mach": ${config.mach},
                "CL": cl_data[j] if j < len(cl_data) else 0,
                "CDi": cdi_data[j] if j < len(cdi_data) else 0,
                "CY": cy_data[j] if j < len(cy_data) else 0,
                "CMx": cmx_data[j] if j < len(cmx_data) else 0,
                "CMy": cmy_data[j] if j < len(cmy_data) else 0,
                "CMz": cmz_data[j] if j < len(cmz_data) else 0,
                "CFx": 0,
                "CFy": 0,
                "CFz": 0,
                "E": e_data[j] if j < len(e_data) else 0,
                "converged": True
            })
    except:
        pass

elapsed = time.time() - start_time

result["data"] = {
    "config": ${JSON.stringify(config)},
    "results": results,
    "analysisTime": elapsed
}
`;

	return runVSPPythonScript<VSPAeroPolar>(script, {}, 300000); // 5 minute timeout for analysis
}

// =============================================================================
// Export Operations
// =============================================================================

/**
 * Export model to specified format
 */
export async function exportModel(options: ExportOptions): Promise<PythonScriptResult<string>> {
	const formatMap: Record<string, string> = {
		stl: "vsp.EXPORT_STL",
		obj: "vsp.EXPORT_OBJ",
		step: "vsp.EXPORT_STEP",
		iges: "vsp.EXPORT_IGES",
		selig: "vsp.EXPORT_SELIG_AIRFOIL",
		bezier: "vsp.EXPORT_BEZIER_AIRFOIL",
		dxf: "vsp.EXPORT_DXF",
		svg: "vsp.EXPORT_SVG",
		pov: "vsp.EXPORT_POVRAY",
		x3d: "vsp.EXPORT_X3D",
	};

	const exportType = formatMap[options.format] || "vsp.EXPORT_STL";

	const script = `
output_path = "${options.outputPath}"

# Export
vsp.ExportFile(output_path, vsp.SET_ALL, ${exportType})

result["data"] = output_path
`;

	return runVSPPythonScript<string>(script);
}

// =============================================================================
// Mass Properties
// =============================================================================

/**
 * Compute mass properties for the model
 */
export async function computeMassProperties(): Promise<PythonScriptResult<VSPMassProperties>> {
	const script = `
# Compute mass properties
vsp.ComputeMassProps(vsp.SET_ALL, 1)  # 1 slice per section

# Get results
mass_rid = vsp.FindLatestResultsID("Mass_Properties")

mass = vsp.GetDoubleResults(mass_rid, "Total_Mass", 0)[0] if vsp.GetNumData(mass_rid, "Total_Mass") > 0 else 0
cg_x = vsp.GetDoubleResults(mass_rid, "Total_CG_X", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_X") > 0 else 0
cg_y = vsp.GetDoubleResults(mass_rid, "Total_CG_Y", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_Y") > 0 else 0
cg_z = vsp.GetDoubleResults(mass_rid, "Total_CG_Z", 0)[0] if vsp.GetNumData(mass_rid, "Total_CG_Z") > 0 else 0
ixx = vsp.GetDoubleResults(mass_rid, "Total_Ixx", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixx") > 0 else 0
iyy = vsp.GetDoubleResults(mass_rid, "Total_Iyy", 0)[0] if vsp.GetNumData(mass_rid, "Total_Iyy") > 0 else 0
izz = vsp.GetDoubleResults(mass_rid, "Total_Izz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Izz") > 0 else 0
ixy = vsp.GetDoubleResults(mass_rid, "Total_Ixy", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixy") > 0 else 0
ixz = vsp.GetDoubleResults(mass_rid, "Total_Ixz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Ixz") > 0 else 0
iyz = vsp.GetDoubleResults(mass_rid, "Total_Iyz", 0)[0] if vsp.GetNumData(mass_rid, "Total_Iyz") > 0 else 0

result["data"] = {
    "mass": mass,
    "cgX": cg_x,
    "cgY": cg_y,
    "cgZ": cg_z,
    "ixx": ixx,
    "iyy": iyy,
    "izz": izz,
    "ixy": ixy,
    "ixz": ixz,
    "iyz": iyz
}
`;

	return runVSPPythonScript<VSPMassProperties>(script);
}

// =============================================================================
// Airfoil Integration
// =============================================================================

/**
 * Import an airfoil from AeroTUI into OpenVSP
 */
export async function importAirfoilToWing(
	wingId: string,
	airfoilDatPath: string,
	sectionIndex = 0,
): Promise<PythonScriptResult<boolean>> {
	const script = `
wing_id = "${wingId}"
airfoil_path = "${airfoilDatPath}"
section_idx = ${sectionIndex}

# Get the XSec surface
xsec_surf = vsp.GetXSecSurf(wing_id, 0)

# Change to file airfoil type
vsp.ChangeXSecShape(xsec_surf, section_idx, vsp.XS_FILE_AIRFOIL)

# Read the airfoil file
xsec = vsp.GetXSec(xsec_surf, section_idx)
vsp.ReadFileAirfoil(xsec, airfoil_path)

vsp.Update()

result["data"] = True
`;

	return runVSPPythonScript<boolean>(script);
}

// =============================================================================
// Convenience Functions
// =============================================================================

/**
 * Quick check if OpenVSP is available (cached)
 */
export async function isAvailable(): Promise<boolean> {
	const status = await checkVSPAvailability();
	return status.available || status.pythonApiAvailable;
}

/**
 * Get version string
 */
export async function getVersion(): Promise<string | null> {
	const status = await checkVSPAvailability();
	return status.version ?? null;
}

// =============================================================================
// VSPService Class Wrapper
// =============================================================================

/**
 * VSPService class provides a convenient wrapper around all OpenVSP functions
 * for use in CLI and TUI contexts.
 */
export class VSPService {
	private currentModel: VSPModel | null = null;

	/**
	 * Check if OpenVSP is available on the system
	 */
	async checkAvailability(): Promise<VSPServiceStatus> {
		return checkVSPAvailability();
	}

	/**
	 * Create a new empty OpenVSP model
	 */
	async createModel(name = "Untitled"): Promise<VSPModel> {
		const result = await createModel(name);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to create model");
		}
		this.currentModel = result.data;
		return result.data;
	}

	/**
	 * Load an existing OpenVSP model
	 */
	async loadModel(filePath: string): Promise<VSPModel> {
		const result = await loadModel(filePath);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to load model");
		}
		this.currentModel = result.data;
		return result.data;
	}

	/**
	 * Save the current model to a file
	 */
	async saveModel(filePath: string): Promise<void> {
		const result = await saveModel(filePath);
		if (!result.success) {
			throw new Error(result.error || "Failed to save model");
		}
		if (this.currentModel) {
			this.currentModel.filePath = filePath;
			this.currentModel.modified = false;
		}
	}

	/**
	 * Add a wing geometry to the current model
	 */
	async addWing(params: WingGeomParams): Promise<string> {
		const result = await addWing(params);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to add wing");
		}
		if (this.currentModel) {
			this.currentModel.geometries.push(result.data);
			this.currentModel.modified = true;
		}
		return result.data.id;
	}

	/**
	 * Add a fuselage geometry to the current model
	 */
	async addFuselage(params: FuselageGeomParams): Promise<string> {
		const result = await addFuselage(params);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to add fuselage");
		}
		if (this.currentModel) {
			this.currentModel.geometries.push(result.data);
			this.currentModel.modified = true;
		}
		return result.data.id;
	}

	/**
	 * Run VSPAERO analysis on the current model
	 */
	async runVSPAero(config: VSPAeroConfig): Promise<VSPAeroPolar> {
		const result = await runVSPAero(config);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to run VSPAERO");
		}
		return result.data;
	}

	/**
	 * Export the current model to a file
	 */
	async exportModel(options: ExportOptions): Promise<string> {
		const result = await exportModel(options);
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to export model");
		}
		return result.data;
	}

	/**
	 * Compute mass properties of the current model
	 */
	async computeMassProperties(): Promise<VSPMassProperties> {
		const result = await computeMassProperties();
		if (!result.success || !result.data) {
			throw new Error(result.error || "Failed to compute mass properties");
		}
		return result.data;
	}

	/**
	 * Import an airfoil file into a wing section
	 */
	async importAirfoilToWing(
		wingId: string,
		airfoilPath: string,
		sectionIndex = 0,
	): Promise<boolean> {
		const result = await importAirfoilToWing(wingId, airfoilPath, sectionIndex);
		if (!result.success) {
			throw new Error(result.error || "Failed to import airfoil");
		}
		if (this.currentModel) {
			this.currentModel.modified = true;
		}
		return result.data ?? false;
	}

	/**
	 * Get the current model
	 */
	getCurrentModel(): VSPModel | null {
		return this.currentModel;
	}
}
