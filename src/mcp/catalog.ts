/**
 * Canonical MCP tool catalogue.
 *
 * ONE registration descriptor per tool: prose (category/displayName/summary/
 * description/returns) AND the Zod schema. server.ts registers handlers from
 * these schemas; tools-registry.ts builds the agent-facing MCP_TOOLS from them;
 * the lazy router's TOOL_REGISTRY derives its parameter metadata from them.
 *
 * There is deliberately no second hand-written parameter list: parameter
 * names/required/default/description/enum are derived from each tool's Zod
 * schema by {@link deriveParameters} (F3 — lazy tool-catalog schema drift).
 */
import { z, type ZodType } from "zod";
import { ENGINES } from "../core/engines";
import { FEATURE_CATALOG, type FeatureId } from "../integrations/deps/catalog";
import { CFD_BACKEND_PREFERENCES, CFD_MESH_PRESET_IDS, CFD_PRESET_IDS } from "../integrations/cfd/types";

const coefficientEngineSchema = z.enum(ENGINES.map(engine => engine.value) as [string, ...string[]]);
const coefficientEngineDescription = "Analysis engine (default auto, which never selects CFD). Explicit openfoam uses the tutorial diagnostic with Mach=0; su2 requires a qualified low-speed-steady setup and explicit 0 < Mach <= 0.3. CFD takes minutes per point and never falls back.";

// =============================================================================
// Types
// =============================================================================

export type MCPToolCategory = "analysis" | "geometry" | "advanced" | "batch" | "vault" | "vsp";

export interface MCPToolParameter {
	name: string;
	type: "string" | "number" | "boolean" | "array" | "object" | "any";
	description: string;
	required: boolean;
	default?: unknown;
	enum?: string[];
}

export interface ToolCatalogEntry {
	category: MCPToolCategory;
	displayName: string;
	summary: string;
	description: string;
	returns: string;
	schema: Record<string, ZodType>;
}

// =============================================================================
// Zod → parameter metadata derivation (the only parameter source)
// =============================================================================

interface Unwrapped {
	base: ZodType;
	required: boolean;
	defaultValue?: unknown;
	description: string;
}

/**
 * Transparent wrappers whose inner schema carries the real type. Pipes expose
 * their input shape. Returns undefined for concrete
 * (non-wrapper) types.
 */
function nextOf(schema: ZodType): ZodType | undefined {
	const def = schema.def as { innerType?: ZodType; in?: ZodType };
	switch (schema.type) {
		case "optional":
		case "default":
		case "nullable":
		case "catch":
		case "readonly":
			return def.innerType;
		case "pipe":
			return def.in;
		default:
			return undefined;
	}
}

function unwrapSchema(t: ZodType, toolName: string | undefined, paramName: string): Unwrapped {
	let cur: ZodType = t;
	let required = true;
	let defaultValue: unknown;
	const descriptions: string[] = [];
	for (;;) {
		if (typeof cur.description === "string" && cur.description.length > 0) {
			descriptions.push(cur.description);
		}
		if (cur instanceof z.ZodDefault) {
			required = false;
			// Zod 4 evaluates the default thunk through this getter. Read once.
			defaultValue = cur.def.defaultValue;
		} else if (cur.type === "optional" || cur.type === "nullable") {
			required = false;
		}
		const next = nextOf(cur);
		if (!next) break;
		cur = next;
	}
	// The outermost description wins (describe() after default/optional).
	return { base: cur, required, defaultValue, description: descriptions[0] ?? "" };
}

function baseTypeName(t: ZodType, toolName: string | undefined, paramName: string): string {
	switch (t.type) {
		case "string":
			return "string";
		case "number":
			return "number";
		case "boolean":
			return "boolean";
		case "array":
			return "array";
		case "object":
		case "record":
			return "object";
		case "enum":
			return "string";
		case "union": // deliberate: a parameter that is one of several shapes
		case "any":
		case "unknown":
			return "any";
		default:
			// Fail LOUDLY instead of silently reporting "any" for an unsupported
			// type — a catalogue that lies about a parameter is worse than none.
			throw new Error(
				`MCP catalogue: unsupported parameter type for tool ${toolName ?? "<unknown>"} parameter "${paramName}": ${t.type} — add an explicit mapping in deriveParameters.`,
			);
	}
}

function enumValues(t: ZodType): string[] | undefined {
	let cur: ZodType = t;
	for (;;) {
		const next = nextOf(cur);
		if (next) {
			cur = next;
			continue;
		}
		if (cur instanceof z.ZodEnum) return cur.options.filter((value): value is string => typeof value === "string");
		return undefined;
	}
}

// Derived metadata is memoized PER canonical schema object: every consumer
// (lazy TOOL_REGISTRY, agent-facing MCP_TOOLS, parity tests) derives from the
// same TOOL_CATALOG schema identity, so a side-effectful default thunk is
// evaluated exactly ONCE no matter how many consumers run.
const derivedCache = new WeakMap<object, MCPToolParameter[]>();

/**
 * Derive the catalogue parameter list for a tool's Zod schema — names,
 * required flags, defaults, enum options, types and descriptions all come from
 * the registered schema, never from a hand-maintained mirror. Transparent
 * wrappers (effects/refine, branded, catch, readonly, pipeline) are descended;
 * unsupported types fail loudly with tool/parameter/type context.
 */
export function deriveParameters(
	schema: Record<string, ZodType>,
	toolName?: string,
): MCPToolParameter[] {
	const cached = derivedCache.get(schema);
	if (cached) return cached;
	const params = Object.entries(schema).map(([name, field]) => {
		const { base, required, defaultValue, description } = unwrapSchema(field, toolName, name);
		const param: MCPToolParameter = {
			name,
			type: baseTypeName(base, toolName, name) as MCPToolParameter["type"],
			description,
			required,
		};
		if (defaultValue !== undefined) param.default = defaultValue;
		const enums = enumValues(field);
		if (enums) param.enum = enums;
		return param;
	});
	derivedCache.set(schema, params);
	return params;
}

// =============================================================================
// The catalogue — one entry per registered MCP tool
// =============================================================================

export const TOOL_CATALOG = {
	// ------------------------------------------------------------------ analysis
	cfd_list_presets: {
		category: "analysis",
		displayName: "List CFD Presets",
		summary: "List CFD backends, presets and support",
		description: "List the shared CFD product presets and detected backend versions, qualification states and disabled reasons using cached detection. Also lists broad coefficient-range diagnostics. Does not run a solver or certify a detected installation.",
		returns: "presets, diagnostics, platform and detection collection status",
		schema: {},
	},
	cfd_verify: {
		category: "analysis",
		displayName: "Verify CFD Result",
		summary: "Check broad CFD coefficient ranges",
		description: "Broad coefficient-range diagnostic only. Checks supplied CL/CD and CM where a reference range exists. Scientific qualification is not assessed: no convergence, mesh, wall resolution or reference-uncertainty checks are performed.",
		returns: "Range checks, pass/fail, assessment='coefficient-range', qualification='not-assessed', and unchecked coefficients",
		schema: {
			preset: z.string().max(256).describe("Diagnostic id (see cfd_list_presets diagnostics)"),
			cl: z.number().finite().describe("Result lift coefficient"),
			cd: z.number().finite().describe("Result drag coefficient"),
			cm: z.number().finite().optional().describe("Result pitching-moment coefficient"),
		},
	},
	cfd_run: {
		category: "analysis",
		displayName: "Run CFD",
		summary: "Run CFD with explicit backend and preset controls",
		description: "Run shared CFD on exactly one airfoil name OR VSP wing section. Explicit backend or preset uses owned support-gated selection; unsupported choices return their reason. Omit both for the OpenFOAM tutorial low-Mach compressible diagnostic, whose Mach=0 is a request sentinel. Owned Mach defaults to 0.15; tutorial actual Mach follows freestream speed. Minutes/point. Cancellation reaches the solve; results distinguish process completion, convergence and scientific support.",
		returns: "Bounded result summary, CL/CD/CM and L/D, provenance, opaque resultId and summary/history/artifacts resource URIs",
		schema: {
			airfoil: z.string().trim().min(1).max(256).optional().describe('Airfoil name/NACA designation (e.g. "NACA 0012"). Omit if using componentId.'),
			componentId: z.string().trim().min(1).max(256).optional().describe("Wing component ID to extract a section from (needs a loaded VSP model). Alternative to airfoil."),
			station: z.number().finite().min(0).max(1).optional().describe("Spanwise station 0-1 for componentId extraction (default: 0 = root)."),
			alpha: z.number().finite().describe("Angle of attack in degrees"),
			Re: z.number().finite().positive().describe("Reynolds number"),
			Mach: z.number().finite().nonnegative().optional().describe("Mach request: owned default 0.15; tutorial default 0, its only accepted request sentinel. Actual tutorial Mach is recorded separately."),
			backend: z.enum(CFD_BACKEND_PREFERENCES).optional().describe("Owned CFD backend preference. Explicit selection opts out of the tutorial diagnostic; auto requires qualification."),
			preset: z.enum(CFD_PRESET_IDS).optional().describe("Owned CFD fidelity (default when backend is explicit: low-speed-steady). See cfd_list_presets for support."),
			mesh: z.enum(CFD_MESH_PRESET_IDS).optional().describe("Mesh preset (default medium; tutorial only supports medium)."),
			iterations: z.number().finite().int().positive().max(Number.MAX_SAFE_INTEGER).optional().describe("Maximum solver iterations or unsteady timesteps (owned default 2000; tutorial default 5000 with residualControl early stop, minimum 100)."),
			chord: z.number().finite().positive().optional().describe("Physical chord in metres (default 1; tutorial requires 1)."),
			physicalTimeSeconds: z.number().finite().positive().optional().describe("Physical simulation time in seconds for unsteady-separated URANS (default: 10 convective chord times)."),
			ncrit: z.number().finite().positive().optional().describe("Mack critical amplification factor N_crit for low-re-transition Langtry-Menter freestream Tu mapping (default 9)."),
		},
	},
	analyze_airfoil: {
		category: "analysis",
		displayName: "Analyze Airfoil",
		summary: "Single-point analysis at alpha/Re",
		description: "Analyze airfoil at a single operating point. Returns CL, CD, CM, L/D. Explicit openfoam runs a tutorial diagnostic; su2 requires qualified steady CFD. CFD returns bounded result evidence and resource IDs. panels/bunching/te_le_ratio set XFOIL paneling.",
		returns: "CL, CD, CM, L/D ratio, transition locations",
		schema: {
			airfoil: z.string().trim().min(1).max(256).describe('NACA designation (e.g., "NACA 2412") or airfoil name'),
			alpha: z.number().describe("Angle of attack in degrees"),
			Re: z.number().describe("Reynolds number"),
			Mach: z.number().optional().describe("Mach number (default 0; explicit su2 requires 0 < Mach <= 0.3)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
			xtr_top: z.number().optional().describe("Force upper transition location (0-1)"),
			xtr_bot: z.number().optional().describe("Force lower transition location (0-1)"),
			engine: coefficientEngineSchema.optional().describe(coefficientEngineDescription),
			fallback: z.boolean().optional().describe("Enable NeuralFoil fallback on XFOIL failure"),
			validate: z.boolean().optional().describe("Validate results for physical plausibility"),
			panels: z.number().optional().describe("XFOIL panel count (PPAR N, default 160)"),
			bunching: z.number().optional().describe("XFOIL panel bunching (PPAR P; 1=uniform, >1=denser at LE/TE)"),
			te_le_ratio: z.number().optional().describe("XFOIL TE/LE panel density ratio (PPAR T)"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format"),
		},
	},
	generate_polar: {
		category: "analysis",
		displayName: "Generate Polar",
		summary: "Alpha sweep polar generation",
		description: "Generate polar (CL vs CD curve) over alpha range. Ordinary analysis allows at most 1000 points; excess requests are rejected, not truncated. Explicit openfoam/su2 use shared CFD with at most 64 points per MCP request. Split larger sweeps. All point IDs are returned; full diagnostics use result resources. alphas[] gives a custom non-uniform distribution; panels/bunching/te_le_ratio set XFOIL paneling.",
		returns: "Polar data table with CL, CD, CM at each alpha; key characteristics (CL_max, L/D_max)",
		schema: {
			airfoil: z.string().trim().min(1).max(256).describe("NACA designation or airfoil name"),
			alpha_start: z.number().default(-5).describe("Starting angle of attack"),
			alpha_end: z.number().default(15).describe("Ending angle of attack"),
			alpha_step: z.number().default(0.5).describe("Angle of attack step"),
			Re: z.number().describe("Reynolds number"),
			Mach: z.number().optional().describe("Mach number (default 0; explicit su2 requires 0 < Mach <= 0.3)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
			engine: coefficientEngineSchema.optional().describe(coefficientEngineDescription),
			alphas: z.array(z.number().finite()).max(1000).optional().describe("Explicit non-uniform alpha list, at most 1000 points (CFD: 64). Overrides alpha_start/end/step; TUI point-distribution parity."),
			panels: z.number().optional().describe("XFOIL panel count (PPAR N, default 160)"),
			bunching: z.number().optional().describe("XFOIL panel bunching (PPAR P; 1=uniform, >1=denser at LE/TE)"),
			te_le_ratio: z.number().optional().describe("XFOIL TE/LE panel density ratio (PPAR T)"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text (human-readable), json (structured), or both"),
		},
	},
	generate_cl_polar: {
		category: "analysis",
		displayName: "CL-Sweep Polar",
		summary: "CL-sweep polar (CSEQ mode)",
		description: "Generate polar by sweeping target CL values.",
		returns: "Polar with CL as independent variable, alpha found for each CL",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			Re: z.number().describe("Reynolds number"),
			cl_start: z.number().optional().describe("Starting CL (default: 0)"),
			cl_end: z.number().optional().describe("Ending CL (default: 1.5)"),
			cl_step: z.number().optional().describe("CL step (default: 0.1)"),
			Mach: z.number().optional().describe("Mach number (default: 0)"),
		},
	},
	compare_airfoils: {
		category: "analysis",
		displayName: "Compare Airfoils",
		summary: "Compare multiple airfoils",
		description: "Compare performance of multiple airfoils at same conditions.",
		returns: "Comparison table ranked by L/D",
		schema: {
			airfoils: z.array(z.string()).min(1).describe("List of airfoil names to compare"),
			alpha: z.number().default(5).describe("Angle of attack for comparison"),
			Re: z.number().describe("Reynolds number"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text (human-readable), json (structured), or both"),
		},
	},
	screen_airfoils: {
		category: "analysis",
		displayName: "Screen Airfoils",
		summary: "Mission-constrained airfoil screening over UIUC database",
		description: "Prune the UIUC airfoil catalog by geometry (thickness/camber/category) and rank survivors by mission objective (max-ld, min-cd, max-clmax, min-power endurance CL^(3/2)/CD, or balanced) with optional cruise target_cl, min_clmax, and max_abs_cm constraints.",
		returns: "Ranked airfoils with cruise design-point interpolation, polar summary, and constraint statistics",
		schema: {
			Re: z.number().describe("Reynolds number (1e3 to 1e9)"),
			Mach: z.number().optional().describe("Mach number (default: 0)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Solver engine (default: auto)"),
			objective: z.enum(["max-ld", "min-cd", "max-clmax", "min-power", "balanced"]).optional().describe("Ranking objective (default: max-ld)"),
			target_cl: z.number().optional().describe("Target cruise CL for pre-stall interpolation and ranking"),
			min_thickness_pct: z.number().optional().describe("Minimum max thickness % chord (e.g. 11)"),
			max_thickness_pct: z.number().optional().describe("Maximum max thickness % chord (e.g. 18)"),
			min_camber_pct: z.number().optional().describe("Minimum max camber % chord"),
			max_camber_pct: z.number().optional().describe("Maximum max camber % chord"),
			min_clmax: z.number().optional().describe("Minimum required stall CL_max"),
			max_abs_cm: z.number().optional().describe("Maximum allowed |CM| at design point (or CM_0)"),
			category: z.string().optional().describe("Optional UIUC category filter"),
			query: z.string().optional().describe("Optional airfoil name substring filter"),
			alpha_start: z.number().optional().describe("Start angle of attack in degrees (default: -2)"),
			alpha_end: z.number().optional().describe("End angle of attack in degrees (default: 14)"),
			alpha_step: z.number().optional().describe("Angle increment in degrees (default: 1)"),
			max_candidates: z.number().optional().describe("Max geometry-filtered candidates to evaluate (1-200, default: 40)"),
			top: z.number().optional().describe("Number of top-ranked airfoils to return (1-50, default: 10)"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text, json, or both (default: both)"),
		},
	},
	analyze_wing_llt: {
		category: "analysis",
		displayName: "Analyze 3D Wing (LLT)",
		summary: "3D finite-wing Prandtl Lifting-Line analysis with ISA flight loads",
		description: "Analyze a 3D finite wing (trapezoidal or elliptic planform, taper, washout/twist) via Prandtl Lifting-Line Theory coupled to any 2D AeroTUI airfoil polar (or analytical section), returning CL, CDi, CDp, L/D, Oswald/span efficiency e, root bending moment CM_root, spanwise stall progression (root vs. tip stall), optional 3D polar sweep, and ISO 2533 dimensional loads (N, N·m, W).",
		returns: "3D finite-wing operating point, spanwise cl distribution, stall pattern, root bending moment, optional 3D polar, and ISA flight loads",
		schema: {
			span: z.number().describe("Wingspan b in meters"),
			root_chord: z.number().optional().describe("Root chord in meters (provide root_chord or aspect_ratio)"),
			aspect_ratio: z.number().optional().describe("Aspect ratio AR = b^2/S (used when root_chord is omitted)"),
			taper_ratio: z.number().optional().describe("Taper ratio c_tip/c_root (default: 1.0)"),
			twist_deg: z.number().optional().describe("Linear geometric twist at tip in degrees (negative = washout, default: 0)"),
			planform: z.enum(["trapezoidal", "elliptic"]).optional().describe("Wing planform shape (default: trapezoidal)"),
			airfoil: z.string().optional().describe("2D airfoil name (e.g. 'NACA 2412', 'Clark Y') to couple viscous 2D section aerodynamics"),
			alpha: z.number().optional().describe("Root angle of attack in degrees (default: 4)"),
			Re: z.number().optional().describe("Reynolds number at MAC (auto-computed from ISA when airspeed_ms is provided)"),
			Mach: z.number().optional().describe("Subsonic Mach number (0 to <0.85; auto-computed when airspeed_ms is provided)"),
			airspeed_ms: z.number().optional().describe("Optional true airspeed in m/s for ISA flight conditions and dimensional loads"),
			altitude_m: z.number().optional().describe("Optional ISO 2533 geometric altitude in meters (default: 0)"),
			delta_temp_k: z.number().optional().describe("Optional ISA temperature offset in K (default: 0)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("2D airfoil polar engine (default: auto)"),
			sweep: z.boolean().optional().describe("Compute a 3D wing polar sweep across alpha_start..alpha_end (default: false)"),
			alpha_start: z.number().optional().describe("Sweep start angle in degrees (default: -4)"),
			alpha_end: z.number().optional().describe("Sweep end angle in degrees (default: 14)"),
			alpha_step: z.number().optional().describe("Sweep angle increment in degrees (default: 1)"),
			modes: z.number().optional().describe("Number of odd Fourier modes / half-span stations (5-60, default: 25)"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text, json, or both (default: both)"),
		},
	},
	analyze_mission_performance: {
		category: "analysis",
		displayName: "Analyze Mission Performance",
		summary: "Breguet range/endurance, climb rate, ceiling & flight envelope (electric/prop/jet)",
		description: "Compute complete aircraft mission performance under ISO 2533 atmosphere coupled either directly to a 3D Prandtl Lifting-Line wing + 2D airfoil polar or an explicit drag polar. Supports electric battery, propeller, and jet propulsion, returning stall/glide/range/endurance speeds, Breguet range & endurance, climb rate (Vx/Vy/RCmax), ISA service ceiling, and power-required envelope.",
		returns: "Characteristic speeds, Breguet range & endurance, cruise drag/power, climb & ceiling, and speed envelope",
		schema: {
			takeoff_mass_kg: z.number().describe("Takeoff mass in kg"),
			propulsion_type: z.enum(["electric", "propeller", "jet"]).describe("Propulsion model: electric, propeller, or jet"),
			airfoil: z.string().optional().describe("Optional 2D airfoil name to couple via 3D wing LLT (requires span)"),
			span: z.number().optional().describe("Wingspan in meters (triggers 3D Lifting-Line wing polar coupling)"),
			root_chord: z.number().optional().describe("Root chord in meters (optional with span)"),
			aspect_ratio: z.number().optional().describe("Wing aspect ratio AR"),
			taper_ratio: z.number().optional().describe("Wing taper ratio c_tip/c_root (default 1.0)"),
			twist_deg: z.number().optional().describe("Linear wingtip twist in degrees (negative = washout)"),
			wing_area_m2: z.number().optional().describe("Explicit wing reference area in m^2 (when span omitted)"),
			cd0: z.number().optional().describe("Explicit total aircraft CD_0"),
			parasite_drag_delta_cd0: z.number().optional().describe("Non-wing parasite drag increment ΔCD_0 (default 0.012 with wing)"),
			oswald_efficiency: z.number().optional().describe("Oswald efficiency factor e"),
			cl_max: z.number().optional().describe("Aircraft maximum lift coefficient CL_max"),
			battery_mass_kg: z.number().optional().describe("Electric: battery pack mass in kg"),
			battery_energy_wh: z.number().optional().describe("Electric: total battery pack energy in Wh"),
			specific_energy_wh_kg: z.number().optional().describe("Electric: battery specific energy in Wh/kg (default 220)"),
			fuel_mass_kg: z.number().optional().describe("Propeller/jet: usable fuel mass in kg"),
			bsfc_kg_per_kwh: z.number().optional().describe("Propeller: brake specific fuel consumption in kg/(kW·h) (default 0.26)"),
			tsfc_per_hr: z.number().optional().describe("Jet: thrust specific fuel consumption in 1/hr (default 0.60)"),
			propeller_efficiency: z.number().optional().describe("Propeller efficiency η_p (0..1)"),
			motor_efficiency: z.number().optional().describe("Electric motor/ESC efficiency η_m (0..1)"),
			max_power_w: z.number().optional().describe("Electric/propeller: max sea-level power in Watts for climb & ceiling"),
			max_thrust_n: z.number().optional().describe("Jet: max sea-level thrust in Newtons for climb & ceiling"),
			altitude_m: z.number().optional().describe("Cruise ISA altitude in meters (default 0)"),
			delta_temp_k: z.number().optional().describe("ISA temperature offset in Kelvin (default 0)"),
			cruise_airspeed_ms: z.number().optional().describe("Optional cruise true airspeed in m/s (defaults to optimal best-range speed)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("2D airfoil polar engine when airfoil is specified"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text, json, or both (default: both)"),
		},
	},
	analyze_longitudinal_stability: {
		category: "analysis",
		displayName: "Longitudinal Stability & Trim",
		summary: "Stick-fixed neutral point, static margin, tail volume V_H, coupled trim & CG envelope",
		description: "Analyze aircraft longitudinal static stability and coupled 2x2 trim equilibrium for conventional-tail or canard configurations, optionally coupled to a 3D Prandtl Lifting-Line wing + 2D airfoil polar. Returns tail volume V_H, downwash dε/dα, neutral point x_np/MAC, static margin, Cm_α, Glauert elevator effectiveness τ_e, trimmed α & δ_e, trim drag CD_trim, and forward/aft CG envelope limits.",
		returns: "Neutral point, static margin, stability derivatives, cruise trim point, trim curve, and CG envelope",
		schema: {
			tail_area_m2: z.number().describe("Horizontal tail planform area S_t in m^2"),
			tail_arm_m: z.number().describe("Tail moment arm l_t from wing AC to tail AC in m (>0 aft tail, <0 canard)"),
			cg_position_mac: z.number().describe("CG position as fraction of MAC (e.g. 0.30 = 30% MAC)"),
			airfoil: z.string().optional().describe("Optional 2D wing airfoil name (when span provided)"),
			span: z.number().optional().describe("Optional wingspan in meters (triggers 3D Lifting-Line wing coupling)"),
			root_chord: z.number().optional().describe("Root chord in meters (optional with span)"),
			aspect_ratio: z.number().optional().describe("Wing aspect ratio AR"),
			taper_ratio: z.number().optional().describe("Wing taper ratio c_tip/c_root (default 1.0)"),
			wing_area_m2: z.number().optional().describe("Explicit wing area S in m^2 (when span omitted)"),
			mac_m: z.number().optional().describe("Explicit wing MAC in meters (when span omitted)"),
			wing_cm_ac: z.number().optional().describe("Explicit wing pitching moment C_m,ac"),
			wing_incidence_deg: z.number().optional().describe("Wing incidence angle in degrees (default 0)"),
			tail_aspect_ratio: z.number().optional().describe("Horizontal tail aspect ratio (default 4.5)"),
			tail_efficiency: z.number().optional().describe("Tail dynamic pressure ratio q_t/q_inf (default 0.90)"),
			tail_incidence_deg: z.number().optional().describe("Horizontal tail incidence angle in degrees (default -2)"),
			elevator_chord_ratio: z.number().optional().describe("Elevator chord ratio c_e/c_t (0.05..1.0, default 0.30)"),
			max_elevator_deg: z.number().optional().describe("Max elevator deflection ±deg (default 25)"),
			fuselage_cm_alpha: z.number().optional().describe("Destabilizing fuselage pitch slope C_m,alpha (/rad, default 0)"),
			target_cl: z.number().optional().describe("Cruise CL to trim at (default 0.5)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("2D airfoil polar engine when airfoil is specified"),
			output_format: z.enum(["text", "json", "both"]).optional().describe("Output format: text, json, or both (default: both)"),
		},
	},
	analyze_stall: {
		category: "analysis",
		displayName: "Stall Analysis",
		summary: "Stall characteristics analysis",
		description: "Analyze stall behavior and characteristics.",
		returns: "Stall type, severity, critical alpha, CL at stall",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			Re: z.number().describe("Reynolds number"),
			alpha_start: z.number().optional().describe("Starting alpha for polar (default: -2)"),
			alpha_end: z.number().optional().describe("Ending alpha for polar (default: 20)"),
		},
	},
	get_cp_distribution: {
		category: "analysis",
		displayName: "Cp Distribution",
		summary: "Pressure coefficient distribution",
		description: "Get Cp distribution over airfoil surface.",
		returns: "Upper and lower surface Cp values at each x/c location",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			alpha: z.number().describe("Angle of attack in degrees"),
			Re: z.number().describe("Reynolds number"),
			Mach: z.number().optional().describe("Mach number (default: 0)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
		},
	},
	get_bl_data: {
		category: "analysis",
		displayName: "Boundary Layer Data",
		summary: "Boundary layer data",
		description: "Get boundary layer properties (delta*, theta, Cf, H).",
		returns: "BL parameters (delta*, theta, Cf, H) at each station; separation and transition info",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			alpha: z.number().describe("Angle of attack in degrees"),
			Re: z.number().describe("Reynolds number"),
			Mach: z.number().optional().describe("Mach number (default: 0)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default: 9)"),
		},
	},
	hinge_moment: {
		category: "analysis",
		displayName: "Flap Hinge Moment",
		summary: "Flap hinge moment (XFOIL FMOM)",
		description: "Real viscous flap hinge moment Ch about a hinge x/c (CLI `hmom` parity). Needs XFOIL.",
		returns: "Ch (hinge moment), x/y force per span",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			alpha: z.number().describe("Angle of attack in degrees"),
			Re: z.number().describe("Reynolds number"),
			hinge: z.number().optional().describe("Flap hinge x/c location (default 0.75)"),
			deflection: z.number().optional().describe("Flap deflection in degrees (default 0)"),
			Mach: z.number().optional().describe("Mach number (default 0)"),
			Ncrit: z.number().optional().describe("Transition N-factor (default 9)"),
		},
	},

	// ------------------------------------------------------------------ geometry
	generate_naca: {
		category: "geometry",
		displayName: "Generate NACA",
		summary: "Generate NACA airfoil coordinates",
		description: "Generate NACA 4-digit airfoil geometry.",
		returns: "Airfoil geometry, Kulfan parameters, thickness/camber info",
		schema: {
			designation: z.string().describe('NACA designation (e.g., "2412", "0012")'),
		},
	},
	export_coordinates: {
		category: "geometry",
		displayName: "Export Coordinates",
		summary: "Export airfoil coordinates",
		description: "Export airfoil in .dat or JSON format.",
		returns: "Coordinate data in specified format",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			format: z.enum(["dat", "json"]).default("dat").describe("Export format"),
		},
	},
	list_airfoils: {
		category: "geometry",
		displayName: "List Airfoils",
		summary: "List available airfoils",
		description: "List / search available airfoils (NACA + the UIUC catalogue).",
		returns: "List of available airfoil names",
		schema: {
			query: z.string().optional().describe("Search query to filter airfoils"),
			category: z.string().optional().describe("Filter by category (e.g., symmetric, general-aviation, laminar)"),
			limit: z.number().optional().describe("Max results (default: 50)"),
		},
	},
	analyze_inviscid: {
		category: "geometry",
		displayName: "Inviscid Analysis",
		summary: "Inviscid panel analysis",
		description: "Run inviscid (no boundary layer) analysis.",
		returns: "CL, CM (no CD without viscous effects)",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			alpha: z.number().describe("Angle of attack in degrees"),
		},
	},
	inverse_design: {
		category: "geometry",
		displayName: "Inverse Design",
		summary: "Inverse design (MDES/QDES)",
		description: "Design airfoil to match target Cp distribution.",
		returns: "New airfoil geometry, convergence info, RMS error",
		schema: {
			airfoil: z.string().describe("Baseline airfoil for inverse design"),
			mode: z.enum(["mdes", "qdes"]).describe("Design mode: mdes (full inverse) or qdes (mixed inverse)"),
			alpha: z.number().optional().describe("Design angle of attack (default: 5)"),
			Re: z.number().optional().describe("Reynolds number for baseline Cp (default: 1e6)"),
			cp_scale: z.number().optional().describe("Scale factor for target Cp (default: 1.0)"),
		},
	},
	modify_airfoil: {
		category: "geometry",
		displayName: "Modify Airfoil Geometry",
		summary: "Modify airfoil geometry",
		description: "Scale thickness/camber, set thickness %, deflect a flap, smooth, or blend two airfoils (CLI tfac/tset/camber/flap/smooth/blend parity). Returns the modified .dat.",
		returns: "Modified airfoil name, point count, and .dat",
		schema: {
			operation: z.enum(["thickness_scale", "thickness_set", "camber_scale", "flap", "smooth", "blend"]).describe("Modification: thickness_scale(×), thickness_set(%), camber_scale(×), flap(deg), smooth, blend"),
			airfoil: z.string().describe("Base airfoil (NACA or name)"),
			amount: z.number().optional().describe("thickness_scale/camber_scale: factor · thickness_set: % · flap: degrees · smooth: strength 0-1"),
			hinge: z.number().optional().describe("flap hinge x/c (default 0.75)"),
			iterations: z.number().optional().describe("smooth iterations (default 2)"),
			airfoil2: z.string().optional().describe("blend: the second airfoil"),
			weight: z.number().optional().describe("blend weight 0-1 (0=first, 1=second, default 0.5)"),
		},
	},

	// ------------------------------------------------------------------ batch
	batch_analyze: {
		category: "batch",
		displayName: "Batch Analysis",
		summary: "Batch analysis at multiple Re",
		description: "Run polar sweeps at multiple Reynolds numbers. Ordinary analysis allows at most 1000 total alpha/Re points and 1000 Reynolds rows per request; excess batches are rejected before any point. Explicit openfoam/su2 CFD checks all conditions before execution and allows at most 64 total alpha/Re points per request. Split larger batches; point diagnostics are available through result resources.",
		returns: "Summary table with CL_max, L/D_max for each Re; full JSON data",
		schema: {
			airfoil: z.string().trim().min(1).max(256).describe("NACA designation or airfoil name"),
			alpha_range: z.object({
				start: z.number().describe("Start angle of attack"),
				end: z.number().describe("End angle of attack"),
				step: z.number().describe("Step size"),
			}).describe("Alpha range for sweep"),
			Re_list: z.array(z.number().finite().positive()).min(1).max(1000).describe("Positive finite Reynolds numbers, at most 1000 rows and 1000 total alpha/Re points (CFD: 64 total)"),
			Mach: z.number().optional().describe("Mach number (default 0; explicit su2 requires 0 < Mach <= 0.3)"),
			engine: coefficientEngineSchema.optional().describe(coefficientEngineDescription),
		},
	},
	sensitivity_analysis: {
		category: "batch",
		displayName: "Sensitivity Analysis",
		summary: "Sensitivity to geometry changes",
		description: "Analyze sensitivity of aero coefficients to geometry parameters.",
		returns: "Sensitivity derivatives dCL/dvar, dCD/dvar, d(L/D)/dvar",
		schema: {
			baseline_airfoil: z.string().describe("Baseline NACA designation or airfoil name"),
			alpha: z.number().describe("Angle of attack for analysis"),
			Re: z.number().describe("Reynolds number"),
			variables: z.array(z.enum(["thickness", "camber", "camber_pos"])).describe("Variables to analyze sensitivity for"),
			delta: z.number().optional().describe("Perturbation size (default: 0.01 = 1%)"),
		},
	},
	mach_sweep: {
		category: "batch",
		displayName: "Mach Sweep",
		summary: "Mach sweep at fixed alpha/Re",
		description: "Hold alpha + Re, vary Mach — compressibility trend (CLI `machsweep` parity).",
		returns: "Polar points (Mach, CL, CD, CM, L/D)",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			alpha: z.number().describe("Fixed angle of attack in degrees"),
			Re: z.number().describe("Fixed Reynolds number"),
			mach_min: z.number().optional().describe("Sweep start Mach (default 0)"),
			mach_max: z.number().optional().describe("Sweep end Mach (default 0.6)"),
			mach_step: z.number().optional().describe("Mach increment (default 0.1)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine (xfoil/neuralfoil show the Mach effect; analytical does not)"),
		},
	},

	// -------------------------------------------------------------------- vault
	vault_save_polar: {
		category: "vault",
		displayName: "Save Polar",
		summary: "Save polar to vault",
		description: "Store polar data for later retrieval.",
		returns: "Saved polar ID and confirmation",
		schema: {
			airfoil: z.string().describe("Airfoil name"),
			Re: z.number().describe("Reynolds number"),
			polar: z.array(z.object({
				alpha: z.number(),
				CL: z.number(),
				CD: z.number(),
				CM: z.number().optional(),
			})).min(1, "must contain at least one point").describe("Polar data points (at least one)"),
			notes: z.string().optional().describe("Optional notes"),
			tags: z.array(z.string()).optional().describe("Optional tags"),
		},
	},
	vault_list_polars: {
		category: "vault",
		displayName: "List Polars",
		summary: "List stored polars",
		description: "List all polars in the vault.",
		returns: "List of stored polars with metadata",
		schema: {
			airfoil: z.string().optional().describe("Filter by airfoil name"),
			limit: z.number().optional().describe("Max results (default: 20)"),
		},
	},
	vault_get_polar: {
		category: "vault",
		displayName: "Get Polar",
		summary: "Get stored polar",
		description: "Retrieve a specific polar by ID.",
		returns: "Full polar data with points and characteristics",
		schema: {
			id: z.string().describe("Polar ID"),
		},
	},
	vault_delete_polar: {
		category: "vault",
		displayName: "Delete Polar",
		summary: "Delete polar from vault",
		description: "Remove a polar from storage.",
		returns: "Deletion confirmation",
		schema: {
			id: z.string().describe("Polar ID to delete"),
		},
	},
	vault_export_polar: {
		category: "vault",
		displayName: "Export Polar",
		summary: "Export polar to file",
		description: "Export polar as CSV, JSON, or XFOIL format.",
		returns: "Exported polar data in the specified format",
		schema: {
			id: z.string().describe("Polar ID to export"),
			format: z.enum(["csv", "json", "xfoil"]).describe("Export format"),
		},
	},

	// ---------------------------------------------------------------------- vsp
	vsp_create_model: {
		category: "vsp",
		displayName: "Create VSP Model",
		summary: "Create OpenVSP model",
		description: "Create a new empty OpenVSP model.",
		returns: "Model info with name and version",
		schema: {
			name: z.string().optional().describe("Model name (default: 'AeroTUI Design')"),
		},
	},
	vsp_create_demo: {
		category: "vsp",
		displayName: "Create Demo Aircraft",
		summary: "Create a demo aircraft",
		description: "Build a ready-made demo aircraft (wing + tails + fuselage) from the shared preset library.",
		returns: "The created model's name + its geometries",
		schema: {
			type: z.enum(["glider", "cessna", "uav", "airliner", "flyingwing"]).describe("Demo aircraft type"),
		},
	},
	vsp_build_wing: {
		category: "vsp",
		displayName: "Build Wing from Airfoils",
		summary: "Loft a wing from airfoils",
		description: "Build a multi-section wing lofted from library airfoils — per-station airfoil + chord, per-segment span/sweep/dihedral/twist.",
		returns: "The built wing's name, id and station count",
		schema: {
			name: z.string().optional().describe("Wing name (default: 'Wing')"),
			stations: z.array(z.object({
				airfoil: z.string().describe("Library airfoil name (e.g. 'NACA 2412', 'clark-y')"),
				chord: z.number().describe("Chord at this station (m)"),
				twist: z.number().optional().describe("Twist/incidence at this station (deg)"),
			})).min(2).describe("Cross-section stations, root→tip (≥2)"),
			segments: z.array(z.object({
				span: z.number().describe("Segment span (m, half-wing)"),
				sweep: z.number().optional().describe("LE sweep (deg)"),
				dihedral: z.number().optional().describe("Dihedral (deg)"),
			})).describe("Segments joining the stations (exactly stations−1)"),
		},
	},
	vsp_build_aircraft: {
		category: "vsp",
		displayName: "Build Full Aircraft",
		summary: "Assemble a full aircraft",
		description: "Assemble a full airframe (main wing + optional fuselage + H/V tails) into ONE model — ready for vsp_run_vspaero or a section→cfd_run.",
		returns: "The assembled model name, parts and geometry list",
		schema: {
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
	},
	vsp_add_wing: {
		category: "vsp",
		displayName: "Add Wing",
		summary: "Add wing to model",
		description: "Add a wing with specified geometry.",
		returns: "Wing ID and geometry parameters",
		schema: {
			name: z.string().optional().describe("Wing name (default: 'Main Wing')"),
			span: z.number().positive().describe("Total wingspan in meters"),
			rootChord: z.number().positive().describe("Root chord length in meters"),
			tipChord: z.number().positive().optional().describe("Tip chord length in meters (default: same as root)"),
			sweep: z.number().optional().describe("Sweep angle in degrees (default: 0)"),
			dihedral: z.number().optional().describe("Dihedral angle in degrees (default: 0)"),
			twist: z.number().optional().describe("Tip twist angle in degrees (default: 0)"),
			airfoilFile: z.string().optional().describe("Path to .dat airfoil file to use"),
		},
	},
	vsp_add_fuselage: {
		category: "vsp",
		displayName: "Add Fuselage",
		summary: "Add fuselage to model",
		description: "Add a fuselage with length and diameter.",
		returns: "Fuselage ID and geometry parameters",
		schema: {
			name: z.string().optional().describe("Fuselage name (default: 'Fuselage')"),
			length: z.number().positive().describe("Fuselage length in meters"),
			diameter: z.number().positive().describe("Maximum fuselage diameter in meters"),
		},
	},
	vsp_save_model: {
		category: "vsp",
		displayName: "Save Model",
		summary: "Save model to .vsp3 file",
		description: "Save current model to disk.",
		returns: "Save confirmation with filepath",
		schema: {
			filepath: z.string().describe("Output path for .vsp3 file"),
		},
	},
	vsp_set_wing_airfoil: {
		category: "vsp",
		displayName: "Set Wing Airfoil",
		summary: "Set wing airfoil profile",
		description: "Apply airfoil to wing section.",
		returns: "Confirmation with airfoil and section details",
		schema: {
			wingId: z.string().describe("Wing component ID"),
			airfoil: z.string().describe("NACA designation or airfoil name from AeroTUI"),
			sectionIndex: z.number().optional().describe("Wing section index (default: 0 = root, applies to all sections)"),
		},
	},
	vsp_export_model: {
		category: "vsp",
		displayName: "Export Model",
		summary: "Export model to CAD format",
		description: "Export as STL, OBJ, STEP, etc.",
		returns: "Export confirmation with filepath and format",
		schema: {
			filepath: z.string().describe("Output file path"),
			format: z.enum(["stl", "obj", "step", "iges", "dxf", "svg"]).describe("Export format"),
		},
	},
	vsp_open_gui: {
		category: "vsp",
		displayName: "Open VSP GUI",
		summary: "Open OpenVSP GUI",
		description: "Launch OpenVSP graphical interface.",
		returns: "GUI launch confirmation",
		schema: {
			filepath: z.string().optional().describe("Path to .vsp3 file to open (uses current model if not specified)"),
		},
	},
	vsp_check_status: {
		category: "vsp",
		displayName: "Check VSP Status",
		summary: "Check OpenVSP availability",
		description: "Check if OpenVSP is installed.",
		returns: "OpenVSP availability status, version, and paths",
		schema: {},
	},
	vsp_load_model: {
		category: "vsp",
		displayName: "Load Model",
		summary: "Load .vsp3 model file",
		description: "Load existing OpenVSP model.",
		returns: "Loaded model info with components list",
		schema: {
			filepath: z.string().describe("Path to .vsp3 model file"),
		},
	},
	vsp_list_components: {
		category: "vsp",
		displayName: "List Components",
		summary: "List model components",
		description: "List all geometries in model.",
		returns: "List of components with ID, name, and type",
		schema: {},
	},
	vsp_extract_airfoil: {
		category: "vsp",
		displayName: "Extract Airfoil",
		summary: "Extract airfoil from wing",
		description: "Get airfoil at spanwise station.",
		returns: "Airfoil x,y coordinate arrays",
		schema: {
			componentId: z.string().describe("Wing component ID"),
			station: z.number().min(0).max(1).describe("Spanwise station (0-1)"),
		},
	},
	vsp_run_vspaero: {
		category: "vsp",
		displayName: "Run VSPAero",
		summary: "Run VSPAero analysis",
		description: "Run steady full-model aerodynamic analysis with explicit flight conditions and verified effective settings. Numerical convergence remains unverified.",
		returns: "Aerodynamic coefficients, unavailable optional values, residual evidence and effective solver configuration",
		schema: {
			alpha: z.union([z.number().finite().min(-180).max(180), z.array(z.number().finite().min(-180).max(180)).min(1).max(100)]).describe("Angle(s) of attack in degrees; distinct uniformly spaced sweep points"),
			mach: z.number().finite().min(0).max(5).optional().describe("Mach number (default: 0; input bounds are not scientific qualification)"),
			beta: z.number().finite().min(-180).max(180).optional().describe("Sideslip angle β in degrees (default: 0)"),
			reynoldsNumber: z.number().finite().gt(.0000005).max(1e12).optional().describe("Reference Reynolds number (ReCref; default: 1e7)"),
			refArea: z.number().finite().gt(.0000005).max(1e12).optional().describe("Reference area in model length units squared; otherwise first wing area"),
			refSpan: z.number().finite().gt(.0000005).max(1e6).optional().describe("Reference span in model length units; otherwise first wing span"),
			refChord: z.number().finite().gt(.0000005).max(1e6).optional().describe("Reference chord in model length units; otherwise first wing average chord"),
			cgLocation: z.array(z.number().finite().min(-1e12).max(1e12)).length(3).optional().describe("Moment reference [x,y,z] in model coordinates and length units (default: [0,0,0])"),
			numWakeIterations: z.number().int().min(3).max(255).optional().describe("Maximum wake iterations (default: 5; does not establish convergence)"),
			numCpuThreads: z.number().int().min(1).max(255).optional().describe("Solver CPU threads (default: 4)"),
			analysisType: z.enum(["panel", "vortex_lattice"]).optional().describe("Analysis method"),
		},
	},
	vsp_fea_list_structures: {
		category: "vsp",
		displayName: "List FEA Structures",
		summary: "List FEA structures",
		description: "List internal structures (ribs/spars/skin) and their parts on the model.",
		returns: "Structures with their parts (type, location)",
		schema: {},
	},
	vsp_fea_add_structure: {
		category: "vsp",
		displayName: "Add FEA Structure",
		summary: "Add an FEA structure",
		description: "Create an FEA structure (skin included) on a geometry. Auto-picks the first geom if geomId omitted.",
		returns: "The new structure's index/id",
		schema: {
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
			name: z.string().optional().describe("Structure name"),
		},
	},
	vsp_fea_add_part: {
		category: "vsp",
		displayName: "Add FEA Part (rib/spar)",
		summary: "Add a rib/spar to a structure",
		description: "Add an FEA part. Keep spars forward of mid-chord (location ≲0.45) to avoid the mesher's thin-TE crash.",
		returns: "The new part's id",
		schema: {
			type: z.enum(["rib", "spar", "polyspar", "slice", "ribarray", "fixpoint", "dome", "trim"]).describe("Part kind"),
			location: z.number().optional().describe("relative span/chord centre 0-1 (spars: keep ≲0.45)"),
			theta: z.number().optional().describe("in-plane angle, degrees"),
			structIndex: z.number().optional().describe("structure index (default 0)"),
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
		},
	},
	vsp_fea_delete_part: {
		category: "vsp",
		displayName: "Delete FEA Part",
		summary: "Delete an FEA part",
		description: "Remove a part by id from a structure.",
		returns: "Confirmation",
		schema: {
			partId: z.string().describe("Part id to delete"),
			structIndex: z.number().optional().describe("structure index (default 0)"),
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
		},
	},
	vsp_fea_mesh: {
		category: "vsp",
		displayName: "Mesh FEA Structure",
		summary: "Mesh an FEA structure",
		description: "Generate the FEM mesh (STL + CalculiX .inp); returns node/element counts + file paths.",
		returns: "node/element counts + STL/.inp paths",
		schema: {
			structIndex: z.number().optional().describe("structure index (default 0)"),
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
			baseLen: z.number().optional().describe("base element edge length (omit for OpenVSP default)"),
		},
	},
	vsp_fea_solve: {
		category: "vsp",
		displayName: "Solve FEA (CalculiX)",
		summary: "Solve with CalculiX",
		description: "Cantilever static solve (clamp centreline, lift tips). Returns max von Mises, tip deflection, safety factor.",
		returns: "max von Mises, tip deflection, safety factor",
		schema: {
			structIndex: z.number().optional().describe("structure index (default 0)"),
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
			load: z.number().optional().describe("total lift in Newtons (default 2000)"),
			material: z.string().optional().describe("material name (see vsp_fea_list_materials)"),
			rootLocation: z.enum(["auto", "center", "min-y", "max-y"]).optional().describe("cantilever root placement (default: auto)"),
		},
	},
	vsp_fea_list_materials: {
		category: "vsp",
		displayName: "List FEA Materials",
		summary: "List FEA materials",
		description: "List the structural material library (E, ν, ρ, yield).",
		returns: "Material list with properties",
		schema: {},
	},
	vsp_fea_aerostructural: {
		category: "vsp",
		displayName: "Aero-structural Sizing",
		summary: "Aero-structural sizing wizard",
		description: "Size the wing structure for a flight load (n·W): mesh, solve, report stress/deflection/safety-factor + PASS/FAIL vs target.",
		returns: "stress/deflection/safety-factor + PASS/FAIL",
		schema: {
			weightKg: z.number().optional().describe("aircraft weight in kg"),
			weightN: z.number().optional().describe("aircraft weight in N (overrides weightKg)"),
			loadFactor: z.number().optional().describe("limit load factor n (default 2.5)"),
			material: z.string().optional().describe("material name (default Aluminium)"),
			targetSF: z.number().optional().describe("required safety factor (default 1.5)"),
			structIndex: z.number().optional().describe("structure index (default 0)"),
			geomId: z.string().optional().describe("Parent geometry id (default: first geom)"),
			rootLocation: z.enum(["auto", "center", "min-y", "max-y"]).optional().describe("cantilever root placement (default: auto)"),
		},
	},

	// ------------------------------------------------------------------ advanced
	optimize_airfoil: {
		category: "advanced",
		displayName: "Optimize Airfoil (GA)",
		summary: "GA optimize airfoil geometry",
		description: "Evolve an airfoil for an objective (max L/D, min drag, max CL, max L/D range). Design-tab optimizer parity. Returns best variables, fitness, improvement ratio + optimized .dat.",
		returns: "Best variables, fitness, improvement ratio, CL/CD/CM/LD, optimized .dat",
		schema: {
			airfoil: z.string().describe('Base airfoil, e.g. "NACA 2412"'),
			preset: z.enum(["cruise-efficiency", "low-speed-climb", "min-drag", "glider"]).optional().describe("Named preset (sets objective + constraints + active variables)"),
			objective: z.enum(["maximize_ld", "minimize_drag", "maximize_cl", "maximize_ld_range"]).optional().describe("Optimization objective (overrides the preset's)"),
			targetCL: z.number().optional().describe("Target CL for L/D and min-drag objectives"),
			Re: z.number().optional().describe("Reynolds number (default 1e6 / the preset's)"),
			Mach: z.number().optional().describe("Mach number (default 0 / the preset's)"),
			generations: z.number().optional().describe("Max GA generations (default 15)"),
			population: z.number().optional().describe("Population size (default 20)"),
		},
	},
	export_figures: {
		category: "advanced",
		displayName: "Export Polar Figures",
		summary: "Export the 4 headline polar figures",
		description: "Generate a polar and write the four headline figures (CL-α, drag polar, L/D-α, CM-α) as PNG or SVG. Figure Studio parity.",
		returns: "Paths of the written figure files",
		schema: {
			airfoil: z.string().describe("NACA designation or airfoil name"),
			Re: z.number().describe("Reynolds number"),
			format: z.enum(["png", "svg"]).optional().describe("Figure format (default png)"),
			alpha_start: z.number().optional().describe("Sweep start alpha (default -5)"),
			alpha_end: z.number().optional().describe("Sweep end alpha (default 15)"),
			alpha_step: z.number().optional().describe("Alpha step (default 0.5)"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine"),
			dir: z.string().optional().describe("Output directory (default: a temp dir)"),
		},
	},
	design_list_snapshots: {
		category: "advanced",
		displayName: "List Design Snapshots",
		summary: "List design snapshots",
		description: "List the git-backed design snapshots (Design-tab history parity): id, name, savedAt, stored result, note, parentId.",
		returns: "Array of snapshots",
		schema: {},
	},
	design_save_snapshot: {
		category: "advanced",
		displayName: "Save Design Snapshot",
		summary: "Save a design snapshot",
		description: "Snapshot an airfoil's geometry + analysis to the git-backed store.",
		returns: "The saved snapshot metadata (id, name, result, note)",
		schema: {
			airfoil: z.string().describe("Airfoil to snapshot (NACA or name)"),
			alpha: z.number().optional().describe("Analysis alpha for the stored result (default 5)"),
			Re: z.number().optional().describe("Reynolds number (default 1e6)"),
			note: z.string().optional().describe("One-line note"),
			engine: z.enum(["auto", "neuralfoil", "xfoil", "analytical"]).optional().describe("Analysis engine"),
		},
	},
	design_restore_snapshot: {
		category: "advanced",
		displayName: "Restore Design Snapshot",
		summary: "Restore a design snapshot",
		description: "Restore a snapshot's geometry; returns name, point count, and .dat.",
		returns: "Restored airfoil name, point count, .dat",
		schema: {
			id: z.string().describe("Snapshot id (see design_list_snapshots)"),
		},
	},
	design_compare_snapshots: {
		category: "advanced",
		displayName: "Compare Design Snapshots",
		summary: "Compare two design snapshots",
		description: "Geometry (t/c, camber, TE) + stored-result deltas between two snapshots (Design Compare parity).",
		returns: "Per-snapshot geometry/result + geometry and result deltas",
		schema: {
			idA: z.string().describe("First snapshot id"),
			idB: z.string().describe("Second snapshot id"),
		},
	},
	env_doctor: {
		category: "advanced",
		displayName: "Environment Doctor",
		summary: "Dependency / environment check",
		description: "Shared CLI doctor report: complete dependency inventory, detection/operation evidence and separate scientific support. Routine checks only detect; opt into bounded functional verification. Named features limit work to their requirements. Never installs tools.",
		returns: "Schema-versioned platform, dependencies, selected feature readiness and collection completion",
		schema: {
			features: z.array(z.enum(Object.keys(FEATURE_CATALOG) as [FeatureId, ...FeatureId[]])).max(Object.keys(FEATURE_CATALOG).length).optional().describe("Selected feature IDs; omit for core readiness plus optional inventory"),
			verify: z.boolean().optional().describe("Run functional checks; default false performs detection only"),
			timeout_ms: z.number().int().min(1).max(120000).optional().describe("Total collection deadline in milliseconds; default 20000 for detection or 60000 for verification, plus bounded cleanup"),
		},
	},
	neuralfoil_status: {
		category: "advanced",
		displayName: "NeuralFoil Status",
		summary: "Is the NeuralFoil ML engine available?",
		description: "Whether the real NeuralFoil ML bridge is installed (vs the analytical fallback).",
		returns: "{ available, python }",
		schema: {},
	},
	get_config: {
		category: "advanced",
		displayName: "Get Resolved Config",
		summary: "Resolved AeroTUI config",
		description: "The resolved configuration (built-in defaults < config.toml): engine, analysis defaults, autoEngine, figure defaults.",
		returns: "The AeroTUIConfig object",
		schema: {},
	},
	learn_list_modules: {
		category: "advanced",
		displayName: "List Learn Modules",
		summary: "List Learn curriculum modules",
		description: "Outline of the in-app aerospace course (modules + sections, theory + tool manuals).",
		returns: "Modules with their sections (id, title, summary)",
		schema: {},
	},
	learn_get_section: {
		category: "advanced",
		displayName: "Get Learn Section",
		summary: "Get a Learn section's content",
		description: "A single Learn section's structured content blocks by id.",
		returns: "Module, section title, summary, and content blocks",
		schema: {
			section: z.string().describe('Section id, ideally "moduleId/sectionId" (bare ids are NOT unique across modules — e.g. "use" appears in 3)'),
		},
	},
} satisfies Record<string, ToolCatalogEntry>;

/** Category display names (order = the order MCP_TOOLS is listed in). */
export const CATEGORY_ORDER: MCPToolCategory[] = [
	"analysis",
	"geometry",
	"advanced",
	"batch",
	"vault",
	"vsp",
];

export const CATEGORY_DISPLAY_NAMES: Record<MCPToolCategory, string> = {
	analysis: "Analysis",
	geometry: "Geometry",
	advanced: "Advanced",
	batch: "Batch",
	vault: "Vault",
	vsp: "OpenVSP",
};

export default TOOL_CATALOG;
