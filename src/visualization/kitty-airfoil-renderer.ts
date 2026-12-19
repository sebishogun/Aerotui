/**
 * Kitty Graphics Protocol Airfoil Renderer
 *
 * Renders airfoils using the Kitty terminal graphics protocol.
 * Works on: kitty, Ghostty, WezTerm
 *
 * Protocol spec: https://sw.kovidgoyal.net/kitty/graphics-protocol/
 */

import { deflateSync } from "node:zlib";
import type { AirfoilCoordinates, CpDistribution } from "../core/types";
import { interpolateArcLength } from "./airfoil-interpolation";
import { type Triangle, projectEdges } from "./stl-wireframe";

// =============================================================================
// Types
// =============================================================================

export interface KittyRenderOptions {
	/** Width in pixels */
	width?: number;
	/** Height in pixels */
	height?: number;
	/** Show chord line */
	showChord?: boolean;
	/** Airfoil line color (hex) */
	lineColor?: string;
	/** Chord line color (hex) */
	chordColor?: string;
	/** Background color (hex) */
	backgroundColor?: string;
	/** Line thickness in pixels */
	lineWidth?: number;
	/** Number of interpolation points */
	interpolationPoints?: number;
	/**
	 * When provided, draw an XFOIL-style -Cp distribution OVER the airfoil: the
	 * -Cp curves fill the upper portion (suction up) and the airfoil is drawn in a
	 * band at the bottom, all in one image.
	 */
	cp?: CpDistribution;
	/** Unique image ID (for updates) */
	imageId?: number;
	/** Placement ID (for positioning) */
	placementId?: number;
	/** Z-index for layering (positive = above text, negative = below) */
	zIndex?: number;
	/** Display size in terminal CELLS — kitty scales the image to fit this many
	 *  columns/rows, independent of (unreliable) cell-pixel detection. */
	cols?: number;
	rows?: number;
	/** Draw at true 1:1 x/y aspect ratio instead of vertical thickness emphasis. */
	trueScale?: boolean;
	/** Show a subtle bottom-right scale badge (e.g. "Y X3.0" or "1:1"); default true. */
	showScaleLabel?: boolean;
}

// =============================================================================
// Color Utilities
// =============================================================================

function hexToRgba(hex: string): [number, number, number, number] {
	const h = hex.replace("#", "");
	const r = parseInt(h.substring(0, 2), 16) || 0;
	const g = parseInt(h.substring(2, 4), 16) || 0;
	const b = parseInt(h.substring(4, 6), 16) || 0;
	const a = h.length >= 8 ? parseInt(h.substring(6, 8), 16) : 255;
	return [r, g, b, a];
}

// =============================================================================
// Pixel Buffer (shared with sixel renderer)
// =============================================================================

export class PixelBuffer {
	data: Uint8ClampedArray;
	width: number;
	height: number;

	constructor(width: number, height: number) {
		this.width = width;
		this.height = height;
		this.data = new Uint8ClampedArray(width * height * 4);
	}

	fill(r: number, g: number, b: number, a = 255): void {
		for (let i = 0; i < this.data.length; i += 4) {
			this.data[i] = r;
			this.data[i + 1] = g;
			this.data[i + 2] = b;
			this.data[i + 3] = a;
		}
	}

	blendPixel(x: number, y: number, r: number, g: number, b: number, a: number): void {
		if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		const i = (iy * this.width + ix) * 4;

		const srcA = a / 255;
		const dstA = this.data[i + 3] / 255;
		const outA = srcA + dstA * (1 - srcA);

		if (outA > 0) {
			this.data[i] = (r * srcA + this.data[i] * dstA * (1 - srcA)) / outA;
			this.data[i + 1] = (g * srcA + this.data[i + 1] * dstA * (1 - srcA)) / outA;
			this.data[i + 2] = (b * srcA + this.data[i + 2] * dstA * (1 - srcA)) / outA;
			this.data[i + 3] = outA * 255;
		}
	}
}

// =============================================================================
// Anti-aliased Line Drawing (Xiaolin Wu's Algorithm)
// =============================================================================

function fpart(x: number): number {
	return x - Math.floor(x);
}

function rfpart(x: number): number {
	return 1 - fpart(x);
}

export function drawLineAA(
	buf: PixelBuffer,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	r: number,
	g: number,
	b: number,
	thickness = 1,
): void {
	if (thickness > 1) {
		const dx = x1 - x0;
		const dy = y1 - y0;
		const len = Math.sqrt(dx * dx + dy * dy);
		if (len < 0.0001) return;

		const px = -dy / len;
		const py = dx / len;

		const half = (thickness - 1) / 2;
		for (let t = -half; t <= half; t += 0.5) {
			drawLineAA(buf, x0 + px * t, y0 + py * t, x1 + px * t, y1 + py * t, r, g, b, 1);
		}
		return;
	}

	const steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);

	if (steep) {
		[x0, y0] = [y0, x0];
		[x1, y1] = [y1, x1];
	}

	if (x0 > x1) {
		[x0, x1] = [x1, x0];
		[y0, y1] = [y1, y0];
	}

	const dx = x1 - x0;
	const dy = y1 - y0;
	const gradient = dx === 0 ? 1 : dy / dx;

	let xend = Math.round(x0);
	let yend = y0 + gradient * (xend - x0);
	let xgap = rfpart(x0 + 0.5);
	const xpxl1 = xend;
	const ypxl1 = Math.floor(yend);

	if (steep) {
		buf.blendPixel(ypxl1, xpxl1, r, g, b, rfpart(yend) * xgap * 255);
		buf.blendPixel(ypxl1 + 1, xpxl1, r, g, b, fpart(yend) * xgap * 255);
	} else {
		buf.blendPixel(xpxl1, ypxl1, r, g, b, rfpart(yend) * xgap * 255);
		buf.blendPixel(xpxl1, ypxl1 + 1, r, g, b, fpart(yend) * xgap * 255);
	}

	let intery = yend + gradient;

	xend = Math.round(x1);
	yend = y1 + gradient * (xend - x1);
	xgap = fpart(x1 + 0.5);
	const xpxl2 = xend;
	const ypxl2 = Math.floor(yend);

	if (steep) {
		buf.blendPixel(ypxl2, xpxl2, r, g, b, rfpart(yend) * xgap * 255);
		buf.blendPixel(ypxl2 + 1, xpxl2, r, g, b, fpart(yend) * xgap * 255);
	} else {
		buf.blendPixel(xpxl2, ypxl2, r, g, b, rfpart(yend) * xgap * 255);
		buf.blendPixel(xpxl2, ypxl2 + 1, r, g, b, fpart(yend) * xgap * 255);
	}

	if (steep) {
		for (let x = xpxl1 + 1; x < xpxl2; x++) {
			buf.blendPixel(Math.floor(intery), x, r, g, b, rfpart(intery) * 255);
			buf.blendPixel(Math.floor(intery) + 1, x, r, g, b, fpart(intery) * 255);
			intery += gradient;
		}
	} else {
		for (let x = xpxl1 + 1; x < xpxl2; x++) {
			buf.blendPixel(x, Math.floor(intery), r, g, b, rfpart(intery) * 255);
			buf.blendPixel(x, Math.floor(intery) + 1, r, g, b, fpart(intery) * 255);
			intery += gradient;
		}
	}
}

function drawDashedLine(
	buf: PixelBuffer,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	r: number,
	g: number,
	b: number,
	dashLength = 5,
	gapLength = 3,
): void {
	const dx = x1 - x0;
	const dy = y1 - y0;
	const len = Math.sqrt(dx * dx + dy * dy);
	if (len < 0.0001) return;

	const ux = dx / len;
	const uy = dy / len;

	let pos = 0;
	let drawing = true;

	while (pos < len) {
		const segLen = drawing ? dashLength : gapLength;
		const endPos = Math.min(pos + segLen, len);

		if (drawing) {
			drawLineAA(
				buf,
				x0 + ux * pos,
				y0 + uy * pos,
				x0 + ux * endPos,
				y0 + uy * endPos,
				r,
				g,
				b,
				1,
			);
		}

		pos = endPos;
		drawing = !drawing;
	}
}

// =============================================================================
// Kitty Graphics Protocol Encoding
// =============================================================================

/**
 * Encode raw RGBA pixel data to Kitty graphics protocol escape sequence
 *
 * Protocol format:
 * ESC_G<control data>;<payload>ESC\
 *
 * Control data includes:
 * - a=T (transmit and display)
 * - f=32 (RGBA format)
 * - s=width, v=height
 * - t=d (direct transmission)
 * - i=imageId (optional)
 * - p=placementId (optional)
 * - m=1 (more data follows) or m=0 (last chunk)
 */
function encodeKittyGraphics(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	imageId?: number,
	placementId?: number,
	zIndex?: number,
	cols?: number,
	rows?: number,
): string {
	// Convert to base64
	const base64 = Buffer.from(data).toString("base64");

	// Kitty protocol has a chunk size limit (4096 bytes for the payload)
	const CHUNK_SIZE = 4096;
	const chunks: string[] = [];

	for (let i = 0; i < base64.length; i += CHUNK_SIZE) {
		const chunk = base64.slice(i, i + CHUNK_SIZE);
		const isLast = i + CHUNK_SIZE >= base64.length;

		if (i === 0) {
			// First chunk includes full control data
			let control = `a=T,f=32,s=${width},v=${height},t=d`;
			if (imageId !== undefined) control += `,i=${imageId}`;
			if (placementId !== undefined) control += `,p=${placementId}`;
			if (zIndex !== undefined) control += `,z=${zIndex}`;
			if (cols && rows) control += `,c=${cols},r=${rows}`;
			if (!isLast) control += ",m=1";

			chunks.push(`\x1b_G${control};${chunk}\x1b\\`);
		} else {
			// Continuation chunks
			const m = isLast ? "m=0" : "m=1";
			chunks.push(`\x1b_G${m};${chunk}\x1b\\`);
		}
	}

	return chunks.join("");
}

/**
 * Delete a Kitty graphics image by ID
 */
export function deleteKittyImage(imageId: number): string {
	return `\x1b_Ga=d,d=I,i=${imageId}\x1b\\`;
}

/**
 * Delete all Kitty graphics images
 */
export function deleteAllKittyImages(): string {
	return "\x1b_Ga=d,d=A\x1b\\";
}

// =============================================================================
// Airfoil Rendering
// =============================================================================

// 3x5 bitmap font — just what the chart labels need: digits, `.` `-` `/`, and a
// few caps for the legend / axis title. Each glyph is 5 rows of 3 bits (MSB left).
const FONT3x5: Record<string, number[]> = {
	"0": [0b111, 0b101, 0b101, 0b101, 0b111],
	"1": [0b010, 0b110, 0b010, 0b010, 0b111],
	"2": [0b111, 0b001, 0b111, 0b100, 0b111],
	"3": [0b111, 0b001, 0b111, 0b001, 0b111],
	"4": [0b101, 0b101, 0b111, 0b001, 0b001],
	"5": [0b111, 0b100, 0b111, 0b001, 0b111],
	"6": [0b111, 0b100, 0b111, 0b101, 0b111],
	"7": [0b111, 0b001, 0b010, 0b010, 0b010],
	"8": [0b111, 0b101, 0b111, 0b101, 0b111],
	"9": [0b111, 0b101, 0b111, 0b001, 0b111],
	".": [0b000, 0b000, 0b000, 0b000, 0b010],
	":": [0b000, 0b010, 0b000, 0b010, 0b000],
	"-": [0b000, 0b000, 0b111, 0b000, 0b000],
	"/": [0b001, 0b001, 0b010, 0b100, 0b100],
	"*": [0b000, 0b101, 0b010, 0b101, 0b000],
	C: [0b111, 0b100, 0b100, 0b100, 0b111],
	P: [0b111, 0b101, 0b111, 0b100, 0b100],
	X: [0b101, 0b101, 0b010, 0b101, 0b101],
	U: [0b101, 0b101, 0b101, 0b101, 0b111],
	L: [0b100, 0b100, 0b100, 0b100, 0b111], // distinct from '1' (no top serif)
	O: [0b111, 0b101, 0b101, 0b101, 0b111],
	D: [0b110, 0b101, 0b101, 0b101, 0b110],
	M: [0b101, 0b111, 0b111, 0b101, 0b101],
	// Remaining uppercase A-Z so arbitrary axis titles render (alpha, Re, x/c …).
	A: [0b010, 0b101, 0b111, 0b101, 0b101],
	B: [0b110, 0b101, 0b110, 0b101, 0b110],
	E: [0b111, 0b100, 0b110, 0b100, 0b111],
	F: [0b111, 0b100, 0b110, 0b100, 0b100],
	G: [0b011, 0b100, 0b101, 0b101, 0b011],
	H: [0b101, 0b101, 0b111, 0b101, 0b101],
	I: [0b111, 0b010, 0b010, 0b010, 0b111],
	J: [0b001, 0b001, 0b001, 0b101, 0b010],
	K: [0b101, 0b101, 0b110, 0b101, 0b101],
	N: [0b101, 0b111, 0b111, 0b111, 0b101],
	Q: [0b111, 0b101, 0b101, 0b111, 0b001],
	R: [0b110, 0b101, 0b110, 0b101, 0b101],
	S: [0b111, 0b100, 0b111, 0b001, 0b111],
	T: [0b111, 0b010, 0b010, 0b010, 0b010],
	V: [0b101, 0b101, 0b101, 0b101, 0b010],
	W: [0b101, 0b101, 0b111, 0b111, 0b101],
	Y: [0b101, 0b101, 0b010, 0b010, 0b010],
	Z: [0b111, 0b001, 0b010, 0b100, 0b111],
	p: [0b110, 0b101, 0b110, 0b100, 0b100],
	l: [0b100, 0b100, 0b100, 0b100, 0b111], // was a '1'-shaped glyph — 'alpha' rendered as 'A1PHA'
};

/** Minimal blendable raster surface shared by Kitty and Sixel helpers. */
export interface BlendableBuffer {
	readonly width: number;
	readonly height: number;
	blendPixel(x: number, y: number, r: number, g: number, b: number, a: number): void;
}

/** Draw a short string with the 3x5 font; each font-pixel is `scale` px square. */
export function drawText(
	buf: BlendableBuffer,
	text: string,
	x: number,
	y: number,
	scale: number,
	r: number,
	g: number,
	b: number,
): void {
	let cx = Math.round(x);
	const top = Math.round(y);
	for (const ch of text) {
		const glyph = FONT3x5[ch] ?? FONT3x5[ch.toUpperCase()];
		if (glyph) {
			for (let row = 0; row < 5; row++) {
				for (let col = 0; col < 3; col++) {
					if (glyph[row] & (1 << (2 - col))) {
						for (let dy = 0; dy < scale; dy++) {
							for (let dx = 0; dx < scale; dx++) {
								buf.blendPixel(
									cx + col * scale + dx,
									top + row * scale + dy,
									r,
									g,
									b,
									255,
								);
							}
						}
					}
				}
			}
		}
		cx += 4 * scale; // 3 wide + 1 spacing
	}
}

/** Format the rendered vertical-to-horizontal scale ratio ("1:1" or "Y X3.0"). */
export function formatAirfoilScaleLabel(scaleX: number, scaleY: number): string {
	if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
		return "";
	}
	const ratio = scaleY / scaleX;
	if (Math.abs(ratio - 1) < 0.05) return "1:1";
	return `Y X${ratio.toFixed(1)}`;
}

/** Paint a subtle scale indicator in the bottom-right corner when space allows. */
export function drawAirfoilScaleBadge(
	buf: BlendableBuffer,
	scaleX: number,
	scaleY: number,
	enabled = true,
): void {
	if (!enabled || buf.width < 120 || buf.height < 48) return;
	const label = formatAirfoilScaleLabel(scaleX, scaleY);
	if (!label) return;
	const scale = buf.height >= 160 ? 2 : 1;
	const textWidth = label.length * 4 * scale;
	const x = Math.max(2, buf.width - textWidth - Math.max(4, Math.round(buf.width * 0.02)));
	const y = Math.max(2, buf.height - 5 * scale - Math.max(3, Math.round(buf.height * 0.03)));
	drawText(buf, label, x, y, scale, 130, 145, 165);
}

/**
 * Like drawText but with simple sub/superscript markup: `_x` draws `x` smaller
 * and lowered (subscript), `^x` smaller and raised (superscript). So "C_p" reads
 * as a proper C with a subscript p — not inline "Cp".
 */
function drawLabel(
	buf: PixelBuffer,
	text: string,
	x: number,
	y: number,
	scale: number,
	r: number,
	g: number,
	b: number,
): number {
	const sub = Math.max(1, scale - 1);
	let cx = Math.round(x);
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if ((ch === "_" || ch === "^") && i + 1 < text.length) {
			const c = text[i + 1];
			i++;
			// subscript drops below the baseline; superscript rides above the top.
			const yy =
				ch === "_" ? y + (5 * scale - 5 * sub) + scale : y - sub;
			drawText(buf, c, cx, yy, sub, r, g, b);
			cx += 4 * sub;
		} else {
			drawText(buf, ch, cx, y, scale, r, g, b);
			cx += 4 * scale;
		}
	}
	return cx; // x after the label, so callers can place a unit/suffix
}

function drawHLine(
	buf: PixelBuffer,
	x0: number,
	x1: number,
	y: number,
	r: number,
	g: number,
	b: number,
	a: number,
): void {
	const yy = Math.round(y);
	for (let x = Math.round(x0); x <= Math.round(x1); x++)
		buf.blendPixel(x, yy, r, g, b, a);
}

function drawVLine(
	buf: PixelBuffer,
	x: number,
	y0: number,
	y1: number,
	r: number,
	g: number,
	b: number,
	a: number,
): void {
	const xx = Math.round(x);
	for (let y = Math.round(y0); y <= Math.round(y1); y++)
		buf.blendPixel(xx, y, r, g, b, a);
}

/** A "nice" round step (1/2/5 × 10^n) for ~`target` ticks across `range`. */
function niceStep(range: number, target: number): number {
	if (range <= 0) return 1;
	const rough = range / target;
	const mag = 10 ** Math.floor(Math.log10(rough));
	const norm = rough / mag;
	return (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
}

/** One labelled curve for {@link renderGraphPaperPlot}. */
export interface PlotSeries {
	x: number[];
	y: number[];
	color: string; // hex
	label?: string; // legend key (omit to hide from legend)
}

/** Pixel bounds of a plot's data area (axes sit on its edges). */
export interface PlotBox {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface PlotStyle {
	fs?: number; // font scale (default derived from box height)
	xRange?: [number, number]; // else auto from data
	yRange?: [number, number]; // else auto (padded) from data
	yTitle?: string; // drawLabel markup, top-left above the box (e.g. "-C_p")
	xTitle?: string; // centred below the box (e.g. "x/c", "α")
	zeroLineX?: boolean; // emphasise x=0
	zeroLineY?: boolean; // emphasise y=0
	legend?: boolean;
	yPad?: number; // fractional y padding when auto-ranging (default 0.08)
}

/** Nice round tick values in [lo, hi] at `step`. */
function ticksFor(lo: number, hi: number, step: number): number[] {
	const out: number[] = [];
	for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step)
		out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
	return out;
}

/** Format a tick to the precision implied by its step. */
function fmtTick(v: number, step: number): string {
	const prec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
	return (Math.abs(v) < step * 1e-6 ? 0 : v).toFixed(prec);
}

/**
 * Generic graph-paper XY plot into a pixel buffer — the shared foundation for
 * every AeroTUI kitty plot (Cp, polars, boundary layer, inverse design). `box`
 * is the data area (axes on its edges); value labels and titles are drawn just
 * outside it, so a caller that needs the x-axis to line up with something else
 * (e.g. the airfoil under a Cp plot) just passes a matching left/right. Faint
 * grid at nice steps, fixed-width value labels, optional zero lines, any number
 * of overlaid series, and a top-right legend keyed off each series' `label`.
 */
export function renderGraphPaperPlot(
	buf: PixelBuffer,
	series: PlotSeries[],
	box: PlotBox,
	style: PlotStyle = {},
): void {
	const data = series.filter((s) => s.x.length > 1 && s.y.length > 1);
	if (!data.length || box.right - box.left < 24 || box.bottom - box.top < 24)
		return;

	const fs = style.fs ?? Math.max(2, Math.round((box.bottom - box.top) / 150));
	const gh = 5 * fs; // glyph height
	const lw = Math.max(1, Math.round(fs / 2)); // line thickness

	const xs = data.flatMap((s) => s.x).filter(Number.isFinite);
	const ys = data.flatMap((s) => s.y).filter(Number.isFinite);
	if (xs.length < 2 || ys.length < 2) return;
	const xLo = style.xRange?.[0] ?? Math.min(...xs);
	const xHi = style.xRange?.[1] ?? Math.max(...xs);
	let yLo = style.yRange?.[0] ?? Math.min(...ys);
	let yHi = style.yRange?.[1] ?? Math.max(...ys);
	if (!style.yRange) {
		const p = (yHi - yLo) * (style.yPad ?? 0.08) || 0.2;
		yLo -= p;
		yHi += p;
	}
	const xSpan = xHi - xLo || 1;
	const ySpan = yHi - yLo || 1;
	const xToPx = (x: number): number =>
		box.left + ((x - xLo) / xSpan) * (box.right - box.left);
	const yToPy = (y: number): number =>
		box.bottom - ((y - yLo) / ySpan) * (box.bottom - box.top);

	const grid = [40, 44, 58];
	const axisC = [110, 116, 134];
	const lblC = [170, 176, 200];

	// Vertical grid + x value labels (centred below the box, clamped inside the
	// buffer and spaced so adjacent multi-digit ticks never overlap on narrow panes).
	const xStep = niceStep(xSpan, 5);
	const xLabelGap = Math.max(4, 2 * fs);
	let lastXLabelRight = -Infinity;
	for (const xt of ticksFor(xLo, xHi, xStep)) {
		const px = xToPx(xt);
		if (px < box.left - 0.5 || px > box.right + 0.5) continue;
		drawVLine(buf, px, box.top, box.bottom, grid[0], grid[1], grid[2], 170);
		const lbl = fmtTick(xt, xStep);
		const lblW = lbl.length * 4 * fs;
		const lx = Math.max(1, Math.min(buf.width - lblW - 2, px - lblW / 2));
		if (lx >= lastXLabelRight + xLabelGap) {
			drawText(buf, lbl, lx, box.bottom + 4, fs, lblC[0], lblC[1], lblC[2]);
			lastXLabelRight = lx + lblW;
		}
	}
	// Horizontal grid + y value labels (right-aligned, just left of the box).
	const yStep = niceStep(ySpan, 5);
	const yLabelGap = Math.max(2, fs);
	let lastYLabelTop = Infinity;
	for (const yt of ticksFor(yLo, yHi, yStep)) {
		const py = yToPy(yt);
		if (py < box.top - 0.5 || py > box.bottom + 0.5) continue;
		drawHLine(buf, box.left, box.right, py, grid[0], grid[1], grid[2], 170);
		const lbl = fmtTick(yt, yStep);
		const ly = Math.max(1, Math.min(buf.height - gh - 1, py - gh / 2));
		if (ly + gh + yLabelGap <= lastYLabelTop) {
			drawText(buf, lbl, Math.max(1, box.left - 3 - lbl.length * 4 * fs), ly, fs, lblC[0], lblC[1], lblC[2]);
			lastYLabelTop = ly;
		}
	}

	// Axis frame (left + bottom) + optional zero lines, brighter.
	for (let k = 0; k < lw; k++)
		drawVLine(buf, box.left + k, box.top, box.bottom, axisC[0], axisC[1], axisC[2], 255);
	drawHLine(buf, box.left, box.right, box.bottom, axisC[0], axisC[1], axisC[2], 255);
	if (style.zeroLineY && yLo < 0 && yHi > 0)
		drawHLine(buf, box.left, box.right, yToPy(0), axisC[0], axisC[1], axisC[2], 220);
	if (style.zeroLineX && xLo < 0 && xHi > 0)
		drawVLine(buf, xToPx(0), box.top, box.bottom, axisC[0], axisC[1], axisC[2], 220);

	// Series curves.
	for (const s of data) {
		const [r, g, b] = hexToRgba(s.color);
		for (let i = 0; i < s.x.length - 1 && i < s.y.length - 1; i++) {
			if (!Number.isFinite(s.x[i]) || !Number.isFinite(s.x[i + 1]) || !Number.isFinite(s.y[i]) || !Number.isFinite(s.y[i + 1])) continue;
			drawLineAA(buf, xToPx(s.x[i]), yToPy(s.y[i]), xToPx(s.x[i + 1]), yToPy(s.y[i + 1]), r, g, b, lw + 1);
		}
	}

	// Axis titles.
	if (style.yTitle)
		drawLabel(buf, style.yTitle, Math.max(1, box.left - 17 * fs), Math.max(1, box.top - gh - 2), fs, lblC[0], lblC[1], lblC[2]);
	if (style.xTitle) {
		const w = style.xTitle.length * 4 * fs;
		drawLabel(buf, style.xTitle, (box.left + box.right) / 2 - w / 2, box.bottom + gh + 6, fs, lblC[0], lblC[1], lblC[2]);
	}

	// Legend (top-right inside the box): colour swatch + label, one per row.
	if (style.legend) {
		const sw = 6 * fs;
		let ly = box.top + 3;
		for (const s of data) {
			if (!s.label) continue;
			const [r, g, b] = hexToRgba(s.color);
			const lx = box.right - (sw + 4 + s.label.length * 4 * fs);
			for (let k = -lw; k <= lw; k++)
				drawHLine(buf, lx, lx + sw, ly + gh / 2 + k, r, g, b, 255);
			drawText(buf, s.label, lx + sw + 4, ly, fs, r, g, b);
			ly += gh + 5;
		}
	}
}

/** Options for a standalone graph-paper plot rendered to its own buffer. */
export interface KittyPlotOptions {
	width?: number;
	height?: number;
	backgroundColor?: string;
	fs?: number;
	xRange?: [number, number];
	yRange?: [number, number];
	xTitle?: string;
	yTitle?: string;
	zeroLineX?: boolean;
	zeroLineY?: boolean;
	legend?: boolean;
	/** When set, draw the airfoil outline as a small inset on the plot. */
	airfoil?: AirfoilCoordinates;
}

/**
 * Render a standalone graph-paper plot (polar, boundary layer, inverse design …)
 * to a fresh pixel buffer, reserving margins for the axis labels + titles. The
 * shared entry point the TUI plot views build on; pair with kitty wrapping to
 * place it on screen.
 */
export function renderPlotToBuffer(
	series: PlotSeries[],
	opts: KittyPlotOptions = {},
): PixelBuffer {
	const { width = 540, height = 480, backgroundColor = "#0a0a1a" } = opts;
	const buf = new PixelBuffer(width, height);
	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);
	const fs = opts.fs ?? Math.max(2, Math.round(height / 150));
	const gh = 5 * fs;
	const hasAirfoil = !!opts.airfoil && opts.airfoil.x.length > 2;
	const box: PlotBox = {
		left: Math.round((opts.yTitle ? 20 : 18) * fs),
		// Two glyph-rows of headroom when a y-title exists — one row collided
		// with the top tick label ("C_M" printed over "-0.015").
		top: Math.round(opts.yTitle ? 2 * gh + 8 : height * 0.05),
		right: Math.round(width - width * 0.03),
		// With an airfoil, shrink the graph to the top ~62% and leave the bottom
		// for a full-width airfoil section (graph on top, section underneath).
		bottom: hasAirfoil
			? Math.round(height * 0.62)
			: Math.round(height - (gh + 8 + (opts.xTitle ? gh + 4 : 0))),
	};
	// No plottable series but an airfoil → an airfoil-only buffer (the data view's
	// filler): draw the section large + centred and skip the empty graph.
	const hasData = series.some((s) => s.x.length > 1 && s.y.length > 1);
	if (!hasData && hasAirfoil && opts.airfoil) {
		drawAirfoilBand(
			buf,
			opts.airfoil,
			Math.round(width * 0.06),
			Math.round(width * 0.94),
			Math.round(height * 0.14),
			Math.round(height * 0.86),
		);
		return buf;
	}
	renderGraphPaperPlot(buf, series, box, {
		fs,
		xRange: opts.xRange,
		yRange: opts.yRange,
		xTitle: opts.xTitle,
		yTitle: opts.yTitle,
		zeroLineX: opts.zeroLineX,
		zeroLineY: opts.zeroLineY,
		legend: opts.legend,
	});
	// Optional airfoil section, full-width in a band UNDER the graph (below the
	// x-axis labels/title): graph on top, the section it belongs to underneath.
	if (hasAirfoil && opts.airfoil) {
		const bandTop = box.bottom + gh + (opts.xTitle ? gh + 8 : 6) + 4;
		drawAirfoilBand(buf, opts.airfoil, box.left, box.right, bandTop, Math.round(height * 0.97));
	}
	return buf;
}

/** Draw the airfoil outline full-width into a band [top,bottom] of `buf`. */
function drawAirfoilBand(
	buf: PixelBuffer,
	coords: AirfoilCoordinates,
	left: number,
	right: number,
	top: number,
	bottom: number,
): void {
	if (bottom - top < 8) return;
	const smooth = interpolateArcLength(coords, 600);
	const minX = Math.min(...smooth.x);
	const maxX = Math.max(...smooth.x);
	const minY = Math.min(...smooth.y);
	const maxY = Math.max(...smooth.y);
	const xSpan = maxX - minX || 1;
	const ySpan = maxY - minY || 0.1;
	const w = right - left;
	const h = bottom - top;
	const sx = w / xSpan;
	let sy = sx * 2.0; // emphasise thickness a touch (matches the airfoil preview)
	if (ySpan * sy > h) sy = h / ySpan;
	const offY = top + (h - ySpan * sy) / 2;
	const px = (ax: number): number => left + (ax - minX) * sx;
	const py = (ay: number): number => offY + (maxY - ay) * sy;
	// Faint dashed chord line, then the section outline.
	drawDashedLine(buf, px(minX), py(0), px(maxX), py(0), 80, 86, 104, 6, 4);
	const [r, g, b] = hexToRgba("#00ff88");
	for (let i = 0; i < smooth.x.length - 1; i++) {
		drawLineAA(buf, px(smooth.x[i]), py(smooth.y[i]), px(smooth.x[i + 1]), py(smooth.y[i + 1]), r, g, b, 2);
	}
}

/** Linear-interpolate y at x along a polyline (monotonic-ish x). */
function interpAt(xs: number[], ys: number[], x: number): number {
	for (let i = 0; i < xs.length - 1; i++) {
		const a = xs[i];
		const b = xs[i + 1];
		if ((x >= a && x <= b) || (x >= b && x <= a)) {
			const t = b === a ? 0 : (x - a) / (b - a);
			return ys[i] + t * (ys[i + 1] - ys[i]);
		}
	}
	return ys[ys.length - 1] ?? 0;
}

/**
 * XFOIL "CPV"-style pressure-vector view: the airfoil with a vector at each
 * surface station drawn NORMAL to the surface, length ∝ -Cp (suction points
 * outward, pressure inward). Upper cyan, lower orange.
 */
export function renderCpVectorsToBuffer(
	coords: AirfoilCoordinates,
	cp: CpDistribution,
	opts: { width?: number; height?: number; backgroundColor?: string } = {},
): PixelBuffer {
	const { width = 620, height = 460, backgroundColor = "#0a0a1a" } = opts;
	const buf = new PixelBuffer(width, height);
	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	const smooth = interpolateArcLength(coords, 600);
	const minX = Math.min(...smooth.x);
	const maxX = Math.max(...smooth.x);
	const xSpan = maxX - minX || 1;
	const marginX = width * 0.1;
	const sx = (width - 2 * marginX) / xSpan;
	const thick = 2.0; // emphasise thickness so the section reads
	const cy = height * 0.5;
	const px = (x: number): number => marginX + (x - minX) * sx;
	const py = (y: number): number => cy - y * sx * thick;

	// Split the section into upper / lower at the leading edge (min x).
	let leIdx = 0;
	for (let i = 1; i < smooth.x.length; i++)
		if (smooth.x[i] < smooth.x[leIdx]) leIdx = i;
	const upX = smooth.x.slice(0, leIdx + 1);
	const upY = smooth.y.slice(0, leIdx + 1);
	const loX = smooth.x.slice(leIdx);
	const loY = smooth.y.slice(leIdx);

	const allCp = [...cp.cpUpper, ...cp.cpLower].filter(Number.isFinite);
	const maxAbs = Math.max(0.2, ...allCp.map(Math.abs));
	const vScale = (height * 0.3) / maxAbs;

	// Draw the surface-normal vectors. Iterate the section points (sampled) and
	// interpolate Cp at each from the distribution.
	const drawVectors = (
		xs: number[],
		ys: number[],
		cpVals: number[],
		outwardUp: boolean,
		hex: string,
	): void => {
		const [r, g, b] = hexToRgba(hex);
		const step = Math.max(1, Math.floor(xs.length / 36));
		for (let i = 1; i < xs.length - 1; i += step) {
			const cpVal = interpAt(cp.x, cpVals, xs[i]);
			if (!Number.isFinite(cpVal)) continue;
			const ptX = px(xs[i]);
			const ptY = py(ys[i]);
			let nX = -(py(ys[i + 1]) - py(ys[i - 1]));
			let nY = px(xs[i + 1]) - px(xs[i - 1]);
			const nLen = Math.hypot(nX, nY) || 1;
			nX /= nLen;
			nY /= nLen;
			// Outward: up = screen-y negative for the upper surface, down for lower.
			if (outwardUp ? nY > 0 : nY < 0) {
				nX = -nX;
				nY = -nY;
			}
			const len = -cpVal * vScale; // suction (Cp<0) → outward
			drawLineAA(buf, ptX, ptY, ptX + nX * len, ptY + nY * len, r, g, b, 1);
		}
	};
	drawVectors(upX, upY, cp.cpUpper, true, "#00d0ff");
	drawVectors(loX, loY, cp.cpLower, false, "#ff9030");

	// Section outline on top of the vectors.
	const [aR, aG, aB] = hexToRgba("#00ff88");
	for (let i = 0; i < smooth.x.length - 1; i++)
		drawLineAA(buf, px(smooth.x[i]), py(smooth.y[i]), px(smooth.x[i + 1]), py(smooth.y[i + 1]), aR, aG, aB, 2);

	// Title.
	drawLabel(buf, "C_p vectors", 4, 3, Math.max(2, Math.round(height / 150)), 170, 176, 200);
	return buf;
}

/**
 * Draw an XFOIL-style -Cp distribution into the top of the buffer (suction up).
 * Thin wrapper over {@link renderGraphPaperPlot}: plots -Cp so suction reads up,
 * sharing the airfoil's left edge + width so the x/c axes line up. `afTop` is
 * where the airfoil band begins.
 */
function drawCpOverlay(
	buf: PixelBuffer,
	cp: CpDistribution,
	leftMargin: number,
	plotWidth: number,
	minX: number,
	xSpan: number,
	afTop: number,
	fs: number,
): void {
	const gh = 5 * fs;
	const cpTop = buf.height * 0.05 + gh + 4; // title row above
	const cpBot = afTop - (gh + 5); // x-label row below
	if (cpBot - cpTop <= 16) return;
	renderGraphPaperPlot(
		buf,
		[
			{ x: cp.x, y: cp.cpUpper.map((v) => -v), color: "#00d0ff", label: "UP" },
			{ x: cp.x, y: cp.cpLower.map((v) => -v), color: "#ff9030", label: "LO" },
		],
		{ left: leftMargin, top: cpTop, right: leftMargin + plotWidth, bottom: cpBot },
		{ fs, xRange: [minX, minX + xSpan], yTitle: "-C_p", zeroLineY: true, legend: true },
	);
}

export function renderAirfoilToBuffer(
	coords: AirfoilCoordinates,
	options: KittyRenderOptions,
): PixelBuffer {
	const {
		width = 400,
		height = 150,
		showChord = true,
		lineColor = "#00ff88",
		chordColor = "#666666",
		backgroundColor = "#0a0a1a",
		lineWidth = 2,
		interpolationPoints = 1200,
		cp,
		trueScale = false,
		showScaleLabel = true,
	} = options;

	const buf = new PixelBuffer(width, height);

	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	const smooth = interpolateArcLength(coords, interpolationPoints);

	const minY = Math.min(...smooth.y);
	const maxY = Math.max(...smooth.y);
	const minX = Math.min(...smooth.x);
	const maxX = Math.max(...smooth.x);
	const xSpan = maxX - minX || 1;
	const ySpan = maxY - minY || 0.1;

	const marginY = height * 0.04;

	// With a Cp overlay, leave a left gutter for the -Cp value labels and push the
	// airfoil into a band at the bottom so the -Cp curves get the top of the frame.
	const hasCp = !!cp && cp.x.length > 1 && cp.cpUpper.length > 1;
	// Label glyphs scale with the image height so they stay legible (and anti-alias
	// when the caller renders at higher resolution); the gutter holds ~4-char
	// -Cp values ("-1.0"), each glyph being 4*fs wide.
	const labelScale = hasCp ? Math.max(2, Math.round(height / 170)) : 0;
	const leftMargin = width * 0.02 + 17 * labelScale;
	const rightMargin = width * 0.03;
	const plotWidth = width - leftMargin - rightMargin;
	const afTop = hasCp ? height * 0.66 : marginY;
	const afBot = height - marginY;
	const afPlotHeight = afBot - afTop;

	// Emphasise thickness a touch so a thin section still reads as an airfoil
	// (not the ~5x stretch that made a 12% section look like a raindrop); clamp
	// so it never overflows its band, and centre what's left.
	const THICKNESS_EMPHASIS = trueScale ? 1.0 : hasCp ? 2.0 : 3.0;
	let scaleX = plotWidth / xSpan;
	let scaleY = scaleX * THICKNESS_EMPHASIS;
	if (ySpan * scaleY > afPlotHeight) {
		scaleY = afPlotHeight / ySpan;
		if (trueScale) scaleX = scaleY;
	}
	const drawnWidth = xSpan * scaleX;
	const offsetX = leftMargin + (plotWidth - drawnWidth) / 2;
	const drawnHeight = ySpan * scaleY;
	const offsetY = afTop + (afPlotHeight - drawnHeight) / 2;

	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = offsetX + (ax - minX) * scaleX;
		const py = offsetY + (maxY - ay) * scaleY;
		return [px, py];
	};

	// -Cp curves first (behind the airfoil line), in the top region.
	if (hasCp && cp) {
		drawCpOverlay(buf, cp, leftMargin, plotWidth, minX, xSpan, afTop, labelScale);
	}

	if (showChord) {
		const [chordR, chordG, chordB] = hexToRgba(chordColor);
		const [cx0, cy0] = toPixel(0, 0);
		const [cx1, cy1] = toPixel(1, 0);
		drawDashedLine(buf, cx0, cy0, cx1, cy1, chordR, chordG, chordB, 8, 4);
	}

	const [lineR, lineG, lineB] = hexToRgba(lineColor);

	for (let i = 0; i < smooth.x.length - 1; i++) {
		const [x0, y0] = toPixel(smooth.x[i], smooth.y[i]);
		const [x1, y1] = toPixel(smooth.x[i + 1], smooth.y[i + 1]);
		drawLineAA(buf, x0, y0, x1, y1, lineR, lineG, lineB, lineWidth);
	}

	const [firstX, firstY] = toPixel(smooth.x[0], smooth.y[0]);
	const [lastX, lastY] = toPixel(
		smooth.x[smooth.x.length - 1],
		smooth.y[smooth.y.length - 1],
	);
	if (Math.abs(firstX - lastX) > 2 || Math.abs(firstY - lastY) > 2) {
		drawLineAA(buf, lastX, lastY, firstX, firstY, lineR, lineG, lineB, lineWidth);
	}

	if (smooth.x.length > 0) {
		drawAirfoilScaleBadge(buf, scaleX, scaleY, showScaleLabel);
	}

	return buf;
}

// =============================================================================
// Main Export
// =============================================================================

/**
 * Render airfoil as Kitty graphics protocol escape sequence
 */
export function renderKitty(
	coords: AirfoilCoordinates,
	options: KittyRenderOptions = {},
): string {
	const { imageId, placementId, zIndex, cols, rows } = options;

	const buf = renderAirfoilToBuffer(coords, options);
	return encodeKittyGraphics(buf.data, buf.width, buf.height, imageId, placementId, zIndex, cols, rows);
}

/** Options for positioned Kitty rendering */
export interface PositionedKittyOptions extends KittyRenderOptions {
	/** Terminal row (1-indexed) */
	row: number;
	/** Terminal column (1-indexed) */
	col: number;
	/** Z-index for layering (default 0, positive = above text) */
	zIndex?: number;
}

/**
 * Render airfoil as Kitty graphics at a specific screen position.
 *
 * This outputs the image directly at the specified row/column, bypassing
 * any TUI framework. The image can be layered above or below text using zIndex.
 *
 * @param coords - Airfoil coordinates
 * @param options - Rendering options including position
 * @returns Escape sequence to display image at position
 */
export function renderKittyPositioned(
	coords: AirfoilCoordinates,
	options: PositionedKittyOptions,
): string {
	const {
		row,
		col,
		zIndex = 0,
		imageId = Date.now() % 65535,
		width = 350,
		height = 120,
		cols,
		rows,
	} = options;

	const buf = renderAirfoilToBuffer(coords, { ...options, width, height });
	return bufferToPositionedKitty(buf, row, col, zIndex, imageId, cols, rows);
}

/** Wrap an already-rendered pixel buffer into a positioned kitty image escape. */
function bufferToPositionedKitty(
	buf: PixelBuffer,
	row: number,
	col: number,
	zIndex: number,
	imageId: number,
	cols?: number,
	rows?: number,
): string {
	// kitty reads exactly s×v×4 bytes (f=32 RGBA per the header below). If the
	// buffer's byte count disagrees — a malformed/partial frame from a painter —
	// pad with zeros / truncate to the exact size so kitty renders a FULL frame
	// instead of a torn/truncated one. Mirrors the sixel path (rgbaToPositionedSixel);
	// keeps both protocols identical on a bad buffer. Fast path (equal) allocates nothing.
	const need = buf.width * buf.height * 4;
	let bytes = Buffer.from(buf.data.buffer as ArrayBuffer, buf.data.byteOffset, buf.data.byteLength);
	if (bytes.length !== need) {
		const fixed = Buffer.alloc(need);
		bytes.copy(fixed, 0, 0, Math.min(bytes.length, need));
		bytes = fixed;
	}
	// zlib-compress the RGBA (kitty o=z) — a mostly-flat render (dark background +
	// thin lines) shrinks ~20-50×, so the per-paint terminal write drops from
	// megabytes to a few KB → smooth live editing. MUST be node:zlib (real zlib
	// header, 0x78…); Bun.deflateSync emits RAW deflate which kitty rejects with
	// Z_DATA_ERROR and paints nothing. level:1 keeps the compress itself cheap.
	const compressed = deflateSync(bytes, { level: 1 });
	const base64 = compressed.toString("base64");
	const saveCursor = "\x1b[s";
	const moveCursor = `\x1b[${row};${col}H`;
	const restoreCursor = "\x1b[u";
	const chunks: string[] = [];
	const CHUNK_SIZE = 4096;
	for (let i = 0; i < base64.length; i += CHUNK_SIZE) {
		const chunk = base64.slice(i, i + CHUNK_SIZE);
		const isLast = i + CHUNK_SIZE >= base64.length;
		if (i === 0) {
			// a=T transmit+display, f=32 RGBA, o=z zlib-compressed, t=d direct, z
			// z-index (above text), c=/r= size in cells so kitty scales to the box.
			let ctrl = `a=T,f=32,o=z,t=d,s=${buf.width},v=${buf.height},i=${imageId},z=${zIndex}`;
			if (cols && rows) ctrl += `,c=${cols},r=${rows}`;
			if (!isLast) ctrl += ",m=1";
			chunks.push(`\x1b_G${ctrl};${chunk}\x1b\\`);
		} else {
			chunks.push(`\x1b_G${isLast ? "m=0" : "m=1"};${chunk}\x1b\\`);
		}
	}
	return saveCursor + moveCursor + chunks.join("") + restoreCursor;
}

/**
 * Transmit a raw RGBA image (e.g. a GPU render) to the terminal as a positioned
 * kitty graphic, scaled to fit `cols`×`rows` cells. Reuses the chunked transport.
 */
export function rgbaToPositionedKitty(
	image: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	row: number,
	col: number,
	opts: { cols?: number; rows?: number; zIndex?: number; imageId?: number } = {},
): string {
	return bufferToPositionedKitty(
		image as PixelBuffer,
		row,
		col,
		opts.zIndex ?? 0,
		opts.imageId ?? Math.floor(Math.random() * 60000) + 1000,
		opts.cols,
		opts.rows,
	);
}

/** Options to place a standalone graph-paper plot as a kitty image. */
export interface PositionedPlotOptions extends KittyPlotOptions {
	row: number;
	col: number;
	cols?: number;
	rows?: number;
	zIndex?: number;
	imageId?: number;
}

/**
 * Render plot series to a positioned kitty image — the TUI bridge for standalone
 * polar/BL/Cp plot views. Mirrors {@link renderKittyPositioned} but for plots.
 */
export function renderPlotKittyPositioned(
	series: PlotSeries[],
	options: PositionedPlotOptions,
): string {
	const {
		row,
		col,
		cols,
		rows,
		zIndex = 0,
		imageId = Date.now() % 65535,
	} = options;
	const buf = renderPlotToBuffer(series, options);
	return bufferToPositionedKitty(buf, row, col, zIndex, imageId, cols, rows);
}

// =============================================================================
// STL wireframe — drawn as a kitty graphic (anti-aliased), exactly like the
// airfoil, so the VSP 3D view gets the same crisp rendering + save/window keys.
// =============================================================================

/** Options for a kitty-rendered STL wireframe. */
export interface WireframeKittyOptions {
	width?: number;
	height?: number;
	backgroundColor?: string;
	color?: string;
	lineWidth?: number;
	yaw?: number; // rotation about the vertical axis (radians)
	pitch?: number; // rotation about the horizontal axis (radians)
}

/** Render an STL mesh to a PixelBuffer as an anti-aliased wireframe (kitty-ready). */
export function renderWireframeToBuffer(
	triangles: Triangle[],
	opts: WireframeKittyOptions = {},
): PixelBuffer {
	const width = opts.width ?? 800;
	const height = opts.height ?? 600;
	const buf = new PixelBuffer(width, height);
	const [br, bgc, bb] = hexToRgba(opts.backgroundColor ?? "#0a0a1a");
	buf.fill(br, bgc, bb, 255);
	const edges = projectEdges(triangles, opts.yaw ?? 0.6, opts.pitch ?? 0.5);
	const [r, g, b] = hexToRgba(opts.color ?? "#00d0ff");
	const m = 0.06;
	const px = (nx: number): number => (m + nx * (1 - 2 * m)) * (width - 1);
	// Flip Y so +Y points up on screen.
	const py = (ny: number): number => (m + (1 - ny) * (1 - 2 * m)) * (height - 1);
	const lw = opts.lineWidth ?? Math.max(1, Math.round(height / 360));
	for (const e of edges)
		drawLineAA(buf, px(e.ax), py(e.ay), px(e.bx), py(e.by), r, g, b, lw);
	return buf;
}

/** Positioned kitty image of an STL wireframe — placed like the airfoil/plots. */
export function renderWireframeKittyPositioned(
	triangles: Triangle[],
	options: WireframeKittyOptions & {
		row: number;
		col: number;
		cols?: number;
		rows?: number;
		zIndex?: number;
		imageId?: number;
	},
): string {
	const {
		row,
		col,
		cols,
		rows,
		zIndex = 0,
		imageId = Date.now() % 65535,
	} = options;
	const buf = renderWireframeToBuffer(triangles, options);
	return bufferToPositionedKitty(buf, row, col, zIndex, imageId, cols, rows);
}

/** Positioned kitty image of the CPV pressure-vector view. */
export function renderCpVectorsKittyPositioned(
	coords: AirfoilCoordinates,
	cp: CpDistribution,
	options: PositionedPlotOptions,
): string {
	const {
		row,
		col,
		cols,
		rows,
		zIndex = 0,
		imageId = Date.now() % 65535,
	} = options;
	const buf = renderCpVectorsToBuffer(coords, cp, options);
	return bufferToPositionedKitty(buf, row, col, zIndex, imageId, cols, rows);
}

/**
 * Render airfoil comparison as Kitty graphics
 */
/**
 * Render two overlaid airfoils (original dim, modified bright) to a pixel buffer —
 * the protocol-agnostic core shared by the kitty comparison and the sixel path.
 */
export function renderComparisonToBuffer(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: KittyRenderOptions = {},
): PixelBuffer {
	const {
		width = 400,
		height = 150,
		showChord = true,
		backgroundColor = "#0a0a1a",
		lineWidth = 2,
		interpolationPoints = 1200,
		trueScale = false,
		showScaleLabel = true,
	} = options;

	const buf = new PixelBuffer(width, height);

	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	const origSmooth = interpolateArcLength(original, interpolationPoints);
	const modSmooth = interpolateArcLength(modified, interpolationPoints);

	const allX = [...origSmooth.x, ...modSmooth.x];
	const allY = [...origSmooth.y, ...modSmooth.y];
	const minX = Math.min(...allX);
	const maxX = Math.max(...allX);
	const minY = Math.min(...allY);
	const maxY = Math.max(...allY);
	const xSpan = maxX - minX || 1;
	const ySpan = maxY - minY || 0.1;

	const marginX = width * 0.03;
	const marginY = height * 0.04;
	const plotWidth = width - 2 * marginX;
	const plotHeight = height - 2 * marginY;

	// Match the single-airfoil renderer: fill width, emphasise thickness so it
	// fills the box (not a thin lens), clamp to the box, centre vertically.
	const THICKNESS_EMPHASIS = trueScale ? 1.0 : 3.0;
	let scaleX = plotWidth / xSpan;
	let scaleY = scaleX * THICKNESS_EMPHASIS;
	if (ySpan * scaleY > plotHeight) {
		scaleY = plotHeight / ySpan;
		if (trueScale) scaleX = scaleY;
	}
	const drawnWidth = xSpan * scaleX;
	const offsetX = marginX + (plotWidth - drawnWidth) / 2;
	const drawnHeight = ySpan * scaleY;
	const offsetY = marginY + (plotHeight - drawnHeight) / 2;

	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = offsetX + (ax - minX) * scaleX;
		const py = offsetY + (maxY - ay) * scaleY;
		return [px, py];
	};

	if (showChord) {
		const [cx0, cy0] = toPixel(0, 0);
		const [cx1, cy1] = toPixel(1, 0);
		drawDashedLine(buf, cx0, cy0, cx1, cy1, 102, 102, 102, 8, 4);
	}

	// Original (dimmer)
	for (let i = 0; i < origSmooth.x.length - 1; i++) {
		const [x0, y0] = toPixel(origSmooth.x[i], origSmooth.y[i]);
		const [x1, y1] = toPixel(origSmooth.x[i + 1], origSmooth.y[i + 1]);
		drawLineAA(buf, x0, y0, x1, y1, 100, 100, 140, lineWidth);
	}

	// Modified (bright)
	for (let i = 0; i < modSmooth.x.length - 1; i++) {
		const [x0, y0] = toPixel(modSmooth.x[i], modSmooth.y[i]);
		const [x1, y1] = toPixel(modSmooth.x[i + 1], modSmooth.y[i + 1]);
		drawLineAA(buf, x0, y0, x1, y1, 0, 255, 136, lineWidth);
	}

	if (origSmooth.x.length > 0 || modSmooth.x.length > 0) {
		drawAirfoilScaleBadge(buf, scaleX, scaleY, showScaleLabel);
	}

	return buf;
}

/** Positioned/placeholder kitty image of two overlaid airfoils (compare/modify). */
export function renderKittyComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: KittyRenderOptions = {},
): string {
	const { imageId, placementId, zIndex, cols, rows } = options;
	const buf = renderComparisonToBuffer(original, modified, options);
	return encodeKittyGraphics(
		buf.data,
		buf.width,
		buf.height,
		imageId,
		placementId,
		zIndex,
		cols,
		rows,
	);
}

// =============================================================================
// Unicode Placeholder Support (for TUI integration)
// =============================================================================

/**
 * The 256 combining diacritical marks used to encode row/column positions.
 * From Kitty's rowcolumn-diacritics.txt
 */
const DIACRITICS = [
	'\u0305', '\u030D', '\u030E', '\u0310', '\u0312', '\u033D', '\u033E', '\u033F',
	'\u0346', '\u034A', '\u034B', '\u034C', '\u0350', '\u0351', '\u0352', '\u0357',
	'\u035B', '\u0363', '\u0364', '\u0365', '\u0366', '\u0367', '\u0368', '\u0369',
	'\u036A', '\u036B', '\u036C', '\u036D', '\u036E', '\u036F', '\u0483', '\u0484',
	'\u0485', '\u0486', '\u0487', '\u0592', '\u0593', '\u0594', '\u0595', '\u0597',
	'\u0598', '\u0599', '\u059C', '\u059D', '\u059E', '\u059F', '\u05A0', '\u05A1',
	'\u05A8', '\u05A9', '\u05AB', '\u05AC', '\u05AF', '\u05C4', '\u0610', '\u0611',
	'\u0612', '\u0613', '\u0614', '\u0615', '\u0616', '\u0617', '\u0657', '\u0658',
	'\u0659', '\u065A', '\u065B', '\u065D', '\u065E', '\u06D6', '\u06D7', '\u06D8',
	'\u06D9', '\u06DA', '\u06DB', '\u06DC', '\u06DF', '\u06E0', '\u06E1', '\u06E2',
	'\u06E4', '\u06E7', '\u06E8', '\u06EB', '\u06EC', '\u0730', '\u0732', '\u0733',
	'\u0735', '\u0736', '\u073A', '\u073D', '\u073F', '\u0740', '\u0741', '\u0743',
	'\u0745', '\u0747', '\u0749', '\u074A', '\u07EB', '\u07EC', '\u07ED', '\u07EE',
	'\u07EF', '\u07F0', '\u07F1', '\u07F3', '\u0816', '\u0817', '\u0818', '\u0819',
	'\u081B', '\u081C', '\u081D', '\u081E', '\u081F', '\u0820', '\u0821', '\u0822',
	'\u0823', '\u0825', '\u0826', '\u0827', '\u0829', '\u082A', '\u082B', '\u082C',
	'\u082D', '\u0951', '\u0953', '\u0954', '\u0F82', '\u0F83', '\u0F86', '\u0F87',
	'\u135D', '\u135E', '\u135F', '\u17DD', '\u193A', '\u1A17', '\u1A75', '\u1A76',
	'\u1A77', '\u1A78', '\u1A79', '\u1A7A', '\u1A7B', '\u1A7C', '\u1B6B', '\u1B6D',
	'\u1B6E', '\u1B6F', '\u1B70', '\u1B71', '\u1B72', '\u1B73', '\u1CD0', '\u1CD1',
	'\u1CD2', '\u1CDA', '\u1CDB', '\u1CE0', '\u1DC0', '\u1DC1', '\u1DC3', '\u1DC4',
	'\u1DC5', '\u1DC6', '\u1DC7', '\u1DC8', '\u1DC9', '\u1DCB', '\u1DCC', '\u1DD1',
	'\u1DD2', '\u1DD3', '\u1DD4', '\u1DD5', '\u1DD6', '\u1DD7', '\u1DD8', '\u1DD9',
	'\u1DDA', '\u1DDB', '\u1DDC', '\u1DDD', '\u1DDE', '\u1DDF', '\u1DE0', '\u1DE1',
	'\u1DE2', '\u1DE3', '\u1DE4', '\u1DE5', '\u1DE6', '\u1DFE', '\u20D0', '\u20D1',
	'\u20D4', '\u20D5', '\u20D6', '\u20D7', '\u20DB', '\u20DC', '\u20E1', '\u20E7',
	'\u20E9', '\u20F0', '\u2CEF', '\u2CF0', '\u2CF1', '\u2DE0', '\u2DE1', '\u2DE2',
	'\u2DE3', '\u2DE4', '\u2DE5', '\u2DE6', '\u2DE7', '\u2DE8', '\u2DE9', '\u2DEA',
	'\u2DEB', '\u2DEC', '\u2DED', '\u2DEE', '\u2DEF', '\u2DF0', '\u2DF1', '\u2DF2',
	'\u2DF3', '\u2DF4', '\u2DF5', '\u2DF6', '\u2DF7', '\u2DF8', '\u2DF9', '\u2DFA',
	'\u2DFB', '\u2DFC', '\u2DFD', '\u2DFE', '\u2DFF', '\uA66F', '\uA67C', '\uA67D',
	'\uA6F0', '\uA6F1', '\uA8E0', '\uA8E1', '\uA8E2', '\uA8E3', '\uA8E4', '\uA8E5',
];

/** Unicode Private Use character for Kitty image placeholders */
const PLACEHOLDER = '\u{10EEEE}';

/** Result from rendering with Unicode placeholders */
export interface PlaceholderResult {
	/** Escape sequence to upload image (send once) */
	uploadSequence: string;
	/** Array of rows containing placeholder characters (no ANSI codes) */
	placeholderGrid: string[];
	/** Array of rows, each containing per-cell placeholder strings */
	placeholderCells: string[][];
	/** Escape sequence to delete the image */
	deleteSequence: string;
	/** The image ID used */
	imageId: number;
	/** Number of rows in the grid */
	rows: number;
	/** Number of columns in the grid */
	cols: number;
	/** RGB hex color encoding the image ID (use as foreground color) */
	idColor: string;
}

/** Options for placeholder rendering */
export interface PlaceholderRenderOptions extends KittyRenderOptions {
	/** Terminal cell width in pixels (default 8) */
	cellWidth?: number;
	/** Terminal cell height in pixels (default 16) */
	cellHeight?: number;
}

/**
 * Encode image data upload + virtual placement (Unicode placeholder mode).
 *
 * Uses the canonical two-step flow from Kitty docs:
 * 1) Upload image data with a=T
 * 2) Create virtual placement with a=p,U=1,c,r
 */
function encodeVirtualPlacement(
	base64: string,
	width: number,
	height: number,
	imageId: number,
	cols: number,
	rows: number,
): string {
	const chunks: string[] = [];
	const CHUNK_SIZE = 4096;

	for (let i = 0; i < base64.length; i += CHUNK_SIZE) {
		const chunk = base64.slice(i, i + CHUNK_SIZE);
		const isFirst = i === 0;
		const isLast = i + CHUNK_SIZE >= base64.length;

		if (isFirst) {
			// q=2 = quiet mode (no terminal response)
			let ctrl = `a=T,q=2,f=32,s=${width},v=${height},i=${imageId}`;
			if (!isLast) ctrl += ',m=1';
			chunks.push(`\x1b_G${ctrl};${chunk}\x1b\\`);
		} else {
			chunks.push(`\x1b_G${isLast ? 'm=0' : 'm=1'};${chunk}\x1b\\`);
		}
	}

	// Create virtual placement for Unicode placeholders
	chunks.push(`\x1b_Ga=p,U=1,q=2,i=${imageId},c=${cols},r=${rows}\x1b\\`);

	return chunks.join('');
}

/**
 * Generate a grid of placeholder characters that the terminal will replace with the image.
 * Returns plain placeholder text WITHOUT ANSI codes - the foreground color must be set
 * externally (via OpenTUI's fg prop or similar) using the idColor from PlaceholderResult.
 */
function generatePlaceholderCells(rows: number, cols: number): string[][] {
	const cells: string[][] = [];

	for (let row = 0; row < rows; row++) {
		const line: string[] = [];
		for (let col = 0; col < cols; col++) {
			line.push(PLACEHOLDER + DIACRITICS[row] + DIACRITICS[col]);
		}
		cells.push(line);
	}

	return cells;
}

/**
 * Convert an image ID to an RGB hex color for the terminal to identify the image.
 * The Kitty protocol uses the foreground color to encode which image to display.
 */
function imageIdToColor(imageId: number): string {
	// Kitty decodes the fg colour as the 24-bit image id = R<<16 | G<<8 | B, so the
	// high byte must go in RED and the low byte in BLUE. These were swapped, which
	// scrambled (or lost) every id ≥ 256.
	const r = (imageId >> 16) & 0xFF;
	const g = (imageId >> 8) & 0xFF;
	const b = imageId & 0xFF;
	return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Render airfoil as Unicode placeholders for TUI integration.
 *
 * This is the recommended approach for displaying graphics in TUI applications.
 * The placeholder characters are treated as normal text by the TUI framework,
 * but the terminal renders the actual image where they appear.
 *
 * Usage:
 * 1. Send uploadSequence once to upload the image
 * 2. Render placeholderGrid as normal text in your TUI
 * 3. Terminal automatically displays image at placeholder positions
 * 4. Send deleteSequence when done to free memory
 *
 * @param coords - Airfoil coordinates to render
 * @param options - Rendering options including cell dimensions
 * @returns PlaceholderResult with upload sequence and placeholder grid
 */
export function renderKittyWithPlaceholders(
	coords: AirfoilCoordinates,
	options: PlaceholderRenderOptions = {},
): PlaceholderResult {
	const {
		cellWidth = 8,
		cellHeight = 16,
		imageId = Date.now() % 65535,
		width = 400,
		height = 140,
	} = options;

	// 1. Render to pixel buffer (reuse existing code)
	const buf = renderAirfoilToBuffer(coords, { ...options, width, height });

	// 2. Calculate grid size in terminal cells
	const cols = Math.ceil(buf.width / cellWidth);
	const rows = Math.ceil(buf.height / cellHeight);

	// 3. Create upload sequence with virtual placement
	const base64 = Buffer.from(buf.data).toString('base64');
	const uploadSequence = encodeVirtualPlacement(base64, buf.width, buf.height, imageId, cols, rows);

	// 4. Generate placeholder grid (plain text, no ANSI codes)
	const placeholderCells = generatePlaceholderCells(rows, cols);
	const placeholderGrid = placeholderCells.map((row) => row.join(""));

	// 5. Convert image ID to color for OpenTUI's fg prop
	const idColor = imageIdToColor(imageId);

	// 6. Delete sequence for cleanup
	const deleteSequence = `\x1b_Ga=d,d=I,i=${imageId}\x1b\\`;

	return {
		uploadSequence,
		placeholderGrid,
		placeholderCells,
		deleteSequence,
		imageId,
		rows,
		cols,
		idColor,
	};
}

export default {
	renderKitty,
	renderKittyPositioned,
	renderKittyComparison,
	renderKittyWithPlaceholders,
	deleteKittyImage,
	deleteAllKittyImages,
};

// =============================================================================
// XFOIL-style panel view: surface line + node points + perpendicular normals
// =============================================================================

/**
 * Render an airfoil with its panel nodes the way XFOIL shows paneling: the surface
 * as a smooth line, each panel node a point, and a short tick perpendicular to the
 * surface (the panel normal) at each node. Equal-ish fill of the buffer; the caller
 * sizes width/height to the host box so it scales + redraws responsively.
 */
export function renderPanelView(
	surface: AirfoilCoordinates,
	nodes: AirfoilCoordinates,
	width: number,
	height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
	const buf = new PixelBuffer(width, height);
	buf.fill(10, 10, 26, 255);
	const sx = surface.x;
	const sy = surface.y;
	if (sx.length < 3) return buf;

	let xMin = sx[0];
	let xMax = sx[0];
	let yMin = sy[0];
	let yMax = sy[0];
	for (let i = 1; i < sx.length; i++) {
		if (sx[i] < xMin) xMin = sx[i];
		if (sx[i] > xMax) xMax = sx[i];
		if (sy[i] < yMin) yMin = sy[i];
		if (sy[i] > yMax) yMax = sy[i];
	}
	const padX = 0.06 * width;
	const padY = 0.16 * height;
	const xToPx = (x: number) =>
		padX + ((x - xMin) / (xMax - xMin || 1)) * (width - 2 * padX);
	const yToPy = (y: number) =>
		height - (padY + ((y - yMin) / (yMax - yMin || 1)) * (height - 2 * padY));

	// Surface line (light grey).
	for (let i = 1; i < sx.length; i++) {
		drawLineAA(buf, xToPx(sx[i - 1]), yToPy(sy[i - 1]), xToPx(sx[i]), yToPy(sy[i]), 185, 195, 215, 1.6);
	}

	// Panel nodes: a perpendicular normal tick (cyan) + a point (green) at each.
	const nx = nodes.x;
	const ny = nodes.y;
	const half = nx.length / 2;
	const tickLen = Math.max(6, Math.round(Math.min(width, height) * 0.05));
	const dot = (cx: number, cy: number, r: number, g: number, b: number): void => {
		for (let dy = -1.5; dy <= 1.5; dy += 1) {
			for (let dx = -1.5; dx <= 1.5; dx += 1) {
				if (dx * dx + dy * dy <= 2.6) buf.blendPixel(cx + dx, cy + dy, r, g, b, 255);
			}
		}
	};
	for (let i = 0; i < nx.length; i++) {
		const pxc = xToPx(nx[i]);
		const pyc = yToPy(ny[i]);
		const a = Math.max(0, i - 1);
		const c = Math.min(nx.length - 1, i + 1);
		let tx = xToPx(nx[c]) - xToPx(nx[a]);
		let ty = yToPy(ny[c]) - yToPy(ny[a]);
		const tl = Math.hypot(tx, ty) || 1;
		tx /= tl;
		ty /= tl;
		// Perpendicular; flip so it points OUTWARD (upper nodes up, lower nodes down).
		let pnx = -ty;
		let pny = tx;
		const isUpper = i < half;
		if ((isUpper && pny > 0) || (!isUpper && pny < 0)) {
			pnx = -pnx;
			pny = -pny;
		}
		drawLineAA(buf, pxc, pyc, pxc + pnx * tickLen, pyc + pny * tickLen, 0, 200, 255, 1);
		dot(pxc, pyc, 90, 255, 150);
	}
	return buf;
}

// ── Point-distribution scene ──────────────────────────────────────────────
// A generic painter for the point-distribution editor: draw airfoil outlines,
// surface dots, and translucent vertical highlight bands, all in airfoil
// coordinate space (x ≈ chord, y ≈ thickness). The editor builds the geometry
// (rotated outlines for the α view, surface nodes for the chord view) and hands
// ready-to-draw primitives here, so this stays pure and reusable.

export interface ScenePolyline {
	x: number[];
	y: number[];
	r: number;
	g: number;
	b: number;
	thickness?: number;
}
export interface SceneDot {
	x: number;
	y: number;
	r: number;
	g: number;
	b: number;
	/** larger marker (e.g. the selected interval's points) */
	big?: boolean;
}
/** Translucent vertical band spanning a chord range [x0,x1] — the selected interval. */
export interface SceneBand {
	x0: number;
	x1: number;
	r: number;
	g: number;
	b: number;
	a: number;
}
export interface AirfoilScene {
	polylines: ScenePolyline[];
	dots: SceneDot[];
	bands: SceneBand[];
}

export function renderAirfoilScene(
	scene: AirfoilScene,
	width: number,
	height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
	const buf = new PixelBuffer(width, height);
	buf.fill(10, 10, 26, 255);
	if (width < 4 || height < 4) return buf;

	// Shared bounding box over ALL geometry so rotated outlines (α view) fit.
	let xMin = Number.POSITIVE_INFINITY;
	let xMax = Number.NEGATIVE_INFINITY;
	let yMin = Number.POSITIVE_INFINITY;
	let yMax = Number.NEGATIVE_INFINITY;
	const acc = (x: number, y: number): void => {
		if (x < xMin) xMin = x;
		if (x > xMax) xMax = x;
		if (y < yMin) yMin = y;
		if (y > yMax) yMax = y;
	};
	for (const pl of scene.polylines)
		for (let i = 0; i < pl.x.length; i++) acc(pl.x[i], pl.y[i]);
	for (const d of scene.dots) acc(d.x, d.y);
	if (!Number.isFinite(xMin)) {
		xMin = 0;
		xMax = 1;
		yMin = -0.1;
		yMax = 0.1;
	}
	// A little vertical breathing room so a near-flat foil isn't a single line.
	const yPad = Math.max(0.04, (yMax - yMin) * 0.15);
	yMin -= yPad;
	yMax += yPad;

	const padX = 0.06 * width;
	const padY = 0.1 * height;
	const spanX = xMax - xMin || 1;
	const spanY = yMax - yMin || 1;
	// Equal aspect (uniform scale), centered — so a rotation reads as a true tilt,
	// not a stretched one, and the airfoil keeps its real proportions.
	const s = Math.min((width - 2 * padX) / spanX, (height - 2 * padY) / spanY);
	const offX = (width - spanX * s) / 2;
	const offY = (height - spanY * s) / 2;
	const xToPx = (x: number): number => offX + (x - xMin) * s;
	const yToPy = (y: number): number => height - (offY + (y - yMin) * s);

	// Highlight bands first (under everything else).
	for (const bnd of scene.bands) {
		const px0 = Math.max(0, Math.round(xToPx(Math.min(bnd.x0, bnd.x1))));
		const px1 = Math.min(width - 1, Math.round(xToPx(Math.max(bnd.x0, bnd.x1))));
		for (let px = px0; px <= px1; px++)
			for (let py = 0; py < height; py++) buf.blendPixel(px, py, bnd.r, bnd.g, bnd.b, bnd.a);
	}

	// Outlines.
	for (const pl of scene.polylines) {
		for (let i = 1; i < pl.x.length; i++) {
			drawLineAA(
				buf,
				xToPx(pl.x[i - 1]),
				yToPy(pl.y[i - 1]),
				xToPx(pl.x[i]),
				yToPy(pl.y[i]),
				pl.r,
				pl.g,
				pl.b,
				pl.thickness ?? 1,
			);
		}
	}

	// Surface dots on top.
	for (const d of scene.dots) {
		const cx = xToPx(d.x);
		const cy = yToPy(d.y);
		const rad = d.big ? 2.8 : 1.9;
		const r2 = rad * rad;
		for (let dy = -3; dy <= 3; dy += 1)
			for (let dx = -3; dx <= 3; dx += 1)
				if (dx * dx + dy * dy <= r2) buf.blendPixel(cx + dx, cy + dy, d.r, d.g, d.b, 255);
	}

	return buf;
}
