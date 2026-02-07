/**
 * Inverse Design Helper Function Tests
 *
 * Tests for inverse design visualization utilities
 */

import { describe, test, expect } from "bun:test";
import {
	getRmsColor,
	renderConvergenceHistory,
	renderCpComparison,
	type ConvergencePoint,
} from "../../tui/utils/inverse-helpers";
import { generateMockCpDistribution, generateMockTargetCp } from "../utils/test-helpers";

// =============================================================================
// RMS Color Tests
// =============================================================================

describe("getRmsColor", () => {
	test("returns bright green for excellent convergence (< 0.001)", () => {
		expect(getRmsColor(0.0005)).toBe("#00ff88");
		expect(getRmsColor(0.0009)).toBe("#00ff88");
	});

	test("returns yellow-green for good convergence (0.001 - 0.005)", () => {
		expect(getRmsColor(0.001)).toBe("#88ff00");
		expect(getRmsColor(0.004)).toBe("#88ff00");
	});

	test("returns yellow for acceptable convergence (0.005 - 0.01)", () => {
		expect(getRmsColor(0.005)).toBe("#ffff00");
		expect(getRmsColor(0.009)).toBe("#ffff00");
	});

	test("returns orange for marginal convergence (0.01 - 0.05)", () => {
		expect(getRmsColor(0.01)).toBe("#ffaa00");
		expect(getRmsColor(0.04)).toBe("#ffaa00");
	});

	test("returns red for poor convergence (>= 0.05)", () => {
		expect(getRmsColor(0.05)).toBe("#ff4444");
		expect(getRmsColor(0.1)).toBe("#ff4444");
	});
});

// =============================================================================
// Convergence History Tests
// =============================================================================

describe("renderConvergenceHistory", () => {
	test("returns empty string for insufficient history", () => {
		expect(renderConvergenceHistory([])).toBe("");
		expect(
			renderConvergenceHistory([{ iteration: 1, rmsError: 0.01, timestamp: Date.now() }])
		).toBe("");
	});

	test("generates sparkline for history", () => {
		const history: ConvergencePoint[] = [
			{ iteration: 1, rmsError: 0.1, timestamp: Date.now() },
			{ iteration: 2, rmsError: 0.05, timestamp: Date.now() },
			{ iteration: 3, rmsError: 0.01, timestamp: Date.now() },
		];
		const sparkline = renderConvergenceHistory(history);
		expect(sparkline.length).toBe(3);
		// Each character should be a block element
		expect(sparkline).toMatch(/[▁▂▃▄▅▆▇█]{3}/);
	});

	test("shows decreasing RMS as increasing bar height", () => {
		// RMS starts high and decreases (converging)
		const history: ConvergencePoint[] = [
			{ iteration: 1, rmsError: 0.1, timestamp: Date.now() },
			{ iteration: 2, rmsError: 0.01, timestamp: Date.now() },
		];
		const sparkline = renderConvergenceHistory(history);
		// First char (high RMS) should be shorter than second (low RMS)
		const chars = sparkline.split("");
		const heights = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
		expect(heights.indexOf(chars[1])).toBeGreaterThan(heights.indexOf(chars[0]));
	});

	test("limits to last 20 points", () => {
		const history: ConvergencePoint[] = [];
		for (let i = 0; i < 30; i++) {
			history.push({
				iteration: i + 1,
				rmsError: 0.1 - i * 0.003,
				timestamp: Date.now(),
			});
		}
		const sparkline = renderConvergenceHistory(history);
		expect(sparkline.length).toBe(20);
	});

	test("handles constant RMS values", () => {
		const history: ConvergencePoint[] = [
			{ iteration: 1, rmsError: 0.01, timestamp: Date.now() },
			{ iteration: 2, rmsError: 0.01, timestamp: Date.now() },
			{ iteration: 3, rmsError: 0.01, timestamp: Date.now() },
		];
		const sparkline = renderConvergenceHistory(history);
		// All characters should be the same (tallest since normalized = 1)
		expect(sparkline).toBe("███");
	});
});

// =============================================================================
// Cp Comparison Chart Tests
// =============================================================================

describe("renderCpComparison", () => {
	test("returns empty array for null inputs", () => {
		expect(renderCpComparison(null, null, 30, 10)).toEqual([]);
		expect(
			renderCpComparison({ x: [], cpUpper: [], cpLower: [], alpha: 0, Re: 1e6 }, null, 30, 10)
		).toEqual([]);
		expect(
			renderCpComparison(null, { xUpper: [], cpUpper: [], xLower: [], cpLower: [], alpha: 0 }, 30, 10)
		).toEqual([]);
	});

	test("generates chart with correct dimensions", () => {
		const current = generateMockCpDistribution();
		const target = generateMockTargetCp();

		const lines = renderCpComparison(current, target, 30, 10);

		// Should have header + height rows + footer + legend
		expect(lines.length).toBe(1 + 10 + 1 + 1);
	});

	test("includes Y-axis labels", () => {
		const current = generateMockCpDistribution();
		const target = generateMockTargetCp();

		const lines = renderCpComparison(current, target, 30, 10);

		// First line should have Cp max label
		expect(lines[0]).toContain("Cp");
		// Should have numeric labels
		const hasNumericLabel = lines.some((l) => /\d+\.\d/.test(l));
		expect(hasNumericLabel).toBe(true);
	});

	test("includes legend", () => {
		const current = generateMockCpDistribution();
		const target = generateMockTargetCp();

		const lines = renderCpComparison(current, target, 30, 10);
		const lastLine = lines[lines.length - 1];

		expect(lastLine).toContain("target");
		expect(lastLine).toContain("current");
	});

	test("uses correct symbols for target and current", () => {
		const current = generateMockCpDistribution();
		const target = generateMockTargetCp();

		const lines = renderCpComparison(current, target, 50, 12);
		const chartContent = lines.slice(1, -2).join("");

		// Should contain target dash, current dot, or overlap diamond
		expect(chartContent).toMatch(/[─●◆]/);
	});
});
