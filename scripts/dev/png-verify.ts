#!/usr/bin/env bun
// Verify the PNG encoder: render a plot, encode, write, and let magick confirm
// it's a real, viewer-readable PNG.
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { encodePng } from "../../src/visualization/png-encoder";

const buf = renderPlotToBuffer(
	[{ x: [-5, 0, 5, 10, 15], y: [-0.4, 0.2, 0.8, 1.3, 1.6], color: "#00d0ff", label: "1M" }],
	{ width: 480, height: 360, xTitle: "alpha", yTitle: "C_L", zeroLineX: true, zeroLineY: true, legend: true },
);
const png = encodePng(buf.data, buf.width, buf.height);
await Bun.write("scripts/e2e/out/png-verify.png", png);
console.log(`wrote ${png.length} bytes (${buf.width}x${buf.height})`);
