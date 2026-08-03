/**
 * Wing builder — compose a wing from library airfoils and loft it. A wing is an
 * ordered set of STATIONS (root → tip), each carrying an airfoil + chord, joined
 * by SEGMENTS (span, sweep, dihedral). This is exactly OpenVSP's wing model (XSec
 * stations with per-station airfoils), so `buildLoftedWing` in service.ts turns
 * one of these into a real .vsp3; the pure bits here (validation + a loft
 * triangulation for the 3D preview) are unit-tested with no OpenVSP needed.
 *
 * Coordinates match the rest of the wireframe: x = chordwise (aft +), y = span
 * (right +), z = up.
 */

import { createAirfoil, kulfanToCoordinates } from "../../core/airfoil";
import { extractThicknessCamber } from "../../core/geometry";
import type { AirfoilCoordinates } from "../../core/types";
import type { Triangle, Vec3 } from "../../visualization/stl-wireframe";

/** A wing cross-section station (root → tip order). */
export interface WingStation {
	/** library airfoil name (e.g. "NACA 2412", "clark-y"); resolved at build time. */
	airfoil: string;
	/** chord length at this station (m). */
	chord: number;
	/** incidence/twist at this station (deg) — geometric, small. */
	twist?: number;
}

/** A lofted segment joining two consecutive stations. */
export interface WingSegment {
	/** span of THIS segment (m, half-wing). */
	span: number;
	/** leading-edge sweep of this segment (deg, aft +). */
	sweep?: number;
	/** dihedral of this segment (deg, up +). */
	dihedral?: number;
}

/** A full multi-section wing: N+1 stations joined by N segments. */
export interface WingDefinition {
	name: string;
	stations: WingStation[];
	segments: WingSegment[];
}

/** Validate a wing definition; returns an error string, or null when it's sound. */
export function validateWing(w: WingDefinition): string | null {
	if (!w.stations || w.stations.length < 2) return "a wing needs at least 2 stations (root + tip)";
	if (w.segments.length !== w.stations.length - 1)
		return `segments (${w.segments.length}) must be exactly stations−1 (${w.stations.length - 1})`;
	for (const s of w.stations) {
		if (!s.airfoil || s.airfoil.trim().length === 0) return "every station needs an airfoil";
		if (!(s.chord > 0)) return `station chord must be > 0 (got ${s.chord})`;
	}
	for (const seg of w.segments) {
		if (!(seg.span > 0)) return `segment span must be > 0 (got ${seg.span})`;
		if (Math.abs(seg.sweep ?? 0) >= 89) return "segment sweep must be within ±89°";
		if (Math.abs(seg.dihedral ?? 0) >= 89) return "segment dihedral must be within ±89°";
	}
	return null;
}

/** World position of each station's leading edge (root at origin), + its chord. */
export interface StationFrame {
	xLE: number;
	y: number;
	z: number;
	chord: number;
}

/** Accumulate station frames from the segments (root at origin, sweeping outboard). */
export function stationFrames(w: WingDefinition): StationFrame[] {
	const frames: StationFrame[] = [{ xLE: 0, y: 0, z: 0, chord: Math.max(0.01, w.stations[0].chord) }];
	let xLE = 0;
	let y = 0;
	let z = 0;
	for (let i = 0; i < w.segments.length; i++) {
		const seg = w.segments[i];
		const span = Math.max(0.001, seg.span);
		xLE += Math.tan(((seg.sweep ?? 0) * Math.PI) / 180) * span;
		y += span;
		z += Math.tan(((seg.dihedral ?? 0) * Math.PI) / 180) * span;
		frames.push({ xLE, y, z, chord: Math.max(0.01, w.stations[i + 1].chord) });
	}
	return frames;
}

/** Total half-span + planform area (both used for a quick readout). */
export function wingPlanform(w: WingDefinition): { span: number; area: number; meanChord: number } {
	const frames = stationFrames(w);
	const span = frames[frames.length - 1].y;
	let area = 0;
	for (let i = 0; i < frames.length - 1; i++) {
		const dy = frames[i + 1].y - frames[i].y;
		area += 0.5 * (frames[i].chord + frames[i + 1].chord) * dy; // trapezoid, half-wing
	}
	area *= 2; // both half-spans
	const meanChord = span > 0 ? area / (2 * span) : 0;
	return { span: span * 2, area, meanChord };
}

/** A thin lofted skin between the stations, both half-spans — for the 3D preview. */
export function loftedWingToTriangles(w: WingDefinition): Triangle[] {
	const frames = stationFrames(w);
	const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): Triangle[] => [
		[a, b, c],
		[a, c, d],
	];
	const half = (side: 1 | -1): Triangle[] => {
		const tris: Triangle[] = [];
		// corners at a station: LE-lo, TE-lo, TE-hi, LE-hi
		const corners = (f: StationFrame) => {
			const t = f.chord * 0.1; // ~10% t/c box
			return {
				LElo: [f.xLE, side * f.y, f.z - t / 2] as Vec3,
				TElo: [f.xLE + f.chord, side * f.y, f.z - t / 2] as Vec3,
				TEhi: [f.xLE + f.chord, side * f.y, f.z + t / 2] as Vec3,
				LEhi: [f.xLE, side * f.y, f.z + t / 2] as Vec3,
			};
		};
		for (let i = 0; i < frames.length - 1; i++) {
			const a = corners(frames[i]);
			const b = corners(frames[i + 1]);
			tris.push(
				...quad(a.LEhi, a.TEhi, b.TEhi, b.LEhi), // top
				...quad(a.LElo, b.LElo, b.TElo, a.TElo), // bottom
				...quad(a.LElo, a.LEhi, b.LEhi, b.LElo), // leading edge
				...quad(a.TElo, b.TElo, b.TEhi, a.TEhi), // trailing edge
			);
		}
		// root + tip caps
		const root = corners(frames[0]);
		const tip = corners(frames[frames.length - 1]);
		tris.push(...quad(root.LElo, root.TElo, root.TEhi, root.LEhi));
		tris.push(...quad(tip.LElo, tip.LEhi, tip.TEhi, tip.TElo));
		return tris;
	};
	return [...half(1), ...half(-1)];
}

// =============================================================================
// Real-airfoil lofting — the preview shows the ACTUAL sections + their blend
// =============================================================================

// Contours are keyed by airfoil name and never change, so resolve + resample once.
// The WingDesigner re-lofts on every keystroke; without this the DB lookup + the
// 101-point interpolation would run per station per frame.
const contourCache = new Map<string, ReadonlyArray<readonly [number, number]>>();

/**
 * A station's airfoil as a closed contour of (x/c, y/c) points — upper surface
 * TE→LE, then lower LE→TE, cosine-spaced (dense at the leading edge). ALWAYS the
 * same point count and order regardless of which airfoil it is, so two consecutive
 * stations — even with DIFFERENT airfoils — loft point-to-corresponding-point.
 * An unknown / mid-typing name falls back to NACA 0012 so the preview never breaks.
 */
export function stationAirfoilContour(
	name: string,
	m = 26,
): ReadonlyArray<readonly [number, number]> {
	const key = `${name}|${m}`;
	const cached = contourCache.get(key);
	if (cached) return cached;

	let coords: AirfoilCoordinates | null = null;
	try {
		const af = createAirfoil(name);
		coords = af.coordinates ?? (af.kulfan ? kulfanToCoordinates(af.kulfan) : null);
	} catch {
		coords = null;
	}
	// NACA 0012 always resolves (pure generator), so the contour is never empty.
	if (!coords || coords.x.length < 4) coords = createAirfoil("NACA 0012").coordinates ?? null;

	const contour: Array<readonly [number, number]> = [];
	if (coords && coords.x.length >= 4) {
		const tc = extractThicknessCamber(coords);
		const n = tc.x.length;
		const sample = (xc: number, surf: number[]): readonly [number, number] => {
			const idx = Math.max(0, Math.min(n - 1, Math.round(xc * (n - 1))));
			return [tc.x[idx], surf[idx]];
		};
		// cosine spacing packs points toward x/c = 0 and 1 (LE + TE curvature).
		const cos = (k: number): number => 0.5 * (1 - Math.cos((Math.PI * k) / (m - 1)));
		for (let k = 0; k < m; k++) contour.push(sample(1 - cos(k), tc.upper)); // upper TE→LE
		for (let k = 1; k < m; k++) contour.push(sample(cos(k), tc.lower)); // lower LE→TE
	}
	contourCache.set(key, contour);
	return contour;
}

/**
 * Loft the REAL airfoil sections between the stations (root→tip), both half-spans,
 * so the 3D preview shows the actual profiles and how they blend between stations —
 * not the coarse thickness box {@link loftedWingToTriangles} draws. The airfoil sits
 * in the chordwise-x / thickness-z plane; span runs along y. Falls back to the box
 * if a contour can't be built.
 */
export function loftedWingSectionsToTriangles(w: WingDefinition, m = 26): Triangle[] {
	const frames = stationFrames(w);
	if (frames.length < 2) return loftedWingToTriangles(w);
	const contours = w.stations.map((s) => stationAirfoilContour(s.airfoil, m));
	const P = contours[0]?.length ?? 0;
	// Every contour is the same length by construction; bail to the box otherwise.
	if (P < 3 || contours.some((c) => c.length !== P)) return loftedWingToTriangles(w);

	const pt = (i: number, p: number, side: 1 | -1): Vec3 => {
		const f = frames[i];
		const [xc, yc] = contours[i][p];
		return [f.xLE + xc * f.chord, side * f.y, f.z + yc * f.chord];
	};
	const tris: Triangle[] = [];
	const half = (side: 1 | -1): void => {
		for (let i = 0; i < frames.length - 1; i++) {
			for (let p = 0; p < P - 1; p++) {
				const a0 = pt(i, p, side);
				const a1 = pt(i, p + 1, side);
				const b0 = pt(i + 1, p, side);
				const b1 = pt(i + 1, p + 1, side);
				// Winding flips with the half so both skins' normals face outward (shading).
				if (side === 1) tris.push([a0, a1, b1], [a0, b1, b0]);
				else tris.push([a0, b1, a1], [a0, b0, b1]);
			}
		}
	};
	half(1);
	half(-1);
	return tris;
}
