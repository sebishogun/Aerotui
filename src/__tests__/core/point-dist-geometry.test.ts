import { describe, expect, it } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { airfoilAtAlpha } from "../../core/geometry";
import { surfacePointsAtXc } from "../../core/paneling";
import type { AirfoilCoordinates } from "../../core/types";

describe("surfacePointsAtXc", () => {
	const naca0012 = generateNACA4("0012").coordinates!;

	it("returns one upper and one lower node per requested x/c", () => {
		const { upper, lower } = surfacePointsAtXc(naca0012, [0.1, 0.5, 0.9]);
		expect(upper.x.length).toBe(3);
		expect(lower.x.length).toBe(3);
		expect(upper.x).toEqual([0.1, 0.5, 0.9]);
		expect(lower.x).toEqual([0.1, 0.5, 0.9]);
	});

	it("puts the upper node above the lower node (symmetric foil = mirror)", () => {
		const { upper, lower } = surfacePointsAtXc(naca0012, [0.3]);
		expect(upper.y[0]).toBeGreaterThan(0);
		expect(lower.y[0]).toBeLessThan(0);
		// NACA 0012 is symmetric → |upper| ≈ |lower| at the same station.
		expect(Math.abs(upper.y[0] + lower.y[0])).toBeLessThan(0.01);
	});

	it("clamps x/c into [0,1]", () => {
		const { upper, lower } = surfacePointsAtXc(naca0012, [-0.5, 1.7]);
		expect(upper.x).toEqual([0, 1]);
		expect(lower.x).toEqual([0, 1]);
	});
});

describe("airfoilAtAlpha", () => {
	const tri: AirfoilCoordinates = { x: [0.25, 1, 0], y: [0, 0, 0] };

	it("is the identity at alpha = 0", () => {
		const r = airfoilAtAlpha(tri, 0);
		for (let i = 0; i < tri.x.length; i++) {
			expect(r.x[i]).toBeCloseTo(tri.x[i], 9);
			expect(r.y[i]).toBeCloseTo(tri.y[i], 9);
		}
	});

	it("pivots about the quarter-chord (0.25,0 stays fixed)", () => {
		const r = airfoilAtAlpha(tri, 12);
		expect(r.x[0]).toBeCloseTo(0.25, 9);
		expect(r.y[0]).toBeCloseTo(0, 9);
	});

	it("nose-up at positive alpha: LE rises, TE drops", () => {
		const r = airfoilAtAlpha(tri, 10);
		const teY = r.y[1]; // trailing edge (x=1)
		const leY = r.y[2]; // leading edge (x=0)
		expect(leY).toBeGreaterThan(0);
		expect(teY).toBeLessThan(0);
	});

	it("round-trips (α then −α restores geometry)", () => {
		const naca = generateNACA4("2412").coordinates!;
		const back = airfoilAtAlpha(airfoilAtAlpha(naca, 8), -8);
		for (let i = 0; i < naca.x.length; i++) {
			expect(back.x[i]).toBeCloseTo(naca.x[i], 6);
			expect(back.y[i]).toBeCloseTo(naca.y[i], 6);
		}
	});
});
