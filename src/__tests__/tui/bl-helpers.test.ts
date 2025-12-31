/**
 * Boundary Layer Helper Function Tests
 *
 * Tests for BL visualization and analysis utilities
 */

import { describe, test, expect } from "bun:test";
import {
	formatValue,
	formatScientific,
	getHColor,
	getCfColor,
	findTransition,
	getCfRange,
	getBLAtLocation,
} from "../../tui/utils/bl-helpers";
import { generateMockBLData } from "../utils/test-helpers";
import type { BoundaryLayerPoint } from "../../core/types";

// =============================================================================
// Formatting Tests
// =============================================================================

describe("formatValue", () => {
	test("formats normal numbers", () => {
		expect(formatValue(0.12345, 3)).toBe("0.123");
		expect(formatValue(0.12345, 4)).toBe("0.1235");
		expect(formatValue(1.0, 2)).toBe("1.00");
	});

	test("handles undefined/null", () => {
		expect(formatValue(undefined)).toBe("N/A");
		expect(formatValue(null)).toBe("N/A");
	});

	test("handles NaN", () => {
		expect(formatValue(Number.NaN)).toBe("NaN");
	});

	test("handles Infinity", () => {
		expect(formatValue(Number.POSITIVE_INFINITY)).toBe("Inf");
		expect(formatValue(Number.NEGATIVE_INFINITY)).toBe("Inf");
	});
});

describe("formatScientific", () => {
	test("formats numbers in scientific notation", () => {
		expect(formatScientific(0.00123)).toBe("1.23e-3");
		expect(formatScientific(1234)).toBe("1.23e+3");
	});

	test("handles undefined", () => {
		expect(formatScientific(undefined)).toBe("N/A");
	});

	test("handles NaN and Infinity", () => {
		expect(formatScientific(Number.NaN)).toBe("NaN");
		expect(formatScientific(Number.POSITIVE_INFINITY)).toBe("Inf");
	});
});

// =============================================================================
// Color Function Tests
// =============================================================================

describe("getHColor", () => {
	test("returns green for very healthy laminar flow (H < 2.0)", () => {
		expect(getHColor(1.5)).toBe("#00ff88");
		expect(getHColor(1.9)).toBe("#00ff88");
	});

	test("returns yellow-green for laminar flow (2.0 <= H < 2.6)", () => {
		expect(getHColor(2.0)).toBe("#88ff00");
		expect(getHColor(2.5)).toBe("#88ff00");
	});

	test("returns yellow for transitional flow (2.6 <= H < 3.5)", () => {
		expect(getHColor(2.6)).toBe("#ffff00");
		expect(getHColor(3.0)).toBe("#ffff00");
	});

	test("returns orange for near separation (3.5 <= H < 4.0)", () => {
		expect(getHColor(3.5)).toBe("#ffaa00");
		expect(getHColor(3.9)).toBe("#ffaa00");
	});

	test("returns red for separated flow (H >= 4.0)", () => {
		expect(getHColor(4.0)).toBe("#ff4444");
		expect(getHColor(5.0)).toBe("#ff4444");
	});
});

describe("getCfColor", () => {
	test("returns red for reversed flow (Cf < 0)", () => {
		expect(getCfColor(-0.001)).toBe("#ff4444");
		expect(getCfColor(-0.01)).toBe("#ff4444");
	});

	test("returns orange for near separation (0 <= Cf < 0.0005)", () => {
		expect(getCfColor(0)).toBe("#ffaa00");
		expect(getCfColor(0.0004)).toBe("#ffaa00");
	});

	test("returns yellow for marginal flow (0.0005 <= Cf < 0.001)", () => {
		expect(getCfColor(0.0005)).toBe("#ffff00");
		expect(getCfColor(0.0009)).toBe("#ffff00");
	});

	test("returns yellow-green for normal flow (0.001 <= Cf < 0.003)", () => {
		expect(getCfColor(0.001)).toBe("#88ff00");
		expect(getCfColor(0.002)).toBe("#88ff00");
	});

	test("returns green for healthy high Cf (Cf >= 0.003)", () => {
		expect(getCfColor(0.003)).toBe("#00ff88");
		expect(getCfColor(0.005)).toBe("#00ff88");
	});
});

// =============================================================================
// Analysis Function Tests
// =============================================================================

describe("findTransition", () => {
	test("returns null for empty or single point", () => {
		expect(findTransition([])).toBe(null);
		expect(
			findTransition([{ s: 0, x: 0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.0 }])
		).toBe(null);
	});

	test("returns null when no transition occurs", () => {
		const allLaminar: BoundaryLayerPoint[] = [
			{ s: 0, x: 0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.0 },
			{ s: 0.5, x: 0.5, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.3 },
			{ s: 1.0, x: 1.0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.5 },
		];
		expect(findTransition(allLaminar)).toBe(null);
	});

	test("finds transition when H crosses 2.6", () => {
		const withTransition: BoundaryLayerPoint[] = [
			{ s: 0, x: 0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.2 },
			{ s: 0.3, x: 0.3, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.4 },
			{ s: 0.5, x: 0.5, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.002, H: 2.8 },
			{ s: 1.0, x: 1.0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.001, H: 3.5 },
		];
		const transition = findTransition(withTransition);
		expect(transition).not.toBe(null);
		expect(transition).toBeGreaterThan(0.3);
		expect(transition).toBeLessThan(0.5);
	});

	test("interpolates transition location accurately", () => {
		// H goes from 2.5 at x=0.4 to 2.7 at x=0.6
		// Transition at H=2.6 should be at x=0.5
		const points: BoundaryLayerPoint[] = [
			{ s: 0.4, x: 0.4, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.5 },
			{ s: 0.6, x: 0.6, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.002, H: 2.7 },
		];
		const transition = findTransition(points);
		expect(transition).toBeCloseTo(0.5, 2);
	});
});

describe("getCfRange", () => {
	test("returns zeros for empty array", () => {
		const range = getCfRange([]);
		expect(range.min).toBe(0);
		expect(range.max).toBe(0);
	});

	test("finds min and max Cf values", () => {
		const points: BoundaryLayerPoint[] = [
			{ s: 0, x: 0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.005, H: 2.0 },
			{ s: 0.5, x: 0.5, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.001, H: 2.5 },
			{ s: 1.0, x: 1.0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 3.0 },
		];
		const range = getCfRange(points);
		expect(range.min).toBe(0.001);
		expect(range.max).toBe(0.005);
	});

	test("handles negative Cf (separation)", () => {
		const points: BoundaryLayerPoint[] = [
			{ s: 0, x: 0, y: 0, Ue: 1, deltaStar: 0, theta: 0, Cf: 0.003, H: 2.0 },
			{ s: 0.8, x: 0.8, y: 0, Ue: 0.5, deltaStar: 0, theta: 0, Cf: -0.001, H: 4.0 },
		];
		const range = getCfRange(points);
		expect(range.min).toBe(-0.001);
		expect(range.max).toBe(0.003);
	});
});

describe("getBLAtLocation", () => {
	test("returns null for empty array", () => {
		expect(getBLAtLocation([], 0.5)).toBe(null);
	});

	test("returns null when x is outside range", () => {
		const points: BoundaryLayerPoint[] = [
			{ s: 0.2, x: 0.2, y: 0, Ue: 1, deltaStar: 0.001, theta: 0.0005, Cf: 0.003, H: 2.2 },
			{ s: 0.8, x: 0.8, y: 0, Ue: 0.8, deltaStar: 0.005, theta: 0.002, Cf: 0.001, H: 2.8 },
		];
		expect(getBLAtLocation(points, 0.1)).toBe(null);
		expect(getBLAtLocation(points, 0.9)).toBe(null);
	});

	test("interpolates BL properties at given x", () => {
		const points: BoundaryLayerPoint[] = [
			{ s: 0, x: 0, y: 0.06, Ue: 1.3, deltaStar: 0.001, theta: 0.0005, Cf: 0.005, H: 2.0 },
			{ s: 1.0, x: 1.0, y: 0, Ue: 1.0, deltaStar: 0.006, theta: 0.0025, Cf: 0.002, H: 2.4 },
		];
		const bl = getBLAtLocation(points, 0.5);
		expect(bl).not.toBe(null);
		expect(bl!.x).toBe(0.5);
		expect(bl!.Ue).toBeCloseTo(1.15, 2);
		expect(bl!.deltaStar).toBeCloseTo(0.0035, 4);
		expect(bl!.Cf).toBeCloseTo(0.0035, 4);
		expect(bl!.H).toBeCloseTo(2.2, 1);
	});

	test("works with mock BL data", () => {
		const blData = generateMockBLData();
		const bl = getBLAtLocation(blData.upper, 0.5);
		expect(bl).not.toBe(null);
		expect(bl!.x).toBe(0.5);
		expect(bl!.H).toBeGreaterThan(0);
		expect(bl!.Cf).toBeGreaterThan(0);
	});
});
