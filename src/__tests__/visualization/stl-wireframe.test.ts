import { describe, expect, test } from "bun:test";
import { renderWireframeToBuffer } from "../../visualization/kitty-airfoil-renderer";
import {
	parseStl,
	renderWireframe,
	type Triangle,
} from "../../visualization/stl-wireframe";

const ASCII_TRI = `solid t
facet normal 0 0 1
 outer loop
  vertex 0 0 0
  vertex 1 0 0
  vertex 0 1 0
 endloop
endfacet
endsolid t`;

/** 12 triangles of a unit cube. */
function cubeTriangles(): Triangle[] {
	const v: Triangle[0][] = [
		[0, 0, 0],
		[1, 0, 0],
		[1, 1, 0],
		[0, 1, 0],
		[0, 0, 1],
		[1, 0, 1],
		[1, 1, 1],
		[0, 1, 1],
	];
	const faces = [
		[0, 1, 2],
		[0, 2, 3], // bottom
		[4, 5, 6],
		[4, 6, 7], // top
		[0, 1, 5],
		[0, 5, 4], // front
		[2, 3, 7],
		[2, 7, 6], // back
		[1, 2, 6],
		[1, 6, 5], // right
		[0, 3, 7],
		[0, 7, 4], // left
	];
	return faces.map((f) => [v[f[0]], v[f[1]], v[f[2]]] as Triangle);
}

describe("parseStl", () => {
	test("parses ASCII STL triangles + vertices", () => {
		const tris = parseStl(new TextEncoder().encode(ASCII_TRI));
		expect(tris).toHaveLength(1);
		expect(tris[0][1]).toEqual([1, 0, 0]);
		expect(tris[0][2]).toEqual([0, 1, 0]);
	});

	test("parses a binary STL triangle", () => {
		const buf = new Uint8Array(84 + 50);
		const view = new DataView(buf.buffer);
		view.setUint32(80, 1, true);
		const verts = [0, 0, 0, 1, 0, 0, 0, 1, 0];
		for (let i = 0; i < 9; i++) view.setFloat32(84 + 12 + i * 4, verts[i], true);
		const tris = parseStl(buf);
		expect(tris).toHaveLength(1);
		expect(tris[0][2]).toEqual([0, 1, 0]);
	});
});

describe("renderWireframe", () => {
	test("renders a cube to a braille canvas of exactly the requested size", () => {
		const out = renderWireframe(cubeTriangles(), { cols: 40, rows: 20 });
		const lines = out.split("\n");
		expect(lines).toHaveLength(20);
		expect(lines.every((l) => [...l].length === 40)).toBe(true);
		// Real edges set real braille dots (not an all-blank U+2800 canvas).
		expect(out.replace(/[⠀\n]/g, "").length).toBeGreaterThan(20);
	});

	test("empty mesh → empty string", () => {
		expect(renderWireframe([])).toBe("");
	});

	test("renderWireframeToBuffer draws anti-aliased edges into an RGBA buffer (kitty path)", () => {
		const buf = renderWireframeToBuffer(cubeTriangles(), { width: 200, height: 160 });
		expect(buf.width).toBe(200);
		expect(buf.height).toBe(160);
		let drawn = 0;
		for (let i = 0; i < buf.data.length; i += 4)
			if (buf.data[i] > 20 || buf.data[i + 1] > 20 || buf.data[i + 2] > 40) drawn++;
		expect(drawn).toBeGreaterThan(50); // the cube edges are visible over the dark bg
	});
});
