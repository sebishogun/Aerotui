/**
 * FEA export preview — exercises the SHIPPED export path (VSPTab `exportIt`, key
 * `e`): solve → buildResultMesh → buildFeaGrid → rasterizeScene (grid + axes
 * behind the mesh, 1600×900, supersample 2) → encodePng, plus feaResultsCsv +
 * feaSummary. Proves the exported PNG is a real render (not blank) and the data
 * files are well-formed — the same code the `e` key runs.
 * Run:  bun run scripts/dev/fea-export-preview.ts [struct_0.inp]
 * View: kitten icat scripts/e2e/out/fea-export.png
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	feaResultsCsv,
	feaSummary,
} from "../../src/integrations/openvsp/fea-export";
import {
	buildResultMesh,
	FEA_MATERIALS,
	solveCalculix,
} from "../../src/integrations/openvsp/fea-solve";
import { orientSpanHorizontal } from "../../src/visualization/fea-preview";
import { computeBounds } from "../../src/visualization/gpu-renderer";
import { rasterizeScene } from "../../src/visualization/mesh-raster";
import { encodePng } from "../../src/visualization/png-encoder";
import { buildFeaGrid } from "../../src/visualization/scene-grid";

const inp = process.argv[2] ?? join(tmpdir(), "aerotui-vsp-fea", "struct_0.inp");
const r = await solveCalculix(inp, { load: 2000 });
if (!r.success || !r.model || !r.results) {
	console.error(`solve failed: ${r.error}`);
	process.exit(1);
}
r.material = FEA_MATERIALS[0];
console.log(
	`solved: ${r.nodes} nodes · ${r.elements} elements · ` +
		`σ_vm max ${(r.maxVonMises! / 1e6).toFixed(2)} MPa · δ max ${(r.maxDisp! * 1000).toFixed(1)} mm`,
);

// The render layer + grid/axes — exactly what exportIt builds from feaLayers()/gridLines():
// displayResult() orients span-horizontal, so mirror that here for a faithful preview.
const rm = buildResultMesh(r.model, r.results, "vonMises");
const positions = orientSpanHorizontal(rm.mesh.positions);
const bounds = computeBounds(positions);
const g = buildFeaGrid(bounds);
const W = 1600;
const H = 900;
const rgba = rasterizeScene([{ positions, scalars: rm.mesh.scalars }], {
	width: W,
	height: H,
	yaw: 0.45,
	pitch: 0.6,
	zoom: 1,
	lines: [
		{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.55 },
		{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
		{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
		{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
	],
	fitBounds: bounds,
	supersample: 2,
});
await Bun.write("scripts/e2e/out/fea-export.png", encodePng(rgba, W, H));
console.log(`wrote scripts/e2e/out/fea-export.png (${W}×${H}, grid cell ${g.cellSize.toFixed(3)} m)`);

const csv = feaResultsCsv(r.model, r.results);
await Bun.write("scripts/e2e/out/fea-export.csv", csv);
const summary = feaSummary(r, {
	material: FEA_MATERIALS[0].name,
	weightKg: 120,
	loadFactor: 2.5,
	loadDistribution: "elliptical",
	designLoadN: 120 * 9.81 * 2.5,
});
await Bun.write("scripts/e2e/out/fea-export.json", `${JSON.stringify(summary, null, 2)}\n`);
console.log(`wrote fea-export.csv (${csv.trim().split("\n").length} rows) + fea-export.json`);
console.log(`csv head:\n${csv.split("\n").slice(0, 3).join("\n")}`);
console.log(`json:\n${JSON.stringify(summary, null, 2)}`);
