/**
 * OpenFOAM surface-VTK parser tests — parseSurfaceVtk turns a legacy-ASCII VTK
 * polydata patch (as foamToVTK writes) into a GPU-renderable, scalar-coloured
 * triangle mesh for the in-terminal pressure-field view.
 */
import { describe, expect, it } from "bun:test";
import { parseSurfaceVtk } from "../../integrations/openfoam/service";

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
