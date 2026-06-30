/**
 * Compressibility / critical-Mach tests
 *
 * Verifies CPmin extraction, the Karman-Tsien correction + its inverse, the
 * sonic Cp relation, and the critical-Mach solve (self-consistency + ordering).
 */

import { describe, test, expect } from "bun:test";
import {
	cpMinFromDistribution,
	criticalCp,
	karmanTsien,
	inverseKarmanTsien,
	criticalMach,
	compressibilityInfo,
} from "../../core/compressibility";
import type { CpDistribution } from "../../core/types";

function dist(cpUpper: number[], cpLower: number[]): CpDistribution {
	const x = cpUpper.map((_, i) => i / Math.max(1, cpUpper.length - 1));
	return { x, cpUpper, cpLower, alpha: 5, Re: 1e6 };
}

describe("cpMinFromDistribution", () => {
	test("returns the most-negative Cp across both surfaces", () => {
		const cp = dist([-0.5, -1.2, 0.4], [0.8, -0.3, -2.1]);
		expect(cpMinFromDistribution(cp)).toBeCloseTo(-2.1, 10);
	});

	test("NaN for an empty distribution", () => {
		expect(Number.isNaN(cpMinFromDistribution(dist([], [])))).toBe(true);
	});
});

describe("criticalCp", () => {
	test("M=0.7 matches the isentropic sonic Cp", () => {
		// Standard textbook value ≈ -0.779.
		expect(criticalCp(0.7)).toBeCloseTo(-0.779, 2);
	});

	test("is negative and rises toward 0 as Mach grows", () => {
		expect(criticalCp(0.5)).toBeLessThan(0);
		expect(criticalCp(0.8)).toBeGreaterThan(criticalCp(0.5));
	});

	test("diverges to -infinity at very low Mach", () => {
		expect(criticalCp(0.001)).toBeLessThan(-1000);
	});
});

describe("karmanTsien", () => {
	test("is identity at Mach 0", () => {
		expect(karmanTsien(-1.3, 0)).toBe(-1.3);
	});

	test("makes a suction peak more negative (compressibility amplifies)", () => {
		const cp0 = -1.0;
		expect(karmanTsien(cp0, 0.5)).toBeLessThan(cp0);
	});

	test("inverse round-trips the correction", () => {
		const cp0 = -0.85;
		for (const M of [0.2, 0.5, 0.75]) {
			const corrected = karmanTsien(cp0, M);
			expect(inverseKarmanTsien(corrected, M)).toBeCloseTo(cp0, 8);
		}
	});
});

describe("criticalMach", () => {
	test("returns 1.0 when there is no suction peak", () => {
		expect(criticalMach(0)).toBe(1.0);
		expect(criticalMach(0.5)).toBe(1.0);
	});

	test("a stronger suction peak gives a lower critical Mach", () => {
		const weak = criticalMach(-0.3);
		const strong = criticalMach(-2.0);
		expect(strong).toBeLessThan(weak);
		expect(weak).toBeLessThanOrEqual(1.0);
		expect(strong).toBeGreaterThan(0);
	});

	test("solution is self-consistent: KT(cp0,Mcrit) == criticalCp(Mcrit)", () => {
		const cp0 = -0.8;
		const Mcrit = criticalMach(cp0);
		expect(Mcrit).toBeGreaterThan(0);
		expect(Mcrit).toBeLessThan(1);
		expect(karmanTsien(cp0, Mcrit)).toBeCloseTo(criticalCp(Mcrit), 2);
	});

	test("a NACA-0012-like peak gives a plausible Mcrit (~0.7-0.8)", () => {
		const Mcrit = criticalMach(-0.43);
		expect(Mcrit).toBeGreaterThan(0.65);
		expect(Mcrit).toBeLessThan(0.85);
	});
});

describe("compressibilityInfo", () => {
	test("CPmin is the surface minimum; Mcrit in (0,1) for a real peak", () => {
		const cp = dist([-0.2, -1.5, -0.4], [0.6, -0.1, 0.3]);
		const info = compressibilityInfo(cp, 0);
		expect(info.CPmin).toBeCloseTo(-1.5, 10);
		expect(info.Mcrit).toBeGreaterThan(0);
		expect(info.Mcrit).toBeLessThan(1);
	});

	test("de-corrects a Mach>0 run before the Mcrit solve", () => {
		// Same incompressible peak, reported at two Machs, should give ~same Mcrit.
		const cp0 = -0.9;
		const atM0 = dist([cp0], [0.2]);
		const M = 0.4;
		const atM = dist([karmanTsien(cp0, M)], [0.2]);
		const a = compressibilityInfo(atM0, 0).Mcrit;
		const b = compressibilityInfo(atM, M).Mcrit;
		expect(b).toBeCloseTo(a, 2);
	});
});
