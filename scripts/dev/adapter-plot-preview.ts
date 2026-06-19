#!/usr/bin/env bun
// End-to-end preview of the real-data adapters: a REAL NeuralFoil polar (pure TS)
// for NACA 2412 at two Reynolds numbers, mapped through the plot adapters into
// CL-alpha / drag / CM-alpha / L/D-alpha plots. No TUI/harness.
import { getAnalysisService } from "../../src/analysis";
import { generateNACA4 } from "../../src/core/airfoil";
import { renderPlotToBuffer } from "../../src/visualization/kitty-airfoil-renderer";
import { polarSpecs } from "../../src/visualization/plot-adapters";

function dump(buf: { data: Uint8ClampedArray }, w: number, h: number, name: string): void {
	const rgb = new Uint8Array(w * h * 3);
	for (let i = 0, j = 0; i < buf.data.length; i += 4, j += 3) {
		rgb[j] = buf.data[i];
		rgb[j + 1] = buf.data[i + 1];
		rgb[j + 2] = buf.data[i + 2];
	}
	Bun.write(`scripts/e2e/out/${name}.ppm`, new Blob([`P6\n${w} ${h}\n255\n`, rgb]));
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}.ppm`, "-resize", `${Math.round(w * 0.6)}x${Math.round(h * 0.6)}`, `scripts/e2e/out/${name}-real.ppm`]);
	Bun.spawnSync(["magick", `scripts/e2e/out/${name}-real.ppm`, "-filter", "point", "-resize", "230%", `scripts/e2e/out/${name}.png`]);
}

const W = 600;
const H = 520;
const svc = getAnalysisService();
const af = generateNACA4("2412");
const range = { start: -6, end: 16, step: 0.5 };
const p1 = await svc.generatePolar(af, range, 1e6);
const p2 = await svc.generatePolar(af, range, 3e6);
console.log(`real polars: ${p1.points.length} pts @1M (${p1.source}), ${p2.points.length} pts @3M`);

const names: string[] = [];
for (const spec of polarSpecs([p1, p2])) {
	const buf = renderPlotToBuffer(spec.series, { width: W, height: H, ...spec.opts });
	const name = `adapter-${spec.id}`;
	dump(buf, W, H, name);
	names.push(`scripts/e2e/out/${name}.png`);
}
// 2x2 contact sheet.
Bun.spawnSync(["magick", "montage", ...names, "-tile", "2x2", "-geometry", "+6+6", "-background", "#05050f", "scripts/e2e/out/adapter-grid.png"]);
console.log("wrote adapter-grid.png");
