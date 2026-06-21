/**
 * CFD vector-glyph preview — exercises the SHIPPED path: extractVolumeField (the
 * pressure contour) + extractVelocityGlyphs (the arrows), each GPU-rendered with a
 * SHARED camera (fitBounds), the glyph layer transparent, then alpha-composited
 * (standing in for kitty's z-index compositing). Proves glyph geometry + alignment.
 * Run:  bun run scripts/dev/cfd-glyph-preview.ts [caseDir]
 * View: kitten icat scripts/e2e/out/cfd-glyphs.png
 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
	extractVelocityGlyphs,
	extractVolumeField,
} from "../../src/integrations/openfoam/service";
import { computeBounds, isGPUAvailable, renderMeshGPU } from "../../src/visualization/gpu-renderer";
import { encodePng } from "../../src/visualization/png-encoder";

const caseDir =
	process.argv[2] ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");

if (!(await isGPUAvailable())) {
	console.error("No GPU device.");
	process.exit(1);
}

const field = await extractVolumeField(caseDir, "p");
const glyphs = await extractVelocityGlyphs(caseDir);
if (!field || !glyphs) {
	console.error("No field/glyphs — run a CFD solve first.");
	process.exit(1);
}
console.log(
	`field: ${field.positions.length / 9} tris · glyphs: ${glyphs.positions.length / 9} tris, ` +
		`speed [${glyphs.range[0].toFixed(1)}, ${glyphs.range[1].toFixed(1)}] m/s`,
);

const W = 760;
const H = 380;
const yaw = 0;
const pitch = -1.5708;
const bounds = computeBounds(field.positions); // SHARED camera for both layers

const base = await renderMeshGPU(
	{ positions: field.positions, scalars: field.scalars },
	{ width: W, height: H, yaw, pitch, fitBounds: bounds },
);
// Glyphs solid white (length already encodes speed) so they read over the field.
const over = await renderMeshGPU(
	{ positions: glyphs.positions },
	{ width: W, height: H, yaw, pitch, fitBounds: bounds, color: [0.95, 0.97, 1], transparent: true },
);

// Alpha-composite the glyph layer over the field (kitty does this by z-index).
const out = new Uint8Array(W * H * 4);
for (let i = 0; i < out.length; i += 4) {
	const a = over.data[i + 3] / 255;
	for (let k = 0; k < 3; k++) out[i + k] = Math.round(over.data[i + k] * a + base.data[i + k] * (1 - a));
	out[i + 3] = 255;
}
await Bun.write("scripts/e2e/out/cfd-glyphs.png", encodePng(out, W, H));
console.log("wrote scripts/e2e/out/cfd-glyphs.png");
