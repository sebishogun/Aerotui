#!/usr/bin/env bun
// Standalone preview of the on-airfoil Cp overlay — renders the pixel buffer to a
// PNG WITHOUT the TUI (no Hyprland harness, no workspace hijack). Verifies the
// graph-paper grid, axis values, legend and sub/superscript labels.
import { generateNACA4 } from "../../src/core/airfoil";
import { renderAirfoilToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import type { CpDistribution } from "../../src/core/types";

const af = generateNACA4("2412");

// Mock a plausible Cp: strong LE suction peak on the upper surface decaying aft,
// mild pressure on the lower surface. Cosine-clustered x for LE resolution.
const n = 80;
const x = Array.from({ length: n }, (_, i) => (1 - Math.cos((Math.PI * i) / (n - 1))) / 2);
const cpUpper = x.map((xx) => -3.1 * Math.exp(-xx * 5.5) + 0.45 - 0.25 * (1 - xx));
const cpLower = x.map((xx) => 0.95 * Math.exp(-xx * 4) - 0.12 - 0.1 * xx);
const cp: CpDistribution = { x, cpUpper, cpLower, alpha: 5, Re: 1e6 };

// Same geometry the TUI uses for a ~36x26 box at 1.5x supersample.
const width = 540;
const height = 780;
const buf = renderAirfoilToBuffer(af.coordinates, {
	width,
	height,
	lineColor: "#00ff88",
	chordColor: "#444444",
	backgroundColor: "#0a0a1a",
	lineWidth: 3,
	interpolationPoints: 1200,
	cp,
});

const W = (buf as unknown as { width: number }).width;
const H = (buf as unknown as { height: number }).height;
const rgb = new Uint8Array(W * H * 3);
for (let i = 0, j = 0; i < buf.data.length; i += 4, j += 3) {
	rgb[j] = buf.data[i];
	rgb[j + 1] = buf.data[i + 1];
	rgb[j + 2] = buf.data[i + 2];
}
const ppm = `P6\n${W} ${H}\n255\n`;
await Bun.write("scripts/e2e/out/cp-overlay.ppm", new Blob([ppm, rgb]));
// 3x upscale (nearest) so the small labels are inspectable in a screenshot.
const p = Bun.spawnSync([
	"magick",
	"scripts/e2e/out/cp-overlay.ppm",
	"-filter",
	"point",
	"-resize",
	"300%",
	"scripts/e2e/out/cp-overlay.png",
]);
console.log(p.success ? `wrote scripts/e2e/out/cp-overlay.png (${W}x${H} -> ${W * 3}x${H * 3})` : "magick failed");
