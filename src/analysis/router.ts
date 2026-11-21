/**
 * Analysis router — THE engine-selection and dispatch layer.
 *
 * Owns selectEngine (auto → NeuralFoil, explicit engine wins, inverse design
 * → XFOIL), the bridge-vs-analytical degrade with honest `source` tags, and
 * the engine-aware analyze/generatePolar/generatePolarSweep entry points.
 * Moved out of core/polar.ts so core/ stays pure domain (no analysis,
 * integrations or subprocess imports).
 */

import {
	analyzeAirfoil as analyzeWithNeuralFoil,
	getNeuralFoil,
	type NeuralFoilResult,
	type NeuralFoilValue,
} from "./neuralfoil/python-bridge";
import { isNeuralFoilInstalled } from "../integrations/neuralfoil/installer";
import { NeuralFoilEngine } from "./neuralfoil/engine";
import { isXfoilMandatoryFailure, XfoilWrapper } from "./xfoil/wrapper";
import { ensureKulfan } from "../core/airfoil";
import { isCfdEngine, resolveAutoEngine } from "../core/engines";
import { polarAlphas } from "../core/sweep";
import type {
	AeroResult,
	Airfoil,
	AnalysisConfig,
	EngineType,
	FlowConditions,
	Polar,
	PolarCharacteristics,
} from "../core/types";

// =============================================================================
// Analysis Engine Management
// =============================================================================

let xfoilWrapper: XfoilWrapper | null = null;

/**
 * Get or create XFOIL wrapper instance
 */
async function getXfoil(): Promise<XfoilWrapper> {
	if (!xfoilWrapper) {
		xfoilWrapper = new XfoilWrapper();
	}
	return xfoilWrapper;
}

/**
 * Select the analysis engine for a request. THE default-engine policy:
 * an explicit non-auto engine always wins; inverse design requires XFOIL;
 * otherwise (the "auto" default) NeuralFoil answers — the real ML bridge when
 * the managed venv is installed, transparently degrading to the pure-TS
 * analytical estimate when it isn't (results carry an honest `source` tag
 * either way). Exported for the engine-selection unit tests.
 */
export function selectEngine(
	config: AnalysisConfig,
	_batchSize: number,
	needsInverse = false,
): EngineType {
	// User explicit preference
	if (config.engine && config.engine !== "auto") {
		return config.engine;
	}

	// Inverse design requires XFOIL
	if (needsInverse) {
		return "xfoil";
	}

	// Ordinary analysis never escalates to CFD, even for a single point or a
	// legacy config/session that predates the restricted auto-target type.
	return resolveAutoEngine(config.autoEngine);
}

// =============================================================================
// Single-Point Analysis
// =============================================================================

/**
 * Analyze airfoil at a single flow condition
 */
export async function analyze(
	airfoil: Airfoil,
	conditions: FlowConditions,
	config: AnalysisConfig = {},
): Promise<AeroResult> {
	const af = ensureKulfan(airfoil);
	const engine = selectEngine(config, 1);

	if (engine === "neuralfoil") {
		return analyzeWithNeuralFoilEngine(af, conditions, config);
	} else if (engine === "xfoil") {
		return analyzeWithXfoilEngine(af, conditions, config);
	} else if (isCfdEngine(engine)) {
		const { analyzeCfd } = await import("./cfd-engine");
		return analyzeCfd(af, conditions, { ...config, engine });
	} else {
		return analyzeWithAnalytical(af, conditions);
	}
}

// Pure-TS NeuralFoil estimation engine — the always-available fallback for when
// the optional Python NeuralFoil package isn't installed. The availability flag
// means we only pay the Python startup-timeout probe ONCE, not on every call.
let tsNeuralFoil: NeuralFoilEngine | null = null;
let pythonNeuralFoilAvailable: boolean | null = null; // null = not yet probed

function getTsNeuralFoil(): NeuralFoilEngine {
	if (!tsNeuralFoil) tsNeuralFoil = new NeuralFoilEngine("medium");
	return tsNeuralFoil;
}

/**
 * Reach for the Python bridge only when the managed venv is installed AND we're
 * not under the test runner (Bun sets NODE_ENV=test). This keeps the suite
 * deterministic and subprocess-free even on a dev machine with NeuralFoil
 * installed, while CI/default users (no venv) take the analytical path for free.
 */
function neuralFoilBridgeEnabled(): boolean {
	return process.env.NODE_ENV !== "test" && isNeuralFoilInstalled();
}

/**
 * Analyze with NeuralFoil. Prefers the Python bridge (real ML model); if that's
 * unavailable (package missing / startup timeout) it transparently degrades to
 * the pure-TS estimation engine so analysis always returns a result instead of
 * hanging or throwing.
 */
async function analyzeWithNeuralFoilEngine(
	airfoil: Airfoil,
	conditions: FlowConditions,
	config: AnalysisConfig,
): Promise<AeroResult> {
	if (!airfoil.kulfan) {
		throw new Error(
			"Airfoil must have Kulfan parameters for NeuralFoil analysis",
		);
	}

	const alpha = Array.isArray(conditions.alpha)
		? conditions.alpha[0]
		: conditions.alpha;
	const Re = Array.isArray(conditions.Re) ? conditions.Re[0] : conditions.Re;

	// Only reach for the Python bridge when it's enabled (managed venv installed,
	// not under the test runner). Otherwise this is a cheap miss — CI, the test
	// suite, and default users take the analytical path with zero subprocess spawn.
	if (pythonNeuralFoilAvailable !== false && neuralFoilBridgeEnabled()) {
		try {
			const result = await analyzeWithNeuralFoil({
				kulfan_parameters: airfoil.kulfan,
				alpha,
				Re,
				mach: conditions.Mach,
				model_size: config.modelSize || "large",
				n_crit: conditions.Ncrit,
			});
			pythonNeuralFoilAvailable = true;

			// A null (non-finite, never serialized as NaN) value means the model
			// returned garbage for this condition — reject so the fallback fires.
			const extractValue = (v: NeuralFoilValue): number => {
				const out = Array.isArray(v) ? v[0] : v;
				if (out === null || !Number.isFinite(out)) {
					throw new Error("NeuralFoil returned a non-finite result");
				}
				return out;
			};

			return {
				alpha,
				CL: extractValue(result.CL),
				CD: extractValue(result.CD),
				CM: extractValue(result.CM),
				Top_Xtr: extractValue(result.Top_Xtr),
				Bot_Xtr: extractValue(result.Bot_Xtr),
				source: "neuralfoil",
				analysis_confidence: extractValue(result.analysis_confidence),
			};
		} catch (e) {
			// Python NeuralFoil unavailable — stop probing the slow path, and
			// SURFACE the reason: the old bare catch silently masked a 15s
			// timeout / NaN-JSON loss behind an unlabelled analytical fallback.
			pythonNeuralFoilAvailable = false;
			console.warn(
				`NeuralFoil bridge failed (${e instanceof Error ? e.message : String(e)}); falling back to the analytical estimate`,
			);
		}
	}

	// Pure-TS analytical fallback (always converges, no external deps). Mach
	// rides through — dropping it here silently evaluated every fallback at
	// Mach 0 even when the caller configured a compressible condition.
	const out = getTsNeuralFoil().analyzeAirfoil(
		airfoil,
		alpha,
		Re,
		conditions.Mach ?? 0,
	);
	return { ...out, alpha, source: "analytical" };
}

/**
 * Analyze using XFOIL with optional NeuralFoil fallback
 */
async function analyzeWithXfoilEngine(
	airfoil: Airfoil,
	conditions: FlowConditions,
	config: AnalysisConfig,
): Promise<AeroResult> {
	const signal = config.signal;
	signal?.throwIfAborted();
	const xfoil = await getXfoil();
	signal?.throwIfAborted();
	const alpha = Array.isArray(conditions.alpha)
		? conditions.alpha[0]
		: conditions.alpha;
	const Re = Array.isArray(conditions.Re) ? conditions.Re[0] : conditions.Re;

	try {
		// Try XFOIL analysis with retry
		const result = await xfoil.analyzeWithRetry(airfoil, {
			alpha,
			Re,
			Mach: conditions.Mach,
			Ncrit: conditions.Ncrit,
			xtrTop: conditions.xtrTop,
			xtrBot: conditions.xtrBot,
			// PPAR paneling was dropped on the routed path (auto→xfoil, service.analyze,
			// generated polars) → inconsistent results vs a direct p/Enter call.
			panelParams: config.panelParams,
		}, signal && { signal });
		signal?.throwIfAborted();

		// Check if converged
		if (result.converged) {
			return {
				alpha,
				CL: result.CL,
				CD: result.CD,
				CM: result.CM,
				CDp: result.CDp,
				Top_Xtr: result.Top_Xtr,
				Bot_Xtr: result.Bot_Xtr,
				source: "xfoil",
				converged: result.converged,
			};
		}

		// If not converged and fallback enabled, try NeuralFoil
		if (config.fallbackToNeuralFoil && airfoil.kulfan) {
			console.warn(
				`XFOIL failed at alpha=${alpha}, falling back to NeuralFoil`,
			);
			const nfResult = await analyzeWithNeuralFoilEngine(
				airfoil,
				conditions,
				config,
			);
			signal?.throwIfAborted();
			// Keep the fallback's real provenance (ML "neuralfoil" or "analytical").
			return nfResult;
		}

		// Return unconverged XFOIL result
		return {
			alpha,
			CL: result.CL,
			CD: result.CD,
			CM: result.CM,
			CDp: result.CDp,
			Top_Xtr: result.Top_Xtr,
			Bot_Xtr: result.Bot_Xtr,
			source: "xfoil",
			converged: false,
		};
	} catch (error) {
		// Mandatory failures and distinct errors during cancellation must escape.
		if (signal?.aborted || isXfoilMandatoryFailure(error)) throw error;
		// XFOIL execution error - try fallback
		if (config.fallbackToNeuralFoil && airfoil.kulfan) {
			console.warn(`XFOIL error at alpha=${alpha}, falling back to NeuralFoil`);
			const result = await analyzeWithNeuralFoilEngine(airfoil, conditions, config);
			signal?.throwIfAborted();
			return result;
		}
		throw error;
	}
}

/**
 * Analyze using the analytical estimate. Delegates to the SAME calibrated pure-TS
 * engine as the NeuralFoil fallback (a real stall model + XFOIL-fit CLmax and a
 * drag polar centred on the design CL). The old inline thin-airfoil line here had no
 * stall (CL climbed to ~2 at 18°) and a spurious AR=5 induced-drag term — so
 * engine:"analytical" was far worse than the identically-tagged NeuralFoil fallback.
 */
function analyzeWithAnalytical(
	airfoil: Airfoil,
	conditions: FlowConditions,
): AeroResult {
	const alpha = Array.isArray(conditions.alpha)
		? conditions.alpha[0]
		: conditions.alpha;
	const Re = Array.isArray(conditions.Re) ? conditions.Re[0] : conditions.Re;
	const out = getTsNeuralFoil().analyzeAirfoil(airfoil, alpha, Re, conditions.Mach ?? 0);
	// The analytical model doesn't resolve a boundary layer, so it can't predict
	// transition — report honest NaN rather than a fabricated Xtr (kept from the
	// previous inline implementation's contract).
	return { ...out, alpha, source: "analytical", Top_Xtr: Number.NaN, Bot_Xtr: Number.NaN };
}

// =============================================================================
// Polar Generation
// =============================================================================

/**
 * Generate a polar (alpha sweep)
 */
export async function generatePolar(
	airfoil: Airfoil,
	alphaRange: { start: number; end: number; step: number },
	Re: number,
	config: AnalysisConfig = {},
): Promise<Polar> {
	// An explicit alpha list (the piecewise point distribution) overrides the
	// uniform range — every engine then solves exactly these angles.
	const alphas = polarAlphas(alphaRange, config.alphas);
	if (!Number.isFinite(Re) || Re <= 0) throw new Error("Reynolds number must be finite and positive");
	return generatePolarResolved(airfoil, alphas, Re, config);
}

/** Private: only callers that have admitted/snapshotted the complete work list. */
async function generatePolarResolved(
	airfoil: Airfoil,
	alphas: number[],
	Re: number,
	config: AnalysisConfig,
): Promise<Polar> {
	const engine = selectEngine(config, alphas.length);
	const signal = engine === "xfoil" ? config.signal : undefined;
	signal?.throwIfAborted();
	airfoil = ensureKulfan(airfoil);
	const points: AeroResult[] = [];

	if (isCfdEngine(engine)) {
		const { generateCfdPolar } = await import("./cfd-engine");
		return generateCfdPolar(airfoil, alphas, Re, { ...config, engine });
	}

	if (engine === "neuralfoil") {
		if (!airfoil.kulfan) {
			throw new Error("Airfoil must have Kulfan parameters for NeuralFoil");
		}

		// Only spawn the Python bridge when it's enabled; otherwise go straight to
		// the pure-TS engine (no subprocess, no timeout) — same gate as the
		// single-point path so CI/default users/tests stay fast.
		let bridgeDone = false;
		if (neuralFoilBridgeEnabled()) {
			try {
				// Vectorized Python NeuralFoil (real ML model).
				const nf = await getNeuralFoil();
				const result = await nf.analyze({
					kulfan_parameters: airfoil.kulfan,
					alpha: alphas,
					Re,
					mach: config.Mach,
					model_size: config.modelSize || "large",
					n_crit: config.Ncrit,
				});

				// Per-point failures arrive as nulls (strict JSON; NaN never hits the
				// wire). Keep the good points — one failed alpha used to poison the
				// ENTIRE vector (invalid JSON → 15s timeout → whole-polar fallback).
				const built = buildNeuralFoilPolarPoints(alphas, result);
				if (built.points.length === 0) {
					throw new Error("NeuralFoil returned no finite polar points");
				}
				if (built.skipped > 0) {
					console.warn(
						`NeuralFoil returned ${built.skipped} non-finite point(s); keeping ${built.points.length} good point(s)`,
					);
				}
				points.push(...built.points);
				bridgeDone = true;
			} catch (e) {
				// Python NeuralFoil unavailable — degrade to the pure-TS engine, but
				// say so (the old bare catch silently lost whole polars to the
				// analytical estimate with no trace).
				bridgeDone = false;
				console.warn(
					`NeuralFoil bridge failed (${e instanceof Error ? e.message : String(e)}); falling back to the analytical estimate`,
				);
			}
		}
		if (!bridgeDone) {
			points.length = 0;
			const tsEngine = getTsNeuralFoil();
			for (const alpha of alphas) {
				const out = tsEngine.analyzeAirfoil(airfoil, alpha, Re, config.Mach ?? 0);
				points.push({ ...out, alpha, source: "analytical" });
			}
		}
	} else {
		// Sequential analysis with XFOIL or analytical
		for (const alpha of alphas) {
			signal?.throwIfAborted();
			try {
				// Mach/Ncrit ride in CONDITIONS (analyze reads them there, not from
				// config) — dropping them ran every polar point at Mach 0 / Ncrit 9
				// regardless of what the caller configured.
				const result = await analyze(
					airfoil,
					{ alpha, Re, Mach: config.Mach, Ncrit: config.Ncrit },
					{ ...config, engine },
				);
				signal?.throwIfAborted();
				points.push(result);
			} catch (e) {
				if (signal?.aborted || (engine === "xfoil" && isXfoilMandatoryFailure(e))) throw e;
				console.warn(`Analysis failed at alpha=${alpha}: ${e}`);
			}
		}
	}

	return {
		airfoil,
		Re,
		Mach: config.Mach ?? 0,
		Ncrit: config.Ncrit ?? 9,
		points,
		// Reflect the engine that ACTUALLY ran (the points are tagged honestly),
		// so a NeuralFoil/auto run that degraded to the analytical fallback isn't
		// mislabelled as "neuralfoil".
		source: points[0]?.source ?? (engine === "auto" ? "neuralfoil" : engine),
		timestamp: new Date(),
	};
}

/**
 * Map a vectorized NeuralFoil result onto per-alpha polar points.
 *
 * Non-finite values cross the wire as `null` (strict JSON; NaN/Infinity are
 * never serialized). A null at index i means that alpha FAILED — that point is
 * skipped so the good points survive, instead of one bad point destroying the
 * whole request (invalid JSON → 15s timeout → silent whole-polar fallback).
 * Pure and allocation-light: one pass, no per-point allocations beyond the
 * result array itself.
 */
export function buildNeuralFoilPolarPoints(
	alphas: number[],
	result: NeuralFoilResult,
): { points: AeroResult[]; skipped: number } {
	const points: AeroResult[] = [];
	let skipped = 0;

	const extract = (v: NeuralFoilValue, idx: number): number | null => {
		const out = Array.isArray(v) ? v[idx] : v;
		return typeof out === "number" && Number.isFinite(out) ? out : null;
	};

	for (let i = 0; i < alphas.length; i++) {
		const CL = extract(result.CL, i);
		const CD = extract(result.CD, i);
		const CM = extract(result.CM, i);
		const Top_Xtr = extract(result.Top_Xtr, i);
		const Bot_Xtr = extract(result.Bot_Xtr, i);
		const analysis_confidence = extract(result.analysis_confidence, i);

		if (
			CL === null ||
			CD === null ||
			CM === null ||
			Top_Xtr === null ||
			Bot_Xtr === null ||
			analysis_confidence === null
		) {
			skipped++;
			continue;
		}

		points.push({
			alpha: alphas[i],
			CL,
			CD,
			CM,
			Top_Xtr,
			Bot_Xtr,
			source: "neuralfoil",
			analysis_confidence,
		});
	}

	return { points, skipped };
}

/**
 * Generate polars at multiple Reynolds numbers
 */
export async function generatePolarSweep(
	airfoil: Airfoil,
	alphaRange: { start: number; end: number; step: number },
	reNumbers: number[],
	config: AnalysisConfig = {},
): Promise<Polar[]> {
	const alphas = polarAlphas(alphaRange, config.alphas, reNumbers.length);
	const rows = new Array<number>(reNumbers.length);
	for (let i = 0; i < reNumbers.length; i++) {
		const Re = reNumbers[i];
		if (!Number.isFinite(Re) || Re <= 0) throw new Error("Reynolds numbers must be finite and positive");
		rows[i] = Re;
	}
	const polars: Polar[] = [];

	for (const Re of rows) {
		const polar = await generatePolarResolved(airfoil, alphas, Re, config);
		// Preserve the MCP batch boundary: no later row after cancellation.
		config.signal?.throwIfAborted();
		polars.push(polar);
	}

	return polars;
}

// =============================================================================
// Polar Analysis
// =============================================================================
