/**
 * e^N transition amplification tests (Drela envelope method)
 */

import { describe, test, expect } from "bun:test";
import {
	criticalReTheta,
	amplificationRate,
	computeSurfaceAmplification,
	predictTransition,
} from "../../analysis/transition";
import type { BoundaryLayerPoint } from "../../core/types";

function pt(x: number, theta: number, H: number, Ue = 1): BoundaryLayerPoint {
	return { s: x, x, y: 0, Ue, deltaStar: theta * H, theta, Cf: 0.003, H };
}

describe("criticalReTheta", () => {
	test("Blasius-like H≈2.6 gives a few-hundred onset Re_theta", () => {
		const re0 = criticalReTheta(2.59);
		expect(re0).toBeGreaterThan(100);
		expect(re0).toBeLessThan(500);
	});

	test("a fuller, more-unstable profile (higher H) destabilises earlier", () => {
		// Closer to separation → lower critical Re_theta.
		expect(criticalReTheta(4)).toBeLessThan(criticalReTheta(2.5));
	});
});

describe("amplificationRate", () => {
	test("is always positive", () => {
		for (const H of [2.2, 2.6, 3.0, 3.5, 4.0]) {
			expect(amplificationRate(H)).toBeGreaterThan(0);
		}
	});

	test("grows with shape factor (thicker BL amplifies faster)", () => {
		expect(amplificationRate(4)).toBeGreaterThan(amplificationRate(2.5));
	});
});

describe("computeSurfaceAmplification", () => {
	test("N stays 0 until Re_theta exceeds the critical value, then grows", () => {
		// theta sweeps so Re_theta runs 100 → 2000 at Re=1e6; onset ~244 at H=2.59.
		const Re = 1e6;
		const pts: BoundaryLayerPoint[] = [];
		for (let i = 0; i < 40; i++) {
			const x = i / 39;
			const theta = 1e-4 + (i / 39) * 1.9e-3; // 100 → 2000 in Re_theta
			pts.push(pt(x, theta, 2.59));
		}
		computeSurfaceAmplification(pts, Re);

		// Re_theta populated everywhere.
		expect(pts[0].ReTheta).toBeCloseTo(Re * 1e-4, 0);
		// Early (subcritical) point: no amplification yet.
		expect(pts[0].N).toBe(0);
		// Final point: amplified.
		expect(pts[pts.length - 1].N ?? 0).toBeGreaterThan(0);
		// Monotonic non-decreasing in x.
		for (let i = 1; i < pts.length; i++) {
			expect((pts[i].N ?? 0) + 1e-9).toBeGreaterThanOrEqual(pts[i - 1].N ?? 0);
		}
	});

	test("integrates in flow direction even when points arrive TE→LE", () => {
		const Re = 1e6;
		const ascending: BoundaryLayerPoint[] = [];
		for (let i = 0; i < 30; i++) {
			ascending.push(pt(i / 29, 1e-4 + (i / 29) * 1.5e-3, 2.7));
		}
		const reversed = [...ascending].reverse().map((p) => ({ ...p }));
		computeSurfaceAmplification(ascending, Re);
		computeSurfaceAmplification(reversed, Re);

		// Same x → same N regardless of array order.
		const nAtTE_asc = ascending[ascending.length - 1].N ?? 0;
		const nAtTE_rev = reversed[0].N ?? 0; // reversed[0] is the TE point (x≈1)
		expect(nAtTE_rev).toBeCloseTo(nAtTE_asc, 6);
	});

	test("no-op on empty input", () => {
		expect(() => computeSurfaceAmplification([], 1e6)).not.toThrow();
	});
});

describe("predictTransition", () => {
	const Re = 1e6;
	function amplifiedSurface(): BoundaryLayerPoint[] {
		const pts: BoundaryLayerPoint[] = [];
		for (let i = 0; i < 50; i++) {
			pts.push(pt(i / 49, 1e-4 + (i / 49) * 2.4e-3, 2.7));
		}
		computeSurfaceAmplification(pts, Re);
		return pts;
	}

	test("reports the full surface peak without moving the first crossing", () => {
		const pts = [
			{ ...pt(1, 0.001, 2.7), N: 10 },
			{ ...pt(0.2, 0.001, 2.7), N: 2 },
			{ ...pt(0.6, 0.001, 2.7), N: 15 },
			{ ...pt(0.4, 0.001, 2.7), N: 9 },
		];
		const before = structuredClone(pts);
		expect(predictTransition(pts, 9)).toEqual({ xTransition: 0.4, nMax: 15 });
		expect(predictTransition(pts, 20)).toEqual({ xTransition: null, nMax: 15 });
		expect(pts).toEqual(before);
	});

	test("finds a transition x where N reaches a low Ncrit", () => {
		const pts = amplifiedSurface();
		const { xTransition, nMax } = predictTransition(pts, 3);
		expect(xTransition).not.toBeNull();
		expect(xTransition ?? -1).toBeGreaterThan(0);
		expect(xTransition ?? 2).toBeLessThanOrEqual(1);
		expect(nMax).toBeGreaterThanOrEqual(3);
	});

	test("stays laminar (null) when Ncrit is unreachably high", () => {
		const pts = amplifiedSurface();
		const { xTransition } = predictTransition(pts, 1000);
		expect(xTransition).toBeNull();
	});

	test("earlier transition for a lower Ncrit", () => {
		const pts = amplifiedSurface();
		const early = predictTransition(pts, 2).xTransition ?? 1;
		const late = predictTransition(pts, 8).xTransition ?? 1;
		expect(early).toBeLessThanOrEqual(late);
	});
});
