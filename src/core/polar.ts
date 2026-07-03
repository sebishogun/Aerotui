/**
 * Polar generation and analysis utilities
 */

import {
	analyzeAirfoil as analyzeWithNeuralFoil,
	getNeuralFoil,
} from "../analysis/neuralfoil/python-bridge";
import { isNeuralFoilInstalled } from "../integrations/neuralfoil/installer";
import { NeuralFoilEngine } from "../analysis/neuralfoil/engine";
import { XfoilWrapper } from "../analysis/xfoil/wrapper";
import { ensureKulfan } from "./airfoil";
import type {
	AeroResult,
	Airfoil,
	AnalysisConfig,
	EngineType,
	FlowConditions,
	Polar,
	PolarCharacteristics,
} from "./types";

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
	batchSize: number,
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

	// Large batches → NeuralFoil (speed)
	if (batchSize > 10) {
		return "neuralfoil";
	}

	// Default: NeuralFoil (faster, always converges)
	return "neuralfoil";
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
				model_size: config.modelSize || "large",
				n_crit: conditions.Ncrit,
			});
			pythonNeuralFoilAvailable = true;

			const extractValue = (v: number | number[]): number =>
				Array.isArray(v) ? v[0] : v;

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
		} catch {
			// Python NeuralFoil unavailable — stop probing the slow path.
			pythonNeuralFoilAvailable = false;
		}
	}

	// Pure-TS analytical fallback (always converges, no external deps).
	const out = getTsNeuralFoil().analyzeAirfoil(airfoil, alpha, Re);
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
	const xfoil = await getXfoil();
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
		});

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
		// XFOIL execution error - try fallback
		if (config.fallbackToNeuralFoil && airfoil.kulfan) {
			console.warn(`XFOIL error at alpha=${alpha}, falling back to NeuralFoil`);
			return analyzeWithNeuralFoilEngine(airfoil, conditions, config);
		}
		throw error;
	}
}

/**
 * Analyze using thin airfoil theory (fast fallback)
 */
function analyzeWithAnalytical(
	airfoil: Airfoil,
	conditions: FlowConditions,
): AeroResult {
	const alpha = Array.isArray(conditions.alpha)
		? conditions.alpha[0]
		: conditions.alpha;
	const alphaRad = (alpha * Math.PI) / 180;

	// Thin airfoil theory
	const CL_alpha = 2 * Math.PI; // per radian
	const alpha_0 = airfoil.metadata?.maxCamber
		? -airfoil.metadata.maxCamber * 4 // approximate
		: 0;

	const CL = CL_alpha * (alphaRad - (alpha_0 * Math.PI) / 180);

	// Approximate drag (flat plate + induced)
	const Re = Array.isArray(conditions.Re) ? conditions.Re[0] : conditions.Re;
	const Cf = 0.074 / Math.pow(Re, 0.2); // Turbulent flat plate
	const CDf = 2 * Cf;
	const CDi = (CL * CL) / (Math.PI * 0.8 * 5); // Assume AR=5, e=0.8
	const CD = CDf + CDi;

	// Approximate moment
	const CM = airfoil.metadata?.maxCamber
		? (-airfoil.metadata.maxCamber * Math.PI) / 4
		: 0;

	return {
		alpha,
		CL,
		CD,
		CM,
		Top_Xtr: Number.NaN, // analytical model does not predict transition
		Bot_Xtr: Number.NaN,
		source: "analytical",
	};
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
	airfoil = ensureKulfan(airfoil);
	const alphas: number[] = [];
	for (let a = alphaRange.start; a <= alphaRange.end; a += alphaRange.step) {
		alphas.push(a);
	}

	const engine = selectEngine(config, alphas.length);
	const points: AeroResult[] = [];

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
					model_size: config.modelSize || "large",
				});

				for (let i = 0; i < alphas.length; i++) {
					const extractValue = (v: number | number[], idx: number): number =>
						Array.isArray(v) ? v[idx] : v;

					points.push({
						alpha: alphas[i],
						CL: extractValue(result.CL, i),
						CD: extractValue(result.CD, i),
						CM: extractValue(result.CM, i),
						Top_Xtr: extractValue(result.Top_Xtr, i),
						Bot_Xtr: extractValue(result.Bot_Xtr, i),
						source: "neuralfoil",
						analysis_confidence: extractValue(result.analysis_confidence, i),
					});
				}
				bridgeDone = true;
			} catch {
				// Python NeuralFoil unavailable — degrade to the pure-TS engine.
				bridgeDone = false;
			}
		}
		if (!bridgeDone) {
			points.length = 0;
			const tsEngine = getTsNeuralFoil();
			for (const alpha of alphas) {
				const out = tsEngine.analyzeAirfoil(airfoil, alpha, Re);
				points.push({ ...out, alpha, source: "analytical" });
			}
		}
	} else {
		// Sequential analysis with XFOIL or analytical
		for (const alpha of alphas) {
			try {
				const result = await analyze(
					airfoil,
					{ alpha, Re },
					{ ...config, engine },
				);
				points.push(result);
			} catch (e) {
				console.warn(`Analysis failed at alpha=${alpha}: ${e}`);
			}
		}
	}

	return {
		airfoil,
		Re,
		Mach: 0,
		Ncrit: config.modelSize ? 9 : 9,
		points,
		// Reflect the engine that ACTUALLY ran (the points are tagged honestly),
		// so a NeuralFoil/auto run that degraded to the analytical fallback isn't
		// mislabelled as "neuralfoil".
		source: points[0]?.source ?? (engine === "auto" ? "neuralfoil" : engine),
		timestamp: new Date(),
	};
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
	const polars: Polar[] = [];

	for (const Re of reNumbers) {
		const polar = await generatePolar(airfoil, alphaRange, Re, config);
		polars.push(polar);
	}

	return polars;
}

// =============================================================================
// Polar Analysis
// =============================================================================

/**
 * Extract key characteristics from a polar
 */
export function analyzePolar(polar: Polar): PolarCharacteristics {
	const points = polar.points.filter((p) => !isNaN(p.CL) && !isNaN(p.CD));

	if (points.length < 3) {
		throw new Error("Not enough valid points to analyze polar");
	}

	// Find CL_max
	let CL_max = Number.NEGATIVE_INFINITY;
	let alpha_CLmax = 0;
	for (const p of points) {
		if (p.CL > CL_max) {
			CL_max = p.CL;
			alpha_CLmax = p.alpha;
		}
	}

	// Find L/D max
	let LD_max = Number.NEGATIVE_INFINITY;
	let CL_LDmax = 0;
	let alpha_LDmax = 0;
	for (const p of points) {
		const LD = p.CL / p.CD;
		if (LD > LD_max) {
			LD_max = LD;
			CL_LDmax = p.CL;
			alpha_LDmax = p.alpha;
		}
	}

	// Find zero-lift angle (linear interpolation)
	let alpha_0 = 0;
	for (let i = 1; i < points.length; i++) {
		if (
			(points[i - 1].CL < 0 && points[i].CL >= 0) ||
			(points[i - 1].CL >= 0 && points[i].CL < 0)
		) {
			const t = -points[i - 1].CL / (points[i].CL - points[i - 1].CL);
			alpha_0 =
				points[i - 1].alpha + t * (points[i].alpha - points[i - 1].alpha);
			break;
		}
	}

	// Calculate lift curve slope (linear region, -5 to 10 degrees)
	const linearPoints = points.filter((p) => p.alpha >= -5 && p.alpha <= 10);
	let CL_alpha = 0;
	if (linearPoints.length >= 2) {
		const n = linearPoints.length;
		let sumX = 0,
			sumY = 0,
			sumXY = 0,
			sumXX = 0;
		for (const p of linearPoints) {
			sumX += p.alpha;
			sumY += p.CL;
			sumXY += p.alpha * p.CL;
			sumXX += p.alpha * p.alpha;
		}
		CL_alpha = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
	}

	// Find CD_min
	const CD_min = Math.min(...points.map((p) => p.CD));

	// CM at zero lift
	const CM_0 = points.find((p) => Math.abs(p.alpha - alpha_0) < 1)?.CM || 0;

	return {
		CL_max,
		alpha_CLmax,
		LD_max,
		CL_LDmax,
		alpha_LDmax,
		alpha_0,
		CL_alpha,
		CD_min,
		CM_0,
	};
}

/**
 * Find the alpha for a target CL
 */
export function findAlphaForCL(polar: Polar, targetCL: number): number | null {
	const points = polar.points.filter((p) => !isNaN(p.CL));

	for (let i = 1; i < points.length; i++) {
		if (
			(points[i - 1].CL < targetCL && points[i].CL >= targetCL) ||
			(points[i - 1].CL >= targetCL && points[i].CL < targetCL)
		) {
			const t =
				(targetCL - points[i - 1].CL) / (points[i].CL - points[i - 1].CL);
			return points[i - 1].alpha + t * (points[i].alpha - points[i - 1].alpha);
		}
	}

	return null;
}

/**
 * Interpolate polar data at a specific alpha
 */
export function interpolatePolar(
	polar: Polar,
	alpha: number,
): AeroResult | null {
	const points = polar.points;

	for (let i = 1; i < points.length; i++) {
		if (points[i - 1].alpha <= alpha && points[i].alpha >= alpha) {
			const t =
				(alpha - points[i - 1].alpha) / (points[i].alpha - points[i - 1].alpha);

			return {
				alpha,
				CL: points[i - 1].CL + t * (points[i].CL - points[i - 1].CL),
				CD: points[i - 1].CD + t * (points[i].CD - points[i - 1].CD),
				CM: points[i - 1].CM + t * (points[i].CM - points[i - 1].CM),
				Top_Xtr:
					points[i - 1].Top_Xtr +
					t * (points[i].Top_Xtr - points[i - 1].Top_Xtr),
				Bot_Xtr:
					points[i - 1].Bot_Xtr +
					t * (points[i].Bot_Xtr - points[i - 1].Bot_Xtr),
				source: polar.source,
			};
		}
	}

	return null;
}
