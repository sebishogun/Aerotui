/**
 * Headless PNG dump of the VSP 3D wireframe (the same demo wing the VSP tab shows
 * under `w`), at a few angles — no TUI, no OpenVSP, no Hyprland harness.
 * Run: bun run scripts/dev/wireframe-png-dump.ts
 * View (kitty): kitten icat scripts/e2e/out/wing-default.png
 */
import { renderWireframeToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { encodePng } from "../../src/visualization/png-encoder";
import type { Triangle } from "../../src/visualization/stl-wireframe";

// Same swept, tapered demo wing as VSPTab's DEMO_WING.
const t = 0.12;
const v: [number, number, number][] = [
	[0, 0, 0], [1, 0, 0], [1, 0, t], [0, 0, t],
	[0.8, 3, 0], [1.3, 3, 0], [1.3, 3, t], [0.8, 3, t],
];
const faces = [
	[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
	[0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
	[1, 2, 6], [1, 6, 5], [0, 3, 7], [0, 7, 4],
];
const DEMO_WING: Triangle[] = faces.map((f) => [v[f[0]], v[f[1]], v[f[2]]] as Triangle);

const angles = [
	{ name: "wing-default", yaw: 0.7, pitch: 0.45 }, // the TUI's default view
	{ name: "wing-side", yaw: 1.4, pitch: 0.2 },
	{ name: "wing-top", yaw: 0.25, pitch: 1.05 },
];

for (const a of angles) {
	const buf = renderWireframeToBuffer(DEMO_WING, {
		width: 800,
		height: 400,
		yaw: a.yaw,
		pitch: a.pitch,
		color: "#00d0ff",
		backgroundColor: "#0b0e14",
		lineWidth: 2,
	});
	const png = encodePng(buf.data, buf.width, buf.height);
	const out = `scripts/e2e/out/${a.name}.png`;
	await Bun.write(out, png);
	console.log(`wrote ${out}  (${buf.width}x${buf.height}, ${png.length} bytes)`);
}
