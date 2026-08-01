/** Wing builder — pure validation + loft geometry (no OpenVSP needed). */
import { describe, expect, test } from "bun:test";
import {
	type WingDefinition,
	loftedWingToTriangles,
	stationFrames,
	validateWing,
	wingPlanform,
} from "../../integrations/openvsp/wing-builder";

const taperedSwept: WingDefinition = {
	name: "W",
	stations: [
		{ airfoil: "NACA 2412", chord: 1.5 },
		{ airfoil: "NACA 2410", chord: 1.0 },
		{ airfoil: "NACA 0010", chord: 0.5 },
	],
	segments: [
		{ span: 3, sweep: 5, dihedral: 3 },
		{ span: 3, sweep: 10, dihedral: 3 },
	],
};

describe("validateWing", () => {
	test("accepts a sound multi-section wing", () => {
		expect(validateWing(taperedSwept)).toBeNull();
	});
	test("needs ≥2 stations and segments === stations−1", () => {
		expect(validateWing({ name: "x", stations: [{ airfoil: "a", chord: 1 }], segments: [] })).toMatch(
			/at least 2 stations/,
		);
		expect(
			validateWing({
				name: "x",
				stations: [
					{ airfoil: "a", chord: 1 },
					{ airfoil: "b", chord: 1 },
				],
				segments: [],
			}),
		).toMatch(/segments.*stations/);
	});
	test("rejects missing airfoil, non-positive chord/span, absurd angles", () => {
		expect(
			validateWing({ name: "x", stations: [{ airfoil: "", chord: 1 }, { airfoil: "b", chord: 1 }], segments: [{ span: 1 }] }),
		).toMatch(/airfoil/);
		expect(
			validateWing({ name: "x", stations: [{ airfoil: "a", chord: 0 }, { airfoil: "b", chord: 1 }], segments: [{ span: 1 }] }),
		).toMatch(/chord/);
		expect(
			validateWing({ name: "x", stations: [{ airfoil: "a", chord: 1 }, { airfoil: "b", chord: 1 }], segments: [{ span: 0 }] }),
		).toMatch(/span/);
		expect(
			validateWing({ name: "x", stations: [{ airfoil: "a", chord: 1 }, { airfoil: "b", chord: 1 }], segments: [{ span: 1, sweep: 90 }] }),
		).toMatch(/sweep/);
	});
});

describe("stationFrames", () => {
	test("root at origin; span/sweep/dihedral accumulate outboard", () => {
		const f = stationFrames(taperedSwept);
		expect(f.length).toBe(3);
		expect(f[0]).toMatchObject({ xLE: 0, y: 0, z: 0 });
		expect(f[2].y).toBeCloseTo(6, 5); // 3 + 3
		expect(f[2].xLE).toBeGreaterThan(f[1].xLE); // swept aft
		expect(f[2].z).toBeGreaterThan(0); // dihedral lifts the tip
		expect(f[2].chord).toBe(0.5);
	});
});

describe("wingPlanform", () => {
	test("full span = 2× tip station y; area is the trapezoid sum ×2", () => {
		const p = wingPlanform(taperedSwept);
		expect(p.span).toBeCloseTo(12, 5); // 6 half-span each side
		// half-wing area = 0.5*(1.5+1.0)*3 + 0.5*(1.0+0.5)*3 = 3.75+2.25 = 6 → ×2 = 12
		expect(p.area).toBeCloseTo(12, 5);
		expect(p.meanChord).toBeCloseTo(1.0, 5);
	});
});

describe("loftedWingToTriangles", () => {
	test("produces a finite, non-empty mesh spanning both sides", () => {
		const tris = loftedWingToTriangles(taperedSwept);
		expect(tris.length).toBeGreaterThan(20);
		const flat = tris.flat();
		expect(flat.every((v) => v.every(Number.isFinite))).toBe(true);
		const ys = flat.map((v) => v[1]);
		expect(Math.min(...ys)).toBeLessThan(-5); // left half
		expect(Math.max(...ys)).toBeGreaterThan(5); // right half
	});
	test("more sections → more triangles", () => {
		const one: WingDefinition = {
			name: "s",
			stations: [{ airfoil: "a", chord: 1 }, { airfoil: "b", chord: 0.6 }],
			segments: [{ span: 4 }],
		};
		expect(loftedWingToTriangles(taperedSwept).length).toBeGreaterThan(
			loftedWingToTriangles(one).length,
		);
	});
});
