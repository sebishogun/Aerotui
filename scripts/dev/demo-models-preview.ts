/**
 * Demo aircraft preview — renders every student demo model with the SHADED GPU
 * rasteriser (the same painter the Create/Structures views use), on the reference
 * grid, so you can confirm the airframes are genuinely distinct (Cessna ≠ UAV ≠
 * airliner …). No OpenVSP needed — pure geometry.
 * Run:  bun run scripts/dev/demo-models-preview.ts
 * View: scripts/e2e/out/demo-<type>.png
 */
import { DEMO_MODELS } from "../../src/integrations/openvsp/demo-presets";
import { presetToTriangles } from "../../src/integrations/openvsp/param-geometry";
import type { Triangle } from "../../src/visualization/stl-wireframe";
import { computeBounds } from "../../src/visualization/gpu-renderer";
import { rasterizeScene } from "../../src/visualization/mesh-raster";
import { encodePng } from "../../src/visualization/png-encoder";
import { buildFeaGrid } from "../../src/visualization/scene-grid";
import { orientSpanHorizontal } from "../../src/visualization/fea-preview";

function trisToPositions(tris: Triangle[]): Float32Array {
	const out = new Float32Array(tris.length * 9);
	let k = 0;
	for (const t of tris) for (const v of t) for (const c of v) out[k++] = c;
	return out;
}

const W = 900;
const H = 560;
for (const demo of DEMO_MODELS) {
	const positions = orientSpanHorizontal(trisToPositions(presetToTriangles(demo.preset)));
	const bounds = computeBounds(positions);
	const g = buildFeaGrid(bounds);
	const rgba = rasterizeScene([{ positions, color: [0.62, 0.66, 0.72], shade: true }], {
		width: W,
		height: H,
		yaw: 0.6,
		pitch: 0.5,
		lines: [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
		],
		fitBounds: bounds,
		supersample: 2,
	});
	await Bun.write(`scripts/e2e/out/demo-${demo.type}.png`, encodePng(rgba, W, H));
	console.log(`${demo.type.padEnd(11)} span=${bounds.radius.toFixed(1)} → scripts/e2e/out/demo-${demo.type}.png`);
}
