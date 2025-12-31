/**
 * Analysis Validation Tests
 *
 * Tests for result validation, physical limits, and polar quality
 */

import { describe, test, expect } from "bun:test";
import {
	validateAeroResult,
	validatePolar,
	hasNaNValues,
	hasExtremeValues,
	filterValidPoints,
	polarQualityScore,
	VALIDATION_LIMITS,
} from "../../analysis/validation";
import { generateMockAeroResult, generateMockPolar, generateMockAirfoil } from "../utils/test-helpers";
import type { AeroResult, Polar } from "../../core/types";

// =============================================================================
// Result Validation Tests
// =============================================================================

describe("AeroResult Validation", () => {
	test("validates normal result", () => {
		const result = generateMockAeroResult(5);

		const validation = validateAeroResult(result);

		expect(validation.valid).toBe(true);
		expect(validation.errors.length).toBe(0);
	});

	test("rejects NaN values", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: Number.NaN,
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		expect(validation.valid).toBe(false);
		expect(validation.errors.some((e) => e.includes("CL") && e.includes("finite"))).toBe(true);
	});

	test("rejects infinite values", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: Number.POSITIVE_INFINITY,
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		expect(validation.valid).toBe(false);
	});

	test("rejects negative CD", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: 0.8,
			CD: -0.01, // Negative drag is physically impossible
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		// Should have an error for negative CD (below physical minimum)
		expect(validation.errors.some((e) => e.includes("CD") && e.includes("below"))).toBe(true);
	});

	test("warns on extreme CL values", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: 5.0, // Unrealistically high CL (outside [-3, 4])
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		// In non-strict mode, this should be a warning
		expect(validation.warnings.length > 0).toBe(true);
	});

	test("validates transition location bounds", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: 0.8,
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 1.5, // Invalid: > 1.0
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		expect(validation.warnings.some((w) => w.includes("Top_Xtr") && w.includes("range"))).toBe(true);
	});

	test("warns on extremely high L/D", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: 1.0,
			CD: 0.001, // L/D = 1000
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result);

		expect(validation.warnings.some((w) => w.includes("L/D"))).toBe(true);
	});

	test("strict mode treats warnings as errors", () => {
		const result: AeroResult = {
			alpha: 5,
			CL: 5.0, // Outside range - warning in normal mode, error in strict
			CD: 0.01,
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.6,
			source: "neuralfoil",
			converged: true,
		};

		const validation = validateAeroResult(result, true);

		expect(validation.valid).toBe(false);
		expect(validation.errors.some((e) => e.includes("CL"))).toBe(true);
	});
});

// =============================================================================
// Polar Validation Tests
// =============================================================================

describe("Polar Validation", () => {
	test("validates normal polar", () => {
		const polar = generateMockPolar();

		const validation = validatePolar(polar);

		expect(validation.valid).toBe(true);
	});

	test("rejects empty polar", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: 1000000,
			Mach: 0,
			Ncrit: 9,
			points: [],
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const validation = validatePolar(polar);

		expect(validation.valid).toBe(false);
		expect(validation.errors.some((e) => e.includes("no data points"))).toBe(true);
	});

	test("warns on discontinuities in CL", () => {
		const polar = generateMockPolar();

		// Create a discontinuity (large CL drop)
		if (polar.points.length > 5) {
			polar.points[5].CL = polar.points[4].CL - 0.6; // Sudden drop
		}

		const validation = validatePolar(polar);

		expect(validation.warnings.some((w) => w.includes("CL drop"))).toBe(true);
	});

	test("warns on unsorted alpha values", () => {
		const polar = generateMockPolar();

		// Scramble alpha values
		if (polar.points.length > 3) {
			const temp = polar.points[2].alpha;
			polar.points[2].alpha = polar.points[3].alpha;
			polar.points[3].alpha = temp;
		}

		const validation = validatePolar(polar);

		expect(validation.warnings.some((w) => w.includes("sorted"))).toBe(true);
	});

	test("rejects invalid Reynolds number", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: -1000000, // Invalid negative Re
			Mach: 0,
			Ncrit: 9,
			points: [generateMockAeroResult(0)],
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const validation = validatePolar(polar);

		expect(validation.valid).toBe(false);
		expect(validation.errors.some((e) => e.includes("Reynolds"))).toBe(true);
	});

	test("warns on unusual Mach number", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: 1000000,
			Mach: 1.1, // Supersonic, outside typical subsonic range (Mach >= 1)
			Ncrit: 9,
			points: [generateMockAeroResult(0)],
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const validation = validatePolar(polar);

		expect(validation.warnings.some((w) => w.includes("Mach"))).toBe(true);
	});
});

// =============================================================================
// Helper Function Tests
// =============================================================================

describe("hasNaNValues", () => {
	test("returns false for valid result", () => {
		const result = generateMockAeroResult(5);
		expect(hasNaNValues(result)).toBe(false);
	});

	test("returns true for NaN CL", () => {
		const result = generateMockAeroResult(5);
		result.CL = Number.NaN;
		expect(hasNaNValues(result)).toBe(true);
	});

	test("returns true for Infinity CD", () => {
		const result = generateMockAeroResult(5);
		result.CD = Number.POSITIVE_INFINITY;
		expect(hasNaNValues(result)).toBe(true);
	});
});

describe("hasExtremeValues", () => {
	test("returns false for normal values", () => {
		const result = generateMockAeroResult(5);
		expect(hasExtremeValues(result)).toBe(false);
	});

	test("returns true for extreme CL", () => {
		const result = generateMockAeroResult(5);
		result.CL = 10.0; // Way outside range
		expect(hasExtremeValues(result)).toBe(true);
	});

	test("returns true for negative CD", () => {
		const result = generateMockAeroResult(5);
		result.CD = -0.01;
		expect(hasExtremeValues(result)).toBe(true);
	});
});

describe("filterValidPoints", () => {
	test("keeps all valid points", () => {
		const polar = generateMockPolar();
		const filtered = filterValidPoints(polar);

		expect(filtered.points.length).toBe(polar.points.length);
	});

	test("removes NaN points", () => {
		const polar = generateMockPolar();
		polar.points[0].CL = Number.NaN;
		polar.points[1].CD = Number.NaN;

		const filtered = filterValidPoints(polar);

		expect(filtered.points.length).toBe(polar.points.length - 2);
	});

	test("removes extreme points", () => {
		const polar = generateMockPolar();
		polar.points[0].CL = 100; // Extreme value

		const filtered = filterValidPoints(polar);

		expect(filtered.points.length).toBe(polar.points.length - 1);
	});

	test("tracks failed alphas", () => {
		const polar = generateMockPolar();
		const failedAlpha = polar.points[0].alpha;
		polar.points[0].CL = Number.NaN;

		const filtered = filterValidPoints(polar);

		expect(filtered.convergenceStats?.failedAlphas).toContain(failedAlpha);
	});
});

// =============================================================================
// Quality Score Tests
// =============================================================================

describe("polarQualityScore", () => {
	test("returns high score for valid polar", () => {
		const polar = generateMockPolar();
		const score = polarQualityScore(polar);

		expect(score).toBeGreaterThan(0.8);
	});

	test("returns lower score for polar with warnings", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: 1000000,
			Mach: 0.95, // Will generate warning
			Ncrit: 9,
			points: [
				generateMockAeroResult(-5),
				generateMockAeroResult(0),
				generateMockAeroResult(5),
				generateMockAeroResult(10),
				generateMockAeroResult(15),
			],
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const normalPolar = generateMockPolar();
		const normalScore = polarQualityScore(normalPolar);
		const warningScore = polarQualityScore(polar);

		expect(warningScore).toBeLessThan(normalScore);
	});

	test("returns lower score for polar with few points", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: 1000000,
			Mach: 0,
			Ncrit: 9,
			points: [generateMockAeroResult(0), generateMockAeroResult(5)], // Only 2 points
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const score = polarQualityScore(polar);

		expect(score).toBeLessThan(0.9); // Deduction for few points
	});

	test("returns low score for invalid polar", () => {
		const airfoil = generateMockAirfoil();
		const polar: Polar = {
			airfoil,
			Re: -1000, // Invalid Re
			Mach: 0,
			Ncrit: 9,
			points: [],
			source: "neuralfoil",
			timestamp: new Date(),
		};

		const score = polarQualityScore(polar);

		// Invalid polar gets score deductions (errors + few points)
		expect(score).toBeLessThan(0.8);
	});
});

// =============================================================================
// Constants Tests
// =============================================================================

describe("VALIDATION_LIMITS", () => {
	test("has expected limits", () => {
		expect(VALIDATION_LIMITS.CL_MIN).toBe(-3.0);
		expect(VALIDATION_LIMITS.CL_MAX).toBe(4.0);
		expect(VALIDATION_LIMITS.CD_MIN).toBe(0.0001);
		expect(VALIDATION_LIMITS.CD_MAX).toBe(1.0);
		expect(VALIDATION_LIMITS.LD_MAX).toBe(500);
	});
});
