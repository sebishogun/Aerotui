/**
 * MCP Tools Registry
 *
 * Metadata about available MCP tools for UI display.
 * This is derived from server.ts tool definitions.
 */

// =============================================================================
// Types
// =============================================================================

export type MCPToolCategory = "analysis" | "geometry" | "advanced" | "batch" | "vault" | "vsp";

export interface MCPToolParameter {
	name: string;
	type: "string" | "number" | "boolean" | "array" | "object";
	description: string;
	required: boolean;
	default?: unknown;
	enum?: string[];
}

export interface MCPToolDefinition {
	name: string;
	displayName: string;
	description: string;
	category: MCPToolCategory;
	parameters: MCPToolParameter[];
	returns: string;
}

// =============================================================================
// Tool Definitions
// =============================================================================

export const MCP_TOOLS: MCPToolDefinition[] = [
	// Analysis Tools
	{
		name: "cfd_list_presets",
		displayName: "List CFD Presets",
		description: "List the CFD validation cases (canonical airfoils + published reference coefficient ranges)",
		category: "analysis",
		parameters: [],
		returns: "Array of presets: id, name, airfoil, Re, alpha, expected CL/CD ranges, source",
	},
	{
		name: "cfd_verify",
		displayName: "Verify CFD Result",
		description: "Check a CFD result's CL/CD/CM against a validation preset's reference ranges (pass/fail)",
		category: "analysis",
		parameters: [
			{ name: "preset", type: "string", description: "Preset id (see cfd_list_presets)", required: true },
			{ name: "cl", type: "number", description: "Result lift coefficient", required: true },
			{ name: "cd", type: "number", description: "Result drag coefficient", required: true },
			{ name: "cm", type: "number", description: "Result pitching-moment coefficient", required: false },
		],
		returns: "Per-coefficient in-range checks + overall pass/fail",
	},
	{
		name: "cfd_run",
		displayName: "Run CFD (OpenFOAM)",
		description:
			"Run a real steady-RANS CFD solve on an airfoil (by name) OR a wing section (componentId + station). Minutes/point; needs OpenFOAM installed. Same solver as analyze_airfoil engine='openfoam'. Lets an agent go build-wing → cfd_run directly.",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "Airfoil name/NACA designation (omit if using componentId)", required: false },
			{ name: "componentId", type: "string", description: "Wing component ID to extract a section from (needs a loaded VSP model)", required: false },
			{ name: "station", type: "number", description: "Spanwise station 0-1 for componentId extraction", required: false, default: 0 },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
		],
		returns: "CL, CD, CM, L/D from the CFD solve (source='openfoam')",
	},
	{
		name: "analyze_airfoil",
		displayName: "Analyze Airfoil",
		description: "Single-point aerodynamic analysis of an airfoil at specified conditions",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
			{ name: "xtr_top", type: "number", description: "Force upper transition location (0-1)", required: false },
			{ name: "xtr_bot", type: "number", description: "Force lower transition location (0-1)", required: false },
			{ name: "engine", type: "string", description: "Analysis engine (openfoam = real CFD, slow, needs OpenFOAM)", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical", "openfoam"] },
			{ name: "fallback", type: "boolean", description: "Enable NeuralFoil fallback on XFOIL failure", required: false, default: false },
			{ name: "validate", type: "boolean", description: "Validate results for physical plausibility", required: false, default: false },
			{ name: "panels", type: "number", description: "XFOIL panel count (PPAR N)", required: false, default: 160 },
			{ name: "bunching", type: "number", description: "XFOIL panel bunching (PPAR P)", required: false },
			{ name: "te_le_ratio", type: "number", description: "XFOIL TE/LE panel density ratio (PPAR T)", required: false },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "CL, CD, CM, L/D ratio, transition locations",
	},
	{
		name: "generate_polar",
		displayName: "Generate Polar",
		description: "Generate an alpha-sweep polar for performance characterization",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "alpha_start", type: "number", description: "Starting angle of attack", required: false, default: -5 },
			{ name: "alpha_end", type: "number", description: "Ending angle of attack", required: false, default: 15 },
			{ name: "alpha_step", type: "number", description: "Angle step size", required: false, default: 0.5 },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
			{ name: "engine", type: "string", description: "Analysis engine (openfoam = real CFD sweep, slow)", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical", "openfoam"] },
			{ name: "alphas", type: "array", description: "Explicit non-uniform alpha list (overrides alpha_start/end/step; concentrate points near stall)", required: false },
			{ name: "panels", type: "number", description: "XFOIL panel count (PPAR N)", required: false, default: 160 },
			{ name: "bunching", type: "number", description: "XFOIL panel bunching (PPAR P)", required: false },
			{ name: "te_le_ratio", type: "number", description: "XFOIL TE/LE panel density ratio (PPAR T)", required: false },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "Polar data table with CL, CD, CM at each alpha; key characteristics (CL_max, L/D_max)",
	},
	{
		name: "generate_cl_polar",
		displayName: "CL-Sweep Polar",
		description: "Generate a CL-sweep polar using XFOIL CSEQ mode",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "cl_start", type: "number", description: "Starting CL", required: false, default: 0 },
			{ name: "cl_end", type: "number", description: "Ending CL", required: false, default: 1.5 },
			{ name: "cl_step", type: "number", description: "CL step", required: false, default: 0.1 },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
		],
		returns: "Polar with CL as independent variable, alpha found for each CL",
	},
	{
		name: "compare_airfoils",
		displayName: "Compare Airfoils",
		description: "Compare multiple airfoils at the same operating point",
		category: "analysis",
		parameters: [
			{ name: "airfoils", type: "array", description: "List of airfoil names to compare", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack for comparison", required: false, default: 5 },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "Comparison table ranked by L/D",
	},
	{
		name: "analyze_stall",
		displayName: "Stall Analysis",
		description: "Analyze stall characteristics including type and severity",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "alpha_start", type: "number", description: "Starting alpha for polar", required: false, default: -2 },
			{ name: "alpha_end", type: "number", description: "Ending alpha for polar", required: false, default: 20 },
		],
		returns: "Stall type, severity, critical alpha, CL at stall",
	},

	// Geometry Tools
	{
		name: "generate_naca",
		displayName: "Generate NACA",
		description: "Generate a NACA 4-digit airfoil with coordinates and Kulfan parameters",
		category: "geometry",
		parameters: [
			{ name: "designation", type: "string", description: "NACA designation (e.g., '2412', '0012')", required: true },
		],
		returns: "Airfoil geometry, Kulfan parameters, thickness/camber info",
	},
	{
		name: "export_coordinates",
		displayName: "Export Coordinates",
		description: "Export airfoil coordinates in DAT or JSON format",
		category: "geometry",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "format", type: "string", description: "Export format", required: false, default: "dat", enum: ["dat", "json"] },
		],
		returns: "Coordinate data in specified format",
	},
	{
		name: "list_airfoils",
		displayName: "List Airfoils",
		description: "List / search available airfoils (NACA + the UIUC catalogue)",
		category: "geometry",
		parameters: [
			{ name: "query", type: "string", description: "Search query to filter airfoils", required: false },
			{ name: "category", type: "string", description: "Filter by category (e.g. symmetric, general-aviation, laminar)", required: false },
			{ name: "limit", type: "number", description: "Max results", required: false, default: 50 },
		],
		returns: "List of available airfoil names",
	},

	// Advanced Analysis Tools
	{
		name: "get_cp_distribution",
		displayName: "Cp Distribution",
		description: "Get pressure coefficient distribution over the airfoil surface",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
		],
		returns: "Upper and lower surface Cp values at each x/c location",
	},
	{
		name: "get_bl_data",
		displayName: "Boundary Layer Data",
		description: "Get detailed boundary layer data including displacement thickness, momentum thickness, and shape factor",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
		],
		returns: "BL parameters (delta*, theta, Cf, H) at each station; separation and transition info",
	},
	{
		name: "analyze_inviscid",
		displayName: "Inviscid Analysis",
		description: "Analyze airfoil without boundary layer (potential flow)",
		category: "geometry",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
		],
		returns: "CL, CM (no CD without viscous effects)",
	},
	{
		name: "inverse_design",
		displayName: "Inverse Design",
		description: "Design airfoil to match a target Cp distribution using MDES or QDES",
		category: "geometry",
		parameters: [
			{ name: "airfoil", type: "string", description: "Baseline airfoil for inverse design", required: true },
			{ name: "mode", type: "string", description: "Design mode", required: true, enum: ["mdes", "qdes"] },
			{ name: "alpha", type: "number", description: "Design angle of attack", required: false, default: 5 },
			{ name: "Re", type: "number", description: "Reynolds number for baseline Cp", required: false, default: 1e6 },
			{ name: "cp_scale", type: "number", description: "Scale factor for target Cp", required: false, default: 1.0 },
		],
		returns: "New airfoil geometry, convergence info, RMS error",
	},

	// Batch Analysis Tools
	{
		name: "batch_analyze",
		displayName: "Batch Analysis",
		description: "Run polars at multiple Reynolds numbers for parametric studies",
		category: "batch",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha_range", type: "object", description: "Alpha range {start, end, step}", required: true },
			{ name: "Re_list", type: "array", description: "List of Reynolds numbers", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil"] },
		],
		returns: "Summary table with CL_max, L/D_max for each Re; full JSON data",
	},
	{
		name: "sensitivity_analysis",
		displayName: "Sensitivity Analysis",
		description: "Analyze sensitivity of aerodynamic coefficients to geometry changes",
		category: "batch",
		parameters: [
			{ name: "baseline_airfoil", type: "string", description: "Baseline NACA airfoil", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack for analysis", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "variables", type: "array", description: "Variables to analyze", required: true, enum: ["thickness", "camber", "camber_pos"] },
			{ name: "delta", type: "number", description: "Perturbation size", required: false, default: 0.01 },
		],
		returns: "Sensitivity derivatives dCL/dvar, dCD/dvar, d(L/D)/dvar",
	},

	// Vault Tools
	{
		name: "vault_save_polar",
		displayName: "Save Polar",
		description: "Save polar data to the vault for later retrieval",
		category: "vault",
		parameters: [
			{ name: "airfoil", type: "string", description: "Airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "polar", type: "array", description: "Polar data points [{alpha, CL, CD, CM?}]", required: true },
			{ name: "notes", type: "string", description: "Optional notes", required: false },
			{ name: "tags", type: "array", description: "Optional tags", required: false },
		],
		returns: "Saved polar ID and confirmation",
	},
	{
		name: "vault_list_polars",
		displayName: "List Polars",
		description: "List all polars stored in the vault",
		category: "vault",
		parameters: [
			{ name: "airfoil", type: "string", description: "Filter by airfoil name", required: false },
			{ name: "limit", type: "number", description: "Max results", required: false, default: 20 },
		],
		returns: "List of stored polars with metadata",
	},
	{
		name: "vault_get_polar",
		displayName: "Get Polar",
		description: "Retrieve a specific polar by ID from the vault",
		category: "vault",
		parameters: [
			{ name: "id", type: "string", description: "Polar ID", required: true },
		],
		returns: "Full polar data with points and characteristics",
	},
	{
		name: "vault_delete_polar",
		displayName: "Delete Polar",
		description: "Remove a polar from the vault",
		category: "vault",
		parameters: [
			{ name: "id", type: "string", description: "Polar ID to delete", required: true },
		],
		returns: "Deletion confirmation",
	},
	{
		name: "vault_export_polar",
		displayName: "Export Polar",
		description: "Export a polar in CSV, JSON, or XFOIL format",
		category: "vault",
		parameters: [
			{ name: "id", type: "string", description: "Polar ID to export", required: true },
			{ name: "format", type: "string", description: "Export format", required: true, enum: ["csv", "json", "xfoil"] },
		],
		returns: "Exported polar data in the specified format",
	},

	// OpenVSP Tools
	{
		name: "vsp_create_model",
		displayName: "Create VSP Model",
		description: "Create a new empty OpenVSP model",
		category: "vsp",
		parameters: [
			{ name: "name", type: "string", description: "Model name", required: false, default: "AeroTUI Design" },
		],
		returns: "Model info with name and version",
	},
	{
		name: "vsp_create_demo",
		displayName: "Create Demo Aircraft",
		description:
			"Build a ready-made demo aircraft (wing + horizontal/vertical tails + fuselage) from the shared preset library",
		category: "vsp",
		parameters: [
			{
				name: "type",
				type: "string",
				description: "Demo type",
				required: true,
				enum: ["glider", "cessna", "uav", "airliner", "flyingwing"],
			},
		],
		returns: "The created model's name + its geometries",
	},
	{
		name: "vsp_build_wing",
		displayName: "Build Wing from Airfoils",
		description:
			"Loft a multi-section wing from library airfoils — per-station airfoil + chord, per-segment span/sweep/dihedral/twist",
		category: "vsp",
		parameters: [
			{ name: "name", type: "string", description: "Wing name", required: false, default: "Wing" },
			{ name: "stations", type: "array", description: "Cross-sections root→tip: {airfoil, chord, twist?} (≥2)", required: true },
			{ name: "segments", type: "array", description: "Segments joining stations: {span, sweep?, dihedral?} (stations−1)", required: true },
		],
		returns: "The built wing's name, id and station count",
	},
	{
		name: "vsp_build_aircraft",
		displayName: "Build Full Aircraft",
		description:
			"Assemble a full airframe (main wing + optional fuselage + H/V tails) into ONE model — ready for VSPAERO or a section→CFD run",
		category: "vsp",
		parameters: [
			{ name: "name", type: "string", description: "Model name", required: false, default: "aircraft" },
			{ name: "wing", type: "object", description: "Main wing {span, rootChord, tipChord?, sweep?, dihedral?, airfoilFile?}", required: true },
			{ name: "fuselage", type: "object", description: "Optional fuselage {length, diameter}", required: false },
			{ name: "hTail", type: "object", description: "Optional horizontal stabiliser {span, rootChord, xLoc}", required: false },
			{ name: "vTail", type: "object", description: "Optional vertical stabiliser {span, rootChord, xLoc}", required: false },
		],
		returns: "The assembled model name, parts and geometry list",
	},
	{
		name: "vsp_add_wing",
		displayName: "Add Wing",
		description: "Add a wing geometry to the OpenVSP model",
		category: "vsp",
		parameters: [
			{ name: "name", type: "string", description: "Wing name", required: false, default: "Main Wing" },
			{ name: "span", type: "number", description: "Total wingspan in meters", required: true },
			{ name: "rootChord", type: "number", description: "Root chord length in meters", required: true },
			{ name: "tipChord", type: "number", description: "Tip chord length in meters", required: false },
			{ name: "sweep", type: "number", description: "Sweep angle in degrees", required: false, default: 0 },
			{ name: "dihedral", type: "number", description: "Dihedral angle in degrees", required: false, default: 0 },
			{ name: "twist", type: "number", description: "Tip twist angle in degrees", required: false, default: 0 },
			{ name: "airfoilFile", type: "string", description: "Path to .dat airfoil file", required: false },
		],
		returns: "Wing ID and geometry parameters",
	},
	{
		name: "vsp_add_fuselage",
		displayName: "Add Fuselage",
		description: "Add a fuselage geometry to the OpenVSP model",
		category: "vsp",
		parameters: [
			{ name: "name", type: "string", description: "Fuselage name", required: false, default: "Fuselage" },
			{ name: "length", type: "number", description: "Fuselage length in meters", required: true },
			{ name: "diameter", type: "number", description: "Maximum fuselage diameter in meters", required: true },
		],
		returns: "Fuselage ID and geometry parameters",
	},
	{
		name: "vsp_save_model",
		displayName: "Save Model",
		description: "Save the current OpenVSP model to a .vsp3 file",
		category: "vsp",
		parameters: [
			{ name: "filepath", type: "string", description: "Output path for .vsp3 file", required: true },
		],
		returns: "Save confirmation with filepath",
	},
	{
		name: "vsp_set_wing_airfoil",
		displayName: "Set Wing Airfoil",
		description: "Apply an airfoil profile to a wing section",
		category: "vsp",
		parameters: [
			{ name: "wingId", type: "string", description: "Wing component ID", required: true },
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "sectionIndex", type: "number", description: "Wing section index", required: false, default: 0 },
		],
		returns: "Confirmation with airfoil and section details",
	},
	{
		name: "vsp_export_model",
		displayName: "Export Model",
		description: "Export the OpenVSP model to a CAD format (STL, OBJ, STEP, etc.)",
		category: "vsp",
		parameters: [
			{ name: "filepath", type: "string", description: "Output file path", required: true },
			{ name: "format", type: "string", description: "Export format", required: true, enum: ["stl", "obj", "step", "iges", "dxf", "svg"] },
		],
		returns: "Export confirmation with filepath and format",
	},
	{
		name: "vsp_open_gui",
		displayName: "Open VSP GUI",
		description: "Launch the OpenVSP graphical interface",
		category: "vsp",
		parameters: [
			{ name: "filepath", type: "string", description: "Path to .vsp3 file to open", required: false },
		],
		returns: "GUI launch confirmation",
	},
	{
		name: "vsp_check_status",
		displayName: "Check VSP Status",
		description: "Check if OpenVSP is installed and available",
		category: "vsp",
		parameters: [],
		returns: "OpenVSP availability status, version, and paths",
	},
	{
		name: "vsp_load_model",
		displayName: "Load Model",
		description: "Load an existing .vsp3 OpenVSP model file",
		category: "vsp",
		parameters: [
			{ name: "filepath", type: "string", description: "Path to .vsp3 model file", required: true },
		],
		returns: "Loaded model info with components list",
	},
	{
		name: "vsp_list_components",
		displayName: "List Components",
		description: "List all geometry components in the current OpenVSP model",
		category: "vsp",
		parameters: [],
		returns: "List of components with ID, name, and type",
	},
	{
		name: "vsp_extract_airfoil",
		displayName: "Extract Airfoil",
		description: "Extract airfoil coordinates from a wing at a spanwise station",
		category: "vsp",
		parameters: [
			{ name: "componentId", type: "string", description: "Wing component ID", required: true },
			{ name: "station", type: "number", description: "Spanwise station (0-1)", required: true },
		],
		returns: "Airfoil x,y coordinate arrays",
	},
	{
		name: "vsp_run_vspaero",
		displayName: "Run VSPAero",
		description: "Run aerodynamic analysis (panel or vortex lattice) on the current model",
		category: "vsp",
		parameters: [
			{ name: "alpha", type: "number", description: "Angle(s) of attack — a single value or a uniform sweep array", required: true },
			{ name: "mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "beta", type: "number", description: "Sideslip angle β in degrees", required: false, default: 0 },
			{ name: "reynoldsNumber", type: "number", description: "Reference Reynolds number (ReCref)", required: false },
			{ name: "refArea", type: "number", description: "Reference area Sref", required: false },
			{ name: "refSpan", type: "number", description: "Reference span bref", required: false },
			{ name: "refChord", type: "number", description: "Reference chord cref", required: false },
			{ name: "analysisType", type: "string", description: "Analysis method", required: false, default: "vortex_lattice", enum: ["panel", "vortex_lattice"] },
		],
		returns: "CL, CDi, CMy, efficiency for each alpha",
	},
	// --- FEA / Structures (OpenVSP + CalculiX) ---
	{
		name: "vsp_fea_list_structures",
		displayName: "List FEA Structures",
		description: "List internal structures (ribs/spars/skin) and their parts on the model",
		category: "vsp",
		parameters: [],
		returns: "Structures with their parts (type, location)",
	},
	{
		name: "vsp_fea_add_structure",
		displayName: "Add FEA Structure",
		description: "Create an FEA structure (skin included) on a geometry; auto-picks the first geom if geomId omitted",
		category: "vsp",
		parameters: [
			{ name: "geomId", type: "string", description: "Geometry id (default: first)", required: false },
			{ name: "name", type: "string", description: "Structure name", required: false },
		],
		returns: "The new structure's index/id",
	},
	{
		name: "vsp_fea_add_part",
		displayName: "Add FEA Part (rib/spar)",
		description: "Add an FEA part. Keep spars forward of mid-chord (location ≲0.45) to avoid the mesher's thin-TE crash",
		category: "vsp",
		parameters: [
			{ name: "type", type: "string", description: "Part type", required: true, enum: ["rib", "spar", "polyspar", "slice", "ribarray", "fixpoint", "dome", "trim"] },
			{ name: "location", type: "number", description: "Chord/span fraction 0-1", required: false },
			{ name: "theta", type: "number", description: "Angle (deg)", required: false },
			{ name: "structIndex", type: "number", description: "Structure index", required: false, default: 0 },
			{ name: "geomId", type: "string", description: "Geometry id", required: false },
		],
		returns: "The new part's id",
	},
	{
		name: "vsp_fea_delete_part",
		displayName: "Delete FEA Part",
		description: "Remove an FEA part by id from a structure",
		category: "vsp",
		parameters: [
			{ name: "partId", type: "string", description: "Part id", required: true },
			{ name: "structIndex", type: "number", description: "Structure index", required: false, default: 0 },
			{ name: "geomId", type: "string", description: "Geometry id", required: false },
		],
		returns: "Confirmation",
	},
	{
		name: "vsp_fea_mesh",
		displayName: "Mesh FEA Structure",
		description: "Generate the FEM mesh (STL + CalculiX .inp); returns node/element counts + file paths",
		category: "vsp",
		parameters: [
			{ name: "structIndex", type: "number", description: "Structure index", required: false, default: 0 },
			{ name: "geomId", type: "string", description: "Geometry id", required: false },
			{ name: "baseLen", type: "number", description: "Mesh base element length", required: false },
		],
		returns: "node/element counts + STL/.inp paths",
	},
	{
		name: "vsp_fea_solve",
		displayName: "Solve FEA (CalculiX)",
		description: "Cantilever static solve (clamp centreline, lift tips). Returns max von Mises, tip deflection, safety factor",
		category: "vsp",
		parameters: [
			{ name: "structIndex", type: "number", description: "Structure index", required: false, default: 0 },
			{ name: "geomId", type: "string", description: "Geometry id", required: false },
			{ name: "load", type: "number", description: "Tip load (N)", required: false, default: 2000 },
			{ name: "material", type: "string", description: "Material name", required: false },
		],
		returns: "max von Mises, tip deflection, safety factor",
	},
	{
		name: "vsp_fea_list_materials",
		displayName: "List FEA Materials",
		description: "List the structural material library (E, ν, ρ, yield)",
		category: "vsp",
		parameters: [],
		returns: "Material list with properties",
	},
	{
		name: "vsp_fea_aerostructural",
		displayName: "Aero-structural Sizing",
		description: "Size the wing structure for a flight load (n·W): mesh, solve, report stress/deflection/safety-factor + PASS/FAIL",
		category: "vsp",
		parameters: [
			{ name: "weightKg", type: "number", description: "Aircraft weight (kg) — or use weightN", required: false },
			{ name: "weightN", type: "number", description: "Aircraft weight (N)", required: false },
			{ name: "loadFactor", type: "number", description: "Limit load factor n", required: false, default: 2.5 },
			{ name: "material", type: "string", description: "Material name", required: false },
			{ name: "targetSF", type: "number", description: "Target safety factor", required: false, default: 1.5 },
			{ name: "structIndex", type: "number", description: "Structure index", required: false, default: 0 },
			{ name: "geomId", type: "string", description: "Geometry id", required: false },
		],
		returns: "stress/deflection/safety-factor + PASS/FAIL",
	},

	// Design / Optimization Tools
	{
		name: "optimize_airfoil",
		displayName: "Optimize Airfoil (GA)",
		description: "Genetic optimizer — evolve airfoil geometry for an objective (Design-tab parity). Returns best design variables, fitness, improvement ratio, and the optimized .dat.",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "Base airfoil (NACA or name)", required: true },
			{ name: "preset", type: "string", description: "Named preset", required: false, enum: ["cruise-efficiency", "low-speed-climb", "min-drag", "glider"] },
			{ name: "objective", type: "string", description: "Objective (overrides preset)", required: false, enum: ["maximize_ld", "minimize_drag", "maximize_cl", "maximize_ld_range"] },
			{ name: "targetCL", type: "number", description: "Target CL for L/D and min-drag", required: false },
			{ name: "Re", type: "number", description: "Reynolds number", required: false, default: 1000000 },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "generations", type: "number", description: "Max GA generations", required: false, default: 15 },
			{ name: "population", type: "number", description: "Population size", required: false, default: 20 },
		],
		returns: "Best variables, fitness, improvement ratio, CL/CD/CM/LD, optimized .dat",
	},
	{
		name: "hinge_moment",
		displayName: "Flap Hinge Moment",
		description: "Real viscous flap hinge moment Ch about a hinge x/c (XFOIL FMOM). CLI `hmom` parity; needs XFOIL.",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack (deg)", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "hinge", type: "number", description: "Flap hinge x/c", required: false, default: 0.75 },
			{ name: "deflection", type: "number", description: "Flap deflection (deg)", required: false, default: 0 },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
		],
		returns: "Ch (hinge moment), x/y force per span",
	},
	{
		name: "mach_sweep",
		displayName: "Mach Sweep",
		description: "Hold alpha + Re, vary Mach — compressibility trend (CLI `machsweep` parity).",
		category: "batch",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Fixed angle of attack (deg)", required: true },
			{ name: "Re", type: "number", description: "Fixed Reynolds number", required: true },
			{ name: "mach_min", type: "number", description: "Sweep start Mach", required: false, default: 0 },
			{ name: "mach_max", type: "number", description: "Sweep end Mach", required: false, default: 0.6 },
			{ name: "mach_step", type: "number", description: "Mach increment", required: false, default: 0.1 },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical"] },
		],
		returns: "Polar points (Mach, CL, CD, CM, L/D)",
	},
	{
		name: "modify_airfoil",
		displayName: "Modify Airfoil Geometry",
		description: "Scale thickness/camber, set thickness %, deflect a flap, smooth, or blend two airfoils (CLI tfac/tset/camber/flap/smooth/blend parity).",
		category: "geometry",
		parameters: [
			{ name: "operation", type: "string", description: "Modification operation", required: true, enum: ["thickness_scale", "thickness_set", "camber_scale", "flap", "smooth", "blend"] },
			{ name: "airfoil", type: "string", description: "Base airfoil (NACA or name)", required: true },
			{ name: "amount", type: "number", description: "factor (scale) / % (set) / degrees (flap) / strength (smooth)", required: false },
			{ name: "hinge", type: "number", description: "Flap hinge x/c", required: false, default: 0.75 },
			{ name: "iterations", type: "number", description: "Smooth iterations", required: false, default: 2 },
			{ name: "airfoil2", type: "string", description: "Second airfoil (blend)", required: false },
			{ name: "weight", type: "number", description: "Blend weight 0-1", required: false, default: 0.5 },
		],
		returns: "Modified airfoil name, point count, and .dat",
	},
	{
		name: "export_figures",
		displayName: "Export Polar Figures",
		description: "Generate a polar and write the four headline figures (CL-α, drag polar, L/D-α, CM-α) as PNG or SVG. Figure Studio parity.",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "format", type: "string", description: "Figure format", required: false, default: "png", enum: ["png", "svg"] },
			{ name: "alpha_start", type: "number", description: "Sweep start alpha", required: false, default: -5 },
			{ name: "alpha_end", type: "number", description: "Sweep end alpha", required: false, default: 15 },
			{ name: "alpha_step", type: "number", description: "Alpha step", required: false, default: 0.5 },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical"] },
			{ name: "dir", type: "string", description: "Output directory (default temp)", required: false },
		],
		returns: "Paths of the written figure files",
	},
	{
		name: "design_list_snapshots",
		displayName: "List Design Snapshots",
		description: "List the git-backed design snapshots (Design-tab history parity): id, name, savedAt, stored result, note, parentId.",
		category: "advanced",
		parameters: [],
		returns: "Array of snapshots",
	},
	{
		name: "design_save_snapshot",
		displayName: "Save Design Snapshot",
		description: "Snapshot an airfoil's geometry + analysis to the git-backed store.",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "Airfoil (NACA or name)", required: true },
			{ name: "alpha", type: "number", description: "Analysis alpha for the stored result", required: false, default: 5 },
			{ name: "Re", type: "number", description: "Reynolds number", required: false, default: 1000000 },
			{ name: "note", type: "string", description: "One-line note", required: false },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical"] },
		],
		returns: "The saved snapshot metadata (id, name, result, note)",
	},
	{
		name: "design_restore_snapshot",
		displayName: "Restore Design Snapshot",
		description: "Restore a snapshot's geometry; returns name, point count, and .dat.",
		category: "advanced",
		parameters: [{ name: "id", type: "string", description: "Snapshot id", required: true }],
		returns: "Restored airfoil name, point count, .dat",
	},
	{
		name: "design_compare_snapshots",
		displayName: "Compare Design Snapshots",
		description: "Geometry (t/c, camber, TE) + stored-result deltas between two snapshots (Design Compare parity).",
		category: "advanced",
		parameters: [
			{ name: "idA", type: "string", description: "First snapshot id", required: true },
			{ name: "idB", type: "string", description: "Second snapshot id", required: true },
		],
		returns: "Per-snapshot geometry/result + geometry and result deltas",
	},

	// Diagnostics / Config / Learn
	{
		name: "env_doctor",
		displayName: "Environment Doctor",
		description: "Report which analysis backends are installed (XFOIL, NeuralFoil, OpenVSP, OpenFOAM, …). CLI `doctor` parity.",
		category: "advanced",
		parameters: [],
		returns: "Platform + per-dependency installed/required status",
	},
	{
		name: "neuralfoil_status",
		displayName: "NeuralFoil Status",
		description: "Whether the real NeuralFoil ML bridge is installed (vs the analytical fallback).",
		category: "advanced",
		parameters: [],
		returns: "{ available, python }",
	},
	{
		name: "get_config",
		displayName: "Get Resolved Config",
		description: "The resolved configuration (built-in defaults < config.toml): engine, analysis defaults, autoEngine, figure defaults.",
		category: "advanced",
		parameters: [],
		returns: "The AeroTUIConfig object",
	},
	{
		name: "learn_list_modules",
		displayName: "List Learn Modules",
		description: "Outline of the in-app aerospace course (modules + sections; theory + tool manuals).",
		category: "advanced",
		parameters: [],
		returns: "Modules with their sections (id, title, summary)",
	},
	{
		name: "learn_get_section",
		displayName: "Get Learn Section",
		description: "A single Learn section's structured content blocks by id.",
		category: "advanced",
		parameters: [{ name: "section", type: "string", description: "Section id (see learn_list_modules)", required: true }],
		returns: "Module, section title, summary, and content blocks",
	},
];

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Get tools by category
 */
export function getToolsByCategory(category: MCPToolCategory): MCPToolDefinition[] {
	return MCP_TOOLS.filter((tool) => tool.category === category);
}

/**
 * Get all categories with tool counts
 */
export function getCategoriesWithCounts(): Array<{ category: MCPToolCategory; count: number; displayName: string }> {
	const categories: MCPToolCategory[] = ["analysis", "geometry", "advanced", "batch", "vault", "vsp"];
	const displayNames: Record<MCPToolCategory, string> = {
		analysis: "Analysis",
		geometry: "Geometry",
		advanced: "Advanced",
		batch: "Batch",
		vault: "Vault",
		vsp: "OpenVSP",
	};

	return categories.map((category) => ({
		category,
		count: getToolsByCategory(category).length,
		displayName: displayNames[category],
	}));
}

/**
 * Get tool by name
 */
export function getToolByName(name: string): MCPToolDefinition | undefined {
	return MCP_TOOLS.find((tool) => tool.name === name);
}

/**
 * Search tools by keyword
 */
export function searchTools(query: string): MCPToolDefinition[] {
	const lowerQuery = query.toLowerCase();
	return MCP_TOOLS.filter(
		(tool) =>
			tool.name.toLowerCase().includes(lowerQuery) ||
			tool.displayName.toLowerCase().includes(lowerQuery) ||
			tool.description.toLowerCase().includes(lowerQuery),
	);
}

/**
 * Get a short description for a tool (first sentence)
 */
export function getShortDescription(tool: MCPToolDefinition): string {
	const firstSentence = tool.description.split(/[.!?]/)[0];
	return firstSentence.length > 60
		? firstSentence.substring(0, 57) + "..."
		: firstSentence;
}

/**
 * Format parameters for display
 */
export function formatParametersForDisplay(tool: MCPToolDefinition): string {
	const required = tool.parameters.filter((p) => p.required);
	const optional = tool.parameters.filter((p) => !p.required);

	let result = "";

	if (required.length > 0) {
		result += "Required:\n";
		for (const p of required) {
			result += `  ${p.name}: ${p.type} - ${p.description}\n`;
		}
	}

	if (optional.length > 0) {
		result += "Optional:\n";
		for (const p of optional) {
			const defaultStr = p.default !== undefined ? ` (default: ${p.default})` : "";
			result += `  ${p.name}: ${p.type} - ${p.description}${defaultStr}\n`;
		}
	}

	return result.trim();
}

export default {
	MCP_TOOLS,
	getToolsByCategory,
	getCategoriesWithCounts,
	getToolByName,
	searchTools,
	getShortDescription,
	formatParametersForDisplay,
};
