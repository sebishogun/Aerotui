/**
 * tryAnalyzePolar tests (audit section-6 F4).
 *
 * The non-throwing characteristics path: filters valid FINITE alpha/CL/CD
 * points once, returns null when fewer than 3 valid points remain, and shares
 * the exact same computation with the strict analyzePolar (no double scan).
 * The strict contract keeps throwing on <3 valid points.
 */

import { describe, expect, it } from "bun:test";
import { analyzePolar, tryAnalyzePolar } from "../../core/polar";
import type { AeroResult, Airfoil, Polar } from "../../core/types";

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

function createMockPolar(points: Partial<AeroResult>[]): Polar {
	const airfoil = createMockAirfoil();
	return {
		airfoil,
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		points: points.map((p) => ({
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

describe("tryAnalyzePolar", () => {
	it("returns the same characteristics as strict analyzePolar on a normal polar (parity)", () => {
		const polar = createMockPolar([
			{ alpha: -2, CL: -0.2, CD: 0.008 },
			{ alpha: 0, CL: 0.0, CD: 0.0078 },
			{ alpha: 2, CL: 0.2, CD: 0.008 },
			{ alpha: 4, CL: 0.4, CD: 0.0095 },
		]);
		const strict = analyzePolar(polar);
		const tried = tryAnalyzePolar(polar);
		expect(tried).not.toBeNull();
		expect(tried).toEqual(strict);
	});

	it("returns null for a single valid point", () => {
		const polar = createMockPolar([{ alpha: 0, CL: 0.5, CD: 0.01 }]);
		expect(tryAnalyzePolar(polar)).toBeNull();
	});

	it("returns null for two valid points", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 5, CL: 1.0, CD: 0.02 },
		]);
		expect(tryAnalyzePolar(polar)).toBeNull();
	});

	it("returns null for an empty polar", () => {
		expect(tryAnalyzePolar(createMockPolar([]))).toBeNull();
	});

	it("counts only finite points: a NaN-CL point is excluded and the rest still yield characteristics", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: Number.NaN, CD: 0.01 },
			{ alpha: 4, CL: 0.4, CD: 0.01 },
			{ alpha: 6, CL: 0.6, CD: 0.015 },
			{ alpha: 8, CL: 0.8, CD: 0.02 },
		]);
		const tried = tryAnalyzePolar(polar);
		expect(tried).not.toBeNull();
		expect(tried!.CL_max).toBeCloseTo(0.8, 9);
	});

	it("excludes Infinity CL from the count (2 valid of 3 raw → null)", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 4, CL: Number.POSITIVE_INFINITY, CD: 0.02 },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		expect(tryAnalyzePolar(polar)).toBeNull();
	});

	it("excludes Infinity CD from the count", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 4, CL: 0.6, CD: Number.POSITIVE_INFINITY },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		expect(tryAnalyzePolar(polar)).toBeNull();
	});

	it("excludes NaN alpha from the count", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: Number.NaN, CL: 0.7, CD: 0.02 },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		expect(tryAnalyzePolar(polar)).toBeNull();
	});

	it("counts raw points with both non-finite CL and CD as invalid", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: Number.NaN, CD: Number.NaN },
			{ alpha: 4, CL: 0.4, CD: 0.01 },
			{ alpha: 6, CL: 0.6, CD: 0.015 },
			{ alpha: 8, CL: 0.8, CD: 0.02 },
		]);
		const tried = tryAnalyzePolar(polar);
		expect(tried).not.toBeNull();
		expect(tried!.CL_max).toBeCloseTo(0.8, 9);
	});
});

describe("analyzePolar strict finite filtering", () => {
	it("throws when a non-finite CL leaves fewer than 3 valid points (Infinity used to count as valid)", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 4, CL: Number.POSITIVE_INFINITY, CD: 0.02 },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		expect(() => analyzePolar(polar)).toThrow("Not enough valid points");
	});

	it("never lets a non-finite point win a scan (Infinity CL excluded from CL_max)", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: 4, CL: Number.POSITIVE_INFINITY, CD: 0.02 },
			{ alpha: 6, CL: 1.1, CD: 0.03 },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		const chars = analyzePolar(polar);
		expect(chars.CL_max).toBeCloseTo(1.1, 9);
		for (const value of Object.values(chars)) {
			expect(Number.isFinite(value)).toBe(true);
		}
	});

	it("throws on a NaN alpha among otherwise-valid points", () => {
		const polar = createMockPolar([
			{ alpha: 0, CL: 0.5, CD: 0.01 },
			{ alpha: Number.NaN, CL: 0.7, CD: 0.02 },
			{ alpha: 8, CL: 0.9, CD: 0.02 },
		]);
		expect(() => analyzePolar(polar)).toThrow("Not enough valid points");
	});
});