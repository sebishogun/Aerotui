/**
 * OpenFOAM surface-VTK parser tests — parseSurfaceVtk turns a legacy-ASCII VTK
 * polydata patch (as foamToVTK writes) into a GPU-renderable, scalar-coloured
 * triangle mesh for the in-terminal pressure-field view.
 */
import { describe, expect, it } from "bun:test";
import {
	listVtkFields,
	parseSurfaceVtk,
	parseVolumeField,
	parseVolumeRaw,
} from "../../integrations/openfoam/service";

// A minimal 4-point, 2-quad surface with a per-point pressure FIELD, in exactly
// the shape foamToVTK -ascii emits (POINTS / POLYGONS / POINT_DATA FIELD).
const VTK = `# vtk DataFile Version 2.0
aerofoil
ASCII
DATASET POLYDATA
POINTS 4 float
0 0 0
1 0 0
1 1 0
0 1 0
POLYGONS 2 10
4 0 1 2 3
4 0 2 3 1
POINT_DATA 4
FIELD attributes 1
p 1 4 float
100.0 200.0 300.0 400.0
`;

describe("parseSurfaceVtk", () => {
	it("triangulates polygons and attaches the named scalar", () => {
		const f = parseSurfaceVtk(VTK, "p");
		expect(f).not.toBeNull();
		if (!f) return;
		// Two quads → 2 triangles each = 4 tris = 36 position floats, 12 scalars.
		expect(f.positions.length).toBe(4 * 9);
		expect(f.scalars?.length).toBe(4 * 3);
		expect(f.field).toBe("p");
		expect(f.range[0]).toBeCloseTo(100, 5);
		expect(f.range[1]).toBeCloseTo(400, 5);
		// First triangle of the first quad is verts 0,1,2 → p = 100,200,300.
		expect(f.scalars?.[0]).toBeCloseTo(100, 5);
		expect(f.scalars?.[1]).toBeCloseTo(200, 5);
		expect(f.scalars?.[2]).toBeCloseTo(300, 5);
	});

	it("returns null when the geometry is missing", () => {
		expect(parseSurfaceVtk("not a vtk file", "p")).toBeNull();
	});

	it("omits scalars when the requested field is absent", () => {
		const f = parseSurfaceVtk(VTK, "U");
		expect(f).not.toBeNull();
		if (!f) return;
		expect(f.scalars).toBeUndefined();
		expect(f.range).toEqual([0, 1]);
	});
});

// Two hexahedra (one layer thick in span y): one inside the near-field, one beyond
// x=1.4. The constant-y (max-y) face is the x-z flow-plane quad; the scalar is
// mirrored across both span stations as a real 2D-extruded case has it. Only the
// in-field cell survives the near-field clip.
const VOL = `# vtk DataFile Version 2.0
run
ASCII
DATASET UNSTRUCTURED_GRID
POINTS 16 float
0 0 0   0.5 0 0   0.5 0 0.5   0 0 0.5
0 0.1 0  0.5 0.1 0  0.5 0.1 0.5  0 0.1 0.5
2 0 0   2.5 0 0   2.5 0 0.5   2 0 0.5
2 0.1 0  2.5 0.1 0  2.5 0.1 0.5  2 0.1 0.5
CELLS 2 18
8 0 1 2 3 4 5 6 7
8 8 9 10 11 12 13 14 15
CELL_TYPES 2
12
12
POINT_DATA 16
FIELD attributes 1
p 1 16 float
100 200 300 400 100 200 300 400
500 600 700 800 500 600 700 800
`;

describe("parseVolumeField", () => {
	it("front-faces hexes, clips to the near-field, colours by point scalar", () => {
		const f = parseVolumeField(VOL, "p");
		expect(f).not.toBeNull();
		if (!f) return;
		// Only the in-field cell's front face survives → 1 quad = 2 tris.
		expect(f.positions.length).toBe(2 * 9);
		expect(f.scalars?.length).toBe(2 * 3);
		// Its four vertices carry p = 100,200,300,400 → range over what's rendered.
		expect(f.range[0]).toBeCloseTo(100, 5);
		expect(f.range[1]).toBeCloseTo(400, 5);
	});

	it("respects a custom near-field box", () => {
		// Widen x to include the second cell (x up to 2.5) → both front faces = 4 tris.
		const f = parseVolumeField(VOL, "p", { xmin: -1, xmax: 3, zmin: -1, zmax: 1 });
		expect(f).not.toBeNull();
		if (!f) return;
		expect(f.positions.length).toBe(4 * 9);
		expect(f.range[1]).toBeCloseTo(800, 5);
	});

	it("returns null when no cell lies in the near-field", () => {
		const f = parseVolumeField(VOL, "p", { xmin: 10, xmax: 20, zmin: 10, zmax: 20 });
		expect(f).toBeNull();
	});
});

describe("listVtkFields", () => {
	it("lists scalar and vector point fields in declaration order", () => {
		const vtk = `DATASET UNSTRUCTURED_GRID
POINTS 2 float
0 0 0  1 0 0
POINT_DATA 2
FIELD attributes 3
p 1 2 float
100 200
U 3 2 float
1 2 3 4 5 6
Ma 1 2 float
0.1 0.2
`;
		expect(listVtkFields(vtk)).toEqual(["p", "U", "Ma"]);
	});

	it("returns empty for a VTK with no point fields", () => {
		expect(listVtkFields("POINTS 1 float\n0 0 0\n")).toEqual([]);
	});
});

describe("parseVolumeRaw all-fields mode (parse cache)", () => {
	// One hex (8 verts) + a 2-field POINT_DATA (scalar p, vector U).
	const VTK = `DATASET UNSTRUCTURED_GRID
POINTS 8 float
0 0 0  1 0 0  1 0 1  0 0 1
0 0.1 0  1 0.1 0  1 0.1 1  0 0.1 1
CELLS 1 9
8 0 1 2 3 4 5 6 7
CELL_TYPES 1
12
POINT_DATA 8
FIELD attributes 2
p 1 8 float
10 20 30 40 50 60 70 80
U 3 8 float
1 0 0  2 0 0  3 0 0  4 0 0  5 0 0  6 0 0  7 0 0  8 0 0
`;

	it("parses every field in one pass — scalars and vectors", () => {
		const raw = parseVolumeRaw(VTK, { all: true });
		expect(raw).not.toBeNull();
		if (!raw) return;
		expect(Object.keys(raw.scalars)).toEqual(["p"]);
		expect(Object.keys(raw.vectors)).toEqual(["U"]);
		expect(raw.scalars.p.length).toBe(8);
		expect(raw.vectors.U.length).toBe(8 * 3);
		expect(raw.scalars.p[4]).toBeCloseTo(50, 5);
		expect(raw.vectors.U[15]).toBeCloseTo(6, 5); // 6th vertex U.x
	});

	it("colours a contour by a vector field's magnitude", () => {
		// U.x runs 1..8; the max-y face (verts 4–7) carries 5,6,7,8 → mag range.
		const sf = parseVolumeField(VTK, "U", { xmin: -1, xmax: 2, zmin: -1, zmax: 2 });
		expect(sf).not.toBeNull();
		if (!sf) return;
		expect(sf.range[0]).toBeCloseTo(5, 5);
		expect(sf.range[1]).toBeCloseTo(8, 5);
	});
});
