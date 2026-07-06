/**
 * AeroTUI MCP Server
 *
 * Model Context Protocol server for AI agent integration.
 * Exposes aerodynamic analysis tools to AI assistants via Lazy Router pattern.
 *
 * Instead of exposing all 31 tools at once (which overwhelms local LLMs),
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
import { VaultManager, initVault, getVaultManager } from "../core/vault";
import { VSPService, checkVSPAvailability } from "../integrations/openvsp/service";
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
import { getDataDir } from "../core/paths";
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
// When false, expose all 31 tools directly (default, for Claude/large models)
// Set AEROTUI_MCP_LAZY=true to enable lazy mode for local models
const LAZY_ROUTER_MODE = process.env.AEROTUI_MCP_LAZY === "true";

if (LAZY_ROUTER_MODE) {
	console.error("AeroTUI MCP Server: Lazy Router mode (3 meta-tools for local LLMs)");
} else {
	console.error("AeroTUI MCP Server: Standard mode (all 31 tools)");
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
		{ name: "analyze_airfoil", summary: "Single-point analysis at alpha/Re", description: "Analyze airfoil at a single operating point. Returns CL, CD, CM, L/D.", parameters: "airfoil (string), alpha (number), Re (number), Mach? (number), engine? (auto|neuralfoil|xfoil)" },
		{ name: "generate_polar", summary: "Alpha sweep polar generation", description: "Generate polar (CL vs CD curve) over alpha range.", parameters: "airfoil (string), Re (number), alpha_start? (-5), alpha_end? (15), alpha_step? (1)" },
		{ name: "compare_airfoils", summary: "Compare multiple airfoils", description: "Compare performance of multiple airfoils at same conditions.", parameters: "airfoils (string[]), alpha (number), Re (number)" },
		{ name: "analyze_stall", summary: "Stall characteristics analysis", description: "Analyze stall behavior and characteristics.", parameters: "airfoil (string), Re (number), alpha_start? (-2), alpha_end? (20)" },
		{ name: "generate_cl_polar", summary: "CL-sweep polar (CSEQ mode)", description: "Generate polar by sweeping target CL values.", parameters: "airfoil (string), Re (number), cl_start? (0), cl_end? (1.5), cl_step? (0.1)" },
		{ name: "get_cp_distribution", summary: "Pressure coefficient distribution", description: "Get Cp distribution over airfoil surface.", parameters: "airfoil (string), alpha (number), Re (number)" },
		{ name: "get_bl_data", summary: "Boundary layer data", description: "Get boundary layer properties (delta*, theta, Cf, H).", parameters: "airfoil (string), alpha (number), Re (number)" },
	],
	geometry: [
		{ name: "generate_naca", summary: "Generate NACA airfoil coordinates", description: "Generate NACA 4-digit airfoil geometry.", parameters: "designation (string, e.g., '2412')" },
		{ name: "export_coordinates", summary: "Export airfoil coordinates", description: "Export airfoil in .dat or JSON format.", parameters: "airfoil (string), format? (dat|json)" },
		{ name: "list_airfoils", summary: "List available airfoils", description: "List all available NACA airfoils.", parameters: "(none)" },
		{ name: "analyze_inviscid", summary: "Inviscid panel analysis", description: "Run inviscid (no boundary layer) analysis.", parameters: "airfoil (string), alpha (number)" },
		{ name: "inverse_design", summary: "Inverse design (MDES/QDES)", description: "Design airfoil to match target Cp distribution.", parameters: "airfoil (string), mode (mdes|qdes), alpha? (5), Re? (1e6)" },
	],
	batch: [
		{ name: "batch_analyze", summary: "Batch analysis at multiple Re", description: "Run polar sweeps at multiple Reynolds numbers.", parameters: "airfoil (string), alpha_range ({start, end, step}), Re_list (number[])" },
		{ name: "sensitivity_analysis", summary: "Sensitivity to geometry changes", description: "Analyze sensitivity of aero coefficients to geometry parameters.", parameters: "baseline_airfoil (string), alpha (number), Re (number), variables (thickness|camber|camber_pos)[]" },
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
			const normalizedArgs: Record<string, unknown> = {};
			for (const [key, val] of Object.entries(args || {})) {
				if (val && typeof val === "object" && !Array.isArray(val)) {
					const obj = val as Record<string, unknown>;
					const objKeys = Object.keys(obj);

					// Check for common malformed patterns from local models
					if ("value" in obj) {
						// Pattern 2 & 3: {"value": X} or {"type": "string", "value": X}
						normalizedArgs[key] = obj.value;
					} else if (key in obj) {
						// Pattern 1: {"name": {"name": X}}
						normalizedArgs[key] = obj[key];
					} else if ("default" in obj) {
						normalizedArgs[key] = obj.default;
					} else if (objKeys.length === 1) {
						// Pattern 4, 5, 6: Single key-value pair patterns
						// e.g., {"ClarkY Test Wing": "ClarkY Test Wing"} or {"8": "8"} or {"TestWing": true}
						const innerKey = objKeys[0];
						const innerVal = obj[innerKey];

						// Pattern 6: {"TestWing": true} - value as key, true as value
						if (innerVal === true || innerVal === false) {
							// The key IS the value - try to parse as number
							const numVal = Number(innerKey);
							normalizedArgs[key] = !isNaN(numVal) ? numVal : innerKey;
						} else if (innerKey === innerVal || innerKey === String(innerVal)) {
							// Pattern 4 & 5: key and value are the same
							const numVal = Number(innerKey);
							normalizedArgs[key] = !isNaN(numVal) ? numVal : innerKey;
						} else {
							// Otherwise use the inner value
							const numVal = Number(innerVal);
							normalizedArgs[key] = typeof innerVal === "string" && !isNaN(numVal) ? numVal : innerVal;
						}
					} else {
						// Keep as-is if no recognized pattern
						normalizedArgs[key] = val;
					}
				} else {
					normalizedArgs[key] = val;
				}
			}

			// Log normalization for debugging
			console.error(`[execute_tool] ${tool_name}`);
			console.error(`  Raw args: ${JSON.stringify(args)}`);
			console.error(`  Normalized: ${JSON.stringify(normalizedArgs)}`);

			// Dispatch to the actual handler
			try {
				const handler = TOOL_HANDLERS[tool_name];
				if (!handler) {
					return {
						content: [{ type: "text", text: `Handler not implemented for: ${tool_name}` }],
						isError: true,
					};
				}
				return await handler(normalizedArgs);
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
const TOOL_HANDLERS: Record<string, ToolHandler> = {};

// Helper to register a tool: stores handler for lazy mode, registers with server for legacy mode
function registerTool(
	name: string,
	schema: Record<string, ZodType>,
	handler: ToolHandler,
) {
	// Always register handler for lazy router
	TOOL_HANDLERS[name] = handler;

	// Only register with server in legacy mode
	if (!LAZY_ROUTER_MODE) {
		server.tool(name, schema, async (args) => handler(args as Record<string, unknown>));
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
		engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine"),
		fallback: z.boolean().optional().describe("Enable NeuralFoil fallback on XFOIL failure"),
		validate: z.boolean().optional().describe("Validate results for physical plausibility"),
		output_format: z.enum(["text", "json", "both"]).optional().describe("Output format"),
	},
	async (args) => {
		const { airfoil, alpha, Re, Mach = 0, Ncrit = 9, xtr_top, xtr_bot, engine = "auto", fallback = false, validate = false, output_format = "both" } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const result = await analyze(
				airfoilObj,
				{ alpha: alpha as number, Re: Re as number, Mach: Mach as number, Ncrit: Ncrit as number, xtrTop: xtr_top as number | undefined, xtrBot: xtr_bot as number | undefined },
				{ engine: engine as EngineType, fallbackToNeuralFoil: fallback as boolean },
			);

			let validationWarnings: string[] = [];
			if (validate) {
				const validation = validateAeroResult(result);
				if (!validation.valid) validationWarnings = validation.warnings;
			}

			const structuredResult = {
				airfoil: airfoilObj.name,
				conditions: { alpha, Re, Mach, Ncrit, engine: result.source },
				results: { CL: result.CL, CD: result.CD, CM: result.CM, LD: result.CL / result.CD },
				transition: { top_xtr: result.Top_Xtr, bot_xtr: result.Bot_Xtr },
				confidence: result.analysis_confidence,
				validation: validationWarnings.length > 0 ? validationWarnings : undefined,
			};

			const text = `Analysis: ${airfoil} | α=${alpha}° Re=${(Re as number).toExponential(2)} | CL=${result.CL.toFixed(4)} CD=${result.CD.toFixed(5)} L/D=${(result.CL / result.CD).toFixed(1)}`;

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
		alpha_step: z.number().default(1).describe("Angle of attack step"),
		Re: z.number().describe("Reynolds number"),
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
			alpha_step = 1,
			Re,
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

			const polar = await generatePolar(
				airfoilObj,
				{ start: alphaStartNum, end: alphaEndNum, step: alphaStepNum },
				reNum,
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
					LD: p.CL / p.CD,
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
				const ld = point.CL / point.CD;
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
// Legacy Mode: Direct Tool Registration (skip in lazy router mode)
// =============================================================================
if (!LAZY_ROUTER_MODE) {

// Compare multiple airfoils
server.tool(
	"compare_airfoils",
	{
		airfoils: z.array(z.string()).describe("List of airfoil names to compare"),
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

			for (const name of airfoils) {
				const airfoil = createAirfoil(name);
				const result = await analyze(airfoil, { alpha, Re });
				results.push({ name, ...result });
			}

			// Sort by L/D
			results.sort((a, b) => b.CL / b.CD - a.CL / a.CD);

			// Structured output
			const structuredResult = {
				conditions: { alpha, Re },
				results: results.map((r) => ({
					airfoil: r.name,
					CL: r.CL,
					CD: r.CD,
					CM: r.CM,
					LD: r.CL / r.CD,
				})),
				ranking: {
					best_LD: { airfoil: results[0].name, LD: results[0].CL / results[0].CD },
					best_CL: results.reduce((a, b) => (a.CL > b.CL ? a : b)).name,
					lowest_CD: results.reduce((a, b) => (a.CD < b.CD ? a : b)).name,
				},
			};

			let table = "Airfoil        CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results) {
				const ld = r.CL / r.CD;
				table += `${r.name.padEnd(14)} ${r.CL.toFixed(4).padStart(7)}  ${r.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${r.CM.toFixed(4).padStart(7)}\n`;
			}

			const text = `
Airfoil Comparison at α = ${alpha}°, Re = ${Re.toExponential(2)}
${"═".repeat(55)}

${table}

Best L/D: ${results[0].name} with L/D = ${(results[0].CL / results[0].CD).toFixed(1)}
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
server.tool(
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
server.tool(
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
server.tool(
	"list_airfoils",
	{
		query: z.string().optional().describe("Search query to filter airfoils"),
		category: z.string().optional().describe("Filter by category (e.g., symmetric, general-aviation, laminar)"),
		limit: z.number().optional().describe("Max results (default: 50)"),
	},
	async ({ query, category, limit = 50 }) => {
		try {
			await ensureDatabaseInitialized();

			let entries: AirfoilEntry[];
			if (query) {
				entries = await searchAirfoilsAsync(query, { limit });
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
			entries = entries.slice(0, limit);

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
server.tool(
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

			const result = await xfoil.analyze(airfoilObj, {
				alpha,
				Re,
				Mach,
				Ncrit,
			});

			if (!result.cpDistribution) {
				return {
					content: [
						{ type: "text", text: "Error: Cp distribution not available" },
					],
					isError: true,
				};
			}

			const cp = result.cpDistribution;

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
  CL = ${result.CL.toFixed(4)}
  CD = ${result.CD.toFixed(5)}
  CM = ${result.CM.toFixed(4)}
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
server.tool(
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
				table += "  x/c      δ*[mm]    θ[mm]      Cf        H\n";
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
  Stagnation: x/c = ${blData.separation.stagnationPoint?.toFixed(4) || "N/A"}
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
server.tool(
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
			const baseline = await xfoil.analyze(airfoilObj, { alpha, Re });

			if (!baseline.cpDistribution) {
				return {
					content: [{ type: "text", text: "Error: Could not get baseline Cp" }],
					isError: true,
				};
			}

			// Create target Cp (optionally scaled)
			const baseCp = cpToTargetCp(baseline.cpDistribution);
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
server.tool(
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
server.tool(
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
server.tool(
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
				const ld = p.CL / p.CD;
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

server.tool(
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
		engine: z.enum(["auto", "neuralfoil", "xfoil"]).optional().describe("Analysis engine"),
	},
	async ({ airfoil, alpha_range, Re_list, Mach = 0, engine = "auto" }) => {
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

				// Extract key metrics
				const CLmax = Math.max(...polar.points.map((p) => p.CL));
				const LDs = polar.points.map((p) => ({ ld: p.CL / p.CD, alpha: p.alpha }));
				const maxLD = LDs.reduce((a, b) => (a.ld > b.ld ? a : b));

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

server.tool(
	"sensitivity_analysis",
	{
		baseline_airfoil: z.string().describe("Baseline NACA designation or airfoil name"),
		alpha: z.number().describe("Angle of attack for analysis"),
		Re: z.number().describe("Reynolds number"),
		variables: z.array(z.enum(["thickness", "camber", "camber_pos"])).describe("Variables to analyze sensitivity for"),
		delta: z.number().optional().describe("Perturbation size (default: 0.01 = 1%)"),
	},
	async ({ baseline_airfoil, alpha, Re, variables, delta = 0.01 }) => {
		try {
			// Parse baseline airfoil
			const baseAirfoil = createAirfoil(baseline_airfoil);

			// Analyze baseline
			const baseResult = await analyze(baseAirfoil, { alpha, Re });

			const sensitivities: Array<{
				variable: string;
				dCL: number;
				dCD: number;
				dLD: number;
			}> = [];

			// For NACA 4-digit, perturb each parameter
			const nacaMatch = baseline_airfoil.match(/NACA\s*(\d)(\d)(\d{2})/i);
			if (!nacaMatch) {
				return {
					content: [{ type: "text", text: "Sensitivity analysis requires NACA 4-digit airfoil format" }],
					isError: true,
				};
			}

			const [, m, p, t] = nacaMatch;
			const maxCamber = Number.parseInt(m) / 100;
			const camberPos = Number.parseInt(p) / 10;
			const thickness = Number.parseInt(t) / 100;

			for (const variable of variables) {
				let perturbedDesignation: string;

				if (variable === "thickness") {
					const newT = Math.round((thickness + delta) * 100);
					perturbedDesignation = `NACA ${m}${p}${String(newT).padStart(2, "0")}`;
				} else if (variable === "camber") {
					const newM = Math.min(9, Math.max(0, Math.round((maxCamber + delta) * 100)));
					perturbedDesignation = `NACA ${newM}${p}${t}`;
				} else if (variable === "camber_pos") {
					const newP = Math.min(9, Math.max(1, Math.round((camberPos + delta) * 10)));
					perturbedDesignation = `NACA ${m}${newP}${t}`;
				} else {
					continue;
				}

				const perturbedAirfoil = createAirfoil(perturbedDesignation);
				const perturbedResult = await analyze(perturbedAirfoil, { alpha, Re });

				const dCL = (perturbedResult.CL - baseResult.CL) / delta;
				const dCD = (perturbedResult.CD - baseResult.CD) / delta;
				const baseLD = baseResult.CL / baseResult.CD;
				const perturbedLD = perturbedResult.CL / perturbedResult.CD;
				const dLD = (perturbedLD - baseLD) / delta;

				sensitivities.push({ variable, dCL, dCD, dLD });
			}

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

Baseline: CL = ${baseResult.CL.toFixed(4)}, CD = ${baseResult.CD.toFixed(5)}, L/D = ${(baseResult.CL / baseResult.CD).toFixed(1)}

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

// Initialize vault manager for polar storage
const vaultDir = join(getDataDir(), "vault");
if (!existsSync(vaultDir)) {
	mkdirSync(vaultDir, { recursive: true });
}
const vault = initVault(vaultDir);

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
server.tool(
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
	async ({ airfoil, Re, polar, notes, tags }) => {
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
	},
);

// List polars from vault
server.tool(
	"vault_list_polars",
	{
		airfoil: z.string().optional().describe("Filter by airfoil name"),
		limit: z.number().optional().describe("Max results (default: 20)"),
	},
	async ({ airfoil, limit = 20 }) => {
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
	},
);

// Get a specific polar
server.tool(
	"vault_get_polar",
	{
		id: z.string().describe("Polar ID"),
	},
	async ({ id }) => {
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
							LD: p.CL / p.CD,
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
	},
);

// Delete a polar
server.tool(
	"vault_delete_polar",
	{
		id: z.string().describe("Polar ID to delete"),
	},
	async ({ id }) => {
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
	},
);

// Export a polar
server.tool(
	"vault_export_polar",
	{
		id: z.string().describe("Polar ID to export"),
		format: z.enum(["csv", "json", "xfoil"]).describe("Export format"),
	},
	async ({ id, format }) => {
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
					lines.push(`${p.alpha.toFixed(2)},${p.CL.toFixed(6)},${p.CD.toFixed(6)},${p.CM.toFixed(6)},${(p.CL / p.CD).toFixed(2)}`);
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
	},
);

// =============================================================================
// OpenVSP Tools
// =============================================================================

// Create a new VSP model
server.tool(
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

// Add a wing to the model
server.tool(
	"vsp_add_wing",
	{
		name: z.string().optional().describe("Wing name (default: 'Main Wing')"),
		span: z.number().describe("Total wingspan in meters"),
		rootChord: z.number().describe("Root chord length in meters"),
		tipChord: z.number().optional().describe("Tip chord length in meters (default: same as root)"),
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
						tipChord: tipChord || rootChord,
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
server.tool(
	"vsp_add_fuselage",
	{
		name: z.string().optional().describe("Fuselage name (default: 'Fuselage')"),
		length: z.number().describe("Fuselage length in meters"),
		diameter: z.number().describe("Maximum fuselage diameter in meters"),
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
server.tool(
	"vsp_save_model",
	{
		filepath: z.string().describe("Output path for .vsp3 file"),
	},
	async ({ filepath }) => {
		try {
			// Check for temp session model (used by sequential MCP calls)
			const tempSessionPath = join(require("os").tmpdir(), "aerotui-vsp-session.vsp3");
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
server.tool(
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
server.tool(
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
server.tool(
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
				const tempSessionPath = join(require("os").tmpdir(), "aerotui-vsp-session.vsp3");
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
server.tool(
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
server.tool(
	"vsp_load_model",
	{
		filepath: z.string().describe("Path to .vsp3 model file"),
	},
	async ({ filepath }) => {
		try {
			const model = await vspService.loadModel(filepath);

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
server.tool(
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
server.tool(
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
server.tool(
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
} // End of legacy-only server.tool registrations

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
	return g.success && g.data && g.data.length > 0 ? g.data[0].id : null;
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
		const mat = material
			? FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(material.toLowerCase()))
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
		const mat = material
			? FEA_MATERIALS.find((m) => m.name.toLowerCase().includes(material.toLowerCase()))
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

if (!LAZY_ROUTER_MODE) {
// =============================================================================
// Resource Providers
// =============================================================================

// List of available NACA airfoils
server.resource(
	"airfoil://naca",
	"List of common NACA airfoil designations",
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
	"settings://defaults",
	"Default analysis settings for AeroTUI",
	async () => {
		const defaults = {
			Re: 1000000,
			Mach: 0,
			Ncrit: 9,
			alpha_range: { start: -5, end: 15, step: 1 },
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
	"docs://analysis",
	"Documentation for aerodynamic analysis concepts",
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
// Lazy Mode Handler Registration (for execute_tool dispatcher)
// =============================================================================

// Register ALL tool handlers for lazy mode
if (LAZY_ROUTER_MODE) {

	// =========================================================================
	// Analysis Tool Handlers
	// =========================================================================

	TOOL_HANDLERS["compare_airfoils"] = async (args) => {
		const { airfoils, alpha = 5, Re, output_format = "both" } = args as Record<string, unknown>;
		try {
			const results = [];
			for (const name of airfoils as string[]) {
				const airfoil = createAirfoil(name);
				const result = await analyze(airfoil, { alpha: alpha as number, Re: Re as number });
				results.push({ name, ...result });
			}
			results.sort((a, b) => b.CL / b.CD - a.CL / a.CD);

			const structuredResult = {
				conditions: { alpha, Re },
				results: results.map((r) => ({ airfoil: r.name, CL: r.CL, CD: r.CD, CM: r.CM, LD: r.CL / r.CD })),
				ranking: {
					best_LD: { airfoil: results[0].name, LD: results[0].CL / results[0].CD },
					best_CL: results.reduce((a, b) => (a.CL > b.CL ? a : b)).name,
					lowest_CD: results.reduce((a, b) => (a.CD < b.CD ? a : b)).name,
				},
			};

			let table = "Airfoil        CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const r of results) {
				const ld = r.CL / r.CD;
				table += `${r.name.padEnd(14)} ${r.CL.toFixed(4).padStart(7)}  ${r.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${r.CM.toFixed(4).padStart(7)}\n`;
			}
			const text = `Airfoil Comparison at α = ${alpha}°, Re = ${(Re as number).toExponential(2)}\n${"═".repeat(55)}\n\n${table}\nBest L/D: ${results[0].name} with L/D = ${(results[0].CL / results[0].CD).toFixed(1)}`;

			if (output_format === "json") return { content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }] };
			if (output_format === "text") return { content: [{ type: "text", text }] };
			return { content: [{ type: "text", text }, { type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(structuredResult, null, 2)}` }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["analyze_stall"] = async (args) => {
		const { airfoil, Re, alpha_start = -2, alpha_end = 20 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const polar = await generatePolar(airfoilObj, { start: alpha_start as number, end: alpha_end as number, step: 0.5 }, Re as number);
			const stall = detectStall(polar);
			const summary = getStallAnalysisSummary(polar);
			const text = `${summary}\n${stall ? `\nStall Details:\n  Type: ${stall.stallType}\n  Severity: ${stall.severity}\n  Alpha: ${stall.stallAlpha.toFixed(1)}°\n  CL at stall: ${stall.stallCL.toFixed(3)}\n  CL_max (prior): ${stall.clMaxPrior.toFixed(3)}` : "No stall detected in range."}`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["generate_cl_polar"] = async (args) => {
		const { airfoil, Re, cl_start = 0, cl_end = 1.5, cl_step = 0.1, Mach = 0 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const result = await generateCLPolarWithXfoil(airfoilObj, { start: cl_start as number, end: cl_end as number, step: cl_step as number }, Re as number, { Mach: Mach as number });

			let table = "CL       α[°]     CD        L/D      CM\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const p of result.points) {
				const ld = p.CL / p.CD;
				table += `${p.CL.toFixed(4).padStart(7)}  ${p.alpha.toFixed(2).padStart(7)}  ${p.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${p.CM.toFixed(4).padStart(7)}\n`;
			}
			const text = `CL-Sweep Polar for ${airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nRe = ${(Re as number).toExponential(2)}, Mach = ${Mach}\nCL range: ${cl_start} to ${cl_end} (step ${cl_step})\n\n${table}\nConverged: ${result.converged ? "Yes" : "No"} (${result.convergenceStats?.convergedCount || 0}/${result.convergenceStats?.totalPoints || 0} points)`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["get_cp_distribution"] = async (args) => {
		const { airfoil, alpha, Re, Mach = 0, Ncrit = 9 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const xfoil = new XfoilWrapper();
			const result = await xfoil.analyze(airfoilObj, { alpha: alpha as number, Re: Re as number, Mach: Mach as number, Ncrit: Ncrit as number });
			if (!result.cpDistribution) return { content: [{ type: "text", text: "Error: Cp distribution not available" }], isError: true };

			const cp = result.cpDistribution;
			let upperTable = "x/c       Cp\n";
			for (let i = 0; i < Math.min(cp.x.length, 20); i++) {
				upperTable += `${cp.x[i].toFixed(4).padStart(6)}  ${cp.cpUpper[i].toFixed(4).padStart(7)}\n`;
			}
			if (cp.x.length > 20) upperTable += "...\n";
			let lowerTable = "x/c       Cp\n";
			for (let i = 0; i < Math.min(cp.x.length, 20); i++) {
				lowerTable += `${cp.x[i].toFixed(4).padStart(6)}  ${cp.cpLower[i].toFixed(4).padStart(7)}\n`;
			}
			if (cp.x.length > 20) lowerTable += "...\n";

			const text = `Cp Distribution for ${airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nα = ${alpha}°, Re = ${(Re as number).toExponential(2)}, Mach = ${Mach}\n\nUpper Surface (${cp.x.length} points):\n${upperTable}\nLower Surface (${cp.x.length} points):\n${lowerTable}\nAerodynamic Results:\n  CL = ${result.CL.toFixed(4)}\n  CD = ${result.CD.toFixed(5)}\n  CM = ${result.CM.toFixed(4)}`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["get_bl_data"] = async (args) => {
		const { airfoil, alpha, Re, Mach = 0, Ncrit = 9 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const blData = await getBoundaryLayerData(airfoilObj, alpha as number, Re as number, { Mach: Mach as number, Ncrit: Ncrit as number });

			const formatSurface = (points: typeof blData.upper, name: string) => {
				let table = `${name} Surface (${points.length} points):\n  x/c      δ*[mm]    θ[mm]      Cf        H\n`;
				for (const p of points.slice(0, 10)) {
					table += `  ${p.x.toFixed(4).padStart(6)}  ${(p.deltaStar * 1000).toFixed(3).padStart(8)}  ${(p.theta * 1000).toFixed(4).padStart(8)}  ${p.Cf.toFixed(5).padStart(8)}  ${p.H.toFixed(2).padStart(6)}\n`;
				}
				if (points.length > 10) table += "  ...\n";
				return table;
			};

			const text = `Boundary Layer Data for ${airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nα = ${alpha}°, Re = ${(Re as number).toExponential(2)}\n\n${formatSurface(blData.upper, "Upper")}\n${formatSurface(blData.lower, "Lower")}\n\nSeparation:\n  Upper: ${blData.separation.upperSeparation ? `x/c = ${blData.separation.upperSeparation.toFixed(3)}` : "None"}\n  Lower: ${blData.separation.lowerSeparation ? `x/c = ${blData.separation.lowerSeparation.toFixed(3)}` : "None"}\n  Stagnation: x/c = ${blData.separation.stagnationPoint?.toFixed(4) || "N/A"}`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["analyze_inviscid"] = async (args) => {
		const { airfoil, alpha } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const result = await analyzeInviscid(airfoilObj, alpha as number);
			const text = `Inviscid Analysis: ${airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━\nα = ${alpha}° (no boundary layer)\n\nResults:\n  CL = ${result.CL.toFixed(4)}\n  CM = ${result.CM.toFixed(4)}\n\nNote: No CD (requires viscous boundary layer)`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["inverse_design"] = async (args) => {
		const { airfoil, mode, alpha = 5, Re = 1e6, cp_scale = 1.0 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const xfoil = new XfoilWrapper();
			const baseline = await xfoil.analyze(airfoilObj, { alpha: alpha as number, Re: Re as number });
			if (!baseline.cpDistribution) return { content: [{ type: "text", text: "Error: Could not get baseline Cp" }], isError: true };

			const baseCp = cpToTargetCp(baseline.cpDistribution);
			const targetCp = (cp_scale as number) !== 1.0 ? scaleCpDistribution(baseCp, cp_scale as number) : baseCp;
			const result = (mode as string) === "mdes"
				? await designWithMdes(airfoilObj, targetCp, Re as number)
				: await designWithQdes(airfoilObj, targetCp, Re as number);

			const text = `Inverse Design Result: ${(mode as string).toUpperCase()}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nBaseline: ${airfoil}\nDesign alpha: ${alpha}°, Re = ${(Re as number).toExponential(2)}\nCp scale: ${cp_scale}\n\nResult:\n  Converged: ${result.converged ? "Yes" : "No"}\n  Iterations: ${result.iterations}\n  RMS Error: ${result.rmsError.toFixed(6)}\n\nNew Airfoil: ${result.airfoil.name}\n  Points: ${result.airfoil.coordinates?.x.length || 0}`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	// =========================================================================
	// Geometry Tool Handlers
	// =========================================================================

	TOOL_HANDLERS["generate_naca"] = async (args) => {
		const { designation } = args as { designation: string };
		try {
			const digits = designation.replace(/\D/g, "");
			const airfoil = generateNACA4(digits);
			const text = `Generated NACA ${digits}\n${"═".repeat(30)}\n\nName: ${airfoil.name}\nSource: ${airfoil.source}\n\nGeometry:\n  Max thickness: ${((airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%\n  Max camber: ${((airfoil.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%\n  Camber location: ${((airfoil.metadata?.maxCamberLocation ?? 0) * 100).toFixed(0)}%\n\nKulfan Parameters:\n  Upper weights: [${airfoil.kulfan?.upper_weights.map((w) => w.toFixed(3)).join(", ")}]\n  Lower weights: [${airfoil.kulfan?.lower_weights.map((w) => w.toFixed(3)).join(", ")}]\n  TE thickness: ${(airfoil.kulfan?.TE_thickness ?? 0).toFixed(4)}\n\nCoordinates: ${airfoil.coordinates?.x.length ?? 0} points`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["export_coordinates"] = async (args) => {
		const { airfoil, format = "dat" } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			if (format === "dat") {
				const dat = exportAirfoilDat(airfoilObj);
				return { content: [{ type: "text", text: dat }] };
			} else {
				const json = JSON.stringify({ name: airfoilObj.name, coordinates: airfoilObj.coordinates, kulfan: airfoilObj.kulfan }, null, 2);
				return { content: [{ type: "text", text: json }] };
			}
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["list_airfoils"] = async (args) => {
		const { query, category, limit = 50 } = args as Record<string, unknown>;
		try {
			await ensureDatabaseInitialized();
			let entries: AirfoilEntry[];
			if (query) {
				entries = await searchAirfoilsAsync(query as string, { limit: limit as number });
			} else {
				entries = await getAirfoilDatabaseAsync();
			}
			if (category) {
				const lowerCat = (category as string).toLowerCase();
				entries = entries.filter(e => e.category.toLowerCase() === lowerCat);
			}
			entries = entries.slice(0, limit as number);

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
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify({ count: results.length, airfoils: results }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	// =========================================================================
	// Batch Tool Handlers
	// =========================================================================

	TOOL_HANDLERS["batch_analyze"] = async (args) => {
		const { airfoil, alpha_range, Re_list, Mach = 0, engine = "auto" } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const range = alpha_range as { start: number; end: number; step: number };
			const results: Array<{ Re: number; points: number; CLmax: number; LDmax: number; alphaLDmax: number }> = [];

			for (const Re of Re_list as number[]) {
				const polar = await generatePolar(airfoilObj, range, Re, { Mach: Mach as number, engine: engine as EngineType });
				const CLmax = Math.max(...polar.points.map((p) => p.CL));
				const LDs = polar.points.map((p) => ({ ld: p.CL / p.CD, alpha: p.alpha }));
				const maxLD = LDs.reduce((a, b) => (a.ld > b.ld ? a : b));
				results.push({ Re, points: polar.points.length, CLmax, LDmax: maxLD.ld, alphaLDmax: maxLD.alpha });
			}

			let table = "Re           Points   CL_max    L/D_max   α_L/Dmax\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const r of results) {
				table += `${r.Re.toExponential(2).padStart(10)}   ${String(r.points).padStart(6)}   ${r.CLmax.toFixed(3).padStart(7)}   ${r.LDmax.toFixed(1).padStart(7)}   ${r.alphaLDmax.toFixed(1).padStart(8)}°\n`;
			}

			const text = `Batch Analysis: ${airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━\nAlpha: ${range.start}° to ${range.end}° (step ${range.step}°)\nMach: ${Mach}\nReynolds numbers: ${(Re_list as number[]).length}\n\n${table}\n\nAnalysis complete: ${results.length} polars generated`;
			const jsonData = { airfoil, alpha_range: range, Mach, results };
			return { content: [{ type: "text", text }, { type: "text", text: "```json\n" + JSON.stringify(jsonData, null, 2) + "\n```" }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["sensitivity_analysis"] = async (args) => {
		const { baseline_airfoil, alpha, Re, variables, delta = 0.01 } = args as Record<string, unknown>;
		try {
			const baseAirfoil = createAirfoil(baseline_airfoil as string);
			const baseResult = await analyze(baseAirfoil, { alpha: alpha as number, Re: Re as number });

			const nacaMatch = (baseline_airfoil as string).match(/NACA\s*(\d)(\d)(\d{2})/i);
			if (!nacaMatch) return { content: [{ type: "text", text: "Sensitivity analysis requires NACA 4-digit airfoil format" }], isError: true };

			const [, m, p, t] = nacaMatch;
			const maxCamber = Number.parseInt(m) / 100;
			const camberPos = Number.parseInt(p) / 10;
			const thickness = Number.parseInt(t) / 100;
			const sensitivities: Array<{ variable: string; dCL: number; dCD: number; dLD: number }> = [];

			for (const variable of variables as string[]) {
				let perturbedDesignation: string;
				if (variable === "thickness") {
					const newT = Math.round((thickness + (delta as number)) * 100);
					perturbedDesignation = `NACA ${m}${p}${String(newT).padStart(2, "0")}`;
				} else if (variable === "camber") {
					const newM = Math.min(9, Math.max(0, Math.round((maxCamber + (delta as number)) * 100)));
					perturbedDesignation = `NACA ${newM}${p}${t}`;
				} else if (variable === "camber_pos") {
					const newP = Math.min(9, Math.max(1, Math.round((camberPos + (delta as number)) * 10)));
					perturbedDesignation = `NACA ${m}${newP}${t}`;
				} else continue;

				const perturbedAirfoil = createAirfoil(perturbedDesignation);
				const perturbedResult = await analyze(perturbedAirfoil, { alpha: alpha as number, Re: Re as number });
				const dCL = (perturbedResult.CL - baseResult.CL) / (delta as number);
				const dCD = (perturbedResult.CD - baseResult.CD) / (delta as number);
				const baseLD = baseResult.CL / baseResult.CD;
				const perturbedLD = perturbedResult.CL / perturbedResult.CD;
				const dLD = (perturbedLD - baseLD) / (delta as number);
				sensitivities.push({ variable, dCL, dCD, dLD });
			}

			let table = "Variable       dCL/d(var)    dCD/d(var)    d(L/D)/d(var)\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const s of sensitivities) {
				table += `${s.variable.padEnd(12)}   ${s.dCL.toFixed(4).padStart(10)}   ${s.dCD.toFixed(6).padStart(12)}   ${s.dLD.toFixed(2).padStart(13)}\n`;
			}
			const text = `Sensitivity Analysis: ${baseline_airfoil}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nα = ${alpha}°, Re = ${(Re as number).toExponential(2)}\nPerturbation: ${((delta as number) * 100).toFixed(1)}%\n\nBaseline: CL = ${baseResult.CL.toFixed(4)}, CD = ${baseResult.CD.toFixed(5)}, L/D = ${(baseResult.CL / baseResult.CD).toFixed(1)}\n\n${table}\n\nInterpretation:\n- Positive dCL: increasing variable increases lift\n- Positive dLD: increasing variable improves efficiency`;
			return { content: [{ type: "text", text }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	// =========================================================================
	// Vault Tool Handlers
	// =========================================================================

	// Lazy init vault for lazy mode
	const lazyVaultDir = join(getDataDir(), "vault");
	if (!existsSync(lazyVaultDir)) {
		mkdirSync(lazyVaultDir, { recursive: true });
	}
	const lazyVault = initVault(lazyVaultDir);

	// Initialize workspace
	(async () => {
		try {
			const ws = await lazyVault.loadWorkspace();
			if (!ws) await lazyVault.initializeWorkspace("AeroTUI Vault");
		} catch { /* will init on first use */ }
	})();

	TOOL_HANDLERS["vault_save_polar"] = async (args) => {
		const { airfoil, Re, polar, notes, tags } = args as Record<string, unknown>;
		try {
			let ws = lazyVault.getWorkspace();
			if (!ws) { ws = await lazyVault.loadWorkspace(); if (!ws) ws = await lazyVault.initializeWorkspace("AeroTUI Vault"); }

			const airfoilObj = createAirfoil(airfoil as string);
			const history = await lazyVault.importAirfoil(airfoilObj);
			const polarObj: Polar = {
				airfoil: airfoilObj, Re: Re as number, Mach: 0, Ncrit: 9,
				points: (polar as Array<{ alpha: number; CL: number; CD: number; CM?: number }>).map(p => ({
					// Caller supplies only CL/CD/CM; don't fabricate CDp/transition or claim XFOIL.
					alpha: p.alpha, CL: p.CL, CD: p.CD, CM: p.CM ?? 0, Top_Xtr: Number.NaN, Bot_Xtr: Number.NaN, source: "analytical" as const,
				})),
				source: "xfoil", timestamp: new Date(),
			};
			const stored = await lazyVault.storePolar(polarObj, history.rootId, (notes as string) || "");
			if (tags && (tags as string[]).length > 0) await lazyVault.updatePolarMeta(stored.id, { tags: tags as string[] });

			return { content: [{ type: "text", text: JSON.stringify({ id: stored.id, saved: true, airfoil, Re, points: (polar as unknown[]).length, notes: notes || "" }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error saving polar: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vault_list_polars"] = async (args) => {
		const { airfoil, limit = 20 } = args as Record<string, unknown>;
		try {
			let ws = lazyVault.getWorkspace();
			if (!ws) { ws = await lazyVault.loadWorkspace(); if (!ws) return { content: [{ type: "text", text: "Vault not initialized. Save a polar first." }] }; }

			let polars = lazyVault.listPolars();
			if (airfoil) {
				const lower = (airfoil as string).toLowerCase();
				polars = polars.filter(p => p.polar.airfoil.name.toLowerCase().includes(lower));
			}
			polars = polars.slice(0, limit as number);

			const results = polars.map(p => ({ id: p.id, airfoil: p.polar.airfoil.name, Re: p.polar.Re, points: p.polar.points.length, createdAt: p.createdAt.toISOString(), notes: p.notes || "", tags: p.tags || [], pinned: p.pinned || false }));
			return { content: [{ type: "text", text: JSON.stringify({ count: results.length, polars: results }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error listing polars: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vault_get_polar"] = async (args) => {
		const { id } = args as { id: string };
		try {
			let ws = lazyVault.getWorkspace();
			if (!ws) ws = await lazyVault.loadWorkspace();
			const polar = lazyVault.getPolar(id);
			if (!polar) return { content: [{ type: "text", text: `Polar not found: ${id}` }], isError: true };

			return { content: [{ type: "text", text: JSON.stringify({
				id: polar.id, airfoil: polar.polar.airfoil.name, Re: polar.polar.Re, Mach: polar.polar.Mach, Ncrit: polar.polar.Ncrit,
				source: polar.polar.source, createdAt: polar.createdAt.toISOString(), notes: polar.notes, tags: polar.tags,
				points: polar.polar.points.map(p => ({ alpha: p.alpha, CL: p.CL, CD: p.CD, CM: p.CM, LD: p.CL / p.CD })),
				characteristics: polar.characteristics,
			}, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error getting polar: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vault_delete_polar"] = async (args) => {
		const { id } = args as { id: string };
		try {
			let ws = lazyVault.getWorkspace();
			if (!ws) ws = await lazyVault.loadWorkspace();
			const deleted = await lazyVault.deletePolar(id);
			return { content: [{ type: "text", text: JSON.stringify({ deleted, id }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error deleting polar: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vault_export_polar"] = async (args) => {
		const { id, format } = args as { id: string; format: string };
		try {
			let ws = lazyVault.getWorkspace();
			if (!ws) ws = await lazyVault.loadWorkspace();
			const stored = lazyVault.getPolar(id);
			if (!stored) return { content: [{ type: "text", text: `Polar not found: ${id}` }], isError: true };

			const polar = stored.polar;
			let content: string;

			if (format === "json") {
				content = JSON.stringify({ airfoil: polar.airfoil.name, Re: polar.Re, Mach: polar.Mach, Ncrit: polar.Ncrit, points: polar.points }, null, 2);
			} else if (format === "xfoil") {
				const lines = [
					"XFOIL         Version 6.99", "", `Calculated polar for: ${polar.airfoil.name}`, "",
					" 1 1 Reynolds number fixed          Mach number fixed", "",
					"xtrf =   1.000 (top)        1.000 (bottom)",
					`Mach =   ${polar.Mach.toFixed(3)}     Re =     ${polar.Re.toExponential(3)}     Ncrit =   ${polar.Ncrit.toFixed(3)}`, "",
					"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr",
					"  ------ -------- --------- --------- -------- -------- --------",
				];
				for (const p of polar.points) {
					const g = (v: number | undefined, d: number, w: number): string => (v != null && Number.isFinite(v) ? v.toFixed(d) : "---").padStart(w);
					lines.push(`  ${g(p.alpha, 3, 6)} ${g(p.CL, 4, 8)} ${g(p.CD, 5, 9)} ${g(p.CDp, 5, 9)} ${g(p.CM, 4, 8)} ${g(p.Top_Xtr, 4, 8)} ${g(p.Bot_Xtr, 4, 8)}`);
				}
				content = lines.join("\n");
			} else {
				// CSV
				const lines = [`# Polar for ${polar.airfoil.name}`, `# Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit}`, "alpha,CL,CD,CM,L/D"];
				for (const p of polar.points) {
					lines.push(`${p.alpha.toFixed(2)},${p.CL.toFixed(6)},${p.CD.toFixed(6)},${p.CM.toFixed(6)},${(p.CL / p.CD).toFixed(2)}`);
				}
				content = lines.join("\n");
			}

			return { content: [{ type: "text", text: JSON.stringify({ format, content }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error exporting polar: ${error}` }], isError: true }; }
	};

	// =========================================================================
	// VSP Tool Handlers
	// =========================================================================

	TOOL_HANDLERS["vsp_create_model"] = async (args) => {
		const { name = "AeroTUI Design" } = args as { name?: string };
		try {
			const model = await vspService.createModel(name);
			return { content: [{ type: "text", text: JSON.stringify({ success: true, name: model.name, version: model.version, message: `Created OpenVSP model: ${name}` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_add_wing"] = async (args) => {
		const { name = "Main Wing", span, rootChord, tipChord, sweep, dihedral, twist, airfoilFile } = args as Record<string, unknown>;
		try {
			if (!vspService.getCurrentModel()) await vspService.createModel("AeroTUI Design");
			const wingId = await vspService.addWing({ name: name as string, span: span as number, rootChord: rootChord as number, tipChord: tipChord as number, sweep: sweep as number, dihedral: dihedral as number, twist: twist as number, airfoilFile: airfoilFile as string });
			return { content: [{ type: "text", text: JSON.stringify({ success: true, wingId, name, span, rootChord, tipChord: tipChord || rootChord, message: `Added wing '${name}' with span ${span}m` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_add_fuselage"] = async (args) => {
		const { name = "Fuselage", length, diameter } = args as Record<string, unknown>;
		try {
			if (!vspService.getCurrentModel()) await vspService.createModel("AeroTUI Design");
			const fuseId = await vspService.addFuselage({ name: name as string, length: length as number, diameter: diameter as number });
			return { content: [{ type: "text", text: JSON.stringify({ success: true, fuselageId: fuseId, name, length, diameter, message: `Added fuselage '${name}'` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_save_model"] = async (args) => {
		const { filepath } = args as { filepath: string };
		try {
			await vspService.saveModel(filepath);
			return { content: [{ type: "text", text: JSON.stringify({ success: true, filepath, message: `Saved model to ${filepath}` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_set_wing_airfoil"] = async (args) => {
		const { wingId, airfoil, sectionIndex = 0 } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const datContent = exportAirfoilDat(airfoilObj);
			const tempDir = join(getDataDir(), "temp");
			if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });
			const datPath = join(tempDir, `${airfoilObj.name.replace(/\s+/g, "_")}.dat`);
			const fs = await import("node:fs/promises");
			await fs.writeFile(datPath, datContent);
			await vspService.importAirfoilToWing(wingId as string, datPath, sectionIndex as number);

			return { content: [{ type: "text", text: JSON.stringify({ success: true, wingId, airfoil: airfoilObj.name, sectionIndex, datPath, message: `Applied ${airfoilObj.name} airfoil to wing section ${sectionIndex}` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error setting airfoil: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_export_model"] = async (args) => {
		const { filepath, format } = args as { filepath: string; format: string };
		try {
			const model = vspService.getCurrentModel();
			if (!model) return { content: [{ type: "text", text: "No model loaded. Load or create a model first." }], isError: true };
			const outputPath = await vspService.exportModel({ outputPath: filepath, format: format as "stl" | "obj" | "step" | "iges" | "dxf" | "svg" });
			return { content: [{ type: "text", text: JSON.stringify({ success: true, format, filepath: outputPath, message: `Exported model to ${format.toUpperCase()} format` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error exporting model: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_open_gui"] = async (args) => {
		const { filepath } = args as { filepath?: string };
		try {
			const status = await checkVSPAvailability();
			if (!status.available && !status.executablePath) {
				return { content: [{ type: "text", text: "OpenVSP GUI not found." }], isError: true };
			}

			let modelPath = filepath;
			if (modelPath?.startsWith("~/")) modelPath = join(homedir(), modelPath.slice(2));
			if (!modelPath) {
				const tempSessionPath = join(require("os").tmpdir(), "aerotui-vsp-session.vsp3");
				if (existsSync(tempSessionPath)) modelPath = tempSessionPath;
			}

			const vspPaths = [status.executablePath, join(homedir(), ".local/bin/vsp"), "/usr/bin/vsp"].filter(Boolean) as string[];
			const vspExe = vspPaths.find(p => existsSync(p));
			if (!vspExe) return { content: [{ type: "text", text: "OpenVSP executable not found." }], isError: true };

			const localLib = join(homedir(), ".local", "lib");
			const ldPath = process.env.LD_LIBRARY_PATH ? `${localLib}:${process.env.LD_LIBRARY_PATH}` : localLib;
			const proc = Bun.spawn([vspExe, ...(modelPath ? [modelPath] : [])], {
				cwd: homedir(), stdin: "ignore", stdout: "ignore", stderr: "ignore",
				env: { ...process.env, LD_LIBRARY_PATH: ldPath, FLTK_BACKEND: "x11", XDG_SESSION_TYPE: "x11" },
			});
			proc.unref?.();

			return { content: [{ type: "text", text: JSON.stringify({ success: true, executable: vspExe, modelPath: modelPath || "empty", message: `Opened OpenVSP GUI` }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_check_status"] = async () => {
		try {
			const status = await checkVSPAvailability();
			return { content: [{ type: "text", text: JSON.stringify({ available: status.available, pythonApiAvailable: status.pythonApiAvailable, vspaeroAvailable: status.vspaeroAvailable, version: status.version, executablePath: status.executablePath, pythonPath: status.pythonPath }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_load_model"] = async (args) => {
		let { filepath } = args as { filepath: string };
		try {
			if (filepath?.startsWith("~/")) filepath = join(homedir(), filepath.slice(2));
			const model = await vspService.loadModel(filepath);
			return { content: [{ type: "text", text: JSON.stringify({ loaded: true, name: model.name, filePath: model.filePath, components: model.geometries.map(g => ({ id: g.id, name: g.name, type: g.type })), version: model.version }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_list_components"] = async () => {
		try {
			const model = vspService.getCurrentModel();
			if (!model) return { content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }], isError: true };
			return { content: [{ type: "text", text: JSON.stringify({ modelName: model.name, components: model.geometries.map(g => ({ id: g.id, name: g.name, type: g.type, parent: g.parent, children: g.children })) }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_extract_airfoil"] = async (args) => {
		const { componentId, station } = args as { componentId: string; station: number };
		try {
			const model = vspService.getCurrentModel();
			if (!model) return { content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }], isError: true };

			const component = model.geometries.find(g => g.id === componentId);
			if (!component) return { content: [{ type: "text", text: `Component not found: ${componentId}` }], isError: true };
			if (component.type !== "WING") return { content: [{ type: "text", text: `Component is not a wing: ${component.type}` }], isError: true };

			const status = await checkVSPAvailability();
			if (!status.pythonApiAvailable) {
				return { content: [{ type: "text", text: JSON.stringify({
					error: "OpenVSP Python API not available", componentId, componentName: component.name, station,
					message: "Airfoil extraction requires OpenVSP with Python API support. Install OpenVSP and the openvsp Python module.",
				}, null, 2) }], isError: true };
			}

			const { extractAirfoilFromWing } = await import("../integrations/openvsp/service");
			const result = await extractAirfoilFromWing(componentId, station);
			if (!result.success || !result.data) return { content: [{ type: "text", text: `Error extracting airfoil: ${result.error || "Unknown error"}` }], isError: true };

			const { x, y, name } = result.data;
			return { content: [{ type: "text", text: JSON.stringify({ componentId, componentName: component.name, station, airfoilName: name, coordinates: { x, y }, numPoints: x.length }, null, 2) }] };
		} catch (error) { return { content: [{ type: "text", text: `Error extracting airfoil: ${error}` }], isError: true }; }
	};

	TOOL_HANDLERS["vsp_run_vspaero"] = async (args) => {
		const { alpha, mach = 0, analysisType = "vortex_lattice" } = args as Record<string, unknown>;
		try {
			const model = vspService.getCurrentModel();
			if (!model) return { content: [{ type: "text", text: "No model loaded. Use vsp_load_model first." }], isError: true };

			const results = await vspService.runVSPAero({ alpha: alpha as number | number[], mach: mach as number, analysisType: analysisType as "panel" | "vortex_lattice" });

			let table = "Alpha[°]    CL       CDi       CMy       E\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
			for (const r of results.results) {
				table += `${r.alpha.toFixed(2).padStart(7)}  ${r.CL.toFixed(4).padStart(7)}  ${r.CDi.toFixed(5).padStart(8)}  ${r.CMy.toFixed(4).padStart(8)}  ${r.E.toFixed(3).padStart(6)}\n`;
			}
			const text = `VSPAero Analysis Results\n━━━━━━━━━━━━━━━━━━━━━━━━\nModel: ${model.name}\nMach: ${mach}\nMethod: ${analysisType}\nAnalysis time: ${results.analysisTime.toFixed(1)}s\n\n${table}`;
			return { content: [{ type: "text", text }, { type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(results, null, 2)}` }] };
		} catch (error) { return { content: [{ type: "text", text: `Error running VSPAero: ${error}` }], isError: true }; }
	};

	console.error("AeroTUI: Registered all tool handlers for lazy mode");
}

// =============================================================================
// Server Startup
// =============================================================================

async function main() {
	const transport = new StdioServerTransport();
	await server.connect(transport);

	console.error("AeroTUI MCP Server started");
}

main().catch((error) => {
	console.error("Failed to start MCP server:", error);
	process.exit(1);
});
