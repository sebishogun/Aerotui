/**
 * AeroTUI MCP Server
 *
 * Model Context Protocol server for AI agent integration.
 * Exposes aerodynamic analysis tools to AI assistants.
 *
 * Usage:
 *   bun run src/mcp/server.ts
 *   aerotui --mcp
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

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
import { analyze, analyzePolar, generatePolar } from "../core/polar";
import type { Airfoil, EngineType, KulfanParameters } from "../core/types";

// =============================================================================
// Server Setup
// =============================================================================

const server = new McpServer({
	name: "aerotui",
	version: "0.1.0",
});

// =============================================================================
// Analysis Tools
// =============================================================================

// Analyze airfoil at a single point
server.tool(
	"analyze_airfoil",
	{
		airfoil: z
			.string()
			.describe('NACA designation (e.g., "NACA 2412") or airfoil name'),
		alpha: z.number().describe("Angle of attack in degrees"),
		Re: z.number().describe("Reynolds number"),
		Mach: z.number().optional().describe("Mach number (default: 0)"),
		Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
		xtr_top: z
			.number()
			.optional()
			.describe("Force upper transition location (0-1)"),
		xtr_bot: z
			.number()
			.optional()
			.describe("Force lower transition location (0-1)"),
		engine: z
			.enum(["auto", "neuralfoil", "xfoil", "analytical"])
			.optional()
			.describe("Analysis engine"),
		fallback: z
			.boolean()
			.optional()
			.describe("Enable NeuralFoil fallback on XFOIL failure"),
		validate: z
			.boolean()
			.optional()
			.describe("Validate results for physical plausibility"),
		output_format: z
			.enum(["text", "json", "both"])
			.optional()
			.describe("Output format: text (human-readable), json (structured), or both"),
	},
	async ({
		airfoil,
		alpha,
		Re,
		Mach = 0,
		Ncrit = 9,
		xtr_top,
		xtr_bot,
		engine = "auto",
		fallback = false,
		validate = false,
		output_format = "both",
	}) => {
		try {
			// Create airfoil from specification
			const airfoilObj = createAirfoil(airfoil);

			// Run analysis
			const result = await analyze(
				airfoilObj,
				{ alpha, Re, Mach, Ncrit, xtrTop: xtr_top, xtrBot: xtr_bot },
				{ engine: engine as EngineType, fallbackToNeuralFoil: fallback },
			);

			// Validate if requested
			let validationWarnings: string[] = [];
			if (validate) {
				const validation = validateAeroResult(result);
				if (!validation.valid) {
					validationWarnings = validation.warnings;
				}
			}

			// Structured output
			const structuredResult = {
				airfoil: airfoilObj.name,
				conditions: {
					alpha,
					Re,
					Mach,
					Ncrit,
					engine: result.source,
				},
				results: {
					CL: result.CL,
					CD: result.CD,
					CM: result.CM,
					LD: result.CL / result.CD,
				},
				transition: {
					top_xtr: result.Top_Xtr,
					bot_xtr: result.Bot_Xtr,
				},
				confidence: result.analysis_confidence,
				validation: validationWarnings.length > 0 ? validationWarnings : undefined,
			};

			// Format text response
			const text = `
Analysis Results for ${airfoil}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Conditions:
  α = ${alpha}°
  Re = ${Re.toExponential(2)}
  Mach = ${Mach}
  Ncrit = ${Ncrit}
  Engine: ${result.source}

Results:
  CL = ${result.CL.toFixed(4)}
  CD = ${result.CD.toFixed(5)}
  CM = ${result.CM.toFixed(4)}
  L/D = ${(result.CL / result.CD).toFixed(1)}

Transition:
  Top: ${(result.Top_Xtr * 100).toFixed(1)}% chord
  Bot: ${(result.Bot_Xtr * 100).toFixed(1)}% chord
${result.analysis_confidence !== undefined ? `\nConfidence: ${(result.analysis_confidence * 100).toFixed(0)}%` : ""}
${validationWarnings.length > 0 ? `Validation Warnings: ${validationWarnings.join(", ")}` : ""}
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
				// Return both text and structured JSON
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

// Generate polar (alpha sweep)
server.tool(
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
	async ({ airfoil, alpha_start, alpha_end, alpha_step, Re, output_format = "both" }) => {
		try {
			const airfoilObj = createAirfoil(airfoil);

			const polar = await generatePolar(
				airfoilObj,
				{ start: alpha_start, end: alpha_end, step: alpha_step },
				Re,
			);

			// Analyze polar
			const chars = analyzePolar(polar);

			// Structured output
			const structuredResult = {
				airfoil: airfoilObj.name,
				conditions: {
					Re,
					Mach: polar.Mach,
					Ncrit: polar.Ncrit,
					alpha_range: { start: alpha_start, end: alpha_end, step: alpha_step },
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
Polar for ${airfoil} at Re = ${Re.toExponential(2)}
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

// List available airfoils
server.tool("list_airfoils", {}, async () => {
	const airfoils = [
		"NACA 0006",
		"NACA 0009",
		"NACA 0012",
		"NACA 0015",
		"NACA 0018",
		"NACA 1408",
		"NACA 1410",
		"NACA 1412",
		"NACA 2408",
		"NACA 2410",
		"NACA 2412",
		"NACA 2415",
		"NACA 4412",
		"NACA 4415",
		"NACA 4418",
		"NACA 6409",
		"NACA 6412",
		"NACA 6415",
	];

	return {
		content: [
			{
				type: "text",
				text: `Available Airfoils:\n${airfoils.map((a) => `  - ${a}`).join("\n")}`,
			},
		],
	};
});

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
