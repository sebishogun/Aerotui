/**
 * Analysis Module - Unified interface for all analysis engines
 */

export * from "./neuralfoil/engine";
export * from "./validation";
export * from "./engine-validation";
export * from "./stall-detection";
export * from "./cache";
export * from "./screener";
export * from "./lifting-line";
export * from "./mission-performance";
export * from "./stability";
export { analyze, generatePolar, generatePolarSweep, selectEngine } from "./router";

// XFOIL exports
export {
	XfoilWrapper,
	analyzeWithXfoilRetry,
	generateCLPolarWithXfoil,
	analyzeInviscid,
	getBoundaryLayerData,
	designWithMdes,
	designWithQdes,
	cpToTargetCp,
	scaleCpDistribution,
	shiftCpDistribution,
} from "./xfoil/wrapper";

export {
	PersistentXfoilSession,
	getPersistentSession,
	closePersistentSession,
	analyzeWithPersistentSession,
	generatePolarWithPersistentSession,
} from "./xfoil/persistent-wrapper";

export {
	XfoilProcessPool,
	getXfoilPool,
	shutdownXfoilPool,
	parallelReSweep,
	parallelCompare,
	parallelAnalyze,
} from "./xfoil/pool";

import type {
	AeroResult,
	Airfoil,
	AnalysisConfig,
	Polar,
	PolarCharacteristics,
} from "../core/types";
import { analyzePolar as analyzeCorePolar } from "../core/polar";
import { ensureKulfan } from "../core/airfoil";
import { isAutoEngine, isCfdEngine, resolveAutoEngine } from "../core/engines";
import { getAnalysisCache, type AnalysisCacheKey } from "./cache";

// =============================================================================
// Analysis Service
// =============================================================================

export class AnalysisService {
	private cache = getAnalysisCache();

	/**
	 * Analyze airfoil at a single condition
	 * Results are cached for performance (1000 entries, 1hr TTL)
	 */
	async analyze(
		airfoil: Airfoil,
		alpha: number,
		Re: number,
		config: AnalysisConfig = {},
	): Promise<AeroResult> {
		const { engine = "auto", Mach = 0 } = config;
		const autoEngine = resolveAutoEngine(config.autoEngine);
		const targetEngine = engine === "auto" ? autoEngine : engine;
		const xfoilSignal = targetEngine === "xfoil" ? config.signal : undefined;

		// A cache hit bypasses the router's cancellation check.
		xfoilSignal?.throwIfAborted();

		// Check cache first
		const cacheKey: AnalysisCacheKey = {
			airfoilId: airfoil.id,
			alpha,
			Re,
			Mach,
			engine,
			Ncrit: config.Ncrit,
			xtrTop: config.xtrTop,
			xtrBot: config.xtrBot,
			// "auto" resolves to autoEngine downstream, and PPAR changes the result — both
			// must key the cache or a config switch returns a stale hit at the same α/Re.
			autoEngine,
			panelParams: config.panelParams,
			modelSize: config.modelSize,
			fallbackToNeuralFoil: config.fallbackToNeuralFoil,
		};

		// Explicit CFD must recheck current runtime/qualification on every request.
		// Its result store retains evidence; this cache has no runtime identity.
		const cacheable = !isCfdEngine(engine);
		const cached = cacheable ? this.cache.get(cacheKey) : undefined;
		if (cached && (engine !== "auto" || isAutoEngine(cached.source))) {
			return cached;
		}

		// Fit Kulfan params from coordinates when missing (UIUC airfoils lack them).
		const af = isCfdEngine(engine) ? airfoil : ensureKulfan(airfoil);
		if (!isCfdEngine(engine) && !af.kulfan) {
			throw new Error(
				"Airfoil must have Kulfan parameters or coordinates for analysis",
			);
		}

		// Route through the engine-aware analyze so a `neuralfoil`/`auto` request
		// uses the REAL NeuralFoil (Python bridge / managed venv) when installed,
		// and only degrades to the pure-TS analytical estimate when it isn't — the
		// service used to hard-wire the analytical engine regardless.
		const { analyze: routeAnalyze } = await import("./router");
		const result = await routeAnalyze(
			af,
			{ alpha, Re, Mach, Ncrit: config.Ncrit, xtrTop: config.xtrTop, xtrBot: config.xtrBot },
			config,
		);

		// The request can abort after the router resolves but before publication.
		xfoilSignal?.throwIfAborted();
		if (cacheable) this.cache.set(cacheKey, result);

		return result;
	}

	/**
	 * Generate a polar (alpha sweep).
	 *
	 * Routes through the engine-aware `core/polar` generator so an installed
	 * NeuralFoil venv yields ML-fidelity points (a single vectorised bridge call
	 * over all alphas), transparently degrading to the pure-TS analytical engine
	 * when it isn't — and tagging `source` honestly either way.
	 */
	async generatePolar(
		airfoil: Airfoil,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		Mach = 0,
		config: AnalysisConfig = {},
	): Promise<Polar> {
		// Router admission must precede coordinate fitting and engine dispatch.
		const { generatePolar: routePolar } = await import("./router");
		return routePolar(airfoil, alphaRange, Re, {
			...config,
			Mach,
			engine: config.engine ?? "neuralfoil",
		});
	}

	/**
	 * Reynolds sweep: hold alpha fixed, vary Re (log-spaced). XFOIL has no
	 * Re-sequence, so this loops single-point analyses (engine-agnostic — works
	 * for XFOIL, NeuralFoil, or analytical). Each point carries its own Re.
	 */
	async generateReSweep(
		airfoil: Airfoil,
		alpha: number,
		reRange: { min: number; max: number; points: number },
		Mach = 0,
		config: AnalysisConfig = {},
	): Promise<Polar> {
		const { logspace } = await import("../core/sweep");
		const values = logspace(reRange.min, reRange.max, reRange.points);
		if (isCfdEngine(config.engine)) {
			const { generateCfdSweep } = await import("./cfd-engine");
			return generateCfdSweep(airfoil, values.map(Re => ({ alpha, Re, Mach })), { ...config, engine: config.engine }, "re");
		}
		const points: AeroResult[] = [];
		for (const Re of values) {
			const r = await this.analyze(airfoil, alpha, Re, { ...config, Mach });
			points.push({ ...r, alpha, Re, Mach });
		}
		return this.assembleSweep(airfoil, points, "re", values[0] ?? 0, Mach, config.Ncrit);
	}

	/**
	 * Mach sweep: hold alpha + Re fixed, vary Mach (linear). Loops single-point
	 * analyses; each point carries its own Mach.
	 */
	async generateMachSweep(
		airfoil: Airfoil,
		alpha: number,
		Re: number,
		machRange: { min: number; max: number; step: number },
		config: AnalysisConfig = {},
	): Promise<Polar> {
		const { linspaceStep } = await import("../core/sweep");
		const values = linspaceStep(machRange.min, machRange.max, machRange.step);
		if (isCfdEngine(config.engine)) {
			const { generateCfdSweep } = await import("./cfd-engine");
			return generateCfdSweep(airfoil, values.map(Mach => ({ alpha, Re, Mach })), { ...config, engine: config.engine }, "mach");
		}
		const points: AeroResult[] = [];
		for (const Mach of values) {
			const r = await this.analyze(airfoil, alpha, Re, { ...config, Mach });
			points.push({ ...r, alpha, Re, Mach });
		}
		return this.assembleSweep(airfoil, points, "mach", Re, values[0] ?? 0, config.Ncrit);
	}

	/** Wrap swept points into a Polar tagged with the swept variable. */
	private assembleSweep(
		airfoil: Airfoil,
		points: AeroResult[],
		sweepVar: "re" | "mach",
		Re: number,
		Mach: number,
		Ncrit?: number,
	): Polar {
		const source = points.find((p) => p.source)?.source ?? "analytical";
		return {
			airfoil,
			Re,
			Mach,
			// Use the sweep's real Ncrit (was hardcoded 9 — a sweep solved at Ncrit=12 was
			// then mislabelled 9 in the header + vault CSV).
			Ncrit: Ncrit ?? 9,
			points,
			source,
			timestamp: new Date(),
			sweepVar,
		};
	}

	/**
	 * Analyze polar characteristics.
	 *
	 * Every derived value comes from FINITE data only: a failed point (NaN
	 * alpha/CL/CD/CM from a non-converged analysis) must never win a scan or
	 * leak NaN into the output, and degenerate inputs (all-NaN, duplicate
	 * alpha, too few points) still produce finite characteristics.
	 */
	analyzePolar(polar: Polar): PolarCharacteristics {
		if (isCfdEngine(polar.source)) return analyzeCorePolar(polar);
		const points = polar.points;

		if (points.length === 0) {
			throw new Error("Polar has no data points");
		}

		// A NaN-alpha point must never set alpha_CLmax/alpha_LDmax/alpha_0, so
		// every scan runs over finite-alpha points only.
		const valid = points.filter((p) => Number.isFinite(p.alpha));

		// Find CL_max (finite CL only; NaN CL never wins a comparison, but a
		// failed point must also not leave the max at -Infinity).
		let CLmax = Number.NEGATIVE_INFINITY;
		let alphaCLmax = 0;
		for (const p of valid) {
			if (Number.isFinite(p.CL) && p.CL > CLmax) {
				CLmax = p.CL;
				alphaCLmax = p.alpha;
			}
		}
		if (!Number.isFinite(CLmax)) CLmax = 0;

		// Find L/D_max. Skip degenerate points (CD ≤ 0, NaN CL/CD): unguarded
		// CL/CD is +Infinity at CD≈0 and would always "win" an infinite best L/D.
		let LDmax = Number.NEGATIVE_INFINITY;
		let CLLDmax = 0;
		let alphaLDmax = 0;
		for (const p of valid) {
			if (!(p.CD > 1e-9) || !Number.isFinite(p.CL) || !Number.isFinite(p.CD)) {
				continue;
			}
			const LD = p.CL / p.CD;
			if (LD > LDmax) {
				LDmax = LD;
				CLLDmax = p.CL;
				alphaLDmax = p.alpha;
			}
		}
		if (!Number.isFinite(LDmax)) LDmax = 0;

		// Find CD_min (finite CD only; NaN CD must not stick, and no finite CD
		// must not leave the min at +Infinity).
		let CDmin = Number.POSITIVE_INFINITY;
		for (const p of valid) {
			if (Number.isFinite(p.CD) && p.CD < CDmin) {
				CDmin = p.CD;
			}
		}
		if (!Number.isFinite(CDmin)) CDmin = 0;

		// Zero-lift angle — core/polar semantics over finite points:
		// 1) the first EXACT finite zero (CL === 0) wins;
		// 2) otherwise interpolate only a STRICT sign crossing (prev < 0 < cur or
		//    prev > 0 > cur) — a both-zero segment is covered by the exact-zero
		//    scan and can never reach the interpolation, so no 0/0 denominator;
		// 3) NaN CL/alpha points never match either scan.
		let alpha0 = 0;
		const zeroCandidates = valid.filter((p) => Number.isFinite(p.CL));
		const exactZero = zeroCandidates.find((p) => p.CL === 0);
		if (exactZero) {
			alpha0 = exactZero.alpha;
		} else {
			for (let i = 1; i < zeroCandidates.length; i++) {
				const prev = zeroCandidates[i - 1];
				const cur = zeroCandidates[i];
				if ((prev.CL < 0 && cur.CL > 0) || (prev.CL > 0 && cur.CL < 0)) {
					const t = -prev.CL / (cur.CL - prev.CL);
					alpha0 = prev.alpha + t * (cur.alpha - prev.alpha);
					break;
				}
			}
		}

		// Estimate lift curve slope from the linear region. Only FINITE alpha/CL
		// points — a single failed point used to make last.CL − first.CL NaN,
		// poisoning CL_alpha for the whole polar.
		const linearPoints = points.filter(
			(p) =>
				Number.isFinite(p.alpha) &&
				Number.isFinite(p.CL) &&
				p.alpha >= -5 &&
				p.alpha <= 8,
		);
		let CLalpha = 0.11; // Default: ~2π/180 per degree

		if (linearPoints.length >= 2) {
			const first = linearPoints[0];
			const last = linearPoints[linearPoints.length - 1];
			// Distinct alphas required — identical first/last alpha (duplicate
			// alpha points, a CL-sweep collapse) would divide by zero. Too few
			// distinct points keep the default.
			if (last.alpha !== first.alpha) {
				CLalpha = (last.CL - first.CL) / (last.alpha - first.alpha);
			}
		}

		// CM at zero lift (finite CM only — a failed point's NaN CM would
		// otherwise leak into CM_0; no finite match keeps 0).
		let CM0 = 0;
		const zeroLiftPoint = points.find(
			(p) =>
				Number.isFinite(p.alpha) &&
				Number.isFinite(p.CM) &&
				Math.abs(p.alpha - alpha0) < 1,
		);
		if (zeroLiftPoint) {
			CM0 = zeroLiftPoint.CM;
		}

		return {
			CL_max: CLmax,
			alpha_CLmax: alphaCLmax,
			LD_max: LDmax,
			CL_LDmax: CLLDmax,
			alpha_LDmax: alphaLDmax,
			alpha_0: alpha0,
			CL_alpha: CLalpha,
			CD_min: CDmin,
			CM_0: CM0,
		};
	}
}

// =============================================================================
// Singleton Instance
// =============================================================================

let _service: AnalysisService | null = null;

export function getAnalysisService(): AnalysisService {
	if (!_service) {
		_service = new AnalysisService();
	}
	return _service;
}

// =============================================================================
// Convenience Exports
// =============================================================================

export async function analyzeAirfoil(
	airfoil: Airfoil,
	alpha: number,
	Re: number,
	Mach = 0,
): Promise<AeroResult> {
	return getAnalysisService().analyze(airfoil, alpha, Re, { Mach });
}

export async function generateAirfoilPolar(
	airfoil: Airfoil,
	Re: number,
	alphaStart = -5,
	alphaEnd = 15,
	alphaStep = 1,
	Mach = 0,
): Promise<Polar> {
	return getAnalysisService().generatePolar(
		airfoil,
		{ start: alphaStart, end: alphaEnd, step: alphaStep },
		Re,
		Mach,
	);
}

export function analyzePolarCharacteristics(
	polar: Polar,
): PolarCharacteristics {
	return getAnalysisService().analyzePolar(polar);
}
