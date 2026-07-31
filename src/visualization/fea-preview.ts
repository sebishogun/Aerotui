/**
 * FEA structure preview geometry — pure. Turns the wing + its FEA parts (ribs,
 * spars) into renderable position buffers so the Structures view shows the
 * structure you're building BEFORE meshing (a rib appears the moment you add it),
 * and orients everything span-horizontal so the wing reads as a wing instead of a
 * vertical blade.
 *
 * The mesh renderer maps model-X→screen-horizontal, model-Y→screen-vertical,
 * model-Z→depth, and only supports yaw(about Y)/pitch(about X) — no roll. The wing
 * spans in Y, so it always stood on end. Permuting (x,y,z)→(y,z,x) puts span on
 * screen-X (horizontal), thickness on screen-Y, chord into depth — a natural wing.
 */

import type { Triangle } from "./stl-wireframe";

/** (x,y,z) → (y,z,x): span(Y)→horizontal, thickness(Z)→vertical, chord(X)→depth. */
export function orientSpanHorizontal(positions: Float32Array): Float32Array {
	const out = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		out[i] = positions[i + 1];
		out[i + 1] = positions[i + 2];
		out[i + 2] = positions[i];
	}
	return out;
}

/** Flatten triangles → a positions buffer (9 floats/triangle). */
export function trianglesToPositions(tris: Triangle[]): Float32Array {
	const p = new Float32Array(tris.length * 9);
	let k = 0;
	for (const t of tris) {
		for (const v of t) {
			p[k++] = v[0];
			p[k++] = v[1];
			p[k++] = v[2];
		}
	}
	return p;
}

/** A part as the preview needs it (subset of FeaPart). */
export interface PreviewPart {
	type: string;
	relLocation?: number | null;
	isSkin?: boolean;
}

export interface StructurePreview {
	/** wing surface, span-horizontal */
	wing: Float32Array;
	/** rib planes (chord × thickness slices at their span station), span-horizontal */
	ribs: Float32Array;
	/** spar planes (span × thickness at their chord station), span-horizontal */
	spars: Float32Array;
}

function bbox(p: Float32Array): [number, number, number, number, number, number] {
	let xmin = Number.POSITIVE_INFINITY;
	let xmax = Number.NEGATIVE_INFINITY;
	let ymin = Number.POSITIVE_INFINITY;
	let ymax = Number.NEGATIVE_INFINITY;
	let zmin = Number.POSITIVE_INFINITY;
	let zmax = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < p.length; i += 3) {
		xmin = Math.min(xmin, p[i]);
		xmax = Math.max(xmax, p[i]);
		ymin = Math.min(ymin, p[i + 1]);
		ymax = Math.max(ymax, p[i + 1]);
		zmin = Math.min(zmin, p[i + 2]);
		zmax = Math.max(zmax, p[i + 2]);
	}
	return [xmin, xmax, ymin, ymax, zmin, zmax];
}

/** Two triangles for a quad a→b→c→d. */
function quad(a: number[], b: number[], c: number[], d: number[]): number[] {
	return [...a, ...b, ...c, ...a, ...c, ...d];
}

/**
 * Build the wing + rib/spar preview layers from the wing triangles and its parts.
 * Ribs are chord-plane slices at their span fraction (relLocation), spars are
 * span-plane slices at their chord fraction — thickened a touch so they're visible.
 */
export function buildStructurePreview(
	wingTris: Triangle[],
	parts: PreviewPart[],
): StructurePreview {
	const wingPos = trianglesToPositions(wingTris);
	const [xmin, xmax, ymin, ymax, zmin, zmax] = bbox(wingPos);
	const zpad = Math.max((zmax - zmin) * 0.6, 0.03);
	const zlo = zmin - zpad;
	const zhi = zmax + zpad;

	const ribPos: number[] = [];
	const sparPos: number[] = [];
	for (const p of parts) {
		if (p.isSkin || p.relLocation == null) continue;
		const f = Math.max(0, Math.min(1, p.relLocation));
		if (p.type === "rib") {
			const y = ymin + f * (ymax - ymin); // span station
			ribPos.push(
				...quad([xmin, y, zlo], [xmax, y, zlo], [xmax, y, zhi], [xmin, y, zhi]),
			);
		} else if (p.type === "spar") {
			const x = xmin + f * (xmax - xmin); // chord station
			sparPos.push(
				...quad([x, ymin, zlo], [x, ymax, zlo], [x, ymax, zhi], [x, ymin, zhi]),
			);
		}
	}

	return {
		wing: orientSpanHorizontal(wingPos),
		ribs: orientSpanHorizontal(new Float32Array(ribPos)),
		spars: orientSpanHorizontal(new Float32Array(sparPos)),
	};
}
