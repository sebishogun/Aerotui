/**
 * Visual check for the terminal STL wireframe (no harness / OpenVSP needed):
 * render a cube and a simple swept-tapered wing to braille and print them.
 * Run: bun run scripts/dev/wireframe-preview.ts
 */
import { renderWireframe, type Triangle } from "../../src/visualization/stl-wireframe";

type V = [number, number, number];
const tri = (vs: V[], faces: number[][]): Triangle[] =>
	faces.map((f) => [vs[f[0]], vs[f[1]], vs[f[2]]] as Triangle);

const BOX_FACES = [
	[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
	[0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
	[1, 2, 6], [1, 6, 5], [0, 3, 7], [0, 7, 4],
];

const cube: Triangle[] = tri(
	[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
	BOX_FACES,
);

// A swept, tapered wing box: root chord 1.0 at span 0, tip chord 0.5 swept back
// 0.8 at span 3, thickness 0.12. (x = chordwise, y = spanwise, z = thickness)
const t = 0.12;
const wing: Triangle[] = tri(
	[
		[0, 0, 0], [1, 0, 0], [1, 0, t], [0, 0, t], // root
		[0.8, 3, 0], [1.3, 3, 0], [1.3, 3, t], [0.8, 3, t], // tip
	],
	BOX_FACES,
);

console.log("CUBE (40x16):");
console.log(renderWireframe(cube, { cols: 40, rows: 16, yaw: 0.7, pitch: 0.5 }));
console.log("\nWING (64x16):");
console.log(renderWireframe(wing, { cols: 64, rows: 16, yaw: 0.9, pitch: 0.45 }));
