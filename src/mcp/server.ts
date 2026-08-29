/**
 * AeroTUI MCP Server
 *
 * Model Context Protocol server for AI agent integration.
 * Exposes aerodynamic analysis tools to AI assistants via Lazy Router pattern.
 *
 * Instead of exposing all 59 tools at once (which overwhelms local LLMs),
 * we expose 3 meta-tools that allow progressive tool discovery:
 *   - browse_tools: Explore available tool categories
 *   - get_tool_schema: Get full schema for a specific tool
 *   - execute_tool: Execute any tool by name
 *
 * Usage:
 *   bun run src/mcp/server.ts
 *   aerotui --mcp
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, type ZodType } from "zod";
import { AEROTUI_VERSION } from "../version";

import {
	detectStall,
	getStallAnalysisSummary,
} from "../analysis/stall-detection";
import { validateAeroResult, validatePolar } from "../analysis/validation";
import {
	XfoilWrapper,
	analyzeInviscid,
	cpToTargetCp,
	designWithMdes,
	designWithQdes,
	generateCLPolarWithXfoil,
	getBoundaryLayerData,
	scaleCpDistribution,
} from "../analysis/xfoil/wrapper";
import {
	createAirfoil,
	exportAirfoilDat,
	generateNACA4,
} from "../core/airfoil";
import { analyzePolar } from "../core/polar";
import { analyze, generatePolar } from "../analysis/router";
import type { Airfoil, EngineType, KulfanParameters, Polar } from "../core/types";
import { DEFAULT_PANEL_PARAMETERS, type PanelParameters } from "../core/types";
import { VaultManager, initVault, getVaultManager } from "../core/vault";
import { VSPService, VSP_TEMP_MODEL_PATH, checkVSPAvailability } from "../integrations/openvsp/service";
import {
	addPart as feaAddPart,
	addStructure as feaAddStructure,
	computeMesh as feaComputeMesh,
	deletePart as feaDeletePart,
	type FeaPartType,
	listGeoms as feaListGeoms,
	listStructures as feaListStructures,
} from "../integrations/openvsp/fea";
import {
	aeroStructuralSolve as feaAeroStructural,
	FEA_MATERIALS,
	safetyFactor as feaSafetyFactor,
	solveCalculix as feaSolve,
} from "../integrations/openvsp/fea-solve";
import { join } from "node:path";
import { homedir } from "node:os";
import { existsSync, mkdirSync } from "node:fs";
// getDataDir honors AEROTUI_HOME — hardcoded homedir() joins made MCP-server
// data (vault, temp) bypass isolation, the same family as the session bug.
// homedir() remains for genuinely home-relative lookups (binary paths etc.).
import { getDataDir, getDefaultVaultDir } from "../core/paths";
import { ensureDatabaseInitialized, getAirfoilDatabaseAsync, searchAirfoilsAsync, type AirfoilEntry } from "../data/airfoil-database";

// =============================================================================
// Tool Definition Types
// =============================================================================

interface ToolParameter {
	name: string;
	type: string;
	description: string;
	required: boolean;
	default?: unknown;
	enum?: string[];
}

interface ToolDefinition {
	name: string;
	summary: string;
	description: string;
	parameters: ToolParameter[];
	schema: ZodType;
	handler: (args: Record<string, unknown>) => Promise<ToolResult>;
}

type ToolResult = {
	content: Array<{ type: "text"; text: string }>;
	isError?: boolean;
};

// =============================================================================
// Server Setup
// =============================================================================

const server = new McpServer({
	name: "aerotui",
	version: AEROTUI_VERSION,
});

// =============================================================================
// Lazy Router Mode
// =============================================================================
// When true, only expose 3 meta-tools for progressive discovery (for local LLMs)
// When false, expose all 59 tools directly (default, for Claude/large models)
// (count is pinned by the MCP catalogue parity test — keep in sync with MCP_TOOLS)
// Set AEROTUI_MCP_LAZY=true to enable lazy mode for local models
const LAZY_ROUTER_MODE = process.env.AEROTUI_MCP_LAZY === "true";

/** L/D that never prints "Infinity"/"NaN": 0 when CD is non-positive or non-finite. */
function safeLD(CL: number, CD: number): number {
	return Number.isFinite(CD) && CD > 0 && Number.isFinite(CL) ? CL / CD : 0;
}

/**
 * Build XFOIL panel parameters from the optional MCP fields (TUI PparOverlay
 * parity). Returns undefined when no panel field is set (so XFOIL uses its
 * default paneling), matching analyze_airfoil/generate_polar without these knobs.
 */
function buildPanelParams(a: {
	panels?: number;
	bunching?: number;
	te_le_ratio?: number;
}): PanelParameters | undefined {
	if (a.panels == null && a.bunching == null && a.te_le_ratio == null) return undefined;
	return {
		...DEFAULT_PANEL_PARAMETERS,
		numPanels: a.panels != null ? Math.round(a.panels) : DEFAULT_PANEL_PARAMETERS.numPanels,
		bunching: a.bunching != null ? a.bunching : DEFAULT_PANEL_PARAMETERS.bunching,
		teLeDensityRatio:
			a.te_le_ratio != null ? a.te_le_ratio : DEFAULT_PANEL_PARAMETERS.teLeDensityRatio,
	};
}

if (LAZY_ROUTER_MODE) {
	console.error("AeroTUI MCP Server: Lazy Router mode (3 meta-tools for local LLMs)");
} else {
	console.error("AeroTUI MCP Server: Standard mode (all 59 tools)");
}

// =============================================================================
// Tool Registry for Lazy Router
// =============================================================================

interface ToolMeta {
	name: string;
	summary: string;
	description: string;
	parameters: string; // JSON schema description
}

const TOOL_REGISTRY: Record<string, ToolMeta[]> = {
	analysis: [
		{ name: "cfd_list_presets", summary: "List CFD validation cases", description: "Canonical airfoil CFD cases with published reference coefficient ranges to run + verify against.", parameters: "(none)" },
		{ name: "cfd_verify", summary: "Verify a CFD result vs reference", description: "Check a CFD result's CL/CD/CM against a validation preset's reference ranges → pass/fail.", parameters: "preset (string id), cl (number), cd (number), cm? (number)" },
		{ name: "cfd_run", summary: "Run a real CFD (OpenFOAM) solve", description: "Run steady-RANS CFD on an airfoil (by name) OR a wing section (componentId + station). Minutes/point; needs OpenFOAM installed. Returns CL, CD, CM, L/D from the solve. This is the first-class 'run CFD' verb — same solver as analyze_airfoil engine='openfoam'.", parameters: "airfoil? (string), componentId? (string), station? (0-1), alpha (number), Re (number), Mach? (number)" },
		{ name: "analyze_airfoil", summary: "Single-point analysis at alpha/Re", description: "Analyze airfoil at a single operating point. Returns CL, CD, CM, L/D. engine='openfoam' runs real CFD. panels/bunching/te_le_ratio set XFOIL paneling.", parameters: "airfoil (string), alpha (number), Re (number), Mach? (number), engine? (auto|neuralfoil|xfoil|analytical|openfoam), panels? (160), bunching? (number), te_le_ratio? (number)" },
		{ name: "generate_polar", summary: "Alpha sweep polar generation", description: "Generate polar (CL vs CD curve) over alpha range. engine='openfoam' runs a CFD sweep (slow). alphas[] gives a custom non-uniform distribution; panels/bunching/te_le_ratio set XFOIL paneling.", parameters: "airfoil (string), Re (number), alpha_start? (-5), alpha_end? (15), alpha_step? (0.5), alphas? (number[]), Mach? (0), Ncrit? (9), engine? (auto|neuralfoil|xfoil|analytical|openfoam), panels? (160), bunching? (number), te_le_ratio? (number)" },
		{ name: "compare_airfoils", summary: "Compare multiple airfoils", description: "Compare performance of multiple airfoils at same conditions.", parameters: "airfoils (string[]), alpha (number), Re (number)" },
		{ name: "analyze_stall", summary: "Stall characteristics analysis", description: "Analyze stall behavior and characteristics.", parameters: "airfoil (string), Re (number), alpha_start? (-2), alpha_end? (20)" },
		{ name: "generate_cl_polar", summary: "CL-sweep polar (CSEQ mode)", description: "Generate polar by sweeping target CL values.", parameters: "airfoil (string), Re (number), cl_start? (0), cl_end? (1.5), cl_step? (0.1)" },
		{ name: "get_cp_distribution", summary: "Pressure coefficient distribution", description: "Get Cp distribution over airfoil surface.", parameters: "airfoil (string), alpha (number), Re (number)" },
		{ name: "get_bl_data", summary: "Boundary layer data", description: "Get boundary layer properties (delta*, theta, Cf, H).", parameters: "airfoil (string), alpha (number), Re (number)" },
		{ name: "hinge_moment", summary: "Flap hinge moment (XFOIL FMOM)", description: "Real viscous flap hinge moment Ch about a hinge x/c (CLI `hmom` parity). Needs XFOIL.", parameters: "airfoil (string), alpha (number), Re (number), hinge? (0.75), deflection? (0), Mach? (0), Ncrit? (9)" },
	],
	geometry: [
		{ name: "generate_naca", summary: "Generate NACA airfoil coordinates", description: "Generate NACA 4-digit airfoil geometry.", parameters: "designation (string, e.g., '2412')" },
		{ name: "export_coordinates", summary: "Export airfoil coordinates", description: "Export airfoil in .dat or JSON format.", parameters: "airfoil (string), format? (dat|json)" },
		{ name: "list_airfoils", summary: "List available airfoils", description: "List all available NACA airfoils.", parameters: "(none)" },
		{ name: "analyze_inviscid", summary: "Inviscid panel analysis", description: "Run inviscid (no boundary layer) analysis.", parameters: "airfoil (string), alpha (number)" },
		{ name: "inverse_design", summary: "Inverse design (MDES/QDES)", description: "Design airfoil to match target Cp distribution.", parameters: "airfoil (string), mode (mdes|qdes), alpha? (5), Re? (1e6)" },
		{ name: "modify_airfoil", summary: "Modify airfoil geometry", description: "Scale thickness/camber, set thickness %, deflect a flap, smooth, or blend two airfoils (CLI tfac/tset/camber/flap/smooth/blend parity). Returns the modified .dat.", parameters: "operation (thickness_scale|thickness_set|camber_scale|flap|smooth|blend), airfoil (string), amount? (number), hinge? (0.75), iterations? (2), airfoil2? (string), weight? (0.5)" },
	],
	batch: [
		{ name: "batch_analyze", summary: "Batch analysis at multiple Re", description: "Run polar sweeps at multiple Reynolds numbers.", parameters: "airfoil (string), alpha_range ({start, end, step}), Re_list (number[])" },
		{ name: "sensitivity_analysis", summary: "Sensitivity to geometry changes", description: "Analyze sensitivity of aero coefficients to geometry parameters.", parameters: "baseline_airfoil (string), alpha (number), Re (number), variables (thickness|camber|camber_pos)[]" },
		{ name: "mach_sweep", summary: "Mach sweep at fixed alpha/Re", description: "Hold alpha + Re, vary Mach — compressibility trend (CLI `machsweep` parity).", parameters: "airfoil (string), alpha (number), Re (number), mach_min? (0), mach_max? (0.6), mach_step? (0.1), engine? (auto|neuralfoil|xfoil|analytical)" },
	],
	vault: [
		{ name: "vault_save_polar", summary: "Save polar to vault", description: "Store polar data for later retrieval.", parameters: "airfoil (string), Re (number), polar (array of {alpha, CL, CD, CM?}), notes? (string)" },
		{ name: "vault_list_polars", summary: "List stored polars", description: "List all polars in the vault.", parameters: "airfoil? (string), limit? (20)" },
		{ name: "vault_get_polar", summary: "Get stored polar", description: "Retrieve a specific polar by ID.", parameters: "id (string)" },
		{ name: "vault_delete_polar", summary: "Delete polar from vault", description: "Remove a polar from storage.", parameters: "id (string)" },
		{ name: "vault_export_polar", summary: "Export polar to file", description: "Export polar as CSV, JSON, or XFOIL format.", parameters: "id (string), format (csv|json|xfoil)" },
	],
	vsp: [
		{ name: "vsp_create_model", summary: "Create OpenVSP model", description: "Create a new empty OpenVSP model.", parameters: "name? (string)" },
		{ name: "vsp_create_demo", summary: "Create a demo aircraft", description: "Build a ready-made demo aircraft (wing + tails + fuselage) from the shared preset library.", parameters: "type (glider|cessna|uav|airliner|flyingwing)" },
		{ name: "vsp_build_wing", summary: "Loft a wing from airfoils", description: "Build a multi-section wing lofted from library airfoils — per-station airfoil + chord, per-segment span/sweep/dihedral/twist.", parameters: "name (string), stations (array of {airfoil,chord,twist?}), segments (array of {span,sweep?,dihedral?})" },
		{ name: "vsp_build_aircraft", summary: "Assemble a full aircraft", description: "Assemble a full airframe (main wing + optional fuselage + H/V tails) into ONE model — ready for vsp_run_vspaero or a section→cfd_run.", parameters: "name? (string), wing ({span,rootChord,tipChord?,sweep?,dihedral?,airfoilFile?}), fuselage? ({length,diameter}), hTail? ({span,rootChord,xLoc}), vTail? ({span,rootChord,xLoc})" },
		{ name: "vsp_add_wing", summary: "Add wing to model", description: "Add a wing with specified geometry.", parameters: "span (number), rootChord (number), tipChord? (number), sweep? (number), dihedral? (number), twist? (number), airfoilFile? (string)" },
		{ name: "vsp_add_fuselage", summary: "Add fuselage to model", description: "Add a fuselage with length and diameter.", parameters: "length (number), diameter (number), name? (string)" },
		{ name: "vsp_save_model", summary: "Save model to .vsp3 file", description: "Save current model to disk.", parameters: "filepath (string)" },
		{ name: "vsp_set_wing_airfoil", summary: "Set wing airfoil profile", description: "Apply airfoil to wing section.", parameters: "wingId (string), airfoil (string), sectionIndex? (number)" },
		{ name: "vsp_export_model", summary: "Export model to CAD format", description: "Export as STL, OBJ, STEP, etc.", parameters: "filepath (string), format (stl|obj|step|iges|dxf|svg)" },
		{ name: "vsp_open_gui", summary: "Open OpenVSP GUI", description: "Launch OpenVSP graphical interface.", parameters: "filepath? (string)" },
		{ name: "vsp_check_status", summary: "Check OpenVSP availability", description: "Check if OpenVSP is installed.", parameters: "(none)" },
		{ name: "vsp_load_model", summary: "Load .vsp3 model file", description: "Load existing OpenVSP model.", parameters: "filepath (string)" },
		{ name: "vsp_list_components", summary: "List model components", description: "List all geometries in model.", parameters: "(none)" },
		{ name: "vsp_extract_airfoil", summary: "Extract airfoil from wing", description: "Get airfoil at spanwise station.", parameters: "componentId (string), station (number 0-1)" },
		{ name: "vsp_run_vspaero", summary: "Run VSPAero analysis", description: "Run aerodynamic analysis on model (full flight conditions).", parameters: "alpha (number|number[]), mach?, beta?, reynoldsNumber?, refArea?, refSpan?, refChord?, analysisType? (panel|vortex_lattice)" },
		{ name: "vsp_fea_list_structures", summary: "List FEA structures", description: "List internal structures (ribs/spars/skin) and their parts on the model.", parameters: "(none)" },
		{ name: "vsp_fea_add_structure", summary: "Add an FEA structure", description: "Create an FEA structure (skin included) on a geometry. Auto-picks the first geom if geomId omitted.", parameters: "geomId? (string), name? (string)" },
		{ name: "vsp_fea_add_part", summary: "Add a rib/spar to a structure", description: "Add an FEA part. Keep spars forward of mid-chord (location ≲0.45) to avoid the mesher's thin-TE crash.", parameters: "type (rib|spar|polyspar|slice|ribarray|fixpoint|dome|trim), location? (0-1), theta? (deg), structIndex? (0), geomId? (string)" },
		{ name: "vsp_fea_delete_part", summary: "Delete an FEA part", description: "Remove a part by id from a structure.", parameters: "partId (string), structIndex? (0), geomId? (string)" },
		{ name: "vsp_fea_mesh", summary: "Mesh an FEA structure", description: "Generate the FEM mesh (STL + CalculiX .inp); returns node/element counts + file paths.", parameters: "structIndex? (0), geomId? (string), baseLen? (number)" },
		{ name: "vsp_fea_solve", summary: "Solve with CalculiX", description: "Cantilever static solve (clamp centreline, lift tips). Returns max von Mises, tip deflection, safety factor.", parameters: "structIndex? (0), geomId? (string), load? (N, default 2000), material? (name)" },
		{ name: "vsp_fea_list_materials", summary: "List FEA materials", description: "List the structural material library (E, ν, ρ, yield).", parameters: "(none)" },
		{ name: "vsp_fea_aerostructural", summary: "Aero-structural sizing wizard", description: "Size the wing structure for a flight load (n·W): mesh, solve, report stress/deflection/safety-factor + PASS/FAIL vs target.", parameters: "weightKg (number) | weightN (number), loadFactor? (2.5), material? (name), targetSF? (1.5), structIndex? (0), geomId? (string)" },
	],
	advanced: [
		{ name: "optimize_airfoil", summary: "GA optimize airfoil geometry", description: "Evolve an airfoil for an objective (max L/D, min drag, max CL, max L/D range). Design-tab optimizer parity. Returns best variables, fitness, improvement ratio + optimized .dat.", parameters: "airfoil (string), preset? (cruise-efficiency|low-speed-climb|min-drag|glider), objective? (maximize_ld|minimize_drag|maximize_cl|maximize_ld_range), targetCL? (number), Re? (number), Mach? (number), generations? (number), population? (number)" },
		{ name: "export_figures", summary: "Export the 4 headline polar figures", description: "Generate a polar and write the four headline figures (CL-α, drag polar, L/D-α, CM-α) as PNG or SVG. Figure Studio parity.", parameters: "airfoil (string), Re (number), format? (png|svg), alpha_start? (-5), alpha_end? (15), alpha_step? (0.5), engine? (auto|neuralfoil|xfoil|analytical), dir? (string)" },
		{ name: "design_list_snapshots", summary: "List design snapshots", description: "List the git-backed design snapshots (Design-tab history parity): id, name, savedAt, stored result, note, parentId.", parameters: "(none)" },
		{ name: "design_save_snapshot", summary: "Save a design snapshot", description: "Snapshot an airfoil's geometry + analysis to the git-backed store.", parameters: "airfoil (string), alpha? (5), Re? (1e6), note? (string), engine? (auto|neuralfoil|xfoil|analytical)" },
		{ name: "design_restore_snapshot", summary: "Restore a design snapshot", description: "Restore a snapshot's geometry; returns name, point count, and .dat.", parameters: "id (string)" },
		{ name: "design_compare_snapshots", summary: "Compare two design snapshots", description: "Geometry (t/c, camber, TE) + stored-result deltas between two snapshots (Design Compare parity).", parameters: "idA (string), idB (string)" },
		{ name: "env_doctor", summary: "Dependency / environment check", description: "Report which analysis backends are installed (XFOIL, NeuralFoil, OpenVSP, OpenFOAM, …) — CLI `doctor` parity. Check before choosing an engine.", parameters: "(none)" },
		{ name: "neuralfoil_status", summary: "Is the NeuralFoil ML engine available?", description: "Whether the real NeuralFoil ML bridge is installed (vs the analytical fallback).", parameters: "(none)" },
		{ name: "get_config", summary: "Resolved AeroTUI config", description: "The resolved configuration (built-in defaults < config.toml): engine, analysis defaults, autoEngine, figure defaults.", parameters: "(none)" },
		{ name: "learn_list_modules", summary: "List Learn curriculum modules", description: "Outline of the in-app aerospace course (modules + sections, theory + tool manuals).", parameters: "(none)" },
		{ name: "learn_get_section", summary: "Get a Learn section's content", description: "A single Learn section's structured content blocks by id.", parameters: "section (string id)" },
	],
};

// Helper to find tool by name
function findToolInRegistry(toolName: string): { category: string; tool: ToolMeta } | null {
	for (const [category, tools] of Object.entries(TOOL_REGISTRY)) {
		const tool = tools.find(t => t.name === toolName);
		if (tool) return { category, tool };
	}
	return null;
}

// =============================================================================
// Meta-Tools (Lazy Router Pattern)
// =============================================================================

if (LAZY_ROUTER_MODE) {
	// META-TOOL 1: Browse available tools
	server.registerTool(
		"browse_tools",
		{
			description: "List available AeroTUI tool categories and tools",
			inputSchema: {
				category: z.string().optional().describe("Category to browse: analysis, geometry, vsp, batch, vault. Omit for overview."),
			},
		},
		async ({ category }) => {
			if (!category) {
				// Return category overview
				const overview = Object.entries(TOOL_REGISTRY).map(([cat, tools]) => ({
					category: cat,
					tool_count: tools.length,
					tools: tools.map(t => t.name),
				}));
				return {
					content: [{
						type: "text",
						text: JSON.stringify({
							message: "AeroTUI Tool Categories. Use browse_tools with a category for details, or get_tool_schema for full parameters.",
							categories: overview,
							total_tools: Object.values(TOOL_REGISTRY).flat().length,
						}, null, 2),
					}],
				};
			}

			// Return tools in category with summaries
			const tools = TOOL_REGISTRY[category];
			if (!tools) {
				return {
					content: [{ type: "text", text: `Unknown category: ${category}. Valid: ${Object.keys(TOOL_REGISTRY).join(", ")}` }],
					isError: true,
				};
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						category,
						tools: tools.map(t => ({
							name: t.name,
							summary: t.summary,
							description: t.description,
						})),
						hint: "Use get_tool_schema(tool_name) for full parameters, then execute_tool(tool_name, arguments) to run.",
					}, null, 2),
				}],
			};
		},
	);

	// META-TOOL 2: Get full schema for a specific tool
	server.registerTool(
		"get_tool_schema",
		{
			description: "Get full parameter schema for a specific tool",
			inputSchema: {
				tool_name: z.string().describe("Tool name (e.g., 'analyze_airfoil', 'vsp_add_wing')"),
			},
		},
		async ({ tool_name }) => {
			const found = findToolInRegistry(tool_name);
			if (!found) {
				const allTools = Object.values(TOOL_REGISTRY).flat().map(t => t.name);
				return {
					content: [{
						type: "text",
						text: `Tool not found: ${tool_name}\n\nAvailable tools:\n${allTools.join("\n")}`,
					}],
					isError: true,
				};
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						tool: found.tool.name,
						category: found.category,
						summary: found.tool.summary,
						description: found.tool.description,
						parameters: found.tool.parameters,
						usage: `execute_tool({ tool_name: "${found.tool.name}", arguments: { ... } })`,
					}, null, 2),
				}],
			};
		},
	);

	// META-TOOL 3: Execute any tool
	server.registerTool(
		"execute_tool",
		{
			description: "Execute an AeroTUI tool by name with arguments",
			inputSchema: {
				tool_name: z.string().describe("Tool to execute"),
				arguments: z.record(z.any()).describe("Tool arguments as JSON object"),
			},
		},
		async ({ tool_name, arguments: args }) => {
			const found = findToolInRegistry(tool_name);
			if (!found) {
				return {
					content: [{ type: "text", text: `Tool not found: ${tool_name}. Use browse_tools() to see available tools.` }],
					isError: true,
				};
			}

			// Normalize arguments - local models sometimes send malformed nested objects.
			// Known patterns from local models:
			// 1. {"name":{"name":"value"}} - key repeated inside
			// 2. {"name":{"value":"value"}} - "value" key
			// 3. {"name":{"type":"string","value":"value"}} - schema-like
			// 4. {"name":{"ClarkY Test Wing":"ClarkY Test Wing"}} - value as both key and value
			// 5. {"span":{"8":"8"}} - number as string, key=value pair
			// We need to unwrap these to just {"name":"value"} or {"span":8}
			// Recursively unwrap the malformed wrappers local models emit. RECURSION is
			// the fix: the old pass only touched top-level scalars, so arrays-of-objects
			// (vsp_build_wing stations/segments, batch Re_list) and double-nested values
			// ({"alpha":{"alpha":{"value":5}}}) reached the real handlers malformed.
			const normalizeValue = (key: string, val: unknown): unknown => {
				if (Array.isArray(val)) return val.map((v, i) => normalizeValue(String(i), v));
				if (!val || typeof val !== "object") return val;
				const obj = val as Record<string, unknown>;
				const objKeys = Object.keys(obj);
				// {value:X} / {type,value:X}
				if ("value" in obj) return normalizeValue(key, obj.value);
				// {name:{name:X}}
				if (key in obj && objKeys.length === 1) return normalizeValue(key, obj[key]);
				if ("default" in obj && objKeys.length === 1) return normalizeValue(key, obj.default);
				if (objKeys.length === 1) {
					const innerKey = objKeys[0];
					const innerVal = obj[innerKey];
					if (innerVal === true || innerVal === false) {
						const numVal = Number(innerKey);
						return !Number.isNaN(numVal) ? numVal : innerKey;
					}
					if (innerKey === innerVal || innerKey === String(innerVal)) {
						const numVal = Number(innerKey);
						return !Number.isNaN(numVal) ? numVal : innerKey;
					}
					const numVal = Number(innerVal);
					return typeof innerVal === "string" && !Number.isNaN(numVal) ? numVal : normalizeValue(key, innerVal);
				}
				// A genuine object (e.g. a wing spec) — normalize each field.
				const out: Record<string, unknown> = {};
				for (const [k, v] of Object.entries(obj)) out[k] = normalizeValue(k, v);
				return out;
			};
			const normalizedArgs: Record<string, unknown> = {};
			for (const [key, val] of Object.entries(args || {})) {
				normalizedArgs[key] = normalizeValue(key, val);
			}

			// Log normalization for debugging
			console.error(`[execute_tool] ${tool_name}`);
			console.error(`  Raw args: ${JSON.stringify(args)}`);
			console.error(`  Normalized: ${JSON.stringify(normalizedArgs)}`);

			// Dispatch to the actual handler
			try {
				const registration = TOOL_HANDLERS[tool_name];
				if (!registration) {
					return {
						content: [{ type: "text", text: `Handler not implemented for: ${tool_name}` }],
						isError: true,
					};
				}
				const parsedArgs = registration.schema.parse(normalizedArgs);
				return await registration.handler(parsedArgs);
			} catch (error) {
				return {
					content: [{ type: "text", text: `Error executing ${tool_name}: ${error}` }],
					isError: true,
				};
			}
		},
	);
}

// =============================================================================
// Tool Handlers Map (used by execute_tool dispatcher)
// =============================================================================

type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;
interface ToolRegistration {
	schema: z.ZodType<Record<string, unknown>>;
	handler: ToolHandler;
}
const TOOL_HANDLERS: Record<string, ToolRegistration> = {};

// Helper to register a tool: stores the handler for the lazy router AND
// registers with the server in legacy mode. EVERY tool must go through this —
// a raw `server.tool(...)` call registers in both modes but never lands in
// TOOL_HANDLERS, so the lazy router's execute_tool reports "Tool not found"
// for a tool browse_tools just advertised (28 tools shipped that way).
// Generic over the zod shape so handlers keep their inferred arg types.
function registerTool<S extends Record<string, ZodType>>(
	name: string,
	schema: S,
	handler: (args: { [K in keyof S]: z.infer<S[K]> }) => Promise<ToolResult>,
) {
	TOOL_HANDLERS[name] = {
		schema: z.object(schema) as z.ZodType<Record<string, unknown>>,
		handler: handler as unknown as ToolHandler,
	};

	// Only register with server in legacy mode. The SDK's overloads don't
	// accept a generic shape parameter directly — erase to the concrete
	// record type it expects; runtime behaviour is identical.
	if (!LAZY_ROUTER_MODE) {
		server.tool(
			name,
			schema as Record<string, ZodType>,
			async (args: unknown) => handler(args as never),
		);
	}
}

// =============================================================================
// Analysis Tools
// =============================================================================

// Analyze airfoil at a single point
registerTool(
	"analyze_airfoil",
	{
		airfoil: z.string().describe('NACA designation (e.g., "NACA 2412") or airfoil name'),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
		xtr_top: z.number().optional().describe("Force upper transition location (0-1)"),
		xtr_bot: z.number().optional().describe("Force lower transition location (0-1)"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical", "openfoam"]).optional().describe('Analysis engine. "openfoam" runs a real steady-RANS CFD solve (minutes/point, needs OpenFOAM installed).'),
		fallback: z.boolean().optional().describe("Enable NeuralFoil fallback on XFOIL failure"),
		validate: z.boolean().optional().describe("Validate results for physical plausibility"),
		panels: z.number().optional().describe("XFOIL panel count (PPAR N, default 160)"),
		bunching: z.number().optional().describe("XFOIL panel bunching (PPAR P; 1=uniform, >1=denser at LE/TE)"),
		te_le_ratio: z.number().optional().describe("XFOIL TE/LE panel density ratio (PPAR T)"),
		output_format: z.enum(["text", "json", "both"]).optional().describe("Output format"),
	},
	async (args) => {
		const { airfoil, alpha, Re, Mach = 0, Ncrit = 9, xtr_top, xtr_bot, engine = "auto", fallback = false, validate = false, panels, bunching, te_le_ratio, output_format = "both" } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const result = await analyze(
				airfoilObj,
				{ alpha: alpha as number, Re: Re as number, Mach: Mach as number, Ncrit: Ncrit as number, xtrTop: xtr_top as number | undefined, xtrBot: xtr_bot as number | undefined },
				{
					engine: engine as EngineType,
					fallbackToNeuralFoil: fallback as boolean,
					panelParams: buildPanelParams({
						panels: panels as number | undefined,
						bunching: bunching as number | undefined,
						te_le_ratio: te_le_ratio as number | undefined,
					}),
				},
			);

			let validationWarnings: string[] = [];
			if (validate) {
				const validation = validateAeroResult(result);
				if (!validation.valid) validationWarnings = validation.warnings;
			}

			const structuredResult = {
				airfoil: airfoilObj.name,
				conditions: { alpha, Re, Mach, Ncrit, engine: result.source },
				results: { CL: result.CL, CD: result.CD, CM: result.CM, LD: result.CD ? safeLD(result.CL, result.CD) : null },
				transition: { top_xtr: result.Top_Xtr, bot_xtr: result.Bot_Xtr },
				confidence: result.analysis_confidence,
				validation: validationWarnings.length > 0 ? validationWarnings : undefined,
			};

			const text = `Analysis: ${airfoil} | α=${alpha}° Re=${(Re as number).toExponential(2)} | CL=${result.CL.toFixed(4)} CD=${result.CD.toFixed(5)} L/D=${(safeLD(result.CL, result.CD)).toFixed(1)}`;

			if (output_format === "json") return { content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }] };
			if (output_format === "text") return { content: [{ type: "text", text }] };
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify(structuredResult, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
		}
	},
);

// Generate polar (alpha sweep)
registerTool(
	"generate_polar",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha_start: z.number().default(-5).describe("Starting angle of attack"),
		alpha_end: z.number().default(15).describe("Ending angle of attack"),
		alpha_step: z.number().default(0.5).describe("Angle of attack step"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical", "openfoam"]).optional().describe('Analysis engine (default: auto). "openfoam" runs steady-RANS CFD at each alpha (slow; needs OpenFOAM).'),
		alphas: z.array(z.number()).optional().describe("Explicit non-uniform alpha list (overrides alpha_start/end/step — concentrate points near stall). TUI point-distribution parity."),
		panels: z.number().optional().describe("XFOIL panel count (PPAR N, default 160)"),
		bunching: z.number().optional().describe("XFOIL panel bunching (PPAR P; 1=uniform, >1=denser at LE/TE)"),
		te_le_ratio: z.number().optional().describe("XFOIL TE/LE panel density ratio (PPAR T)"),
		output_format: z
			.enum(["text", "json", "both"])
			.optional()
			.describe("Output format: text (human-readable), json (structured), or both"),
	},
	async (args) => {
		const {
			airfoil,
			alpha_start = -5,
			alpha_end = 15,
			alpha_step = 0.5,
			Re,
			Mach = 0,
			Ncrit = 9,
			engine = "auto",
			alphas,
			panels,
			bunching,
			te_le_ratio,
			output_format = "both",
		} = args as Record<string, unknown>;

		const airfoilName = String(airfoil);
		const alphaStartNum = Number(alpha_start);
		const alphaEndNum = Number(alpha_end);
		const alphaStepNum = Number(alpha_step);
		const reNum = Number(Re);

		if (
			!Number.isFinite(alphaStartNum)
			|| !Number.isFinite(alphaEndNum)
			|| !Number.isFinite(alphaStepNum)
			|| !Number.isFinite(reNum)
		) {
			return {
				content: [{ type: "text", text: "Error: alpha_start, alpha_end, alpha_step, and Re must be finite numbers" }],
				isError: true,
			};
		}

		try {
			const airfoilObj = createAirfoil(airfoilName);

			// Thread the full config — this tool used to drop engine/Mach/Ncrit,
			// so MCP agents could never request an XFOIL (or Mach≠0) polar. Now also
			// carries a custom alpha list + panel params (TUI point-dist/PPAR parity).
			const customAlphas = Array.isArray(alphas)
				? (alphas as unknown[]).map(Number).filter((n) => Number.isFinite(n))
				: undefined;
			const polar = await generatePolar(
				airfoilObj,
				{ start: alphaStartNum, end: alphaEndNum, step: alphaStepNum },
				reNum,
				{
					engine: engine as EngineType,
					Mach: Number(Mach),
					Ncrit: Number(Ncrit),
					alphas: customAlphas && customAlphas.length > 0 ? customAlphas : undefined,
					panelParams: buildPanelParams({
						panels: panels as number | undefined,
						bunching: bunching as number | undefined,
						te_le_ratio: te_le_ratio as number | undefined,
					}),
				},
			);

			// Analyze polar
			const chars = analyzePolar(polar);

			// Structured output
			const structuredResult = {
				airfoil: airfoilObj.name,
				conditions: {
					Re: reNum,
					Mach: polar.Mach,
					Ncrit: polar.Ncrit,
					alpha_range: { start: alphaStartNum, end: alphaEndNum, step: alphaStepNum },
				},
				points: polar.points.map((p) => ({
					alpha: p.alpha,
					CL: p.CL,
					CD: p.CD,
					CM: p.CM,
					LD: safeLD(p.CL, p.CD),
				})),
				characteristics: {
					CL_max: chars.CL_max,
					alpha_CLmax: chars.alpha_CLmax,
					LD_max: chars.LD_max,
					alpha_LDmax: chars.alpha_LDmax,
					alpha_0: chars.alpha_0,
					CL_alpha: chars.CL_alpha,
					CD_min: chars.CD_min,
					CM_0: chars.CM_0,
				},
				source: polar.source,
			};

			// Format table
			let table = "α[°]     CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const point of polar.points) {
				const ld = safeLD(point.CL, point.CD);
				table += `${point.alpha.toFixed(1).padStart(5)}  ${point.CL.toFixed(4).padStart(7)}  ${point.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${point.CM.toFixed(4).padStart(7)}\n`;
			}

			const text = `
Polar for ${airfoilName} at Re = ${reNum.toExponential(2)}
${"═".repeat(50)}

${table}

Key Characteristics:
  CL_max = ${chars.CL_max.toFixed(3)} at α = ${chars.alpha_CLmax.toFixed(1)}°
  (L/D)_max = ${chars.LD_max.toFixed(1)} at α = ${chars.alpha_LDmax.toFixed(1)}°
  α_0 (zero-lift) = ${chars.alpha_0.toFixed(2)}°
  CL_α = ${chars.CL_alpha.toFixed(3)} per degree
  CD_min = ${chars.CD_min.toFixed(5)}
`.trim();

			// Return based on output format
			if (output_format === "json") {
				return {
					content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }],
				};
			} else if (output_format === "text") {
				return {
					content: [{ type: "text", text }],
				};
			} else {
				return {
					content: [
						{ type: "text", text },
						{ type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(structuredResult, null, 2)}` },
					],
				};
			}
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// VSP Service (shared between lazy and legacy mode)
// =============================================================================
const vspService = new VSPService();

// =============================================================================
// Tool registration — TOP LEVEL, both modes.
// registerTool gates the server.tool() call internally; the handlers must
// ALWAYS land in TOOL_HANDLERS or the lazy router's execute_tool reports
// "Tool not found" for every tool browse_tools just advertised. This block
// was wrapped in `if (!LAZY_ROUTER_MODE)` — 26 tools were invisible to the
// lazy router (the FEA tools below were already moved out for this exact
// reason; the rest never were).
// =============================================================================

// Compare multiple airfoils
registerTool(
	"compare_airfoils",
	{
		airfoils: z.array(z.string()).min(1).describe("List of airfoil names to compare"),
		alpha: z.number().default(5).describe("Angle of attack for comparison"),
		Re: z.number().describe("Reynolds number"),
		output_format: z
			.enum(["text", "json", "both"])
			.optional()
			.describe("Output format: text (human-readable), json (structured), or both"),
	},
	async ({ airfoils, alpha, Re, output_format = "both" }) => {
		try {
			const results = [];
			const failed: string[] = [];

			for (const name of airfoils) {
				// One bad airfoil must not fail the whole comparison — skip + record it.
				try {
					const airfoil = createAirfoil(name);
					const result = await analyze(airfoil, { alpha, Re });
					results.push({ name, ...result });
				} catch {
					failed.push(name);
				}
			}
			if (results.length === 0) {
				return {
					content: [{ type: "text", text: `No airfoils could be analyzed: ${failed.join(", ")}` }],
					isError: true,
				};
			}
			// L/D, guarding CD=0 (inviscid / degenerate) so it never becomes Infinity.
			// Number.isFinite + >0, NOT `!== 0` — a NaN CD passes `!== 0` and poisons the sort.
			const ld = (r: { CL: number; CD: number }): number =>
				Number.isFinite(r.CD) && r.CD > 0 && Number.isFinite(r.CL) ? r.CL / r.CD : 0;

			// Sort by L/D
			results.sort((a, b) => ld(b) - ld(a));

			// Structured output
			const structuredResult = {
				conditions: { alpha, Re },
				results: results.map((r) => ({
					airfoil: r.name,
					CL: r.CL,
					CD: r.CD,
					CM: r.CM,
					LD: ld(r),
				})),
				ranking: {
					best_LD: { airfoil: results[0].name, LD: ld(results[0]) },
					best_CL: results.reduce((a, b) => (a.CL > b.CL ? a : b)).name,
					lowest_CD: results.reduce((a, b) => (a.CD < b.CD ? a : b)).name,
				},
			};

			let table = "Airfoil        CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results) {
				const ldv = ld(r);
				table += `${r.name.padEnd(14)} ${r.CL.toFixed(4).padStart(7)}  ${r.CD.toFixed(5).padStart(8)}  ${ldv.toFixed(1).padStart(7)}  ${r.CM.toFixed(4).padStart(7)}\n`;
			}

			const text = `
Airfoil Comparison at α = ${alpha}°, Re = ${Re.toExponential(2)}
${"═".repeat(55)}

${table}

Best L/D: ${results[0].name} with L/D = ${ld(results[0]).toFixed(1)}
`.trim();

			// Return based on output format
			if (output_format === "json") {
				return {
					content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }],
				};
			} else if (output_format === "text") {
				return {
					content: [{ type: "text", text }],
				};
			} else {
				return {
					content: [
						{ type: "text", text },
						{ type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(structuredResult, null, 2)}` },
					],
				};
			}
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// Geometry Tools
// =============================================================================

// Generate NACA airfoil
registerTool(
	"generate_naca",
	{
		designation: z.string().describe('NACA designation (e.g., "2412", "0012")'),
	},
	async ({ designation }) => {
		try {
			const digits = designation.replace(/\D/g, "");
			const airfoil = generateNACA4(digits);

			const text = `
Generated NACA ${digits}
${"═".repeat(30)}

Name: ${airfoil.name}
Source: ${airfoil.source}

Geometry:
  Max thickness: ${((airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
  Max camber: ${((airfoil.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%
  Camber location: ${((airfoil.metadata?.maxCamberLocation ?? 0) * 100).toFixed(0)}%

Kulfan Parameters:
  Upper weights: [${airfoil.kulfan?.upper_weights.map((w) => w.toFixed(3)).join(", ")}]
  Lower weights: [${airfoil.kulfan?.lower_weights.map((w) => w.toFixed(3)).join(", ")}]
  TE thickness: ${(airfoil.kulfan?.TE_thickness ?? 0).toFixed(4)}

Coordinates: ${airfoil.coordinates?.x.length ?? 0} points
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// Export airfoil coordinates
registerTool(
	"export_coordinates",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		format: z.enum(["dat", "json"]).default("dat").describe("Export format"),
	},
	async ({ airfoil, format }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);

			if (format === "dat") {
				const dat = exportAirfoilDat(airfoilObj);
				return {
					content: [{ type: "text", text: dat }],
				};
			} else {
				const json = JSON.stringify(
					{
						name: airfoilObj.name,
						coordinates: airfoilObj.coordinates,
						kulfan: airfoilObj.kulfan,
					},
					null,
					2,
				);
				return {
					content: [{ type: "text", text: json }],
				};
			}
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// List available airfoils (queries real UIUC database)
registerTool(
	"list_airfoils",
	{
		query: z.string().optional().describe("Search query to filter airfoils"),
		category: z.string().optional().describe("Filter by category (e.g., symmetric, general-aviation, laminar)"),
		limit: z.number().optional().describe("Max results (default: 50)"),
	},
	async ({ query, category, limit = 50 }) => {
		// A negative/zero/NaN limit reached `slice(0, limit)` (negative → drop-from-end)
		// and searchAirfoils's limit (negative → unlimited). Clamp to a sane positive
		// count (pass-9 #7).
		const lim = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 5000) : 50;
		try {
			await ensureDatabaseInitialized();

			let entries: AirfoilEntry[];
			if (query) {
				entries = await searchAirfoilsAsync(query, { limit: lim });
			} else {
				const { getAirfoilDatabaseAsync: getAll } = await import("../data/airfoil-database");
				entries = await getAll();
			}

			// Filter by category if specified
			if (category) {
				const lowerCat = category.toLowerCase();
				entries = entries.filter(e => e.category.toLowerCase() === lowerCat);
			}

			// Apply limit
			entries = entries.slice(0, lim);

			const results = entries.map(e => ({
				name: e.name,
				source: e.source,
				category: e.category,
				thickness: e.metadata?.maxThickness != null ? `${(e.metadata.maxThickness * 100).toFixed(1)}%` : undefined,
				camber: e.metadata?.maxCamber != null ? `${(e.metadata.maxCamber * 100).toFixed(1)}%` : undefined,
			}));

			const text = results.length > 0
				? `Available Airfoils (${results.length} results):\n${results.map(a => `  - ${a.name} [${a.category}] t=${a.thickness || "?"} c=${a.camber || "?"}`).join("\n")}`
				: "No airfoils found matching the query.";

			return {
				content: [
					{ type: "text", text },
					{ type: "text", text: JSON.stringify({ count: results.length, airfoils: results }, null, 2) },
				],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error listing airfoils: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// Advanced Analysis Tools
// =============================================================================

// Get Cp distribution
registerTool(
	"get_cp_distribution",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
	},
	async ({ airfoil, alpha, Re, Mach = 0, Ncrit = 9 }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);
			const xfoil = new XfoilWrapper();

			// analyze()'s result never carries a Cp distribution — fetch it explicitly
			// (this handler was the sibling missed when the CLI + TUI were fixed).
			const cp = await xfoil.getCpDistribution(airfoilObj, alpha, Re, {
				Mach,
				Ncrit,
			});
			// Also run the point analysis for CL/CD/CM — agents relied on these in the
			// output, so keep reporting them alongside the CPmin/Mcrit.
			const coeffs = await xfoil.analyze(airfoilObj, { alpha, Re, Mach, Ncrit });

			if (!cp.x.length) {
				return {
					content: [
						{ type: "text", text: "Error: Cp distribution not available" },
					],
					isError: true,
				};
			}

			// Format upper surface
			let upperTable = "x/c       Cp\n";
			for (let i = 0; i < Math.min(cp.x.length, 20); i++) {
				upperTable += `${cp.x[i].toFixed(4).padStart(6)}  ${cp.cpUpper[i].toFixed(4).padStart(7)}\n`;
			}
			if (cp.x.length > 20) upperTable += "...\n";

			// Format lower surface
			let lowerTable = "x/c       Cp\n";
			for (let i = 0; i < Math.min(cp.x.length, 20); i++) {
				lowerTable += `${cp.x[i].toFixed(4).padStart(6)}  ${cp.cpLower[i].toFixed(4).padStart(7)}\n`;
			}
			if (cp.x.length > 20) lowerTable += "...\n";

			const text = `
Cp Distribution for ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${alpha}°, Re = ${Re.toExponential(2)}, Mach = ${Mach}

Upper Surface (${cp.x.length} points):
${upperTable}
Lower Surface (${cp.x.length} points):
${lowerTable}
Aerodynamic Results:
  CL = ${coeffs.CL.toFixed(4)}
  CD = ${coeffs.CD.toFixed(5)}
  CM = ${coeffs.CM.toFixed(4)}
Suction peak (CPmin) = ${cp.CPmin?.toFixed(4) ?? "n/a"}${cp.Mcrit != null ? `  ·  critical Mach = ${cp.Mcrit.toFixed(3)}` : ""}
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// Get boundary layer data
registerTool(
	"get_bl_data",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
	},
	async ({ airfoil, alpha, Re, Mach = 0, Ncrit = 9 }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);

			const blData = await getBoundaryLayerData(airfoilObj, alpha, Re, {
				Mach,
				Ncrit,
			});

			// Format BL table
			const formatSurface = (points: typeof blData.upper, name: string) => {
				let table = `${name} Surface (${points.length} points):\n`;
				table += "  x/c      δ*[×10⁻³c] θ[×10⁻³c]  Cf        H\n";
				for (const p of points.slice(0, 10)) {
					table += `  ${p.x.toFixed(4).padStart(6)}  ${(p.deltaStar * 1000).toFixed(3).padStart(8)}  ${(p.theta * 1000).toFixed(4).padStart(8)}  ${p.Cf.toFixed(5).padStart(8)}  ${p.H.toFixed(2).padStart(6)}\n`;
				}
				if (points.length > 10) table += "  ...\n";
				return table;
			};

			const text = `
Boundary Layer Data for ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${alpha}°, Re = ${Re.toExponential(2)}

${formatSurface(blData.upper, "Upper")}
${formatSurface(blData.lower, "Lower")}

Separation:
  Upper: ${blData.separation.upperSeparation ? `x/c = ${blData.separation.upperSeparation.toFixed(3)}` : "None"}
  Lower: ${blData.separation.lowerSeparation ? `x/c = ${blData.separation.lowerSeparation.toFixed(3)}` : "None"}
  Stagnation: x/c = ${blData.stagnationPoint?.toFixed(4) || "N/A"}
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// Inverse design
registerTool(
	"inverse_design",
	{
		airfoil: z.string().describe("Baseline airfoil for inverse design"),
		mode: z
			.enum(["mdes", "qdes"])
			.describe("Design mode: mdes (full inverse) or qdes (mixed inverse)"),
		alpha: z
			.number()
			.optional()
			.describe("Design angle of attack (default: 5)"),
		Re: z
			.number()
			.optional()
			.describe("Reynolds number for baseline Cp (default: 1e6)"),
		cp_scale: z
			.number()
			.optional()
			.describe("Scale factor for target Cp (default: 1.0)"),
	},
	async ({ airfoil, mode, alpha = 5, Re = 1e6, cp_scale = 1.0 }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);

			// Get baseline Cp
			const xfoil = new XfoilWrapper();
			// analyze() never carried Cp — fetch the baseline distribution explicitly.
			const baselineCp = await xfoil.getCpDistribution(airfoilObj, alpha, Re);

			if (!baselineCp.x.length) {
				return {
					content: [{ type: "text", text: "Error: Could not get baseline Cp" }],
					isError: true,
				};
			}

			// Create target Cp (optionally scaled)
			const baseCp = cpToTargetCp(baselineCp);
			const targetCp =
				cp_scale !== 1.0 ? scaleCpDistribution(baseCp, cp_scale) : baseCp;

			// Run design
			const result =
				mode === "mdes"
					? await designWithMdes(airfoilObj, targetCp, Re)
					: await designWithQdes(airfoilObj, targetCp, Re);

			const text = `
Inverse Design Result: ${mode.toUpperCase()}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Baseline: ${airfoil}
Design alpha: ${alpha}°, Re = ${Re.toExponential(2)}
Cp scale: ${cp_scale}

Result:
  Converged: ${result.converged ? "Yes" : "No"}
  Iterations: ${result.iterations}
  RMS Error: ${result.rmsError.toFixed(6)}

New Airfoil: ${result.airfoil.name}
  Points: ${result.airfoil.coordinates?.x.length || 0}
${result.note ? `\n⚠ ${result.note}` : ""}
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// Inviscid analysis
registerTool(
	"analyze_inviscid",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack in degrees"),
	},
	async ({ airfoil, alpha }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);
			const result = await analyzeInviscid(airfoilObj, alpha);

			const text = `
Inviscid Analysis: ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${alpha}° (no boundary layer)

Results:
  CL = ${result.CL.toFixed(4)}
  CM = ${result.CM.toFixed(4)}

Note: No CD (requires viscous boundary layer)
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// Stall analysis
registerTool(
	"analyze_stall",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		Re: z.number().describe("Reynolds number"),
		alpha_start: z
			.number()
			.optional()
			.describe("Starting alpha for polar (default: -2)"),
		alpha_end: z
			.number()
			.optional()
			.describe("Ending alpha for polar (default: 20)"),
	},
	async ({ airfoil, Re, alpha_start = -2, alpha_end = 20 }) => {
		if (alpha_end <= alpha_start) {
			return {
				content: [{ type: "text", text: `Error: alpha_end (${alpha_end}) must be greater than alpha_start (${alpha_start}).` }],
				isError: true,
			};
		}
		try {
			const airfoilObj = createAirfoil(airfoil);

			// Generate polar for stall analysis
			const polar = await generatePolar(
				airfoilObj,
				{ start: alpha_start, end: alpha_end, step: 0.5 },
				Re,
			);

			const stall = detectStall(polar);
			const summary = getStallAnalysisSummary(polar);

			const text = `
${summary}
${
	stall
		? `
Stall Details:
  Type: ${stall.stallType}
  Severity: ${stall.severity}
  Alpha: ${stall.stallAlpha.toFixed(1)}°
  CL at stall: ${stall.stallCL.toFixed(3)}
  CL_max (prior): ${stall.clMaxPrior.toFixed(3)}
`
		: "No stall detected in range."
}
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// CL-sweep polar (CSEQ mode)
registerTool(
	"generate_cl_polar",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		Re: z.number().describe("Reynolds number"),
		cl_start: z.number().optional().describe("Starting CL (default: 0)"),
		cl_end: z.number().optional().describe("Ending CL (default: 1.5)"),
		cl_step: z.number().optional().describe("CL step (default: 0.1)"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
	},
	async ({
		airfoil,
		Re,
		cl_start = 0,
		cl_end = 1.5,
		cl_step = 0.1,
		Mach = 0,
	}) => {
		if (!(Math.abs(cl_step) > 0)) {
			return { content: [{ type: "text", text: "Error: cl_step must be non-zero." }], isError: true };
		}
		if (cl_end === cl_start) {
			return { content: [{ type: "text", text: "Error: cl_end must differ from cl_start." }], isError: true };
		}
		try {
			const airfoilObj = createAirfoil(airfoil);

			const result = await generateCLPolarWithXfoil(
				airfoilObj,
				{ start: cl_start, end: cl_end, step: cl_step },
				Re,
				{ Mach },
			);

			let table = "CL       α[°]     CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const p of result.points) {
				const ld = safeLD(p.CL, p.CD);
				table += `${p.CL.toFixed(4).padStart(7)}  ${p.alpha.toFixed(2).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}\n`;
			}

			const text = `
CL-Sweep Polar for ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Re = ${Re.toExponential(2)}, Mach = ${Mach}
CL range: ${cl_start} to ${cl_end} (step ${cl_step})

${table}
Converged: ${result.converged ? "Yes" : "No"} (${result.convergenceStats?.convergedCount || 0}/${result.convergenceStats?.totalPoints || 0} points)
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// Batch Analysis Tool
// =============================================================================

registerTool(
	"batch_analyze",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha_range: z.object({
			start: z.number().describe("Start angle of attack"),
			end: z.number().describe("End angle of attack"),
			step: z.number().describe("Step size"),
		}).describe("Alpha range for sweep"),
		Re_list: z.array(z.number()).describe("List of Reynolds numbers to analyze"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical", "openfoam"]).optional().describe("Analysis engine (same set as analyze_airfoil/generate_polar)"),
	},
	async ({ airfoil, alpha_range, Re_list, Mach = 0, engine = "auto" }) => {
		if (!(Math.abs(alpha_range.step) > 0)) {
			return { content: [{ type: "text", text: "Error: alpha_range.step must be non-zero." }], isError: true };
		}
		if (alpha_range.end <= alpha_range.start) {
			return { content: [{ type: "text", text: `Error: alpha_range.end (${alpha_range.end}) must be greater than start (${alpha_range.start}).` }], isError: true };
		}
		if (!Re_list.length) {
			return { content: [{ type: "text", text: "Error: Re_list must contain at least one Reynolds number." }], isError: true };
		}
		try {
			const airfoilObj = createAirfoil(airfoil);

			// Run polars for each Reynolds number
			const results: Array<{
				Re: number;
				points: number;
				CLmax: number;
				LDmax: number;
				alphaLDmax: number;
			}> = [];

			for (const Re of Re_list) {
				const polar = await generatePolar(
					airfoilObj,
					alpha_range,
					Re,
					{ Mach, engine: engine as EngineType },
				);

				// A polar can come back empty (e.g. XFOIL failed to converge any point).
				// Math.max(...[]) is -Infinity and reduce() with no seed throws, so bail
				// with zeros for this Re rather than crashing the whole tool.
				if (polar.points.length === 0) {
					results.push({ Re, points: 0, CLmax: 0, LDmax: 0, alphaLDmax: 0 });
					continue;
				}
				// Extract key metrics (guard CD=0 so L/D never becomes Infinity).
				const CLmax = Math.max(...polar.points.map((p) => p.CL));
				const LDs = polar.points.map((p) => ({ ld: p.CD > 0 ? safeLD(p.CL, p.CD) : 0, alpha: p.alpha }));
				const maxLD = LDs.reduce((a, b) => (a.ld > b.ld ? a : b), LDs[0]);

				results.push({
					Re,
					points: polar.points.length,
					CLmax,
					LDmax: maxLD.ld,
					alphaLDmax: maxLD.alpha,
				});
			}

			// Format output
			let table = "Re           Points   CL_max    L/D_max   α_L/Dmax\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results) {
				table += `${r.Re.toExponential(2).padStart(10)}   ${String(r.points).padStart(6)}   ${r.CLmax.toFixed(3).padStart(7)}   ${r.LDmax.toFixed(1).padStart(7)}   ${r.alphaLDmax.toFixed(1).padStart(8)}°\n`;
			}

			const jsonData = {
				airfoil: airfoil,
				alpha_range,
				Mach,
				results,
			};

			const text = `
Batch Analysis: ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━
Alpha: ${alpha_range.start}° to ${alpha_range.end}° (step ${alpha_range.step}°)
Mach: ${Mach}
Reynolds numbers: ${Re_list.length}

${table}

Analysis complete: ${results.length} polars generated
`.trim();

			return {
				content: [
					{ type: "text", text },
					{ type: "text", text: "```json\n" + JSON.stringify(jsonData, null, 2) + "\n```" },
				],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// Sensitivity Analysis Tool
// =============================================================================

registerTool(
	"sensitivity_analysis",
	{
		baseline_airfoil: z.string().describe("Baseline NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack for analysis"),
		Re: z.number().describe("Reynolds number"),
		variables: z.array(z.enum(["thickness", "camber", "camber_pos"])).describe("Variables to analyze sensitivity for"),
		delta: z.number().optional().describe("Perturbation size (default: 0.01 = 1%)"),
	},
	async ({ baseline_airfoil, alpha, Re, variables, delta: deltaIn = 0.01 }) => {
		try {
			// Shared finite-difference logic (also the CLI `sensitivity` command).
			const { computeSensitivity } = await import("../analysis/sensitivity");
			const sens = await computeSensitivity(baseline_airfoil, alpha, Re, variables, deltaIn);
			const delta = sens.delta;
			const baseResult = { CL: sens.baseline.CL, CD: sens.baseline.CD };
			const sensitivities = sens.sensitivities;

			let table = "Variable       dCL/d(var)    dCD/d(var)    d(L/D)/d(var)\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const s of sensitivities) {
				table += `${s.variable.padEnd(12)}   ${s.dCL.toFixed(4).padStart(10)}   ${s.dCD.toFixed(6).padStart(12)}   ${s.dLD.toFixed(2).padStart(13)}\n`;
			}

			const text = `
Sensitivity Analysis: ${baseline_airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
α = ${alpha}°, Re = ${Re.toExponential(2)}
Perturbation: ${(delta * 100).toFixed(1)}%

Baseline: CL = ${baseResult.CL.toFixed(4)}, CD = ${baseResult.CD.toFixed(5)}, L/D = ${(safeLD(baseResult.CL, baseResult.CD)).toFixed(1)}

${table}

Interpretation:
- Positive dCL: increasing variable increases lift
- Positive dLD: increasing variable improves efficiency
`.trim();

			return {
				content: [{ type: "text", text }],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error: ${error}` }],
				isError: true,
			};
		}
	},
);

// =============================================================================
// Vault Tools
// =============================================================================

// Initialize vault manager for polar storage. Use the SAME default vault dir as the
// TUI/CLI (getDefaultVaultDir → <data>/workspace, honoring AEROTUI_VAULT) — a separate
// join(getDataDir(),"vault") made agent-saved polars invisible in the TUI and vice versa.
const vaultDir = getDefaultVaultDir();
if (!existsSync(vaultDir)) {
	mkdirSync(vaultDir, { recursive: true });
}
const vault = initVault(vaultDir);

// Serialize vault tool handlers. MCP requests can be dispatched concurrently, so a
// vault_list_polars can run DURING a vault_save_polar's awaits (before storePolar
// sets the in-memory map) and return a stale/empty list — the observed save→list
// race. Chaining every vault op guarantees each finishes before the next starts.
let _vaultOpChain: Promise<unknown> = Promise.resolve();
function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
	const run = _vaultOpChain.then(fn, fn);
	_vaultOpChain = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

// Initialize workspace if needed
(async () => {
	try {
		const ws = await vault.loadWorkspace();
		if (!ws) {
			await vault.initializeWorkspace("AeroTUI Vault");
		}
	} catch {
		/* workspace init failure is non-fatal — will be initialized on first vault operation */
	}
})();

// Save polar to vault
registerTool(
	"vault_save_polar",
	{
		airfoil: z.string().describe("Airfoil name"),
		Re: z.number().describe("Reynolds number"),
		polar: z.array(z.object({
			alpha: z.number(),
			CL: z.number(),
			CD: z.number(),
			CM: z.number().optional(),
		})).describe("Polar data points"),
		notes: z.string().optional().describe("Optional notes"),
		tags: z.array(z.string()).optional().describe("Optional tags"),
	},
	async ({ airfoil, Re, polar, notes, tags }) => withVaultLock(async () => {
		try {
			// Ensure workspace is loaded
			let ws = vault.getWorkspace();
			if (!ws) {
				ws = await vault.loadWorkspace();
				if (!ws) {
					ws = await vault.initializeWorkspace("AeroTUI Vault");
				}
			}

			// Create airfoil object
			const airfoilObj = createAirfoil(airfoil);

			// Import airfoil into workspace (required before storing polars)
			const history = await vault.importAirfoil(airfoilObj);

			// Create polar object
			const polarObj: Polar = {
				airfoil: airfoilObj,
				Re,
				Mach: 0,
				Ncrit: 9,
				points: polar.map(p => ({
					alpha: p.alpha,
					CL: p.CL,
					CD: p.CD,
					CM: p.CM ?? 0,
					CDp: 0,
					Top_Xtr: 0,
					Bot_Xtr: 0,
					source: "xfoil" as const,
				})),
				source: "xfoil",
				timestamp: new Date(),
			};

			// Store the polar (use history.rootId as the airfoil version reference)
			const stored = await vault.storePolar(polarObj, history.rootId, notes || "");

			// Update tags if provided
			if (tags && tags.length > 0) {
				await vault.updatePolarMeta(stored.id, { tags });
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						id: stored.id,
						saved: true,
						airfoil,
						Re,
						points: polar.length,
						notes: notes || "",
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error saving polar: ${error}` }],
				isError: true,
			};
		}
	}),
);

// List polars from vault
registerTool(
	"vault_list_polars",
	{
		airfoil: z.string().optional().describe("Filter by airfoil name"),
		limit: z.number().optional().describe("Max results (default: 20)"),
	},
	async ({ airfoil, limit = 20 }) => withVaultLock(async () => {
		try {
			let ws = vault.getWorkspace();
			if (!ws) {
				ws = await vault.loadWorkspace();
				if (!ws) {
					return {
						content: [{ type: "text", text: "Vault not initialized. Save a polar first." }],
					};
				}
			}

			let polars = vault.listPolars();

			// Filter by airfoil if specified
			if (airfoil) {
				const lowerAirfoil = airfoil.toLowerCase();
				polars = polars.filter(p =>
					p.polar.airfoil.name.toLowerCase().includes(lowerAirfoil)
				);
			}

			// Limit results
			polars = polars.slice(0, limit);

			const results = polars.map(p => ({
				id: p.id,
				airfoil: p.polar.airfoil.name,
				Re: p.polar.Re,
				points: p.polar.points.length,
				createdAt: p.createdAt.toISOString(),
				notes: p.notes || "",
				tags: p.tags || [],
				pinned: p.pinned || false,
			}));

			return {
				content: [{
					type: "text",
					text: JSON.stringify({ count: results.length, polars: results }, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error listing polars: ${error}` }],
				isError: true,
			};
		}
	}),
);

// Get a specific polar
registerTool(
	"vault_get_polar",
	{
		id: z.string().describe("Polar ID"),
	},
	async ({ id }) => withVaultLock(async () => {
		try {
			let ws = vault.getWorkspace();
			if (!ws) {
				ws = await vault.loadWorkspace();
			}

			const polar = vault.getPolar(id);
			if (!polar) {
				return {
					content: [{ type: "text", text: `Polar not found: ${id}` }],
					isError: true,
				};
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						id: polar.id,
						airfoil: polar.polar.airfoil.name,
						Re: polar.polar.Re,
						Mach: polar.polar.Mach,
						Ncrit: polar.polar.Ncrit,
						source: polar.polar.source,
						createdAt: polar.createdAt.toISOString(),
						notes: polar.notes,
						tags: polar.tags,
						points: polar.polar.points.map(p => ({
							alpha: p.alpha,
							CL: p.CL,
							CD: p.CD,
							CM: p.CM,
							LD: safeLD(p.CL, p.CD),
						})),
						characteristics: polar.characteristics,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error getting polar: ${error}` }],
				isError: true,
			};
		}
	}),
);

// Delete a polar
registerTool(
	"vault_delete_polar",
	{
		id: z.string().describe("Polar ID to delete"),
	},
	async ({ id }) => withVaultLock(async () => {
		try {
			let ws = vault.getWorkspace();
			if (!ws) {
				ws = await vault.loadWorkspace();
			}

			const deleted = await vault.deletePolar(id);

			return {
				content: [{
					type: "text",
					text: JSON.stringify({ deleted, id }, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error deleting polar: ${error}` }],
				isError: true,
			};
		}
	}),
);

// Export a polar
registerTool(
	"vault_export_polar",
	{
		id: z.string().describe("Polar ID to export"),
		format: z.enum(["csv", "json", "xfoil"]).describe("Export format"),
	},
	async ({ id, format }) => withVaultLock(async () => {
		try {
			let ws = vault.getWorkspace();
			if (!ws) {
				ws = await vault.loadWorkspace();
			}

			const stored = vault.getPolar(id);
			if (!stored) {
				return {
					content: [{ type: "text", text: `Polar not found: ${id}` }],
					isError: true,
				};
			}

			const polar = stored.polar;
			let content: string;

			if (format === "json") {
				content = JSON.stringify({
					airfoil: polar.airfoil.name,
					Re: polar.Re,
					Mach: polar.Mach,
					Ncrit: polar.Ncrit,
					points: polar.points,
				}, null, 2);
			} else if (format === "xfoil") {
				// XFOIL polar format
				const lines = [
					"XFOIL         Version 6.99",
					"",
					`Calculated polar for: ${polar.airfoil.name}`,
					"",
					" 1 1 Reynolds number fixed          Mach number fixed",
					"",
					"xtrf =   1.000 (top)        1.000 (bottom)",
					`Mach =   ${polar.Mach.toFixed(3)}     Re =     ${polar.Re.toExponential(3)}     Ncrit =   ${polar.Ncrit.toFixed(3)}`,
					"",
					"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr",
					"  ------ -------- --------- --------- -------- -------- --------",
				];
				for (const p of polar.points) {
					lines.push(
						`  ${p.alpha.toFixed(3).padStart(6)} ${p.CL.toFixed(4).padStart(8)} ${p.CD.toFixed(5).padStart(9)} ${(p.CDp ?? 0).toFixed(5).padStart(9)} ${p.CM.toFixed(4).padStart(8)} ${p.Top_Xtr.toFixed(4).padStart(8)} ${p.Bot_Xtr.toFixed(4).padStart(8)}`
					);
				}
				content = lines.join("\n");
			} else {
				// CSV format
				const lines = [
					`# Polar for ${polar.airfoil.name}`,
					`# Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit}`,
					"alpha,CL,CD,CM,L/D",
				];
				for (const p of polar.points) {
					lines.push(`${p.alpha.toFixed(2)},${p.CL.toFixed(6)},${p.CD.toFixed(6)},${p.CM.toFixed(6)},${(safeLD(p.CL, p.CD)).toFixed(2)}`);
				}
				content = lines.join("\n");
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({ format, content }, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error exporting polar: ${error}` }],
				isError: true,
			};
		}
	}),
);

// =============================================================================
// OpenVSP Tools
// =============================================================================

// Create a new VSP model
registerTool(
	"vsp_create_model",
	{
		name: z.string().optional().describe("Model name (default: 'AeroTUI Design')"),
	},
	async ({ name = "AeroTUI Design" }) => {
		try {
			const model = await vspService.createModel(name);

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						name: model.name,
						version: model.version,
						message: `Created new OpenVSP model: ${name}`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error creating model: ${error}` }],
				isError: true,
			};
		}
	},
);

// Create a ready-made demo aircraft (same shared presets as the TUI/CLI)
registerTool(
	"vsp_create_demo",
	{
		type: z
			.enum(["glider", "cessna", "uav", "airliner", "flyingwing"])
			.describe("Demo aircraft type"),
	},
	async ({ type }) => {
		try {
			const def = await vspService.createDemo(type);
			const model = vspService.getCurrentModel();
			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						type: def.type,
						name: def.name,
						description: def.description,
						geometries: (model?.geometries ?? []).map((g) => ({ name: g.name, type: g.type })),
						message: `Created ${def.name} (${def.type}) — ${model?.geometries.length ?? 0} geometries`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error creating demo: ${error}` }],
				isError: true,
			};
		}
	},
);

// Build a multi-section wing lofted from library airfoils (the wing builder)
registerTool(
	"vsp_build_wing",
	{
		name: z.string().optional().describe("Wing name (default: 'Wing')"),
		stations: z
			.array(
				z.object({
					airfoil: z.string().describe("Library airfoil name (e.g. 'NACA 2412', 'clark-y')"),
					chord: z.number().describe("Chord at this station (m)"),
					twist: z.number().optional().describe("Twist/incidence at this station (deg)"),
				}),
			)
			.min(2)
			.describe("Cross-section stations, root→tip (≥2)"),
		segments: z
			.array(
				z.object({
					span: z.number().describe("Segment span (m, half-wing)"),
					sweep: z.number().optional().describe("LE sweep (deg)"),
					dihedral: z.number().optional().describe("Dihedral (deg)"),
				}),
			)
			.describe("Segments joining the stations (exactly stations−1)"),
	},
	async ({ name = "Wing", stations, segments }) => {
		try {
			const geom = await vspService.buildWing({ name, stations, segments });
			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						wing: geom.name,
						id: geom.id,
						stations: stations.length,
						message: `Built "${geom.name}" — ${stations.length} stations lofted from ${new Set(stations.map((s) => s.airfoil)).size} airfoil(s)`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error building wing: ${error instanceof Error ? error.message : error}` }],
				isError: true,
			};
		}
	},
);

// Assemble a full aircraft (wing + optional fuselage + H/V tails) into one model.
registerTool(
	"vsp_build_aircraft",
	{
		name: z.string().optional().describe("Model name (default: 'aircraft')"),
		wing: z.object({
			span: z.number().describe("Total wingspan (m)"),
			rootChord: z.number().describe("Root chord (m)"),
			tipChord: z.number().optional().describe("Tip chord (m)"),
			sweep: z.number().optional().describe("LE sweep (deg)"),
			dihedral: z.number().optional().describe("Dihedral (deg)"),
			airfoilFile: z.string().optional().describe("Path to a .dat airfoil for the wing section"),
		}).describe("Main wing"),
		fuselage: z.object({
			length: z.number().describe("Fuselage length (m)"),
			diameter: z.number().describe("Max diameter (m)"),
		}).optional().describe("Optional fuselage"),
		hTail: z.object({
			span: z.number(),
			rootChord: z.number(),
			xLoc: z.number().describe("Aft position of the tail (m)"),
		}).optional().describe("Optional horizontal stabiliser"),
		vTail: z.object({
			span: z.number(),
			rootChord: z.number(),
			xLoc: z.number().describe("Aft position of the fin (m)"),
		}).optional().describe("Optional vertical stabiliser"),
	},
	async ({ name = "aircraft", wing, fuselage, hTail, vTail }) => {
		try {
			const preset = {
				wing: { name: "Wing", ...wing },
				fuselage: fuselage ? { name: "Fuselage", ...fuselage } : undefined,
				hTail: hTail ? { name: "HTail", ...hTail, tipChord: hTail.rootChord * 0.6 } : undefined,
				vTail: vTail ? { name: "VTail", ...vTail, tipChord: vTail.rootChord * 0.6, vertical: true } : undefined,
			};
			await vspService.buildAircraft(name, preset);
			const model = vspService.getCurrentModel();
			const parts = ["wing", fuselage && "fuselage", hTail && "H-tail", vTail && "V-tail"].filter(Boolean).join(" + ");
			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						name,
						parts,
						geometries: model?.geometries.map((g) => ({ name: g.name, type: g.type })) ?? [],
						message: `Built aircraft "${name}" — ${parts}. Ready for vsp_run_vspaero, or extract a section (vsp_extract_airfoil) → cfd_run.`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error building aircraft: ${error instanceof Error ? error.message : error}` }],
				isError: true,
			};
		}
	},
);

// CFD validation presets — list + verify (pure; no OpenFOAM needed to browse or
// to check a result an agent already has).
registerTool("cfd_list_presets", {}, async () => {
	const { CFD_PRESETS } = await import("../integrations/openfoam/cfd-presets");
	return {
		content: [{
			type: "text",
			text: JSON.stringify(
				CFD_PRESETS.map((p) => ({
					id: p.id,
					name: p.name,
					airfoil: p.airfoil,
					re: p.re,
					alpha: p.alpha,
					expect: p.expect,
					source: p.source,
				})),
				null,
				2,
			),
		}],
	};
});

registerTool(
	"cfd_verify",
	{
		preset: z.string().describe("Preset id (see cfd_list_presets)"),
		cl: z.number().describe("Result lift coefficient"),
		cd: z.number().describe("Result drag coefficient"),
		cm: z.number().optional().describe("Result pitching-moment coefficient"),
	},
	async ({ preset, cl, cd, cm }) => {
		const { getCfdPreset, verifyAgainstPreset } = await import("../integrations/openfoam/cfd-presets");
		const p = getCfdPreset(preset);
		if (!p) {
			return {
				content: [{ type: "text", text: `Unknown preset "${preset}". Use cfd_list_presets.` }],
				isError: true,
			};
		}
		const v = verifyAgainstPreset(p, { cl, cd, cm });
		return {
			content: [{
				type: "text",
				text: JSON.stringify({ preset: p.id, source: p.source, ...v }, null, 2),
			}],
		};
	},
);

// Run a real steady-RANS CFD (OpenFOAM) solve — the first-class "run CFD" verb.
// Same solver path as analyze_airfoil engine="openfoam"; additionally can take a
// wing section straight from a VSP model (componentId + station) so an agent can
// go build-wing → cfd_run without a manual extract step.
registerTool(
	"cfd_run",
	{
		airfoil: z.string().optional().describe('Airfoil name/NACA designation (e.g. "NACA 0012"). Omit if using componentId.'),
		componentId: z.string().optional().describe("Wing component ID to extract a section from (needs a loaded VSP model). Alternative to airfoil."),
		station: z.number().min(0).max(1).optional().describe("Spanwise station 0-1 for componentId extraction (default: 0 = root)."),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
	},
	async ({ airfoil, componentId, station = 0, alpha, Re, Mach = 0 }) => {
		try {
			const { createAirfoil, coordinatesToAirfoil } = await import("../core/airfoil");
			let af: Airfoil;
			if (componentId) {
				const { extractAirfoilFromWing } = await import("../integrations/openvsp/service");
				const ex = await extractAirfoilFromWing(componentId, station);
				if (!ex.success || !ex.data) {
					return {
						content: [{ type: "text", text: `Could not extract section from ${componentId}: ${ex.error || "unknown error"}. Load a VSP model with a wing first (vsp_load_model / vsp_build_wing).` }],
						isError: true,
					};
				}
				af = coordinatesToAirfoil(ex.data.x, ex.data.y, ex.data.name || `${componentId}_${station.toFixed(2)}`);
			} else if (airfoil) {
				af = createAirfoil(airfoil);
			} else {
				return {
					content: [{ type: "text", text: "cfd_run needs either 'airfoil' (a name) or 'componentId' (a wing to extract a section from)." }],
					isError: true,
				};
			}

			const result = await analyze(af, { alpha, Re, Mach }, { engine: "openfoam" as EngineType });
			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						airfoil: af.name,
						source: result.source, // "openfoam" when the CFD solve ran
						conditions: { alpha, Re, Mach },
						CL: result.CL,
						CD: result.CD,
						CM: result.CM,
						LD: result.CD !== 0 ? safeLD(result.CL, result.CD) : null,
					}, null, 2),
				}],
			};
		} catch (error) {
			// The router throws a clear "OpenFOAM was not found" message when the
			// solver is absent — surface it verbatim so the agent knows what to install.
			return {
				content: [{ type: "text", text: `CFD run failed: ${error instanceof Error ? error.message : error}` }],
				isError: true,
			};
		}
	},
);

// Add a wing to the model
registerTool(
	"vsp_add_wing",
	{
		name: z.string().optional().describe("Wing name (default: 'Main Wing')"),
		span: z.number().positive().describe("Total wingspan in meters"),
		rootChord: z.number().positive().describe("Root chord length in meters"),
		tipChord: z.number().positive().optional().describe("Tip chord length in meters (default: same as root)"),
		sweep: z.number().optional().describe("Sweep angle in degrees (default: 0)"),
		dihedral: z.number().optional().describe("Dihedral angle in degrees (default: 0)"),
		twist: z.number().optional().describe("Tip twist angle in degrees (default: 0)"),
		airfoilFile: z.string().optional().describe("Path to .dat airfoil file to use"),
	},
	async ({ name = "Main Wing", span, rootChord, tipChord, sweep, dihedral, twist, airfoilFile }) => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				// Auto-create model if none exists
				await vspService.createModel("AeroTUI Design");
			}

			const wingId = await vspService.addWing({
				name,
				span,
				rootChord,
				tipChord,
				sweep,
				dihedral,
				twist,
				airfoilFile,
			});

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						wingId,
						name,
						span,
						rootChord,
						tipChord: tipChord ?? rootChord,
						sweep: sweep || 0,
						dihedral: dihedral || 0,
						twist: twist || 0,
						airfoil: airfoilFile || "NACA 0012 (default)",
						message: `Added wing '${name}' with span ${span}m`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error adding wing: ${error}` }],
				isError: true,
			};
		}
	},
);

// Add a fuselage to the model
registerTool(
	"vsp_add_fuselage",
	{
		name: z.string().optional().describe("Fuselage name (default: 'Fuselage')"),
		length: z.number().positive().describe("Fuselage length in meters"),
		diameter: z.number().positive().describe("Maximum fuselage diameter in meters"),
	},
	async ({ name = "Fuselage", length, diameter }) => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				await vspService.createModel("AeroTUI Design");
			}

			const fuseId = await vspService.addFuselage({ name, length, diameter });

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						fuselageId: fuseId,
						name,
						length,
						diameter,
						message: `Added fuselage '${name}' with length ${length}m`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error adding fuselage: ${error}` }],
				isError: true,
			};
		}
	},
);

// Save the current model to file
registerTool(
	"vsp_save_model",
	{
		filepath: z.string().describe("Output path for .vsp3 file"),
	},
	async ({ filepath }) => {
		try {
			// Check for temp session model (used by sequential MCP calls)
			const tempSessionPath = VSP_TEMP_MODEL_PATH;
			if (!existsSync(tempSessionPath)) {
				return {
					content: [{ type: "text", text: "No model to save. Create a model first with vsp_create_model." }],
					isError: true,
				};
			}

			await vspService.saveModel(filepath);

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						filepath,
						message: `Saved model to ${filepath}`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error saving model: ${error}` }],
				isError: true,
			};
		}
	},
);

// Set airfoil on a wing from AeroTUI airfoil
registerTool(
	"vsp_set_wing_airfoil",
	{
		wingId: z.string().describe("Wing component ID"),
		airfoil: z.string().describe("NACA designation or airfoil name from AeroTUI"),
		sectionIndex: z.number().optional().describe("Wing section index (default: 0 = root, applies to all sections)"),
	},
	async ({ wingId, airfoil, sectionIndex = 0 }) => {
		try {
			// Create airfoil and export to temp .dat file
			const airfoilObj = createAirfoil(airfoil);
			const datContent = exportAirfoilDat(airfoilObj);

			const tempDir = join(getDataDir(), "temp");
			if (!existsSync(tempDir)) {
				mkdirSync(tempDir, { recursive: true });
			}
			const datPath = join(tempDir, `${airfoilObj.name.replace(/\s+/g, "_")}.dat`);

			// Write the .dat file
			const fs = await import("node:fs/promises");
			await fs.writeFile(datPath, datContent);

			// Import into wing
			await vspService.importAirfoilToWing(wingId, datPath, sectionIndex);

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						wingId,
						airfoil: airfoilObj.name,
						sectionIndex,
						datPath,
						message: `Applied ${airfoilObj.name} airfoil to wing section ${sectionIndex}`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error setting airfoil: ${error}` }],
				isError: true,
			};
		}
	},
);

// Export model to various formats
registerTool(
	"vsp_export_model",
	{
		filepath: z.string().describe("Output file path"),
		format: z.enum(["stl", "obj", "step", "iges", "dxf", "svg"]).describe("Export format"),
	},
	async ({ filepath, format }) => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				return {
					content: [{ type: "text", text: "No model loaded. Load or create a model first." }],
					isError: true,
				};
			}

			const outputPath = await vspService.exportModel({ outputPath: filepath, format });

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						format,
						filepath: outputPath,
						message: `Exported model to ${format.toUpperCase()} format`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error exporting model: ${error}` }],
				isError: true,
			};
		}
	},
);

// Open OpenVSP GUI with the current model
registerTool(
	"vsp_open_gui",
	{
		filepath: z.string().optional().describe("Path to .vsp3 file to open (uses current model if not specified)"),
	},
	async ({ filepath }) => {
		try {
			const status = await checkVSPAvailability();
			if (!status.available && !status.executablePath) {
				return {
					content: [{ type: "text", text: "OpenVSP GUI executable not found. Install OpenVSP first." }],
					isError: true,
				};
			}

			// Determine the file to open
			let modelPath = filepath;
			if (!modelPath) {
				// Check for temp session model file first (used by sequential MCP calls)
				const tempSessionPath = VSP_TEMP_MODEL_PATH;
				if (existsSync(tempSessionPath)) {
					modelPath = tempSessionPath;
				} else {
					// Check VSPService state as fallback
					const model = vspService.getCurrentModel();
					if (model?.filePath) {
						modelPath = model.filePath;
					}
				}
			}

			// Find the VSP executable
			const vspPaths = [
				status.executablePath,
				join(homedir(), ".local/bin/vsp"),
				"/usr/bin/vsp",
				"/usr/local/bin/vsp",
				"/opt/openvsp/vsp",
				"/opt/OpenVSP/vsp",
			].filter(Boolean) as string[];

			let vspExe: string | null = null;
			for (const p of vspPaths) {
				if (existsSync(p)) {
					vspExe = p;
					break;
				}
			}

			if (!vspExe) {
				return {
					content: [{ type: "text", text: "OpenVSP executable not found in standard locations." }],
					isError: true,
				};
			}

			// Launch OpenVSP GUI
			const args = modelPath ? [modelPath] : [];

			// Set up environment for OpenVSP
			// - LD_LIBRARY_PATH: for libcminpack
			// - FLTK_BACKEND=x11, XDG_SESSION_TYPE=x11: fix Wayland/libdecor crash
			const localLib = join(homedir(), ".local", "lib");
			const ldPath = process.env.LD_LIBRARY_PATH
				? `${localLib}:${process.env.LD_LIBRARY_PATH}`
				: localLib;

			// Spawn detached so it stays open after MCP server closes
			const proc = Bun.spawn([vspExe, ...args], {
				cwd: homedir(),
				stdin: "ignore",
				stdout: "ignore",
				stderr: "ignore",
				env: {
					...process.env,
					LD_LIBRARY_PATH: ldPath,
					// Fix for Wayland/libdecor crash - force X11/XWayland
					FLTK_BACKEND: "x11",
					XDG_SESSION_TYPE: "x11",
				},
			});

			// Don't wait for it
			proc.unref?.();

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						success: true,
						executable: vspExe,
						modelPath: modelPath || "empty model",
						message: `Opened OpenVSP GUI${modelPath ? ` with ${modelPath}` : ""}`,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error opening OpenVSP: ${error}` }],
				isError: true,
			};
		}
	},
);

// Check VSP availability
registerTool(
	"vsp_check_status",
	{},
	async () => {
		try {
			const status = await checkVSPAvailability();

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						available: status.available,
						pythonApiAvailable: status.pythonApiAvailable,
						vspaeroAvailable: status.vspaeroAvailable,
						version: status.version,
						executablePath: status.executablePath,
						pythonPath: status.pythonPath,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error checking VSP status: ${error}` }],
				isError: true,
			};
		}
	},
);

// Load VSP model
registerTool(
	"vsp_load_model",
	{
		filepath: z.string().describe("Path to .vsp3 model file"),
	},
	async ({ filepath }) => {
		try {
			const model = await vspService.loadModel(filepath);
			// Make it the session model so the NEXT tool (vsp_run_vspaero / vsp_fea_* /
			// vsp_export_model — each a fresh Python subprocess reading the session .vsp3)
			// operates on it, not on whatever was there before.
			const { publishModelToSession } = await import("../integrations/openvsp/service");
			const { resolve } = await import("node:path");
			publishModelToSession(resolve(filepath));

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						loaded: true,
						name: model.name,
						filePath: model.filePath,
						components: model.geometries.map(g => ({
							id: g.id,
							name: g.name,
							type: g.type,
						})),
						version: model.version,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error loading VSP model: ${error}` }],
				isError: true,
			};
		}
	},
);

// List VSP components
registerTool(
	"vsp_list_components",
	{},
	async () => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				return {
					content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }],
					isError: true,
				};
			}

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						modelName: model.name,
						components: model.geometries.map(g => ({
							id: g.id,
							name: g.name,
							type: g.type,
							parent: g.parent,
							children: g.children,
						})),
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error listing components: ${error}` }],
				isError: true,
			};
		}
	},
);

// Extract airfoil from wing using OpenVSP Python API
registerTool(
	"vsp_extract_airfoil",
	{
		componentId: z.string().describe("Wing component ID"),
		station: z.number().min(0).max(1).describe("Spanwise station (0-1)"),
	},
	async ({ componentId, station }) => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				return {
					content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }],
					isError: true,
				};
			}

			// Find the component
			const component = model.geometries.find(g => g.id === componentId);
			if (!component) {
				return {
					content: [{ type: "text", text: `Component not found: ${componentId}` }],
					isError: true,
				};
			}

			if (component.type !== "WING") {
				return {
					content: [{ type: "text", text: `Component is not a wing: ${component.type}` }],
					isError: true,
				};
			}

			// Check if OpenVSP Python API is available
			const status = await checkVSPAvailability();
			if (!status.pythonApiAvailable) {
				return {
					content: [{
						type: "text",
						text: JSON.stringify({
							error: "OpenVSP Python API not available",
							componentId,
							componentName: component.name,
							station,
							message: "Airfoil extraction requires OpenVSP with Python API support. Install OpenVSP and the openvsp Python module to enable this feature.",
							install_hint: "pip install openvsp (or install OpenVSP from https://openvsp.org/)",
						}, null, 2),
					}],
					isError: true,
				};
			}

			// Use the Python bridge to extract airfoil coordinates via CompGeom/XSec
			const { extractAirfoilFromWing } = await import("../integrations/openvsp/service");
			const result = await extractAirfoilFromWing(componentId, station);

			if (!result.success || !result.data) {
				return {
					content: [{ type: "text", text: `Error extracting airfoil: ${result.error || "Unknown error"}` }],
					isError: true,
				};
			}

			const { x, y, name } = result.data;

			return {
				content: [{
					type: "text",
					text: JSON.stringify({
						componentId,
						componentName: component.name,
						station,
						airfoilName: name || `${component.name}_station_${station.toFixed(2)}`,
						coordinates: { x, y },
						numPoints: x.length,
					}, null, 2),
				}],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error extracting airfoil: ${error}` }],
				isError: true,
			};
		}
	},
);

// Run VSPAero analysis
registerTool(
	"vsp_run_vspaero",
	{
		alpha: z.union([z.number(), z.array(z.number())]).describe("Angle(s) of attack (a single value or a sweep array)"),
		mach: z.number().optional().describe("Mach number (default: 0)"),
		beta: z.number().optional().describe("Sideslip angle β in degrees (default: 0)"),
		reynoldsNumber: z.number().optional().describe("Reference Reynolds number (ReCref)"),
		refArea: z.number().optional().describe("Reference area Sref"),
		refSpan: z.number().optional().describe("Reference span bref"),
		refChord: z.number().optional().describe("Reference chord cref"),
		analysisType: z.enum(["panel", "vortex_lattice"]).optional().describe("Analysis method"),
	},
	async ({ alpha, mach = 0, beta, reynoldsNumber, refArea, refSpan, refChord, analysisType = "vortex_lattice" }) => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) {
				return {
					content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }],
					isError: true,
				};
			}

			const results = await vspService.runVSPAero({
				alpha,
				mach,
				beta,
				reynoldsNumber,
				refArea,
				refSpan,
				refChord,
				analysisType,
			});

			// Format results
			let table = "Alpha[°]    CL       CDi       CMy       E\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results.results) {
				table += `${r.alpha.toFixed(2).padStart(7)}  ${r.CL.toFixed(4).padStart(7)}  ${r.CDi.toFixed(5).padStart(8)}  ${r.CMy.toFixed(4).padStart(8)}  ${r.E.toFixed(3).padStart(6)}\n`;
			}

			const text = `
VSPAero Analysis Results
━━━━━━━━━━━━━━━━━━━━━━━━
Model: ${model.name}
Mach: ${mach}${beta != null ? `, beta: ${beta} deg` : ""}${reynoldsNumber != null ? `, Re: ${reynoldsNumber.toExponential(1)}` : ""}
Method: ${analysisType}
Analysis time: ${results.analysisTime.toFixed(1)}s

${table}
`.trim();

			return {
				content: [
					{ type: "text", text },
					{ type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(results, null, 2)}` },
				],
			};
		} catch (error) {
			return {
				content: [{ type: "text", text: `Error running VSPAero: ${error}` }],
				isError: true,
			};
		}
	},
);
// =============================================================================
// FEA / Structures Tools (OpenVSP FEA mesh + CalculiX solve)
//
// Registered at TOP LEVEL (outside the !LAZY_ROUTER_MODE block) via registerTool,
// so the handlers land in TOOL_HANDLERS for lazy/router mode AND register with the
// server in legacy mode. (Inside the legacy block they were invisible to the lazy
// execute_tool router.)
// =============================================================================

const feaText = (obj: unknown) => ({
	content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }],
});
const feaError = (msg: string) => ({
	content: [{ type: "text" as const, text: `Error: ${msg}` }],
	isError: true,
});

/** Resolve a geom id, defaulting to the first geometry in the session model. */
async function resolveFeaGeom(geomId?: string): Promise<string | null> {
	if (geomId) return geomId;
	const g = await feaListGeoms();
	if (!g.success || !g.data || g.data.length === 0) return null;
	// Prefer a WING — a fuselage as geom0 segfaults the FEA mesher (the TUI's
	// addStructure searches /wing/i for the same reason; the MCP path didn't).
	const wing = g.data.find((x) => /wing/i.test(x.name));
	return (wing ?? g.data[0]).id;
}

registerTool("vsp_fea_list_structures", {}, async () => {
	const r = await feaListStructures();
	if (!r.success) return feaError(r.error ?? "list failed");
	return feaText({
		success: true,
		count: r.data?.length ?? 0,
		structures: (r.data ?? []).map((s) => ({
			index: s.index,
			name: s.name,
			geomId: s.geomId,
			geomName: s.geomName,
			parts: s.parts.map((p) => ({
				id: p.id,
				name: p.name,
				type: p.type,
				isSkin: p.isSkin,
				relLocation: p.relLocation,
			})),
		})),
	});
});

registerTool(
	"vsp_fea_add_structure",
	{
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
		name: z.string().optional().describe("Structure name"),
	},
	async (args) => {
		const { geomId, name } = args as { geomId?: string; name?: string };
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model — add a wing first (vsp_add_wing)");
		const r = await feaAddStructure(gid, { name });
		if (!r.success) return feaError(r.error ?? "add failed");
		return feaText({ success: true, structure: r.data, message: `Added structure '${r.data?.name}'` });
	},
);

registerTool(
	"vsp_fea_add_part",
	{
		type: z
			.enum(["rib", "spar", "polyspar", "slice", "ribarray", "fixpoint", "dome", "trim"])
			.describe("Part kind"),
		location: z.number().optional().describe("relative span/chord centre 0-1 (spars: keep ≲0.45)"),
		theta: z.number().optional().describe("in-plane angle, degrees"),
		structIndex: z.number().optional().describe("structure index (default 0)"),
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
	},
	async (args) => {
		const { type, location, theta, structIndex = 0, geomId } = args as {
			type: FeaPartType;
			location?: number;
			theta?: number;
			structIndex?: number;
			geomId?: string;
		};
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model — add a wing first");
		const r = await feaAddPart(gid, structIndex, type, { location, theta });
		if (!r.success) return feaError(r.error ?? "add failed");
		return feaText({ success: true, structure: r.data, message: `Added ${type}` });
	},
);

registerTool(
	"vsp_fea_delete_part",
	{
		partId: z.string().describe("Part id to delete"),
		structIndex: z.number().optional().describe("structure index (default 0)"),
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
	},
	async (args) => {
		const { partId, structIndex = 0, geomId } = args as {
			partId: string;
			structIndex?: number;
			geomId?: string;
		};
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model");
		const r = await feaDeletePart(gid, structIndex, partId);
		if (!r.success) return feaError(r.error ?? "delete failed");
		return feaText({ success: true, structure: r.data });
	},
);

registerTool(
	"vsp_fea_mesh",
	{
		structIndex: z.number().optional().describe("structure index (default 0)"),
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
		baseLen: z.number().optional().describe("base element edge length (omit for OpenVSP default)"),
	},
	async (args) => {
		const { structIndex = 0, geomId, baseLen } = args as {
			structIndex?: number;
			geomId?: string;
			baseLen?: number;
		};
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model");
		const r = await feaComputeMesh(gid, structIndex, baseLen != null ? { baseLen } : {});
		if (!r.success || !r.data) return feaError(r.error ?? "mesh failed");
		return feaText({
			success: true,
			nodes: r.data.nodes,
			elements: r.data.elements,
			stlPath: r.data.stlPath,
			calculixPath: r.data.calculixPath,
			message: `Meshed: ${r.data.nodes} nodes, ${r.data.elements} elements`,
		});
	},
);

registerTool(
	"vsp_fea_solve",
	{
		structIndex: z.number().optional().describe("structure index (default 0)"),
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
		load: z.number().optional().describe("total tip lift in Newtons (default 2000)"),
		material: z.string().optional().describe("material name (see vsp_fea_list_materials)"),
	},
	async (args) => {
		const { structIndex = 0, geomId, load = 2000, material } = args as {
			structIndex?: number;
			geomId?: string;
			load?: number;
			material?: string;
		};
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model");
		// An unknown material name must NOT silently solve on OpenVSP's stock .inp
		// material — fall back to FEA_MATERIALS[0] like the CLI twin.
		const mat = material
			? (FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(material.toLowerCase())) ?? FEA_MATERIALS[0])
			: FEA_MATERIALS[0];
		// Mesh first so we have an .inp to solve.
		const mesh = await feaComputeMesh(gid, structIndex, {});
		if (!mesh.success || !mesh.data) return feaError(mesh.error ?? "mesh failed");
		const r = await feaSolve(mesh.data.calculixPath, { load, material: mat });
		if (!r.success) return feaError(r.error ?? "solve failed");
		const sf = feaSafetyFactor(r);
		return feaText({
			success: true,
			material: mat?.name,
			nodes: r.nodes,
			elements: r.elements,
			maxVonMises_MPa: (r.maxVonMises ?? 0) / 1e6,
			maxDisplacement_mm: (r.maxDisp ?? 0) * 1000,
			safetyFactor: sf,
			frdPath: r.frdPath,
		});
	},
);

registerTool("vsp_fea_list_materials", {}, async () =>
	feaText({
		success: true,
		materials: FEA_MATERIALS.map((m) => ({
			name: m.name,
			youngsModulus_GPa: m.E / 1e9,
			poissonRatio: m.nu,
			density_kgm3: m.rho,
			yield_MPa: m.yield / 1e6,
		})),
	}),
);

registerTool(
	"vsp_fea_aerostructural",
	{
		weightKg: z.number().optional().describe("aircraft weight in kg"),
		weightN: z.number().optional().describe("aircraft weight in N (overrides weightKg)"),
		loadFactor: z.number().optional().describe("limit load factor n (default 2.5)"),
		material: z.string().optional().describe("material name (default Aluminium)"),
		targetSF: z.number().optional().describe("required safety factor (default 1.5)"),
		structIndex: z.number().optional().describe("structure index (default 0)"),
		geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
	},
	async (args) => {
		const { weightKg, weightN, loadFactor, material, targetSF, structIndex = 0, geomId } = args as {
			weightKg?: number;
			weightN?: number;
			loadFactor?: number;
			material?: string;
			targetSF?: number;
			structIndex?: number;
			geomId?: string;
		};
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model — add a wing first");
		// An unknown material name must NOT silently solve on OpenVSP's stock .inp
		// material — fall back to FEA_MATERIALS[0] like the CLI twin.
		const mat = material
			? (FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(material.toLowerCase())) ?? FEA_MATERIALS[0])
			: FEA_MATERIALS[0];
		const mesh = await feaComputeMesh(gid, structIndex, {});
		if (!mesh.success || !mesh.data) return feaError(mesh.error ?? "mesh failed");
		const r = await feaAeroStructural(mesh.data.calculixPath, {
			weightKg,
			weightN,
			loadFactor,
			material: mat,
			targetSF,
		});
		if (!r.success) return feaError(r.error ?? "solve failed");
		return feaText({
			success: true,
			material: mat?.name,
			designLoad_N: r.designLoad,
			loadFactor: r.loadFactor,
			maxVonMises_MPa: (r.maxVonMises ?? 0) / 1e6,
			maxDisplacement_mm: (r.maxDisp ?? 0) * 1000,
			safetyFactor: feaSafetyFactor(r),
			targetSafetyFactor: r.targetSF,
			pass: r.pass,
			verdict: r.pass ? "PASS — structure meets the target margin" : "FAIL — increase structure or reduce load",
		});
	},
);

// =============================================================================
// Design / Optimization Tools (Design-tab parity)
// =============================================================================

// Genetic optimizer — evolve airfoil geometry for an objective. Mirrors the
// Design-tab OptimizationPanel (same runOptimization), reachable by an agent.
registerTool(
	"optimize_airfoil",
	{
		airfoil: z.string().describe('Base airfoil, e.g. "NACA 2412"'),
		preset: z
			.enum(["cruise-efficiency", "low-speed-climb", "min-drag", "glider"])
			.optional()
			.describe("Named preset (sets objective + constraints + active variables)"),
		objective: z
			.enum(["maximize_ld", "minimize_drag", "maximize_cl", "maximize_ld_range"])
			.optional()
			.describe("Optimization objective (overrides the preset's)"),
		targetCL: z.number().optional().describe("Target CL for L/D and min-drag objectives"),
		Re: z.number().optional().describe("Reynolds number (default 1e6 / the preset's)"),
		Mach: z.number().optional().describe("Mach number (default 0 / the preset's)"),
		generations: z.number().optional().describe("Max GA generations (default 15)"),
		population: z.number().optional().describe("Population size (default 20)"),
	},
	async (args) => {
		const { airfoil, preset, objective, targetCL, Re, Mach, generations, population } =
			args as Record<string, unknown>;
		try {
			const { runOptimizationHeadless } = await import("../optimization/headless");
			const { exportAirfoilDat } = await import("../core/airfoil");
			const base = createAirfoil(String(airfoil));
			const res = await runOptimizationHeadless(base, {
				preset: preset as string | undefined,
				objective: objective as
					| "maximize_ld"
					| "minimize_drag"
					| "maximize_cl"
					| "maximize_ld_range"
					| undefined,
				targetCL: targetCL as number | undefined,
				Re: Re as number | undefined,
				Mach: Mach as number | undefined,
				maxGenerations: generations as number | undefined,
				populationSize: population as number | undefined,
			});
			const structured = {
				baseAirfoil: base.name,
				target: res.target,
				activeVariables: res.activeVariables,
				best: res.best,
				improvementRatio: res.improvementRatio,
				generations: res.history.length,
				fitnessHistory: res.history,
				optimizedDat: exportAirfoilDat(res.bestAirfoil),
			};
			const text = `Optimized ${base.name} (${res.target.objective}): fitness ${res.best.fitness.toFixed(2)} (${res.improvementRatio.toFixed(3)}× gen-0), CL=${res.best.CL?.toFixed(3) ?? "—"} CD=${res.best.CD?.toFixed(5) ?? "—"} L/D=${res.best.LD?.toFixed(1) ?? "—"}`;
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify(structured, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Mach sweep — hold alpha + Re, vary Mach (CLI `machsweep` parity).
registerTool(
	"mach_sweep",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha: z.number().describe("Fixed angle of attack in degrees"),
		Re: z.number().describe("Fixed Reynolds number"),
		mach_min: z.number().optional().describe("Sweep start Mach (default 0)"),
		mach_max: z.number().optional().describe("Sweep end Mach (default 0.6)"),
		mach_step: z.number().optional().describe("Mach increment (default 0.1)"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine (xfoil/neuralfoil show the Mach effect; analytical does not)"),
	},
	async (args) => {
		const { airfoil, alpha, Re, mach_min = 0, mach_max = 0.6, mach_step = 0.1, engine = "auto" } =
			args as Record<string, unknown>;
		try {
			const { getAnalysisService } = await import("../analysis/index");
			const airfoilObj = createAirfoil(String(airfoil));
			const polar = await getAnalysisService().generateMachSweep(
				airfoilObj,
				Number(alpha),
				Number(Re),
				{ min: Number(mach_min), max: Number(mach_max), step: Number(mach_step) },
				{ engine: engine as EngineType },
			);
			const points = polar.points.map((p) => ({
				Mach: p.Mach,
				CL: p.CL,
				CD: p.CD,
				CM: p.CM,
				LD: safeLD(p.CL, p.CD),
			}));
			const text = `Mach sweep ${airfoilObj.name} (α=${alpha}°, Re=${Number(Re).toExponential(2)}): ${points.length} points, Mach ${mach_min}→${mach_max}`;
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify({ airfoil: airfoilObj.name, alpha, Re, source: polar.source, points }, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Flap hinge moment (real viscous XFOIL FMOM) — CLI `hmom` parity.
registerTool(
	"hinge_moment",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		hinge: z.number().optional().describe("Flap hinge x/c location (default 0.75)"),
		deflection: z.number().optional().describe("Flap deflection in degrees (default 0)"),
		Mach: z.number().optional().describe("Mach number (default 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default 9)"),
	},
	async (args) => {
		const { airfoil, alpha, Re, hinge = 0.75, deflection = 0, Mach = 0, Ncrit = 9 } =
			args as Record<string, unknown>;
		try {
			const { XfoilWrapper } = await import("../analysis/xfoil/wrapper");
			const airfoilObj = createAirfoil(String(airfoil));
			const hm = await new XfoilWrapper().getHingeMoment(
				airfoilObj,
				Number(alpha),
				Number(Re),
				Number(hinge),
				Number(deflection),
				{ Mach: Number(Mach), Ncrit: Number(Ncrit) },
			);
			if (!hm.converged) {
				return { content: [{ type: "text", text: "Error: XFOIL did not converge — no hinge moment" }], isError: true };
			}
			const structured = { airfoil: airfoilObj.name, alpha, Re, hinge, deflection, Ch: hm.Ch, xForce: hm.xForce, yForce: hm.yForce };
			const text = `Hinge moment ${airfoilObj.name} (α=${alpha}°, hinge x/c=${Number(hinge).toFixed(2)}): Ch=${hm.Ch.toFixed(5)} (real viscous XFOIL FMOM)`;
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify(structured, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Geometry modification (CLI tfac/tset/camber/flap/smooth/blend parity).
registerTool(
	"modify_airfoil",
	{
		operation: z
			.enum(["thickness_scale", "thickness_set", "camber_scale", "flap", "smooth", "blend"])
			.describe("Modification: thickness_scale(×), thickness_set(%), camber_scale(×), flap(deg), smooth, blend"),
		airfoil: z.string().describe("Base airfoil (NACA or name)"),
		amount: z.number().optional().describe("thickness_scale/camber_scale: factor · thickness_set: % · flap: degrees · smooth: strength 0-1"),
		hinge: z.number().optional().describe("flap hinge x/c (default 0.75)"),
		iterations: z.number().optional().describe("smooth iterations (default 2)"),
		airfoil2: z.string().optional().describe("blend: the second airfoil"),
		weight: z.number().optional().describe("blend weight 0-1 (0=first, 1=second, default 0.5)"),
	},
	async (args) => {
		const { operation, airfoil, amount, hinge = 0.75, iterations = 2, airfoil2, weight = 0.5 } =
			args as Record<string, unknown>;
		try {
			const { exportAirfoilDat } = await import("../core/airfoil");
			const { applyModification, smoothSurface, blendAirfoils } = await import("../core/geometry");
			const base = createAirfoil(String(airfoil));
			let out: Airfoil;
			switch (operation) {
				case "thickness_scale":
					out = applyModification(base, "thickness_scale", { thicknessFactor: Number(amount ?? 1) }).airfoil;
					break;
				case "thickness_set":
					out = applyModification(base, "thickness_set", { targetThickness: Number(amount ?? 12) / 100 }).airfoil;
					break;
				case "camber_scale":
					out = applyModification(base, "camber_scale", { camberFactor: Number(amount ?? 1) }).airfoil;
					break;
				case "flap":
					out = applyModification(base, "flap_deflection", { flapDeflection: Number(amount ?? 10), flapHingeX: Number(hinge) }).airfoil;
					break;
				case "smooth": {
					if (!base.coordinates || base.coordinates.x.length < 5) {
						return { content: [{ type: "text", text: "Error: airfoil has no coordinates to smooth" }], isError: true };
					}
					out = { ...base, name: `${base.name} (smoothed)`, coordinates: smoothSurface(base.coordinates, Number(amount ?? 0.5), Math.round(Number(iterations))) };
					break;
				}
				case "blend": {
					if (!airfoil2) return { content: [{ type: "text", text: "Error: blend needs airfoil2" }], isError: true };
					const blended = blendAirfoils(base, createAirfoil(String(airfoil2)), Number(weight));
					if (!blended) return { content: [{ type: "text", text: "Error: could not blend (missing/mismatched coordinates)" }], isError: true };
					out = blended;
					break;
				}
				default:
					return { content: [{ type: "text", text: `Error: unknown operation "${operation}"` }], isError: true };
			}
			const structured = {
				operation,
				name: out.name,
				points: out.coordinates?.x.length ?? 0,
				dat: exportAirfoilDat(out),
			};
			return { content: [{ type: "text", text: `Modified ${base.name} → ${out.name} (${structured.points} pts)` }, { type: "text", text: JSON.stringify(structured, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Export the four headline polar figures as PNG/SVG (Figure Studio parity).
registerTool(
	"export_figures",
	{
		airfoil: z.string().describe("NACA designation or airfoil name"),
		Re: z.number().describe("Reynolds number"),
		format: z.enum(["png", "svg"]).optional().describe("Figure format (default png)"),
		alpha_start: z.number().optional().describe("Sweep start alpha (default -5)"),
		alpha_end: z.number().optional().describe("Sweep end alpha (default 15)"),
		alpha_step: z.number().optional().describe("Alpha step (default 0.5)"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine"),
		dir: z.string().optional().describe("Output directory (default: a temp dir)"),
	},
	async (args) => {
		const {
			airfoil,
			Re,
			format = "png",
			alpha_start = -5,
			alpha_end = 15,
			alpha_step = 0.5,
			engine = "auto",
			dir,
		} = args as Record<string, unknown>;
		try {
			const { writePolarFigures, defaultExportBaseName } = await import("../visualization/figure-export");
			const { tmpdir } = await import("os");
			const { join } = await import("path");
			const airfoilObj = createAirfoil(String(airfoil));
			const polar = await generatePolar(
				airfoilObj,
				{ start: Number(alpha_start), end: Number(alpha_end), step: Number(alpha_step) },
				Number(Re),
				{ engine: engine as EngineType },
			);
			const outDir = dir ? String(dir) : join(tmpdir(), "aerotui-figures");
			const paths = await writePolarFigures(
				polar,
				defaultExportBaseName(airfoilObj.name, Number(Re)),
				outDir,
				format as "png" | "svg",
			);
			return {
				content: [
					{ type: "text", text: `Wrote ${paths.length} ${String(format).toUpperCase()} figures to ${outDir}` },
					{ type: "text", text: JSON.stringify({ format, dir: outDir, figures: paths }, null, 2) },
				],
			};
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Design snapshots (Design-tab history/compare parity) — git-backed store.
registerTool(
	"design_list_snapshots",
	{},
	async () => {
		try {
			const { listSnapshots } = await import("../tui/design-snapshots");
			const snaps = listSnapshots();
			return { content: [{ type: "text", text: `${snaps.length} snapshot(s)` }, { type: "text", text: JSON.stringify(snaps, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_save_snapshot",
	{
		airfoil: z.string().describe("Airfoil to snapshot (NACA or name)"),
		alpha: z.number().optional().describe("Analysis alpha for the stored result (default 5)"),
		Re: z.number().optional().describe("Reynolds number (default 1e6)"),
		note: z.string().optional().describe("One-line note"),
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine"),
	},
	async (args) => {
		const { airfoil, alpha = 5, Re = 1e6, note, engine = "auto" } = args as Record<string, unknown>;
		try {
			const { saveSnapshot } = await import("../tui/design-snapshots");
			const airfoilObj = createAirfoil(String(airfoil));
			let result: Awaited<ReturnType<typeof analyze>> | undefined;
			try {
				result = await analyze(airfoilObj, { alpha: Number(alpha), Re: Number(Re) }, { engine: engine as EngineType });
			} catch {
				// geometry-only snapshot
			}
			const snap = saveSnapshot(airfoilObj, { result, note: note as string | undefined });
			return { content: [{ type: "text", text: `Saved snapshot ${snap.id} (${snap.name})` }, { type: "text", text: JSON.stringify(snap, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_restore_snapshot",
	{
		id: z.string().describe("Snapshot id (see design_list_snapshots)"),
	},
	async (args) => {
		const { id } = args as Record<string, unknown>;
		try {
			const { restoreSnapshot } = await import("../tui/design-snapshots");
			const { exportAirfoilDat } = await import("../core/airfoil");
			const a = restoreSnapshot(String(id));
			if (!a) return { content: [{ type: "text", text: `Error: no snapshot "${id}"` }], isError: true };
			return { content: [{ type: "text", text: `Restored ${id} (${a.name})` }, { type: "text", text: JSON.stringify({ name: a.name, points: a.coordinates?.x.length ?? 0, dat: exportAirfoilDat(a) }, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_compare_snapshots",
	{
		idA: z.string().describe("First snapshot id"),
		idB: z.string().describe("Second snapshot id"),
	},
	async (args) => {
		const { idA, idB } = args as Record<string, unknown>;
		try {
			const { listSnapshots, restoreSnapshot } = await import("../tui/design-snapshots");
			const { computeGeometryProperties } = await import("../core/geometry");
			const a = restoreSnapshot(String(idA));
			const b = restoreSnapshot(String(idB));
			if (!a || !b) return { content: [{ type: "text", text: `Error: could not restore ${!a ? idA : idB}` }], isError: true };
			const ga = a.coordinates ? computeGeometryProperties(a.coordinates) : null;
			const gb = b.coordinates ? computeGeometryProperties(b.coordinates) : null;
			const snaps = listSnapshots();
			const sa = snaps.find((s) => s.id === String(idA))?.result;
			const sb = snaps.find((s) => s.id === String(idB))?.result;
			const cmp = {
				a: { id: idA, name: a.name, geometry: ga, result: sa },
				b: { id: idB, name: b.name, geometry: gb, result: sb },
				geometryDelta: ga && gb ? { maxThickness: gb.maxThickness - ga.maxThickness, maxCamber: gb.maxCamber - ga.maxCamber, teThickness: gb.teThickness - ga.teThickness } : null,
				resultDelta: sa && sb ? { CL: sb.CL - sa.CL, CD: sb.CD - sa.CD, LD: safeLD(sb.CL, sb.CD) - safeLD(sa.CL, sa.CD) } : null,
			};
			return { content: [{ type: "text", text: `Compared ${idA} → ${idB}` }, { type: "text", text: JSON.stringify(cmp, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// =============================================================================
// Diagnostics / Config / Learn (agent-facing meta tools)
// =============================================================================

// Dependency / environment status (CLI `doctor` parity) — lets an agent check
// what analysis backends are actually installed before choosing an engine.
registerTool(
	"env_doctor",
	{},
	async () => {
		try {
			const { getDependencyReport } = await import("../integrations/deps/checker");
			const report = getDependencyReport();
			const missingNames = Object.entries(report.dependencies)
				.filter(([, d]) => !d.installed)
				.map(([k]) => k);
			const text = report.allRequiredInstalled
				? `All required dependencies installed${missingNames.length ? ` (optional missing: ${missingNames.join(", ")})` : ""}.`
				: `Missing required dependencies — check the report.`;
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify(report, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Is the real NeuralFoil ML engine available (vs the analytical fallback)?
registerTool(
	"neuralfoil_status",
	{},
	async () => {
		try {
			const { verifyNeuralFoilImport, neuralFoilPython } = await import("../integrations/neuralfoil/installer");
			const python = neuralFoilPython();
			const available = python ? verifyNeuralFoilImport() : false;
			const text = available
				? `NeuralFoil ML available (${python})`
				: "NeuralFoil ML not installed — analysis falls back to the analytical estimate. Install with: aerotui neuralfoil install";
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify({ available, python }, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// The resolved configuration (defaults < config.toml) — engine, analysis defaults,
// autoEngine, figure defaults. Read side of the settings surface.
registerTool(
	"get_config",
	{},
	async () => {
		try {
			const { loadConfig } = await import("../config/loader");
			const cfg = loadConfig();
			return { content: [{ type: "text", text: "Resolved AeroTUI config (built-in defaults < ~/.config/aerotui/config.toml)" }, { type: "text", text: JSON.stringify(cfg, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Learn curriculum outline (the in-app theory + tool manuals).
registerTool(
	"learn_list_modules",
	{},
	async () => {
		try {
			const { COURSE } = await import("../learn/content");
			const outline = COURSE.modules.map((m) => ({
				id: m.id,
				title: m.title,
				subtitle: m.subtitle,
				level: m.level,
				minutes: m.minutes,
				sections: m.sections.map((s) => ({ id: s.id, title: s.title, summary: s.summary })),
			}));
			return { content: [{ type: "text", text: `${COURSE.title}: ${outline.length} modules` }, { type: "text", text: JSON.stringify(outline, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// A single Learn section's content (structured blocks) by id.
registerTool(
	"learn_get_section",
	{
		section: z.string().describe('Section id, ideally "moduleId/sectionId" (bare ids are NOT unique across modules — e.g. "use" appears in 3)'),
	},
	async (args) => {
		const { section } = args as Record<string, unknown>;
		try {
			const { COURSE } = await import("../learn/content");
			const raw = String(section);
			// "moduleId/sectionId" disambiguates — bare ids collide across modules
			// (use/why/what appear 3-4× each), so first-match-wins returned the
			// WRONG section for a bare ambiguous id.
			const [modId, secId] = raw.includes("/")
				? [raw.slice(0, raw.indexOf("/")), raw.slice(raw.indexOf("/") + 1)]
				: [undefined, raw];
			for (const m of COURSE.modules) {
				if (modId && m.id !== modId) continue;
				const s = m.sections.find((x) => x.id === secId);
				if (s) {
					return { content: [{ type: "text", text: `${m.id}/${s.id} — ${m.title} › ${s.title}` }, { type: "text", text: JSON.stringify({ module: m.id, moduleTitle: m.title, section: s.id, sectionTitle: s.title, summary: s.summary, blocks: s.blocks }, null, 2) }] };
				}
			}
			const known = COURSE.modules
				.flatMap((m) => m.sections.filter((s) => s.id.includes(raw)).map((s) => `${m.id}/${s.id}`))
				.slice(0, 8);
			return {
				content: [{
					type: "text",
					text: `Error: no section "${raw}"${known.length ? ` — did you mean: ${known.join(", ")}?` : " (see learn_list_modules)"}`,
				}],
				isError: true,
			};
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

if (!LAZY_ROUTER_MODE) {
// =============================================================================
// Resource Providers
// =============================================================================

// List of available NACA airfoils.
// SDK signature is resource(NAME, URI, handler) — this used to pass (uri, description),
// so the uri landed in the name slot and every resource read 404'd.
server.resource(
	"naca-airfoils",
	"airfoil://naca",
	async () => {
		const nacaAirfoils = [
			"NACA 0006", "NACA 0009", "NACA 0012", "NACA 0015", "NACA 0018",
			"NACA 2412", "NACA 2415", "NACA 2418",
			"NACA 4412", "NACA 4415", "NACA 4418",
			"NACA 6409", "NACA 6412",
			"NACA 23012", "NACA 23015", "NACA 23018",
		];

		return {
			contents: [{
				uri: "airfoil://naca",
				mimeType: "text/plain",
				text: nacaAirfoils.join("\n"),
			}],
		};
	}
);

// Default analysis settings
server.resource(
	"analysis-defaults",
	"settings://defaults",
	async () => {
		const defaults = {
			Re: 1000000,
			Mach: 0,
			Ncrit: 9,
			alpha_range: { start: -5, end: 15, step: 0.5 },
			engine: "auto",
		};

		return {
			contents: [{
				uri: "settings://defaults",
				mimeType: "application/json",
				text: JSON.stringify(defaults, null, 2),
			}],
		};
	}
);

// Analysis documentation
server.resource(
	"analysis-docs",
	"docs://analysis",
	async () => {
		const docs = `
# Aerodynamic Analysis Guide

## Key Parameters

- **Reynolds Number (Re)**: Ratio of inertial to viscous forces. Higher Re = thinner boundary layer.
  - Model aircraft: 50,000 - 500,000
  - Full-scale light aircraft: 1,000,000 - 5,000,000
  - Transport aircraft: 10,000,000+

- **Angle of Attack (α)**: Angle between chord line and freestream velocity.

- **Mach Number**: Flight speed relative to speed of sound. Use 0 for low-speed analysis.

- **N-crit (Ncrit)**: Transition criterion. Lower = earlier transition.
  - 9: Clean wind tunnel
  - 5-7: Free flight

## Aerodynamic Coefficients

- **CL (Lift Coefficient)**: Non-dimensional lift
- **CD (Drag Coefficient)**: Non-dimensional drag
- **CM (Moment Coefficient)**: Non-dimensional pitching moment
- **L/D (Lift-to-Drag Ratio)**: Aerodynamic efficiency

## Analysis Engines

- **NeuralFoil**: Fast ML-based analysis (~1ms), good for optimization
- **XFOIL**: Panel method with viscous BL, higher fidelity (50-500ms)
- **Auto**: Selects best engine based on conditions
`;

		return {
			contents: [{
				uri: "docs://analysis",
				mimeType: "text/markdown",
				text: docs.trim(),
			}],
		};
	}
);

} // End of legacy mode tool registrations

// =============================================================================
// (The old lazy-mode duplicate-handler block lived here: ~580 lines of hand-
// written skinny copies of the real tools, drifted from them (hardcoded
// alpha steps, missing engine/output params). registerTool now lands every
// REAL handler in TOOL_HANDLERS in both modes, so the duplicates are gone —
// one tool, one handler, one behaviour.
// =============================================================================

// =============================================================================
// Server Startup
// =============================================================================

export async function startMcpServer() {
	const transport = new StdioServerTransport();
	await server.connect(transport);

	console.error("AeroTUI MCP Server started");
}

// The lazy-router tool catalogue is also the canonical tool list — export it so a
// test can pin the agent-facing MCP_TOOLS registry against it (they must match, or
// agents browse a stale catalogue). See mcp/tools-registry.parity.test.ts.
export { TOOL_REGISTRY };

// Auto-start ONLY when executed directly (`bun run src/mcp/server.ts`), not on
// import — so `aerotui --mcp` calls startMcpServer() explicitly and tests can read
// the exports without connecting a stdio transport.
if (import.meta.main) {
	startMcpServer().catch((error) => {
		console.error("Failed to start MCP server:", error);
		process.exit(1);
	});
}
