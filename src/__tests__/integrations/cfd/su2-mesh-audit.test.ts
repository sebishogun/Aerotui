import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createAirfoil } from "../../../core/airfoil";
import { canonicalizeCfdGeometry } from "../../../integrations/cfd/geometry";
import { generateCGrid } from "../../../integrations/cfd/mesh/cgrid";
import { cgridTopology, writeCGridMsh } from "../../../integrations/cfd/mesh/cgrid-mesh";
import { auditSu2Mesh } from "../../../integrations/cfd/mesh/su2-mesh-audit";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";

/** Build a valid two-hexahedron orthogonal 3D SU2 mesh (exact 90° interior face). */
function buildTwoHexOrthogonalSu2(): string {
	// Two unit cubes side by side along x: [0,1]x[0,0.1]x[0,1] and [1,2]x[0,0.1]x[0,1]
	// Tests exact dot = 1.0 orthogonality (where unclamped acos can yield NaN in SU2 8.5.0 #340).
	const pts = [
		[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1],
		[0, 0.1, 0], [1, 0.1, 0], [1, 0.1, 1], [0, 0.1, 1],
		[2, 0, 0], [2, 0, 1], [2, 0.1, 0], [2, 0.1, 1],
	];
	const lines = [
		"NDIME= 3",
		"NELEM= 2",
		"12 4 5 6 7 0 1 2 3 0",
		"12 5 10 11 6 1 8 9 2 1",
		`NPOIN= ${pts.length}`,
		...pts.map((p, i) => `${p[0]} ${p[1]} ${p[2]} ${i}`),
		"NMARK= 4",
		"MARKER_TAG= farfield",
		"MARKER_ELEMS= 2",
		"9 0 3 7 4",
		"9 8 9 11 10",
		"MARKER_TAG= airfoil-wall",
		"MARKER_ELEMS= 2",
		"9 0 1 5 4",
		"9 1 8 10 5",
		"MARKER_TAG= front",
		"MARKER_ELEMS= 2",
		"9 0 1 2 3",
		"9 1 8 9 2",
		"MARKER_TAG= back",
		"MARKER_ELEMS= 2",
		"9 4 5 6 7",
		"9 5 10 11 6",
	];
	return `${lines.join("\n")}\n`;
}

describe("SU2 Mesh Topology, Marker & Clamped Orthogonality Auditor (#340)", () => {
	test("computes strictly finite 90-degree orthogonality on exact-orthogonal hexahedra (immune to acos roundoff NaN)", () => {
		const audit = auditSu2Mesh(buildTwoHexOrthogonalSu2());
		expect(audit.ndime).toBe(3);
		expect(audit.cellCount).toBe(2);
		expect(audit.nodeCount).toBe(12);
		expect(audit.interiorFaceCount).toBe(1);
		expect(audit.duplicateNodeElementCount).toBe(0);
		expect(audit.nonPositiveVolumeCount).toBe(0);
		expect(Number.isFinite(audit.minimumOrthogonalityAngleDeg)).toBe(true);
		expect(Number.isFinite(audit.maximumOrthogonalityAngleDeg)).toBe(true);
		expect(audit.minimumOrthogonalityAngleDeg).toBeCloseTo(90, 6);
		expect(audit.maximumNonOrthogonalityDeg).toBeCloseTo(0, 6);
		expect(audit.markerCounts).toEqual({
			farfield: 2,
			"airfoil-wall": 2,
			front: 2,
			back: 2,
		});
	});

	test("rejects missing required physical markers and duplicate-node hexahedra", () => {
		const missingMarker = buildTwoHexOrthogonalSu2().replace("MARKER_TAG= airfoil-wall", "MARKER_TAG= wrong");
		expect(() => auditSu2Mesh(missingMarker)).toThrow(/airfoil-wall/);

		const dupHex = buildTwoHexOrthogonalSu2().replace("12 4 5 6 7 0 1 2 3 0", "12 4 4 6 7 0 1 2 3 0");
		expect(() => auditSu2Mesh(dupHex)).toThrow(/duplicate vertex/);
	});

	test("audits real Gmsh-converted NACA 0012 structured C-grid .su2 mesh when gmsh is available", async () => {
		const probe = spawnSync("gmsh", ["--version"], { encoding: "utf8" });
		if (probe.status !== 0) return;

		const dir = await mkdtemp(join(tmpdir(), "aerotui-su2-audit-"));
		try {
			const af = createAirfoil("NACA 0012");
			const geom = canonicalizeCfdGeometry({
				name: af.name,
				x: af.coordinates!.x,
				y: af.coordinates!.y,
			});
			const spec = CFD_MESH_PARAMETERS.coarse;
			const topo = cgridTopology(generateCGrid(geom, spec));
			const mshPath = join(dir, "cgrid.msh");
			const su2Path = join(dir, "cgrid.su2");
			await writeFile(mshPath, writeCGridMsh(topo, 1.0, spec.span), "utf8");
			const conv = spawnSync("gmsh", [mshPath, "-save", "-format", "su2", "-o", su2Path, "-v", "2"], {
				encoding: "utf8",
			});
			expect(conv.status).toBe(0);

			const audit = auditSu2Mesh(await readFile(su2Path, "utf8"));
			expect(audit.ndime).toBe(3);
			expect(audit.cellCount).toBe(topo.cellCount);
			expect(audit.duplicateNodeElementCount).toBe(0);
			expect(audit.nonPositiveVolumeCount).toBe(0);
			expect(audit.markerCounts["airfoil-wall"]).toBe(topo.wallEdges.length >> 1);
			expect(audit.markerCounts.farfield).toBe(topo.farfieldEdges.length >> 1);
			expect(audit.markerCounts.front).toBe(topo.cellCount);
			expect(audit.markerCounts.back).toBe(topo.cellCount);
			expect(Number.isFinite(audit.minimumOrthogonalityAngleDeg)).toBe(true);
			expect(audit.maximumNonOrthogonalityDeg).toBeLessThan(30);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
