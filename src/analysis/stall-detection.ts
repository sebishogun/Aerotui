/**
 * Stall Detection Module
 *
 * Analyzes polar data to detect stall characteristics including:
 * - Stall angle and CL at stall
 * - Stall type (trailing-edge, leading-edge, thin-airfoil)
 * - Stall severity (gentle, moderate, sharp)
 */

import { cfdPolarFailure } from "../core/cfd-status";
import type { AeroResult, Polar, StallCharacteristics } from "../core/types";

// =============================================================================
// Constants
// =============================================================================

/** Thresholds for stall detection */
const STALL_THRESHOLDS = {
	/** Minimum CL drop to consider as stall (absolute) */
	CL_DROP_MIN: 0.05,
	/** CD increase factor that indicates stall */
	CD_INCREASE_FACTOR: 1.5,
	/** Transition jump threshold for LE stall detection */
	TRANSITION_JUMP: 0.15,
	/** CL/alpha curvature threshold for stall onset */
	CURVATURE_THRESHOLD: 0.02,
	/** Sharp stall: CL drops this much per degree */
	SHARP_STALL_RATE: 0.15,
	/** Gentle stall: CL drops less than this per degree */
	GENTLE_STALL_RATE: 0.05,
} as const;

// =============================================================================
// Stall Detection
// =============================================================================

/**
 * Detect stall characteristics from a polar
 *
 * Detection criteria:
 * 1. CL reaches maximum and then drops
 * 2. CD shows significant increase
 * 3. Transition location shows sudden movement
 *
 * @param polar - The polar to analyze
 * @returns StallCharacteristics or null if no stall detected
 */
export function detectStall(polar: Polar): StallCharacteristics | null {
	if (cfdPolarFailure(polar)) return null;
	const points = polar.points;

	if (points.length < 3) {
		return null;
	}

	// Sort by alpha to ensure proper order
	const sorted = [...points].sort((a, b) => a.alpha - b.alpha);

	// Find CL_max and its location
	let clMaxIdx = 0;
	let clMax = sorted[0].CL;

	for (let i = 1; i < sorted.length; i++) {
		if (sorted[i].CL > clMax) {
			clMax = sorted[i].CL;
			clMaxIdx = i;
		}
	}

	// If CL_max is at the last point, no post-stall data
	if (clMaxIdx >= sorted.length - 1) {
		return null;
	}

	// Find where CL drops after max
	let stallIdx = clMaxIdx;
	for (let i = clMaxIdx + 1; i < sorted.length; i++) {
		if (sorted[i].CL < sorted[stallIdx].CL - STALL_THRESHOLDS.CL_DROP_MIN) {
			stallIdx = i;
			break;
		}
	}

	// If no significant CL drop, no stall detected in range
	if (stallIdx === clMaxIdx) {
		return null;
	}

	const stallPoint = sorted[stallIdx];
	const preStallPoint = sorted[clMaxIdx];

	// Determine stall type based on characteristics
	const stallType = determineStallType(sorted, clMaxIdx, stallIdx);

	// Determine stall severity based on CL drop rate
	const severity = determineStallSeverity(sorted, clMaxIdx, stallIdx);

	return {
		stallAlpha: stallPoint.alpha,
		stallCL: stallPoint.CL,
		clMaxPrior: preStallPoint.CL,
		stallType,
		severity,
	};
}

/**
 * Determine the type of stall based on aerodynamic characteristics
 *
 * - Trailing-edge stall: Gradual separation moving forward from TE
 *   Characteristics: Gentle CL drop, CD increases gradually
 *
 * - Leading-edge stall: Abrupt separation from LE bubble burst
 *   Characteristics: Sharp CL drop, sudden transition jump, CD spike
 *
 * - Thin-airfoil stall: Both LE and TE effects on thin sections
 *   Characteristics: Moderate behavior, low Re typical
 */
function determineStallType(
	points: AeroResult[],
	clMaxIdx: number,
	stallIdx: number,
): StallCharacteristics["stallType"] {
	const preStall = points[clMaxIdx];
	const stall = points[stallIdx];

	// Check transition jump (indicator of LE stall)
	const transitionJump = Math.abs(stall.Top_Xtr - preStall.Top_Xtr);
	const hasTransitionJump = transitionJump > STALL_THRESHOLDS.TRANSITION_JUMP;

	// Check CD spike (indicator of LE stall). Guard a ~zero pre-stall CD (inviscid
	// point): the raw ratio would be Infinity → a false spike. 1 = "no increase".
	const cdRatio = preStall.CD > 1e-9 ? stall.CD / preStall.CD : 1;
	const hasCdSpike = cdRatio > STALL_THRESHOLDS.CD_INCREASE_FACTOR;

	// Check CL drop rate
	const alphaDiff = stall.alpha - preStall.alpha;
	const clDropRate =
		alphaDiff !== 0
			? (preStall.CL - stall.CL) / alphaDiff
			: STALL_THRESHOLDS.SHARP_STALL_RATE;
	const isSharpDrop = clDropRate > STALL_THRESHOLDS.SHARP_STALL_RATE;

	// LE stall: sharp drop + transition jump or CD spike
	if (isSharpDrop && (hasTransitionJump || hasCdSpike)) {
		return "leading-edge";
	}

	// Check for thin-airfoil stall indicators
	// Thin airfoils have both effects at play
	const midAlpha = (stall.alpha + preStall.alpha) / 2;
	const isMidAlphaLow = midAlpha < 8; // Thin airfoils stall earlier

	// Look at transition behavior — divide by the ACTUAL window length, not a hard
	// 4 (the slice has <4 points when clMaxIdx < 3, which skewed thin-airfoil polars).
	const xtrWindow = points.slice(Math.max(0, clMaxIdx - 3), clMaxIdx + 1);
	const avgTopXtr =
		xtrWindow.length > 0
			? xtrWindow.reduce((s, p) => s + p.Top_Xtr, 0) / xtrWindow.length
			: 1;
	const isEarlyTransition = avgTopXtr < 0.2;

	if (isEarlyTransition && isMidAlphaLow && hasTransitionJump) {
		return "thin-airfoil";
	}

	// Default: trailing-edge stall (most common)
	return "trailing-edge";
}

/**
 * Determine stall severity based on how quickly CL drops
 *
 * - Gentle: CL drops slowly, controllable
 * - Moderate: Noticeable drop, requires attention
 * - Sharp: Rapid CL loss, potentially dangerous
 */
function determineStallSeverity(
	points: AeroResult[],
	clMaxIdx: number,
	stallIdx: number,
): StallCharacteristics["severity"] {
	const preStall = points[clMaxIdx];
	const stall = points[stallIdx];

	const alphaDiff = stall.alpha - preStall.alpha;

	// If alpha difference is very small, use nearby points
	let clDropRate: number;
	if (Math.abs(alphaDiff) < 0.5) {
		// Use a wider range
		const rangeEnd = Math.min(points.length - 1, stallIdx + 2);
		const rangePoint = points[rangeEnd];
		const totalAlphaDiff = rangePoint.alpha - preStall.alpha;
		clDropRate =
			totalAlphaDiff !== 0 ? (preStall.CL - rangePoint.CL) / totalAlphaDiff : 0;
	} else {
		clDropRate = (preStall.CL - stall.CL) / alphaDiff;
	}

	if (clDropRate >= STALL_THRESHOLDS.SHARP_STALL_RATE) {
		return "sharp";
	}
	if (clDropRate <= STALL_THRESHOLDS.GENTLE_STALL_RATE) {
		return "gentle";
	}
	return "moderate";
}

// =============================================================================
// Additional Analysis Functions
// =============================================================================

/**
 * Detect pre-stall warning indicators
 *
 * Returns alphas where warning signs appear:
 * - CL curve flattening
 * - CD starting to increase rapidly
 * - Transition moving forward
 */
export function detectPreStallWarnings(
	polar: Polar,
): { alpha: number; indicator: string }[] {
	const warnings: { alpha: number; indicator: string }[] = [];
	if (cfdPolarFailure(polar)) return warnings;
	const points = [...polar.points].sort((a, b) => a.alpha - b.alpha);

	if (points.length < 4) {
		return warnings;
	}

	// Compute local CL slope (dCL/dalpha)
	for (let i = 2; i < points.length - 1; i++) {
		const prev = points[i - 1];
		const curr = points[i];
		const next = points[i + 1];

		// Local slope at current point
		const slopeBefore = (curr.CL - prev.CL) / (curr.alpha - prev.alpha);
		const slopeAfter = (next.CL - curr.CL) / (next.alpha - curr.alpha);

		// Check for CL curve flattening (curvature going negative)
		const curvature = slopeAfter - slopeBefore;
		if (curvature < -STALL_THRESHOLDS.CURVATURE_THRESHOLD) {
			warnings.push({
				alpha: curr.alpha,
				indicator: "CL curve flattening",
			});
		}

		// Check for CD increase acceleration
		if (i >= 3) {
			const prevPrev = points[i - 2];
			const cdGrowthBefore = prev.CD - prevPrev.CD;
			const cdGrowthCurrent = curr.CD - prev.CD;

			if (cdGrowthCurrent > cdGrowthBefore * 2 && cdGrowthCurrent > 0.002) {
				warnings.push({
					alpha: curr.alpha,
					indicator: "CD acceleration",
				});
			}
		}

		// Check for transition movement
		if (Math.abs(curr.Top_Xtr - prev.Top_Xtr) > 0.05) {
			warnings.push({
				alpha: curr.alpha,
				indicator: "Transition movement",
			});
		}
	}

	return warnings;
}

/**
 * Calculate the stall margin from a given alpha
 *
 * @param polar - The polar to analyze
 * @param alpha - Current angle of attack
 * @returns Margin to stall in degrees, or null if no stall detected
 */
export function calculateStallMargin(
	polar: Polar,
	alpha: number,
): number | null {
	const stall = detectStall(polar);
	if (!stall) {
		return null;
	}

	// Stall margin is the difference to the stall alpha
	// where CL_max occurs
	const sorted = [...polar.points].sort((a, b) => a.alpha - b.alpha);
	let clMaxAlpha = sorted[0].alpha;
	let clMax = sorted[0].CL;

	for (const p of sorted) {
		if (p.CL > clMax) {
			clMax = p.CL;
			clMaxAlpha = p.alpha;
		}
	}

	return clMaxAlpha - alpha;
}

/**
 * Estimate the effective lift after stall
 * Useful for post-stall flight dynamics
 */
export function estimatePostStallLift(
	polar: Polar,
	alpha: number,
): number | null {
	if (cfdPolarFailure(polar) || polar.points.length === 0) return null;
	const sorted = [...polar.points].sort((a, b) => a.alpha - b.alpha);

	// Find bracketing points
	for (let i = 0; i < sorted.length - 1; i++) {
		if (sorted[i].alpha <= alpha && sorted[i + 1].alpha >= alpha) {
			// Linear interpolation
			const t =
				(alpha - sorted[i].alpha) / (sorted[i + 1].alpha - sorted[i].alpha);
			return sorted[i].CL + t * (sorted[i + 1].CL - sorted[i].CL);
		}
	}

	// Extrapolation if beyond polar range
	if (alpha < sorted[0].alpha) {
		return sorted[0].CL;
	}
	if (alpha > sorted[sorted.length - 1].alpha) {
		return sorted[sorted.length - 1].CL;
	}

	return null;
}

/**
 * Get a human-readable stall analysis summary
 */
export function getStallAnalysisSummary(polar: Polar): string {
	const failure = cfdPolarFailure(polar);
	if (failure) return `Stall analysis unavailable: ${failure}`;
	const stall = detectStall(polar);

	if (!stall) {
		return "No stall detected within the analyzed alpha range.";
	}

	const warnings = detectPreStallWarnings(polar);
	const warningAlphas = [...new Set(warnings.map((w) => w.alpha))];

	let summary = `Stall Analysis for ${polar.airfoil.name}:\n`;
	summary += `  CL_max: ${stall.clMaxPrior.toFixed(3)}\n`;
	summary += `  Stall alpha: ${stall.stallAlpha.toFixed(1)}°\n`;
	summary += `  CL at stall: ${stall.stallCL.toFixed(3)}\n`;
	summary += `  Stall type: ${stall.stallType}\n`;
	summary += `  Severity: ${stall.severity}\n`;

	if (warningAlphas.length > 0) {
		summary += `  Pre-stall warnings at: ${warningAlphas.map((a) => `${a}°`).join(", ")}\n`;
	}

	return summary;
}
