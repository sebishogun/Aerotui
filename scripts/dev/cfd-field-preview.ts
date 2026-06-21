/**
 * CFD pressure-field preview — exercises the SHIPPED path: extractSurfaceField()
 * parses the OpenFOAM aerofoil patch VTK, renderMeshGPU() colour-maps it on the
 * GPU, dump a PNG. Proves the in-terminal "ParaView surface" view end-to-end.
 * Run:  bun run scripts/dev/cfd-field-preview.ts [caseDir]
 * View: kitten icat scripts/e2e/out/cfd-field.png
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { extractSurfaceField } from "../../src/integrations/openfoam/service";
import { isGPUAvailable, renderMeshGPU } from "../../src/visualization/gpu-renderer";
import { encodePng } from "../../src/visualization/png-encoder";

const caseDir =
	process.argv[2] ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");

const field = await extractSurfaceField(caseDir, "p");
if (!field) {
	console.error(`No surface field from ${caseDir} (run a CFD solve first).`);
	process.exit(1);
}
const tris = field.positions.length / 9;
console.log(
	`extracted: ${tris} tris, scalars:${!!field.scalars} ` +
		`p-range:[${field.range[0].toFixed(0)}, ${field.range[1].toFixed(0)}] Pa`,
);

if (!(await isGPUAvailable())) {
	console.error("No GPU device — WebGPU unavailable.");
	process.exit(1);
}
for (const [name, yaw, pitch] of [
	["cfd-field", 0.7, 0.45],
	["cfd-field-profile", 0.15, -1.35],
] as const) {
	const img = await renderMeshGPU(
		{ positions: field.positions, scalars: field.scalars },
		{ width: 700, height: 360, yaw, pitch },
	);
	await Bun.write(`scripts/e2e/out/${name}.png`, encodePng(img.data, img.width, img.height));
	console.log(`wrote scripts/e2e/out/${name}.png  (${img.width}x${img.height})`);
}
