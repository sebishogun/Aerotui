import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	inspectOpenFOAMVtk,
	inspectOpenFOAMFieldArtifacts,
	discoverOwnedFieldArtifacts,
} from "../../../integrations/cfd/openfoam/field-artifacts";
import { createCfdRequest } from "../../../integrations/cfd/types";

const surface = `# vtk DataFile Version 2.0
wall
ASCII
DATASET POLYDATA
POINTS 4 float
0 0 0 1 0 0 1 1 0 0 1 0
POLYGONS 1 5
4 0 1 2 3
POINT_DATA 4
FIELD attributes 2
p 1 4 float
1 2 3 4
U 3 4 float
0 0 0 1 0 0 1 1 0 0 1 0
`;
const volume = `# vtk DataFile Version 2.0
volume
ASCII
DATASET UNSTRUCTURED_GRID
POINTS 4 float
0 0 0 1 0 0 0 1 0 0 0 1
CELLS 1 5
4 0 1 2 3
CELL_TYPES 1
10
CELL_DATA 1
FIELD attributes 1
cellID 1 1 int
0
POINT_DATA 4
FIELD attributes 2
p 1 4 float
1 2 3 4
U 3 4 float
0 0 0 1 0 0 1 1 0 0 1 0
`;

describe("owned final-time field output", () => {
	test("finite surface and volume pressure/velocity fields are readable", () => {
		expect(inspectOpenFOAMVtk(surface, "surface")).toEqual({ points: 4, elements: 1 });
		expect(inspectOpenFOAMVtk(volume, "volume")).toEqual({ points: 4, elements: 1 });
	});
	test("OpenCFD output carries the selected time independently of its filename", () => {
		const metadata = "FIELD FieldData 1\nTimeValue 1 1 double\n1\n";
		const withTime = volume.replace("POINTS", metadata + "POINTS");
		expect(inspectOpenFOAMVtk(withTime, "volume", 1)).toEqual({ points: 4, elements: 1 });
		expect(() => inspectOpenFOAMVtk(withTime, "volume", 2)).toThrow();
		expect(() => inspectOpenFOAMVtk(volume, "volume", 1)).toThrow();
	});
	for (const [label, text] of [
		["non-VTK", "volume vtk"],
		["binary", volume.replace("ASCII", "BINARY")],
		["unbounded point count", volume.replace("POINTS 4", "POINTS 999999999999")],
		["missing velocity", volume.replace("U 3 4", "wrong 3 4")],
		["invalid velocity", volume.replace("U 3 4", "U 1 4")],
		["wrong field count", volume.replace("p 1 4", "p 1 3")],
		["missing point data", volume.slice(0, volume.indexOf("POINT_DATA"))],
		["truncated numeric data", volume.slice(0, -4)],
		["nonfinite pressure", volume.replace("1 2 3 4\nU", "NaN 2 3 4\nU")],
		["overflow", volume.replace("1 2 3 4\nU", "1e999 2 3 4\nU")],
		["partial numeric token", volume.replace("1 2 3 4\nU", "1nope 2 3 4\nU")],
		["out of range connectivity", volume.replace("4 0 1 2 3", "4 0 1 2 4")],
		["duplicate cell vertex", volume.replace("4 0 1 2 3", "4 0 1 2 2")],
		["wrong connectivity length", volume.replace("CELLS 1 5", "CELLS 1 6")],
		["wrong cell type", volume.replace("CELL_TYPES 1\n10", "CELL_TYPES 1\n12")],
		["duplicate point data", volume + volume.slice(volume.indexOf("POINT_DATA"))],
	] as const)
		test(`rejects ${label}`, () => {
			expect(() => inspectOpenFOAMVtk(text, "volume")).toThrow();
		});

	for (const family of ["foundation", "opencfd"] as const)
		for (const mode of ["valid", "wrong-time", "duplicate", "symlink", "malformed"] as const)
			test(`artifact discovery and reading: ${family}/${mode}`, async () => {
				const root = await mkdtemp(join(tmpdir(), "aerotui-vtk-proof-"));
				try {
					const index = family === "opencfd" ? 0 : 1;
					const withTime = (text: string): string =>
						family === "foundation"
							? text
							: text.replace(
									"POINTS",
									`FIELD FieldData 1\nTimeValue 1 1 double\n${mode === "wrong-time" ? 2 : 1}\nPOINTS`,
								);
					const vtk = join(root, "VTK"),
						wall = join(vtk, "airfoil-wall");
					await mkdir(wall, { recursive: true });
					await writeFile(join(wall, `airfoil-wall_${index}.vtk`), withTime(surface));
					await writeFile(
						join(vtk, `case_${mode === "wrong-time" && family === "foundation" ? 0 : index}.vtk`),
						mode === "malformed" ? "volume vtk" : withTime(volume),
					);
					if (mode === "duplicate") await writeFile(join(vtk, `other_${index}.vtk`), withTime(volume));
					if (mode === "symlink") {
						await rm(join(vtk, `case_${index}.vtk`));
						await symlink(join(wall, `airfoil-wall_${index}.vtk`), join(vtk, `case_${index}.vtk`));
					}
					const request = createCfdRequest({
						geometry: {
							name: "fixture",
							x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
							y: [0, 0.03, 0.05, 0.04, 0, -0.04, -0.05, -0.03, 0],
						},
						alpha: 0,
						reynolds: 1e6,
						mach: 0.05,
						iterations: 1,
						preset: "low-speed-steady",
						mesh: "coarse",
						backend: "openfoam",
						fieldExport: { surface: true, volume: true, fields: ["p", "U"] },
					});
					const operation = async () =>
						inspectOpenFOAMFieldArtifacts(
							await discoverOwnedFieldArtifacts(root, request, family),
							1,
							undefined,
							family,
						);
					if (mode === "valid")
						expect(await operation()).toMatchObject({
							iteration: 1,
							surfacePoints: 4,
							volumePoints: 4,
							fields: ["p", "U"],
						});
					else await expect(operation()).rejects.toThrow();
				} finally {
					await rm(root, { recursive: true, force: true });
				}
			});
});
