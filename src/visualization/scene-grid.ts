/**
 * Ground grid + axes for the FEA 3D view — pure geometry so it's testable. Given
 * the model bounds it builds a horizontal reference grid a little below the wing
 * and three short axis segments from that origin, plus the grid cell size (metres)
 * for a scale label. Drawn by rasterizeScene's line pass so you can gauge how big
 * the structure actually is and which way is which.
 */

import type { Bounds } from "./gpu-renderer";

export interface FeaGrid {
	/** grid line segments (6 floats/segment), in model space */
	grid: Float32Array;
	/** +X (span) axis segment */
	axisX: Float32Array;
	/** +Y (up / thickness) axis segment */
	axisY: Float32Array;
	/** +Z (chord) axis segment */
	axisZ: Float32Array;
	/** grid cell size in model units (metres) — for the scale label */
	cellSize: number;
}

/** Build the reference grid + axes sized to the model bounds. */
export function buildFeaGrid(b: Bounds, divisions = 10): FeaGrid {
	const half = b.radius;
	const n = Math.max(1, Math.floor(divisions));
	const cell = (2 * half) / n;
	const floorY = b.cy - b.radius * 0.25; // sit the grid just under the model
	const g: number[] = [];
	for (let i = 0; i <= n; i++) {
		const t = -half + i * cell;
		// line spanning Z (chord/depth) at this X station…
		g.push(b.cx + t, floorY, b.cz - half, b.cx + t, floorY, b.cz + half);
		// …and a line spanning X (span/horizontal) at this Z station.
		g.push(b.cx - half, floorY, b.cz + t, b.cx + half, floorY, b.cz + t);
	}
	const L = b.radius * 0.5;
	return {
		grid: new Float32Array(g),
		axisX: new Float32Array([b.cx, floorY, b.cz, b.cx + L, floorY, b.cz]),
		axisY: new Float32Array([b.cx, floorY, b.cz, b.cx, floorY + L, b.cz]),
		axisZ: new Float32Array([b.cx, floorY, b.cz, b.cx, floorY, b.cz + L]),
		cellSize: cell,
	};
}
