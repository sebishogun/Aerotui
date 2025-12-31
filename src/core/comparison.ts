/**
 * Polar Comparison Utilities
 * Provides tabular comparison and analysis of multiple polars
 */

import type { Polar, AeroResult, PolarCharacteristics } from "./types";

// =============================================================================
// Types
// =============================================================================

export interface ComparisonRow {
	alpha: number;
	values: {
		CL: number;
		CD: number;
		CM: number;
		LD: number;
	}[];
}

export interface ComparisonSummary {
	airfoil: string;
	Re: number;
	characteristics: PolarCharacteristics;
}

export interface PolarComparison {
	/** Common alpha values across all polars */
	alphas: number[];
	/** Comparison data rows */
	rows: ComparisonRow[];
	/** Summary for each polar */
	summaries: ComparisonSummary[];
}

// =============================================================================
// Comparison Logic
// =============================================================================

/**
 * Find common alpha values between polars
 */
function findCommonAlphas(polars: Polar[]): number[] {
	if (polars.length === 0) return [];
	if (polars.length === 1) return polars[0].points.map((p) => p.alpha);

	// Start with first polar's alphas
	const alphaSet = new Set(polars[0].points.map((p) => Math.round(p.alpha * 10) / 10));

	// Intersect with other polars
	for (let i = 1; i < polars.length; i++) {
		const otherAlphas = new Set(polars[i].points.map((p) => Math.round(p.alpha * 10) / 10));
		for (const alpha of alphaSet) {
			if (!otherAlphas.has(alpha)) {
				alphaSet.delete(alpha);
			}
		}
	}

	return Array.from(alphaSet).sort((a, b) => a - b);
}

/**
 * Get result at specific alpha from polar
 */
function getResultAtAlpha(polar: Polar, alpha: number): AeroResult | undefined {
	return polar.points.find((p) => Math.abs(p.alpha - alpha) < 0.05);
}

/**
 * Calculate polar characteristics
 */
function calculateCharacteristics(polar: Polar): PolarCharacteristics {
	const points = polar.points;

	if (points.length === 0) {
		return {
			CL_max: 0,
			alpha_CLmax: 0,
			LD_max: 0,
			CL_LDmax: 0,
			alpha_LDmax: 0,
			alpha_0: 0,
			CL_alpha: 0,
			CD_min: 0,
			CM_0: 0,
		};
	}

	let CLmax = Number.NEGATIVE_INFINITY;
	let alphaCLmax = 0;
	let LDmax = Number.NEGATIVE_INFINITY;
	let CLLDmax = 0;
	let alphaLDmax = 0;
	let CDmin = Number.POSITIVE_INFINITY;
	let alpha0 = 0;

	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		// Guard against division by zero
		const LD = p.CD !== 0 ? p.CL / p.CD : 0;

		if (p.CL > CLmax) {
			CLmax = p.CL;
			alphaCLmax = p.alpha;
		}

		if (LD > LDmax && Number.isFinite(LD)) {
			LDmax = LD;
			CLLDmax = p.CL;
			alphaLDmax = p.alpha;
		}

		if (p.CD < CDmin && p.CD > 0) {
			CDmin = p.CD;
		}

		// Zero-lift interpolation
		if (i > 0) {
			const prev = points[i - 1];
			if ((prev.CL <= 0 && p.CL >= 0) || (prev.CL >= 0 && p.CL <= 0)) {
				const dCL = p.CL - prev.CL;
				// Guard against division by zero when CLs are equal
				if (Math.abs(dCL) > 1e-10) {
					const t = -prev.CL / dCL;
					alpha0 = prev.alpha + t * (p.alpha - prev.alpha);
				}
			}
		}
	}

	// Lift curve slope
	const linearPoints = points.filter((p) => p.alpha >= -5 && p.alpha <= 8);
	let CLalpha = 0.11; // Default value
	if (linearPoints.length >= 2) {
		const first = linearPoints[0];
		const last = linearPoints[linearPoints.length - 1];
		const dAlpha = last.alpha - first.alpha;
		// Guard against division by zero when alphas are same
		if (Math.abs(dAlpha) > 1e-10) {
			CLalpha = (last.CL - first.CL) / dAlpha;
		}
	}

	// CM at zero lift
	const zeroLiftPoint = points.find((p) => Math.abs(p.alpha - alpha0) < 1);
	const CM0 = zeroLiftPoint?.CM ?? 0;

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

/**
 * Compare multiple polars
 */
export function comparePolars(polars: Polar[]): PolarComparison {
	const alphas = findCommonAlphas(polars);

	const rows: ComparisonRow[] = alphas.map((alpha) => ({
		alpha,
		values: polars.map((polar) => {
			const result = getResultAtAlpha(polar, alpha);
			return result
				? {
						CL: result.CL,
						CD: result.CD,
						CM: result.CM,
						// Guard against division by zero
						LD: result.CD !== 0 ? result.CL / result.CD : 0,
					}
				: { CL: 0, CD: 0, CM: 0, LD: 0 };
		}),
	}));

	const summaries: ComparisonSummary[] = polars.map((polar) => ({
		airfoil: polar.airfoil.name,
		Re: polar.Re,
		characteristics: calculateCharacteristics(polar),
	}));

	return { alphas, rows, summaries };
}

/**
 * Format comparison as ASCII table
 */
export function formatComparisonTable(comparison: PolarComparison): string {
	if (comparison.summaries.length === 0) {
		return "No polars to compare";
	}

	const lines: string[] = [];

	// Header
	lines.push("Polar Comparison");
	lines.push("═".repeat(60));
	lines.push("");

	// Airfoil names
	lines.push("Airfoils:");
	for (let i = 0; i < comparison.summaries.length; i++) {
		const s = comparison.summaries[i];
		lines.push(`  ${i + 1}. ${s.airfoil} (Re=${s.Re.toExponential(1)})`);
	}
	lines.push("");

	// Key characteristics comparison
	lines.push("Key Characteristics:");
	lines.push("─".repeat(60));

	const headers = ["Metric", ...comparison.summaries.map((_, i) => `[${i + 1}]`)];
	lines.push(headers.map((h) => h.padEnd(12)).join(" "));

	const metrics = [
		["CL_max", ...comparison.summaries.map((s) => s.characteristics.CL_max.toFixed(3))],
		["α @ CLmax", ...comparison.summaries.map((s) => s.characteristics.alpha_CLmax.toFixed(1) + "°")],
		["(L/D)_max", ...comparison.summaries.map((s) => s.characteristics.LD_max.toFixed(1))],
		["α @ LDmax", ...comparison.summaries.map((s) => s.characteristics.alpha_LDmax.toFixed(1) + "°")],
		["CD_min", ...comparison.summaries.map((s) => s.characteristics.CD_min.toFixed(5))],
		["α_0", ...comparison.summaries.map((s) => s.characteristics.alpha_0.toFixed(2) + "°")],
	];

	for (const row of metrics) {
		lines.push(row.map((v) => v.padEnd(12)).join(" "));
	}

	return lines.join("\n");
}

/**
 * Get best airfoil for a metric
 */
export function getBestFor(
	comparison: PolarComparison,
	metric: "CL_max" | "LD_max" | "CD_min",
): { airfoil: string; value: number } | null {
	if (comparison.summaries.length === 0) return null;

	let best = comparison.summaries[0];
	for (const s of comparison.summaries) {
		if (metric === "CD_min") {
			if (s.characteristics[metric] < best.characteristics[metric]) {
				best = s;
			}
		} else {
			if (s.characteristics[metric] > best.characteristics[metric]) {
				best = s;
			}
		}
	}

	return {
		airfoil: best.airfoil,
		value: best.characteristics[metric],
	};
}
