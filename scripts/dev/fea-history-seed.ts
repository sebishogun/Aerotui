/**
 * Seed the FEA run-history store with real, meaningful runs — so the history
 * overlay can be verified off-screen WITHOUT a live OpenVSP session. Solves a
 * cached CalculiX mesh, renders span-horizontal thumbnails (grid + axes, exactly
 * as the workbench does), and writes runs.json + thumbs/<id>.png under
 * AEROTUI_HOME (set it to a temp dir before running).
 *
 * Run:  AEROTUI_HOME=/tmp/aerotui-feahist bun run scripts/dev/fea-history-seed.ts
 */
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type FeaRun,
	feaThumbsDir,
	saveFeaRun,
} from "../../src/core/fea-history";
import {
	buildResultMesh,
	FEA_MATERIALS,
	safetyFactor,
	solveCalculix,
} from "../../src/integrations/openvsp/fea-solve";
import { orientSpanHorizontal } from "../../src/visualization/fea-preview";
import { computeBounds } from "../../src/visualization/gpu-renderer";
import { rasterizeScene } from "../../src/visualization/mesh-raster";
import { encodePng } from "../../src/visualization/png-encoder";
import { buildFeaGrid } from "../../src/visualization/scene-grid";

const inp = join(tmpdir(), "aerotui-vsp-fea", "struct_0.inp");
const solve = await solveCalculix(inp, { load: 2000 });
if (!solve.success || !solve.model || !solve.results) {
	console.error(`solve failed: ${solve.error}`);
	process.exit(1);
}
solve.material = FEA_MATERIALS[0];

function thumb(field: "vonMises" | "displacement"): Uint8Array {
	const rm = buildResultMesh(solve.model!, solve.results!, field);
	const positions = orientSpanHorizontal(rm.mesh.positions);
	const bounds = computeBounds(positions);
	const g = buildFeaGrid(bounds);
	const rgba = rasterizeScene([{ positions, scalars: rm.mesh.scalars }], {
		width: 1280,
		height: 720,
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
	return encodePng(rgba, 1280, 720);
}

mkdirSync(feaThumbsDir(), { recursive: true });
const sf = safetyFactor(solve);
const base = 1_722_000_000_000; // fixed seed timestamps (Date.now() unavailable? it's fine here)
const runs: FeaRun[] = [
	{
		id: `${base + 3000}`,
		savedAt: base + 3000,
		kind: "wizard",
		geomName: "WingGeom",
		structName: "Struct 1",
		parts: [
			{ type: "rib", isSkin: false, relLocation: 0.25 },
			{ type: "rib", isSkin: false, relLocation: 0.5 },
			{ type: "rib", isSkin: false, relLocation: 0.75 },
			{ type: "spar", isSkin: false, relLocation: 0.3 },
			{ type: "slice", isSkin: true, relLocation: null },
		],
		material: FEA_MATERIALS[0].name,
		weightKg: 120,
		loadFactor: 2.5,
		distribution: "elliptical",
		designLoadN: 120 * 9.81 * 2.5,
		nodes: solve.nodes,
		elements: solve.elements,
		maxVonMisesMPa: solve.maxVonMises! / 1e6,
		maxDispMm: solve.maxDisp! * 1000,
		safetyFactor: sf,
		pass: true,
		thumb: `${base + 3000}.png`,
	},
	{
		id: `${base + 2000}`,
		savedAt: base + 2000,
		kind: "solve",
		geomName: "WingGeom",
		structName: "Struct 1",
		parts: [
			{ type: "rib", isSkin: false, relLocation: 0.5 },
			{ type: "spar", isSkin: false, relLocation: 0.3 },
			{ type: "slice", isSkin: true, relLocation: null },
		],
		material: FEA_MATERIALS[2].name,
		weightKg: 120,
		loadFactor: 2.5,
		distribution: "uniform",
		designLoadN: 120 * 9.81 * 2.5,
		nodes: solve.nodes,
		elements: solve.elements,
		maxVonMisesMPa: solve.maxVonMises! / 1e6,
		maxDispMm: solve.maxDisp! * 1000,
		safetyFactor: sf,
		thumb: `${base + 2000}.png`,
	},
	{
		id: `${base + 1000}`,
		savedAt: base + 1000,
		kind: "mesh",
		geomName: "WingGeom",
		structName: "Struct 1",
		parts: [{ type: "slice", isSkin: true, relLocation: null }],
		nodes: solve.nodes,
		elements: solve.elements,
		thumb: `${base + 1000}.png`,
	},
];

await Bun.write(join(feaThumbsDir(), runs[0].thumb!), thumb("vonMises"));
await Bun.write(join(feaThumbsDir(), runs[1].thumb!), thumb("vonMises"));
await Bun.write(join(feaThumbsDir(), runs[2].thumb!), thumb("displacement"));
for (const r of [...runs].reverse()) saveFeaRun(r); // oldest first → newest ends on top

console.log(`seeded ${runs.length} runs into ${feaThumbsDir()}`);
console.log(`σ_vm ${(solve.maxVonMises! / 1e6).toFixed(2)} MPa · SF ${sf?.toFixed(1)}`);
