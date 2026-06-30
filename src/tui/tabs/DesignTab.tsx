/**
 * Design Tab - XFOIL GDES-like geometry modification
 *
 * Full GDES functionality with live preview:
 * - TFAC: Scale thickness and camber
 * - TSET: Set specific thickness and camber values
 * - HIGH: Move thickness/camber highpoints
 * - FLAP: Trailing edge flap deflection
 * - TGAP: Trailing edge gap
 * - LERA: Leading edge radius
 * - ADEG/DERO: Rotation
 * - NACA: Generate NACA airfoils
 * - Blend: Interpolate between airfoils
 */

import { TextAttributes } from "@opentui/core";
import { logError } from "../logger";
import { useKeyboard, useRenderer } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
} from "solid-js";
import {
	XfoilWrapper,
	cpToTargetCp,
	designWithMdes,
	designWithQdes,
	scaleCpDistribution,
} from "../../analysis/xfoil/wrapper";
import {
	coordinatesToKulfan,
	generateNACA4,
	generateNACA5,
} from "../../core/airfoil";
import {
	type GeometryProperties,
	applyModification,
	computeGeometryProperties,
	extractThicknessCamber,
} from "../../core/geometry";
import type {
	Airfoil,
	AirfoilCoordinates,
	InverseDesignResult,
} from "../../core/types";
import type { ModificationType } from "../../core/workspace";
import { getAirfoilByIdAsync } from "../../data/airfoil-database";
import type { OptimizationCandidate } from "../../optimization";
import { isTutorialActive, tutorialState } from "../../tutorials/store";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderAirfoilToBuffer,
	renderComparisonToBuffer,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { inverseCpSpec } from "../../visualization/plot-adapters";
import { detectFromEnvSync } from "../../visualization/terminal-graphics-detect";
import { getLoadedAirfoils } from "../components/AirfoilBrowser";
import { OptimizationPanel } from "../components/OptimizationPanel";
import { computePreviewPlacement } from "../utils/preview-placement";
import {
	addPolarToComparison,
	isAnyOverlayOpen,
	layoutEpoch,
	runPolarAnalysis,
	runQuickAnalysis,
	selectAirfoil,
	setActiveTab,
	setInputMode,
	setStatusMessage,
	isPanelEngaged,
	state,
} from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

type DesignMode =
	| "modify"
	| "naca"
	| "blend"
	| "inverse"
	| "compare"
	| "optimize";
type DisplayMode = "line" | "points" | "both" | "graph" | "graphics";
type InverseMode = "mdes" | "qdes";

// Fixed id for the Design preview image: re-transmitting the same id replaces
// the placement, so redraws can't leave stale duplicates on screen.
const DESIGN_PREVIEW_IMAGE_ID = 30000;

function projectX(ax: number, width: number, fillRatio = 0.95): number {
	const clamped = Math.max(0, Math.min(1, ax));
	const padding = Math.max(1, Math.round((width * (1 - fillRatio)) / 2));
	const plotWidth = Math.max(1, width - 1 - padding * 2);
	return Math.round(padding + clamped * plotWidth);
}

function writeTerminalRaw(
	renderer: ReturnType<typeof useRenderer>,
	data: string,
): void {
	const internal = renderer as unknown as {
		realStdoutWrite?: (
			this: typeof process.stdout,
			chunk: string,
			encoding?: BufferEncoding,
		) => boolean;
	};

	if (typeof internal.realStdoutWrite === "function") {
		internal.realStdoutWrite.call(process.stdout, data, "utf8");
		return;
	}

	process.stdout.write(data);
}

interface SliderConfig {
	id: string;
	label: string;
	type: ModificationType;
	paramKey: string;
	min: number;
	max: number;
	step: number;
	defaultValue: number;
	unit: string;
	displayMultiplier: number;
	extraParams?: Record<string, number>;
}

// =============================================================================
// XFOIL GDES-like Modification Sliders
// =============================================================================

const SLIDERS: SliderConfig[] = [
	// TFAC - Scale thickness and camber
	{
		id: "thickness",
		label: "TFAC t/c",
		type: "thickness_scale",
		paramKey: "thicknessFactor",
		min: 0.5,
		max: 2.0,
		step: 0.02,
		defaultValue: 1.0,
		unit: "x",
		displayMultiplier: 1,
	},
	{
		id: "camber",
		label: "TFAC camber",
		type: "camber_scale",
		paramKey: "camberFactor",
		min: 0.0,
		max: 3.0,
		step: 0.05,
		defaultValue: 1.0,
		unit: "x",
		displayMultiplier: 1,
	},
	// TSET - Set absolute thickness and camber (in % chord)
	{
		id: "thicknessSet",
		label: "TSET t/c",
		type: "thickness_set",
		paramKey: "targetThickness",
		min: 0.04,
		max: 0.25,
		step: 0.005,
		defaultValue: 0.12,
		unit: "%c",
		displayMultiplier: 100,
	},
	{
		id: "camberSet",
		label: "TSET camber",
		type: "camber_set",
		paramKey: "targetCamber",
		min: 0.0,
		max: 0.08,
		step: 0.002,
		defaultValue: 0.02,
		unit: "%c",
		displayMultiplier: 100,
	},
	// FLAP - Trailing edge flap
	{
		id: "flap",
		label: "FLAP defl",
		type: "flap_deflection",
		paramKey: "flapDeflection",
		min: -25,
		max: 25,
		step: 0.5,
		defaultValue: 0,
		unit: "°",
		displayMultiplier: 1,
		extraParams: { flapHingeX: 0.75, flapHingeY: 0 },
	},
	{
		id: "flapHinge",
		label: "FLAP x/c",
		type: "flap_deflection",
		paramKey: "flapHingeX",
		min: 0.5,
		max: 0.95,
		step: 0.01,
		defaultValue: 0.75,
		unit: "",
		displayMultiplier: 1,
	},
	// TGAP - Trailing edge gap
	{
		id: "teGap",
		label: "TGAP",
		type: "te_gap",
		paramKey: "teGap",
		min: 0,
		max: 0.03,
		step: 0.0005,
		defaultValue: 0,
		unit: "%c",
		displayMultiplier: 100,
	},
	// LERA - Leading edge radius
	{
		id: "leRadius",
		label: "LERA",
		type: "le_radius",
		paramKey: "leRadius",
		min: 0.002,
		max: 0.06,
		step: 0.001,
		defaultValue: 0.01,
		unit: "%c",
		displayMultiplier: 100,
	},
	// ADEG - Rotate about origin
	{
		id: "rotation",
		label: "ADEG",
		type: "rotate",
		paramKey: "rotateAngle",
		min: -10,
		max: 10,
		step: 0.1,
		defaultValue: 0,
		unit: "°",
		displayMultiplier: 1,
	},
];

// =============================================================================
// NACA Generator
// =============================================================================

function parseNACAInput(input: string): {
	valid: boolean;
	digits: string;
	type: "4" | "5" | null;
} {
	const cleaned = input.toUpperCase().replace(/[^0-9]/g, "");
	if (cleaned.length === 4) return { valid: true, digits: cleaned, type: "4" };
	if (cleaned.length === 5) return { valid: true, digits: cleaned, type: "5" };
	return { valid: false, digits: cleaned, type: null };
}

function generateNACA(digits: string): Airfoil | null {
	try {
		if (digits.length === 4) return generateNACA4(digits);
		if (digits.length === 5) return generateNACA5(digits);
		return null;
	} catch {
		/* NACA generation can fail for invalid digit combinations — return null to signal failure */
		return null;
	}
}

// =============================================================================
// Airfoil Blending
// =============================================================================

function blendAirfoils(
	airfoil1: Airfoil,
	airfoil2: Airfoil,
	weight: number,
): Airfoil | null {
	const coords1 = airfoil1.coordinates;
	const coords2 = airfoil2.coordinates;
	if (!coords1 || !coords2) return null;

	const dist1 = extractThicknessCamber(coords1);
	const dist2 = extractThicknessCamber(coords2);

	const x: number[] = [];
	const y: number[] = [];

	// Upper surface (TE to LE)
	for (let i = dist1.x.length - 1; i >= 0; i--) {
		const xi = dist1.x[i];
		const yu1 = dist1.upper[i];
		const yu2 = dist2.upper[i];
		x.push(xi);
		y.push(yu1 * (1 - weight) + yu2 * weight);
	}

	// Lower surface (LE to TE, skip LE)
	for (let i = 1; i < dist1.x.length; i++) {
		const xi = dist1.x[i];
		const yl1 = dist1.lower[i];
		const yl2 = dist2.lower[i];
		x.push(xi);
		y.push(yl1 * (1 - weight) + yl2 * weight);
	}

	const w = Math.round(weight * 100);
	return {
		id: `blend-${airfoil1.id}-${airfoil2.id}-${w}`,
		name: `Blend ${100 - w}/${w}`,
		source: "custom",
		coordinates: { x, y },
	};
}

// =============================================================================
// ASCII Airfoil Rendering (XFOIL-style with sub-character resolution)
// =============================================================================

// Half-block characters for vertical sub-character resolution
const HALF_BLOCKS = {
	FULL: "█",
	TOP: "▀",
	BOTTOM: "▄",
	EMPTY: " ",
};

// Braille patterns for 2x4 sub-character resolution (dots in each cell)
// Each cell can display 8 dots arranged in a 2x4 pattern
// Braille patterns: U+2800 to U+28FF
// Dot positions: 1 4
//                2 5
//                3 6
//                7 8
const BRAILLE_BASE = 0x2800;
const BRAILLE_DOTS = [
	0x01,
	0x08, // row 0: dots 1, 4
	0x02,
	0x10, // row 1: dots 2, 5
	0x04,
	0x20, // row 2: dots 3, 6
	0x40,
	0x80, // row 3: dots 7, 8
];

/**
 * Get braille character with specified dots set
 */
function brailleChar(dots: number): string {
	return String.fromCharCode(BRAILLE_BASE + dots);
}

/**
 * Render airfoil using braille patterns for smooth curves
 */
function renderAirfoilBraille(
	coords: AirfoilCoordinates,
	width: number,
	height: number,
): string[] {
	// Each character cell is 2x4 dots
	const dotsWidth = width * 2;
	const dotsHeight = height * 4;

	// Create dot grid
	const dots: boolean[][] = Array(dotsHeight)
		.fill(null)
		.map(() => Array(dotsWidth).fill(false));

	const minY = Math.min(...coords.y);
	const maxY = Math.max(...coords.y);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2;
	const yCenter = (maxY + minY) / 2;

	const toDot = (ax: number, ay: number) => {
		const dx = projectX(ax, dotsWidth);
		const dy = Math.round(((yCenter - ay) / yRange + 0.5) * (dotsHeight - 1));
		return { dx, dy };
	};

	// Interpolate more points for smoother curves (800 points for very smooth rendering)
	const interpCoords = interpolateCoords(coords, 800);

	// Draw the airfoil contour
	for (let i = 0; i < interpCoords.x.length - 1; i++) {
		const p1 = toDot(interpCoords.x[i], interpCoords.y[i]);
		const p2 = toDot(interpCoords.x[i + 1], interpCoords.y[i + 1]);
		drawLineDots(dots, p1.dx, p1.dy, p2.dx, p2.dy);
	}
	// Close contour
	const pFirst = toDot(interpCoords.x[0], interpCoords.y[0]);
	const pLast = toDot(
		interpCoords.x[interpCoords.x.length - 1],
		interpCoords.y[interpCoords.y.length - 1],
	);
	drawLineDots(dots, pLast.dx, pLast.dy, pFirst.dx, pFirst.dy);

	// Draw chord line (dotted)
	const chordDotY = Math.round(dotsHeight / 2);
	for (let x = 2; x < dotsWidth - 2; x += 4) {
		if (chordDotY >= 0 && chordDotY < dotsHeight) {
			dots[chordDotY][x] = true;
		}
	}

	// Convert dots to braille characters
	const result: string[] = [];
	for (let row = 0; row < height; row++) {
		let line = "";
		for (let col = 0; col < width; col++) {
			let pattern = 0;
			for (let dy = 0; dy < 4; dy++) {
				for (let dx = 0; dx < 2; dx++) {
					const dotY = row * 4 + dy;
					const dotX = col * 2 + dx;
					if (dotY < dotsHeight && dotX < dotsWidth && dots[dotY][dotX]) {
						pattern |= BRAILLE_DOTS[dy * 2 + dx];
					}
				}
			}
			line += brailleChar(pattern);
		}
		result.push(line);
	}

	return result;
}

/**
 * Interpolate coordinates for smoother curves using Catmull-Rom splines
 * This provides much smoother curves than linear interpolation
 */
function interpolateCoords(
	coords: AirfoilCoordinates,
	targetPoints: number,
): AirfoilCoordinates {
	const n = coords.x.length;
	if (n >= targetPoints || n < 4) return coords;

	const x: number[] = [];
	const y: number[] = [];

	// Use Catmull-Rom spline interpolation for smooth curves
	const pointsPerSegment = Math.ceil(targetPoints / (n - 1));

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
 * Draw line on dot grid using Bresenham
 */
function drawLineDots(
	dots: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const height = dots.length;
	const width = dots[0]?.length ?? 0;

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	for (;;) {
		if (x >= 0 && x < width && y >= 0 && y < height) {
			dots[y][x] = true;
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
 * Render using half-block characters for 2x vertical resolution
 */
function renderAirfoilHalfBlock(
	coords: AirfoilCoordinates,
	width: number,
	height: number,
	lineColor = "bright",
): string[] {
	// Each character represents 2 vertical pixels
	const pixelHeight = height * 2;

	const grid: number[][] = Array(pixelHeight)
		.fill(null)
		.map(() => Array(width).fill(0));

	const minY = Math.min(...coords.y);
	const maxY = Math.max(...coords.y);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2;
	const yCenter = (maxY + minY) / 2;

	const toPixel = (ax: number, ay: number) => {
		const px = projectX(ax, width);
		const py = Math.round(((yCenter - ay) / yRange + 0.5) * (pixelHeight - 1));
		return { px, py };
	};

	// Interpolate for smoothness (600 points for smooth rendering)
	const interpCoords = interpolateCoords(coords, 600);

	// Draw contour
	for (let i = 0; i < interpCoords.x.length - 1; i++) {
		const p1 = toPixel(interpCoords.x[i], interpCoords.y[i]);
		const p2 = toPixel(interpCoords.x[i + 1], interpCoords.y[i + 1]);
		drawLinePixels(
			grid,
			p1.px,
			p1.py,
			p2.px,
			p2.py,
			lineColor === "bright" ? 2 : 1,
		);
	}
	// Close
	const pFirst = toPixel(interpCoords.x[0], interpCoords.y[0]);
	const pLast = toPixel(
		interpCoords.x[interpCoords.x.length - 1],
		interpCoords.y[interpCoords.y.length - 1],
	);
	drawLinePixels(
		grid,
		pLast.px,
		pLast.py,
		pFirst.px,
		pFirst.py,
		lineColor === "bright" ? 2 : 1,
	);

	// Chord line (dotted)
	const chordPixelY = Math.round(pixelHeight / 2);
	for (let x = 2; x < width - 2; x += 2) {
		if (grid[chordPixelY][x] === 0) grid[chordPixelY][x] = -1; // -1 = chord dot
	}

	// Convert to half-block characters
	const result: string[] = [];
	for (let row = 0; row < height; row++) {
		let line = "";
		for (let col = 0; col < width; col++) {
			const top = grid[row * 2][col];
			const bottom = grid[row * 2 + 1]?.[col] ?? 0;

			if (top > 0 && bottom > 0) {
				line += HALF_BLOCKS.FULL;
			} else if (top > 0) {
				line += HALF_BLOCKS.TOP;
			} else if (bottom > 0) {
				line += HALF_BLOCKS.BOTTOM;
			} else if (top === -1 || bottom === -1) {
				line += "·";
			} else {
				line += HALF_BLOCKS.EMPTY;
			}
		}
		result.push(line);
	}

	return result;
}

/**
 * Draw line on pixel grid
 */
function drawLinePixels(
	grid: number[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	value: number,
): void {
	const height = grid.length;
	const width = grid[0]?.length ?? 0;

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	for (;;) {
		if (x >= 0 && x < width && y >= 0 && y < height) {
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
 * Render airfoil using box drawing characters for a graph-like appearance
 * Uses smooth curves with Unicode line drawing characters
 */
function renderAirfoilGraph(
	coords: AirfoilCoordinates,
	width: number,
	height: number,
): string[] {
	// Box drawing characters for different line directions
	const LINE_CHARS: Record<string, string> = {
		H: "─", // Horizontal
		V: "│", // Vertical
		TL: "╭", // Top-left corner (round)
		TR: "╮", // Top-right corner (round)
		BL: "╰", // Bottom-left corner (round)
		BR: "╯", // Bottom-right corner (round)
		NE: "╱", // Diagonal NE
		NW: "╲", // Diagonal NW
		X: "╳", // Cross
		DOT: "·", // Dot for chord line
	};

	const grid: string[][] = Array(height)
		.fill(null)
		.map(() => Array(width).fill(" "));

	// Interpolate for smooth curves (800 points)
	const smooth = interpolateCoords(coords, 800);

	const minY = Math.min(...smooth.y);
	const maxY = Math.max(...smooth.y);
	const absMax = Math.max(Math.abs(minY), Math.abs(maxY));
	const yRange = absMax * 2.4;
	const yCenter = (maxY + minY) / 2;

	const toPixel = (ax: number, ay: number) => {
		const px = projectX(ax, width);
		const py = Math.round(((yCenter - ay) / yRange + 0.5) * (height - 1));
		return { px, py };
	};

	// Draw chord line
	const chordY = Math.round(0.5 * (height - 1));
	for (let x = 1; x < width - 1; x += 2) {
		if (grid[chordY][x] === " ") grid[chordY][x] = LINE_CHARS.DOT;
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

		drawLineBresenham(grid, p1.px, p1.py, p2.px, p2.py, lineChar);
	}

	// Close contour at TE
	const pFirst = toPixel(smooth.x[0], smooth.y[0]);
	const pLast = toPixel(
		smooth.x[smooth.x.length - 1],
		smooth.y[smooth.y.length - 1],
	);
	const dxTE = Math.abs(pFirst.px - pLast.px);
	const dyTE = Math.abs(pFirst.py - pLast.py);
	if (dxTE <= 3 && dyTE <= 3) {
		drawLineBresenham(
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

function renderAirfoilASCII(
	coords: AirfoilCoordinates,
	width: number,
	height: number,
	displayMode: DisplayMode,
	lineChar = "█",
	pointChar = "●",
): string[] {
	if (displayMode === "graphics") {
		return Array.from({ length: height }, () => " ");
	}

	// Use braille for "line" mode (smoothest)
	if (displayMode === "line") {
		return renderAirfoilBraille(coords, width, height);
	}

	// Use half-block for "both" mode
	if (displayMode === "both") {
		return renderAirfoilHalfBlock(coords, width, height);
	}

	// Graph mode - use box drawing characters for traditional graph look
	if (displayMode === "graph") {
		return renderAirfoilGraph(coords, width, height);
	}

	// Points mode - draw connected lines using block characters
	const grid: string[][] = Array(height)
		.fill(null)
		.map(() => Array(width).fill(" "));

	const minY = Math.min(...coords.y);
	const maxY = Math.max(...coords.y);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.4;
	const yCenter = (maxY + minY) / 2;

	const toPixel = (ax: number, ay: number) => {
		const px = projectX(ax, width);
		const py = Math.round(((yCenter - ay) / yRange + 0.5) * (height - 1));
		return { px, py };
	};

	// Chord line
	const chordY = Math.round(0.5 * (height - 1));
	for (let x = 1; x < width - 1; x += 2) {
		if (grid[chordY][x] === " ") grid[chordY][x] = "·";
	}

	// Draw connected lines between consecutive points using Bresenham
	for (let i = 0; i < coords.x.length - 1; i++) {
		const p1 = toPixel(coords.x[i], coords.y[i]);
		const p2 = toPixel(coords.x[i + 1], coords.y[i + 1]);
		drawLineBresenham(grid, p1.px, p1.py, p2.px, p2.py, lineChar);
	}

	// Close the contour (connect last point to first)
	if (coords.x.length > 2) {
		const pFirst = toPixel(coords.x[0], coords.y[0]);
		const pLast = toPixel(
			coords.x[coords.x.length - 1],
			coords.y[coords.x.length - 1],
		);
		// Only close if the gap is small (TE gap)
		const dx = Math.abs(pFirst.px - pLast.px);
		const dy = Math.abs(pFirst.py - pLast.py);
		if (dx <= 3 && dy <= 3) {
			drawLineBresenham(
				grid,
				pLast.px,
				pLast.py,
				pFirst.px,
				pFirst.py,
				lineChar,
			);
		}
	}

	return grid.map((row) => row.join(""));
}

/**
 * Render comparison with braille - returns separate layers for colors
 * original: dim gray, modified: bright green
 */
function renderComparisonBrailleLayers(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	width: number,
	height: number,
): { original: string[]; modified: string[] } {
	const dotsWidth = width * 2;
	const dotsHeight = height * 4;

	// Separate grids
	const origDots: boolean[][] = Array(dotsHeight)
		.fill(null)
		.map(() => Array(dotsWidth).fill(false));
	const modDots: boolean[][] = Array(dotsHeight)
		.fill(null)
		.map(() => Array(dotsWidth).fill(false));

	const allY = [...original.y, ...modified.y];
	const minY = Math.min(...allY);
	const maxY = Math.max(...allY);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.4;
	const yCenter = (maxY + minY) / 2;

	const toDot = (ax: number, ay: number) => {
		const dx = projectX(ax, dotsWidth);
		const dy = Math.round(((yCenter - ay) / yRange + 0.5) * (dotsHeight - 1));
		return { dx, dy };
	};

	// Draw original with full continuous line (800 points for very smooth)
	const origInterp = interpolateCoords(original, 800);
	for (let i = 0; i < origInterp.x.length - 1; i++) {
		const p1 = toDot(origInterp.x[i], origInterp.y[i]);
		const p2 = toDot(origInterp.x[i + 1], origInterp.y[i + 1]);
		drawLineDotsBool(origDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}
	// Close original contour
	const origFirst = toDot(origInterp.x[0], origInterp.y[0]);
	const origLast = toDot(
		origInterp.x[origInterp.x.length - 1],
		origInterp.y[origInterp.y.length - 1],
	);
	drawLineDotsBool(
		origDots,
		origLast.dx,
		origLast.dy,
		origFirst.dx,
		origFirst.dy,
	);

	// Draw modified with full continuous line (800 points for very smooth)
	const modInterp = interpolateCoords(modified, 800);
	for (let i = 0; i < modInterp.x.length - 1; i++) {
		const p1 = toDot(modInterp.x[i], modInterp.y[i]);
		const p2 = toDot(modInterp.x[i + 1], modInterp.y[i + 1]);
		drawLineDotsBool(modDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}
	// Close modified contour
	const modFirst = toDot(modInterp.x[0], modInterp.y[0]);
	const modLast = toDot(
		modInterp.x[modInterp.x.length - 1],
		modInterp.y[modInterp.y.length - 1],
	);
	drawLineDotsBool(modDots, modLast.dx, modLast.dy, modFirst.dx, modFirst.dy);

	// Chord line on original
	const chordDotY = Math.round(dotsHeight / 2);
	for (let x = 2; x < dotsWidth - 2; x += 4) {
		if (chordDotY >= 0 && chordDotY < dotsHeight) {
			origDots[chordDotY][x] = true;
		}
	}

	// Convert to braille - separate layers
	const toLines = (dots: boolean[][]): string[] => {
		const result: string[] = [];
		for (let row = 0; row < height; row++) {
			let line = "";
			for (let col = 0; col < width; col++) {
				let pattern = 0;
				for (let dy = 0; dy < 4; dy++) {
					for (let dx = 0; dx < 2; dx++) {
						const dotY = row * 4 + dy;
						const dotX = col * 2 + dx;
						if (dotY < dotsHeight && dotX < dotsWidth && dots[dotY][dotX]) {
							pattern |= BRAILLE_DOTS[dy * 2 + dx];
						}
					}
				}
				line += brailleChar(pattern);
			}
			result.push(line);
		}
		return result;
	};

	return {
		original: toLines(origDots),
		modified: toLines(modDots),
	};
}

/**
 * Draw line on boolean dot grid (Bresenham)
 */
function drawLineDotsBool(
	dots: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const height = dots.length;
	const width = dots[0]?.length ?? 0;

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	for (;;) {
		if (x >= 0 && x < width && y >= 0 && y < height) {
			dots[y][x] = true;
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

function renderComparisonASCII(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	width: number,
	height: number,
	displayMode: DisplayMode,
): string[] {
	// Use braille for line mode - combined view (for fallback)
	if (displayMode === "line") {
		// Return combined layer for non-colored contexts
		const layers = renderComparisonBrailleLayers(
			original,
			modified,
			width,
			height,
		);
		// Merge layers - modified overwrites original
		return layers.modified.map((modLine, i) => {
			const origLine = layers.original[i] || "";
			let result = "";
			for (let j = 0; j < Math.max(modLine.length, origLine.length); j++) {
				const modChar = modLine[j] || " ";
				const origChar = origLine[j] || " ";
				// Use modified if it has content, else original
				result += modChar !== "⠀" && modChar !== " " ? modChar : origChar;
			}
			return result;
		});
	}

	// Half-block comparison for "both" mode
	if (displayMode === "both") {
		return renderComparisonHalfBlock(original, modified, width, height);
	}

	// Points mode - show coordinate points only
	const grid: string[][] = Array(height)
		.fill(null)
		.map(() => Array(width).fill(" "));

	const allY = [...original.y, ...modified.y];
	const minY = Math.min(...allY);
	const maxY = Math.max(...allY);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.4;
	const yCenter = (maxY + minY) / 2;

	const toPixel = (ax: number, ay: number) => {
		const px = projectX(ax, width);
		const py = Math.round(((yCenter - ay) / yRange + 0.5) * (height - 1));
		return { px, py };
	};

	// Chord line
	const chordY = Math.round(0.5 * (height - 1));
	for (let x = 1; x < width - 1; x += 2) {
		grid[chordY][x] = "·";
	}

	// Original points (dim)
	for (let i = 0; i < original.x.length; i++) {
		const { px, py } = toPixel(original.x[i], original.y[i]);
		if (px >= 0 && px < width && py >= 0 && py < height) {
			if (grid[py][px] === " " || grid[py][px] === "·") {
				grid[py][px] = "○";
			}
		}
	}

	// Modified points (bright, overwrites)
	for (let i = 0; i < modified.x.length; i++) {
		const { px, py } = toPixel(modified.x[i], modified.y[i]);
		if (px >= 0 && px < width && py >= 0 && py < height) {
			grid[py][px] = "●";
		}
	}

	return grid.map((row) => row.join(""));
}

/**
 * Render comparison with half-blocks
 */
function renderComparisonHalfBlock(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	width: number,
	height: number,
): string[] {
	const pixelHeight = height * 2;

	// 0 = empty, 1 = original, 2 = modified
	const grid: number[][] = Array(pixelHeight)
		.fill(null)
		.map(() => Array(width).fill(0));

	const allY = [...original.y, ...modified.y];
	const minY = Math.min(...allY);
	const maxY = Math.max(...allY);
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2;
	const yCenter = (maxY + minY) / 2;

	const toPixel = (ax: number, ay: number) => {
		const px = projectX(ax, width);
		const py = Math.round(((yCenter - ay) / yRange + 0.5) * (pixelHeight - 1));
		return { px, py };
	};

	// Draw original (value 1)
	const origInterp = interpolateCoords(original, 200);
	for (let i = 0; i < origInterp.x.length - 1; i++) {
		const p1 = toPixel(origInterp.x[i], origInterp.y[i]);
		const p2 = toPixel(origInterp.x[i + 1], origInterp.y[i + 1]);
		drawLinePixels(grid, p1.px, p1.py, p2.px, p2.py, 1);
	}

	// Draw modified (value 2, overwrites)
	const modInterp = interpolateCoords(modified, 300);
	for (let i = 0; i < modInterp.x.length - 1; i++) {
		const p1 = toPixel(modInterp.x[i], modInterp.y[i]);
		const p2 = toPixel(modInterp.x[i + 1], modInterp.y[i + 1]);
		drawLinePixels(grid, p1.px, p1.py, p2.px, p2.py, 2);
	}
	// Close modified contour
	const pFirst = toPixel(modInterp.x[0], modInterp.y[0]);
	const pLast = toPixel(
		modInterp.x[modInterp.x.length - 1],
		modInterp.y[modInterp.y.length - 1],
	);
	drawLinePixels(grid, pLast.px, pLast.py, pFirst.px, pFirst.py, 2);

	// Chord line
	const chordPixelY = Math.round(pixelHeight / 2);
	for (let x = 2; x < width - 2; x += 2) {
		if (grid[chordPixelY][x] === 0) grid[chordPixelY][x] = -1;
	}

	// Convert to characters
	const result: string[] = [];
	for (let row = 0; row < height; row++) {
		let line = "";
		for (let col = 0; col < width; col++) {
			const top = grid[row * 2][col];
			const bottom = grid[row * 2 + 1]?.[col] ?? 0;

			// Modified (2) shows as solid, original (1) shows as lighter
			if (top === 2 && bottom === 2) {
				line += "█";
			} else if (top === 2) {
				line += "▀";
			} else if (bottom === 2) {
				line += "▄";
			} else if (top === 1 && bottom === 1) {
				line += "░";
			} else if (top === 1) {
				line += "▔";
			} else if (bottom === 1) {
				line += "▁";
			} else if (top === -1 || bottom === -1) {
				line += "·";
			} else {
				line += " ";
			}
		}
		result.push(line);
	}

	return result;
}

function drawLineBresenham(
	grid: string[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	char: string,
): void {
	const height = grid.length;
	const width = grid[0]?.length ?? 0;

	const dx = Math.abs(x1 - x0);
	const dy = Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx - dy;

	let x = x0;
	let y = y0;

	for (;;) {
		if (x >= 0 && x < width && y >= 0 && y < height) {
			if (grid[y][x] === " " || grid[y][x] === "·" || grid[y][x] === "░") {
				grid[y][x] = char;
			}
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
// Design Tools Panel (Left)
// =============================================================================

function DesignToolsPanel(props: {
	mode: DesignMode;
	selectedSlider: number;
	setSelectedSlider: (idx: number) => void;
	values: Map<string, number>;
	onValueChange: (id: string, value: number) => void;
	onApply: () => void;
	onReset: () => void;
	onDerotate: () => void;
	onModeChange: (mode: DesignMode) => void;
	editing: boolean;
	onEditingChange: (editing: boolean) => void;
	nacaInput: string;
	onNacaInputChange: (val: string) => void;
	onGenerateNaca: () => void;
	blendWeight: number;
	onBlendWeightChange: (w: number) => void;
	blendAirfoil2: Airfoil | null;
	blendCandidates: Airfoil[];
	blendPickerIndex: number;
	onBlendPickerChange: (idx: number) => void;
	displayMode: DisplayMode;
	onDisplayModeChange: (mode: DisplayMode) => void;
	// Inverse design props
	inverseMode: InverseMode;
	onInverseModeChange: (mode: InverseMode) => void;
	inverseAlpha: number;
	onInverseAlphaChange: (alpha: number) => void;
	inverseRe: number;
	onInverseReChange: (re: number) => void;
	inverseCpScale: number;
	onInverseCpScaleChange: (scale: number) => void;
	inverseRunning: boolean;
	onRunInverseDesign: () => void;
	inverseResult: InverseDesignResult | null;
	// Compare mode props
	compareAirfoil1: Airfoil | null;
	compareAirfoil2: Airfoil | null;
	compareCandidates: Airfoil[];
	comparePickerIndex: number;
	comparePickerIndexA: number;
	compareFocus: "a" | "b";
	compareLockedA: boolean;
	compareLockedB: boolean;
	onComparePickerChange: (idx: number) => void;
	onComparePickerChangeA: (idx: number) => void;
	onCompareSetFocus: (focus: "a" | "b") => void;
	onCompareLockToggle: (which: "a" | "b") => void;
	onCompareRunAnalysis: (type: "quick" | "polar") => void;
}) {
	const airfoil = () => state.selectedAirfoil;

	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.pointEditorOpen ||
			state.pparOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen || state.learnOpen ||
			state.exportOpen
		)
			return;

		if (state.activeTab !== "design") return;

		// Esc exits editing / a sub-mode back to modify — works from any panel focus
		// (symmetric with the mode switches below, so you can never get stuck).
		if (key.name === "escape") {
			if (props.editing) {
				props.onEditingChange(false);
				return;
			}
			if (props.mode !== "modify") {
				props.onModeChange("modify");
				return;
			}
		}

		// Mode switches affect the whole Design tab, so they work from any panel
		// focus (not only the GDES/browser panel) — same shortcuts as the slider
		// list, only from the base "modify" mode and when not mid-edit.
		if (!props.editing && props.mode === "modify") {
			switch (key.name) {
				case "n":
					props.onModeChange("naca");
					return;
				case "b":
					props.onModeChange("blend");
					return;
				case "c":
					props.onModeChange("compare");
					return;
				case "i":
					props.onModeChange("inverse");
					return;
				case "o":
					props.onModeChange("optimize");
					return;
			}
		}

		if (!isPanelEngaged("browser")) return;

		// Display toggle
		if (key.name === "v") {
			const modes: DisplayMode[] = [
				"line",
				"both",
				"graph",
				"points",
				"graphics",
			];
			const idx = modes.indexOf(props.displayMode);
			props.onDisplayModeChange(modes[(idx + 1) % modes.length]);
			return;
		}

		// NACA mode
		if (props.mode === "naca") {
			if (key.name === "return") {
				props.onGenerateNaca();
			} else if (key.name === "backspace") {
				props.onNacaInputChange(props.nacaInput.slice(0, -1));
			} else if (/^[0-9]$/.test(key.name || "")) {
				if (props.nacaInput.length < 5) {
					props.onNacaInputChange(props.nacaInput + key.name);
				}
			}
			return;
		}

		// Blend mode
		if (props.mode === "blend") {
			if (key.name === "h" || key.name === "left") {
				// Use rounding to avoid floating point precision issues
				const newVal = Math.max(
					0,
					Math.round((props.blendWeight - 0.02) * 100) / 100,
				);
				props.onBlendWeightChange(newVal);
			} else if (key.name === "l" || key.name === "right") {
				// Use rounding to avoid floating point precision issues
				const newVal = Math.min(
					1,
					Math.round((props.blendWeight + 0.02) * 100) / 100,
				);
				props.onBlendWeightChange(newVal);
			} else if (key.name === "j" || key.name === "down") {
				// Navigate blend picker
				props.onBlendPickerChange(
					Math.min(
						props.blendPickerIndex + 1,
						props.blendCandidates.length - 1,
					),
				);
			} else if (key.name === "k" || key.name === "up") {
				props.onBlendPickerChange(Math.max(props.blendPickerIndex - 1, 0));
			} else if (key.name === "return") {
				props.onApply();
			}
			return;
		}

		// Inverse design mode
		if (props.mode === "inverse") {
			if (key.name === "m" || key.name === "tab") {
				// Toggle between MDES and QDES
				props.onInverseModeChange(
					props.inverseMode === "mdes" ? "qdes" : "mdes",
				);
			} else if (key.name === "h" || key.name === "left") {
				// Decrease Cp scale
				props.onInverseCpScaleChange(
					Math.max(0.5, props.inverseCpScale - 0.02),
				);
			} else if (key.name === "l" || key.name === "right") {
				// Increase Cp scale
				props.onInverseCpScaleChange(
					Math.min(1.5, props.inverseCpScale + 0.02),
				);
			} else if (key.name === "j" || key.name === "down") {
				// Decrease alpha
				props.onInverseAlphaChange(Math.max(-5, props.inverseAlpha - 0.5));
			} else if (key.name === "k" || key.name === "up") {
				// Increase alpha
				props.onInverseAlphaChange(Math.min(15, props.inverseAlpha + 0.5));
			} else if (key.name === "return") {
				if (!props.inverseRunning) {
					props.onRunInverseDesign();
				}
			}
			return;
		}

		// Compare mode
		if (props.mode === "compare") {
			const bothLocked = props.compareLockedA && props.compareLockedB;

			// When both locked, enable analysis shortcuts
			if (bothLocked) {
				if (key.name === "a") {
					// Quick analysis (instead of selecting A picker)
					props.onCompareRunAnalysis("quick");
					return;
				}
				if (key.name === "p") {
					// Polar analysis
					props.onCompareRunAnalysis("polar");
					return;
				}
			}

			// 'a' key selects A picker (unlocks if locked)
			if (key.name === "a") {
				props.onCompareSetFocus("a");
				return;
			}
			// 'b' key selects B picker (unlocks if locked)
			if (key.name === "b") {
				props.onCompareSetFocus("b");
				return;
			}

			// Enter locks the currently focused airfoil
			if (key.name === "return") {
				props.onCompareLockToggle(props.compareFocus);
				return;
			}

			// j/k navigates the active picker (only if not locked)
			if (key.name === "j" || key.name === "down") {
				if (props.compareFocus === "a" && !props.compareLockedA) {
					props.onComparePickerChangeA(
						Math.min(
							props.comparePickerIndexA + 1,
							props.compareCandidates.length - 1,
						),
					);
				} else if (props.compareFocus === "b" && !props.compareLockedB) {
					props.onComparePickerChange(
						Math.min(
							props.comparePickerIndex + 1,
							props.compareCandidates.length - 1,
						),
					);
				}
			} else if (key.name === "k" || key.name === "up") {
				if (props.compareFocus === "a" && !props.compareLockedA) {
					props.onComparePickerChangeA(
						Math.max(props.comparePickerIndexA - 1, 0),
					);
				} else if (props.compareFocus === "b" && !props.compareLockedB) {
					props.onComparePickerChange(
						Math.max(props.comparePickerIndex - 1, 0),
					);
				}
			}
			return;
		}

		// Modify mode - not editing
		if (!props.editing) {
			switch (key.name) {
				case "j":
				case "down":
					props.setSelectedSlider(
						Math.min(props.selectedSlider + 1, SLIDERS.length - 1),
					);
					break;
				case "k":
				case "up":
					props.setSelectedSlider(Math.max(props.selectedSlider - 1, 0));
					break;
				case "return":
					props.onEditingChange(true);
					break;
				// n/b/c/i/o (mode switches) are handled near the top of this handler
				// so they work from any panel focus, not only the GDES panel.
				case "d":
					props.onDerotate();
					break;
				case "r":
					props.onReset();
					break;
				case "0": {
					const slider = SLIDERS[props.selectedSlider];
					props.onValueChange(slider.id, slider.defaultValue);
					break;
				}
			}
			return;
		}

		// Modify mode - editing (h/l adjust, blocks global nav)
		switch (key.name) {
			case "j":
			case "down":
				props.setSelectedSlider(
					Math.min(props.selectedSlider + 1, SLIDERS.length - 1),
				);
				break;
			case "k":
			case "up":
				props.setSelectedSlider(Math.max(props.selectedSlider - 1, 0));
				break;
			case "h":
			case "left": {
				const slider = SLIDERS[props.selectedSlider];
				const current = props.values.get(slider.id) ?? slider.defaultValue;
				props.onValueChange(
					slider.id,
					Math.max(slider.min, current - slider.step),
				);
				break;
			}
			case "l":
			case "right": {
				const slider = SLIDERS[props.selectedSlider];
				const current = props.values.get(slider.id) ?? slider.defaultValue;
				props.onValueChange(
					slider.id,
					Math.min(slider.max, current + slider.step),
				);
				break;
			}
			case "return":
				props.onApply();
				props.onEditingChange(false);
				break;
			case "r":
				props.onReset();
				break;
			case "0": {
				const slider = SLIDERS[props.selectedSlider];
				props.onValueChange(slider.id, slider.defaultValue);
				break;
			}
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
				GDES Tools
			</text>
			<box height={1} />

			<Show when={props.editing}>
				<text fg="#ff8800" attributes={TextAttributes.BOLD}>
					[EDIT] ←→ adjust
				</text>
				<box height={1} />
			</Show>

			<Show when={props.mode === "modify"}>
				<Show
					when={airfoil()}
					fallback={<text fg="#666666">Select airfoil first</text>}
				>
					<For each={SLIDERS}>
						{(slider, idx) => {
							const value = () =>
								props.values.get(slider.id) ?? slider.defaultValue;
							const isSelected = () => idx() === props.selectedSlider;
							const isModified = () => value() !== slider.defaultValue;
							const displayValue = () =>
								(value() * slider.displayMultiplier).toFixed(
									slider.step < 0.01 ? 3 : slider.step < 0.1 ? 2 : 1,
								);
							const sliderPos = () => {
								const range = slider.max - slider.min;
								return Math.round(((value() - slider.min) / range) * 8);
							};

							return (
								<box flexDirection="row" width="100%">
									<box width={13}>
										<text
											fg={
												isSelected()
													? props.editing
														? "#ff8800"
														: "#ffffff"
													: isModified()
														? "#00ff88"
														: "#888888"
											}
											attributes={isSelected() ? TextAttributes.BOLD : 0}
										>
											{isSelected() ? ">" : " "}
											{slider.label.padEnd(11)}
										</text>
									</box>
									<text fg={isSelected() ? "#00ff88" : "#555555"}>
										[{"█".repeat(sliderPos())}
										{"░".repeat(8 - sliderPos())}]
									</text>
									<text fg={isModified() ? "#00ff88" : "#888888"}>
										{" "}
										{displayValue()}
										{slider.unit}
									</text>
								</box>
							);
						}}
					</For>

					<box height={1} />
					<text fg="#555555">────────────────────</text>
					<Show
						when={!props.editing}
						fallback={
							<box flexDirection="column">
								<text fg="#888888">←→ adjust | ↑↓ select</text>
								<text fg="#888888">[0] reset | [Esc] exit</text>
								<text fg="#00ff88">[Enter] apply & exit</text>
							</box>
						}
					>
						<text fg="#888888">↑↓ select slider</text>
						<text fg="#00ff88">[Enter] edit mode</text>
						<text fg="#666666">[n] NACA | [b] blend</text>
						<text fg="#666666">[c] compare | [i] inverse</text>
						<text fg="#666666">[d] DERO | [r] reset</text>
					</Show>
				</Show>
			</Show>

			<Show when={props.mode === "naca"}>
				<text fg="#888888">NACA designation:</text>
				<box height={1} />
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>
					NACA {props.nacaInput.padEnd(5, "_")}
				</text>
				<box height={1} />
				<text fg="#666666">Type 4-5 digits</text>
				<text fg="#555555"> 0012 - symmetric</text>
				<text fg="#555555"> 2412 - cambered</text>
				<text fg="#555555"> 4415 - high-lift</text>
				<box height={1} />
				<text fg="#888888">[Enter] generate | [Esc] cancel</text>
			</Show>

			<Show when={props.mode === "blend"}>
				<text fg="#888888">Blend airfoils:</text>
				<box height={1} />

				{/* First airfoil (current selection) */}
				<text fg="#ffffff">{airfoil()?.name || "Select first"}</text>

				{/* Blend weight slider */}
				<box height={1} />
				<text fg="#666666">
					{Math.round((1 - props.blendWeight) * 100)}% /{" "}
					{Math.round(props.blendWeight * 100)}%
				</text>
				<text fg="#00ff88">
					[{"█".repeat(Math.round(props.blendWeight * 10))}
					{"░".repeat(10 - Math.round(props.blendWeight * 10))}]
				</text>

				{/* Second airfoil picker */}
				<box height={1} />
				<text fg="#888888">Blend with:</text>
				<Show
					when={props.blendAirfoil2}
					fallback={<text fg="#ff8800">↑↓ select 2nd airfoil</text>}
				>
					<text fg="#00aaff">{props.blendAirfoil2?.name}</text>
				</Show>

				{/* Quick picker list */}
				<box height={1} />
				<For each={props.blendCandidates.slice(0, 5)}>
					{(candidate, idx) => (
						<text
							fg={idx() === props.blendPickerIndex ? "#ffffff" : "#666666"}
							attributes={
								idx() === props.blendPickerIndex ? TextAttributes.BOLD : 0
							}
						>
							{idx() === props.blendPickerIndex ? ">" : " "}{" "}
							{candidate.name.slice(0, 18)}
						</text>
					)}
				</For>

				<box height={1} />
				<text fg="#888888">←→ weight | ↑↓ pick</text>
				<text fg="#888888">[Enter] apply | [Esc] cancel</text>
			</Show>

			<Show when={props.mode === "inverse"}>
				<text fg="#888888">Inverse Design (XFOIL):</text>
				<box height={1} />

				{/* Mode toggle */}
				<box flexDirection="row">
					<text fg="#666666">Mode: </text>
					<text
						fg={props.inverseMode === "mdes" ? "#00ff88" : "#555555"}
						attributes={props.inverseMode === "mdes" ? TextAttributes.BOLD : 0}
					>
						MDES
					</text>
					<text fg="#666666"> / </text>
					<text
						fg={props.inverseMode === "qdes" ? "#00ff88" : "#555555"}
						attributes={props.inverseMode === "qdes" ? TextAttributes.BOLD : 0}
					>
						QDES
					</text>
				</box>
				<box height={1} />

				{/* Design alpha */}
				<box flexDirection="row">
					<text fg="#888888">Design α: </text>
					<text fg="#ffffff">{props.inverseAlpha.toFixed(1)}°</text>
				</box>

				{/* Cp scale */}
				<box flexDirection="row">
					<text fg="#888888">Cp scale: </text>
					<text fg="#ffffff">{props.inverseCpScale.toFixed(2)}x</text>
				</box>
				<text fg="#00ff88">
					[{"█".repeat(Math.round((props.inverseCpScale - 0.5) * 10))}
					{"░".repeat(10 - Math.round((props.inverseCpScale - 0.5) * 10))}]
				</text>

				{/* Re */}
				<box flexDirection="row">
					<text fg="#888888">Re: </text>
					<text fg="#ffffff">{props.inverseRe.toExponential(1)}</text>
				</box>

				<box height={1} />
				<Show when={props.inverseRunning}>
					<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
						Running XFOIL...
					</text>
				</Show>
				<Show when={!props.inverseRunning && props.inverseResult}>
					<text fg={props.inverseResult?.converged ? "#00ff88" : "#ff6666"}>
						{props.inverseResult?.converged ? "Converged" : "Failed"}
					</text>
					<text fg="#888888">
						RMS: {props.inverseResult?.rmsError.toFixed(5)}
					</text>
				</Show>

				<box height={1} />
				<text fg="#555555">────────────────────</text>
				<text fg="#666666">[m] toggle MDES/QDES</text>
				<text fg="#666666">↑↓ alpha | ←→ Cp scale</text>
				<text fg="#00ff88">[Enter] run design</text>
				<text fg="#888888">[Esc] cancel</text>

				<box height={1} />
				<text fg="#444444">MDES: Full inverse</text>
				<text fg="#444444">QDES: Mixed inverse</text>
			</Show>

			<Show when={props.mode === "compare"}>
				<text fg="#888888">Compare airfoils:</text>
				<box height={1} />

				{/* Airfoil A header */}
				<box flexDirection="row">
					<text
						fg={
							props.compareLockedA
								? "#00ff88"
								: props.compareFocus === "a"
									? "#00ffff"
									: "#006666"
						}
						attributes={
							props.compareFocus === "a" || props.compareLockedA
								? TextAttributes.BOLD
								: 0
						}
					>
						{props.compareLockedA
							? "🔒"
							: props.compareFocus === "a"
								? "▶ "
								: "  "}
						A:
					</text>
					<text
						fg={
							props.compareLockedA
								? "#00ff88"
								: props.compareFocus === "a"
									? "#00ffff"
									: "#006666"
						}
					>
						{props.compareAirfoil1?.name?.slice(0, 12) || "none"}
					</text>
					<Show when={props.compareLockedA}>
						<text fg="#00ff88"> [LOCKED]</text>
					</Show>
				</box>

				{/* Airfoil A picker (only show when focused and NOT locked) */}
				<Show when={props.compareFocus === "a" && !props.compareLockedA}>
					<For
						each={props.compareCandidates.slice(
							Math.max(0, props.comparePickerIndexA - 1),
							props.comparePickerIndexA + 4,
						)}
					>
						{(candidate, idx) => {
							const actualIdx = () =>
								Math.max(0, props.comparePickerIndexA - 1) + idx();
							const isSelected = () =>
								actualIdx() === props.comparePickerIndexA;
							return (
								<text
									fg={isSelected() ? "#00ffff" : "#444444"}
									attributes={isSelected() ? TextAttributes.BOLD : 0}
								>
									{isSelected() ? " >" : "  "} {candidate.name.slice(0, 16)}
								</text>
							);
						}}
					</For>
				</Show>

				<box height={1} />

				{/* Airfoil B header */}
				<box flexDirection="row">
					<text
						fg={
							props.compareLockedB
								? "#00ff88"
								: props.compareFocus === "b"
									? "#ffaa00"
									: "#665500"
						}
						attributes={
							props.compareFocus === "b" || props.compareLockedB
								? TextAttributes.BOLD
								: 0
						}
					>
						{props.compareLockedB
							? "🔒"
							: props.compareFocus === "b"
								? "▶ "
								: "  "}
						B:
					</text>
					<text
						fg={
							props.compareLockedB
								? "#00ff88"
								: props.compareFocus === "b"
									? "#ffaa00"
									: "#665500"
						}
					>
						{props.compareAirfoil2?.name?.slice(0, 12) || "none"}
					</text>
					<Show when={props.compareLockedB}>
						<text fg="#00ff88"> [LOCKED]</text>
					</Show>
				</box>

				{/* Airfoil B picker (only show when focused and NOT locked) */}
				<Show when={props.compareFocus === "b" && !props.compareLockedB}>
					<For
						each={props.compareCandidates.slice(
							Math.max(0, props.comparePickerIndex - 1),
							props.comparePickerIndex + 4,
						)}
					>
						{(candidate, idx) => {
							const actualIdx = () =>
								Math.max(0, props.comparePickerIndex - 1) + idx();
							const isSelected = () => actualIdx() === props.comparePickerIndex;
							return (
								<text
									fg={isSelected() ? "#ffaa00" : "#444444"}
									attributes={isSelected() ? TextAttributes.BOLD : 0}
								>
									{isSelected() ? " >" : "  "} {candidate.name.slice(0, 16)}
								</text>
							);
						}}
					</For>
				</Show>

				<box height={1} />
				<text fg="#555555">────────────────────</text>
				<Show when={props.compareLockedA && props.compareLockedB}>
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>
						Both locked!
					</text>
					<text fg="#00ff88">[a] quick analysis</text>
					<text fg="#00ff88">[p] polar analysis</text>
					<text fg="#888888">[a]/[b] unlock & reselect</text>
				</Show>
				<Show when={!(props.compareLockedA && props.compareLockedB)}>
					<text fg="#888888">[a]/[b] select picker</text>
					<text fg="#888888">↑↓ navigate | [Enter] lock</text>
				</Show>
				<text fg="#888888">[Esc] exit compare</text>
			</Show>

			<box flexGrow={1} />
			<text fg="#555555">[v] view: {props.displayMode}</text>
		</box>
	);
}

// =============================================================================
// Design Preview Panel (Main)
// =============================================================================

function DesignPreviewPanel(props: {
	originalAirfoil: Airfoil | null;
	modifiedAirfoil: Airfoil | null;
	originalProps: GeometryProperties | null;
	modifiedProps: GeometryProperties | null;
	mode: DesignMode;
	nacaPreview: Airfoil | null;
	displayMode: DisplayMode;
	// Compare mode props
	compareAirfoil1: Airfoil | null;
	compareAirfoil2: Airfoil | null;
	// Inverse-design result (its Cp comparison shows in the preview)
	inverseResult: InverseDesignResult | null;
}) {
	const [previewTextSize, setPreviewTextSize] = createSignal({
		width: 58,
		height: 14,
	});
	const WIDTH = () => previewTextSize().width;
	const HEIGHT = () => previewTextSize().height;
	const renderer = useRenderer();
	const [previewLayoutTick, setPreviewLayoutTick] = createSignal(0);
	let activeKittyPreviewImageId: number | null = null;
	let kittyWriteTimer: ReturnType<typeof setTimeout> | undefined;

	createEffect(() => {
		previewLayoutTick();
		void layoutEpoch(); // re-paint at the new box position after a resize settles

		const isGraphicsMode = props.displayMode === "graphics";
		const protocol = isGraphicsMode ? getProtocol() : "none";
		const shouldUseKittyOverlay =
			state.activeTab === "design" &&
			isGraphicsMode &&
			(protocol === "kitty" || protocol === "sixel") &&
			!isAnyOverlayOpen();

		if (!shouldUseKittyOverlay) {
			if (activeKittyPreviewImageId !== null) {
				writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
				activeKittyPreviewImageId = null;
			}
			return;
		}

		const previewBox = renderer.root.findDescendantById("design-preview-box");
		if (!previewBox) {
			if (activeKittyPreviewImageId !== null) {
				writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
				activeKittyPreviewImageId = null;
			}
			return;
		}

		setPreviewTextSize({
			width: Math.max(30, previewBox.width - 2),
			height: Math.max(8, previewBox.height - 2),
		});

		// Centered, border-clearing, box-filling placement (unit-tested in
		// preview-placement.test.ts) — same as the Airfoils tab.
		const placement = computePreviewPlacement(previewBox);
		const contentCol = placement.col;
		const contentRow = placement.row;
		const contentWidthCells = placement.cols;
		let contentHeightCells = placement.rows;

		// Keep the image above the tutorial banner (an absolute box pinned to the
		// bottom 16 rows) so the raw kitty write doesn't cover the tutorial text —
		// same as the Airfoils tab. Shrink rather than hide during the tour.
		if (tutorialState.activeTutorial && tutorialState.overlayVisible) {
			const maxBottom = renderer.height - 16 - 1; // 1-row gap above the banner
			if (contentRow + contentHeightCells > maxBottom) {
				contentHeightCells = maxBottom - contentRow;
			}
		}

		// Too little room left above the banner to draw a sensible airfoil — clear
		// rather than squash it into a sliver.
		if (contentHeightCells < 4) {
			if (kittyWriteTimer) {
				clearTimeout(kittyWriteTimer);
				kittyWriteTimer = undefined;
			}
			if (activeKittyPreviewImageId !== null) {
				writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
				activeKittyPreviewImageId = null;
			}
			return;
		}

		// Size in cells (kitty c=/r=) so the preview fills its box regardless of
		// cell-pixel detection (unreliable / often null). Nominal 2:1 cell aspect.
		const imageWidthPx = Math.max(120, contentWidthCells * 10);
		const imageHeightPx = Math.max(72, contentHeightCells * 20);

		const imageId = DESIGN_PREVIEW_IMAGE_ID;
		const proto = protocol as "kitty" | "sixel";
		const geom = {
			width: imageWidthPx,
			height: imageHeightPx,
			backgroundColor: "#0a0a1a",
		};

		// Render the active view to ONE opaque buffer, then emit kitty OR sixel via
		// the shared dispatcher — so compare/modify/inverse/preview all show on
		// Windows/sixel terminals exactly as they do on kitty.
		let buf: ReturnType<typeof renderAirfoilToBuffer> | null = null;

		if (
			props.mode === "compare" &&
			props.compareAirfoil1?.coordinates &&
			props.compareAirfoil2?.coordinates
		) {
			buf = renderComparisonToBuffer(
				props.compareAirfoil1.coordinates,
				props.compareAirfoil2.coordinates,
				{ ...geom, lineWidth: 3, interpolationPoints: 1200 },
			);
		} else if (
			props.mode === "modify" &&
			props.originalAirfoil?.coordinates &&
			props.modifiedAirfoil?.coordinates
		) {
			buf = renderComparisonToBuffer(
				props.originalAirfoil.coordinates,
				props.modifiedAirfoil.coordinates,
				{ ...geom, lineWidth: 3, interpolationPoints: 1200 },
			);
		} else if (props.mode === "inverse" && props.inverseResult) {
			// Inverse design: show the target-vs-achieved Cp comparison.
			const spec = inverseCpSpec(props.inverseResult);
			buf = renderPlotToBuffer(spec.series, { ...geom, ...spec.opts });
		} else {
			const coords =
				(props.mode === "naca" ? props.nacaPreview?.coordinates : null) ??
				props.modifiedAirfoil?.coordinates ??
				props.originalAirfoil?.coordinates ??
				props.compareAirfoil1?.coordinates ??
				null;

			if (coords) {
				buf = renderAirfoilToBuffer(coords, {
					...geom,
					showChord: true,
					lineColor: "#00ff88",
					chordColor: "#444444",
					lineWidth: 3,
					interpolationPoints: 1200,
				});
			}
		}

		const overlay = buf
			? rgbaToPositionedGraphics(buf, proto, contentRow, contentCol, {
					cols: contentWidthCells,
					rows: contentHeightCells,
					zIndex: 10,
					imageId,
				})
			: null;

		const preDelete =
			proto === "kitty" && activeKittyPreviewImageId !== null
				? deleteKittyImage(activeKittyPreviewImageId)
				: "";

		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
		}
		kittyWriteTimer = setTimeout(() => {
			writeTerminalRaw(renderer, preDelete + (overlay ?? ""));
		}, 16);

		activeKittyPreviewImageId = overlay && proto === "kitty" ? imageId : null;
	});

	onCleanup(() => {
		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
		}
		if (activeKittyPreviewImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
			activeKittyPreviewImageId = null;
		}
	});

	// Single airfoil lines (for non-comparison)
	const singleLines = createMemo(() => {
		if (props.displayMode === "graphics") {
			return Array.from({ length: HEIGHT() }, () => " ");
		}

		// NACA preview mode
		if (props.mode === "naca" && props.nacaPreview?.coordinates) {
			return renderAirfoilASCII(
				props.nacaPreview.coordinates,
				WIDTH(),
				HEIGHT(),
				props.displayMode,
			);
		}

		const orig = props.originalAirfoil;
		if (!orig?.coordinates) {
			return ["", "    No airfoil selected", "", "    Select in Airfoils tab"];
		}

		// If no modifications, show original
		if (!props.modifiedAirfoil?.coordinates) {
			return renderAirfoilASCII(
				orig.coordinates,
				WIDTH(),
				HEIGHT(),
				props.displayMode,
			);
		}

		return null; // Will use comparison layers instead
	});

	// Comparison layers (original=dim, modified=bright)
	// Explicit dependency on modifiedAirfoil to ensure reactivity
	const comparisonLayers = createMemo(() => {
		const orig = props.originalAirfoil?.coordinates;
		const mod = props.modifiedAirfoil?.coordinates;

		// Need both airfoils and be in modify mode
		if (props.mode !== "modify" || !orig || !mod) {
			return null;
		}

		// Always use braille layers for comparison - gives solid lines for both airfoils
		// The renderComparisonBrailleLayers function returns { original: string[], modified: string[] }
		// which allows overlaying original (dim) and modified (bright) layers
		return renderComparisonBrailleLayers(orig, mod, WIDTH(), HEIGHT());
	});

	// Compare mode layers (A=cyan, B=orange)
	const compareModeLayers = createMemo(
		(): { original: string[]; modified: string[] } | null => {
			if (props.mode !== "compare") return null;

			// Use compareAirfoil1 (user selected) for A
			const airfoilA = props.compareAirfoil1?.coordinates;
			const airfoilB = props.compareAirfoil2?.coordinates;

			// If no A selected, show nothing
			if (!airfoilA) {
				return null;
			}

			// If no B selected yet, just render A (empty modified layer)
			if (!airfoilB) {
				const aLines = renderAirfoilBraille(airfoilA, WIDTH(), HEIGHT());
				const emptyLines = aLines.map(() => "⠀".repeat(WIDTH()));
				return {
					original: aLines,
					modified: emptyLines,
				};
			}

			// Render both airfoils (original=A, modified=B)
			return renderComparisonBrailleLayers(
				airfoilA,
				airfoilB,
				WIDTH(),
				HEIGHT(),
			);
		},
	);

	// Compute geometry properties for compare airfoils
	const compareAirfoil1Props = createMemo(() => {
		const a = props.compareAirfoil1;
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const compareAirfoil2Props = createMemo(() => {
		const a = props.compareAirfoil2;
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	return (
		<box padding={1} flexDirection="column">
			<box flexDirection="row" justifyContent="space-between">
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					Preview
				</text>
				<Show when={props.modifiedAirfoil && props.mode !== "compare"}>
					<text fg="#00ff88">[Modified]</text>
				</Show>
				<Show when={props.mode === "naca" && props.nacaPreview}>
					<text fg="#00aaff">[NACA]</text>
				</Show>
				<Show when={props.mode === "compare"}>
					<text fg="#00ffff">[Compare]</text>
				</Show>
			</box>
			<box height={1} />

			<box
				id="design-preview-box"
				border
				borderColor="#333333"
				padding={0}
				height={16}
				onSizeChange={() => setPreviewLayoutTick((value) => value + 1)}
			>
				{/* Compare mode - overlay two airfoils with different colors */}
				<Show
					when={
						props.displayMode !== "graphics" &&
						props.mode === "compare" &&
						compareModeLayers()
					}
				>
					<box flexDirection="column">
						<For each={compareModeLayers()?.original ?? []}>
							{(line, idx) => {
								const bLine = compareModeLayers()?.modified?.[idx()] ?? "";
								// Overlay: show A (cyan) where B is empty, B (orange) where B has content
								return (
									<box flexDirection="row">
										<For each={[...line]}>
											{(char, charIdx) => {
												const bChar = bLine[charIdx()] ?? " ";
												const aHasContent = char !== "⠀" && char !== " ";
												const bHasContent = bChar !== "⠀" && bChar !== " ";

												// Determine color based on overlap
												const color =
													bHasContent && aHasContent
														? "#ffffff"
														: bHasContent
															? "#ffaa00"
															: aHasContent
																? "#00ffff"
																: undefined;
												const displayChar = bHasContent ? bChar : char;

												return <text fg={color}>{displayChar}</text>;
											}}
										</For>
									</box>
								);
							}}
						</For>
					</box>
				</Show>

				{/* Comparison mode - show modified airfoil with solid lines */}
				<Show
					when={
						props.displayMode !== "graphics" &&
						props.mode !== "compare" &&
						comparisonLayers()
					}
				>
					<box flexDirection="column">
						<For each={comparisonLayers()?.modified ?? []}>
							{(line) => <text fg="#00ff88">{line}</text>}
						</For>
					</box>
				</Show>

				{/* Single airfoil mode */}
				<Show
					when={
						props.mode !== "compare" && !comparisonLayers() && singleLines()
					}
				>
					<box flexDirection="column">
						<For each={singleLines() ?? []}>
							{(line) => <text fg="#00ff88">{line}</text>}
						</For>
					</box>
				</Show>
			</box>

			{/* Compare mode legend and properties */}
			<Show when={props.mode === "compare"}>
				<box flexDirection="row" gap={2}>
					<text fg="#00ffff">
						■ A: {props.compareAirfoil1?.name?.slice(0, 15) || "none"}
					</text>
					<text fg="#ffaa00">
						■ B: {props.compareAirfoil2?.name?.slice(0, 15) || "none"}
					</text>
				</box>

				<Show when={compareAirfoil1Props() && compareAirfoil2Props()}>
					<box height={1} />
					<text fg="#555555">────────────────────────────────────────────</text>
					<box flexDirection="row" gap={2}>
						<box flexDirection="column" width={20}>
							<text fg="#666666">Property</text>
							<text fg="#888888">t/c:</text>
							<text fg="#888888">camber:</text>
							<text fg="#888888">TE gap:</text>
						</box>
						<box flexDirection="column" width={15}>
							<text fg="#00ffff">A</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.maxThickness ?? 0) * 100).toFixed(2)}
								%
							</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.maxCamber ?? 0) * 100).toFixed(2)}%
							</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.teThickness ?? 0) * 100).toFixed(3)}%
							</text>
						</box>
						<box flexDirection="column" width={15}>
							<text fg="#ffaa00">B</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.maxThickness ?? 0) * 100).toFixed(2)}
								%
							</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.maxCamber ?? 0) * 100).toFixed(2)}%
							</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.teThickness ?? 0) * 100).toFixed(3)}%
							</text>
						</box>
					</box>
				</Show>
			</Show>

			<Show when={props.modifiedAirfoil && props.mode === "modify"}>
				<box flexDirection="row" gap={2}>
					<text fg="#00ff88">■ modified preview</text>
					<text fg="#555555">(r to reset)</text>
				</box>
			</Show>

			<Show
				when={
					props.mode === "modify" && props.originalProps && props.modifiedProps
				}
			>
				<box height={1} />
				<box flexDirection="row" gap={4}>
					<box flexDirection="column">
						<text fg="#666666">t/c:</text>
						<text fg="#666666">camber:</text>
						<text fg="#666666">TE gap:</text>
					</box>
					<box flexDirection="column">
						<text fg="#ffffff">
							{((props.originalProps?.maxThickness ?? 0) * 100).toFixed(2)}% →{" "}
							{((props.modifiedProps?.maxThickness ?? 0) * 100).toFixed(2)}%
						</text>
						<text fg="#ffffff">
							{((props.originalProps?.maxCamber ?? 0) * 100).toFixed(2)}% →{" "}
							{((props.modifiedProps?.maxCamber ?? 0) * 100).toFixed(2)}%
						</text>
						<text fg="#ffffff">
							{((props.originalProps?.teThickness ?? 0) * 100).toFixed(3)}% →{" "}
							{((props.modifiedProps?.teThickness ?? 0) * 100).toFixed(3)}%
						</text>
					</box>
				</box>
			</Show>

			<Show when={props.mode === "naca" && props.nacaPreview}>
				<box height={1} />
				<text fg="#888888">{props.nacaPreview?.name}</text>
				<text fg="#666666">
					t/c:{" "}
					{((props.nacaPreview?.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
					| camber:{" "}
					{((props.nacaPreview?.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%
				</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Design Actions Panel (Right)
// =============================================================================

function DesignActionsPanel(props: {
	originalAirfoil: Airfoil | null;
	modifiedAirfoil: Airfoil | null;
	pendingChanges: boolean;
	mode: DesignMode;
	editing: boolean;
	onSave: () => void;
	onAnalyze: () => void;
	onDiscard: () => void;
	// Compare mode props
	compareAirfoilA: Airfoil | null;
	compareAirfoilB: Airfoil | null;
	compareLockedA: boolean;
	compareLockedB: boolean;
	compareResultA: { CL: number; CD: number; CM: number; LD: number } | null;
	compareResultB: { CL: number; CD: number; CM: number; LD: number } | null;
	compareAnalyzing: boolean;
}) {
	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.pointEditorOpen ||
			state.pparOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen || state.learnOpen ||
			state.exportOpen
		)
			return;

		if (!isPanelEngaged("results") || state.activeTab !== "design")
			return;
		if (props.editing) return;

		switch (key.name) {
			case "s":
				if (props.pendingChanges) props.onSave();
				break;
			case "a":
				// Analyze modified airfoil, or original if no modifications
				if (props.modifiedAirfoil || props.originalAirfoil) props.onAnalyze();
				break;
			case "d":
				if (props.pendingChanges) props.onDiscard();
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
				{props.mode === "compare" ? "Compare Info" : "Actions"}
			</text>
			<box height={1} />

			{/* Compare mode - show detailed airfoil info */}
			<Show when={props.mode === "compare"}>
				{/* Airfoil A info */}
				<text fg="#00ffff" attributes={TextAttributes.BOLD}>
					A: {props.compareAirfoilA?.name?.slice(0, 18) || "Not selected"}
				</text>
				<Show when={props.compareLockedA && props.compareAirfoilA}>
					<text fg="#888888">src: {props.compareAirfoilA?.source || "?"}</text>
					<Show when={props.compareAirfoilA?.metadata?.maxThickness}>
						<text fg="#666666">
							t/c:{" "}
							{(
								(props.compareAirfoilA?.metadata?.maxThickness || 0) * 100
							).toFixed(1)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilA?.metadata?.maxCamber}>
						<text fg="#666666">
							cam:{" "}
							{(
								(props.compareAirfoilA?.metadata?.maxCamber || 0) * 100
							).toFixed(2)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilA?.kulfan}>
						<text fg="#00ff88">Has Kulfan params</text>
					</Show>
					<Show
						when={
							!props.compareAirfoilA?.kulfan &&
							props.compareAirfoilA?.coordinates
						}
					>
						<text fg="#ffaa00">Coords only (XFOIL)</text>
					</Show>
				</Show>
				<Show when={!props.compareLockedA}>
					<text fg="#666666">[not locked]</text>
				</Show>

				<box height={1} />

				{/* Airfoil B info */}
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					B: {props.compareAirfoilB?.name?.slice(0, 18) || "Not selected"}
				</text>
				<Show when={props.compareLockedB && props.compareAirfoilB}>
					<text fg="#888888">src: {props.compareAirfoilB?.source || "?"}</text>
					<Show when={props.compareAirfoilB?.metadata?.maxThickness}>
						<text fg="#666666">
							t/c:{" "}
							{(
								(props.compareAirfoilB?.metadata?.maxThickness || 0) * 100
							).toFixed(1)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilB?.metadata?.maxCamber}>
						<text fg="#666666">
							cam:{" "}
							{(
								(props.compareAirfoilB?.metadata?.maxCamber || 0) * 100
							).toFixed(2)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilB?.kulfan}>
						<text fg="#00ff88">Has Kulfan params</text>
					</Show>
					<Show
						when={
							!props.compareAirfoilB?.kulfan &&
							props.compareAirfoilB?.coordinates
						}
					>
						<text fg="#ffaa00">Coords only (XFOIL)</text>
					</Show>
				</Show>
				<Show when={!props.compareLockedB}>
					<text fg="#666666">[not locked]</text>
				</Show>

				{/* Analysis results */}
				<Show when={props.compareResultA || props.compareResultB}>
					<box height={1} />
					<text fg="#555555">────────────</text>
					<text fg="#ffffff" attributes={TextAttributes.BOLD}>
						Analysis (α=5°)
					</text>
				</Show>

				<Show when={props.compareResultA}>
					<text fg="#00ffff">
						A: L/D={props.compareResultA?.LD.toFixed(1)} CL=
						{props.compareResultA?.CL.toFixed(3)}
					</text>
				</Show>

				<Show when={props.compareResultB}>
					<text fg="#ffaa00">
						B: L/D={props.compareResultB?.LD.toFixed(1)} CL=
						{props.compareResultB?.CL.toFixed(3)}
					</text>
				</Show>

				<Show when={props.compareResultA && props.compareResultB}>
					{(() => {
						const resA = props.compareResultA;
						const resB = props.compareResultB;
						if (!resA || !resB) return null;
						const diffLD = resB.LD - resA.LD;
						const diffCL = resB.CL - resA.CL;
						const better = diffLD > 0 ? "B" : diffLD < 0 ? "A" : "=";
						return (
							<>
								<text
									fg={
										diffLD > 0 ? "#00ff88" : diffLD < 0 ? "#ff6666" : "#888888"
									}
								>
									ΔL/D: {diffLD > 0 ? "+" : ""}
									{diffLD.toFixed(1)} ({better} better)
								</text>
								<text
									fg={
										diffCL > 0 ? "#00ff88" : diffCL < 0 ? "#ff6666" : "#888888"
									}
								>
									ΔCL: {diffCL > 0 ? "+" : ""}
									{diffCL.toFixed(3)}
								</text>
							</>
						);
					})()}
				</Show>

				<Show when={props.compareAnalyzing}>
					<text fg="#ffff00">Analyzing...</text>
				</Show>

				<box flexGrow={1} />
				<text fg="#555555">────────────</text>
				<Show when={props.compareLockedA && props.compareLockedB}>
					<text fg="#00ff88">[a] quick | [p] polar</text>
				</Show>
				<Show when={!(props.compareLockedA && props.compareLockedB)}>
					<text fg="#888888">Lock both to analyze</text>
				</Show>
			</Show>

			{/* Normal mode actions */}
			<Show when={props.mode !== "compare"}>
				<Show
					when={props.originalAirfoil || props.mode === "naca"}
					fallback={<text fg="#666666">Select airfoil first</text>}
				>
					<Show when={props.originalAirfoil}>
						<text fg="#ffffff">{props.originalAirfoil?.name}</text>
						<box height={1} />
					</Show>

					<Show when={props.pendingChanges}>
						<text fg="#ffff00">Unsaved changes</text>
						<box height={1} />
					</Show>

					<text fg={props.pendingChanges ? "#00ff88" : "#666666"}>
						[s] Save version
					</text>
					<text
						fg={
							props.modifiedAirfoil || props.originalAirfoil
								? "#00ff88"
								: "#666666"
						}
					>
						[a] Analyze
					</text>
					<text fg={props.pendingChanges ? "#ff6666" : "#666666"}>
						[d] Discard
					</text>

					<box flexGrow={1} />

					<text fg="#555555">────────────</text>
					<text fg="#888888">Mode: {props.mode}</text>
					<Show when={props.editing}>
						<text fg="#ff8800">Editing...</text>
					</Show>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Design Tab
// =============================================================================

export function DesignTab() {
	const [mode, setMode] = createSignal<DesignMode>("modify");
	const [selectedSlider, setSelectedSlider] = createSignal(0);
	const [sliderValues, setSliderValues] = createSignal(
		new Map<string, number>(),
	);
	const [modifiedAirfoil, setModifiedAirfoil] = createSignal<Airfoil | null>(
		null,
	);
	const [editing, setEditing] = createSignal(false);
	// Default to image graphics when the terminal supports them (kitty OR sixel,
	// the Windows Terminal default), otherwise line.
	const detectedDesignProtocol = detectFromEnvSync();
	const defaultDesignDisplay: DisplayMode =
		detectedDesignProtocol === "kitty" || detectedDesignProtocol === "sixel"
			? "graphics"
			: "line";
	const [displayMode, setDisplayMode] = createSignal<DisplayMode>(defaultDesignDisplay);

	const [nacaInput, setNacaInput] = createSignal("");
	const [nacaPreview, setNacaPreview] = createSignal<Airfoil | null>(null);

	const [blendWeight, setBlendWeight] = createSignal(0.5);
	const [blendPickerIndex, setBlendPickerIndex] = createSignal(0);
	const [blendAirfoil2, setBlendAirfoil2] = createSignal<Airfoil | null>(null);

	// Confirmation state for discard
	const [confirmingDiscard, setConfirmingDiscard] = createSignal(false);

	// Inverse design state
	const [inverseMode, setInverseMode] = createSignal<InverseMode>("qdes");
	const [inverseAlpha, setInverseAlpha] = createSignal(5);
	const [inverseRe, setInverseRe] = createSignal(1e6);
	const [inverseCpScale, setInverseCpScale] = createSignal(1.0);
	const [inverseRunning, setInverseRunning] = createSignal(false);
	const [inverseResult, setInverseResult] =
		createSignal<InverseDesignResult | null>(null);

	// Compare mode state
	const [comparePickerIndex, setComparePickerIndex] = createSignal(0);
	const [compareAirfoil2, setCompareAirfoil2] = createSignal<Airfoil | null>(
		null,
	);
	const [comparePickerIndexA, setComparePickerIndexA] = createSignal(0);
	const [compareAirfoil1, setCompareAirfoil1] = createSignal<Airfoil | null>(
		null,
	);
	const [compareFocus, setCompareFocus] = createSignal<"a" | "b">("a"); // Which picker is active
	const [compareLockedA, setCompareLockedA] = createSignal(false);
	const [compareLockedB, setCompareLockedB] = createSignal(false);
	// Full airfoil data with Kulfan params (fetched from DB when locked)
	const [compareAirfoilFullA, setCompareAirfoilFullA] =
		createSignal<Airfoil | null>(null);
	const [compareAirfoilFullB, setCompareAirfoilFullB] =
		createSignal<Airfoil | null>(null);
	// Analysis results for compare mode
	const [compareResultA, setCompareResultA] = createSignal<{
		CL: number;
		CD: number;
		CM: number;
		LD: number;
	} | null>(null);
	const [compareResultB, setCompareResultB] = createSignal<{
		CL: number;
		CD: number;
		CM: number;
		LD: number;
	} | null>(null);
	const [compareAnalyzing, setCompareAnalyzing] = createSignal(false);

	// Filter candidates to exclude current airfoil (for blend mode)
	const blendCandidates = createMemo(() => {
		const current = state.selectedAirfoil;
		const allAirfoils = getLoadedAirfoils();
		return allAirfoils.filter((a) => a.id !== current?.id).slice(0, 20);
	});

	// All airfoils for compare mode (no filtering)
	const compareCandidates = createMemo(() => {
		return getLoadedAirfoils().slice(0, 50);
	});

	// Update blend airfoil when picker changes
	const handleBlendPickerChange = (idx: number) => {
		setBlendPickerIndex(idx);
		const candidates = blendCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setBlendAirfoil2(candidates[idx]);
		}
	};

	// Update compare airfoil B when picker changes
	const handleComparePickerChange = (idx: number) => {
		setComparePickerIndex(idx);
		const candidates = compareCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setCompareAirfoil2(candidates[idx]);
		}
	};

	// Update compare airfoil A when picker changes
	const handleComparePickerChangeA = (idx: number) => {
		setComparePickerIndexA(idx);
		const candidates = compareCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setCompareAirfoil1(candidates[idx]);
		}
	};

	// Set focus to A or B picker (unlocks if locked)
	const handleCompareSetFocus = (focus: "a" | "b") => {
		// If switching to A and it's locked, unlock it
		if (focus === "a" && compareLockedA()) {
			setCompareLockedA(false);
		}
		// If switching to B and it's locked, unlock it
		if (focus === "b" && compareLockedB()) {
			setCompareLockedB(false);
		}
		setCompareFocus(focus);
	};

	// Toggle lock state for A or B, and fetch full data from DB when locking
	const handleCompareLockToggle = async (which: "a" | "b") => {
		if (which === "a") {
			const wasLocked = compareLockedA();
			if (!wasLocked) {
				// Locking A - fetch full airfoil data
				const airfoil = compareAirfoil1();
				if (airfoil) {
					setStatusMessage(`Loading ${airfoil.name} data...`);
					try {
						// Fetch full data from database
						let fullAirfoil = await getAirfoilByIdAsync(airfoil.id);
						if (!fullAirfoil) {
							fullAirfoil = airfoil; // Use what we have
						}
						// Ensure Kulfan parameters exist
						if (!fullAirfoil.kulfan && fullAirfoil.coordinates) {
							setStatusMessage(
								`Fitting Kulfan params for ${fullAirfoil.name}...`,
							);
							const kulfan = coordinatesToKulfan(fullAirfoil.coordinates);
							fullAirfoil = { ...fullAirfoil, kulfan };
						}
						setCompareAirfoilFullA(fullAirfoil);
						setCompareAirfoil1(fullAirfoil); // Update display too
						setStatusMessage(`Locked A: ${fullAirfoil.name}`);
					} catch (err) {
						setStatusMessage(`Error loading ${airfoil.name}: ${err}`);
						return;
					}
				}
				setCompareLockedA(true);
				// Clear previous result
				setCompareResultA(null);
				// If B is not locked, switch focus to B
				if (!compareLockedB()) {
					setCompareFocus("b");
				}
			} else {
				// Unlocking A
				setCompareLockedA(false);
				setCompareAirfoilFullA(null);
				setCompareResultA(null);
			}
		} else {
			const wasLocked = compareLockedB();
			if (!wasLocked) {
				// Locking B - fetch full airfoil data
				const airfoil = compareAirfoil2();
				if (airfoil) {
					setStatusMessage(`Loading ${airfoil.name} data...`);
					try {
						// Fetch full data from database
						let fullAirfoil = await getAirfoilByIdAsync(airfoil.id);
						if (!fullAirfoil) {
							fullAirfoil = airfoil; // Use what we have
						}
						// Ensure Kulfan parameters exist
						if (!fullAirfoil.kulfan && fullAirfoil.coordinates) {
							setStatusMessage(
								`Fitting Kulfan params for ${fullAirfoil.name}...`,
							);
							const kulfan = coordinatesToKulfan(fullAirfoil.coordinates);
							fullAirfoil = { ...fullAirfoil, kulfan };
						}
						setCompareAirfoilFullB(fullAirfoil);
						setCompareAirfoil2(fullAirfoil); // Update display too
						setStatusMessage(`Locked B: ${fullAirfoil.name}`);
					} catch (err) {
						setStatusMessage(`Error loading ${airfoil.name}: ${err}`);
						return;
					}
				}
				setCompareLockedB(true);
				// Clear previous result
				setCompareResultB(null);
				// If A is not locked, switch focus to A
				if (!compareLockedA()) {
					setCompareFocus("a");
				}
			} else {
				// Unlocking B
				setCompareLockedB(false);
				setCompareAirfoilFullB(null);
				setCompareResultB(null);
			}
		}
	};

	// Run analysis on both locked airfoils
	const handleCompareRunAnalysis = async (type: "quick" | "polar") => {
		const airfoilA = compareAirfoilFullA() || compareAirfoil1();
		const airfoilB = compareAirfoilFullB() || compareAirfoil2();

		if (!airfoilA || !airfoilB) {
			setStatusMessage("Both airfoils must be selected");
			return;
		}

		if (!compareLockedA() || !compareLockedB()) {
			setStatusMessage("Lock both airfoils first (Enter on each)");
			return;
		}

		// Check that both have required data
		const aHasData = airfoilA.kulfan || airfoilA.coordinates;
		const bHasData = airfoilB.kulfan || airfoilB.coordinates;
		if (!aHasData || !bHasData) {
			setStatusMessage("Missing airfoil data - try re-locking");
			return;
		}

		setCompareAnalyzing(true);
		const settings = state.analysisSettings;

		if (type === "quick") {
			setStatusMessage(`Analyzing ${airfoilA.name} and ${airfoilB.name}...`);

			try {
				// Import analysis service
				const { getAnalysisService } = await import("../../analysis");
				const service = getAnalysisService();
				const alpha = 5; // Default alpha for quick analysis

				// Analyze A
				let resultA: { CL: number; CD: number; CM: number } | null = null;
				try {
					if (airfoilA.kulfan) {
						resultA = await service.analyze(airfoilA, alpha, settings.Re);
					} else if (airfoilA.coordinates) {
						// Use XFOIL as fallback
						const xfoil = new XfoilWrapper();
						const xResult = await xfoil.analyze(airfoilA, {
							alpha,
							Re: settings.Re,
							Mach: settings.Mach,
							Ncrit: settings.Ncrit,
						});
						resultA = { CL: xResult.CL, CD: xResult.CD, CM: xResult.CM };
					}
					if (resultA) {
						setCompareResultA({
							CL: resultA.CL,
							CD: resultA.CD,
							CM: resultA.CM,
							LD: resultA.CL / resultA.CD,
						});
					}
				} catch (errA) {
					const msg = errA instanceof Error ? errA.message : String(errA);
					setStatusMessage(`Error analyzing ${airfoilA.name}: ${msg}`);
				}

				// Analyze B
				let resultB: { CL: number; CD: number; CM: number } | null = null;
				try {
					if (airfoilB.kulfan) {
						resultB = await service.analyze(airfoilB, alpha, settings.Re);
					} else if (airfoilB.coordinates) {
						// Use XFOIL as fallback
						const xfoil = new XfoilWrapper();
						const xResult = await xfoil.analyze(airfoilB, {
							alpha,
							Re: settings.Re,
							Mach: settings.Mach,
							Ncrit: settings.Ncrit,
						});
						resultB = { CL: xResult.CL, CD: xResult.CD, CM: xResult.CM };
					}
					if (resultB) {
						setCompareResultB({
							CL: resultB.CL,
							CD: resultB.CD,
							CM: resultB.CM,
							LD: resultB.CL / resultB.CD,
						});
					}
				} catch (errB) {
					const msg = errB instanceof Error ? errB.message : String(errB);
					setStatusMessage(`Error analyzing ${airfoilB.name}: ${msg}`);
				}

				if (resultA && resultB) {
					const ldA = resultA.CL / resultA.CD;
					const ldB = resultB.CL / resultB.CD;
					const diffLD = (ldB - ldA).toFixed(1);
					setStatusMessage(
						`Done! A: L/D=${ldA.toFixed(1)}, B: L/D=${ldB.toFixed(1)} (diff ${diffLD})`,
					);
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				setStatusMessage(`Analysis failed: ${msg}`);
			}
		} else {
			// Polar analysis - run on A first, add to comparison, then do B
			setStatusMessage(`Generating polar for ${airfoilA.name}...`);

			try {
				// Select A and run polar
				selectAirfoil(airfoilA);
				await runPolarAnalysis();

				// Add A's polar to comparison
				addPolarToComparison();

				// Now run polar for B
				setStatusMessage(`Generating polar for ${airfoilB.name}...`);
				selectAirfoil(airfoilB);
				await runPolarAnalysis();

				// Switch to Analysis tab to see comparison
				setActiveTab("analysis");
				setStatusMessage("Polars ready! View comparison in Analysis tab.");
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				setStatusMessage(`Polar generation failed: ${msg}`);
			}
		}

		setCompareAnalyzing(false);
	};

	const originalAirfoil = () => state.selectedAirfoil;

	const originalProps = createMemo(() => {
		const a = originalAirfoil();
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const modifiedProps = createMemo(() => {
		const a = modifiedAirfoil();
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const pendingChanges = createMemo(() => {
		if (modifiedAirfoil()) return true;
		if (nacaPreview()) return true;
		const values = sliderValues();
		for (const slider of SLIDERS) {
			const val = values.get(slider.id);
			if (val !== undefined && val !== slider.defaultValue) return true;
		}
		return false;
	});

	const handleEditingChange = (isEditing: boolean) => {
		setEditing(isEditing);
		setInputMode(isEditing);
	};

	const handleModeChange = (newMode: DesignMode) => {
		setMode(newMode);
		setInputMode(
			newMode === "naca" ||
				newMode === "blend" ||
				newMode === "inverse" ||
				newMode === "compare",
		);
		if (newMode === "modify") handleEditingChange(false);
		// Reset inverse result when entering inverse mode
		if (newMode === "inverse") {
			setInverseResult(null);
		}
		// Trigger initial blend when entering blend mode
		if (newMode === "blend") {
			const a1 = originalAirfoil();
			const candidates = blendCandidates();
			if (a1 && candidates.length > 0) {
				const a2 = candidates[blendPickerIndex()];
				if (a2) {
					const blended = blendAirfoils(a1, a2, blendWeight());
					if (blended) setModifiedAirfoil(blended);
				}
			}
		}
		// Initialize compare mode - select first two candidates
		if (newMode === "compare") {
			const candidates = compareCandidates();
			if (candidates.length > 0) {
				// Initialize A to first candidate (or current airfoil if exists)
				setComparePickerIndexA(0);
				setCompareAirfoil1(candidates[0]);

				// Initialize B to second candidate (or first if only one)
				const bIdx = candidates.length > 1 ? 1 : 0;
				setComparePickerIndex(bIdx);
				setCompareAirfoil2(candidates[bIdx]);

				// Start with focus on A, both unlocked, clear previous state
				setCompareFocus("a");
				setCompareLockedA(false);
				setCompareLockedB(false);
				setCompareAirfoilFullA(null);
				setCompareAirfoilFullB(null);
				setCompareResultA(null);
				setCompareResultB(null);
			}
		}
	};

	const handleNacaInputChange = (val: string) => {
		setNacaInput(val);
		const parsed = parseNACAInput(val);
		setNacaPreview(parsed.valid ? generateNACA(parsed.digits) : null);
	};

	const handleGenerateNaca = () => {
		const preview = nacaPreview();
		if (preview) {
			selectAirfoil(preview);
			setStatusMessage(`Generated ${preview.name}`);
			setNacaInput("");
			setNacaPreview(null);
			handleModeChange("modify");
		}
	};

	const handleValueChange = (id: string, value: number) => {
		const newValues = new Map(sliderValues());
		newValues.set(id, value);
		setSliderValues(newValues);

		const orig = originalAirfoil();
		if (!orig?.coordinates) return;

		let current = orig;

		const flapDeflection = newValues.get("flap") ?? 0;
		const flapHingeX = newValues.get("flapHinge") ?? 0.75;

		for (const slider of SLIDERS) {
			const val = newValues.get(slider.id) ?? slider.defaultValue;
			if (val === slider.defaultValue) continue;
			if (slider.id === "flapHinge") continue;

			try {
				let params: Record<string, number> = { [slider.paramKey]: val };
				if (slider.id === "flap") {
					params = { flapDeflection, flapHingeX, flapHingeY: 0 };
				}
				const result = applyModification(current, slider.type, params);
				current = result.airfoil;
			} catch (e) {
				logError(`Modification ${slider.id}`, e);
			}
		}

		setModifiedAirfoil(current);
	};

	const handleReset = () => {
		setSliderValues(new Map());
		setModifiedAirfoil(null);
		setNacaInput("");
		setNacaPreview(null);
		setBlendWeight(0.5);
		setBlendPickerIndex(0);
		setBlendAirfoil2(null);
		handleEditingChange(false);
	};

	const handleApply = () => {
		if (mode() === "naca") {
			handleGenerateNaca();
			return;
		}
		const mod = modifiedAirfoil();
		if (mod) {
			selectAirfoil(mod);
			setStatusMessage("Applied geometry changes");
			handleReset();
		}
	};

	const handleSave = () => {
		const mod = modifiedAirfoil() || nacaPreview();
		if (mod) {
			selectAirfoil(mod);
			setStatusMessage("Saved as new version");
			handleReset();
		}
	};

	const handleAnalyze = () => {
		const mod = modifiedAirfoil() || nacaPreview() || originalAirfoil();
		if (mod) {
			selectAirfoil(mod);
			setActiveTab("analysis");
			setStatusMessage("Switched to Analysis tab");
		}
	};

	const handleDiscard = () => {
		if (confirmingDiscard()) {
			// Second press - actually discard
			handleReset();
			setConfirmingDiscard(false);
			setStatusMessage("Discarded changes");
		} else {
			// First press - ask for confirmation
			setConfirmingDiscard(true);
			setStatusMessage(
				"Press 'd' again to confirm discard, or any other key to cancel",
			);
			// Auto-cancel after 3 seconds
			setTimeout(() => {
				setConfirmingDiscard(false);
			}, 3000);
		}
	};

	const handleDerotate = () => {
		const orig = originalAirfoil();
		if (!orig?.coordinates) return;

		try {
			const result = applyModification(orig, "derotate", {});
			setModifiedAirfoil(result.airfoil);
			setStatusMessage("Derotated (chord line leveled)");
		} catch (e) {
			logError("Derotate", e);
		}
	};

	// Debounced blend calculation to avoid excessive computation
	let blendTimeout: ReturnType<typeof setTimeout> | null = null;
	const debouncedBlend = (a1: Airfoil, a2: Airfoil, w: number) => {
		if (blendTimeout) clearTimeout(blendTimeout);
		blendTimeout = setTimeout(() => {
			const blended = blendAirfoils(a1, a2, w);
			if (blended) setModifiedAirfoil(blended);
		}, 50); // 50ms debounce
	};

	const handleBlendWeightChange = (w: number) => {
		setBlendWeight(w);
		const a1 = originalAirfoil();
		const a2 = blendAirfoil2();
		if (a1 && a2) {
			debouncedBlend(a1, a2, w);
		}
	};

	// Also update blend when picker changes
	const handleBlendPickerChangeAndBlend = (idx: number) => {
		handleBlendPickerChange(idx);
		const a1 = originalAirfoil();
		const candidates = blendCandidates();
		const a2 = candidates[idx];
		if (a1 && a2) {
			debouncedBlend(a1, a2, blendWeight());
		}
	};

	// Inverse design handler
	const handleRunInverseDesign = async () => {
		const airfoil = originalAirfoil();
		if (!airfoil) {
			setStatusMessage("No airfoil selected");
			return;
		}

		setInverseRunning(true);
		setInverseResult(null);
		setStatusMessage(
			`Running ${inverseMode().toUpperCase()} inverse design...`,
		);

		try {
			// Get baseline Cp
			const xfoil = new XfoilWrapper();
			const baseline = await xfoil.analyze(airfoil, {
				alpha: inverseAlpha(),
				Re: inverseRe(),
			});

			if (!baseline.cpDistribution) {
				setStatusMessage("Error: Could not get baseline Cp");
				setInverseRunning(false);
				return;
			}

			// Scale Cp if needed
			const baseCp = cpToTargetCp(baseline.cpDistribution);
			const targetCp =
				inverseCpScale() !== 1.0
					? scaleCpDistribution(baseCp, inverseCpScale())
					: baseCp;

			// Run design
			const result =
				inverseMode() === "mdes"
					? await designWithMdes(airfoil, targetCp, inverseRe())
					: await designWithQdes(airfoil, targetCp, inverseRe());

			setInverseResult(result);
			setModifiedAirfoil(result.airfoil);

			if (result.converged) {
				setStatusMessage(
					`${inverseMode().toUpperCase()} converged (RMS: ${result.rmsError.toFixed(5)})`,
				);
			} else {
				setStatusMessage(`${inverseMode().toUpperCase()} did not converge`);
			}
		} catch (error) {
			setStatusMessage(`Inverse design error: ${error}`);
		} finally {
			setInverseRunning(false);
		}
	};

	// Handle optimization completion
	const handleOptimizationComplete = (candidate: OptimizationCandidate) => {
		if (candidate.airfoil) {
			setModifiedAirfoil(candidate.airfoil);
			handleModeChange("modify");
		}
	};

	return {
		browser:
			mode() === "optimize" ? (
				<OptimizationPanel
					baseAirfoil={state.selectedAirfoil}
					onOptimized={handleOptimizationComplete}
					isActive={
						isPanelEngaged("browser") && state.activeTab === "design"
					}
				/>
			) : (
				<DesignToolsPanel
					mode={mode()}
					selectedSlider={selectedSlider()}
					setSelectedSlider={setSelectedSlider}
					values={sliderValues()}
					onValueChange={handleValueChange}
					onApply={handleApply}
					onReset={handleReset}
					onDerotate={handleDerotate}
					onModeChange={handleModeChange}
					editing={editing()}
					onEditingChange={handleEditingChange}
					nacaInput={nacaInput()}
					onNacaInputChange={handleNacaInputChange}
					onGenerateNaca={handleGenerateNaca}
					blendWeight={blendWeight()}
					onBlendWeightChange={handleBlendWeightChange}
					blendAirfoil2={blendAirfoil2()}
					blendCandidates={blendCandidates()}
					blendPickerIndex={blendPickerIndex()}
					onBlendPickerChange={handleBlendPickerChangeAndBlend}
					displayMode={displayMode()}
					onDisplayModeChange={setDisplayMode}
					// Inverse design props
					inverseMode={inverseMode()}
					onInverseModeChange={setInverseMode}
					inverseAlpha={inverseAlpha()}
					onInverseAlphaChange={setInverseAlpha}
					inverseRe={inverseRe()}
					onInverseReChange={setInverseRe}
					inverseCpScale={inverseCpScale()}
					onInverseCpScaleChange={setInverseCpScale}
					inverseRunning={inverseRunning()}
					onRunInverseDesign={handleRunInverseDesign}
					inverseResult={inverseResult()}
					// Compare mode props
					compareAirfoil1={compareAirfoil1()}
					compareAirfoil2={compareAirfoil2()}
					compareCandidates={compareCandidates()}
					comparePickerIndex={comparePickerIndex()}
					comparePickerIndexA={comparePickerIndexA()}
					compareFocus={compareFocus()}
					compareLockedA={compareLockedA()}
					compareLockedB={compareLockedB()}
					onComparePickerChange={handleComparePickerChange}
					onComparePickerChangeA={handleComparePickerChangeA}
					onCompareSetFocus={handleCompareSetFocus}
					onCompareLockToggle={handleCompareLockToggle}
					onCompareRunAnalysis={handleCompareRunAnalysis}
				/>
			),
		main: (
			<DesignPreviewPanel
				originalAirfoil={originalAirfoil()}
				modifiedAirfoil={modifiedAirfoil()}
				originalProps={originalProps()}
				modifiedProps={modifiedProps()}
				mode={mode()}
				nacaPreview={nacaPreview()}
				displayMode={displayMode()}
				compareAirfoil1={compareAirfoil1()}
				compareAirfoil2={compareAirfoil2()}
				inverseResult={inverseResult()}
			/>
		),
		results: (
			<DesignActionsPanel
				originalAirfoil={originalAirfoil()}
				modifiedAirfoil={modifiedAirfoil() || nacaPreview()}
				pendingChanges={pendingChanges()}
				mode={mode()}
				editing={editing()}
				onSave={handleSave}
				onAnalyze={handleAnalyze}
				onDiscard={handleDiscard}
				// Compare mode props
				compareAirfoilA={compareAirfoilFullA() || compareAirfoil1()}
				compareAirfoilB={compareAirfoilFullB() || compareAirfoil2()}
				compareLockedA={compareLockedA()}
				compareLockedB={compareLockedB()}
				compareResultA={compareResultA()}
				compareResultB={compareResultB()}
				compareAnalyzing={compareAnalyzing()}
			/>
		),
	};
}
