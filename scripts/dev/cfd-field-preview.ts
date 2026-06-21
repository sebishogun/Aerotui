/**
 * CFD pressure-field preview — exercises the SHIPPED path: extractSurfaceField()
 * parses the OpenFOAM aerofoil patch VTK, renderMeshGPU() colour-maps it on the
 * GPU, dump a PNG. Proves the in-terminal "ParaView surface" view end-to-end.
 * Run:  bun run scripts/dev/cfd-field-preview.ts [caseDir]
 * View: kitten icat scripts/e2e/out/cfd-field.png
 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
	extractSurfaceField,
	extractVolumeField,
} from "../../src/integrations/openfoam/service";
import { isGPUAvailable, renderMeshGPU } from "../../src/visualization/gpu-renderer";
import { encodePng } from "../../src/visualization/png-encoder";

const caseDir =
	process.argv[2] ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");

if (!(await isGPUAvailable())) {
	console.error("No GPU device — WebGPU unavailable.");
	process.exit(1);
}

// Surface pressure (the aerofoil patch) at the airfoil-profile angle.
const surface = await extractSurfaceField(caseDir, "p");
if (!surface) {
	console.error(`No surface field from ${caseDir} (run a CFD solve first).`);
	process.exit(1);
}
console.log(
	`surface: ${surface.positions.length / 9} tris, ` +
		`p-range:[${surface.range[0].toFixed(0)}, ${surface.range[1].toFixed(0)}] Pa`,
);

// Flow-plane field (the iconic ParaView contour) viewed down the span.
const volume = await extractVolumeField(caseDir, "p");
if (volume) {
	console.log(
		`volume: ${volume.positions.length / 9} tris, ` +
			`p-range:[${volume.range[0].toFixed(0)}, ${volume.range[1].toFixed(0)}] Pa`,
	);
}

type SurfaceLike = { positions: Float32Array; scalars?: Float32Array };
const views: [string, SurfaceLike, number, number][] = [
	["cfd-field-profile", surface, 0.15, -1.35],
	...(volume ? ([["cfd-volume", volume, 0, -1.5708]] as const) : []),
];
for (const [name, mesh, yaw, pitch] of views) {
	const img = await renderMeshGPU(
		{ positions: mesh.positions, scalars: mesh.scalars },
		{ width: 700, height: 360, yaw, pitch },
	);
	await Bun.write(`scripts/e2e/out/${name}.png`, encodePng(img.data, img.width, img.height));
	console.log(`wrote scripts/e2e/out/${name}.png  (${img.width}x${img.height})`);
}
