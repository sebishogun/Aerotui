/**
 * Inverse Design Helper Functions
 *
 * Pure utility functions for inverse design visualization.
 * Extracted for testability.
 */

import type { CpDistribution, TargetCpDistribution } from "../../core/types";

// =============================================================================
// Types
// =============================================================================

export interface ConvergencePoint {
	iteration: number;
	rmsError: number;
	timestamp: number;
}

// =============================================================================
// Color Functions
// =============================================================================

/**
 * Get color based on RMS error
 */
export function getRmsColor(rms: number): string {
	if (rms < 0.001) return "#00ff88";
	if (rms < 0.005) return "#88ff00";
	if (rms < 0.01) return "#ffff00";
	if (rms < 0.05) return "#ffaa00";
	return "#ff4444";
}

// =============================================================================
// Visualization Functions
// =============================================================================

/**
 * Generate convergence history sparkline
 * Uses Unicode block characters to show RMS trend
 */
export function renderConvergenceHistory(history: ConvergencePoint[]): string {
	if (history.length < 2) return "";

	const maxRms = Math.max(...history.map((h) => h.rmsError));
	const minRms = Math.min(...history.map((h) => h.rmsError));
	const range = maxRms - minRms || 1;

	const chars = history.slice(-20).map((h) => {
		// Invert: lower RMS = taller bar (better convergence)
		const normalized = 1 - (h.rmsError - minRms) / range;
		if (normalized < 0.125) return "▁";
		if (normalized < 0.25) return "▂";
		if (normalized < 0.375) return "▃";
		if (normalized < 0.5) return "▄";
		if (normalized < 0.625) return "▅";
		if (normalized < 0.75) return "▆";
		if (normalized < 0.875) return "▇";
		return "█";
	});

	return chars.join("");
}

/**
 * Generate ASCII Cp comparison chart
 * Shows target Cp as dashes and current Cp as dots/diamonds
 */
export function renderCpComparison(
	current: CpDistribution | null,
	target: TargetCpDistribution | null,
	width: number,
	height: number
): string[] {
	if (!current || !target) return [];

	const lines: string[] = [];
	const cpMin = -2;
	const cpMax = 1;
	const cpRange = cpMax - cpMin;

	// Initialize grid
	const grid: string[][] = [];
	for (let y = 0; y < height; y++) {
		grid[y] = Array(width).fill(" ");
	}

	// Convert Cp to grid Y coordinate
	const cpToY = (cp: number) => {
		const normalized = (cp - cpMin) / cpRange;
		return Math.round((1 - normalized) * (height - 1));
	};

	// Convert x/c to grid X coordinate
	const xToCol = (x: number) => Math.round(x * (width - 1));

	// Plot target Cp (dashes)
	for (let i = 0; i < target.xUpper.length; i++) {
		const col = xToCol(target.xUpper[i]);
		const row = cpToY(target.cpUpper[i]);
		if (row >= 0 && row < height && col >= 0 && col < width) {
			grid[row][col] = "─";
		}
	}

	// Plot current Cp (dots/diamonds for overlap)
	for (let i = 0; i < current.x.length; i++) {
		if (current.cpUpper && i < current.cpUpper.length) {
			const col = xToCol(current.x[i]);
			const row = cpToY(current.cpUpper[i]);
			if (row >= 0 && row < height && col >= 0 && col < width) {
				// Diamond if overlapping with target, dot otherwise
				grid[row][col] = grid[row][col] === "─" ? "◆" : "●";
			}
		}
	}

	// Build output with Y-axis labels
	lines.push("Cp  " + cpMax.toFixed(0));
	for (let y = 0; y < height; y++) {
		const cp = cpMax - (y / (height - 1)) * cpRange;
		if (y === 0 || y === height - 1 || y === Math.floor(height / 2)) {
			lines.push(cp.toFixed(1).padStart(4) + " │" + grid[y].join(""));
		} else {
			lines.push("     │" + grid[y].join(""));
		}
	}
	lines.push("     └" + "─".repeat(width) + " x/c");
	lines.push("     ─ target  ● current");

	return lines;
}
