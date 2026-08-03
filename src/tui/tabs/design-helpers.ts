/**
 * Design tab — pure helpers: slider configuration, NACA/blend utilities and
 * the text-mode airfoil renderers (braille / half-block / ASCII / graph).
 * Extracted from DesignTab.tsx (the 3,400-line giant) per the LearnOverlay
 * split recipe: pure logic here, JSX panels stay in the tab. No Solid imports.
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { logError } from "../logger";
import type { useRenderer } from "@opentui/solid";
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


export type DesignMode =
	| "modify"
	| "naca"
	| "blend"
	| "inverse"
	| "compare"
	| "optimize";
export type DisplayMode = "line" | "points" | "both" | "graph" | "graphics";
export type InverseMode = "mdes" | "qdes";

// Fixed id for the Design preview image: re-transmitting the same id replaces
// the placement, so redraws can't leave stale duplicates on screen.
export const DESIGN_PREVIEW_IMAGE_ID = 30000;

export function projectX(ax: number, width: number, fillRatio = 0.95): number {
	const clamped = Math.max(0, Math.min(1, ax));
	const padding = Math.max(1, Math.round((width * (1 - fillRatio)) / 2));
	const plotWidth = Math.max(1, width - 1 - padding * 2);
	return Math.round(padding + clamped * plotWidth);
}

export function writeTerminalRaw(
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

export interface SliderConfig {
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

export const SLIDERS: SliderConfig[] = [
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

export function parseNACAInput(input: string): {
	valid: boolean;
	digits: string;
	type: "4" | "5" | null;
} {
	const cleaned = input.toUpperCase().replace(/[^0-9]/g, "");
	if (cleaned.length === 4) return { valid: true, digits: cleaned, type: "4" };
	if (cleaned.length === 5) return { valid: true, digits: cleaned, type: "5" };
	return { valid: false, digits: cleaned, type: null };
}

export function generateNACA(digits: string): Airfoil | null {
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

export function blendAirfoils(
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
export const HALF_BLOCKS = {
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
export const BRAILLE_BASE = 0x2800;
export const BRAILLE_DOTS = [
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
export function brailleChar(dots: number): string {
	return String.fromCharCode(BRAILLE_BASE + dots);
}

/**
 * Render airfoil using braille patterns for smooth curves
 */
export function renderAirfoilBraille(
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
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2 || 0.1; // ||0.1: flat contour → 0 → NaN → hang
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
export function interpolateCoords(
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
export function drawLineDots(
	dots: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const height = dots.length;
	const width = dots[0]?.length ?? 0;

	// A non-finite endpoint (e.g. a NaN dot row from a degenerate yRange upstream)
	// makes every comparison below false → the for(;;) never breaks → the TUI hangs.
	// Bail instead. This is the last line of defence for the whole NaN-coord family.
	if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;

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
export function renderAirfoilHalfBlock(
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
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2 || 0.1; // ||0.1: flat contour → 0 → NaN → hang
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
export function drawLinePixels(
	grid: number[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	value: number,
): void {
	const height = grid.length;
	const width = grid[0]?.length ?? 0;

	// Non-finite endpoint → the for(;;) below never breaks → TUI hang. Bail.
	if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;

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
export function renderAirfoilGraph(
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

export function renderAirfoilASCII(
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
export function renderComparisonBrailleLayers(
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
export function drawLineDotsBool(
	dots: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const height = dots.length;
	const width = dots[0]?.length ?? 0;

	// A non-finite endpoint (e.g. a NaN dot row from a degenerate yRange upstream)
	// makes every comparison below false → the for(;;) never breaks → the TUI hangs.
	// Bail instead. This is the last line of defence for the whole NaN-coord family.
	if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;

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

export function renderComparisonASCII(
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
export function renderComparisonHalfBlock(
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
	const yRange = Math.max(Math.abs(minY), Math.abs(maxY)) * 2.2 || 0.1; // ||0.1: flat contour → 0 → NaN → hang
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

export function drawLineBresenham(
	grid: string[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	char: string,
): void {
	const height = grid.length;
	const width = grid[0]?.length ?? 0;

	// Non-finite endpoint → the for(;;) below never breaks → TUI hang. Bail.
	if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;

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

