/**
 * PNG dump of the point-distribution airfoil views (no terminal needed) — so the
 * α-sweep and x/c-chord scenes can be eyeballed for correctness.
 *   bun run scripts/dev/pointdist-preview.ts
 */
import { mkdirSync } from "node:fs";
import { generateNACA4 } from "../../src/core/airfoil";
import { encodePng } from "../../src/visualization/png-encoder";
import { renderAirfoilScene } from "../../src/visualization/kitty-airfoil-renderer";
import { buildPointDistScene } from "../../src/visualization/point-dist-scene";

const coords = generateNACA4("2412").coordinates!;
const W = 900;
const H = 460;
mkdirSync("scripts/e2e/out", { recursive: true });

// Chord: LE cluster (fine) + rest (coarse); LE band selected → highlighted.
const chordSegs = [
	{ start: 0, end: 0.15, count: 16 },
	{ start: 0.15, end: 1, count: 8 },
];
const chord = renderAirfoilScene(buildPointDistScene(coords, "chord", chordSegs, 0), W, H);
await Bun.write("scripts/e2e/out/pointdist-chord.png", encodePng(chord.data, chord.width, chord.height));

// Alpha: coarse linear + fine stall; stall band selected → airfoil swept through it.
const alphaSegs = [
	{ start: -4, end: 8, count: 4 },
	{ start: 10, end: 16, count: 7 },
];
const alpha = renderAirfoilScene(buildPointDistScene(coords, "alpha", alphaSegs, 1), W, H);
await Bun.write("scripts/e2e/out/pointdist-alpha.png", encodePng(alpha.data, alpha.width, alpha.height));

console.log("wrote scripts/e2e/out/pointdist-chord.png and pointdist-alpha.png");
