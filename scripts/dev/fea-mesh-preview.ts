/**
 * FEA mesh preview — exercises the SHIPPED in-terminal path: loadFeaMesh() parses
 * the OpenVSP FEA STL into a GpuMesh, rasterizeScene() (the same CPU rasteriser
 * KittySceneImage paints with) renders it, dump a PNG. Proves the FEM-mesh view
 * end-to-end without a terminal.
 * Run:  bun run scripts/dev/fea-mesh-preview.ts [struct_0.stl]
 * View: kitten icat scripts/e2e/out/fea-mesh.png
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FEA_MESH_COLOR, loadFeaMesh } from "../../src/visualization/fea-mesh";
import { rasterizeScene } from "../../src/visualization/mesh-raster";
import { encodePng } from "../../src/visualization/png-encoder";

const stl = process.argv[2] ?? join(tmpdir(), "aerotui-vsp-fea", "struct_0.stl");
const geo = loadFeaMesh(stl);
if (!geo) {
	console.error(`No FEA mesh at ${stl} (run computeMesh first).`);
	process.exit(1);
}
console.log(
	`fea mesh: ${geo.triangles} tris, radius=${geo.bounds.radius.toFixed(2)}`,
);

const views: [string, number, number][] = [
	["fea-mesh", 0.6, -0.5],
	["fea-mesh-top", 0, -1.4],
];
for (const [name, yaw, pitch] of views) {
	const data = rasterizeScene(
		[{ positions: geo.mesh.positions, color: FEA_MESH_COLOR, shade: true }],
		{
			width: 760,
			height: 380,
			yaw,
			pitch,
			fitBounds: geo.bounds,
			background: [0.039, 0.039, 0.102],
			supersample: 2,
		},
	);
	await Bun.write(`scripts/e2e/out/${name}.png`, encodePng(data, 760, 380));
	console.log(`wrote scripts/e2e/out/${name}.png`);
}
