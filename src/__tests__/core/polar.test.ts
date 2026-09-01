/**
 * Polar Analysis Tests
 * Tests for polar characteristic extraction and interpolation functions
 */

import { describe, it, expect } from "bun:test";
import { analyzePolar, findAlphaForCL, interpolatePolar } from "../../core/polar";
import { createStoredPolar } from "../../core/workspace";
import { analyze } from "../../analysis/router";
import type { Polar, AeroResult, Airfoil } from "../../core/types";

// =============================================================================
// Test Fixtures
// =============================================================================

/**
 * Create a mock airfoil for testing
 */
function createMockAirfoil(name = "Test Airfoil"): Airfoil {
	return {
		id: "test-airfoil",
		name,
		source: "custom",
		coordinates: {
			x: [1, 0.5, 0, 0.5, 1],
			y: [0, 0.05, 0, -0.05, 0],
		},
	};
}

/**
 * Create a mock polar with typical aerodynamic data
 */
function createMockPolar(points: Partial<AeroResult>[]): Polar {
	const airfoil = createMockAirfoil();

	return {
		airfoil,
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		points: points.map(p => ({
			alpha: p.alpha ?? 0,
			CL: p.CL ?? 0,
			CD: p.CD ?? 0.01,
			CM: p.CM ?? 0,
			Top_Xtr: p.Top_Xtr ?? 0.3,
			Bot_Xtr: p.Bot_Xtr ?? 0.4,
			source: p.source ?? "neuralfoil",
		})) as AeroResult[],
		source: "neuralfoil",
		timestamp: new Date(),
	};
}

/**
 * Create a realistic NACA 0012 polar
 */
function createNaca0012Polar(): Polar {
	// Typical NACA 0012 data at Re=1M
	const points: Partial<AeroResult>[] = [
		{ alpha: -10, CL: -1.032, CD: 0.0243, CM: 0.0012 },
		{ alpha: -8, CL: -0.843, CD: 0.0173, CM: 0.0010 },
		{ alpha: -6, CL: -0.649, CD: 0.0126, CM: 0.0007 },
		{ alpha: -4, CL: -0.438, CD: 0.0095, CM: 0.0004 },
		{ alpha: -2, CL: -0.219, CD: 0.0080, CM: 0.0001 },
		{ alpha: 0, CL: 0.0, CD: 0.0078, CM: 0.0000 },
		{ alpha: 2, CL: 0.219, CD: 0.0080, CM: -0.0001 },
		{ alpha: 4, CL: 0.438, CD: 0.0095, CM: -0.0004 },
		{ alpha: 6, CL: 0.649, CD: 0.0126, CM: -0.0007 },
		{ alpha: 8, CL: 0.843, CD: 0.0173, CM: -0.0010 },
		{ alpha: 10, CL: 1.032, CD: 0.0243, CM: -0.0012 },
		{ alpha: 12, CL: 1.180, CD: 0.0350, CM: -0.0015 },
		{ alpha: 14, CL: 1.282, CD: 0.0520, CM: -0.0020 },
		{ alpha: 16, CL: 1.320, CD: 0.0800, CM: -0.0035 },
		{ alpha: 18, CL: 1.180, CD: 0.1200, CM: -0.0080 }, // Stall region
	];

	return createMockPolar(points);
}

/**
 * Create a cambered airfoil polar (e.g., NACA 2412)
 */
function createCamberedPolar(): Polar {
	// Typical NACA 2412 data at Re=1M
	const points: Partial<AeroResult>[] = [
		{ alpha: -8, CL: -0.50, CD: 0.0180, CM: -0.050 },
		{ alpha: -6, CL: -0.30, CD: 0.0130, CM: -0.048 },
		{ alpha: -4, CL: -0.10, CD: 0.0095, CM: -0.047 },
		{ alpha: -2, CL: 0.10, CD: 0.0080, CM: -0.046 },
		{ alpha: 0, CL: 0.30, CD: 0.0078, CM: -0.045 },
		{ alpha: 2, CL: 0.50, CD: 0.0080, CM: -0.044 },
		{ alpha: 4, CL: 0.70, CD: 0.0095, CM: -0.043 },
		{ alpha: 6, CL: 0.90, CD: 0.0120, CM: -0.042 },
		{ alpha: 8, CL: 1.10, CD: 0.0165, CM: -0.041 },
		{ alpha: 10, CL: 1.28, CD: 0.0230, CM: -0.040 },
		{ alpha: 12, CL: 1.42, CD: 0.0340, CM: -0.042 },
		{ alpha: 14, CL: 1.50, CD: 0.0500, CM: -0.048 },
		{ alpha: 16, CL: 1.35, CD: 0.0850, CM: -0.070 }, // Stall
	];

	return createMockPolar(points);
}

// =============================================================================
// analyzePolar Tests
// =============================================================================

describe("analyzePolar", () => {
	it("CL_alpha stays finite when linear-region alphas collapse (audit #194)", () => {
		// A CL-sweep near stall can return the same alpha for several targets;
		// the least-squares slope denominator then goes to zero.
		const pt = (CL: number, CD: number, alpha: number) => ({
			alpha,
			CL,
			CD,
			CM: -0.05,
			Top_Xtr: 0.5,
			Bot_Xtr: 1,
			source: "xfoil" as const,
		});
		const polar = {
			airfoil: { name: "x" } as never,
			Re: 1e6,
			Mach: 0,
			Ncrit: 9,
			source: "xfoil" as const,
			timestamp: new Date(0),
			// all linear-region points at alpha=5 → denominator 0
			points: [pt(0.5, 0.008, 5), pt(0.52, 0.0081, 5), pt(0.9, 0.02, 5)],
		};
		const chars = analyzePolar(polar);
		expect(Number.isFinite(chars.CL_alpha)).toBe(true);
		expect(chars.CL_alpha).toBe(0);
	});

	it("LD_max stays finite when a point has CD=0 (inviscid / zero-lift)", () => {
		const pt = (CL: number, CD: number, alpha: number) => ({
			alpha, CL, CD, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" as const,
		});
		const polar = {
			airfoil: { name: "x" } as never,
			Re: 1e6, Mach: 0, Ncrit: 9, source: "xfoil" as const, timestamp: new Date(0),
			// α=0 point has CD=0 with positive CL → unguarded CL/CD would be +Infinity
			// and would "win" LD_max, reporting an infinite best L/D.
			points: [pt(0.2, 0, 0), pt(0.6, 0.008, 4), pt(0.9, 0.02, 8)],
		};
		const chars = analyzePolar(polar);
		expect(Number.isFinite(chars.LD_max)).toBe(true);
		// The real max is the α=4 point (0.6/0.008 = 75), not the Infinity at α=0.
		expect(chars.LD_max).toBeCloseTo(75, 0);
		expect(chars.alpha_LDmax).toBe(4);
	});

	it("LD_max is 0 (not -Infinity) when every point has CD=0", () => {
		const pt = (CL: number, alpha: number) => ({
			alpha, CL, CD: 0, CM: 0, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" as const,
		});
		const polar = {
			airfoil: { name: "x" } as never,
			Re: 1e6, Mach: 0, Ncrit: 9, source: "xfoil" as const, timestamp: new Date(0),
			points: [pt(0.1, 0), pt(0.5, 4), pt(0.9, 8)],
		};
		expect(analyzePolar(polar).LD_max).toBe(0);
	});


	describe("CL_max detection", () => {
		it("should find CL_max for symmetric airfoil", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.CL_max).toBeGreaterThan(1.0);
			expect(chars.CL_max).toBeLessThan(1.5);
		});

		it("should find alpha at CL_max", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			// NACA 0012 stalls around 14-16 degrees
			expect(chars.alpha_CLmax).toBeGreaterThan(12);
			expect(chars.alpha_CLmax).toBeLessThan(20);
		});

		it("should find CL_max for cambered airfoil", () => {
			const polar = createCamberedPolar();
			const chars = analyzePolar(polar);

			// Cambered airfoils typically have higher CL_max
			expect(chars.CL_max).toBeGreaterThan(1.4);
		});
	});

	describe("L/D max detection", () => {
		it("should find maximum L/D ratio", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.LD_max).toBeGreaterThan(30);
			expect(chars.LD_max).toBeLessThan(150);
		});

		it("should find alpha at L/D max", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			// L/D max typically occurs at moderate angle
			expect(chars.alpha_LDmax).toBeGreaterThan(-5);
			expect(chars.alpha_LDmax).toBeLessThan(10);
		});

		it("should record CL at L/D max", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.CL_LDmax).toBeGreaterThan(0);
			expect(chars.CL_LDmax).toBeLessThan(chars.CL_max);
		});
	});

	describe("Zero-lift angle detection", () => {
		it("should find alpha_0 = 0 for symmetric airfoil", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.alpha_0).toBeCloseTo(0, 1);
		});

		it("should find negative alpha_0 for cambered airfoil", () => {
			const polar = createCamberedPolar();
			const chars = analyzePolar(polar);

			// Cambered airfoils have negative zero-lift angle
			expect(chars.alpha_0).toBeLessThan(0);
			expect(chars.alpha_0).toBeGreaterThan(-5);
		});
	});

	describe("Zero-lift semantics align across polar.ts and workspace.ts", () => {
		function polarWith(pts: Array<[alpha: number, CL: number]>): Polar {
			return createMockPolar(
				pts.map(([alpha, CL]) => ({ alpha, CL, CD: 0.01 })),
			);
		}

		function alpha0Both(polar: Polar): [number, number] {
			const chars = analyzePolar(polar);
			const stored = createStoredPolar(polar, "v1");
			return [chars.alpha_0, stored.characteristics?.alpha_0 ?? NaN];
		}

		it("flat run [0,0,positive] → first exact zero-lift alpha (0), both paths", () => {
			const [a, b] = alpha0Both(polarWith([[0, 0], [1, 0], [4, 0.08]]));
			expect(b).toBe(0);
			expect(a).toBe(b);
		});

		it("all-zero polar → first exact zero-lift alpha, both paths", () => {
			const [a, b] = alpha0Both(polarWith([[-2, 0], [-1, 0], [0, 0], [1, 0]]));
			expect(b).toBe(-2);
			expect(a).toBe(b);
		});

		it("genuine sign crossing without exact zero → interpolated, both paths", () => {
			const [a, b] = alpha0Both(polarWith([[-2, -0.1], [0, -0.05], [2, 0.02]]));
			// t = 0.05/0.07 between alpha 0 and 2.
			expect(b).toBeCloseTo(2 * (0.05 / 0.07), 6);
			expect(a).toBeCloseTo(b, 6);
		});
	});

	describe("Lift curve slope", () => {
		it("should calculate CL_alpha close to 2π per radian", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			// Convert per degree to per radian for comparison
			const CL_alpha_rad = chars.CL_alpha * (180 / Math.PI);

			// Thin airfoil theory: 2π ≈ 6.28 per radian
			// Real airfoils: typically 5.5-6.2 per radian
			expect(CL_alpha_rad).toBeGreaterThan(5.0);
			expect(CL_alpha_rad).toBeLessThan(7.0);
		});

		it("should calculate positive CL_alpha", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.CL_alpha).toBeGreaterThan(0);
		});
	});

	describe("CD_min detection", () => {
		it("should find minimum drag coefficient", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(chars.CD_min).toBeLessThan(0.01);
			expect(chars.CD_min).toBeGreaterThan(0);
		});
	});

	describe("CM_0 detection", () => {
		it("should find CM at zero lift for symmetric airfoil", () => {
			const polar = createNaca0012Polar();
			const chars = analyzePolar(polar);

			expect(Math.abs(chars.CM_0)).toBeLessThan(0.01);
		});

		it("should find CM_0 for cambered airfoil", () => {
			const polar = createCamberedPolar();
			const chars = analyzePolar(polar);

			// Cambered airfoils have negative pitching moment
			// The analyzePolar function finds CM at the point closest to alpha_0
			// For cambered airfoils, this should be negative or close to the expected value
			expect(chars.CM_0).toBeLessThanOrEqual(0);
		});
	});

	describe("Error handling", () => {
		it("should throw error for polar with too few points", () => {
			const polar = createMockPolar([
				{ alpha: 0, CL: 0.5, CD: 0.01 },
				{ alpha: 5, CL: 1.0, CD: 0.02 },
			]);

			expect(() => analyzePolar(polar)).toThrow("Not enough valid points");
		});

		it("should filter out NaN values", () => {
			const polar = createMockPolar([
				{ alpha: -5, CL: -0.5, CD: 0.01 },
				{ alpha: 0, CL: NaN, CD: 0.008 },
				{ alpha: 5, CL: 0.5, CD: 0.01 },
				{ alpha: 10, CL: 1.0, CD: 0.02 },
			]);

			const chars = analyzePolar(polar);
			expect(chars.CL_max).toBeCloseTo(1.0, 2);
		});
	});
});

// =============================================================================
// findAlphaForCL Tests
// =============================================================================

describe("findAlphaForCL", () => {
	it("should find alpha for given CL value", () => {
		const polar = createNaca0012Polar();
		const alpha = findAlphaForCL(polar, 0.5);

		expect(alpha).not.toBeNull();
		expect(alpha!).toBeGreaterThan(3);
		expect(alpha!).toBeLessThan(6);
	});

	it("should find alpha = 0 for CL = 0 on symmetric airfoil", () => {
		const polar = createNaca0012Polar();
		const alpha = findAlphaForCL(polar, 0);

		expect(alpha).not.toBeNull();
		expect(alpha!).toBeCloseTo(0, 1);
	});

	it("should interpolate between points", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0 },
			{ alpha: 10, CL: 1.0 },
		]);

		const alpha = findAlphaForCL(polar, 0.5);

		expect(alpha).not.toBeNull();
		expect(alpha!).toBeCloseTo(5, 1);
	});

	it("finds the exact CL of the FIRST point (was an off-by-one → null)", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.2 },
			{ alpha: 4, CL: 0.6 },
			{ alpha: 8, CL: 1.0 },
		]);
		// Exactly the first point's CL: used to return null; must return its alpha.
		expect(findAlphaForCL(polar, 0.2)).toBeCloseTo(0, 9);
		// And still the last point's exact CL.
		expect(findAlphaForCL(polar, 1.0)).toBeCloseTo(8, 9);
	});

	it("should return null if CL is out of range", () => {
		const polar = createNaca0012Polar();

		const alphaTooHigh = findAlphaForCL(polar, 5.0);
		expect(alphaTooHigh).toBeNull();

		const alphaTooLow = findAlphaForCL(polar, -5.0);
		expect(alphaTooLow).toBeNull();
	});

	it("should handle crossing zero CL", () => {
		const polar = createMockPolar([
			{ alpha: -5, CL: -0.5 },
			{ alpha: 0, CL: 0.0 },
			{ alpha: 5, CL: 0.5 },
		]);

		const alpha = findAlphaForCL(polar, 0);
		expect(alpha).not.toBeNull();
		expect(alpha!).toBeCloseTo(0, 1);
	});

	it("should handle negative CL targets", () => {
		const polar = createNaca0012Polar();
		const alpha = findAlphaForCL(polar, -0.5);

		expect(alpha).not.toBeNull();
		expect(alpha!).toBeLessThan(0);
	});
});

// =============================================================================
// interpolatePolar Tests
// =============================================================================

describe("interpolatePolar", () => {
	it("should interpolate CL at given alpha", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01, CM: 0.0 },
			{ alpha: 10, CL: 1.0, CD: 0.02, CM: -0.05 },
		]);

		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.CL).toBeCloseTo(0.5, 2);
	});

	it("should interpolate CD at given alpha", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01 },
			{ alpha: 10, CL: 1.0, CD: 0.02 },
		]);

		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.CD).toBeCloseTo(0.015, 3);
	});

	it("should interpolate CM at given alpha", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01, CM: 0.0 },
			{ alpha: 10, CL: 1.0, CD: 0.02, CM: -0.10 },
		]);

		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.CM).toBeCloseTo(-0.05, 2);
	});

	it("should interpolate transition locations", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01, Top_Xtr: 0.5, Bot_Xtr: 0.6 },
			{ alpha: 10, CL: 1.0, CD: 0.02, Top_Xtr: 0.3, Bot_Xtr: 0.4 },
		]);

		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.Top_Xtr).toBeCloseTo(0.4, 2);
		expect(result!.Bot_Xtr).toBeCloseTo(0.5, 2);
	});

	it("should return null for alpha outside range", () => {
		const polar = createNaca0012Polar();

		const tooLow = interpolatePolar(polar, -20);
		const tooHigh = interpolatePolar(polar, 25);

		expect(tooLow).toBeNull();
		expect(tooHigh).toBeNull();
	});

	it("should return exact point if alpha matches", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01 },
			{ alpha: 5, CL: 0.5, CD: 0.012 },
			{ alpha: 10, CL: 1.0, CD: 0.02 },
		]);

		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.CL).toBeCloseTo(0.5, 5);
	});

	it("should preserve source from polar", () => {
		const polar = createNaca0012Polar();
		const result = interpolatePolar(polar, 5);

		expect(result).not.toBeNull();
		expect(result!.source).toBe(polar.source);
	});

	it("should interpolate with high precision", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0 },
			{ alpha: 1, CL: 0.1 },
		]);

		const result = interpolatePolar(polar, 0.5);

		expect(result).not.toBeNull();
		expect(result!.CL).toBeCloseTo(0.05, 4);
	});

	it("stays finite when the first bracket is a duplicate alpha (CL-sweep collapse)", () => {
		// A CL-sweep near stall can return two points at the same angle; querying that
		// angle gave t = 0/0 = NaN and poisoned every coefficient.
		const polar = createMockPolar([
			{ alpha: 12, CL: 1.2, CD: 0.02 },
			{ alpha: 12, CL: 1.25, CD: 0.03 },
			{ alpha: 14, CL: 1.1, CD: 0.05 },
		]);
		const r = interpolatePolar(polar, 12);
		expect(r).not.toBeNull();
		expect(Number.isFinite(r!.CL)).toBe(true);
		expect(Number.isFinite(r!.CD)).toBe(true);
		expect(r!.CL).toBeCloseTo(1.2, 5);
	});
});

// =============================================================================
// Edge Cases
// =============================================================================

describe("Edge Cases", () => {
	it("should handle polar with all identical points", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 5, CL: 0.5, CD: 0.01 },
			{ alpha: 10, CL: 0.5, CD: 0.01 },
		]);

		const chars = analyzePolar(polar);
		expect(chars.CL_max).toBeCloseTo(0.5, 2);
	});

	it("should handle polar with decreasing CL (post-stall)", () => {
		const polar = createMockPolar([
			{ alpha: 10, CL: 1.2, CD: 0.03 },
			{ alpha: 12, CL: 1.3, CD: 0.04 },
			{ alpha: 14, CL: 1.35, CD: 0.06 },
			{ alpha: 16, CL: 1.30, CD: 0.10 },
			{ alpha: 18, CL: 1.10, CD: 0.15 },
		]);

		const chars = analyzePolar(polar);
		expect(chars.CL_max).toBeCloseTo(1.35, 2);
		expect(chars.alpha_CLmax).toBeCloseTo(14, 0);
	});

	it("should handle very small CD values", () => {
		const polar = createMockPolar([
			{ alpha: -5, CL: -0.5, CD: 0.005 },
			{ alpha: 0, CL: 0.0, CD: 0.004 },
			{ alpha: 5, CL: 0.5, CD: 0.005 },
		]);

		const chars = analyzePolar(polar);
		expect(chars.CD_min).toBeCloseTo(0.004, 4);
	});

	it("should handle polar with single crossing of CL=0", () => {
		const polar = createMockPolar([
			{ alpha: -5, CL: -0.5 },
			{ alpha: 0, CL: 0.05 }, // Slightly positive at alpha=0
			{ alpha: 5, CL: 0.5 },
		]);

		const chars = analyzePolar(polar);
		expect(chars.alpha_0).toBeLessThan(0);
	});
});

// =============================================================================
// Performance-Related Tests
// =============================================================================

describe("Performance", () => {
	it("should handle large polars efficiently", () => {
		// Generate 100-point polar
		const points: Partial<AeroResult>[] = [];
		for (let i = -20; i <= 30; i++) {
			const alpha = i * 0.5;
			const CL = 0.1 * alpha;
			const CD = 0.01 + 0.0001 * alpha * alpha;
			points.push({ alpha, CL, CD, CM: -0.01 * alpha });
		}

		const polar = createMockPolar(points);
		const start = performance.now();
		const chars = analyzePolar(polar);
		const elapsed = performance.now() - start;

		expect(elapsed).toBeLessThan(10); // Should complete in <10ms
		expect(chars.CL_max).toBeDefined();
	});
});

// =============================================================================
// Characteristic Value Validation
// =============================================================================

describe("Characteristic Value Validation", () => {
	it("should have consistent CL_LDmax and LD_max", () => {
		const polar = createNaca0012Polar();
		const chars = analyzePolar(polar);

		// Find the actual L/D at alpha_LDmax
		const interpolated = interpolatePolar(polar, chars.alpha_LDmax);
		if (interpolated) {
			const actualLD = interpolated.CL / interpolated.CD;
			expect(actualLD).toBeCloseTo(chars.LD_max, 0);
		}
	});

	it("should have CL_max > CL_LDmax", () => {
		const polar = createNaca0012Polar();
		const chars = analyzePolar(polar);

		expect(chars.CL_max).toBeGreaterThan(chars.CL_LDmax);
	});

	it("should have alpha_CLmax > alpha_LDmax", () => {
		const polar = createNaca0012Polar();
		const chars = analyzePolar(polar);

		expect(chars.alpha_CLmax).toBeGreaterThan(chars.alpha_LDmax);
	});
});

// =============================================================================
// Single-Point Analysis Tests (Analytical Engine)
// =============================================================================

describe("analyze function", () => {
	describe("with analytical engine", () => {
		it("should analyze airfoil at given alpha", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(result.alpha).toBe(5);
			expect(result.source).toBe("analytical");
			expect(result.CL).toBeDefined();
			expect(result.CD).toBeDefined();
			expect(result.CM).toBeDefined();
		});

		it("should return positive CL for positive alpha", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 10, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(result.CL).toBeGreaterThan(0);
		});

		it("should return negative CL for negative alpha", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: -10, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(result.CL).toBeLessThan(0);
		});

		it("should return near-zero CL at alpha=0 for symmetric airfoil", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 0, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(Math.abs(result.CL)).toBeLessThan(0.1);
		});

		it("should return positive CD", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(result.CD).toBeGreaterThan(0);
		});

		it("should have higher CD at higher alpha (induced drag)", async () => {
			const airfoil = createMockAirfoil();
			const result5 = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e6 },
				{ engine: "analytical" }
			);
			const result15 = await analyze(
				airfoil,
				{ alpha: 15, Re: 1e6 },
				{ engine: "analytical" }
			);

			expect(result15.CD).toBeGreaterThan(result5.CD);
		});

		it("should handle array alpha input", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: [5, 10], Re: 1e6 },
				{ engine: "analytical" }
			);

			// Should use first element of array
			expect(result.alpha).toBe(5);
		});

		it("should handle array Re input", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 5, Re: [1e6, 2e6] },
				{ engine: "analytical" }
			);

			expect(result).toBeDefined();
			expect(result.CD).toBeGreaterThan(0);
		});

		it("does not predict transition (analytical model → NaN)", async () => {
			const airfoil = createMockAirfoil();
			const result = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e6 },
				{ engine: "analytical" }
			);

			// The analytical model does not predict transition — honest NaN, not a
			// fabricated constant (it used to return a flat 0.1 that plotted as a fake line).
			expect(result.Top_Xtr).toBeNaN();
			expect(result.Bot_Xtr).toBeNaN();
			// Provenance is honest: analytical, never mislabeled as "neuralfoil"/"xfoil".
			expect(result.source).toBe("analytical");
		});

		it("should calculate CD based on Reynolds number", async () => {
			const airfoil = createMockAirfoil();
			const resultLowRe = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e5 },
				{ engine: "analytical" }
			);
			const resultHighRe = await analyze(
				airfoil,
				{ alpha: 5, Re: 1e7 },
				{ engine: "analytical" }
			);

			// Lower Re = higher skin friction = higher CD
			expect(resultLowRe.CD).toBeGreaterThan(resultHighRe.CD);
		});
	});
});

// =============================================================================
// Thin Airfoil Theory Validation
// =============================================================================

describe("Analytical Engine Physics", () => {
	it("should follow thin airfoil theory lift slope", async () => {
		const airfoil = createMockAirfoil();
		const result0 = await analyze(airfoil, { alpha: 0, Re: 1e6 }, { engine: "analytical" });
		const result10 = await analyze(airfoil, { alpha: 10, Re: 1e6 }, { engine: "analytical" });

		// CL slope should be approximately 2*pi per radian
		const dCL = result10.CL - result0.CL;
		const dalpha_rad = (10 * Math.PI) / 180;
		const CL_alpha = dCL / dalpha_rad;

		// Thin airfoil theory: CL_alpha ≈ 2*pi ≈ 6.28
		expect(CL_alpha).toBeGreaterThan(5.0);
		expect(CL_alpha).toBeLessThan(7.5);
	});

	it("should have induced drag proportional to CL^2", async () => {
		const airfoil = createMockAirfoil();

		// Get results at different alphas
		const results = await Promise.all([
			analyze(airfoil, { alpha: 5, Re: 1e6 }, { engine: "analytical" }),
			analyze(airfoil, { alpha: 10, Re: 1e6 }, { engine: "analytical" }),
		]);

		// CD should increase roughly with CL^2 (quadratic relationship)
		const CL1 = results[0].CL;
		const CL2 = results[1].CL;
		const CD1 = results[0].CD;
		const CD2 = results[1].CD;

		// The difference in induced drag should scale with CL^2
		// This is a rough check for the quadratic relationship
		if (CL1 > 0 && CL2 > 0) {
			const ratio_CL = (CL2 / CL1) ** 2;
			const ratio_CD = CD2 / CD1;
			// CD ratio should be less than CL^2 ratio (since CD includes profile drag)
			expect(ratio_CD).toBeLessThan(ratio_CL * 2);
		}
	});
});

// =============================================================================
// Additional Edge Cases for Coverage
// =============================================================================

describe("Additional Coverage Tests", () => {
	it("should handle empty polar gracefully", () => {
		const polar = createMockPolar([]);

		expect(() => analyzePolar(polar)).toThrow();
	});

	it("should handle polar with only NaN values", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: NaN, CD: NaN },
			{ alpha: 5, CL: NaN, CD: NaN },
		]);

		expect(() => analyzePolar(polar)).toThrow("Not enough valid points");
	});

	it("should handle findAlphaForCL with single point", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
		]);

		const result = findAlphaForCL(polar, 0.5);
		// Single point means no interpolation possible
		expect(result).toBeNull();
	});

	it("should handle interpolatePolar at boundary", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.0, CD: 0.01 },
			{ alpha: 10, CL: 1.0, CD: 0.02 },
		]);

		// Exactly at first point
		const result0 = interpolatePolar(polar, 0);
		expect(result0).not.toBeNull();

		// Just outside range
		const resultNeg = interpolatePolar(polar, -0.1);
		expect(resultNeg).toBeNull();
	});

	it("should calculate CM for airfoil with camber metadata", async () => {
		const airfoil: Airfoil = {
			id: "cambered",
			name: "Cambered Test",
			source: "custom",
			coordinates: { x: [1, 0.5, 0, 0.5, 1], y: [0, 0.08, 0, -0.04, 0] },
			metadata: {
				maxCamber: 0.04,
				maxCamberLocation: 0.4,
				maxThickness: 0.12,
				maxThicknessLocation: 0.3,
			},
		};

		const result = await analyze(
			airfoil,
			{ alpha: 0, Re: 1e6 },
			{ engine: "analytical" }
		);

		// Cambered airfoil should have non-zero moment
		expect(result.CM).not.toBe(0);
	});

	it("should handle CL crossing from positive to negative", () => {
		const polar = createMockPolar([
			{ alpha: -10, CL: 0.5, CD: 0.02 },  // Unusual - positive CL at negative alpha
			{ alpha: -5, CL: 0.2, CD: 0.015 },
			{ alpha: 0, CL: -0.1, CD: 0.01 },   // Crossing to negative
			{ alpha: 5, CL: -0.4, CD: 0.015 },
		]);

		const chars = analyzePolar(polar);
		// Should find the zero-lift angle
		expect(chars.alpha_0).toBeLessThan(0);
		expect(chars.alpha_0).toBeGreaterThan(-5);
	});
});
