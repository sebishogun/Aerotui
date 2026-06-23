/**
 * FEA mesh → renderable geometry — pure unit tests (no OpenVSP needed).
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	feaMeshFromStl,
	loadFeaMesh,
	trianglesToPositions,
} from "../../visualization/fea-mesh";
import type { Triangle } from "../../visualization/stl-wireframe";

const ASCII_TRI = `solid Skin_0
 facet normal 0 0 1
   outer loop
     vertex 0 0 0
     vertex 1 0 0
     vertex 0 1 0
   endloop
 endfacet
endsolid Skin_0
`;

/** Build a minimal binary STL with `n` identical unit triangles. */
function binaryStl(n: number): Uint8Array {
	const buf = new Uint8Array(84 + n * 50);
	const dv = new DataView(buf.buffer);
	// 80-byte header is intentionally non-"facet" so the parser picks binary.
	dv.setUint32(80, n, true);
	let o = 84;
	for (let i = 0; i < n; i++) {
		o += 12; // normal (zeros)
		const verts = [0, 0, 0, 1, 0, 0, 0, 1, 0];
		for (const v of verts) {
			dv.setFloat32(o, v, true);
			o += 4;
		}
		o += 2; // attribute byte count
	}
	return buf;
}

describe("trianglesToPositions", () => {
	test("flattens to 9 floats per triangle in vertex order", () => {
		const tris: Triangle[] = [
			[
				[1, 2, 3],
				[4, 5, 6],
				[7, 8, 9],
			],
		];
		const pos = trianglesToPositions(tris);
		expect(Array.from(pos)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
	});

	test("empty list → empty array", () => {
		expect(trianglesToPositions([]).length).toBe(0);
	});
});

describe("feaMeshFromStl", () => {
	test("parses ASCII STL into a GpuMesh with bounds", () => {
		const geo = feaMeshFromStl(new TextEncoder().encode(ASCII_TRI));
		expect(geo).not.toBeNull();
		expect(geo?.triangles).toBe(1);
		expect(geo?.mesh.positions.length).toBe(9);
		expect(geo?.bounds.radius).toBeGreaterThan(0);
	});

	test("parses binary STL and counts every facet", () => {
		const geo = feaMeshFromStl(binaryStl(5));
		expect(geo?.triangles).toBe(5);
		expect(geo?.mesh.positions.length).toBe(5 * 9);
	});

	test("returns null for a mesh with no facets", () => {
		expect(feaMeshFromStl(binaryStl(0))).toBeNull();
	});

	test("parses scientific notation with signed exponents (no NaN bounds)", () => {
		// OpenVSP exports coords like "1.234e-05"; a regex that drops the exponent
		// sign yields NaN vertices and NaN bounds.
		const sci = `solid S
 facet normal 0 0 1
   outer loop
     vertex -1.2345678e-05 2.0e+00 5.5e-01
     vertex 1.0e+00 -3.0e-02 0.0e+00
     vertex 0.0 1.0e+00 -4.0e-01
   endloop
 endfacet
endsolid S
`;
		const geo = feaMeshFromStl(new TextEncoder().encode(sci));
		expect(geo?.triangles).toBe(1);
		expect(Array.from(geo?.mesh.positions ?? []).some(Number.isNaN)).toBe(false);
		expect(Number.isNaN(geo?.bounds.radius ?? Number.NaN)).toBe(false);
	});
});

describe("loadFeaMesh", () => {
	test("loads from disk", () => {
		const dir = mkdtempSync(join(tmpdir(), "fea-mesh-test-"));
		try {
			const p = join(dir, "s.stl");
			writeFileSync(p, ASCII_TRI);
			const geo = loadFeaMesh(p);
			expect(geo?.triangles).toBe(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("missing file → null (caller shows a text fallback)", () => {
		expect(loadFeaMesh(join(tmpdir(), "definitely-not-here-xyz.stl"))).toBeNull();
	});

	test("empty file → null", () => {
		const dir = mkdtempSync(join(tmpdir(), "fea-mesh-test-"));
		try {
			const p = join(dir, "empty.stl");
			writeFileSync(p, "");
			expect(loadFeaMesh(p)).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
