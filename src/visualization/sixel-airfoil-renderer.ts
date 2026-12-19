/**
 * Sixel Airfoil Renderer
 *
 * Renders airfoils as smooth, antialiased curves using Sixel graphics protocol.
 * Works on: Windows Terminal 1.22+, iTerm2, Konsole, WezTerm, VS Code, xterm
 */

import { image2sixel } from "sixel";
import type { AirfoilCoordinates } from "../core/types";
import {
	computeFiniteYBounds,
	interpolateArcLength,
} from "./airfoil-interpolation";
import { drawAirfoilScaleBadge, rgbaToPositionedKitty } from "./kitty-airfoil-renderer";
import { encodePng } from "./png-encoder";
import type { InlineGraphicsProtocol } from "./terminal-graphics-detect";

// =============================================================================
// Types
// =============================================================================

export interface SixelRenderOptions {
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
	/** Max colors in palette (higher = better quality, larger output) */
	maxColors?: number;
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
// Pixel Buffer Operations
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

	/** Fill entire buffer with a color */
	fill(r: number, g: number, b: number, a = 255): void {
		for (let i = 0; i < this.data.length; i += 4) {
			this.data[i] = r;
			this.data[i + 1] = g;
			this.data[i + 2] = b;
			this.data[i + 3] = a;
		}
	}

	/** Set a single pixel */
	setPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
		if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
		const i = (Math.floor(y) * this.width + Math.floor(x)) * 4;
		this.data[i] = r;
		this.data[i + 1] = g;
		this.data[i + 2] = b;
		this.data[i + 3] = a;
	}

	/** Blend a pixel with alpha */
	blendPixel(x: number, y: number, r: number, g: number, b: number, a: number): void {
		if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		const i = (iy * this.width + ix) * 4;

		// Alpha blending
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

/**
 * Draw anti-aliased line using Xiaolin Wu's algorithm
 */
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
	// For thickness > 1, draw multiple parallel lines
	if (thickness > 1) {
		const dx = x1 - x0;
		const dy = y1 - y0;
		const len = Math.sqrt(dx * dx + dy * dy);
		if (len < 0.0001) return;

		// Perpendicular unit vector
		const px = -dy / len;
		const py = dx / len;

		// Draw parallel lines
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

	// First endpoint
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

	// Second endpoint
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

	// Main loop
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

/**
 * Draw dashed line
 */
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
// Airfoil Rendering
// =============================================================================

/**
 * Render airfoil coordinates to a pixel buffer
 */
function renderAirfoilToBuffer(
	coords: AirfoilCoordinates,
	options: SixelRenderOptions,
): PixelBuffer {
	const {
		width = 400,
		height = 150,
		showChord = true,
		lineColor = "#00ff88",
		chordColor = "#666666",
		backgroundColor = "#0a0a1a",
		lineWidth = 3,
		interpolationPoints = 1200,
		trueScale = false,
		showScaleLabel = true,
	} = options;

	const buf = new PixelBuffer(width, height);

	// Fill background
	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	// Interpolate for smooth curves
	const smooth = interpolateArcLength(coords, interpolationPoints);

	// Compute bounds (match Kitty's controlled vertical emphasis + 1:1 option)
	const bounds = computeFiniteYBounds(smooth.y);
	const finiteX = smooth.x.filter(Number.isFinite);
	const minX = finiteX.length > 0 ? Math.min(...finiteX) : 0;
	const maxX = finiteX.length > 0 ? Math.max(...finiteX) : 1;
	const xSpan = maxX - minX || 1;
	const ySpan = Math.max(bounds.extent * 2, 0.1);
	const yCenter = bounds.center;

	// Margins
	const marginX = width * 0.05;
	const marginY = height * 0.1;
	const plotWidth = width - 2 * marginX;
	const plotHeight = height - 2 * marginY;

	const THICKNESS_EMPHASIS = trueScale ? 1.0 : 3.0;
	let scaleX = plotWidth / xSpan;
	let scaleY = scaleX * THICKNESS_EMPHASIS;
	if (ySpan * scaleY > plotHeight) {
		scaleY = plotHeight / ySpan;
		if (trueScale) scaleX = scaleY;
	}
	const offsetX = marginX + (plotWidth - xSpan * scaleX) / 2;
	const centerPy = marginY + plotHeight / 2;

	// Transform coordinates to pixels
	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = offsetX + (ax - minX) * scaleX;
		const py = centerPy + (yCenter - ay) * scaleY;
		return [px, py];
	};

	// Draw chord line (dashed)
	if (showChord) {
		const [chordR, chordG, chordB] = hexToRgba(chordColor);
		const [cx0, cy0] = toPixel(0, 0);
		const [cx1, cy1] = toPixel(1, 0);
		drawDashedLine(buf, cx0, cy0, cx1, cy1, chordR, chordG, chordB, 8, 4);
	}

	// Draw airfoil contour
	const [lineR, lineG, lineB] = hexToRgba(lineColor);

	for (let i = 0; i < smooth.x.length - 1; i++) {
		const [x0, y0] = toPixel(smooth.x[i], smooth.y[i]);
		const [x1, y1] = toPixel(smooth.x[i + 1], smooth.y[i + 1]);
		drawLineAA(buf, x0, y0, x1, y1, lineR, lineG, lineB, lineWidth);
	}

	// Close contour at trailing edge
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
 * Render airfoil as Sixel graphics escape sequence
 *
 * @param coords Airfoil coordinates
 * @param options Rendering options
 * @returns Sixel escape sequence string ready to print to terminal
 */
export function renderSixel(
	coords: AirfoilCoordinates,
	options: SixelRenderOptions = {},
): string {
	const { maxColors = 256 } = options;

	// Render to pixel buffer
	const buf = renderAirfoilToBuffer(coords, options);

	// Convert to Sixel
	const sixelData = image2sixel(buf.data, buf.width, buf.height, maxColors, 0);

	return sixelData;
}

/**
 * Transmit a raw RGBA image (e.g. a GPU render) as a positioned sixel graphic —
 * the sixel counterpart of {@link rgbaToPositionedKitty}, for terminals that speak
 * sixel rather than kitty. Saves the cursor, moves to row/col, emits the sixel,
 * restores. The image must be fully opaque (composite overlays beforehand — sixel
 * has no z-index layering).
 */
export function rgbaToPositionedSixel(
	image: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	row: number,
	col: number,
	opts: { maxColors?: number } = {},
): string {
	const raw = image.data instanceof Uint8Array ? image.data : new Uint8Array(image.data);
	// image2sixel views the buffer as packed RGBA (Uint32) and throws
	// ("ArrayBuffer length … not a multiple of the element size") when the byte
	// count isn't exactly width*height*4. Normalise a short/long frame (pad with
	// zeros / truncate) so a malformed buffer degrades gracefully instead of
	// crashing the sixel path — the kitty encoder pads/truncates identically.
	const need = image.width * image.height * 4;
	let data = raw;
	if (raw.length !== need) {
		data = new Uint8Array(need);
		data.set(raw.subarray(0, Math.min(raw.length, need)));
	}
	const sixel = image2sixel(data, image.width, image.height, opts.maxColors ?? 255, 0);
	return `\x1b[s\x1b[${row};${col}H${sixel}\x1b[u`;
}

/**
 * Transmit a raw RGBA image as a positioned iTerm2 Inline Image Protocol
 * (IIP / OSC 1337) lossless 24-bit PNG graphic — supported natively by
 * `@xterm/addon-image` (`aerotui --web`) as well as iTerm2 and WezTerm.
 *
 * Includes `size=<byteLength>` (required by `@xterm/addon-image`'s IIPHandler)
 * and cell-unit `width`/`height` + `preserveAspectRatio=0` when `cols`/`rows`
 * are passed so the image fits strictly inside its bordered box regardless of
 * browser font metrics or supersampling factor.
 */
export function rgbaToPositionedIterm(
	image: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	row: number,
	col: number,
	opts: { cols?: number; rows?: number } = {},
): string {
	const need = image.width * image.height * 4;
	let data = image.data;
	if (data.length !== need) {
		const normalized = new Uint8Array(need);
		normalized.set(data.subarray(0, Math.min(data.length, need)));
		data = normalized;
	}
	const png = encodePng(data, image.width, image.height);
	const b64 = Buffer.from(png).toString("base64");
	const params = ["inline=1", `size=${png.length}`];
	if (opts.cols && opts.cols > 0) params.push(`width=${Math.trunc(opts.cols)}`);
	if (opts.rows && opts.rows > 0) params.push(`height=${Math.trunc(opts.rows)}`);
	if (opts.cols && opts.rows) params.push("preserveAspectRatio=0");
	return `\x1b[s\x1b[${row};${col}H\x1b]1337;File=${params.join(";")}:${b64}\x07\x1b[u`;
}

/**
 * Render an airfoil as an inline iTerm2 (OSC 1337) lossless 24-bit PNG escape
 * sequence for standalone CLI / fullscreen display.
 */
export function renderIterm(
	coords: AirfoilCoordinates,
	options: SixelRenderOptions = {},
): string {
	const buf = renderAirfoilToBuffer(coords, options);
	const png = encodePng(buf.data, buf.width, buf.height);
	const b64 = Buffer.from(png).toString("base64");
	return `\x1b]1337;File=inline=1;size=${png.length}:${b64}\x07`;
}

/**
 * Render an airfoil comparison as an inline iTerm2 (OSC 1337) lossless PNG escape.
 */
export function renderItermComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: SixelRenderOptions = {},
): string {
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
	const buf = renderComparisonPixelBuffer(original, modified, {
		width,
		height,
		showChord,
		backgroundColor,
		lineWidth,
		interpolationPoints,
		trueScale,
		showScaleLabel,
	});
	const png = encodePng(buf.data, buf.width, buf.height);
	const b64 = Buffer.from(png).toString("base64");
	return `\x1b]1337;File=inline=1;size=${png.length}:${b64}\x07`;
}

/**
 * Protocol-agnostic positioned image: emits a kitty, sixel, OR iTerm2 IIP
 * graphic from the same opaque RGBA buffer, so every in-terminal view renders
 * identically across Kitty/Ghostty, Windows Terminal/Sixel, and `aerotui --web`
 * (`@xterm/addon-image`). Composite any overlays into the buffer first — sixel
 * and IIP have no z-index layering.
 *
 * `cols`/`rows` apply to both kitty (`c=`/`r=`) and iTerm2 IIP (`width=`/`height=`);
 * `zIndex`/`imageId` apply to kitty only.
 */
export function rgbaToPositionedGraphics(
	image: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	protocol: InlineGraphicsProtocol,
	row: number,
	col: number,
	opts: {
		cols?: number;
		rows?: number;
		zIndex?: number;
		imageId?: number;
		maxColors?: number;
	} = {},
): string {
	if (protocol === "sixel") {
		return rgbaToPositionedSixel(image, row, col, { maxColors: opts.maxColors });
	}
	if (protocol === "iterm") {
		return rgbaToPositionedIterm(image, row, col, { cols: opts.cols, rows: opts.rows });
	}
	return rgbaToPositionedKitty(image, row, col, opts);
}

function renderComparisonPixelBuffer(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: SixelRenderOptions = {},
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

	// Fill background
	const [bgR, bgG, bgB] = hexToRgba(backgroundColor);
	buf.fill(bgR, bgG, bgB, 255);

	// Interpolate both
	const origSmooth = interpolateArcLength(original, interpolationPoints);
	const modSmooth = interpolateArcLength(modified, interpolationPoints);

	// Compute combined bounds (match Kitty's controlled vertical emphasis + 1:1 option)
	const bounds = computeFiniteYBounds(origSmooth.y, modSmooth.y);
	const finiteX = [...origSmooth.x, ...modSmooth.x].filter(Number.isFinite);
	const minX = finiteX.length > 0 ? Math.min(...finiteX) : 0;
	const maxX = finiteX.length > 0 ? Math.max(...finiteX) : 1;
	const xSpan = maxX - minX || 1;
	const ySpan = Math.max(bounds.extent * 2, 0.1);
	const yCenter = bounds.center;

	const marginX = width * 0.05;
	const marginY = height * 0.1;
	const plotWidth = width - 2 * marginX;
	const plotHeight = height - 2 * marginY;

	const THICKNESS_EMPHASIS = trueScale ? 1.0 : 3.0;
	let scaleX = plotWidth / xSpan;
	let scaleY = scaleX * THICKNESS_EMPHASIS;
	if (ySpan * scaleY > plotHeight) {
		scaleY = plotHeight / ySpan;
		if (trueScale) scaleX = scaleY;
	}
	const offsetX = marginX + (plotWidth - xSpan * scaleX) / 2;
	const centerPy = marginY + plotHeight / 2;

	const toPixel = (ax: number, ay: number): [number, number] => {
		const px = offsetX + (ax - minX) * scaleX;
		const py = centerPy + (yCenter - ay) * scaleY;
		return [px, py];
	};

	// Draw chord line
	if (showChord) {
		const [cx0, cy0] = toPixel(0, 0);
		const [cx1, cy1] = toPixel(1, 0);
		drawDashedLine(buf, cx0, cy0, cx1, cy1, 102, 102, 102, 8, 4);
	}

	// Draw original (dimmer)
	for (let i = 0; i < origSmooth.x.length - 1; i++) {
		const [x0, y0] = toPixel(origSmooth.x[i], origSmooth.y[i]);
		const [x1, y1] = toPixel(origSmooth.x[i + 1], origSmooth.y[i + 1]);
		drawLineAA(buf, x0, y0, x1, y1, 100, 100, 140, lineWidth);
	}

	// Draw modified (bright)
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

/**
 * Render airfoil comparison as Sixel graphics
 */
export function renderSixelComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: SixelRenderOptions = {},
): string {
	const buf = renderComparisonPixelBuffer(original, modified, options);
	return image2sixel(buf.data, buf.width, buf.height, options.maxColors ?? 256, 0);
}

/**
 * Get estimated sixel output size info
 */
export function getSixelInfo(options: SixelRenderOptions = {}): {
	pixelWidth: number;
	pixelHeight: number;
	terminalRows: number;
	terminalCols: number;
} {
	const width = options.width ?? 400;
	const height = options.height ?? 150;

	// Approximate terminal cell size (varies by terminal/font)
	const cellWidth = 8; // pixels per column
	const cellHeight = 16; // pixels per row

	return {
		pixelWidth: width,
		pixelHeight: height,
		terminalRows: Math.ceil(height / cellHeight),
		terminalCols: Math.ceil(width / cellWidth),
	};
}

export default {
	renderSixel,
	renderSixelComparison,
	getSixelInfo,
};
