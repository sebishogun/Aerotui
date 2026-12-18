/**
 * Leading-Edge Surface Pressure Smoothness & Ripple Auditor (#416)
 *
 * Detects polygonal facet pressure ripples in the leading-edge suction/stagnation
 * window (x/c <= 0.15) of a CFD wall-pressure distribution. A smooth airfoil
 * surface produces at most one extremum (the suction peak or stagnation peak)
 * per side inside the leading-edge window; polygonal geometry facets induce
 * repeated Cp slope sign reversals.
 */

export interface SurfacePressurePoint {
	/** Chordwise coordinate x/c in [0, 1] */
	readonly x: number;
	/** Wall-normal/vertical coordinate z/c (positive upper, negative lower) */
	readonly z: number;
	/** Pressure coefficient Cp */
	readonly cp: number;
}

export interface SurfaceSmoothnessCriterion {
	/** Chordwise window from leading edge to audit (default 0.15c). */
	readonly leadingEdgeWindowX: number;
	/** Minimum |ΔCp| threshold to count a slope reversal (filters floating-point noise). */
	readonly slopeNoiseFloor: number;
	/** Maximum allowed spurious slope reversals beyond 1 natural peak per side (default 0). */
	readonly maxSpuriousSlopeFlips: number;
}

export const LEADING_EDGE_SMOOTHNESS_CRITERION: SurfaceSmoothnessCriterion = Object.freeze({
	leadingEdgeWindowX: 0.15,
	slopeNoiseFloor: 1e-3,
	maxSpuriousSlopeFlips: 0,
});

export interface SideSmoothnessMetrics {
	readonly sampleCount: number;
	readonly cpMin: number;
	readonly cpMax: number;
	readonly xAtCpMin: number;
	readonly totalSlopeFlips: number;
	/** Reversals beyond a single monotonic peak (0 = ripple-free). */
	readonly spuriousSlopeFlips: number;
	/** Ratio of actual total variation to single-peak minimal variation (1.0 = perfectly smooth). */
	readonly totalVariationRatio: number;
}

export interface SurfacePressureSmoothnessAudit {
	readonly passed: boolean;
	readonly upper: SideSmoothnessMetrics;
	readonly lower: SideSmoothnessMetrics;
	readonly reasons: readonly string[];
}

function auditSide(
	sortedPts: readonly SurfacePressurePoint[],
	criterion: SurfaceSmoothnessCriterion,
): SideSmoothnessMetrics {
	const n = sortedPts.length;
	if (n === 0) {
		return Object.freeze({
			sampleCount: 0,
			cpMin: 0,
			cpMax: 0,
			xAtCpMin: 0,
			totalSlopeFlips: 0,
			spuriousSlopeFlips: 0,
			totalVariationRatio: 1,
		});
	}

	let cpMin = Number.POSITIVE_INFINITY;
	let cpMax = Number.NEGATIVE_INFINITY;
	let xAtCpMin = sortedPts[0].x;
	let totalVar = 0;
	let totalSlopeFlips = 0;
	let lastSignificantSign = 0;

	for (let i = 0; i < n; i++) {
		const cp = sortedPts[i].cp;
		if (cp < cpMin) {
			cpMin = cp;
			xAtCpMin = sortedPts[i].x;
		}
		if (cp > cpMax) cpMax = cp;
		if (i > 0) {
			const diff = cp - sortedPts[i - 1].cp;
			totalVar += Math.abs(diff);
			if (Math.abs(diff) >= criterion.slopeNoiseFloor) {
				const sign = diff > 0 ? 1 : -1;
				if (lastSignificantSign !== 0 && sign !== lastSignificantSign) {
					totalSlopeFlips++;
				}
				lastSignificantSign = sign;
			}
		}
	}

	// A smooth LE suction or stagnation peak has at most 1 slope flip (monotonically approaching
	// the peak then monotonically recovering). Excess flips indicate ripples.
	const spuriousSlopeFlips = Math.max(0, totalSlopeFlips - 1);
	// Minimal variation for a single extremum between endpoints cp0 and cpEnd:
	const cp0 = sortedPts[0].cp;
	const cpEnd = sortedPts[n - 1].cp;
	const minPeakVar = Math.max(
		Math.abs(cp0 - cpMin) + Math.abs(cpEnd - cpMin),
		Math.abs(cp0 - cpMax) + Math.abs(cpEnd - cpMax),
	);
	const totalVariationRatio = minPeakVar > 1e-9 ? totalVar / minPeakVar : 1;

	return Object.freeze({
		sampleCount: n,
		cpMin,
		cpMax,
		xAtCpMin,
		totalSlopeFlips,
		spuriousSlopeFlips,
		totalVariationRatio,
	});
}

/**
 * Audit an airfoil wall-pressure distribution for leading-edge Cp ripples (#416).
 */
export function auditSurfacePressureSmoothness(
	points: readonly SurfacePressurePoint[],
	criterion: SurfaceSmoothnessCriterion = LEADING_EDGE_SMOOTHNESS_CRITERION,
): SurfacePressureSmoothnessAudit {
	const upperPts: SurfacePressurePoint[] = [];
	const lowerPts: SurfacePressurePoint[] = [];

	for (let i = 0; i < points.length; i++) {
		const pt = points[i];
		if (!Number.isFinite(pt.x) || !Number.isFinite(pt.z) || !Number.isFinite(pt.cp)) continue;
		if (pt.x < -1e-6 || pt.x > criterion.leadingEdgeWindowX) continue;
		if (pt.z >= 0) upperPts.push(pt);
		else lowerPts.push(pt);
	}

	upperPts.sort((a, b) => a.x - b.x);
	lowerPts.sort((a, b) => a.x - b.x);

	const upper = auditSide(upperPts, criterion);
	const lower = auditSide(lowerPts, criterion);
	const reasons: string[] = [];

	if (upper.sampleCount < 4 || lower.sampleCount < 4) {
		reasons.push(
			`insufficient leading-edge wall samples within x/c <= ${criterion.leadingEdgeWindowX} (upper=${upper.sampleCount}, lower=${lower.sampleCount})`,
		);
	}
	if (upper.spuriousSlopeFlips > criterion.maxSpuriousSlopeFlips) {
		reasons.push(
			`upper leading-edge Cp exhibits ${upper.spuriousSlopeFlips} spurious slope reversals (limit ${criterion.maxSpuriousSlopeFlips})`,
		);
	}
	if (lower.spuriousSlopeFlips > criterion.maxSpuriousSlopeFlips) {
		reasons.push(
			`lower leading-edge Cp exhibits ${lower.spuriousSlopeFlips} spurious slope reversals (limit ${criterion.maxSpuriousSlopeFlips})`,
		);
	}

	return Object.freeze({
		passed: reasons.length === 0,
		upper,
		lower,
		reasons: Object.freeze(reasons),
	});
}
