#!/usr/bin/env bun
// Standalone preview of boundary-layer plots (Cf and H vs x/c) via the shared
// renderPlotToBuffer — proves the plotter handles BL shapes (transition jumps,
// separation). No TUI/Hyprland harness.
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";

function dump(buf: { data: Uint8ClampedArray }, w: number, h: number, name: string): void {
	const rgb = new Uint8Array(w * h * 3);
	for (let i = 0, j = 0; i < buf.data.length; i += 4, j += 3) {
		rgb[j] = buf.data[i];
		rgb[j + 1] = buf.data[i + 1];
		rgb[j + 2] = buf.data[i + 2];
	}
	Bun.write(`scripts/e2e/out/${name}.ppm`, new Blob([`P6\n${w} ${h}\n255\n`, rgb]));
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}.ppm`, "-resize", `${Math.round(w * 0.6)}x${Math.round(h * 0.6)}`, `scripts/e2e/out/${name}-real.ppm`]);
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}-real.ppm`, "-filter", "point", "-resize", "240%", `scripts/e2e/out/${name}.png`]);
}

const W = 600;
const H = 520;
const xs: number[] = [];
for (let i = 0; i <= 120; i++) xs.push((1 - Math.cos((Math.PI * i) / 120)) / 2);

// Skin friction: laminar decay -> transition jump -> turbulent decay.
const cf = (x: number, xt: number): number =>
	x < xt ? 0.0042 * Math.exp(-x * 3) + 0.0007 : 0.0052 * Math.exp(-(x - xt) * 1.4) + 0.0014;
// Shape factor: ~2.6 laminar rising, drops to ~1.5 at transition, rises to TE.
const hShape = (x: number, xt: number): number =>
	x < xt ? 2.6 + x * 1.6 : 1.55 + (x - xt) * 2.4;

const cfBuf = renderPlotToBuffer(
	[
		{ x: xs, y: xs.map((x) => cf(x, 0.32)), color: "#00d0ff", label: "UP" },
		{ x: xs, y: xs.map((x) => cf(x, 0.55)), color: "#ff9030", label: "LO" },
	],
	{ width: W, height: H, xTitle: "x/c", yTitle: "C_F", legend: true },
);
dump(cfBuf, W, H, "bl-cf");

const hBuf = renderPlotToBuffer(
	[
		{ x: xs, y: xs.map((x) => hShape(x, 0.32)), color: "#00d0ff", label: "UP" },
		{ x: xs, y: xs.map((x) => hShape(x, 0.55)), color: "#ff9030", label: "LO" },
	],
	{ width: W, height: H, xTitle: "x/c", yTitle: "H", legend: true },
);
dump(hBuf, W, H, "bl-h");

console.log("wrote bl-cf.png + bl-h.png");
