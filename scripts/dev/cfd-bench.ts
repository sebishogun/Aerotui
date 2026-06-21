/**
 * CFD viewer benchmark — measures the whole in-terminal pipeline explicitly:
 * VTK parse (byte-scanner), the parse cache, each extract (field / glyphs /
 * streamlines), and the CPU rasteriser at each supersampling level. Run a CFD
 * solve first (or :foam-load a case) so ~/.local/share/aerotui/openfoam/run exists.
 *
 * Run:  bun run scripts/dev/cfd-bench.ts [caseDir]
 *
 * NOTE: the GPU renderer (bun-webgpu) is NOT benchmarked here — calling
 * device.tick() to pump its async readback crashes bun on integrated AMD GPUs
 * (Strix Halo), so the viewer uses the CPU rasteriser. See task #51.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	extractStreamlines,
	extractVelocityGlyphs,
	extractVolumeField,
	parseVolumeRaw,
} from "../../src/integrations/openfoam/service";
import { computeBounds } from "../../src/visualization/gpu-renderer";
import { rasterizeScene } from "../../src/visualization/mesh-raster";

const caseDir = process.argv[2] ?? join(homedir(), ".local", "share", "aerotui", "openfoam", "run");
const vtk = join(caseDir, "VTK");

/** Median of `n` timed runs (ms), after one warmup. */
async function bench(fn: () => unknown | Promise<unknown>, n = 7): Promise<number> {
	await fn(); // warmup
	const ts: number[] = [];
	for (let i = 0; i < n; i++) {
		const t = performance.now();
		await fn();
		ts.push(performance.now() - t);
	}
	ts.sort((a, b) => a - b);
	return ts[ts.length >> 1];
}
const row = (label: string, ms: number, extra = "") =>
	console.log(`  ${label.padEnd(34)} ${ms.toFixed(1).padStart(7)} ms   ${extra}`);

// Locate the internal mesh VTK — node fs, so this is cross-platform (no bash/ls).
const ls = existsSync(vtk)
	? readdirSync(vtk)
			.filter((f) => f.endsWith(".vtk"))
			.map((f) => ({ p: join(vtk, f), m: statSync(join(vtk, f)).mtimeMs }))
			.sort((a, b) => b.m - a.m)[0]?.p
	: undefined;
if (!ls) {
	console.error(`No VTK in ${vtk} — run a CFD solve or :foam-load a case first.`);
	process.exit(1);
}
const mb = (statSync(ls).size / 1e6).toFixed(2);
const text = readFileSync(ls, "utf-8");

console.log(`\nCFD pipeline benchmark — ${ls} (${mb} MB)\n`);

console.log("PARSE & EXTRACT");
row("byte-scanner parse (all fields)", await bench(() => parseVolumeRaw(text, { vectors: ["U"], scalars: ["p"] })));
row("extractVolumeField p (cached raw)", await bench(() => extractVolumeField(caseDir, "p")));
row("extractVolumeField U (cached raw)", await bench(() => extractVolumeField(caseDir, "U")));
row("extractVelocityGlyphs (cached raw)", await bench(() => extractVelocityGlyphs(caseDir)));
row("extractStreamlines (cached raw)", await bench(() => extractStreamlines(caseDir)));

const field = await extractVolumeField(caseDir, "p");
const glyphs = await extractVelocityGlyphs(caseDir);
const streams = await extractStreamlines(caseDir);
if (!field || !glyphs || !streams) {
	console.error("extract returned null");
	process.exit(1);
}
const b = computeBounds(field.positions);
const base = [{ positions: field.positions, scalars: field.scalars }];
const scene = [
	base[0],
	{ positions: streams.positions, scalars: streams.scalars, overlay: true },
	{ positions: glyphs.positions, color: [0.95, 0.97, 1] as [number, number, number], overlay: true },
];
const W = 935;
const H = 638;
const ras = (layers: typeof scene, ss: number) =>
	rasterizeScene(layers, { width: W, height: H, yaw: 0, pitch: -1.5708, fitBounds: b, supersample: ss });

console.log(`\nCPU RASTER  (${W}x${H} output)`);
row("field only            SS=1", await bench(() => ras(base, 1)), "fast / rotation");
row("field only            SS=2", await bench(() => ras(base, 2)), "crisp / settled");
row("field only            SS=3", await bench(() => ras(base, 3)));
row("field+streams+glyphs   SS=1", await bench(() => ras(scene, 1)), "fast / rotation");
row("field+streams+glyphs   SS=2", await bench(() => ras(scene, 2)), "crisp / settled");

console.log(
	`\nField: ${field.positions.length / 9} tris · streamlines: ${streams.positions.length / 9} · glyphs: ${glyphs.positions.length / 9}\n`,
);
