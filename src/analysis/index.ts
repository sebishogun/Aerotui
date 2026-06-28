/**
 * Analysis Module - Unified interface for all analysis engines
 */

export * from "./neuralfoil/engine";
export * from "./validation";
export * from "./stall-detection";
export * from "./cache";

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
import { ensureKulfan } from "../core/airfoil";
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

		// Check cache first
		const cacheKey: AnalysisCacheKey = {
			airfoilId: airfoil.id,
			alpha,
			Re,
			Mach,
			engine,
		};

		const cached = this.cache.get(cacheKey);
		if (cached) {
			return cached;
		}

		// Fit Kulfan params from coordinates when missing (UIUC airfoils lack them).
		const af = ensureKulfan(airfoil);
		if (!af.kulfan) {
			throw new Error(
				"Airfoil must have Kulfan parameters or coordinates for analysis",
			);
		}

		// Route through the engine-aware analyze so a `neuralfoil`/`auto` request
		// uses the REAL NeuralFoil (Python bridge / managed venv) when installed,
		// and only degrades to the pure-TS analytical estimate when it isn't — the
		// service used to hard-wire the analytical engine regardless.
		const { analyze: routeAnalyze } = await import("../core/polar");
		const result = await routeAnalyze(af, { alpha, Re, Mach }, config);

		// Cache the result
		this.cache.set(cacheKey, result);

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
		// Fit Kulfan params from coordinates when missing (UIUC airfoils lack them).
		airfoil = ensureKulfan(airfoil);
		if (!airfoil.kulfan) {
			throw new Error(
				"Airfoil must have Kulfan parameters or coordinates for polar generation",
			);
		}

		const { generatePolar: routePolar } = await import("../core/polar");
		return routePolar(airfoil, alphaRange, Re, {
			...config,
			Mach,
			engine: config.engine ?? "neuralfoil",
		});
	}

	/**
	 * Analyze polar characteristics
	 */
	analyzePolar(polar: Polar): PolarCharacteristics {
		const points = polar.points;

		if (points.length === 0) {
			throw new Error("Polar has no data points");
		}

		// Find CL_max
		let CLmax = Number.NEGATIVE_INFINITY;
		let alphaCLmax = 0;

		// Find L/D_max
		let LDmax = Number.NEGATIVE_INFINITY;
		let CLLDmax = 0;
		let alphaLDmax = 0;

		// Find CD_min
		let CDmin = Number.POSITIVE_INFINITY;

		// Find zero-lift angle
		let alpha0 = 0;
		let foundZeroLift = false;

		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			const LD = p.CL / p.CD;

			if (p.CL > CLmax) {
				CLmax = p.CL;
				alphaCLmax = p.alpha;
			}

			if (LD > LDmax) {
				LDmax = LD;
				CLLDmax = p.CL;
				alphaLDmax = p.alpha;
			}

			if (p.CD < CDmin) {
				CDmin = p.CD;
			}

			// Interpolate zero-lift angle
			if (i > 0 && !foundZeroLift) {
				const prev = points[i - 1];
				if ((prev.CL <= 0 && p.CL >= 0) || (prev.CL >= 0 && p.CL <= 0)) {
					// Linear interpolation
					const t = -prev.CL / (p.CL - prev.CL);
					alpha0 = prev.alpha + t * (p.alpha - prev.alpha);
					foundZeroLift = true;
				}
			}
		}

		// Estimate lift curve slope from linear region
		const linearPoints = points.filter((p) => p.alpha >= -5 && p.alpha <= 8);
		let CLalpha = 0.11; // Default: ~2π/180 per degree

		if (linearPoints.length >= 2) {
			const first = linearPoints[0];
			const last = linearPoints[linearPoints.length - 1];
			CLalpha = (last.CL - first.CL) / (last.alpha - first.alpha);
		}

		// CM at zero lift
		let CM0 = 0;
		const zeroLiftPoint = points.find((p) => Math.abs(p.alpha - alpha0) < 1);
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
): Promise<AeroResult> {
	return getAnalysisService().analyze(airfoil, alpha, Re);
}

export async function generateAirfoilPolar(
	airfoil: Airfoil,
	Re: number,
	alphaStart = -5,
	alphaEnd = 15,
	alphaStep = 1,
): Promise<Polar> {
	return getAnalysisService().generatePolar(
		airfoil,
		{ start: alphaStart, end: alphaEnd, step: alphaStep },
		Re,
	);
}

export function analyzePolarCharacteristics(
	polar: Polar,
): PolarCharacteristics {
	return getAnalysisService().analyzePolar(polar);
}
