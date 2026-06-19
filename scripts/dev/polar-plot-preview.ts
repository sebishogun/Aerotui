#!/usr/bin/env bun
// Standalone preview of standalone graph-paper plots (polar CL-α + drag polar)
// via the shared renderPlotToBuffer — no TUI/Hyprland harness. Proves the
// generic plotter handles plot types beyond the Cp overlay.
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";

function dump(buf: { data: Uint8ClampedArray }, w: number, h: number, name: string): void {
	const rgb = new Uint8Array(w * h * 3);
	for (let i = 0, j = 0; i < buf.data.length; i += 4, j += 3) {
		rgb[j] = buf.data[i];
		rgb[j + 1] = buf.data[i + 1];
		rgb[j + 2] = buf.data[i + 2];
	}
	const ppm = `P6\n${w} ${h}\n255\n`;
	Bun.write(`scripts/e2e/out/${name}.ppm`, new Blob([ppm, rgb]));
	// Smooth downscale to ~TUI display size, then point-zoom for inspection.
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}.ppm`, "-resize", `${Math.round(w * 0.6)}x${Math.round(h * 0.6)}`, `scripts/e2e/out/${name}-real.ppm`]);
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}-real.ppm`, "-filter", "point", "-resize", "240%", `scripts/e2e/out/${name}.png`]);
}

const W = 600;
const H = 520;

// CL-α with stall, two Reynolds numbers overlaid.
const clA = (a: number, stall: number): number => {
	const lin = 0.108 * (a + 2.1);
	return a <= stall ? lin : lin - 0.16 * (a - stall) ** 1.6;
};
const alphas: number[] = [];
for (let a = -6; a <= 18; a += 0.5) alphas.push(a);
const clAlphaBuf = renderPlotToBuffer(
	[
		{ x: alphas, y: alphas.map((a) => clA(a, 11)), color: "#00d0ff", label: "1M" },
		{ x: alphas, y: alphas.map((a) => clA(a, 13.5)), color: "#ff9030", label: "3M" },
	],
	{ width: W, height: H, xTitle: "alpha", yTitle: "C_L", zeroLineX: true, zeroLineY: true, legend: true },
);
dump(clAlphaBuf, W, H, "polar-cl-alpha");

// CL-CD drag polar.
const cd = (cl: number): number => 0.0065 + 0.011 * cl * cl + (cl > 1.1 ? 0.02 * (cl - 1.1) ** 2 : 0);
const cls: number[] = [];
for (let c = -0.3; c <= 1.5; c += 0.05) cls.push(c);
const dragBuf = renderPlotToBuffer(
	[{ x: cls.map(cd), y: cls, color: "#22dd77", label: "2412" }],
	{ width: W, height: H, xTitle: "C_d", yTitle: "C_L", zeroLineY: true, legend: true },
);
dump(dragBuf, W, H, "polar-drag");

console.log("wrote polar-cl-alpha.png + polar-drag.png");
