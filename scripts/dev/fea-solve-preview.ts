/**
 * FEA solve preview — exercises the SHIPPED path: solveCalculix() runs ccx on an
 * OpenVSP FEA mesh `.inp`, buildResultMesh() colours the result, rasterizeScene()
 * renders it. Dumps a von Mises stress plot + a deformed-displacement plot —
 * the in-terminal equivalent of a CalculiX/ParaView result view.
 * Run:  bun run scripts/dev/fea-solve-preview.ts [struct_0.inp]
 * View: kitten icat scripts/e2e/out/fea-stress.png
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	buildResultMesh,
	solveCalculix,
} from "../../src/integrations/openvsp/fea-solve";
import { computeBounds } from "../../src/visualization/gpu-renderer";
import { rasterizeScene } from "../../src/visualization/mesh-raster";
import { encodePng } from "../../src/visualization/png-encoder";

const inp = process.argv[2] ?? join(tmpdir(), "aerotui-vsp-fea", "struct_0.inp");
const r = await solveCalculix(inp, { load: 2000 });
if (!r.success) {
	console.error(`solve failed: ${r.error}`);
	process.exit(1);
}
console.log(
	`solved: ${r.nodes} nodes · ${r.elements} elements · ` +
		`σ_vm max ${(r.maxVonMises! / 1e6).toFixed(2)} MPa · δ max ${(r.maxDisp! * 1000).toFixed(1)} mm`,
);

const views = [
	["fea-stress", "vonMises", 0],
	["fea-deformed", "displacement", 1],
] as const;
for (const [name, field, deformFlag] of views) {
	const probe = buildResultMesh(r.model!, r.results!, field);
	const radius = computeBounds(probe.mesh.positions).radius;
	const scale = deformFlag ? (0.18 * radius) / Math.max(1e-9, r.maxDisp!) : 0;
	const rm = buildResultMesh(r.model!, r.results!, field, { deformScale: scale });
	const data = rasterizeScene([{ positions: rm.mesh.positions, scalars: rm.mesh.scalars }], {
		width: 760,
		height: 380,
		yaw: 0,
		pitch: -1.45,
		fitBounds: computeBounds(rm.mesh.positions),
		supersample: 2,
	});
	await Bun.write(`scripts/e2e/out/${name}.png`, encodePng(data, 760, 380));
	console.log(`wrote scripts/e2e/out/${name}.png`);
}
