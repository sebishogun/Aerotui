/**
 * Boundary Layer Analysis Helper Functions
 *
 * Pure utility functions for BL data visualization and analysis.
 * Extracted for testability.
 */

import type { BoundaryLayerPoint } from "../../core/types";

// =============================================================================
// Formatting Functions
// =============================================================================

export function formatValue(value: number | undefined | null, decimals = 4): string {
	if (value === undefined || value === null) return "N/A";
	if (Number.isNaN(value)) return "NaN";
	if (!Number.isFinite(value)) return "Inf";
	return value.toFixed(decimals);
}

export function formatScientific(value: number | undefined): string {
	if (value === undefined) return "N/A";
	if (Number.isNaN(value)) return "NaN";
	if (!Number.isFinite(value)) return "Inf";
	return value.toExponential(2);
}

// =============================================================================
// Color Functions
// =============================================================================

/**
 * Get color based on shape factor H
 * H < 2.6: laminar (green)
 * 2.6 < H < 3.5: transitional (yellow)
 * H > 3.5: turbulent/separated (red)
 */
export function getHColor(H: number): string {
	if (H < 2.0) return "#00ff88"; // Very healthy laminar
	if (H < 2.6) return "#88ff00"; // Laminar
	if (H < 3.5) return "#ffff00"; // Transitional
	if (H < 4.0) return "#ffaa00"; // Near separation
	return "#ff4444"; // Separated
}

/**
 * Get color based on skin friction coefficient
 * Cf > 0.003: healthy attached flow
 * Cf ~ 0: approaching separation
 * Cf < 0: reversed flow (separated)
 */
export function getCfColor(Cf: number): string {
	if (Cf < 0) return "#ff4444"; // Reversed flow
	if (Cf < 0.0005) return "#ffaa00"; // Near separation
	if (Cf < 0.001) return "#ffff00"; // Marginal
	if (Cf < 0.003) return "#88ff00"; // Normal
	return "#00ff88"; // Healthy high Cf
}

// =============================================================================
// Analysis Functions
// =============================================================================

/**
 * Find transition location (where H jumps from laminar to turbulent)
 * Approximated by finding where H crosses 2.6
 */
export function findTransition(points: BoundaryLayerPoint[]): number | null {
	if (points.length < 2) return null;

	for (let i = 1; i < points.length; i++) {
		const prev = points[i - 1];
		const curr = points[i];
		// Transition when H crosses threshold around 2.6
		if (prev.H < 2.6 && curr.H >= 2.6) {
			// Interpolate
			const t = (2.6 - prev.H) / (curr.H - prev.H);
			return prev.x + t * (curr.x - prev.x);
		}
	}
	return null;
}

/**
 * Get min/max Cf from BL data
 */
export function getCfRange(points: BoundaryLayerPoint[]): { min: number; max: number } {
	if (points.length === 0) return { min: 0, max: 0 };
	let min = Infinity;
	let max = -Infinity;
	for (const p of points) {
		if (p.Cf < min) min = p.Cf;
		if (p.Cf > max) max = p.Cf;
	}
	return { min, max };
}

/**
 * Get interpolated BL properties at specified x/c
 */
export function getBLAtLocation(
	points: BoundaryLayerPoint[],
	x: number
): BoundaryLayerPoint | null {
	if (points.length === 0) return null;

	for (let i = 1; i < points.length; i++) {
		const prev = points[i - 1];
		const curr = points[i];
		if ((prev.x <= x && curr.x >= x) || (prev.x >= x && curr.x <= x)) {
			const t = (x - prev.x) / (curr.x - prev.x);
			return {
				s: prev.s + t * (curr.s - prev.s),
				x: x,
				y: prev.y + t * (curr.y - prev.y),
				Ue: prev.Ue + t * (curr.Ue - prev.Ue),
				deltaStar: prev.deltaStar + t * (curr.deltaStar - prev.deltaStar),
				theta: prev.theta + t * (curr.theta - prev.theta),
				Cf: prev.Cf + t * (curr.Cf - prev.Cf),
				H: prev.H + t * (curr.H - prev.H),
			};
		}
	}
	return null;
}
