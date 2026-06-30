/**
 * Airfoil surface smoothing (GDES SMOO equivalent) tests
 */

import { describe, test, expect } from "bun:test";
import { smoothSurface, computeGeometryProperties } from "../../core/geometry";
import { generateNACA4 } from "../../core/airfoil";
import type { AirfoilCoordinates } from "../../core/types";

/** Sum of |second difference| of y — a roughness metric (kinks → large). */
function roughness(c: AirfoilCoordinates): number {
	let r = 0;
	for (let i = 1; i < c.y.length - 1; i++) {
		r += Math.abs(c.y[i - 1] - 2 * c.y[i] + c.y[i + 1]);
	}
	return r;
}

/** NACA 0012 with a deterministic alternating zigzag added to interior y. */
function noisyAirfoil(amp: number): AirfoilCoordinates {
	const base = generateNACA4("0012").coordinates!;
	const y = base.y.map((v, i) =>
		i === 0 || i === base.y.length - 1 ? v : v + amp * (i % 2 === 0 ? 1 : -1),
	);
	return { x: [...base.x], y };
}

describe("smoothSurface", () => {
	test("keeps point count and the TE endpoints fixed", () => {
		const noisy = noisyAirfoil(0.002);
		const out = smoothSurface(noisy, 0.5, 3);
		expect(out.x).toHaveLength(noisy.x.length);
		expect(out.x[0]).toBe(noisy.x[0]);
		expect(out.y[0]).toBe(noisy.y[0]);
		expect(out.x.at(-1)).toBe(noisy.x.at(-1));
		expect(out.y.at(-1)).toBe(noisy.y.at(-1));
	});

	test("pins the leading-edge node (global min-x)", () => {
		const noisy = noisyAirfoil(0.002);
		let leIdx = 0;
		for (let i = 1; i < noisy.x.length; i++) if (noisy.x[i] < noisy.x[leIdx]) leIdx = i;
		const out = smoothSurface(noisy, 0.6, 4);
		expect(out.x[leIdx]).toBe(noisy.x[leIdx]);
		expect(out.y[leIdx]).toBe(noisy.y[leIdx]);
	});

	test("substantially reduces high-frequency roughness", () => {
		const noisy = noisyAirfoil(0.003);
		const out = smoothSurface(noisy, 0.5, 4);
		expect(roughness(out)).toBeLessThan(roughness(noisy) * 0.5);
	});

	test("preserves overall shape — thickness barely changes (Taubin, no shrink)", () => {
		const clean = generateNACA4("0012").coordinates!;
		const t0 = computeGeometryProperties(clean).maxThickness;
		const out = smoothSurface(clean, 0.5, 3);
		const t1 = computeGeometryProperties(out).maxThickness;
		// A clean airfoil should stay within ~2% thickness after smoothing.
		expect(Math.abs(t1 - t0) / t0).toBeLessThan(0.02);
	});

	test("no-op for degenerate strength / iterations", () => {
		const c = generateNACA4("2412").coordinates!;
		expect(smoothSurface(c, 0, 3).y).toEqual(c.y);
		expect(smoothSurface(c, 0.5, 0).y).toEqual(c.y);
	});
});
