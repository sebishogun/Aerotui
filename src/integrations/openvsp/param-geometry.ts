/**
 * Parametric VSP wireframe geometry.
 *
 * OpenVSP's STL/mesh export segfaults on some builds (the CGAL mesher), so the
 * 3D wireframe can't rely on it. These pure builders reconstruct a
 * representative triangle mesh directly from the wing / fuselage parameters —
 * enough to see the planform, sweep, dihedral and taper in the terminal
 * wireframe without touching VSP's mesher.
 *
 * Coordinates: x = chordwise (aft +), y = spanwise (right +), z = up. Matches
 * the DEMO_WING convention the renderer already uses.
 */

import type { Triangle, Vec3 } from "../../visualization/stl-wireframe";
import type { FuselageGeomParams, WingGeomParams } from "./types";

/** A thin, tapered, swept, dihedral wing as a closed box mesh (both half-spans). */
export function wingToTriangles(p: WingGeomParams): Triangle[] {
	const halfSpan = Math.max(0.01, p.span / 2);
	const root = Math.max(0.01, p.rootChord);
	const tip = Math.max(0.01, p.tipChord ?? p.rootChord);
	const sweepRad = ((p.sweep ?? 0) * Math.PI) / 180;
	const dihedralRad = ((p.dihedral ?? 0) * Math.PI) / 180;
	const thickRoot = root * 0.1; // ~10% t/c for a visible box
	const thickTip = tip * 0.1;

	// Build one half-span, then mirror.
	const half = (side: 1 | -1): Triangle[] => {
		const yTip = side * halfSpan;
		const xTipLE = Math.tan(sweepRad) * halfSpan; // LE swept aft
		const zTip = Math.tan(dihedralRad) * halfSpan;
		// Root section (4 corners: LE-lo, TE-lo, TE-hi, LE-hi)
		const rLElo: Vec3 = [0, 0, -thickRoot / 2];
		const rTElo: Vec3 = [root, 0, -thickRoot / 2];
		const rTEhi: Vec3 = [root, 0, thickRoot / 2];
		const rLEhi: Vec3 = [0, 0, thickRoot / 2];
		// Tip section
		const tLElo: Vec3 = [xTipLE, yTip, zTip - thickTip / 2];
		const tTElo: Vec3 = [xTipLE + tip, yTip, zTip - thickTip / 2];
		const tTEhi: Vec3 = [xTipLE + tip, yTip, zTip + thickTip / 2];
		const tLEhi: Vec3 = [xTipLE, yTip, zTip + thickTip / 2];
		const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Triangle[] => [
			[a, b, c],
			[a, c, d],
		];
		return [
			...quad(rLEhi, rTEhi, tTEhi, tLEhi), // top skin
			...quad(rLElo, tLElo, tTElo, rTElo), // bottom skin
			...quad(rLElo, rLEhi, tLEhi, tLElo), // leading edge
			...quad(rTElo, tTElo, tTEhi, rTEhi), // trailing edge
			...quad(rLElo, rTElo, rTEhi, rLEhi), // root cap
			...quad(tLElo, tLEhi, tTEhi, tTElo), // tip cap
		];
	};
	return [...half(1), ...half(-1)];
}

/** A tapered fuselage tube as an octagonal prism along x. */
export function fuselageToTriangles(p: FuselageGeomParams): Triangle[] {
	const len = Math.max(0.05, p.length);
	const r = Math.max(0.02, p.diameter / 2);
	const nose = Math.min(len * 0.4, p.noseLength ?? len * 0.2);
	const tail = Math.min(len * 0.4, p.tailLength ?? len * 0.25);
	const SEG = 8;
	// Ring stations: x position + radius scale (nose/tail taper to a point).
	const stations: Array<{ x: number; rad: number }> = [
		{ x: 0, rad: 0.02 },
		{ x: nose, rad: r },
		{ x: len - tail, rad: r },
		{ x: len, rad: 0.02 },
	];
	const ring = (x: number, rad: number): Vec3[] =>
		Array.from({ length: SEG }, (_, i) => {
			const a = (i / SEG) * 2 * Math.PI;
			// Fuselage centred on the wing root, shifted so the wing sits ~35% aft.
			return [x - len * 0.35, Math.cos(a) * rad, Math.sin(a) * rad] as Vec3;
		});
	const tris: Triangle[] = [];
	for (let s = 0; s < stations.length - 1; s++) {
		const a = ring(stations[s].x, stations[s].rad);
		const b = ring(stations[s + 1].x, stations[s + 1].rad);
		for (let i = 0; i < SEG; i++) {
			const j = (i + 1) % SEG;
			tris.push([a[i], a[j], b[j]], [a[i], b[j], b[i]]);
		}
	}
	return tris;
}

/** Combined mesh for a wing (+ optional fuselage) preset. */
export function presetToTriangles(preset: {
	wing: WingGeomParams;
	fuselage?: FuselageGeomParams;
}): Triangle[] {
	const tris = wingToTriangles(preset.wing);
	if (preset.fuselage) tris.push(...fuselageToTriangles(preset.fuselage));
	return tris;
}
