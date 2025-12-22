/**
 * Kitty Graphics Protocol Airfoil Renderer
 *
 * Renders airfoils using the Kitty terminal graphics protocol.
 * Works on: kitty, Ghostty, WezTerm
 *
 * Protocol spec: https://sw.kovidgoyal.net/kitty/graphics-protocol/
 */

import type { AirfoilCoordinates } from "../core/types";
import { interpolateArcLength } from "./webgpu-airfoil-renderer";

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
	/** Unique image ID (for updates) */
	imageId?: number;
	/** Placement ID (for positioning) */
	placementId?: number;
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

class PixelBuffer {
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

function drawLineAA(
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

function renderAirfoilToBuffer(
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
	} = options;

	const buf = new PixelBuffer(width, height);

	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	const smooth = interpolateArcLength(coords, interpolationPoints);

	const minY = Math.min(...smooth.y);
	const maxY = Math.max(...smooth.y);
	const absMax = Math.max(Math.abs(minY), Math.abs(maxY));
	const yPad = absMax * 0.3;
	const yRange = (absMax + yPad) * 2;
	const yCenter = (maxY + minY) / 2;

	const marginX = width * 0.05;
	const marginY = height * 0.1;
	const plotWidth = width - 2 * marginX;
	const plotHeight = height - 2 * marginY;

	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = marginX + ax * plotWidth;
		const py = marginY + ((yCenter - ay) / yRange + 0.5) * plotHeight;
		return [px, py];
	};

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
	const { imageId, placementId } = options;

	const buf = renderAirfoilToBuffer(coords, options);
	return encodeKittyGraphics(buf.data, buf.width, buf.height, imageId, placementId);
}

/**
 * Render airfoil comparison as Kitty graphics
 */
export function renderKittyComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: KittyRenderOptions = {},
): string {
	const {
		width = 400,
		height = 150,
		showChord = true,
		backgroundColor = "#0a0a1a",
		lineWidth = 2,
		interpolationPoints = 1200,
		imageId,
		placementId,
	} = options;

	const buf = new PixelBuffer(width, height);

	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	const origSmooth = interpolateArcLength(original, interpolationPoints);
	const modSmooth = interpolateArcLength(modified, interpolationPoints);

	const allY = [...origSmooth.y, ...modSmooth.y];
	const minY = Math.min(...allY);
	const maxY = Math.max(...allY);
	const absMax = Math.max(Math.abs(minY), Math.abs(maxY));
	const yPad = absMax * 0.3;
	const yRange = (absMax + yPad) * 2;
	const yCenter = (maxY + minY) / 2;

	const marginX = width * 0.05;
	const marginY = height * 0.1;
	const plotWidth = width - 2 * marginX;
	const plotHeight = height - 2 * marginY;

	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = marginX + ax * plotWidth;
		const py = marginY + ((yCenter - ay) / yRange + 0.5) * plotHeight;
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

	return encodeKittyGraphics(buf.data, buf.width, buf.height, imageId, placementId);
}

export default {
	renderKitty,
	renderKittyComparison,
	deleteKittyImage,
	deleteAllKittyImages,
};
