/**
 * Finding: analyzePolar computed CL_alpha from the linear-region points
 * without filtering non-finite alpha/CL, so a single failed point (e.g. a
 * NaN-CL point from a non-converged analysis) yielded NaN characteristics.
 *
 * Regressions: a NaN-CL point inside the linear region must not poison
 * CL_alpha (it falls back to the finite slope of the remaining points, or the
 * documented default when too few finite points remain); every derived
 * characteristic must stay finite.
 */

import { describe, expect, test } from "bun:test";
import { AnalysisService } from "../../analysis";
import type { AeroResult, Polar } from "../../core/types";

function makePolar(points: Partial<AeroResult>[]): Polar {
	const now = new Date();
	return {
		airfoil: { id: "af", name: "af", coordinates: { x: [0, 1], y: [0, 0] } } as never,
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		timestamp: now,
		source: "analytical",
		points: points.map((p) => ({
			alpha: 0,
			CL: 0,
			CD: 0.01,
			CM: 0,
			Top_Xtr: 0.5,
			Bot_Xtr: 0.5,
			source: "analytical" as const,
			...p,
		})),
	};
}

function finiteLinearRegionPoints(points: Partial<AeroResult>[]): number {
	return points.filter(
		(p) =>
			p.alpha !== undefined &&
			p.alpha >= -5 &&
			p.alpha <= 8 &&
			Number.isFinite(p.alpha) &&
			p.CL !== undefined &&
			Number.isFinite(p.CL),
	).length;
}

describe("AnalysisService.analyzePolar", () => {
	test("one failed (NaN CL) point at the linear-region boundary leaves CL_alpha finite", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: -4, CL: -0.4 },
			{ alpha: -2, CL: -0.2 },
			{ alpha: 0, CL: 0.0 },
			{ alpha: 2, CL: 0.2 },
			{ alpha: 4, CL: 0.4 },
			{ alpha: 6, CL: Number.NaN }, // failed point at the region endpoint
		]);

		const c = service.analyzePolar(polar);

		for (const [key, value] of Object.entries(c)) {
			expect(Number.isFinite(value as number), `${key} must be finite`).toBe(true);
		}
		// Slope over the remaining finite points: (0.4 - -0.4) / (4 - -4) = 0.1
		expect(c.CL_alpha).toBeCloseTo(0.1, 9);
	});

	test("a non-finite alpha is excluded from the linear region too", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: -4, CL: -0.4 },
			{ alpha: 0, CL: 0.0 },
			{ alpha: Number.NaN, CL: 0.9 }, // failed alpha, would distort the slope
			{ alpha: 4, CL: 0.4 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.CL_alpha)).toBe(true);
		expect(c.CL_alpha).toBeCloseTo(0.1, 9);
	});

	test("too few finite linear-region points falls back to the documented default", () => {
		const service = new AnalysisService();
		// Only ONE finite point inside [-5, 8]; the rest are failures.
		const polar = makePolar([
			{ alpha: -4, CL: -0.4 },
			{ alpha: 2, CL: Number.NaN },
			{ alpha: 6, CL: Number.NaN },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.CL_alpha)).toBe(true);
		expect(c.CL_alpha).toBe(0.11);
	});

	test("no failed points: CL_alpha unchanged from the old behavior", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: -4, CL: -0.4 },
			{ alpha: 0, CL: 0.0 },
			{ alpha: 4, CL: 0.4 },
		]);

		const c = service.analyzePolar(polar);

		expect(c.CL_alpha).toBeCloseTo(0.1, 9);
	});

	test("finite-point counting helper sanity", () => {
		expect(
			finiteLinearRegionPoints([
				{ alpha: 3, CL: 0.3 },
				{ alpha: 3, CL: Number.NaN },
				{ alpha: 10, CL: 1.0 },
			]),
		).toBe(1);
	});
});

describe("analyzePolar degenerate-input robustness (spec gap: finite-only derivation)", () => {
	test("a NaN-alpha point never wins the CLmax/LDmax scans", () => {
		const service = new AnalysisService();
		// The NaN-alpha point has the highest CL (0.9) — the old code let it
		// win CLmax and LDmax, storing alpha_CLmax/alpha_LDmax = NaN.
		const polar = makePolar([
			{ alpha: 0, CL: 0.1 },
			{ alpha: 0.5, CL: 0.3 },
			{ alpha: Number.NaN, CL: 0.9 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.CL_max)).toBe(true);
		expect(Number.isFinite(c.alpha_CLmax)).toBe(true);
		expect(Number.isFinite(c.LD_max)).toBe(true);
		expect(Number.isFinite(c.alpha_LDmax)).toBe(true);
		expect(c.CL_max).toBe(0.3);
		expect(c.alpha_CLmax).toBe(0.5);
		// LD = 0.3/0.01 = 30 at alpha 0.5 (the 0.9 NaN-alpha point is excluded).
		expect(c.LD_max).toBeCloseTo(30, 6);
		expect(c.alpha_LDmax).toBe(0.5);
	});

	test("a both-zero CL segment cannot produce a 0/0 alpha_0", () => {
		const service = new AnalysisService();
		// (0,0)→(0,0) satisfied the old <=/>= test and interpolated 0/0 → NaN.
		const polar = makePolar([
			{ alpha: -2, CL: 0 },
			{ alpha: 0, CL: 0 },
			{ alpha: 2, CL: 0.4 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.alpha_0)).toBe(true);
		// core/polar semantics: first exact finite zero wins → the -2 point.
		expect(c.alpha_0).toBe(-2);
	});

	test("NaN CD is excluded from CD_min", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: 0, CL: 0.0, CD: Number.NaN },
			{ alpha: 1, CL: 0.2, CD: 0.02 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.CD_min)).toBe(true);
		expect(c.CD_min).toBe(0.02);
	});

	test("an all-NaN polar yields finite characteristics (no -Infinity/Infinity)", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: 0, CL: Number.NaN, CD: Number.NaN, CM: Number.NaN },
			{ alpha: 1, CL: Number.NaN, CD: Number.NaN, CM: Number.NaN },
		]);

		const c = service.analyzePolar(polar);

		for (const [key, value] of Object.entries(c)) {
			expect(Number.isFinite(value as number), `${key} must be finite`).toBe(true);
		}
		expect(c.CL_max).toBe(0);
		expect(c.LD_max).toBe(0);
		expect(c.CD_min).toBe(0);
		expect(c.alpha_0).toBe(0);
	});

	test("zero-lift aligns with core/polar: first exact finite zero wins over a later crossing", () => {
		const service = new AnalysisService();
		// Exact zero at alpha 0; a strict crossing exists later at (1,2).
		const polar = makePolar([
			{ alpha: -1, CL: 0.2 },
			{ alpha: 0, CL: 0 },
			{ alpha: 1, CL: -0.1 },
			{ alpha: 2, CL: 0.3 },
		]);

		const c = service.analyzePolar(polar);

		expect(c.alpha_0).toBe(0);
	});

	test("zero-lift interpolation uses a STRICT finite sign crossing", () => {
		const service = new AnalysisService();
		// No exact zero; -0.4→0.1 is a genuine crossing: t = 0.4/0.5, alpha_0 = -0.4.
		const polar = makePolar([
			{ alpha: -2, CL: -0.4 },
			{ alpha: 0, CL: 0.1 },
			{ alpha: 2, CL: 0.4 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.alpha_0)).toBe(true);
		expect(c.alpha_0).toBeCloseTo(-0.4, 9);
	});

	test("duplicate-alpha polar keeps CL_alpha finite (default on degenerate slope)", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: 1, CL: 0.1 },
			{ alpha: 1, CL: 0.2 },
		]);

		const c = service.analyzePolar(polar);

		expect(Number.isFinite(c.CL_alpha)).toBe(true);
		expect(c.CL_alpha).toBe(0.11);
	});

	test("too-few-data polar (single point) yields finite characteristics", () => {
		const service = new AnalysisService();
		const polar = makePolar([{ alpha: 0, CL: 0.5, CD: 0.01, CM: -0.02 }]);

		const c = service.analyzePolar(polar);

		for (const [key, value] of Object.entries(c)) {
			expect(Number.isFinite(value as number), `${key} must be finite`).toBe(true);
		}
		expect(c.CL_max).toBe(0.5);
		expect(c.CL_alpha).toBe(0.11);
		expect(c.alpha_0).toBe(0);
	});

	test("normal clean polar output is preserved", () => {
		const service = new AnalysisService();
		const polar = makePolar([
			{ alpha: -4, CL: -0.4, CD: 0.012, CM: 0.02 },
			{ alpha: -2, CL: -0.2, CD: 0.009, CM: 0.01 },
			{ alpha: 0, CL: 0.0, CD: 0.008, CM: 0.0 },
			{ alpha: 2, CL: 0.2, CD: 0.009, CM: -0.01 },
			{ alpha: 4, CL: 0.4, CD: 0.012, CM: -0.02 },
		]);

		const c = service.analyzePolar(polar);

		expect(c.CL_max).toBe(0.4);
		expect(c.alpha_CLmax).toBe(4);
		expect(c.LD_max).toBeCloseTo(0.4 / 0.012, 9);
		expect(c.alpha_LDmax).toBe(4);
		expect(c.CD_min).toBe(0.008);
		expect(c.alpha_0).toBe(0);
		expect(c.CL_alpha).toBeCloseTo(0.1, 9);
		expect(c.CM_0).toBe(0);
	});
});