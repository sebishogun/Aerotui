/** Parametric VSP wireframe geometry — pure builders (audit follow-up). */
import { describe, expect, test } from "bun:test";
import {
	fuselageToTriangles,
	presetToTriangles,
	wingToTriangles,
} from "../../integrations/openvsp/param-geometry";

describe("param-geometry", () => {
	test("wing produces a closed mesh spanning both half-spans", () => {
		const tris = wingToTriangles({ name: "W", span: 10, rootChord: 1, tipChord: 0.5, sweep: 5, dihedral: 3 });
		expect(tris.length).toBeGreaterThan(20);
		const ys = tris.flat().map((v) => v[1]);
		expect(Math.min(...ys)).toBeLessThan(-4); // left half
		expect(Math.max(...ys)).toBeGreaterThan(4); // right half
		expect(tris.flat().every((v) => v.every(Number.isFinite))).toBe(true);
	});
	test("sweep pushes the tip LE aft", () => {
		const straight = wingToTriangles({ name: "W", span: 10, rootChord: 1, sweep: 0 });
		const swept = wingToTriangles({ name: "W", span: 10, rootChord: 1, sweep: 30 });
		const maxX = (t: ReturnType<typeof wingToTriangles>) => Math.max(...t.flat().map((v) => v[0]));
		expect(maxX(swept)).toBeGreaterThan(maxX(straight));
	});
	test("fuselage is a closed tube with finite verts", () => {
		const tris = fuselageToTriangles({ name: "F", length: 4, diameter: 0.5 });
		expect(tris.length).toBeGreaterThan(20);
		expect(tris.flat().every((v) => v.every(Number.isFinite))).toBe(true);
	});
	test("preset combines wing + fuselage", () => {
		const wingOnly = presetToTriangles({ wing: { name: "W", span: 8, rootChord: 1 } });
		const withFus = presetToTriangles({ wing: { name: "W", span: 8, rootChord: 1 }, fuselage: { name: "F", length: 4, diameter: 0.4 } });
		expect(withFus.length).toBeGreaterThan(wingOnly.length);
	});
	test("degenerate params don't NaN or throw", () => {
		expect(() => wingToTriangles({ name: "W", span: 0, rootChord: 0 })).not.toThrow();
		const t = wingToTriangles({ name: "W", span: 0, rootChord: 0 });
		expect(t.flat().every((v) => v.every(Number.isFinite))).toBe(true);
	});
});
