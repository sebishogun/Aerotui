/**
 * Result Validation Module
 *
 * Validates aerodynamic analysis results for physical plausibility
 * and data integrity. Catches NaN values, extreme outliers, and
 * physically impossible results.
 */

import type { AeroResult, Polar, ValidationResult } from "../core/types";

// =============================================================================
// Constants
// =============================================================================

/** Physical limits for validation */
const LIMITS = {
	CL_MIN: -3.0,
	CL_MAX: 4.0,
	CD_MIN: 0.0001,
	CD_MAX: 1.0,
	CM_MIN: -2.0,
	CM_MAX: 2.0,
	LD_MAX: 500,
	ALPHA_MIN: -30,
	ALPHA_MAX: 30,
	XTR_MIN: 0.0,
	XTR_MAX: 1.0,
} as const;

/** Thresholds for consistency checks */
const THRESHOLDS = {
	/** Max CL drop between adjacent points (stall detection) */
	CL_DROP_MAX: 0.5,
	/** Max CD jump between adjacent points */
	CD_JUMP_MAX: 0.05,
	/** Expected CL slope range (per degree) */
	CL_SLOPE_MIN: 0.05,
	CL_SLOPE_MAX: 0.15,
} as const;

// =============================================================================
// Single Point Validation
// =============================================================================

/**
 * Validate a single aero result for physical plausibility
 */
export function validateAeroResult(
	result: AeroResult,
	strict = false,
): ValidationResult {
	const warnings: string[] = [];
	const errors: string[] = [];

	// Check for NaN/Infinity values
	if (!Number.isFinite(result.CL)) {
		errors.push(`CL is not a finite number: ${result.CL}`);
	}
	if (!Number.isFinite(result.CD)) {
		errors.push(`CD is not a finite number: ${result.CD}`);
	}
	if (!Number.isFinite(result.CM)) {
		errors.push(`CM is not a finite number: ${result.CM}`);
	}
	if (!Number.isFinite(result.alpha)) {
		errors.push(`Alpha is not a finite number: ${result.alpha}`);
	}

	// Physical range checks
	if (result.CL < LIMITS.CL_MIN || result.CL > LIMITS.CL_MAX) {
		const msg = `CL=${result.CL.toFixed(3)} outside expected range [${LIMITS.CL_MIN}, ${LIMITS.CL_MAX}]`;
		strict ? errors.push(msg) : warnings.push(msg);
	}

	if (result.CD < LIMITS.CD_MIN) {
		errors.push(
			`CD=${result.CD.toFixed(5)} is below physical minimum (${LIMITS.CD_MIN})`,
		);
	}
	if (result.CD > LIMITS.CD_MAX) {
		const msg = `CD=${result.CD.toFixed(4)} exceeds expected maximum (${LIMITS.CD_MAX})`;
		strict ? errors.push(msg) : warnings.push(msg);
	}

	if (result.CM < LIMITS.CM_MIN || result.CM > LIMITS.CM_MAX) {
		const msg = `CM=${result.CM.toFixed(3)} outside expected range [${LIMITS.CM_MIN}, ${LIMITS.CM_MAX}]`;
		strict ? errors.push(msg) : warnings.push(msg);
	}

	if (result.alpha < LIMITS.ALPHA_MIN || result.alpha > LIMITS.ALPHA_MAX) {
		warnings.push(
			`Alpha=${result.alpha}° outside typical range [${LIMITS.ALPHA_MIN}, ${LIMITS.ALPHA_MAX}]`,
		);
	}

	// Transition location checks
	if (result.Top_Xtr < LIMITS.XTR_MIN || result.Top_Xtr > LIMITS.XTR_MAX) {
		warnings.push(`Top_Xtr=${result.Top_Xtr.toFixed(3)} outside [0, 1] range`);
	}
	if (result.Bot_Xtr < LIMITS.XTR_MIN || result.Bot_Xtr > LIMITS.XTR_MAX) {
		warnings.push(`Bot_Xtr=${result.Bot_Xtr.toFixed(3)} outside [0, 1] range`);
	}

	// L/D sanity check
	const LD = result.CL / result.CD;
	if (Math.abs(LD) > LIMITS.LD_MAX) {
		warnings.push(
			`L/D=${LD.toFixed(1)} is unusually high (may indicate convergence issues)`,
		);
	}

	// CDp check if available
	if (result.CDp !== undefined) {
		if (!Number.isFinite(result.CDp)) {
			warnings.push(`CDp is not a finite number: ${result.CDp}`);
		} else if (result.CDp < 0) {
			errors.push(`CDp=${result.CDp.toFixed(5)} is negative (unphysical)`);
		} else if (result.CDp > result.CD) {
			warnings.push(
				`CDp=${result.CDp.toFixed(5)} exceeds total CD=${result.CD.toFixed(5)}`,
			);
		}
	}

	// Convergence check for XFOIL results
	if (result.source === "xfoil" && result.converged === false) {
		warnings.push("XFOIL did not converge - results may be inaccurate");
	}

	// Confidence check for NeuralFoil / analytical results
	if (
		(result.source === "neuralfoil" || result.source === "analytical") &&
		result.analysis_confidence !== undefined
	) {
		if (result.analysis_confidence < 0.5) {
			warnings.push(
				`Low NeuralFoil confidence: ${(result.analysis_confidence * 100).toFixed(0)}%`,
			);
		}
	}

	return {
		valid: errors.length === 0,
		warnings,
		errors,
	};
}

/**
 * Check if an aero result contains any NaN values
 */
export function hasNaNValues(result: AeroResult): boolean {
	return (
		!Number.isFinite(result.CL) ||
		!Number.isFinite(result.CD) ||
		!Number.isFinite(result.CM) ||
		!Number.isFinite(result.alpha)
	);
}

/**
 * Check if an aero result has extreme values suggesting bad convergence
 */
export function hasExtremeValues(result: AeroResult): boolean {
	return (
		result.CL < LIMITS.CL_MIN ||
		result.CL > LIMITS.CL_MAX ||
		result.CD < LIMITS.CD_MIN ||
		result.CD > LIMITS.CD_MAX ||
		result.CM < LIMITS.CM_MIN ||
		result.CM > LIMITS.CM_MAX
	);
}

// =============================================================================
// Polar Validation
// =============================================================================

/**
 * Validate an entire polar for consistency and physical plausibility
 */
export function validatePolar(polar: Polar): ValidationResult {
	const warnings: string[] = [];
	const errors: string[] = [];

	if (polar.points.length === 0) {
		errors.push("Polar contains no data points");
		return { valid: false, warnings, errors };
	}

	// Validate individual points
	let invalidPoints = 0;
	for (const point of polar.points) {
		const result = validateAeroResult(point, false);
		if (!result.valid) {
			invalidPoints++;
		}
		// Aggregate unique warnings
		for (const w of result.warnings) {
			if (!warnings.includes(w)) {
				warnings.push(w);
			}
		}
	}

	if (invalidPoints > 0) {
		warnings.push(
			`${invalidPoints} of ${polar.points.length} points have validation issues`,
		);
	}

	// Check for sorted alpha values
	const alphas = polar.points.map((p) => p.alpha);
	const sorted = [...alphas].sort((a, b) => a - b);
	if (JSON.stringify(alphas) !== JSON.stringify(sorted)) {
		warnings.push("Polar points are not sorted by alpha");
	}

	// Check for duplicate alphas
	const uniqueAlphas = new Set(alphas);
	if (uniqueAlphas.size !== alphas.length) {
		warnings.push("Polar contains duplicate alpha values");
	}

	// Lift curve slope check
	if (polar.points.length >= 3) {
		const linearPoints = polar.points.filter(
			(p) => p.alpha >= -5 && p.alpha <= 8,
		);
		if (linearPoints.length >= 2) {
			const first = linearPoints[0];
			const last = linearPoints[linearPoints.length - 1];
			const slope = (last.CL - first.CL) / (last.alpha - first.alpha);

			if (slope < THRESHOLDS.CL_SLOPE_MIN) {
				warnings.push(
					`CL slope (${slope.toFixed(3)}/deg) is below expected minimum`,
				);
			}
			if (slope > THRESHOLDS.CL_SLOPE_MAX) {
				warnings.push(
					`CL slope (${slope.toFixed(3)}/deg) exceeds expected maximum`,
				);
			}
		}
	}

	// Consistency checks between adjacent points
	for (let i = 1; i < polar.points.length; i++) {
		const prev = polar.points[i - 1];
		const curr = polar.points[i];

		// Large CL drop (possible stall)
		const clDrop = prev.CL - curr.CL;
		if (clDrop > THRESHOLDS.CL_DROP_MAX) {
			warnings.push(
				`Large CL drop (${clDrop.toFixed(2)}) between α=${prev.alpha}° and α=${curr.alpha}° - possible stall`,
			);
		}

		// Large CD jump (possible separation)
		const cdJump = curr.CD - prev.CD;
		if (cdJump > THRESHOLDS.CD_JUMP_MAX) {
			warnings.push(
				`Large CD jump (${cdJump.toFixed(4)}) between α=${prev.alpha}° and α=${curr.alpha}° - possible separation`,
			);
		}
	}

	// Check Re, Mach, Ncrit consistency
	if (polar.Re <= 0) {
		errors.push(`Invalid Reynolds number: ${polar.Re}`);
	}
	if (polar.Mach < 0 || polar.Mach >= 1) {
		warnings.push(`Mach number ${polar.Mach} outside typical subsonic range`);
	}
	if (polar.Ncrit < 0 || polar.Ncrit > 14) {
		warnings.push(`Ncrit=${polar.Ncrit} outside typical range [0, 14]`);
	}

	// Check convergence stats if available
	if (polar.convergenceStats) {
		const { totalPoints, convergedPoints, failedAlphas } =
			polar.convergenceStats;
		if (convergedPoints < totalPoints) {
			const pct = ((convergedPoints / totalPoints) * 100).toFixed(0);
			warnings.push(
				`Only ${pct}% (${convergedPoints}/${totalPoints}) of points converged`,
			);
		}
		if (failedAlphas.length > 0) {
			warnings.push(
				`Failed alphas: ${failedAlphas.map((a) => `${a}°`).join(", ")}`,
			);
		}
	}

	return {
		valid: errors.length === 0,
		warnings,
		errors,
	};
}

/**
 * Filter out invalid points from a polar
 * Returns a new polar with only valid points
 */
export function filterValidPoints(polar: Polar): Polar {
	const validPoints = polar.points.filter((point) => {
		return !hasNaNValues(point) && !hasExtremeValues(point);
	});

	const failedAlphas = polar.points
		.filter((point) => hasNaNValues(point) || hasExtremeValues(point))
		.map((point) => point.alpha);

	return {
		...polar,
		points: validPoints,
		convergenceStats: {
			totalPoints: polar.points.length,
			convergedPoints: validPoints.length,
			failedAlphas,
		},
	};
}

/**
 * Calculate the quality score of a polar (0-1)
 * Higher is better
 */
export function polarQualityScore(polar: Polar): number {
	const validation = validatePolar(polar);

	// Start at 1.0 and deduct for issues
	let score = 1.0;

	// Deduct for errors (major)
	score -= validation.errors.length * 0.2;

	// Deduct for warnings (minor)
	score -= validation.warnings.length * 0.05;

	// Deduct for unconverged points
	if (polar.convergenceStats) {
		const convRate =
			polar.convergenceStats.convergedPoints /
			polar.convergenceStats.totalPoints;
		score *= convRate;
	}

	// Deduct for too few points
	if (polar.points.length < 5) {
		score -= 0.2;
	}

	// Deduct for NeuralFoil / analytical low confidence
	if (polar.source === "neuralfoil" || polar.source === "analytical") {
		const avgConfidence =
			polar.points.reduce((sum, p) => sum + (p.analysis_confidence ?? 1), 0) /
			polar.points.length;
		if (avgConfidence < 0.8) {
			score -= (0.8 - avgConfidence) * 0.5;
		}
	}

	return Math.max(0, Math.min(1, score));
}

// =============================================================================
// Exports
// =============================================================================

export const VALIDATION_LIMITS = LIMITS;
export const VALIDATION_THRESHOLDS = THRESHOLDS;
