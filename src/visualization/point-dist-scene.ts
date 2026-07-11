/**
 * Build the airfoil "scene" for the point-distribution editor — pure geometry,
 * no rendering. Given the airfoil, the axis (α sweep or x/c chord), the segments
 * and which one is selected, it returns the outlines / surface dots / highlight
 * band to draw. Kept out of the component so it's unit-testable and reusable by
 * the PNG preview script.
 */

import type { AlphaSegment } from "../core/alpha-distribution";
import { segmentAlphas } from "../core/alpha-distribution";
import { airfoilAtAlpha } from "../core/geometry";
import { surfacePointsAtXc } from "../core/paneling";
import type { AirfoilCoordinates } from "../core/types";
import type { AirfoilScene, SceneBand, SceneDot, ScenePolyline } from "./kitty-airfoil-renderer";

export type DistAxis = "alpha" | "chord";

export function buildPointDistScene(
	coords: AirfoilCoordinates,
	axis: DistAxis,
	segs: AlphaSegment[],
	selIdx: number,
): AirfoilScene {
	const polylines: ScenePolyline[] = [];
	const dots: SceneDot[] = [];
	const bands: SceneBand[] = [];

	if (axis === "chord") {
		// Airfoil outline + panel stations on both surfaces per segment; the
		// selected segment's stations are brighter/bigger and its x/c band lit.
		polylines.push({ x: [...coords.x], y: [...coords.y], r: 120, g: 128, b: 150, thickness: 1 });
		segs.forEach((sg, i) => {
			const xcs = segmentAlphas(sg, 4).map((v) => Math.max(0, Math.min(1, v)));
			const { upper, lower } = surfacePointsAtXc(coords, xcs);
			const isSel = i === selIdx;
			const r = isSel ? 40 : 70;
			const g = isSel ? 230 : 150;
			const b = isSel ? 120 : 205;
			for (let k = 0; k < xcs.length; k++) {
				dots.push({ x: upper.x[k], y: upper.y[k], r, g, b, big: isSel });
				dots.push({ x: lower.x[k], y: lower.y[k], r, g, b, big: isSel });
			}
		});
		const selSeg = segs[selIdx];
		if (selSeg)
			bands.push({
				x0: Math.min(selSeg.start, selSeg.end),
				x1: Math.max(selSeg.start, selSeg.end),
				r: 0,
				g: 210,
				b: 255,
				a: 36,
			});
		return { polylines, dots, bands };
	}

	// α view: the airfoil swept through the selected interval's angle range.
	const ref = airfoilAtAlpha(coords, 0);
	polylines.push({ x: [...ref.x], y: [...ref.y], r: 64, g: 68, b: 90, thickness: 1 });
	const selSeg = segs[selIdx];
	if (selSeg) {
		const sampled = segmentAlphas(selSeg);
		if (sampled.length <= 24) {
			for (const a of sampled) {
				const ch = airfoilAtAlpha({ x: [0, 1], y: [0, 0] }, a);
				polylines.push({ x: [...ch.x], y: [...ch.y], r: 40, g: 78, b: 66, thickness: 1 });
			}
		}
		const a0 = airfoilAtAlpha(coords, selSeg.start);
		const a1 = airfoilAtAlpha(coords, selSeg.end);
		polylines.push({ x: [...a0.x], y: [...a0.y], r: 120, g: 132, b: 190, thickness: 1 });
		polylines.push({ x: [...a1.x], y: [...a1.y], r: 40, g: 230, b: 120, thickness: 2 });
		for (const a of sampled) {
			const te = airfoilAtAlpha({ x: [1], y: [0] }, a);
			dots.push({ x: te.x[0], y: te.y[0], r: 235, g: 205, b: 70, big: false });
		}
	}
	return { polylines, dots, bands };
}
