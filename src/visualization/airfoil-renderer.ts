/**
 * Unified Airfoil Renderer
 *
 * High-quality ASCII/Unicode rendering of airfoils for terminal display.
 * Provides multiple rendering modes with sub-character resolution.
 *
 * Can be used in any tab (Airfoils, Design, Analysis, etc.)
 */

import type { AirfoilCoordinates } from "../core/types";
import {
	computeFiniteYBounds,
	interpolateAdaptive,
	interpolateArcLength,
} from "./airfoil-interpolation";

// =============================================================================
// Types
// =============================================================================

export type RenderMode =
	| "braille" // Smoothest: 2x4 dots per character cell
	| "halfblock" // Good: 2x vertical resolution with half blocks
	| "block" // Basic: full block characters
	| "line" // Box-drawing characters for curves (─│╱╲)
	| "webgpu" // WebGPU-rendered antialiased lines
	| "graphics" // Terminal graphics (Sixel/Kitty) - smooth antialiased
	| "points"; // Just coordinate points

export interface RenderOptions {
	/** Rendering mode */
	mode?: RenderMode;
	/** Canvas width in characters */
	width?: number;
	/** Canvas height in characters */
	height?: number;
	/** Show chord line */
	showChord?: boolean;
	/** Show coordinate points overlay */
	showPoints?: boolean;
	/** Character for airfoil contour (block mode) */
	contourChar?: string;
	/** Character for chord line */
	chordChar?: string;
	/** Aspect ratio correction (terminal chars are taller than wide) */
	aspectRatio?: number;
	/** Number of interpolation points for smoothing */
	interpolationPoints?: number;
}

export interface ComparisonRenderOptions extends RenderOptions {
	/** Character/style for original airfoil */
	originalStyle?: "dim" | "dotted" | "dashed";
	/** Character/style for modified airfoil */
	modifiedStyle?: "bright" | "solid";
}

// =============================================================================
// Constants
// =============================================================================

// Braille patterns: U+2800 to U+28FF
// Each cell has 8 dots in 2x4 arrangement:
// Dot positions: 1 4
//                2 5
//                3 6
//                7 8
const BRAILLE_BASE = 0x2800;
const BRAILLE_DOT_MAP = [
	[0x01, 0x08], // row 0: dots 1, 4
	[0x02, 0x10], // row 1: dots 2, 5
	[0x04, 0x20], // row 2: dots 3, 6
	[0x40, 0x80], // row 3: dots 7, 8
];

// Half-block characters
const HALF_BLOCK = {
	FULL: "\u2588", // █
	TOP: "\u2580", // ▀
	BOTTOM: "\u2584", // ▄
	LEFT: "\u258C", // ▌
	RIGHT: "\u2590", // ▐
	LIGHT: "\u2591", // ░
	MEDIUM: "\u2592", // ▒
	DARK: "\u2593", // ▓
};

// Box drawing for smoother lines
const LINE_DRAW = {
	H: "\u2500", // ─
	V: "\u2502", // │
	TL: "\u250C", // ┌
	TR: "\u2510", // ┐
	BL: "\u2514", // └
	BR: "\u2518", // ┘
	CROSS: "\u253C", // ┼
	DOT: "\u00B7", // ·
};

// =============================================================================
// Coordinate Processing
// =============================================================================

/**
 * Interpolate coordinates for smoother curves
 * Now uses arc-length parameterization like XFOIL for better results
 * at leading edge and other high-curvature regions
 */
export function interpolateCoordinates(
	coords: AirfoilCoordinates,
	numPoints: number,
	useArcLength = true,
): AirfoilCoordinates {
	const n = coords.x.length;
	if (n >= numPoints || n < 4) return coords;

	// Use arc-length parameterization by default (like XFOIL)
	if (useArcLength) {
		return interpolateArcLength(coords, numPoints);
	}

	// Legacy uniform parameterization (kept for compatibility)
	const x: number[] = [];
	const y: number[] = [];

	// Use Catmull-Rom spline interpolation for smooth curves
	const pointsPerSegment = Math.ceil(numPoints / (n - 1));

	for (let i = 0; i < n - 1; i++) {
		// Get 4 control points for Catmull-Rom
		const p0 = {
			x: coords.x[Math.max(0, i - 1)],
			y: coords.y[Math.max(0, i - 1)],
		};
		const p1 = { x: coords.x[i], y: coords.y[i] };
		const p2 = { x: coords.x[i + 1], y: coords.y[i + 1] };
		const p3 = {
			x: coords.x[Math.min(n - 1, i + 2)],
			y: coords.y[Math.min(n - 1, i + 2)],
		};

		for (let j = 0; j < pointsPerSegment; j++) {
			const t = j / pointsPerSegment;
			const t2 = t * t;
			const t3 = t2 * t;

			// Catmull-Rom coefficients
			const c0 = -0.5 * t3 + t2 - 0.5 * t;
			const c1 = 1.5 * t3 - 2.5 * t2 + 1;
			const c2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
			const c3 = 0.5 * t3 - 0.5 * t2;

			x.push(c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x);
			y.push(c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y);
		}
	}

	// Add final point
	x.push(coords.x[n - 1]);
	y.push(coords.y[n - 1]);

	return { x, y };
}

/**
 * Compute Y bounds with symmetric padding
 */
function computeYBounds(
	coords: AirfoilCoordinates,
	padding = 0.2,
): { yMin: number; yMax: number; yRange: number; yCenter: number } {
	const bounds = computeFiniteYBounds(coords.y);
	// Zero-thickness coordinates are valid. Keep their projection finite so the
	// Bresenham loops can reach their endpoints instead of stalling on NaN.
	const yPad = bounds.extent * padding;

	return {
		yMin: -bounds.extent - yPad,
		yMax: bounds.extent + yPad,
		yRange: (bounds.extent + yPad) * 2,
		yCenter: bounds.center,
	};
}

function projectX(ax: number, width: number, fillRatio = 0.95): number {
	const clamped = Math.max(0, Math.min(1, ax));
	const padding = Math.max(1, Math.round((width * (1 - fillRatio)) / 2));
	const plotWidth = Math.max(1, width - 1 - padding * 2);
	return Math.round(padding + clamped * plotWidth);
}

// =============================================================================
// Braille Renderer (Smoothest)
// =============================================================================

/**
 * Render airfoil using braille patterns for maximum smoothness
 * Uses Bresenham line algorithm to connect points for continuous curves
 */
export function renderBraille(
	coords: AirfoilCoordinates,
	options: RenderOptions = {},
): string[] {
	const {
		width = 60,
		height = 15,
		showChord = true,
		interpolationPoints = 800, // Increased for smoother curves
	} = options;

	// Each character is 2x4 dots
	const dotsW = width * 2;
	const dotsH = height * 4;

	// Create dot grid
	const dots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	// Interpolate for smoothness
	const smooth = interpolateCoordinates(coords, interpolationPoints);
	const bounds = computeYBounds(smooth);

	// Map coordinate to dot position
	const toDot = (ax: number, ay: number) => ({
		dx: projectX(ax, dotsW),
		dy: Math.round(((bounds.yCenter - ay) / bounds.yRange + 0.5) * (dotsH - 1)),
	});

	// Draw airfoil contour
	for (let i = 0; i < smooth.x.length - 1; i++) {
		const p1 = toDot(smooth.x[i], smooth.y[i]);
		const p2 = toDot(smooth.x[i + 1], smooth.y[i + 1]);
		drawBresenhamLine(dots, p1.dx, p1.dy, p2.dx, p2.dy);
	}

	// Close contour (TE gap)
	const first = toDot(smooth.x[0], smooth.y[0]);
	const last = toDot(
		smooth.x[smooth.x.length - 1],
		smooth.y[smooth.y.length - 1],
	);
	if (Math.abs(first.dx - last.dx) > 1 || Math.abs(first.dy - last.dy) > 1) {
		drawBresenhamLine(dots, last.dx, last.dy, first.dx, first.dy);
	}

	// Draw chord line (sparse dots)
	if (showChord) {
		const chordY = toDot(0, 0).dy;
		for (let x = 2; x < dotsW - 2; x += 3) {
			if (chordY >= 0 && chordY < dotsH && !dots[chordY][x]) {
				dots[chordY][x] = true;
			}
		}
	}

	// Convert to braille characters
	return dotsTobraille(dots, width, height);
}

/**
 * Draw line on boolean dot grid using Bresenham algorithm
 */
function drawBresenhamLine(
	grid: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const h = grid.length;
	const w = grid[0]?.length ?? 0;
	if (
		!Number.isFinite(x0) ||
		!Number.isFinite(y0) ||
		!Number.isFinite(x1) ||
		!Number.isFinite(y1)
	) {
		return;
	}

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	while (true) {
		if (x >= 0 && x < w && y >= 0 && y < h) {
			grid[y][x] = true;
		}
		if (x === x1 && y === y1) break;
		const e2 = 2 * err;
		if (e2 > -dy) {
			err -= dy;
			x += sx;
		}
		if (e2 < dx) {
			err += dx;
			y += sy;
		}
	}
}

/**
 * Convert dot grid to braille character array
 */
function dotsTobraille(
	dots: boolean[][],
	width: number,
	height: number,
): string[] {
	const dotsH = dots.length;
	const dotsW = dots[0]?.length ?? 0;
	const result: string[] = [];

	for (let row = 0; row < height; row++) {
		let line = "";
		for (let col = 0; col < width; col++) {
			let pattern = 0;
			for (let dy = 0; dy < 4; dy++) {
				for (let dx = 0; dx < 2; dx++) {
					const dotY = row * 4 + dy;
					const dotX = col * 2 + dx;
					if (dotY < dotsH && dotX < dotsW && dots[dotY][dotX]) {
						pattern |= BRAILLE_DOT_MAP[dy][dx];
					}
				}
			}
			line += String.fromCharCode(BRAILLE_BASE + pattern);
		}
		result.push(line);
	}

	return result;
}

// =============================================================================
// Half-Block Renderer
// =============================================================================

/**
 * Render airfoil using half-block characters for 2x vertical resolution
 */
export function renderHalfBlock(
	coords: AirfoilCoordinates,
	options: RenderOptions = {},
): string[] {
	const {
		width = 60,
		height = 15,
		showChord = true,
		interpolationPoints = 300,
	} = options;

	// Each character represents 2 vertical pixels
	const pixelH = height * 2;

	// Create pixel grid (0=empty, 1=filled)
	const grid: number[][] = Array(pixelH)
		.fill(null)
		.map(() => Array(width).fill(0));

	const smooth = interpolateCoordinates(coords, interpolationPoints);
	const bounds = computeYBounds(smooth);

	const toPixel = (ax: number, ay: number) => ({
		px: projectX(ax, width),
		py: Math.round(
			((bounds.yCenter - ay) / bounds.yRange + 0.5) * (pixelH - 1),
		),
	});

	// Draw contour
	for (let i = 0; i < smooth.x.length - 1; i++) {
		const p1 = toPixel(smooth.x[i], smooth.y[i]);
		const p2 = toPixel(smooth.x[i + 1], smooth.y[i + 1]);
		drawPixelLine(grid, p1.px, p1.py, p2.px, p2.py, 1);
	}

	// Close contour
	const first = toPixel(smooth.x[0], smooth.y[0]);
	const last = toPixel(
		smooth.x[smooth.x.length - 1],
		smooth.y[smooth.y.length - 1],
	);
	drawPixelLine(grid, last.px, last.py, first.px, first.py, 1);

	// Chord line
	if (showChord) {
		const chordY = toPixel(0, 0).py;
		for (let x = 2; x < width - 2; x += 2) {
			if (grid[chordY][x] === 0) grid[chordY][x] = -1; // -1 = chord marker
		}
	}

	// Convert to half-block characters
	return pixelsToHalfBlocks(grid, width, height);
}

/**
 * Draw line on numeric pixel grid
 */
function drawPixelLine(
	grid: number[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	value: number,
): void {
	const h = grid.length;
	const w = grid[0]?.length ?? 0;
	if (
		!Number.isFinite(x0) ||
		!Number.isFinite(y0) ||
		!Number.isFinite(x1) ||
		!Number.isFinite(y1)
	) {
		return;
	}

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	while (true) {
		if (x >= 0 && x < w && y >= 0 && y < h) {
			grid[y][x] = Math.max(grid[y][x], value);
		}
		if (x === x1 && y === y1) break;
		const e2 = 2 * err;
		if (e2 > -dy) {
			err -= dy;
			x += sx;
		}
		if (e2 < dx) {
			err += dx;
			y += sy;
		}
	}
}

/**
 * Convert pixel grid to half-block character array
 */
function pixelsToHalfBlocks(
	grid: number[][],
	width: number,
	height: number,
): string[] {
	const result: string[] = [];

	for (let row = 0; row < height; row++) {
		let line = "";
		for (let col = 0; col < width; col++) {
			const top = grid[row * 2]?.[col] ?? 0;
			const bottom = grid[row * 2 + 1]?.[col] ?? 0;

			if (top > 0 && bottom > 0) {
				line += HALF_BLOCK.FULL;
			} else if (top > 0) {
				line += HALF_BLOCK.TOP;
			} else if (bottom > 0) {
				line += HALF_BLOCK.BOTTOM;
			} else if (top === -1 || bottom === -1) {
				line += LINE_DRAW.DOT;
			} else {
				line += " ";
			}
		}
		result.push(line);
	}

	return result;
}

// =============================================================================
// Comparison Renderer (Original vs Modified)
// =============================================================================

export interface ComparisonLine {
	original: string; // Dim/dashed line for original
	modified: string; // Bright/solid line for modified
	combined: string; // Combined view (for single-color terminals)
}

/**
 * Render two airfoils for comparison - returns separate layers for coloring
 */
export function renderComparisonBraille(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: ComparisonRenderOptions = {},
): string[] {
	const {
		width = 60,
		height = 15,
		showChord = true,
		interpolationPoints = 800,
	} = options;

	const dotsW = width * 2;
	const dotsH = height * 4;

	// Separate grids for original (dim) and modified (bright)
	const origDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));
	const modDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	// Compute shared bounds
	const bounds = computeFiniteYBounds(original.y, modified.y);
	const yRange = bounds.extent * 2.4;
	const yCenter = bounds.center;

	const toDot = (ax: number, ay: number) => ({
		dx: projectX(ax, dotsW),
		dy: Math.round(((yCenter - ay) / yRange + 0.5) * (dotsH - 1)),
	});

	// Draw original with full continuous line
	const origSmooth = interpolateCoordinates(original, interpolationPoints);
	for (let i = 0; i < origSmooth.x.length - 1; i++) {
		const p1 = toDot(origSmooth.x[i], origSmooth.y[i]);
		const p2 = toDot(origSmooth.x[i + 1], origSmooth.y[i + 1]);
		drawBresenhamLine(origDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}

	// Draw modified with full continuous line
	const modSmooth = interpolateCoordinates(modified, interpolationPoints);
	for (let i = 0; i < modSmooth.x.length - 1; i++) {
		const p1 = toDot(modSmooth.x[i], modSmooth.y[i]);
		const p2 = toDot(modSmooth.x[i + 1], modSmooth.y[i + 1]);
		drawBresenhamLine(modDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}

	// Close contours
	const origFirst = toDot(origSmooth.x[0], origSmooth.y[0]);
	const origLast = toDot(
		origSmooth.x[origSmooth.x.length - 1],
		origSmooth.y[origSmooth.y.length - 1],
	);
	if (
		Math.abs(origFirst.dx - origLast.dx) > 1 ||
		Math.abs(origFirst.dy - origLast.dy) > 1
	) {
		drawBresenhamLine(
			origDots,
			origLast.dx,
			origLast.dy,
			origFirst.dx,
			origFirst.dy,
		);
	}

	const modFirst = toDot(modSmooth.x[0], modSmooth.y[0]);
	const modLast = toDot(
		modSmooth.x[modSmooth.x.length - 1],
		modSmooth.y[modSmooth.y.length - 1],
	);
	if (
		Math.abs(modFirst.dx - modLast.dx) > 1 ||
		Math.abs(modFirst.dy - modLast.dy) > 1
	) {
		drawBresenhamLine(
			modDots,
			modLast.dx,
			modLast.dy,
			modFirst.dx,
			modFirst.dy,
		);
	}

	// Chord line on original only
	if (showChord) {
		const chordY = toDot(0, 0).dy;
		for (let x = 2; x < dotsW - 2; x += 4) {
			if (chordY >= 0 && chordY < dotsH && !origDots[chordY][x]) {
				origDots[chordY][x] = true;
			}
		}
	}

	// Combine both into single output - modified overwrites original where they overlap
	// For TUI rendering, we return combined but components can use renderComparisonLayers for colors
	const combined: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	for (let y = 0; y < dotsH; y++) {
		for (let x = 0; x < dotsW; x++) {
			combined[y][x] = origDots[y][x] || modDots[y][x];
		}
	}

	return dotsTobraille(combined, width, height);
}

/**
 * Render comparison with separate layers for different colors
 * Returns { original: string[], modified: string[] } for TUI to render with different fg colors
 */
export function renderComparisonLayers(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: ComparisonRenderOptions = {},
): { original: string[]; modified: string[] } {
	const {
		width = 60,
		height = 15,
		showChord = true,
		interpolationPoints = 800,
	} = options;

	const dotsW = width * 2;
	const dotsH = height * 4;

	const origDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));
	const modDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	// Compute shared bounds
	const bounds = computeFiniteYBounds(original.y, modified.y);
	const yRange = bounds.extent * 2.4;
	const yCenter = bounds.center;

	const toDot = (ax: number, ay: number) => ({
		dx: projectX(ax, dotsW),
		dy: Math.round(((yCenter - ay) / yRange + 0.5) * (dotsH - 1)),
	});

	// Draw original
	const origSmooth = interpolateCoordinates(original, interpolationPoints);
	for (let i = 0; i < origSmooth.x.length - 1; i++) {
		const p1 = toDot(origSmooth.x[i], origSmooth.y[i]);
		const p2 = toDot(origSmooth.x[i + 1], origSmooth.y[i + 1]);
		drawBresenhamLine(origDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}
	// Close original
	const origFirst = toDot(origSmooth.x[0], origSmooth.y[0]);
	const origLast = toDot(
		origSmooth.x[origSmooth.x.length - 1],
		origSmooth.y[origSmooth.y.length - 1],
	);
	drawBresenhamLine(
		origDots,
		origLast.dx,
		origLast.dy,
		origFirst.dx,
		origFirst.dy,
	);

	// Draw modified
	const modSmooth = interpolateCoordinates(modified, interpolationPoints);
	for (let i = 0; i < modSmooth.x.length - 1; i++) {
		const p1 = toDot(modSmooth.x[i], modSmooth.y[i]);
		const p2 = toDot(modSmooth.x[i + 1], modSmooth.y[i + 1]);
		drawBresenhamLine(modDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}
	// Close modified
	const modFirst = toDot(modSmooth.x[0], modSmooth.y[0]);
	const modLast = toDot(
		modSmooth.x[modSmooth.x.length - 1],
		modSmooth.y[modSmooth.y.length - 1],
	);
	drawBresenhamLine(modDots, modLast.dx, modLast.dy, modFirst.dx, modFirst.dy);

	// Chord line
	if (showChord) {
		const chordY = toDot(0, 0).dy;
		for (let x = 2; x < dotsW - 2; x += 4) {
			if (chordY >= 0 && chordY < dotsH) {
				origDots[chordY][x] = true;
			}
		}
	}

	return {
		original: dotsTobraille(origDots, width, height),
		modified: dotsTobraille(modDots, width, height),
	};
}

// =============================================================================
// Points-Only Renderer
// =============================================================================

/**
 * Render just the coordinate points (useful for seeing panel distribution)
 */
export function renderPoints(
	coords: AirfoilCoordinates,
	options: RenderOptions = {},
): string[] {
	const { width = 60, height = 15, showChord = true } = options;

	const grid: string[][] = Array(height)
		.fill(null)
		.map(() => Array(width).fill(" "));

	const bounds = computeYBounds(coords);

	const toPixel = (ax: number, ay: number) => ({
		px: projectX(ax, width),
		py: Math.round(
			((bounds.yCenter - ay) / bounds.yRange + 0.5) * (height - 1),
		),
	});

	// Chord line
	if (showChord) {
		const chordY = toPixel(0, 0).py;
		for (let x = 1; x < width - 1; x += 2) {
			if (grid[chordY][x] === " ") grid[chordY][x] = LINE_DRAW.DOT;
		}
	}

	// Plot points
	for (let i = 0; i < coords.x.length; i++) {
		const { px, py } = toPixel(coords.x[i], coords.y[i]);
		if (px >= 0 && px < width && py >= 0 && py < height) {
			grid[py][px] = "\u25CF"; // ●
		}
	}

	return grid.map((row) => row.join(""));
}

// =============================================================================
// Line Mode Renderer (Box-Drawing Characters)
// =============================================================================

/**
 * Render airfoil using box-drawing characters for smooth connected lines
 * Uses direction-aware character selection for better visual quality
 */
export function renderLine(
	coords: AirfoilCoordinates,
	options: RenderOptions = {},
): string[] {
	const {
		width = 60,
		height = 15,
		showChord = true,
		interpolationPoints = 1000,
	} = options;

	// Box-drawing characters for different line directions
	const LINE_CHARS: Record<string, string> = {
		H: "─", // Horizontal
		V: "│", // Vertical
		NE: "╱", // Diagonal /
		NW: "╲", // Diagonal \
		TL: "╭", // Top-left corner
		TR: "╮", // Top-right corner
		BL: "╰", // Bottom-left corner
		BR: "╯", // Bottom-right corner
		DOT: "·", // Dot for chord line
	};

	const grid: string[][] = Array(height)
		.fill(null)
		.map(() => Array(width).fill(" "));

	// Interpolate using arc-length for smooth curves
	const smooth = interpolateCoordinates(coords, interpolationPoints);
	const bounds = computeYBounds(smooth);

	const toPixel = (ax: number, ay: number) => ({
		px: projectX(ax, width),
		py: Math.round(
			((bounds.yCenter - ay) / bounds.yRange + 0.5) * (height - 1),
		),
	});

	// Draw chord line (dotted)
	if (showChord) {
		const chordY = toPixel(0, 0).py;
		for (let x = 1; x < width - 1; x += 2) {
			if (grid[chordY][x] === " ") grid[chordY][x] = LINE_CHARS.DOT;
		}
	}

	// Draw airfoil contour with direction-aware line characters
	for (let i = 0; i < smooth.x.length - 1; i++) {
		const p1 = toPixel(smooth.x[i], smooth.y[i]);
		const p2 = toPixel(smooth.x[i + 1], smooth.y[i + 1]);

		// Determine line direction and character
		const dx = p2.px - p1.px;
		const dy = p2.py - p1.py;

		let lineChar: string;
		if (Math.abs(dx) > Math.abs(dy) * 2) {
			lineChar = LINE_CHARS.H; // Mostly horizontal
		} else if (Math.abs(dy) > Math.abs(dx) * 2) {
			lineChar = LINE_CHARS.V; // Mostly vertical
		} else if ((dx > 0 && dy < 0) || (dx < 0 && dy > 0)) {
			lineChar = LINE_CHARS.NE; // Diagonal /
		} else {
			lineChar = LINE_CHARS.NW; // Diagonal \
		}

		drawLineOnGrid(grid, p1.px, p1.py, p2.px, p2.py, lineChar);
	}

	// Close contour at TE
	const pFirst = toPixel(smooth.x[0], smooth.y[0]);
	const pLast = toPixel(
		smooth.x[smooth.x.length - 1],
		smooth.y[smooth.y.length - 1],
	);
	if (
		Math.abs(pFirst.px - pLast.px) > 1 ||
		Math.abs(pFirst.py - pLast.py) > 1
	) {
		drawLineOnGrid(
			grid,
			pLast.px,
			pLast.py,
			pFirst.px,
			pFirst.py,
			LINE_CHARS.V,
		);
	}

	return grid.map((row) => row.join(""));
}

/**
 * Draw line on string grid using Bresenham algorithm
 */
function drawLineOnGrid(
	grid: string[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	char: string,
): void {
	const h = grid.length;
	const w = grid[0]?.length ?? 0;
	if (
		!Number.isFinite(x0) ||
		!Number.isFinite(y0) ||
		!Number.isFinite(x1) ||
		!Number.isFinite(y1)
	) {
		return;
	}

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	while (true) {
		if (x >= 0 && x < w && y >= 0 && y < h) {
			grid[y][x] = char;
		}
		if (x === x1 && y === y1) break;
		const e2 = 2 * err;
		if (e2 > -dy) {
			err -= dy;
			x += sx;
		}
		if (e2 < dx) {
			err += dx;
			y += sy;
		}
	}
}

// =============================================================================
// Main Render Function
// =============================================================================

/**
 * Render airfoil with specified mode
 */
export function renderAirfoil(
	coords: AirfoilCoordinates,
	options: RenderOptions = {},
): string[] {
	const mode = options.mode ?? "braille";

	switch (mode) {
		case "braille":
			return renderBraille(coords, options);
		case "halfblock":
			return renderHalfBlock(coords, options);
		case "line":
			return renderLine(coords, options);
		case "points":
			return renderPoints(coords, options);
		case "webgpu":
			// WebGPU is handled asynchronously in the component
			// Fall back to braille for sync rendering
			return renderBraille(coords, options);
		default:
			// Default to braille for best quality
			return renderBraille(coords, options);
	}
}

/**
 * Render comparison between two airfoils
 */
export function renderComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: ComparisonRenderOptions = {},
): string[] {
	const mode = options.mode ?? "braille";

	if (mode === "points") {
		// For points mode, just show modified
		return renderPoints(modified, options);
	}
	// braille, halfblock, block, line - use braille comparison
	return renderComparisonBraille(original, modified, options);
}

// =============================================================================
// Export
// =============================================================================

// Re-export interpolation utilities
export {
	interpolateArcLength,
	interpolateAdaptive,
	computeArcLengths,
	computeCurvature,
} from "./airfoil-interpolation";

export default {
	renderAirfoil,
	renderComparison,
	renderBraille,
	renderHalfBlock,
	renderLine,
	renderPoints,
	renderComparisonBraille,
	renderComparisonLayers,
	interpolateCoordinates,
};
