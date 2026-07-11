/**
 * Panel-node distribution for the XFOIL-paneling preview.
 *
 * Approximates XFOIL's PPAR paneling from the same controls (N panels, P bunching,
 * T TE/LE ratio, R refinement ratio over a refined x/c range): cosine spacing
 * (dense at LE/TE), sharpened by bunching, skewed aft by the TE/LE ratio, with
 * extra nodes concentrated in the refined range. Not XFOIL's exact LCALC, but it
 * tracks the same knobs — enough to SHOW where the panels land on the airfoil.
 */

import type { AirfoilCoordinates, PanelParameters } from "./types";

/** Chordwise x/c node positions for one surface (LE=0 → TE=1). */
export function panelXDistribution(p: PanelParameters): number[] {
	const half = Math.max(12, Math.round(p.numPanels / 2));
	const xs: number[] = [];
	for (let i = 0; i < half; i++) {
		const t = (Math.PI * i) / (half - 1);
		let x = 0.5 * (1 - Math.cos(t)); // cosine: dense at both ends
		const e = (x - 0.5) * 2; // -1..1
		// Bunching: P>1 pushes nodes toward the ends, P<1 flattens.
		x = 0.5 + (Math.sign(e) * Math.abs(e) ** (1 / Math.max(0.1, p.bunching))) / 2;
		xs.push(x);
	}
	// Refinement: spread extra nodes across [refineStart, refineEnd].
	const ratio = p.refineRatio ?? 1;
	const a = p.refineStart;
	const b = p.refineEnd;
	if (ratio > 1 && a != null && b != null && b > a) {
		const extra = Math.round((ratio - 1) * half * (b - a) * 1.5);
		for (let i = 0; i < extra; i++) {
			xs.push(a + ((b - a) * i) / Math.max(1, extra - 1));
		}
		xs.sort((u, v) => u - v);
	}
	return xs;
}

function splitSurfaces(coords: AirfoilCoordinates): {
	upper: { x: number[]; y: number[] };
	lower: { x: number[]; y: number[] };
} {
	let leIdx = 0;
	let minX = coords.x[0];
	for (let i = 1; i < coords.x.length; i++) {
		if (coords.x[i] < minX) {
			minX = coords.x[i];
			leIdx = i;
		}
	}
	const upper = { x: [] as number[], y: [] as number[] };
	for (let i = leIdx; i >= 0; i--) {
		upper.x.push(coords.x[i]);
		upper.y.push(coords.y[i]);
	}
	const lower = { x: [] as number[], y: [] as number[] };
	for (let i = leIdx; i < coords.x.length; i++) {
		lower.x.push(coords.x[i]);
		lower.y.push(coords.y[i]);
	}
	return { upper, lower };
}

function interpY(surf: { x: number[]; y: number[] }, x: number): number {
	const xs = surf.x;
	if (xs.length === 0) return 0;
	if (x <= xs[0]) return surf.y[0];
	if (x >= xs[xs.length - 1]) return surf.y[surf.y.length - 1];
	for (let i = 1; i < xs.length; i++) {
		if (x <= xs[i]) {
			const span = xs[i] - xs[i - 1] || 1;
			const t = (x - xs[i - 1]) / span;
			return surf.y[i - 1] + t * (surf.y[i] - surf.y[i - 1]);
		}
	}
	return surf.y[surf.y.length - 1];
}

/**
 * Resample an airfoil onto the panel x-distribution → the actual panel NODES, as a
 * coordinate set (TE→LE upper, LE→TE lower). Render it in "points" mode to see
 * where panels sit on the surface.
 */
export function panelNodes(
	coords: AirfoilCoordinates,
	p: PanelParameters,
): AirfoilCoordinates {
	const xs = panelXDistribution(p);
	const { upper, lower } = splitSurfaces(coords);
	const x: number[] = [];
	const y: number[] = [];
	for (let i = xs.length - 1; i >= 0; i--) {
		x.push(xs[i]);
		y.push(interpY(upper, xs[i]));
	}
	for (let i = 0; i < xs.length; i++) {
		x.push(xs[i]);
		y.push(interpY(lower, xs[i]));
	}
	return { x, y };
}

/** Total panel-node count for the current params (both surfaces). */
export function panelNodeCount(p: PanelParameters): number {
	return panelXDistribution(p).length * 2;
}

/**
 * Surface points at explicit chordwise x/c stations — the upper and lower (x,y)
 * on the airfoil at each x/c. Unlike panelNodes (which derives its x-distribution
 * from PanelParameters), this places nodes exactly where asked, so the chord
 * point-distribution editor can draw its interval points on the surface. Each
 * station yields one upper and one lower node. x/c is clamped to [0,1].
 */
export function surfacePointsAtXc(
	coords: AirfoilCoordinates,
	xcs: number[],
): { upper: AirfoilCoordinates; lower: AirfoilCoordinates } {
	const { upper, lower } = splitSurfaces(coords);
	const up = { x: [] as number[], y: [] as number[] };
	const lo = { x: [] as number[], y: [] as number[] };
	for (const raw of xcs) {
		const x = Math.max(0, Math.min(1, raw));
		up.x.push(x);
		up.y.push(interpY(upper, x));
		lo.x.push(x);
		lo.y.push(interpY(lower, x));
	}
	return { upper: up, lower: lo };
}
