/**
 * FEA mesh → terminal-renderable geometry.
 *
 * Turns an OpenVSP FEA mesh STL (the surface of a meshed wing structure — skin,
 * ribs, spars) into a `GpuMesh` the shared CPU rasteriser (`KittySceneImage` /
 * `rasterizeScene`) can draw in the terminal, the in-terminal equivalent of
 * loading the `.inp`/STL into a FEM pre-processor's 3D view. Pure + synchronous
 * so it unit-tests without OpenVSP; the live STL comes from `computeMesh`.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import type { Bounds, GpuMesh } from "./gpu-renderer";
import { computeBounds } from "./gpu-renderer";
import { parseStl, type Triangle } from "./stl-wireframe";

/** A loaded FEA mesh ready to hand to the scene painter. */
export interface FeaMeshGeometry {
	mesh: GpuMesh;
	bounds: Bounds;
	/** triangle count (≈ surface element count of the meshed structure) */
	triangles: number;
}

/** Default colour for the FEM mesh surface — a structural steel-blue. */
export const FEA_MESH_COLOR: [number, number, number] = [0.42, 0.58, 0.78];

/**
 * Flatten triangles into the flat `GpuMesh` positions layout
 * (9 floats per triangle: 3 vertices × xyz).
 */
export function trianglesToPositions(tris: Triangle[]): Float32Array {
	const positions = new Float32Array(tris.length * 9);
	let o = 0;
	for (const [a, b, c] of tris) {
		positions[o] = a[0];
		positions[o + 1] = a[1];
		positions[o + 2] = a[2];
		positions[o + 3] = b[0];
		positions[o + 4] = b[1];
		positions[o + 5] = b[2];
		positions[o + 6] = c[0];
		positions[o + 7] = c[1];
		positions[o + 8] = c[2];
		o += 9;
	}
	return positions;
}

/** Parse raw STL bytes into a renderable FEA mesh, or null if it has no facets. */
export function feaMeshFromStl(data: Uint8Array): FeaMeshGeometry | null {
	const tris = parseStl(data);
	if (tris.length === 0) return null;
	const positions = trianglesToPositions(tris);
	return {
		mesh: { positions },
		bounds: computeBounds(positions),
		triangles: tris.length,
	};
}

/**
 * Load an FEA mesh STL from disk into renderable geometry.
 * Returns null when the file is missing, empty, or has no facets — callers show
 * a text fallback rather than an empty 3D box.
 */
export function loadFeaMesh(stlPath: string): FeaMeshGeometry | null {
	if (!existsSync(stlPath)) return null;
	try {
		if (statSync(stlPath).size === 0) return null;
		return feaMeshFromStl(readFileSync(stlPath));
	} catch {
		return null;
	}
}
