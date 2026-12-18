/**
 * AeroTUI MCP Server
 *
 * Model Context Protocol server for AI agent integration.
 * Exposes aerodynamic analysis tools to AI assistants via Lazy Router pattern.
 *
 * Instead of exposing all registered tools at once (which overwhelms local LLMs),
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
import { OwnedStdioServerTransport } from "./stdio-lifecycle";
import { createMcpCfdHandlers } from "./cfd-tools";
import { cfdCoefficientReply, cfdMcpAccounting, cfdMcpAlphas, cfdMcpError, cfdMcpMetadata } from "./cfd-coefficient-response";
import { isCfdEngine } from "../core/engines";
import { polarAlphas } from "../core/sweep";
import { registerCfdResources } from "./cfd-resources";
import { ErrorCode, McpError, type ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { z, type ZodType } from "zod";
import { AEROTUI_VERSION } from "../version";
import { TOOL_CATALOG, deriveParameters, type MCPToolParameter } from "./catalog";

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
import { cfdPointFailure, cfdPolarFailure } from "../core/cfd-status";
import { tryAnalyzePolar, POLAR_CHARACTERISTICS_NOTE } from "../core/polar";
import { analyze, generatePolar, generatePolarSweep } from "../analysis/router";
import type { AeroResult, Airfoil, EngineType, KulfanParameters, Polar } from "../core/types";
import { DEFAULT_PANEL_PARAMETERS, type PanelParameters } from "../core/types";
import { VaultManager, initVault, getVaultManager } from "../core/vault";
import { VSPService, VSP_TEMP_MODEL_PATH, checkVSPAvailability, isWingType } from "../integrations/openvsp/service";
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
	type RootLocation,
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

// =============================================================================
// Server Setup
// =============================================================================

type ToolResult = {
	content: Array<{ type: "text"; text: string }>;
	isError?: boolean;
};

const server = new McpServer({
	name: "aerotui",
	version: AEROTUI_VERSION,
});
let activeTransport: OwnedStdioServerTransport | undefined;

// =============================================================================
// Lazy Router Mode
// =============================================================================
// When true, only expose 3 meta-tools for progressive discovery (for local LLMs)
// When false, expose all registered tools directly (default, for Claude/large models)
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
	console.error(`AeroTUI MCP Server: Standard mode (all ${Object.keys(TOOL_CATALOG).length} tools)`);
}

// =============================================================================
// Tool Registry for Lazy Router
// =============================================================================
// Built FROM the canonical catalogue (mcp/catalog.ts) — tool presence, summary,
// description and the parameter metadata (names/required/default/description)
// all derive from TOOL_CATALOG; parameter metadata comes from each tool's
// registered Zod schema via deriveParameters. No hand-written mirror (F3).

interface ToolMeta {
	name: string;
	summary: string;
	description: string;
	parameters: MCPToolParameter[]; // derived from the registered Zod schema
}

// Lazy-catalogue category order (the order agents see in browse_tools).
const CATALOG_CATEGORY_ORDER = ["analysis", "geometry", "batch", "vault", "vsp", "advanced"] as const;

const TOOL_REGISTRY: Record<string, ToolMeta[]> = Object.fromEntries(
	CATALOG_CATEGORY_ORDER.map((category) => [
		category,
		Object.entries(TOOL_CATALOG)
			.filter(([, entry]) => entry.category === category)
			.map(([name, entry]) => ({
				name,
				summary: entry.summary,
				description: entry.description,
				parameters: deriveParameters(entry.schema, name),
			})),
	]),
);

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
				category: z.string().optional().describe(`Category to browse: ${Object.keys(TOOL_REGISTRY).join(", ")}. Omit for overview.`),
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
				arguments: z.record(z.string(), z.any()).describe("Tool arguments as JSON object"),
			},
		},
		async ({ tool_name, arguments: args }, extra) => {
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
				return await registration.handler(parsedArgs, { signal: extra.signal });
			} catch (error) {
				return {
					content: [{ type: "text", text: formatExecuteError(tool_name, error) }],
					isError: true,
				};
			}
		},
	);
}

/**
 * A schema rejection surfaces ONE concise line (param path + message), not the
 * raw ZodError issue dump a local LLM would have to wade through.
 */
function formatExecuteError(toolName: string, error: unknown): string {
	if (error instanceof z.ZodError && error.issues.length > 0) {
		const first = error.issues[0];
		const where = first.path.length > 0 ? `${first.path.join(".")}: ` : "";
		return `Error executing ${toolName}: ${where}${first.message}`;
	}
	return `Error executing ${toolName}: ${error}`;
}

// =============================================================================
// Tool Handlers Map (used by execute_tool dispatcher)
// =============================================================================

type ToolContext = { signal?: AbortSignal };
type ToolHandler = (args: Record<string, unknown>, context?: ToolContext) => Promise<ToolResult>;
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
	handler: (args: { [K in keyof S]: z.infer<S[K]> }, context?: ToolContext) => Promise<ToolResult>,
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
			async (args: unknown, extra) => {
				return await handler(args as never, { signal: extra.signal });
			},
		);
	}
}

// =============================================================================
// Analysis Tools
// =============================================================================

// Analyze airfoil at a single point
registerTool(
	"analyze_airfoil",
	TOOL_CATALOG.analyze_airfoil.schema,
	async (args, context) => {
		const { airfoil, alpha, Re, Mach = 0, Ncrit = 9, xtr_top, xtr_bot, engine = "auto", fallback = false, validate = false, panels, bunching, te_le_ratio, output_format = "both" } = args as Record<string, unknown>;
		try {
			const airfoilObj = createAirfoil(airfoil as string);
			const result = await analyze(
				airfoilObj,
				{ alpha: alpha as number, Re: Re as number, Mach: Mach as number, Ncrit: Ncrit as number, xtrTop: xtr_top as number | undefined, xtrBot: xtr_bot as number | undefined },
				{
					engine: engine as EngineType,
					signal: context?.signal,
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
				results: {
					CL: result.CL,
					CD: result.CD,
					CM: result.CM,
					LD: result.CD ? safeLD(result.CL, result.CD) : null,
					// Truthful completion for engines that resolve partial/diverged
					// runs (CFD): completion alone does not prove convergence.
					converged: result.converged,
				},
				transition: { top_xtr: result.Top_Xtr, bot_xtr: result.Bot_Xtr },
				confidence: result.analysis_confidence,
				...(result.cfd ? { cfd: result.cfd } : {}),
				validation: validationWarnings.length > 0 ? validationWarnings : undefined,
			};

			const cfdFailure = cfdPointFailure(result);
			const text = `Analysis: ${airfoil} | α=${alpha}° Re=${(Re as number).toExponential(2)} | CL=${result.CL.toFixed(4)} CD=${result.CD.toFixed(5)} L/D=${(safeLD(result.CL, result.CD)).toFixed(1)}${result.cfd ? `\nCFD: ${result.cfd.status} | ${result.cfd.convergence} | ${result.cfd.support}\nResult: cfd-result://${result.cfd.resultId}/summary\n${result.cfd.reasons.join("; ")}` : ""}`;

			if (result.cfd) return cfdCoefficientReply(structuredResult, text, output_format, !!cfdFailure);

			if (output_format === "json") return { ...(cfdFailure ? { isError: true } : {}), content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }] };
			if (output_format === "text") return { ...(cfdFailure ? { isError: true } : {}), content: [{ type: "text", text }] };
			return { ...(cfdFailure ? { isError: true } : {}), content: [{ type: "text", text }, { type: "text", text: JSON.stringify(structuredResult, null, 2) }] };
		} catch (error) {
			if (isCfdEngine(engine)) return cfdMcpError(error);
			return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
		}
	},
);

// Generate polar (alpha sweep)
registerTool(
	"generate_polar",
	TOOL_CATALOG.generate_polar.schema,
	async (args, context) => {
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
			const customAlphas = isCfdEngine(engine)
				? cfdMcpAlphas({ start: alphaStartNum, end: alphaEndNum, step: alphaStepNum }, alphas as number[] | undefined)
				: Array.isArray(alphas)
				? (alphas as unknown[]).map(Number).filter((n) => Number.isFinite(n))
				: undefined;
			const polar = await generatePolar(
				airfoilObj,
				{ start: alphaStartNum, end: alphaEndNum, step: alphaStepNum },
				reNum,
				{
					engine: engine as EngineType,
					signal: context?.signal,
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

			if (engine === "xfoil") context?.signal?.throwIfAborted();

			// Analyze polar — NON-throwing: a 1/2/0-valid-point polar keeps its
			// dataset and reports characteristics as null with a concise note
			// (section-6 F4: short sweeps used to come back as isError, losing the
			// points the agent actually asked for).
			const chars = tryAnalyzePolar(polar);
			const characteristics = chars
				? {
						CL_max: chars.CL_max,
						alpha_CLmax: chars.alpha_CLmax,
						LD_max: chars.LD_max,
						alpha_LDmax: chars.alpha_LDmax,
						alpha_0: chars.alpha_0,
						CL_alpha: chars.CL_alpha,
						CD_min: chars.CD_min,
						CM_0: chars.CM_0,
					}
				: null;

			// Structured output (note only when characteristics are unavailable,
			// so the normal 3+ output shape is byte-for-byte unchanged)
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
					...(p.cfd ? { converged: p.converged, cfd: cfdMcpMetadata(p.cfd) } : {}),
				})),
				characteristics,
				...(chars ? {} : { note: POLAR_CHARACTERISTICS_NOTE }),
				source: polar.source,
				...(polar.cfd ? { cfd: cfdMcpAccounting(polar.cfd), cancelled: polar.cancelled, convergenceStats: polar.convergenceStats } : {}),
			};

			// Format table
			let table = "α[°]     CL       CD        L/D      CM\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const point of polar.points) {
				const ld = safeLD(point.CL, point.CD);
				table += `${point.alpha.toFixed(1).padStart(5)}  ${point.CL.toFixed(4).padStart(7)}  ${point.CD.toFixed(5).padStart(8)}  ${ld.toFixed(1).padStart(7)}  ${point.CM.toFixed(4).padStart(7)}\n`;
			}

			const cfdFailure = cfdPolarFailure(polar);
			const text = `
Polar for ${airfoilName} at Re = ${reNum.toExponential(2)}
${"═".repeat(50)}

${table}
${polar.cfd ? `CFD: ${polar.cfd.completedPoints}/${polar.cfd.requestedPoints} completed; ${polar.convergenceStats?.convergedPoints ?? 0} converged\n${polar.points.map(point => `α=${point.alpha}: ${point.cfd?.support}; result cfd-result://${point.cfd?.resultId}/summary`).join("\n")}\n${cfdMcpAccounting(polar.cfd).failures.map(failure => `α=${failure.alpha}: ${failure.error}`).join("\n")}` : ""}
${chars
	? `
Key Characteristics:
  CL_max = ${chars.CL_max.toFixed(3)} at α = ${chars.alpha_CLmax.toFixed(1)}°
  (L/D)_max = ${chars.LD_max.toFixed(1)} at α = ${chars.alpha_LDmax.toFixed(1)}°
  α_0 (zero-lift) = ${chars.alpha_0.toFixed(2)}°
  CL_α = ${chars.CL_alpha.toFixed(3)} per degree
  CD_min = ${chars.CD_min.toFixed(5)}`
	: `
Key Characteristics:
  ${POLAR_CHARACTERISTICS_NOTE}`}
`.trim();

			if (polar.cfd) return cfdCoefficientReply(structuredResult, text, output_format, !!cfdFailure, "polar");

			// Return based on output format
			if (output_format === "json") {
				return {
					...(cfdFailure ? { isError: true } : {}),
					content: [{ type: "text", text: JSON.stringify(structuredResult, null, 2) }],
				};
			} else if (output_format === "text") {
				return {
					...(cfdFailure ? { isError: true } : {}),
					content: [{ type: "text", text }],
				};
			} else {
				return {
					...(cfdFailure ? { isError: true } : {}),
					content: [
						{ type: "text", text },
						{ type: "text", text: `\n---\nStructured Data:\n${JSON.stringify(structuredResult, null, 2)}` },
					],
				};
			}
		} catch (error) {
			if (isCfdEngine(engine)) return cfdMcpError(error);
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

// Serialize every VSP handler that touches the shared session model
// (VSPService.currentModel and/or the session .vsp3). Each handler spawns a
// Python subprocess that reads and writes that file, and MCP requests dispatch
// concurrently — without serialization two ops interleave their reads/writes
// (last-writer-wins corruption) and the in-memory model can disagree with the
// file. The chain guarantees each op finishes before the next starts. It is a
// SEPARATE lock from the vault chain (vault ops keep their parallelism), and it
// only covers session-dependent work: pure probes (vsp_check_status,
// vsp_fea_list_materials) and long unrelated solves (cfd_run's OpenFOAM phase)
// never hold it (F1).
const vspOpLock = createOpLock({ waitTotalMs: OP_LOCK_VSP_WAIT_MS });
function withVSPLock<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	return vspOpLock.withLock(fn, signal);
}

// =============================================================================
// Tool registration — TOP LEVEL, both modes.
// registerTool gates the server.tool() call internally; the handlers must
// ALWAYS land in TOOL_HANDLERS or the lazy router's execute_tool reports
// "Tool not found" for every tool browse_tools just advertised. This block
// was wrapped in `if (!LAZY_ROUTER_MODE)` — 26 tools were invisible to the
// lazy router (the FEA tools below were already moved out for this exact
// reason; the rest never were).
// =============================================================================

// Mission-constrained airfoil screening over UIUC database
registerTool(
	"screen_airfoils",
	TOOL_CATALOG.screen_airfoils.schema,
	async (
		{
			Re,
			Mach,
			Ncrit,
			engine,
			objective,
			target_cl,
			min_thickness_pct,
			max_thickness_pct,
			min_camber_pct,
			max_camber_pct,
			min_clmax,
			max_abs_cm,
			category,
			query,
			alpha_start,
			alpha_end,
			alpha_step,
			max_candidates,
			top,
			output_format = "both",
		},
		context,
	) => {
		try {
			const { formatScreeningTable, screenAirfoils } = await import("../analysis/screener");
			const report = await screenAirfoils({
				Re,
				Mach,
				Ncrit,
				engine,
				objective,
				targetCl: target_cl,
				minThicknessPct: min_thickness_pct,
				maxThicknessPct: max_thickness_pct,
				minCamberPct: min_camber_pct,
				maxCamberPct: max_camber_pct,
				minClMax: min_clmax,
				maxAbsCm: max_abs_cm,
				category,
				query,
				alphaStart: alpha_start,
				alphaEnd: alpha_end,
				alphaStep: alpha_step,
				maxCandidates: max_candidates,
				top,
				signal: context?.signal,
			});
			const table = formatScreeningTable(report);
			if (output_format === "json") {
				return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
			}
			if (output_format === "text") {
				return { content: [{ type: "text", text: table }] };
			}
			return {
				content: [
					{
						type: "text",
						text: `${table}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``,
					},
				],
			};
		} catch (error) {
			return {
				content: [
					{
						type: "text",
						text: `Error screening airfoils: ${error instanceof Error ? error.message : String(error)}`,
					},
				],
				isError: true,
			};
		}
	},
);

// 3D finite-wing Prandtl Lifting-Line analysis + ISA atmosphere
registerTool(
	"analyze_wing_llt",
	TOOL_CATALOG.analyze_wing_llt.schema,
	async (
		{
			span,
			root_chord,
			aspect_ratio,
			taper_ratio,
			twist_deg,
			planform,
			airfoil,
			alpha,
			Re,
			Mach,
			airspeed_ms,
			altitude_m,
			delta_temp_k,
			engine,
			sweep,
			alpha_start,
			alpha_end,
			alpha_step,
			modes,
			output_format = "both",
		},
		context,
	) => {
		try {
			const { analyzeWingLLT, formatWingReport } = await import("../analysis/lifting-line");
			const doSweep = sweep === true || alpha_start !== undefined || alpha_end !== undefined;
			const report = await analyzeWingLLT({
				geometry: {
					span,
					rootChord: root_chord,
					aspectRatio: aspect_ratio,
					taperRatio: taper_ratio,
					twistDeg: twist_deg,
					planform,
				},
				airfoil,
				alphaDeg: alpha,
				Re,
				Mach,
				airspeedMs: airspeed_ms,
				altitudeM: altitude_m,
				deltaTempK: delta_temp_k,
				engine,
				modes,
				sweep: doSweep
					? {
							start: alpha_start ?? -4,
							end: alpha_end ?? 14,
							step: alpha_step ?? 1,
						}
					: undefined,
				signal: context?.signal,
			});
			const text = formatWingReport(report);
			if (output_format === "json") {
				return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
			}
			if (output_format === "text") {
				return { content: [{ type: "text", text }] };
			}
			return {
				content: [
					{
						type: "text",
						text: `${text}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``,
					},
				],
			};
		} catch (error) {
			return {
				content: [
					{
						type: "text",
						text: `Error analyzing 3D wing (LLT): ${error instanceof Error ? error.message : String(error)}`,
					},
				],
				isError: true,
			};
		}
	},
);

// Mission performance & Breguet range/endurance analyzer
registerTool(
	"analyze_mission_performance",
	TOOL_CATALOG.analyze_mission_performance.schema,
	async (
		{
			takeoff_mass_kg,
			propulsion_type,
			airfoil,
			span,
			root_chord,
			aspect_ratio,
			taper_ratio,
			twist_deg,
			wing_area_m2,
			cd0,
			parasite_drag_delta_cd0,
			oswald_efficiency,
			cl_max,
			battery_mass_kg,
			battery_energy_wh,
			specific_energy_wh_kg,
			fuel_mass_kg,
			bsfc_kg_per_kwh,
			tsfc_per_hr,
			propeller_efficiency,
			motor_efficiency,
			max_power_w,
			max_thrust_n,
			altitude_m,
			delta_temp_k,
			cruise_airspeed_ms,
			engine,
			output_format = "both",
		},
		context,
	) => {
		try {
			const { analyzeMissionPerformance, formatMissionReport } = await import(
				"../analysis/mission-performance"
			);
			const report = await analyzeMissionPerformance({
				aircraft: {
					takeoffMassKg: takeoff_mass_kg,
					wing:
						span !== undefined
							? {
									span,
									rootChord: root_chord,
									aspectRatio: aspect_ratio,
									taperRatio: taper_ratio,
									twistDeg: twist_deg,
									airfoil,
									engine,
								}
							: undefined,
					wingAreaM2: wing_area_m2,
					aspectRatio: aspect_ratio,
					cd0,
					parasiteDragDeltaCd0: parasite_drag_delta_cd0,
					oswaldEfficiency: oswald_efficiency,
					clMax: cl_max,
				},
				propulsion: {
					type: propulsion_type,
					batteryMassKg: battery_mass_kg,
					batteryEnergyWh: battery_energy_wh,
					specificEnergyWhKg: specific_energy_wh_kg,
					fuelMassKg: fuel_mass_kg,
					bsfcKgPerKwh: bsfc_kg_per_kwh,
					tsfcPerHr: tsfc_per_hr,
					propellerEfficiency: propeller_efficiency,
					motorEfficiency: motor_efficiency,
					maxPowerW: max_power_w,
					maxThrustN: max_thrust_n,
				},
				altitudeM: altitude_m,
				deltaTempK: delta_temp_k,
				cruiseAirspeedMs: cruise_airspeed_ms,
				signal: context?.signal,
			});
			const text = formatMissionReport(report);
			if (output_format === "json") {
				return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
			}
			if (output_format === "text") {
				return { content: [{ type: "text", text }] };
			}
			return {
				content: [
					{
						type: "text",
						text: `${text}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``,
					},
				],
			};
		} catch (error) {
			return {
				content: [
					{
						type: "text",
						text: `Error analyzing mission performance: ${error instanceof Error ? error.message : String(error)}`,
					},
				],
				isError: true,
			};
		}
	},
);

// Longitudinal static stability & coupled trim analyzer
registerTool(
	"analyze_longitudinal_stability",
	TOOL_CATALOG.analyze_longitudinal_stability.schema,
	async (
		{
			tail_area_m2,
			tail_arm_m,
			cg_position_mac,
			airfoil,
			span,
			root_chord,
			aspect_ratio,
			taper_ratio,
			wing_area_m2,
			mac_m,
			wing_cm_ac,
			wing_incidence_deg,
			tail_aspect_ratio,
			tail_efficiency,
			tail_incidence_deg,
			elevator_chord_ratio,
			max_elevator_deg,
			fuselage_cm_alpha,
			target_cl,
			engine,
			output_format = "both",
		},
		context,
	) => {
		try {
			const { analyzeLongitudinalStability, formatStabilityReport } = await import(
				"../analysis/stability"
			);
			const report = await analyzeLongitudinalStability({
				wing: {
					llt:
						span !== undefined
							? {
									span,
									rootChord: root_chord,
									aspectRatio: aspect_ratio,
									taperRatio: taper_ratio,
									airfoil,
									engine,
								}
							: undefined,
					areaM2: wing_area_m2,
					macM: mac_m,
					aspectRatio: aspect_ratio,
					cmAc: wing_cm_ac,
					incidenceDeg: wing_incidence_deg,
				},
				tail: {
					areaM2: tail_area_m2,
					armM: tail_arm_m,
					aspectRatio: tail_aspect_ratio,
					efficiency: tail_efficiency,
					incidenceDeg: tail_incidence_deg,
					elevatorChordRatio: elevator_chord_ratio,
					maxElevatorDeflectionDeg: max_elevator_deg,
				},
				cgPositionMac: cg_position_mac,
				fuselageCmAlphaPerRad: fuselage_cm_alpha,
				targetCl: target_cl,
				signal: context?.signal,
			});
			const text = formatStabilityReport(report);
			if (output_format === "json") {
				return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
			}
			if (output_format === "text") {
				return { content: [{ type: "text", text }] };
			}
			return {
				content: [
					{
						type: "text",
						text: `${text}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``,
					},
				],
			};
		} catch (error) {
			return {
				content: [
					{
						type: "text",
						text: `Error analyzing longitudinal stability: ${error instanceof Error ? error.message : String(error)}`,
					},
				],
				isError: true,
			};
		}
	},
);

// Compare multiple airfoils
registerTool(
	"compare_airfoils",
	TOOL_CATALOG.compare_airfoils.schema,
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
	TOOL_CATALOG.generate_naca.schema,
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
	TOOL_CATALOG.export_coordinates.schema,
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
	TOOL_CATALOG.list_airfoils.schema,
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
	TOOL_CATALOG.get_cp_distribution.schema,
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
	TOOL_CATALOG.get_bl_data.schema,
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
	TOOL_CATALOG.inverse_design.schema,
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
	TOOL_CATALOG.analyze_inviscid.schema,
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
	TOOL_CATALOG.analyze_stall.schema,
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
	TOOL_CATALOG.generate_cl_polar.schema,
	async ({
		airfoil,
		Re,
		cl_start = 0,
		cl_end = 1.5,
		cl_step = 0.1,
		Mach = 0,
	}, context) => {
		if (!(Math.abs(cl_step) > 0)) {
			return { content: [{ type: "text", text: "Error: cl_step must be non-zero." }], isError: true };
		}
		if (cl_end === cl_start) {
			return { content: [{ type: "text", text: "Error: cl_end must differ from cl_start." }], isError: true };
		}
		const signal = context?.signal;
		try {
			signal?.throwIfAborted();
			const airfoilObj = createAirfoil(airfoil);

			const result = await generateCLPolarWithXfoil(
				airfoilObj,
				{ start: cl_start, end: cl_end, step: cl_step },
				Re,
				{ Mach },
				{ signal },
			);
			signal?.throwIfAborted();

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
	TOOL_CATALOG.batch_analyze.schema,
	async ({ airfoil, alpha_range, Re_list, Mach = 0, engine = "auto" }, context) => {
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
			const batchAlphas = isCfdEngine(engine)
				? cfdMcpAlphas(alpha_range, undefined, Re_list.length)
				: polarAlphas(alpha_range, undefined, Re_list.length);
			for (const Re of Re_list) {
				if (!Number.isFinite(Re) || Re <= 0) throw new Error("Reynolds numbers must be finite and positive");
			}
			const airfoilObj = createAirfoil(airfoil);

			const cfdAlphas = isCfdEngine(engine) ? batchAlphas : undefined;
			if (isCfdEngine(engine) && cfdAlphas) {
				const { preflightCfdConditions } = await import("../analysis/cfd-engine");
				await preflightCfdConditions(airfoilObj, Re_list.flatMap(Re => cfdAlphas.map(alpha => ({ alpha, Re, Mach }))), { engine, Mach, signal: context?.signal });
			}
			const cfdRuns: { Re: number; accounting: ReturnType<typeof cfdMcpAccounting>; results: ReturnType<typeof cfdMcpMetadata>[] }[] = [];
			let cfdFailure = false;
			// Run polars for each Reynolds number
			const results: Array<{
				Re: number;
				points: number;
				CLmax: number;
				LDmax: number;
				alphaLDmax: number;
			}> = [];

			const polars = await generatePolarSweep(
				airfoilObj, alpha_range, Re_list,
				{ Mach, engine: engine as EngineType, signal: context?.signal, alphas: batchAlphas },
			);
			for (const polar of polars) {
				const Re = polar.Re;
				context?.signal?.throwIfAborted();
				if (polar.cfd) {
					cfdRuns.push({ Re, accounting: cfdMcpAccounting(polar.cfd), results: polar.points.map(point => cfdMcpMetadata(point.cfd)) });
					cfdFailure ||= !!cfdPolarFailure(polar);
				}
				const usable = cfdPolarFailure(polar) ? [] : polar.points.filter(point => !cfdPointFailure(point));

				// A polar can come back empty (e.g. XFOIL failed to converge any point).
				// Math.max(...[]) is -Infinity and reduce() with no seed throws, so bail
				// with zeros for this Re rather than crashing the whole tool.
				if (usable.length === 0) {
					results.push({ Re, points: polar.points.length, CLmax: polar.cfd ? NaN : 0, LDmax: polar.cfd ? NaN : 0, alphaLDmax: polar.cfd ? NaN : 0 });
					continue;
				}
				// Extract key metrics (guard CD=0 so L/D never becomes Infinity).
				const CLmax = Math.max(...usable.map((p) => p.CL));
				const LDs = usable.map((p) => ({ ld: p.CD > 0 ? safeLD(p.CL, p.CD) : 0, alpha: p.alpha }));
				const maxLD = LDs.reduce((a, b) => (a.ld > b.ld ? a : b), LDs[0]);

				results.push({
					Re,
					points: usable.length,
					CLmax,
					LDmax: maxLD.ld,
					alphaLDmax: maxLD.alpha,
				});
			}

			// Format output
			let table = "Re           Points   CL_max    L/D_max   α_L/Dmax\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results) {
				table += `${r.Re.toExponential(2).padStart(10)}   ${String(r.points).padStart(6)}   ${(Number.isFinite(r.CLmax) ? r.CLmax.toFixed(3) : "n/a").padStart(7)}   ${(Number.isFinite(r.LDmax) ? r.LDmax.toFixed(1) : "n/a").padStart(7)}   ${(Number.isFinite(r.alphaLDmax) ? r.alphaLDmax.toFixed(1) : "n/a").padStart(8)}°\n`;
			}

			const jsonData = {
				airfoil: airfoil,
				alpha_range,
				Mach,
				results,
				...(cfdRuns.length ? { cfdRuns } : {}),
			};

			const text = `
Batch Analysis: ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━
Alpha: ${alpha_range.start}° to ${alpha_range.end}° (step ${alpha_range.step}°)
Mach: ${Mach}
Reynolds numbers: ${Re_list.length}

${table}

${cfdRuns.length ? `CFD: ${cfdFailure ? "incomplete or unconverged" : "converged"}; support ${[...new Set(cfdRuns.flatMap(run => run.results.map(result => result?.support)))].join(", ")}` : `Analysis complete: ${results.length} polars generated`}
`.trim();

			if (isCfdEngine(engine)) return cfdCoefficientReply(jsonData, text, "both", cfdFailure, "batch");

			return {
				...(cfdFailure ? { isError: true } : {}),
				content: [
					{ type: "text", text },
					{ type: "text", text: "```json\n" + JSON.stringify(jsonData, null, 2) + "\n```" },
				],
			};
		} catch (error) {
			if (isCfdEngine(engine)) return cfdMcpError(error);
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
	TOOL_CATALOG.sensitivity_analysis.schema,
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
// The vault chain is a SEPARATE lock from the VSP session chain: vault ops never
// block VSP ops or vice versa (F1).
import { createOpLock } from "./op-lock";
import { OP_LOCK_VAULT_WAIT_MS, OP_LOCK_VSP_WAIT_MS } from "./op-lock-policy";
const vaultOpLock = createOpLock({ waitTotalMs: OP_LOCK_VAULT_WAIT_MS });
function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
	return vaultOpLock.withLock(fn);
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
	TOOL_CATALOG.vault_save_polar.schema,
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
	TOOL_CATALOG.vault_list_polars.schema,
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

			// Same clamp policy as list_airfoils: only finite positive limits
			// slice; negative/zero/NaN fall back to the documented default and
			// huge values cap at 5000 — a negative limit must never reach
			// `slice(0, negative)` (which drops from the END of the list).
			const lim = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 5000) : 20;
			polars = polars.slice(0, lim);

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
	TOOL_CATALOG.vault_get_polar.schema,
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
	TOOL_CATALOG.vault_delete_polar.schema,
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
	TOOL_CATALOG.vault_export_polar.schema,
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
	TOOL_CATALOG.vsp_create_model.schema,
	async ({ name = "AeroTUI Design" }) => withVSPLock(async () => {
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
	}),
);

// Create a ready-made demo aircraft (same shared presets as the TUI/CLI)
registerTool(
	"vsp_create_demo",
	TOOL_CATALOG.vsp_create_demo.schema,
	async ({ type }) => withVSPLock(async () => {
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
	}),
);

// Build a multi-section wing lofted from library airfoils (the wing builder)
registerTool(
	"vsp_build_wing",
	TOOL_CATALOG.vsp_build_wing.schema,
	async ({ name = "Wing", stations, segments }) => withVSPLock(async () => {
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
	}),
);

// Assemble a full aircraft (wing + optional fuselage + H/V tails) into one model.
registerTool(
	"vsp_build_aircraft",
	TOOL_CATALOG.vsp_build_aircraft.schema,
	async ({ name = "aircraft", wing, fuselage, hTail, vTail }) => withVSPLock(async () => {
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
	}),
);

// Only VSP extraction takes the session lock; the shared CFD run owns its own lifecycle.
const cfdHandlers = createMcpCfdHandlers({
	async extract(componentId, station, signal) {
		const { extractAirfoilFromWing } = await import("../integrations/openvsp/service");
		const { coordinatesToAirfoil } = await import("../core/airfoil");
		const extracted = await withVSPLock(() => extractAirfoilFromWing(componentId, station, undefined, signal), signal);
		if (!extracted.success || !extracted.data) throw new Error(`Could not extract section from ${componentId}: ${extracted.error || "unknown error"}. Load a VSP model with a wing first (vsp_load_model / vsp_build_wing).`);
		return coordinatesToAirfoil(extracted.data.x, extracted.data.y, extracted.data.name || `${componentId}_${station.toFixed(2)}`);
	},
});
registerTool("cfd_list_presets", TOOL_CATALOG.cfd_list_presets.schema, async (_args, context) => cfdHandlers.list(context));
registerTool("cfd_verify", TOOL_CATALOG.cfd_verify.schema, async args => cfdHandlers.verify(args));
registerTool("cfd_run", TOOL_CATALOG.cfd_run.schema, async (args, context) => cfdHandlers.run(args, context));

// Add a wing to the model
registerTool(
	"vsp_add_wing",
	TOOL_CATALOG.vsp_add_wing.schema,
	async ({ name = "Main Wing", span, rootChord, tipChord, sweep, dihedral, twist, airfoilFile }) => withVSPLock(async () => {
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
	}),
);

// Add a fuselage to the model
registerTool(
	"vsp_add_fuselage",
	TOOL_CATALOG.vsp_add_fuselage.schema,
	async ({ name = "Fuselage", length, diameter }) => withVSPLock(async () => {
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
	}),
);

// Save the current model to file
registerTool(
	"vsp_save_model",
	TOOL_CATALOG.vsp_save_model.schema,
	async ({ filepath }) => withVSPLock(async () => {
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
	}),
);

// Set airfoil on a wing from AeroTUI airfoil
registerTool(
	"vsp_set_wing_airfoil",
	TOOL_CATALOG.vsp_set_wing_airfoil.schema,
	async ({ wingId, airfoil, sectionIndex = 0 }) => withVSPLock(async () => {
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
	}),
);

// Export model to various formats
registerTool(
	"vsp_export_model",
	TOOL_CATALOG.vsp_export_model.schema,
	async ({ filepath, format }) => withVSPLock(async () => {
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
	}),
);

// Open OpenVSP GUI with the current model
registerTool(
	"vsp_open_gui",
	TOOL_CATALOG.vsp_open_gui.schema,
	async ({ filepath }) => withVSPLock(async () => {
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
	}),
);

// Check VSP availability
registerTool(
	"vsp_check_status",
	TOOL_CATALOG.vsp_check_status.schema,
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
	TOOL_CATALOG.vsp_load_model.schema,
	async ({ filepath }) => withVSPLock(async () => {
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
	}),
);

// List VSP components
registerTool(
	"vsp_list_components",
	TOOL_CATALOG.vsp_list_components.schema,
	async () => withVSPLock(async () => {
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
	}),
);

// Extract airfoil from wing using OpenVSP Python API
registerTool(
	"vsp_extract_airfoil",
	TOOL_CATALOG.vsp_extract_airfoil.schema,
	async ({ componentId, station }) => withVSPLock(async () => {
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

			// Canonical case-insensitive check: the OpenVSP Python API reports
			// "Wing" (loaded models) while the internal builders store "WING".
			if (!isWingType(component.type)) {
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
	}),
);

// Run VSPAero analysis
registerTool(
	"vsp_run_vspaero",
	TOOL_CATALOG.vsp_run_vspaero.schema,
	async ({ alpha, mach = 0, beta, reynoldsNumber, refArea, refSpan, refChord, cgLocation, numWakeIterations, numCpuThreads, analysisType = "vortex_lattice" }, context) => withVSPLock(async () => {
		try {
			context?.signal?.throwIfAborted();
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
				cgLocation: cgLocation as [number, number, number] | undefined,
				numWakeIterations,
				numCpuThreads,
				analysisType,
			}, { signal: context?.signal });

			// Format results
			let table = "Alpha[°]    CL       CDi       CMy       E\n";
			table += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";

			for (const r of results.results) {
				table += `${r.alpha.toFixed(2).padStart(7)}  ${r.CL.toFixed(4).padStart(7)}  ${r.CDi.toFixed(5).padStart(8)}  ${r.CMy.toFixed(4).padStart(8)}  ${(r.E == null ? "n/a" : r.E.toFixed(3)).padStart(6)}\n`;
			}

			const effective = results.effectiveConfig;
			const text = `
VSPAero Analysis Results
━━━━━━━━━━━━━━━━━━━━━━━━
Model: ${model.name}
Mach: ${effective.mach}, beta: ${effective.beta} deg, Re: ${effective.reynoldsNumber.toExponential(1)}
Method: ${effective.analysisType}
Reference area/span/chord: ${effective.refArea} / ${effective.refSpan} / ${effective.refChord} (model units)
Moment reference: [${effective.cgLocation.join(", ")}] (model coordinates)
Wake iteration limit: ${effective.numWakeIterations}; CPU threads: ${effective.numCpuThreads}
Analysis time: ${results.analysisTime.toFixed(1)}s
Convergence: unverified; solver completion is not numerical qualification.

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
	}, context?.signal),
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

registerTool("vsp_fea_list_structures", TOOL_CATALOG.vsp_fea_list_structures.schema, async () => withVSPLock(async () => {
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
}),
);

registerTool(
	"vsp_fea_add_structure",
	TOOL_CATALOG.vsp_fea_add_structure.schema,
	async (args) => withVSPLock(async () => {
		const { geomId, name } = args as { geomId?: string; name?: string };
		const gid = await resolveFeaGeom(geomId);
		if (!gid) return feaError("no geometry in the model — add a wing first (vsp_add_wing)");
		const r = await feaAddStructure(gid, { name });
		if (!r.success) return feaError(r.error ?? "add failed");
		return feaText({ success: true, structure: r.data, message: `Added structure '${r.data?.name}'` });
	}),
);

registerTool(
	"vsp_fea_add_part",
	TOOL_CATALOG.vsp_fea_add_part.schema,
	async (args) => withVSPLock(async () => {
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
	}),
);

registerTool(
	"vsp_fea_delete_part",
	TOOL_CATALOG.vsp_fea_delete_part.schema,
	async (args) => withVSPLock(async () => {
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
	}),
);

registerTool(
	"vsp_fea_mesh",
	TOOL_CATALOG.vsp_fea_mesh.schema,
	async (args) => withVSPLock(async () => {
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
	}),
);

registerTool(
	"vsp_fea_solve",
	TOOL_CATALOG.vsp_fea_solve.schema,
	async (args) => withVSPLock(async () => {
		const { structIndex = 0, geomId, load = 2000, material, rootLocation } = args as {
			structIndex?: number;
			geomId?: string;
			load?: number;
			material?: string;
			rootLocation?: RootLocation;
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
		const r = await feaSolve(mesh.data.calculixPath, { load, material: mat, rootLocation });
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
			loadTransfer: r.loadTransfer ?? null,
			frdPath: r.frdPath,
		});
	}),
);

registerTool("vsp_fea_list_materials", TOOL_CATALOG.vsp_fea_list_materials.schema, async () =>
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
	TOOL_CATALOG.vsp_fea_aerostructural.schema,
	async (args) => withVSPLock(async () => {
		const { weightKg, weightN, loadFactor, material, targetSF, structIndex = 0, geomId, rootLocation } = args as {
			weightKg?: number;
			weightN?: number;
			loadFactor?: number;
			material?: string;
			targetSF?: number;
			structIndex?: number;
			geomId?: string;
			rootLocation?: RootLocation;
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
			rootLocation,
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
			loadTransfer: r.loadTransfer ?? null,
			pass: r.pass,
			verdict: r.pass ? "PASS — structure meets the target margin" : "FAIL — increase structure or reduce load",
		});
	}),
);

// =============================================================================
// Design / Optimization Tools (Design-tab parity)
// =============================================================================

// Genetic optimizer — evolve airfoil geometry for an objective. Mirrors the
// Design-tab OptimizationPanel (same runOptimization), reachable by an agent.
registerTool(
	"optimize_airfoil",
	TOOL_CATALOG.optimize_airfoil.schema,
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
	TOOL_CATALOG.mach_sweep.schema,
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
	TOOL_CATALOG.hinge_moment.schema,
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
	TOOL_CATALOG.modify_airfoil.schema,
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
	TOOL_CATALOG.export_figures.schema,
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
	TOOL_CATALOG.design_list_snapshots.schema,
	async () => {
		try {
			const { listSnapshots } = await import("../tui/design-snapshots");
			const snaps = await listSnapshots();
			return { content: [{ type: "text", text: `${snaps.length} snapshot(s)` }, { type: "text", text: JSON.stringify(snaps, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_save_snapshot",
	TOOL_CATALOG.design_save_snapshot.schema,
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
			const snapOutcome = await saveSnapshot(airfoilObj, { result, note: note as string | undefined });
			if (!snapOutcome.ok) {
				return { content: [{ type: "text", text: `Error: ${snapOutcome.reason ?? "snapshot save failed"}` }], isError: true };
			}
			const snap = snapOutcome.snapshot;
			return { content: [{ type: "text", text: `Saved snapshot ${snap.id} (${snap.name})` }, { type: "text", text: JSON.stringify(snap, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_restore_snapshot",
	TOOL_CATALOG.design_restore_snapshot.schema,
	async (args) => {
		const { id } = args as Record<string, unknown>;
		try {
			const { restoreSnapshot } = await import("../tui/design-snapshots");
			const { exportAirfoilDat } = await import("../core/airfoil");
			const a = await restoreSnapshot(String(id));
			if (!a) return { content: [{ type: "text", text: `Error: no snapshot "${id}"` }], isError: true };
			return { content: [{ type: "text", text: `Restored ${id} (${a.name})` }, { type: "text", text: JSON.stringify({ name: a.name, points: a.coordinates?.x.length ?? 0, dat: exportAirfoilDat(a) }, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

registerTool(
	"design_compare_snapshots",
	TOOL_CATALOG.design_compare_snapshots.schema,
	async (args) => {
		const { idA, idB } = args as Record<string, unknown>;
		try {
			const { listSnapshots, restoreSnapshot } = await import("../tui/design-snapshots");
			const { computeGeometryProperties } = await import("../core/geometry");
			const a = await restoreSnapshot(String(idA));
			const b = await restoreSnapshot(String(idB));
			if (!a || !b) return { content: [{ type: "text", text: `Error: could not restore ${!a ? idA : idB}` }], isError: true };
			const ga = a.coordinates ? computeGeometryProperties(a.coordinates) : null;
			const gb = b.coordinates ? computeGeometryProperties(b.coordinates) : null;
			const snaps = await listSnapshots();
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

// CLI/MCP share bounded evidence; detection never implies operational readiness.
registerTool(
	"env_doctor",
	TOOL_CATALOG.env_doctor.schema,
	async (args, context) => {
		try {
			const { getEnvironmentDependencyReport } = await import("../integrations/deps/host-probe");
			const report = await getEnvironmentDependencyReport({
				features: args.features as string[] | undefined,
				verify: args.verify as boolean | undefined,
				timeoutMs: args.timeout_ms as number | undefined,
				signal: context?.signal,
			});
			const text = `Checked dependencies (${report.collection.mode}; collection ${report.collection.status}). Selected features ${report.ready ? "are ready" : "are not yet verified as ready"}; scientific qualification is separate.`;
			return { content: [{ type: "text", text }, { type: "text", text: JSON.stringify(report, null, 2) }] };
		} catch (error) {
			return { content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : error}` }], isError: true };
		}
	},
);

// Is the real NeuralFoil ML engine available (vs the analytical fallback)?
// The import check is the ASYNC bounded verifier — the sync spawnSync variant
// is CLI-only and would block every concurrent MCP request (F2).
registerTool(
	"neuralfoil_status",
	TOOL_CATALOG.neuralfoil_status.schema,
	async () => {
		try {
			const { verifyNeuralFoilImportAsync, neuralFoilPython } = await import("../integrations/neuralfoil/installer");
			const python = neuralFoilPython();
			const available = python ? await verifyNeuralFoilImportAsync() : false;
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
	TOOL_CATALOG.get_config.schema,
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
	TOOL_CATALOG.learn_list_modules.schema,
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
	TOOL_CATALOG.learn_get_section.schema,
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

const legacyResourceReaders = new Map<string, () => Promise<ReadResourceResult>>();
function registerLegacyResource(name: string, uri: string, read: () => Promise<ReadResourceResult>) {
	legacyResourceReaders.set(uri, read);
	server.resource(name, uri, read);
}

if (!LAZY_ROUTER_MODE) {
// =============================================================================
// Resource Providers
// =============================================================================

// List of available NACA airfoils.
// SDK signature is resource(NAME, URI, handler) — this used to pass (uri, description),
// so the uri landed in the name slot and every resource read 404'd.
registerLegacyResource(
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
registerLegacyResource(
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
registerLegacyResource(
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

// Both modes expose CFD resources. Preserve exact legacy URI lookup in eager mode.
registerCfdResources(server, undefined, async uri => {
	const read = legacyResourceReaders.get(uri);
	if (!read) throw new McpError(ErrorCode.InvalidParams, "Unknown resource URI");
	return read();
});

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
	if (activeTransport) throw new Error("MCP server is already started");
	const transport = new OwnedStdioServerTransport();
	activeTransport = transport;
	try { await server.connect(transport); }
	catch (error) { activeTransport = undefined; await transport.close(); throw error; }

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
