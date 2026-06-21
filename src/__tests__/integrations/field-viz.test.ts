/**
 * Flow-field viz tests — the VelocitySampler (uniform-grid point locator over the
 * front faces) and buildGlyphs (grid-sampled in-plane arrows).
 */
import { describe, expect, it } from "bun:test";
import {
	VelocitySampler,
	buildGlyphs,
	buildStreamlines,
} from "../../integrations/openfoam/field-viz";
import type { NearField, VolumeRaw } from "../../integrations/openfoam/service";

// One unit quad in the x-z plane at y=0, uniform velocity U = (10, 0, 0).
const raw: VolumeRaw = {
	pts: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]),
	nP: 4,
	faces: new Int32Array([0, 1, 2, 3]),
	nFaces: 1,
	vectors: { U: new Float32Array([10, 0, 0, 10, 0, 0, 10, 0, 0, 10, 0, 0]) },
	scalars: {},
};
const near: NearField = { xmin: -0.5, xmax: 1.5, zmin: -0.5, zmax: 1.5 };

describe("VelocitySampler", () => {
	it("interpolates velocity inside the mesh and reports outside", () => {
		const s = new VelocitySampler(raw, raw.vectors.U, near, 16);
		const out = new Float32Array(3);
		expect(s.sample(0.5, 0.5, out)).toBe(true);
		expect(out[0]).toBeCloseTo(10, 4);
		expect(out[1]).toBeCloseTo(0, 4);
		expect(s.planeY).toBeCloseTo(0, 6);
		// Outside the near-field box → no sample.
		expect(s.sample(5, 5, out)).toBe(false);
	});
});

describe("buildGlyphs", () => {
	it("samples a grid of arrows over the field, coloured by speed", () => {
		const g = buildGlyphs(raw, "U", near, { density: 6 });
		expect(g).not.toBeNull();
		if (!g) return;
		expect(g.positions.length).toBeGreaterThan(0);
		expect(g.positions.length % 27).toBe(0); // whole arrows (3 tris each)
		// Uniform 10 m/s everywhere it samples.
		expect(g.range[0]).toBeCloseTo(10, 1);
		expect(g.range[1]).toBeCloseTo(10, 1);
		// Scalars are pre-normalised to 0..1 for the colourmap.
		for (const s of g.scalars) expect(s).toBeGreaterThanOrEqual(0);
	});

	it("returns null when the vector field is absent", () => {
		expect(buildGlyphs({ ...raw, vectors: {} }, "U", near)).toBeNull();
	});
});

describe("buildStreamlines", () => {
	// Near-field == the unit quad so the inlet rake seeds land in the mesh.
	const box: NearField = { xmin: 0, xmax: 1, zmin: 0, zmax: 1 };

	it("traces ribbons through the velocity field", () => {
		const sl = buildStreamlines(raw, "U", box, { seeds: 4 });
		expect(sl).not.toBeNull();
		if (!sl) return;
		expect(sl.positions.length).toBeGreaterThan(0);
		expect(sl.positions.length % 18).toBe(0); // whole ribbon segments (2 tris)
		// Uniform 10 m/s field → speed range collapses to ~10.
		expect(sl.range[0]).toBeCloseTo(10, 1);
		expect(sl.range[1]).toBeCloseTo(10, 1);
	});

	it("returns null without a velocity field", () => {
		expect(buildStreamlines({ ...raw, vectors: {} }, "U", box)).toBeNull();
	});
});
