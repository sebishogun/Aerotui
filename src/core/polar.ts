/**
 * Polar mathematics — PURE domain logic over already-computed polars:
 * characteristics extraction, CL targeting, interpolation. No engines, no
 * subprocesses, no upward imports — engine routing lives in
 * src/analysis/router.ts (it used to live here, which made core/ depend on
 * analysis/ and integrations/: the layering inversion the July 2026
 * architecture review called out).
 */

import { cfdPointFailure } from "./cfd-status";

import type {
	AeroResult,
	Polar,
	PolarCharacteristics,
} from "./types";

/**
 * A point counts toward characteristics extraction only when alpha, CL and CD
 * are ALL finite: a NaN/Infinity value means the analysis failed at that angle
 * and must never win a scan or distort a fit.
 */
function isValidPoint(p: AeroResult): boolean {
	return !cfdPointFailure(p) && Number.isFinite(p.alpha) && Number.isFinite(p.CL) && Number.isFinite(p.CD);
}

/**
 * Shared internal derivation over a FINITE point list — the single scan both
 * analyzePolar and tryAnalyzePolar use, so the two paths can never drift and
 * no caller pays a second pass.
 */
function computeCharacteristics(points: AeroResult[]): PolarCharacteristics {
	// Find CL_max
	let CL_max = Number.NEGATIVE_INFINITY;
	let alpha_CLmax = 0;
	for (const p of points) {
		if (p.CL > CL_max) {
			CL_max = p.CL;
			alpha_CLmax = p.alpha;
		}
	}

	// Find L/D max. Skip numerically-degenerate points (CD ≤ 0): an inviscid or
	// near-zero-lift point can have CD≈0, and an unguarded CL/CD there is +Infinity,
	// which would always "win" and report the max L/D as Infinity.
	let LD_max = Number.NEGATIVE_INFINITY;
	let CL_LDmax = 0;
	let alpha_LDmax = 0;
	for (const p of points) {
		if (!(p.CD > 1e-9)) continue;
		const LD = p.CL / p.CD;
		if (LD > LD_max) {
			LD_max = LD;
			CL_LDmax = p.CL;
			alpha_LDmax = p.alpha;
		}
	}
	// No valid (CD>0) point → report 0, not -Infinity.
	if (!Number.isFinite(LD_max)) LD_max = 0;

	// Find zero-lift angle: prefer the first exact zero-lift point; interpolate
	// only genuine sign crossings (workspace.ts semantics — both-zero segments
	// are covered by the exact-zero scan, so no 0/0 is possible).
	let alpha_0 = 0;
	const exactZero = points.find((p) => p.CL === 0);
	if (exactZero) {
		alpha_0 = exactZero.alpha;
	} else {
		for (let i = 1; i < points.length; i++) {
			if (
				(points[i - 1].CL < 0 && points[i].CL > 0) ||
				(points[i - 1].CL > 0 && points[i].CL < 0)
			) {
				const t =
					-points[i - 1].CL / (points[i].CL - points[i - 1].CL);
				alpha_0 =
					points[i - 1].alpha + t * (points[i].alpha - points[i - 1].alpha);
				break;
			}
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
		// Guard the least-squares denominator: it's zero when every linear-region
		// point shares one alpha (a CL-sweep whose targets collapse to the same
		// angle near stall), which would make CL_alpha NaN/Infinity.
		const denom = n * sumXX - sumX * sumX;
		CL_alpha = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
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
 * Extract key characteristics from a polar. STRICT contract: throws when fewer
 * than 3 valid (finite alpha/CL/CD) points remain.
 */
export function analyzePolar(polar: Polar): PolarCharacteristics {
	const points = polar.points.filter(isValidPoint);

	if (points.length < 3) {
		throw new Error("Not enough valid points to analyze polar");
	}

	return computeCharacteristics(points);
}

/**
 * Non-throwing characteristics extraction: the same single finite-point filter
 * and the same derivation as analyzePolar, returning null when fewer than 3
 * valid points remain (the caller keeps the dataset and reports the numbers as
 * unavailable instead of failing the whole request).
 */
export function tryAnalyzePolar(polar: Polar): PolarCharacteristics | null {
	const points = polar.points.filter(isValidPoint);
	if (points.length < 3) return null;
	return computeCharacteristics(points);
}

/**
 * Concise note attached to a dataset whose characteristics are unavailable
 * (fewer than 3 valid points). Shared by the MCP and CLI response paths so the
 * contract stays in one place.
 */
export const POLAR_CHARACTERISTICS_NOTE =
	"Characteristics unavailable: at least 3 valid (finite alpha/CL/CD) points are required; CFD points must also have completed and converged.";

/**
 * Find the alpha for a target CL
 */
export function findAlphaForCL(polar: Polar, targetCL: number): number | null {
	const points = polar.points.filter((p) => !isNaN(p.CL));

	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1].CL;
		const b = points[i].CL;
		// Inclusive bracket in either direction. The old test used a strict `<` on
		// the left, so a target exactly equal to the FIRST point's CL never matched
		// (it returned null) while the last point's exact CL did — an off-by-one that
		// broke CL-targeting at the polar's lower boundary.
		if (targetCL >= Math.min(a, b) && targetCL <= Math.max(a, b)) {
			const denom = b - a;
			const t = denom !== 0 ? (targetCL - a) / denom : 0;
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
			// Guard duplicate alphas (a CL-sweep near stall can collapse two targets
			// to the same angle): the denominator is 0 there and t would be NaN,
			// poisoning every interpolated coefficient. Same guard as findAlphaForCL.
			const denom = points[i].alpha - points[i - 1].alpha;
			const t = denom !== 0 ? (alpha - points[i - 1].alpha) / denom : 0;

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

