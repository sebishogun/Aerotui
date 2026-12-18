/**
 * Built-in in-process AeroTUI tools for direct LLM Chat mode.
 *
 * Exposes a focused, bounded set of aerodynamic and vault operations directly
 * to LLM providers (Anthropic, OpenAI, Gemini, local OpenAI-compatible servers)
 * with explicit safety tiers and interactive user approval.
 */

import type {
	ChatToolCall,
	ChatToolDefinition,
	ChatToolExecutionResult,
	ToolApprovalPolicy,
	ToolSafetyTier,
} from "../ai/tools";
import { analyze, generatePolar } from "../analysis/router";
import { analyzeWingLLT, type WingPlanformType } from "../analysis/lifting-line";
import {
	analyzeMissionPerformance,
	PROPULSION_TYPES,
	type PropulsionType,
} from "../analysis/mission-performance";
import { analyzeLongitudinalStability } from "../analysis/stability";
import { screenAirfoils, type ScreeningObjective } from "../analysis/screener";
import { createAirfoil } from "../core/airfoil";
import { getDefaultVaultDir } from "../core/paths";
import { tryAnalyzePolar } from "../core/polar";
import type { EngineType } from "../core/types";
import { VaultManager } from "../core/vault";
import {
	ensureDatabaseInitialized,
	getAirfoilDatabaseAsync,
	searchAirfoilsAsync,
} from "../data/airfoil-database";

const MAX_TOOL_OUTPUT_CHARS = 16_000;
const MAX_POLAR_POINTS = 121;
const MAX_COMPARE_POINTS = 61;
const ALLOWED_ENGINES = new Set<EngineType>(["auto", "neuralfoil", "xfoil", "analytical"]);

export const CHAT_TOOL_DEFINITIONS: readonly ChatToolDefinition[] = Object.freeze<ChatToolDefinition[]>([
	{
		name: "list_airfoils",
		description:
			"Search or list airfoils in AeroTUI's built-in UIUC/NACA database by name query and/or category.",
		tier: "read-only",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "Optional substring search (e.g. 'naca 24', 'clark', 'eppler', 'selig').",
				},
				category: {
					type: "string",
					description:
						"Optional category filter (symmetric, general-aviation, high-lift, low-reynolds, laminar, glider, rc-aircraft, wind-turbine, propeller, transonic, supercritical).",
				},
				limit: {
					type: "number",
					description: "Maximum number of results to return (1-50, default 15).",
				},
			},
		},
	},
	{
		name: "analyze_airfoil",
		description:
			"Run a single-point 2D aerodynamic analysis (CL, CD, CM, L/D, transition locations) for a NACA or database airfoil.",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				airfoil: {
					type: "string",
					description: "Airfoil name or designation (e.g. 'NACA 2412', 'clark-y', 'e423').",
				},
				alpha: {
					type: "number",
					description: "Angle of attack in degrees (-30 to 30).",
				},
				Re: {
					type: "number",
					description: "Reynolds number (default 1000000).",
				},
				Mach: {
					type: "number",
					description: "Mach number (0 to 0.95, default 0).",
				},
				engine: {
					type: "string",
					enum: ["auto", "neuralfoil", "xfoil", "analytical"],
					description: "Solver engine (default 'auto').",
				},
			},
			required: ["airfoil", "alpha"],
		},
	},
	{
		name: "generate_polar",
		description:
			"Compute an alpha polar sweep (CL, CD, CM, L/D vs alpha) and summary characteristics (CL_max, LD_max, CD_min, alpha_0).",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				airfoil: {
					type: "string",
					description: "Airfoil name or designation (e.g. 'NACA 2412', 'clark-y').",
				},
				alpha_start: {
					type: "number",
					description: "Start angle of attack in degrees (default -4).",
				},
				alpha_end: {
					type: "number",
					description: "End angle of attack in degrees (default 14).",
				},
				alpha_step: {
					type: "number",
					description: "Angle increment in degrees (default 1).",
				},
				Re: {
					type: "number",
					description: "Reynolds number (default 1000000).",
				},
				Mach: {
					type: "number",
					description: "Mach number (default 0).",
				},
				engine: {
					type: "string",
					enum: ["auto", "neuralfoil", "xfoil", "analytical"],
					description: "Solver engine (default 'auto').",
				},
			},
			required: ["airfoil"],
		},
	},
	{
		name: "compare_airfoils",
		description:
			"Compare 2 to 4 airfoils over the same alpha sweep and Reynolds number, returning CL_max, LD_max, CD_min, and thickness/camber.",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				airfoils: {
					type: "array",
					items: { type: "string" },
					description: "List of 2 to 4 airfoil names (e.g. ['NACA 2412', 'clark-y']).",
				},
				alpha_start: {
					type: "number",
					description: "Start angle of attack in degrees (default -2).",
				},
				alpha_end: {
					type: "number",
					description: "End angle of attack in degrees (default 12).",
				},
				alpha_step: {
					type: "number",
					description: "Angle increment in degrees (default 1).",
				},
				Re: {
					type: "number",
					description: "Reynolds number (default 1000000).",
				},
				engine: {
					type: "string",
					enum: ["auto", "neuralfoil", "xfoil", "analytical"],
					description: "Solver engine (default 'auto').",
				},
			},
			required: ["airfoils"],
		},
	},
	{
		name: "screen_airfoils",
		description:
			"Screen AeroTUI's UIUC airfoil database against mission conditions (Re, target_cl, min/max thickness %, min_clmax, max_abs_cm) and rank top candidates by max-ld, min-cd, max-clmax, min-power (CL^(3/2)/CD), or balanced.",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				Re: {
					type: "number",
					description: "Reynolds number (default 1000000).",
				},
				objective: {
					type: "string",
					enum: ["max-ld", "min-cd", "max-clmax", "min-power", "balanced"],
					description: "Ranking objective (default 'max-ld').",
				},
				target_cl: {
					type: "number",
					description: "Optional cruise CL target for design-point interpolation.",
				},
				min_thickness_pct: {
					type: "number",
					description: "Optional minimum max thickness % chord (e.g. 11).",
				},
				max_thickness_pct: {
					type: "number",
					description: "Optional maximum max thickness % chord (e.g. 18).",
				},
				min_clmax: {
					type: "number",
					description: "Optional minimum stall CL_max constraint.",
				},
				max_abs_cm: {
					type: "number",
					description: "Optional maximum |CM| constraint.",
				},
				category: {
					type: "string",
					description: "Optional UIUC category filter.",
				},
				query: {
					type: "string",
					description: "Optional airfoil name substring filter.",
				},
				max_candidates: {
					type: "number",
					description: "Max geometry-filtered candidates to evaluate (1-60, default 25).",
				},
				top: {
					type: "number",
					description: "Number of top-ranked results to return (1-15, default 5).",
				},
			},
		},
	},
	{
		name: "analyze_wing_llt",
		description:
			"Analyze a 3D finite wing via Prandtl Lifting-Line Theory coupled to any AeroTUI 2D airfoil (returns CL, CDi, CDp, L/D, Oswald efficiency e, root bending moment, root-vs-tip stall diagnosis, optional 3D polar, and ISA dimensional loads).",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				span: {
					type: "number",
					description: "Wingspan in meters (required).",
				},
				root_chord: {
					type: "number",
					description: "Root chord in meters (provide root_chord or aspect_ratio).",
				},
				aspect_ratio: {
					type: "number",
					description: "Wing aspect ratio AR = b^2/S (when root_chord omitted).",
				},
				taper_ratio: {
					type: "number",
					description: "Taper ratio c_tip/c_root (default 1.0).",
				},
				twist_deg: {
					type: "number",
					description: "Linear tip twist in degrees (negative = washout, default 0).",
				},
				planform: {
					type: "string",
					enum: ["trapezoidal", "elliptic"],
					description: "Wing planform shape (default 'trapezoidal').",
				},
				airfoil: {
					type: "string",
					description: "Optional 2D airfoil name (e.g. 'NACA 2412', 'Clark Y').",
				},
				alpha: {
					type: "number",
					description: "Root angle of attack in degrees (default 4).",
				},
				Re: {
					type: "number",
					description: "Optional Reynolds number at MAC.",
				},
				airspeed_ms: {
					type: "number",
					description: "Optional true airspeed (m/s) for ISA atmosphere & dimensional loads.",
				},
				altitude_m: {
					type: "number",
					description: "Optional ISA altitude in meters (default 0).",
				},
				sweep: {
					type: "boolean",
					description: "Set true to include a 3D wing polar sweep (-4 to 14 deg).",
				},
			},
			required: ["span"],
		},
	},
	{
		name: "analyze_mission_performance",
		description:
			"Compute aircraft Breguet range, endurance, stall/glide/range/endurance speeds, climb rate (Vx/Vy/RCmax), and ISA service ceiling for electric, propeller, or jet propulsion coupled to a 3D wing polar or explicit drag polar.",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				takeoff_mass_kg: { type: "number", description: "Takeoff mass in kg (required)." },
				propulsion_type: {
					type: "string",
					enum: ["electric", "propeller", "jet"],
					description: "Propulsion type: electric, propeller, or jet.",
				},
				airfoil: { type: "string", description: "Optional 2D airfoil name (when span provided)." },
				span: { type: "number", description: "Optional wingspan in meters (triggers 3D LLT coupling)." },
				aspect_ratio: { type: "number", description: "Wing aspect ratio AR." },
				wing_area_m2: { type: "number", description: "Explicit wing area m^2 (when span omitted)." },
				cd0: { type: "number", description: "Explicit total aircraft CD0." },
				battery_mass_kg: { type: "number", description: "Electric battery pack mass (kg)." },
				fuel_mass_kg: { type: "number", description: "Propeller/jet usable fuel mass (kg)." },
				max_power_w: { type: "number", description: "Max sea-level power (W) for electric/prop climb." },
				max_thrust_n: { type: "number", description: "Max sea-level thrust (N) for jet climb." },
				altitude_m: { type: "number", description: "Cruise ISA altitude in meters (default 0)." },
				cruise_airspeed_ms: { type: "number", description: "Optional cruise true airspeed (m/s)." },
			},
			required: ["takeoff_mass_kg", "propulsion_type"],
		},
	},
	{
		name: "analyze_longitudinal_stability",
		description:
			"Compute aircraft longitudinal static stability and coupled trim (tail volume V_H, stick-fixed neutral point x_np, static margin, Cm_α, elevator deflection δ_e, trim drag CD_trim, and forward/aft CG envelope) for conventional-tail or canard layouts.",
		tier: "compute",
		inputSchema: {
			type: "object",
			properties: {
				tail_area_m2: { type: "number", description: "Horizontal tail area S_t in m^2 (required)." },
				tail_arm_m: { type: "number", description: "Tail moment arm l_t from wing AC (+ aft, - canard; required)." },
				cg_position_mac: { type: "number", description: "CG position as fraction of MAC (e.g. 0.30)." },
				airfoil: { type: "string", description: "Optional 2D wing airfoil name (when span given)." },
				span: { type: "number", description: "Optional wingspan in meters (triggers 3D LLT wing coupling)." },
				aspect_ratio: { type: "number", description: "Wing aspect ratio AR." },
				wing_area_m2: { type: "number", description: "Explicit wing area S in m^2 (when span omitted)." },
				mac_m: { type: "number", description: "Explicit wing MAC in meters (when span omitted)." },
				tail_incidence_deg: { type: "number", description: "Tail incidence angle in degrees (default -2)." },
				elevator_chord_ratio: { type: "number", description: "Elevator chord ratio c_e/c_t (default 0.30)." },
				fuselage_cm_alpha: { type: "number", description: "Destabilizing fuselage Cm_α (/rad, default 0)." },
				target_cl: { type: "number", description: "Cruise CL to trim at (default 0.5)." },
			},
			required: ["tail_area_m2", "tail_arm_m", "cg_position_mac"],
		},
	},
	{
		name: "vault_list_polars",
		description: "List saved polars stored in the user's AeroTUI Vault workspace.",
		tier: "read-only",
		inputSchema: {
			type: "object",
			properties: {
				airfoil: {
					type: "string",
					description: "Optional airfoil name filter.",
				},
				limit: {
					type: "number",
					description: "Maximum entries to return (1-50, default 20).",
				},
			},
		},
	},
	{
		name: "vault_save_polar",
		description:
			"Compute a real AeroTUI polar for an airfoil and save it into the user's persistent Vault workspace (mutates workspace files).",
		tier: "mutating",
		inputSchema: {
			type: "object",
			properties: {
				airfoil: {
					type: "string",
					description: "Airfoil name or designation (e.g. 'NACA 2412').",
				},
				Re: {
					type: "number",
					description: "Reynolds number (default 1000000).",
				},
				alpha_start: {
					type: "number",
					description: "Start alpha in degrees (default -4).",
				},
				alpha_end: {
					type: "number",
					description: "End alpha in degrees (default 14).",
				},
				alpha_step: {
					type: "number",
					description: "Alpha increment in degrees (default 1).",
				},
				Mach: {
					type: "number",
					description: "Mach number (default 0).",
				},
				engine: {
					type: "string",
					enum: ["auto", "neuralfoil", "xfoil", "analytical"],
					description: "Solver engine (default 'auto').",
				},
				notes: {
					type: "string",
					description: "Optional notes stored alongside the polar.",
				},
				tags: {
					type: "array",
					items: { type: "string" },
					description: "Optional tags for organizing the polar in the vault.",
				},
			},
			required: ["airfoil"],
		},
	},
]);

const TOOL_BY_NAME = new Map<string, ChatToolDefinition>(
	CHAT_TOOL_DEFINITIONS.map((def) => [def.name, def]),
);

export function getChatToolDefinition(name: string): ChatToolDefinition | undefined {
	return TOOL_BY_NAME.get(name);
}

/**
 * Policy check: `"mutating"` tools ALWAYS require explicit interactive approval,
 * even when policy is `"auto-read"`.
 */
export function shouldAutoApprove(policy: ToolApprovalPolicy, tier: ToolSafetyTier): boolean {
	if (policy !== "auto-read") return false;
	return tier === "read-only" || tier === "compute";
}

/** Compact single-line representation of a tool call for the approval banner and logs. */
export function formatToolCallPreview(call: ChatToolCall, maxChars = 100): string {
	const entries = Object.entries(call.arguments).map(([k, v]) => {
		const raw = typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v ?? null);
		return `${k}=${raw}`;
	});
	const full = `${call.name}(${entries.join(", ")})`;
	if (full.length <= maxChars) return full;
	return `${full.slice(0, Math.max(1, maxChars - 1))}…`;
}

/** Format compact Markdown provenance lines prepended to assistant replies that used tools. */
export function formatToolProvenanceLines(results: readonly ChatToolExecutionResult[]): string {
	if (results.length === 0) return "";
	const lines = results.map((r) => {
		const glyph = r.denied ? "⊘" : r.ok ? "⚙" : "✗";
		return `> ${glyph} \`${r.name}\` — ${r.summary}`;
	});
	return lines.join("\n");
}

function clampOutput(payload: unknown): string {
	const json = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
	if (json.length <= MAX_TOOL_OUTPUT_CHARS) return json;
	return `${json.slice(0, MAX_TOOL_OUTPUT_CHARS - 20)}\n… [truncated]`;
}

function readString(args: Record<string, unknown>, key: string): string | undefined {
	const val = args[key];
	if (typeof val !== "string") return undefined;
	const trimmed = val.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readFiniteNumber(
	args: Record<string, unknown>,
	key: string,
	fallback?: number,
): number | undefined {
	const val = args[key];
	if (val === undefined || val === null || val === "") return fallback;
	const num = typeof val === "number" ? val : Number(val);
	return Number.isFinite(num) ? num : undefined;
}

function readEngine(args: Record<string, unknown>): EngineType {
	const raw = readString(args, "engine")?.toLowerCase();
	if (raw && ALLOWED_ENGINES.has(raw as EngineType)) {
		return raw as EngineType;
	}
	return "auto";
}

function safeLD(CL: number, CD: number): number | null {
	if (!Number.isFinite(CL) || !Number.isFinite(CD) || CD <= 1e-9) return null;
	const ratio = CL / CD;
	return Number.isFinite(ratio) ? Number(ratio.toFixed(2)) : null;
}

function roundNum(val: number, digits: number): number {
	return Number.isFinite(val) ? Number(val.toFixed(digits)) : 0;
}

function validateSweep(
	start: number,
	end: number,
	step: number,
	maxPoints: number,
): { ok: true; count: number } | { ok: false; error: string } {
	if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step)) {
		return { ok: false, error: "alpha_start, alpha_end, and alpha_step must be finite numbers" };
	}
	if (start < -30 || end > 30) {
		return { ok: false, error: "alpha range must stay within [-30, 30] degrees" };
	}
	if (step <= 0) {
		return { ok: false, error: "alpha_step must be greater than 0" };
	}
	if (end < start) {
		return { ok: false, error: "alpha_end must be greater than or equal to alpha_start" };
	}
	const count = Math.floor((end - start) / step + 1e-9) + 1;
	if (count > maxPoints) {
		return {
			ok: false,
			error: `Sweep requests ${count} points; maximum allowed in chat is ${maxPoints}`,
		};
	}
	return { ok: true, count };
}

function failResult(call: ChatToolCall, message: string): ChatToolExecutionResult {
	return {
		callId: call.id,
		name: call.name,
		ok: false,
		summary: message.length > 110 ? `${message.slice(0, 109)}…` : message,
		output: clampOutput({ error: message }),
	};
}

/** Execute one of AeroTUI's built-in chat tools in-process. Never throws for validation/tool errors. */
export async function executeChatTool(
	call: ChatToolCall,
	signal?: AbortSignal,
): Promise<ChatToolExecutionResult> {
	signal?.throwIfAborted();
	const args = call.arguments ?? {};

	try {
		switch (call.name) {
			case "list_airfoils": {
				const query = readString(args, "query");
				const category = readString(args, "category")?.toLowerCase();
				const rawLimit = readFiniteNumber(args, "limit", 15) ?? 15;
				const limit = Math.max(1, Math.min(Math.floor(rawLimit), 50));

				await ensureDatabaseInitialized();
				signal?.throwIfAborted();

				let entries = query
					? await searchAirfoilsAsync(query, { limit: 100 })
					: await getAirfoilDatabaseAsync();
				if (category) {
					entries = entries.filter((e) => e.category.toLowerCase() === category);
				}
				const totalMatched = entries.length;
				const slice = entries.slice(0, limit).map((e) => ({
					id: e.id,
					name: e.name,
					category: e.category,
					maxThicknessPct:
						e.metadata?.maxThickness !== undefined
							? roundNum(e.metadata.maxThickness * 100, 1)
							: undefined,
					maxCamberPct:
						e.metadata?.maxCamber !== undefined
							? roundNum(e.metadata.maxCamber * 100, 1)
							: undefined,
				}));

				const filterDesc = [query ? `q="${query}"` : "", category ? `cat=${category}` : ""]
					.filter(Boolean)
					.join(", ");
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `${slice.length}/${totalMatched} airfoils${filterDesc ? ` (${filterDesc})` : ""}`,
					output: clampOutput({ count: slice.length, totalMatched, airfoils: slice }),
				};
			}

			case "analyze_airfoil": {
				const airfoilName = readString(args, "airfoil");
				if (!airfoilName) return failResult(call, "Missing required parameter: airfoil");
				const alpha = readFiniteNumber(args, "alpha");
				if (alpha === undefined || alpha < -30 || alpha > 30) {
					return failResult(call, "alpha must be a finite number in [-30, 30]");
				}
				const Re = readFiniteNumber(args, "Re", 1e6);
				if (Re === undefined || Re < 1e3 || Re > 1e9) {
					return failResult(call, "Re must be a finite number between 1e3 and 1e9");
				}
				const Mach = readFiniteNumber(args, "Mach", 0);
				if (Mach === undefined || Mach < 0 || Mach > 0.95) {
					return failResult(call, "Mach must be a finite number in [0, 0.95]");
				}
				const engine = readEngine(args);

				await ensureDatabaseInitialized().catch(() => {});
				signal?.throwIfAborted();

				const af = createAirfoil(airfoilName);
				const res = await analyze(af, { alpha, Re, Mach }, { engine, signal });
				signal?.throwIfAborted();

				const ld = safeLD(res.CL, res.CD);
				const payload = {
					airfoil: af.name,
					alpha,
					Re,
					Mach,
					engine: res.source,
					CL: roundNum(res.CL, 4),
					CD: roundNum(res.CD, 5),
					CM: roundNum(res.CM, 4),
					LD: ld,
					Top_Xtr: roundNum(res.Top_Xtr, 3),
					Bot_Xtr: roundNum(res.Bot_Xtr, 3),
					analysis_confidence:
						res.analysis_confidence !== undefined
							? roundNum(res.analysis_confidence, 3)
							: undefined,
				};
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `${af.name} α=${alpha}° Re=${Re.toExponential(1)} → CL=${payload.CL}, CD=${payload.CD}, L/D=${ld ?? "N/A"} (${res.source})`,
					output: clampOutput(payload),
				};
			}

			case "generate_polar": {
				const airfoilName = readString(args, "airfoil");
				if (!airfoilName) return failResult(call, "Missing required parameter: airfoil");
				const alphaStart = readFiniteNumber(args, "alpha_start", -4)!;
				const alphaEnd = readFiniteNumber(args, "alpha_end", 14)!;
				const alphaStep = readFiniteNumber(args, "alpha_step", 1)!;
				const sweepCheck = validateSweep(alphaStart, alphaEnd, alphaStep, MAX_POLAR_POINTS);
				if (!sweepCheck.ok) return failResult(call, sweepCheck.error);
				const Re = readFiniteNumber(args, "Re", 1e6);
				if (Re === undefined || Re < 1e3 || Re > 1e9) {
					return failResult(call, "Re must be a finite number between 1e3 and 1e9");
				}
				const Mach = readFiniteNumber(args, "Mach", 0);
				if (Mach === undefined || Mach < 0 || Mach > 0.95) {
					return failResult(call, "Mach must be a finite number in [0, 0.95]");
				}
				const engine = readEngine(args);

				await ensureDatabaseInitialized().catch(() => {});
				signal?.throwIfAborted();

				const af = createAirfoil(airfoilName);
				const polar = await generatePolar(
					af,
					{ start: alphaStart, end: alphaEnd, step: alphaStep },
					Re,
					{ engine, Mach, signal },
				);
				signal?.throwIfAborted();

				const chars = tryAnalyzePolar(polar);
				const characteristics = chars
					? {
							CL_max: roundNum(chars.CL_max, 4),
							alpha_CLmax: roundNum(chars.alpha_CLmax, 2),
							LD_max: roundNum(chars.LD_max, 1),
							alpha_LDmax: roundNum(chars.alpha_LDmax, 2),
							CD_min: roundNum(chars.CD_min, 5),
							alpha_0: roundNum(chars.alpha_0, 2),
							CL_alpha: roundNum(chars.CL_alpha, 4),
							CM_0: roundNum(chars.CM_0, 4),
						}
					: null;

				const payload = {
					airfoil: af.name,
					Re,
					Mach,
					source: polar.source,
					pointCount: polar.points.length,
					characteristics,
					points: polar.points.map((p) => ({
						alpha: roundNum(p.alpha, 2),
						CL: roundNum(p.CL, 4),
						CD: roundNum(p.CD, 5),
						CM: roundNum(p.CM, 4),
						LD: safeLD(p.CL, p.CD),
					})),
				};
				const summaryStats = characteristics
					? `CLmax=${characteristics.CL_max}, L/Dmax=${characteristics.LD_max}`
					: `${polar.points.length} pts`;
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `${af.name} [${alphaStart}..${alphaEnd}°] Re=${Re.toExponential(1)} → ${summaryStats} (${polar.source})`,
					output: clampOutput(payload),
				};
			}

			case "compare_airfoils": {
				const rawList = args.airfoils;
				if (!Array.isArray(rawList)) {
					return failResult(call, "airfoils must be an array of 2 to 4 airfoil names");
				}
				const names = rawList
					.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
					.map((item) => item.trim());
				if (names.length < 2 || names.length > 4) {
					return failResult(call, "compare_airfoils requires between 2 and 4 airfoil names");
				}
				const alphaStart = readFiniteNumber(args, "alpha_start", -2)!;
				const alphaEnd = readFiniteNumber(args, "alpha_end", 12)!;
				const alphaStep = readFiniteNumber(args, "alpha_step", 1)!;
				const sweepCheck = validateSweep(alphaStart, alphaEnd, alphaStep, MAX_COMPARE_POINTS);
				if (!sweepCheck.ok) return failResult(call, sweepCheck.error);
				const Re = readFiniteNumber(args, "Re", 1e6);
				if (Re === undefined || Re < 1e3 || Re > 1e9) {
					return failResult(call, "Re must be a finite number between 1e3 and 1e9");
				}
				const engine = readEngine(args);

				await ensureDatabaseInitialized().catch(() => {});
				signal?.throwIfAborted();

				const comparisons: Array<Record<string, unknown>> = [];
				for (const name of names) {
					signal?.throwIfAborted();
					const af = createAirfoil(name);
					const polar = await generatePolar(
						af,
						{ start: alphaStart, end: alphaEnd, step: alphaStep },
						Re,
						{ engine, signal },
					);
					const chars = tryAnalyzePolar(polar);
					comparisons.push({
						airfoil: af.name,
						source: polar.source,
						maxThicknessPct:
							af.metadata?.maxThickness !== undefined
								? roundNum(af.metadata.maxThickness * 100, 1)
								: undefined,
						maxCamberPct:
							af.metadata?.maxCamber !== undefined
								? roundNum(af.metadata.maxCamber * 100, 1)
								: undefined,
						pointCount: polar.points.length,
						CL_max: chars ? roundNum(chars.CL_max, 4) : null,
						alpha_CLmax: chars ? roundNum(chars.alpha_CLmax, 2) : null,
						LD_max: chars ? roundNum(chars.LD_max, 1) : null,
						alpha_LDmax: chars ? roundNum(chars.alpha_LDmax, 2) : null,
						CD_min: chars ? roundNum(chars.CD_min, 5) : null,
						alpha_0: chars ? roundNum(chars.alpha_0, 2) : null,
					});
				}

				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `Compared ${names.join(" vs ")} at Re=${Re.toExponential(1)}`,
					output: clampOutput({
						Re,
						alphaRange: { start: alphaStart, end: alphaEnd, step: alphaStep },
						comparisons,
					}),
				};
			}

			case "screen_airfoils": {
				const Re = readFiniteNumber(args, "Re", 1e6);
				if (Re === undefined || Re < 1e3 || Re > 1e9) {
					return failResult(call, "Re must be a finite number between 1e3 and 1e9");
				}
				const rawObjective = readString(args, "objective")?.toLowerCase() ?? "max-ld";
				const objective: ScreeningObjective = (
					["max-ld", "min-cd", "max-clmax", "min-power", "balanced"] as const
				).includes(rawObjective as ScreeningObjective)
					? (rawObjective as ScreeningObjective)
					: "max-ld";
				const rawMaxCand = readFiniteNumber(args, "max_candidates", 25) ?? 25;
				const maxCandidates = Math.max(1, Math.min(Math.floor(rawMaxCand), 60));
				const rawTop = readFiniteNumber(args, "top", 5) ?? 5;
				const top = Math.max(1, Math.min(Math.floor(rawTop), 15));

				const report = await screenAirfoils({
					Re,
					objective,
					targetCl: readFiniteNumber(args, "target_cl"),
					minThicknessPct: readFiniteNumber(args, "min_thickness_pct"),
					maxThicknessPct: readFiniteNumber(args, "max_thickness_pct"),
					minClMax: readFiniteNumber(args, "min_clmax"),
					maxAbsCm: readFiniteNumber(args, "max_abs_cm"),
					category: readString(args, "category"),
					query: readString(args, "query"),
					maxCandidates,
					top,
					signal,
				});

				const leader = report.results[0];
				const summary = leader
					? `Top ${report.results.length}/${report.stats.evaluated} (${objective}): #1 ${leader.name} (score=${leader.score}, L/Dmax=${leader.LD_max}, CLmax=${leader.CL_max})`
					: `0/${report.stats.evaluated} airfoils satisfied all constraints`;
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary,
					output: clampOutput(report),
				};
			}

			case "analyze_wing_llt": {
				const span = readFiniteNumber(args, "span");
				if (span === undefined || span <= 0) {
					return failResult(call, "span must be a finite positive number (m)");
				}
				const rootChord = readFiniteNumber(args, "root_chord");
				const aspectRatio = readFiniteNumber(args, "aspect_ratio");
				if (rootChord === undefined && aspectRatio === undefined) {
					return failResult(call, "Provide either root_chord or aspect_ratio");
				}
				const rawPlanform = readString(args, "planform")?.toLowerCase();
				const planform: WingPlanformType =
					rawPlanform === "elliptic" ? "elliptic" : "trapezoidal";
				const doSweep = args.sweep === true;

				const report = await analyzeWingLLT({
					geometry: {
						span,
						rootChord,
						aspectRatio,
						taperRatio: readFiniteNumber(args, "taper_ratio"),
						twistDeg: readFiniteNumber(args, "twist_deg"),
						planform,
					},
					airfoil: readString(args, "airfoil"),
					alphaDeg: readFiniteNumber(args, "alpha", 4),
					Re: readFiniteNumber(args, "Re"),
					airspeedMs: readFiniteNumber(args, "airspeed_ms"),
					altitudeM: readFiniteNumber(args, "altitude_m"),
					sweep: doSweep ? { start: -4, end: 14, step: 1 } : undefined,
					signal,
				});

				// Compact spanwise array for LLM context budget while keeping full summary.
				const compactReport = {
					...report,
					point: {
						...report.point,
						stations: report.point.stations.filter((_, idx) => idx % 3 === 0),
					},
				};
				const p = report.point;
				const summary = `3D Wing (${report.section.label}, AR=${report.geometry.aspectRatio}, α=${p.alphaDeg}°): CL=${p.CL.toFixed(3)}, CD=${p.CD.toFixed(4)}, L/D=${p.LD.toFixed(1)}, e=${p.spanEfficiency?.toFixed(3) ?? "n/a"}, stall=${p.stallPattern}`;
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary,
					output: clampOutput(compactReport),
				};
			}

			case "analyze_mission_performance": {
				const mass = readFiniteNumber(args, "takeoff_mass_kg");
				if (mass === undefined || mass <= 0) {
					return failResult(call, "takeoff_mass_kg must be a finite positive number");
				}
				const rawProp = readString(args, "propulsion_type")?.toLowerCase() ?? "electric";
				if (!(PROPULSION_TYPES as readonly string[]).includes(rawProp)) {
					return failResult(call, "propulsion_type must be electric, propeller, or jet");
				}
				const span = readFiniteNumber(args, "span");
				const aspectRatio = readFiniteNumber(args, "aspect_ratio");
				const report = await analyzeMissionPerformance({
					aircraft: {
						takeoffMassKg: mass,
						wing:
							span !== undefined
								? {
										span,
										aspectRatio,
										airfoil: readString(args, "airfoil"),
									}
								: undefined,
						wingAreaM2: readFiniteNumber(args, "wing_area_m2"),
						aspectRatio,
						cd0: readFiniteNumber(args, "cd0"),
					},
					propulsion: {
						type: rawProp as PropulsionType,
						batteryMassKg: readFiniteNumber(args, "battery_mass_kg"),
						fuelMassKg: readFiniteNumber(args, "fuel_mass_kg"),
						maxPowerW: readFiniteNumber(args, "max_power_w"),
						maxThrustN: readFiniteNumber(args, "max_thrust_n"),
					},
					altitudeM: readFiniteNumber(args, "altitude_m"),
					cruiseAirspeedMs: readFiniteNumber(args, "cruise_airspeed_ms"),
					envelopePoints: 11,
					signal,
				});
				const summary = `Mission (${report.propulsionType}, m=${report.aircraft.takeoffMassKg}kg): Range=${report.mission.bestRangeKm}km, Endurance=${report.mission.bestEnduranceHr}h, (L/D)max=${report.polar.ldMax}, Vs=${report.speeds.stallSpeedMs}m/s`;
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary,
					output: clampOutput(report),
				};
			}

			case "analyze_longitudinal_stability": {
				const tailArea = readFiniteNumber(args, "tail_area_m2");
				const tailArm = readFiniteNumber(args, "tail_arm_m");
				const cgMac = readFiniteNumber(args, "cg_position_mac");
				if (tailArea === undefined || tailArea <= 0) {
					return failResult(call, "tail_area_m2 must be a finite positive number");
				}
				if (tailArm === undefined || Math.abs(tailArm) < 1e-4) {
					return failResult(call, "tail_arm_m must be a non-zero finite number");
				}
				if (cgMac === undefined) {
					return failResult(call, "cg_position_mac is required");
				}
				const span = readFiniteNumber(args, "span");
				const aspectRatio = readFiniteNumber(args, "aspect_ratio");
				const report = await analyzeLongitudinalStability({
					wing: {
						llt:
							span !== undefined
								? {
										span,
										aspectRatio,
										airfoil: readString(args, "airfoil"),
									}
								: undefined,
						areaM2: readFiniteNumber(args, "wing_area_m2"),
						macM: readFiniteNumber(args, "mac_m"),
						aspectRatio,
					},
					tail: {
						areaM2: tailArea,
						armM: tailArm,
						incidenceDeg: readFiniteNumber(args, "tail_incidence_deg"),
						elevatorChordRatio: readFiniteNumber(args, "elevator_chord_ratio"),
					},
					cgPositionMac: cgMac,
					fuselageCmAlphaPerRad: readFiniteNumber(args, "fuselage_cm_alpha"),
					targetCl: readFiniteNumber(args, "target_cl"),
					signal,
				});
				const s = report.stability;
				const t = report.trim;
				const summary = `Stability (${report.configuration}): NP=${(s.neutralPointMac * 100).toFixed(1)}% MAC, SM=${s.staticMarginPct.toFixed(1)}% (${s.classification}), V_H=${report.geometry.tailVolumeVH}, trim δe=${t.elevatorDeg}° @ CL=${t.targetCl}`;
				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary,
					output: clampOutput(report),
				};
			}

			case "vault_list_polars": {
				const airfoilFilter = readString(args, "airfoil")?.toLowerCase();
				const rawLimit = readFiniteNumber(args, "limit", 20) ?? 20;
				const limit = Math.max(1, Math.min(Math.floor(rawLimit), 50));

				const vault = new VaultManager(getDefaultVaultDir());
				const ws = await vault.loadWorkspace();
				if (!ws) {
					return {
						callId: call.id,
						name: call.name,
						ok: true,
						summary: "Vault is empty (no workspace initialized yet)",
						output: clampOutput({
							count: 0,
							polars: [],
							note: "Vault not initialized yet. Save a polar first.",
						}),
					};
				}

				let polars = vault.listPolars();
				if (airfoilFilter) {
					polars = polars.filter((p) =>
						p.polar.airfoil.name.toLowerCase().includes(airfoilFilter),
					);
				}
				const slice = polars.slice(0, limit).map((p) => ({
					id: p.id,
					airfoil: p.polar.airfoil.name,
					Re: p.polar.Re,
					Mach: p.polar.Mach,
					source: p.polar.source,
					points: p.polar.points.length,
					createdAt: p.createdAt.toISOString(),
					notes: p.notes || "",
					tags: p.tags || [],
				}));

				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `${slice.length} saved polar(s)${airfoilFilter ? ` matching "${airfoilFilter}"` : ""}`,
					output: clampOutput({ count: slice.length, polars: slice }),
				};
			}

			case "vault_save_polar": {
				const airfoilName = readString(args, "airfoil");
				if (!airfoilName) return failResult(call, "Missing required parameter: airfoil");
				const alphaStart = readFiniteNumber(args, "alpha_start", -4)!;
				const alphaEnd = readFiniteNumber(args, "alpha_end", 14)!;
				const alphaStep = readFiniteNumber(args, "alpha_step", 1)!;
				const sweepCheck = validateSweep(alphaStart, alphaEnd, alphaStep, MAX_POLAR_POINTS);
				if (!sweepCheck.ok) return failResult(call, sweepCheck.error);
				const Re = readFiniteNumber(args, "Re", 1e6);
				if (Re === undefined || Re < 1e3 || Re > 1e9) {
					return failResult(call, "Re must be a finite number between 1e3 and 1e9");
				}
				const Mach = readFiniteNumber(args, "Mach", 0);
				if (Mach === undefined || Mach < 0 || Mach > 0.95) {
					return failResult(call, "Mach must be a finite number in [0, 0.95]");
				}
				const engine = readEngine(args);
				const notes = readString(args, "notes") ?? "";
				const tags = Array.isArray(args.tags)
					? args.tags
							.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
							.map((t) => t.trim())
							.slice(0, 10)
					: [];

				await ensureDatabaseInitialized().catch(() => {});
				signal?.throwIfAborted();

				const af = createAirfoil(airfoilName);
				const polar = await generatePolar(
					af,
					{ start: alphaStart, end: alphaEnd, step: alphaStep },
					Re,
					{ engine, Mach, signal },
				);
				signal?.throwIfAborted();

				const vaultDir = getDefaultVaultDir();
				const vault = new VaultManager(vaultDir);
				let ws = await vault.loadWorkspace();
				if (!ws) {
					ws = await vault.initializeWorkspace("AeroTUI Vault");
				}
				const history = await vault.importAirfoil(af);
				const stored = await vault.storePolar(polar, history.rootId, notes);
				if (tags.length > 0) {
					await vault.updatePolarMeta(stored.id, { tags });
				}

				return {
					callId: call.id,
					name: call.name,
					ok: true,
					summary: `Saved ${af.name} Re=${Re.toExponential(1)} (${polar.points.length} pts) → vault:${stored.id}`,
					output: clampOutput({
						saved: true,
						id: stored.id,
						airfoil: af.name,
						Re,
						Mach,
						source: polar.source,
						points: polar.points.length,
						notes,
						tags,
					}),
				};
			}

			default:
				return failResult(call, `Unknown chat tool: ${call.name}`);
		}
	} catch (error) {
		if (signal?.aborted) throw error;
		return failResult(call, error instanceof Error ? error.message : String(error));
	}
}
