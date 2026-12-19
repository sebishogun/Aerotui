/**
 * NeuralFoil vs. XFOIL Side-by-Side Validation Module
 *
 * Aligns polars produced by NeuralFoil (ML surrogate) and XFOIL (panel + viscous
 * boundary-layer solver) at identical flow conditions, computes point-by-point
 * deltas (ΔCL, ΔCD, drag counts, ΔCM, ΔL/D), aggregate RMSE / headline errors,
 * and an engineering agreement verdict.
 *
 * Strictly honest: never substitutes NeuralFoil or analytical estimates when
 * XFOIL is unavailable or fails to converge.
 */

import type { Airfoil, AnalysisConfig, Polar } from "../core/types";
import { analyzePolar } from "../core/polar";
import { generatePolar } from "./router";
import { findScientificExecutable } from "../integrations/scientific-executable";

// =============================================================================
// Types
// =============================================================================

export type ValidationVerdict = "excellent" | "good" | "caution" | "divergent";

export interface ValidationPointDelta {
	alpha: number;
	nfCL: number;
	xfCL: number;
	deltaCL: number;
	nfCD: number;
	xfCD: number;
	deltaCD: number;
	/** |CD_NF - CD_XF| * 10_000 (signed: positive = NF predicts higher drag) */
	deltaDragCounts: number;
	nfCM: number;
	xfCM: number;
	deltaCM: number;
	nfLD: number;
	xfLD: number;
	deltaLD: number;
	confidence?: number;
}

export interface EngineValidationReport {
	airfoilName: string;
	Re: number;
	Mach: number;
	Ncrit: number;
	nfSource: string;
	xfSource: string;
	nfPoints: number;
	xfPoints: number;
	matchedPoints: number;
	xfoilCoveragePct: number;
	rmseCL: number;
	maxAbsDeltaCL: number;
	rmseCD: number;
	meanAbsDragCounts: number;
	maxAbsDragCounts: number;
	rmseCM: number;
	meanAbsDeltaLD: number;
	deltaCLmax: number | null;
	deltaCDminCounts: number | null;
	deltaLDmax: number | null;
	meanConfidence: number | null;
	minConfidence: number | null;
	verdict: ValidationVerdict;
	points: ValidationPointDelta[];
	generatedAt: string;
}

export interface EngineValidationOutcome {
	ok: boolean;
	xfoilAvailable: boolean;
	reason?: string;
	nfPolar: Polar | null;
	xfPolar: Polar | null;
	report: EngineValidationReport | null;
}

export interface ValidationConditions {
	Re: number;
	Mach: number;
	Ncrit: number;
	alphaMin: number;
	alphaMax: number;
	alphaStep: number;
	xtrTop?: number;
	xtrBot?: number;
}

export interface EngineValidationDeps {
	isXfoilAvailable?: () => Promise<boolean>;
	runPolar?: (
		airfoil: Airfoil,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		config: AnalysisConfig,
	) => Promise<Polar>;
}

// =============================================================================
// Pure Polar Comparison Math
// =============================================================================

function safeLD(cl: number, cd: number): number {
	return Number.isFinite(cl) && Number.isFinite(cd) && cd > 1e-7 ? cl / cd : 0;
}

function classifyVerdict(
	matchedPoints: number,
	rmseCL: number,
	meanAbsDragCounts: number,
): ValidationVerdict {
	if (matchedPoints === 0) return "divergent";
	if (rmseCL <= 0.025 && meanAbsDragCounts <= 8) return "excellent";
	if (rmseCL <= 0.06 && meanAbsDragCounts <= 20) return "good";
	if (rmseCL <= 0.12 && meanAbsDragCounts <= 45) return "caution";
	return "divergent";
}

/**
 * Compare a NeuralFoil (or surrogate) polar against an XFOIL reference polar.
 * Pure & deterministic — safe for unit tests and report export.
 */
export function comparePolars(
	nfPolar: Polar,
	xfPolar: Polar,
	alphaToleranceDeg = 0.06,
): EngineValidationReport {
	const xfValid = xfPolar.points.filter(
		(p) =>
			p.converged !== false &&
			Number.isFinite(p.alpha) &&
			Number.isFinite(p.CL) &&
			Number.isFinite(p.CD) &&
			Number.isFinite(p.CM),
	);
	const nfValid = nfPolar.points.filter(
		(p) =>
			Number.isFinite(p.alpha) &&
			Number.isFinite(p.CL) &&
			Number.isFinite(p.CD) &&
			Number.isFinite(p.CM),
	);

	const points: ValidationPointDelta[] = [];
	for (const nf of nfValid) {
		// Find closest XFOIL point within alpha tolerance
		let bestXf = null;
		let bestDist = alphaToleranceDeg;
		for (const xf of xfValid) {
			const dist = Math.abs(xf.alpha - nf.alpha);
			if (dist <= bestDist) {
				bestDist = dist;
				bestXf = xf;
			}
		}
		if (!bestXf) continue;

		const deltaCL = nf.CL - bestXf.CL;
		const deltaCD = nf.CD - bestXf.CD;
		const deltaCM = nf.CM - bestXf.CM;
		const nfLD = safeLD(nf.CL, nf.CD);
		const xfLD = safeLD(bestXf.CL, bestXf.CD);
		points.push({
			alpha: nf.alpha,
			nfCL: nf.CL,
			xfCL: bestXf.CL,
			deltaCL,
			nfCD: nf.CD,
			xfCD: bestXf.CD,
			deltaCD,
			deltaDragCounts: deltaCD * 10_000,
			nfCM: nf.CM,
			xfCM: bestXf.CM,
			deltaCM,
			nfLD,
			xfLD,
			deltaLD: nfLD - xfLD,
			confidence: nf.analysis_confidence,
		});
	}

	points.sort((a, b) => a.alpha - b.alpha);
	const n = points.length;

	let sumSqCL = 0;
	let maxAbsDeltaCL = 0;
	let sumSqCD = 0;
	let sumAbsCounts = 0;
	let maxAbsDragCounts = 0;
	let sumSqCM = 0;
	let sumAbsLD = 0;
	const confs: number[] = [];

	for (const pt of points) {
		sumSqCL += pt.deltaCL * pt.deltaCL;
		maxAbsDeltaCL = Math.max(maxAbsDeltaCL, Math.abs(pt.deltaCL));
		sumSqCD += pt.deltaCD * pt.deltaCD;
		const absCts = Math.abs(pt.deltaDragCounts);
		sumAbsCounts += absCts;
		maxAbsDragCounts = Math.max(maxAbsDragCounts, absCts);
		sumSqCM += pt.deltaCM * pt.deltaCM;
		sumAbsLD += Math.abs(pt.deltaLD);
		if (typeof pt.confidence === "number" && Number.isFinite(pt.confidence)) {
			confs.push(pt.confidence);
		}
	}

	const rmseCL = n > 0 ? Math.sqrt(sumSqCL / n) : Number.NaN;
	const rmseCD = n > 0 ? Math.sqrt(sumSqCD / n) : Number.NaN;
	const meanAbsDragCounts = n > 0 ? sumAbsCounts / n : Number.NaN;
	const rmseCM = n > 0 ? Math.sqrt(sumSqCM / n) : Number.NaN;
	const meanAbsDeltaLD = n > 0 ? sumAbsLD / n : Number.NaN;

	const safeAnalyze = (p: Polar) => {
		if (p.points.length < 3) return null;
		try {
			return analyzePolar(p);
		} catch {
			return null;
		}
	};
	const nfChars = safeAnalyze({ ...nfPolar, points: nfValid });
	const xfChars = safeAnalyze({ ...xfPolar, points: xfValid });

	const deltaCLmax =
		nfChars && xfChars ? nfChars.CL_max - xfChars.CL_max : null;
	const deltaCDminCounts =
		nfChars && xfChars ? (nfChars.CD_min - xfChars.CD_min) * 10_000 : null;
	const deltaLDmax =
		nfChars && xfChars ? nfChars.LD_max - xfChars.LD_max : null;

	const meanConfidence =
		confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : null;
	const minConfidence = confs.length > 0 ? Math.min(...confs) : null;

	const xfoilCoveragePct =
		nfValid.length > 0 ? (n / nfValid.length) * 100 : 0;

	return {
		airfoilName: nfPolar.airfoil.name,
		Re: nfPolar.Re,
		Mach: nfPolar.Mach,
		Ncrit: nfPolar.Ncrit,
		nfSource: nfPolar.source,
		xfSource: xfPolar.source,
		nfPoints: nfValid.length,
		xfPoints: xfValid.length,
		matchedPoints: n,
		xfoilCoveragePct,
		rmseCL,
		maxAbsDeltaCL,
		rmseCD,
		meanAbsDragCounts,
		maxAbsDragCounts,
		rmseCM,
		meanAbsDeltaLD,
		deltaCLmax,
		deltaCDminCounts,
		deltaLDmax,
		meanConfidence,
		minConfidence,
		verdict: classifyVerdict(n, rmseCL, meanAbsDragCounts),
		points,
		generatedAt: new Date().toISOString(),
	};
}

// =============================================================================
// Live Side-by-Side Runner
// =============================================================================

/**
 * Run NeuralFoil and XFOIL side-by-side at identical flow conditions.
 *
 * When XFOIL is not installed (or fails to produce converged XFOIL points),
 * returns `ok: false` with an explicit diagnostic while still returning the
 * NeuralFoil polar — never pretending a fallback result came from XFOIL.
 */
export async function runEngineValidation(
	airfoil: Airfoil,
	conditions: ValidationConditions,
	deps: EngineValidationDeps = {},
): Promise<EngineValidationOutcome> {
	const checkXfoil =
		deps.isXfoilAvailable ??
		(async () => {
			const found = await findScientificExecutable("xfoil");
			return Boolean(found?.path);
		});
	const runPolar = deps.runPolar ?? generatePolar;
	const alphaRange = {
		start: conditions.alphaMin,
		end: conditions.alphaMax,
		step: conditions.alphaStep,
	};

	const sharedConfig: AnalysisConfig = {
		Mach: conditions.Mach,
		Ncrit: conditions.Ncrit,
		xtrTop: conditions.xtrTop,
		xtrBot: conditions.xtrBot,
	};

	// Always run NeuralFoil first so the user gets immediate ML baseline data.
	let nfPolar: Polar;
	try {
		nfPolar = await runPolar(airfoil, alphaRange, conditions.Re, {
			...sharedConfig,
			engine: "neuralfoil",
		});
	} catch (err) {
		return {
			ok: false,
			xfoilAvailable: false,
			reason: `NeuralFoil sweep failed: ${err instanceof Error ? err.message : String(err)}`,
			nfPolar: null,
			xfPolar: null,
			report: null,
		};
	}

	const xfoilAvailable = await checkXfoil().catch(() => false);
	if (!xfoilAvailable) {
		return {
			ok: false,
			xfoilAvailable: false,
			reason:
				"XFOIL binary not found on PATH — install XFOIL (or run :setup xfoil) to enable side-by-side validation.",
			nfPolar,
			xfPolar: null,
			report: null,
		};
	}

	let xfPolar: Polar;
	try {
		xfPolar = await runPolar(airfoil, alphaRange, conditions.Re, {
			...sharedConfig,
			engine: "xfoil",
			fallbackToNeuralFoil: false,
		});
	} catch (err) {
		return {
			ok: false,
			xfoilAvailable: true,
			reason: `XFOIL sweep failed: ${err instanceof Error ? err.message : String(err)}`,
			nfPolar,
			xfPolar: null,
			report: null,
		};
	}

	if (xfPolar.source !== "xfoil" || xfPolar.points.length === 0) {
		return {
			ok: false,
			xfoilAvailable: true,
			reason: "XFOIL produced no converged points at these flow conditions.",
			nfPolar,
			xfPolar,
			report: null,
		};
	}

	const report = comparePolars(nfPolar, xfPolar);
	if (report.matchedPoints === 0) {
		return {
			ok: false,
			xfoilAvailable: true,
			reason: "No overlapping α points between NeuralFoil and XFOIL sweeps.",
			nfPolar,
			xfPolar,
			report,
		};
	}

	return {
		ok: true,
		xfoilAvailable: true,
		nfPolar,
		xfPolar,
		report,
	};
}
