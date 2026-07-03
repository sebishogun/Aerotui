/**
 * Shared drawing primitives + palette for the Learn diagrams.
 *
 * Every diagram is a pure function (width, height) → RGBA buffer built from
 * these helpers on top of the PixelBuffer/drawLineAA/drawText primitives.
 */

import { PixelBuffer, drawLineAA, drawText } from "../kitty-airfoil-renderer";

export interface DiagramBuffer {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

export type RGB = [number, number, number];
export const BG: RGB = [10, 10, 26];
export const INK: RGB = [205, 214, 230];
export const ACCENT: RGB = [0, 208, 255];
export const HOT: RGB = [255, 120, 80];
export const COOL: RGB = [120, 180, 255];
export const GREEN: RGB = [90, 255, 150];
export const DIM: RGB = [120, 130, 150];

export /** Arrow = shaft + two head barbs. Pixel coordinates. */
function arrow(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, [r, g, b]: RGB, th = 2): void {
	drawLineAA(buf, x0, y0, x1, y1, r, g, b, th);
	const ang = Math.atan2(y1 - y0, x1 - x0);
	const head = Math.max(6, th * 3.6);
	// Barbs point BACK toward the tail, ~29° off the shaft (small spread). Using a
	// wide spread (e.g. 2.7 rad) puts them on the FORWARD side of the tip, which
	// draws the arrowhead reversed — the long-standing "arrows point the wrong way"
	// bug across every learn diagram.
	for (const s of [0.5, -0.5]) {
		drawLineAA(buf, x1, y1, x1 - head * Math.cos(ang + s), y1 - head * Math.sin(ang + s), r, g, b, th);
	}
}

export /** Label using the shared 3x5 bitmap font (A–Z, digits). `s` = pixel scale. */
function label(buf: PixelBuffer, text: string, x: number, y: number, c: RGB, s = 3): void {
	drawText(buf, text.toUpperCase(), x, y, s, c[0], c[1], c[2]);
}

export function newBuf(w: number, h: number): PixelBuffer {
	const buf = new PixelBuffer(w, h);
	buf.fill(...BG);
	return buf;
}

export /** Filled dot (a small disc) — for scatter/population plots. */
function dot(buf: PixelBuffer, x: number, y: number, r: number, [cr, cg, cb]: RGB): void {
	for (let dy = -r; dy <= r; dy++) {
		for (let dx = -r; dx <= r; dx++) {
			if (dx * dx + dy * dy <= r * r) buf.blendPixel(Math.round(x + dx), Math.round(y + dy), cr, cg, cb, 255);
		}
	}
}

export /** Scanline-fill a polygon (even-odd rule) — for solid silhouettes. */
function fillPoly(buf: PixelBuffer, pts: Array<[number, number]>, [cr, cg, cb]: RGB, alpha = 255): void {
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const [, y] of pts) {
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
		const xs: number[] = [];
		for (let i = 0; i < pts.length; i++) {
			const [x1, y1] = pts[i];
			const [x2, y2] = pts[(i + 1) % pts.length];
			if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
		}
		xs.sort((a, b) => a - b);
		for (let k = 0; k + 1 < xs.length; k += 2) {
			for (let x = Math.round(xs[k]); x <= Math.round(xs[k + 1]); x++) buf.blendPixel(x, y, cr, cg, cb, alpha);
		}
	}
}
