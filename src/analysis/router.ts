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
} from "./neuralfoil/python-bridge";
import { isNeuralFoilInstalled } from "../integrations/neuralfoil/installer";
import { NeuralFoilEngine } from "./neuralfoil/engine";
import { XfoilWrapper } from "./xfoil/wrapper";
import { ensureKulfan } from "../core/airfoil";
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

	// "auto" resolves to the configured target (default NeuralFoil). This is
	// what makes auto configurable — the user can point it at XFOIL, analytical,
	// etc. A CFD auto-target still falls back to NeuralFoil for big batches
	// (CFD is minutes/point — never the right call for a sweep).
	const autoTarget = config.autoEngine ?? "neuralfoil";
	if (batchSize > 10 && autoTarget === "openfoam") {
		return "neuralfoil";
	}
	return autoTarget;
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
	} else if (engine === "openfoam") {
		return analyzeWithOpenFoamEngine(af, conditions, config);
	} else {
		return analyzeWithAnalytical(af, conditions);
	}
}

/**
 * Single-point steady-RANS via OpenFOAM (minutes/point). Only reachable when
 * the user explicitly selects the CFD engine; throws a clear error if OpenFOAM
 * isn't detected (rather than silently degrading — CFD numbers are the point).
 */
async function analyzeWithOpenFoamEngine(
	airfoil: Airfoil,
	conditions: FlowConditions,
	config: AnalysisConfig,
): Promise<AeroResult> {
	const { detectOpenFOAM, runAirfoilCFD } = await import(
		"../integrations/openfoam/service"
	);
	if (!detectOpenFOAM().available) {
		throw new Error(
			"CFD engine selected but OpenFOAM was not found. Install OpenFOAM (openfoam.org) or pick another engine.",
		);
	}
	const alpha = Array.isArray(conditions.alpha) ? conditions.alpha[0] : conditions.alpha;
	const Re = Array.isArray(conditions.Re) ? conditions.Re[0] : conditions.Re;
	const r = await runAirfoilCFD({
		alpha,
		reynolds: Re,
		iterations: config.maxIterations ?? 2000,
		airfoil:
			airfoil.coordinates && airfoil.name
				? { name: airfoil.name, coordinates: airfoil.coordinates }
				: undefined,
	});
	return {
		alpha,
		CL: r.Cl,
		CD: r.Cd,
		CM: r.Cm,
		Top_Xtr: 0,
		Bot_Xtr: 0,
		source: "openfoam",
	};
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
			// PPAR paneling was dropped on the routed path (auto→xfoil, service.analyze,
			// generated polars) → inconsistent results vs a direct p/Enter call.
			panelParams: config.panelParams,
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
	// An explicit alpha list (the piecewise point distribution) overrides the
	// uniform range — every engine then solves exactly these angles.
	let alphas: number[];
	if (config.alphas && config.alphas.length > 0) {
		alphas = config.alphas;
	} else {
		alphas = [];
		const step = alphaRange.step;
		// A non-positive step (0 or NaN) would loop forever; a tiny step could
		// exhaust memory. Guard both: step≤0 → a single point at start; cap the
		// count so a pathological (start,end,step) can't hang the app.
		if (!(step > 0)) {
			alphas.push(alphaRange.start);
		} else {
			const MAX_ALPHA_POINTS = 1000;
			for (
				let a = alphaRange.start;
				a <= alphaRange.end && alphas.length < MAX_ALPHA_POINTS;
				a += step
			) {
				alphas.push(a);
			}
		}
	}

	const engine = selectEngine(config, alphas.length);
	const points: AeroResult[] = [];

	if (engine === "openfoam") {
		// Steady-RANS sweep via OpenFOAM (minutes/point). Explicit-only.
		const { detectOpenFOAM, runAirfoilPolarCFD } = await import(
			"../integrations/openfoam/service"
		);
		if (!detectOpenFOAM().available) {
			throw new Error(
				"CFD engine selected but OpenFOAM was not found. Install OpenFOAM or pick another engine.",
			);
		}
		return runAirfoilPolarCFD({
			alphas,
			reynolds: Re,
			iterations: config.maxIterations ?? 1500,
			airfoil,
		});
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
					model_size: config.modelSize || "large",
					n_crit: config.Ncrit,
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
				// Mach/Ncrit ride in CONDITIONS (analyze reads them there, not from
				// config) — dropping them ran every polar point at Mach 0 / Ncrit 9
				// regardless of what the caller configured.
				const result = await analyze(
					airfoil,
					{ alpha, Re, Mach: config.Mach, Ncrit: config.Ncrit },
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

