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

	test("vertical fin: span runs UP (+z), single side, not mirrored in y", () => {
		const fin = wingToTriangles({ name: "V", span: 2, rootChord: 0.6, vertical: true });
		const zs = fin.flat().map((v) => v[2]);
		const ys = fin.flat().map((v) => v[1]);
		expect(Math.max(...zs)).toBeGreaterThan(0.9); // fin reaches up ~halfSpan
		expect(Math.min(...zs)).toBeGreaterThanOrEqual(-0.1); // not below the root
		// A horizontal wing would span ±y to ±1; a fin's y stays near the thickness.
		expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.3);
	});

	test("xLoc / zLoc translate the surface origin", () => {
		const base = wingToTriangles({ name: "H", span: 3, rootChord: 0.5 });
		const moved = wingToTriangles({ name: "H", span: 3, rootChord: 0.5, xLoc: 4, zLoc: 0.5 });
		const minX = (t: ReturnType<typeof wingToTriangles>) => Math.min(...t.flat().map((v) => v[0]));
		const minZ = (t: ReturnType<typeof wingToTriangles>) => Math.min(...t.flat().map((v) => v[2]));
		expect(minX(moved) - minX(base)).toBeCloseTo(4, 5);
		expect(minZ(moved) - minZ(base)).toBeCloseTo(0.5, 5);
	});

	test("preset renders horizontal + vertical tails", () => {
		const wingOnly = presetToTriangles({ wing: { name: "W", span: 8, rootChord: 1 } });
		const withTails = presetToTriangles({
			wing: { name: "W", span: 8, rootChord: 1 },
			hTail: { name: "H", span: 3, rootChord: 0.5, xLoc: 4 },
			vTail: { name: "V", span: 1, rootChord: 0.5, vertical: true, xLoc: 4 },
		});
		expect(withTails.length).toBeGreaterThan(wingOnly.length);
		// The vertical fin (span 1 → reaches z≈0.5) lifts the max z well above the
		// flat wing (max z ≈ half its ~10% thickness).
		const maxZ = (t: ReturnType<typeof presetToTriangles>) => Math.max(...t.flat().map((v) => v[2]));
		expect(maxZ(withTails)).toBeGreaterThan(maxZ(wingOnly) + 0.3);
	});

	test("full aircraft (Aircraft Designer shape) composes all four parts", () => {
		// The Aircraft Designer / buildAircraft default: wing + fuselage + H/V tails.
		const wing = { name: "Wing", span: 9, rootChord: 1.4, tipChord: 0.7, sweep: 3, dihedral: 4 };
		const wingT = presetToTriangles({ wing }).length;
		const fusT = fuselageToTriangles({ name: "F", length: 7, diameter: 1 }).length;
		const full = presetToTriangles({
			wing,
			fuselage: { name: "Fuselage", length: 7, diameter: 1 },
			hTail: { name: "HTail", span: 3, rootChord: 0.7, tipChord: 0.42, xLoc: 5.7 },
			vTail: { name: "VTail", span: 1.2, rootChord: 0.7, tipChord: 0.42, xLoc: 5.7, vertical: true },
		});
		// Nothing dropped: the composite carries the wing, the fuselage, AND both tails.
		expect(full.length).toBeGreaterThan(wingT + fusT);
		expect(full.every((tri) => tri.every((v) => v.every((n) => Number.isFinite(n))))).toBe(true);
	});
});
