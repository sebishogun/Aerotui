/**
 * ASCII Chart Rendering for Terminal Display
 * XFOIL-style visualization of aerodynamic data
 */

import { computeFiniteYBounds } from "./airfoil-interpolation";

// =============================================================================
// Types
// =============================================================================

export interface ChartOptions {
	width: number;
	height: number;
	title?: string;
	xLabel?: string;
	yLabel?: string;
	showGrid?: boolean;
	showAxis?: boolean;
}

export interface DataPoint {
	x: number;
	y: number;
}

export interface CpDistribution {
	x: number[]; // x/c position (0-1)
	cpUpper: number[]; // Cp on upper surface
	cpLower: number[]; // Cp on lower surface
}

// =============================================================================
// ASCII Chart Characters
// =============================================================================

const CHARS = {
	POINT: "*",
	POINT_UPPER: "●",
	POINT_LOWER: "○",
	AXIS_H: "─",
	AXIS_V: "│",
	CORNER_BL: "└",
	CORNER_TL: "┌",
	CORNER_BR: "┘",
	CORNER_TR: "┐",
	CROSS: "┼",
	TICK_H: "┬",
	TICK_V: "├",
	GRID_DOT: "·",
	AIRFOIL: "*",
	CHORD: "─",
};

// =============================================================================
// Generic Line Chart with Braille (Continuous Lines)
// =============================================================================

// Braille character base and dot map
const BRAILLE_BASE = 0x2800;
const BRAILLE_DOT_MAP = [
	[0x01, 0x08], // row 0
	[0x02, 0x10], // row 1
	[0x04, 0x20], // row 2
	[0x40, 0x80], // row 3
];

/**
 * Draw continuous line using Bresenham algorithm
 */
function drawChartLine(
	grid: boolean[][],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): void {
	const h = grid.length;
	const w = grid[0]?.length ?? 0;

	// A NaN/±Inf endpoint (e.g. a non-converged CL or an Infinity Cp) makes the
	// `x === x1 && y === y1` termination test never true and this while(true) spins
	// forever — the same last-line-of-defence guard the other Bresenham drawers got.
	if (
		!Number.isFinite(x0) ||
		!Number.isFinite(y0) ||
		!Number.isFinite(x1) ||
		!Number.isFinite(y1)
	) {
		return;
	}
	// Bresenham needs integer lattice points; a fractional endpoint would also step
	// past the target and never satisfy the equality test.
	const rx0 = Math.round(x0);
	const ry0 = Math.round(y0);
	const rx1 = Math.round(x1);
	const ry1 = Math.round(y1);

	const dx = Math.abs(rx1 - rx0);
	const dy = Math.abs(ry1 - ry0);
	const sx = rx0 < rx1 ? 1 : -1;
	const sy = ry0 < ry1 ? 1 : -1;
	let err = dx - dy;

	let x = rx0;
	let y = ry0;

	while (true) {
		if (x >= 0 && x < w && y >= 0 && y < h) {
			grid[y][x] = true;
		}
		if (x === rx1 && y === ry1) break;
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
 * Convert dot grid to braille strings
 */
function chartDotsTobraille(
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

// Plot gutter: every chart row is `<AXIS_W-char y-label> <axis ┤/│><plot>`, so the
// plot body always starts at the same column (AXIS_W + 2) no matter a value's
// magnitude or sign — that's what stops the line "moving out from underneath us".
const AXIS_W = 6;

/**
 * Format a numeric axis label to EXACTLY `w` characters (right-aligned), so the
 * gutter never changes width. Degrades gracefully: 2dp → 1dp → 0dp → exponent →
 * hard truncation, then pads back up to `w`.
 */
function fmtAxisLabel(v: number, w = AXIS_W): string {
	let s = v.toFixed(2);
	if (s.length > w) s = v.toFixed(1);
	if (s.length > w) s = v.toFixed(0);
	if (s.length > w) s = v.toExponential(0).replace("e+", "e");
	if (s.length > w) s = s.slice(0, w);
	return s.padStart(w);
}

export function renderLineChart(
	data: DataPoint[],
	options: ChartOptions,
): string[] {
	const { width, height, title, xLabel, showGrid = false } = options;

	if (data.length === 0) return ["[No data]"];

	// Find data bounds
	const xMin = Math.min(...data.map((d) => d.x));
	const xMax = Math.max(...data.map((d) => d.x));
	const yMin = Math.min(...data.map((d) => d.y));
	const yMax = Math.max(...data.map((d) => d.y));

	// Add padding to y-range
	const yPadding = (yMax - yMin) * 0.1 || 0.1;
	const yLow = yMin - yPadding;
	const yHigh = yMax + yPadding;

	// Braille dot grid (2x4 dots per character)
	const dotsW = width * 2;
	const dotsH = height * 4;
	const dots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	// Draw grid if enabled (sparse dots)
	if (showGrid) {
		for (let y = 0; y < dotsH; y += 8) {
			for (let x = 0; x < dotsW; x += 4) {
				dots[y][x] = true;
			}
		}
	}

	// Draw zero line if in range
	const zeroY = Math.round((1 - (0 - yLow) / (yHigh - yLow)) * (dotsH - 1));
	if (zeroY >= 0 && zeroY < dotsH && yLow < 0 && yHigh > 0) {
		for (let x = 0; x < dotsW; x += 4) {
			dots[zeroY][x] = true;
		}
	}

	// Map data to dot coordinates
	const toPixel = (d: DataPoint) => ({
		px: Math.round(((d.x - xMin) / (xMax - xMin || 1)) * (dotsW - 2)) + 1,
		py: Math.round((1 - (d.y - yLow) / (yHigh - yLow)) * (dotsH - 1)),
	});

	// Draw continuous line through data points
	for (let i = 0; i < data.length - 1; i++) {
		const p1 = toPixel(data[i]);
		const p2 = toPixel(data[i + 1]);
		drawChartLine(dots, p1.px, p1.py, p2.px, p2.py);
	}

	// Convert to braille
	const brailleLines = chartDotsTobraille(dots, width, height);

	// Build output with a FIXED-WIDTH gutter so the plot never shifts sideways.
	// Vertical axis sits at column AXIS_W+1, the plot at AXIS_W+2; every row uses
	// the same gutter whether or not it carries a label.
	const lines: string[] = [];
	const pad = " ".repeat(AXIS_W);
	const centered = (text: string): string => {
		const left = AXIS_W + 2 + Math.max(0, Math.floor((width - text.length) / 2));
		return " ".repeat(left) + text;
	};

	if (title) lines.push(centered(title));

	const midY = Math.floor(height / 2);
	for (let y = 0; y < height; y++) {
		let gutter = `${pad} │`;
		if (y === 0) gutter = `${fmtAxisLabel(yHigh)} ┤`;
		else if (y === height - 1) gutter = `${fmtAxisLabel(yLow)} ┤`;
		else if (y === midY) gutter = `${fmtAxisLabel((yHigh + yLow) / 2)} ┤`;
		lines.push(`${gutter}${brailleLines[y]}`);
	}

	// X-axis line + min/max labels, anchored to the same plot column (AXIS_W+2).
	lines.push(`${pad} └${"─".repeat(width)}`);
	const xMinS = fmtAxisLabel(xMin).trim();
	const xMaxS = fmtAxisLabel(xMax).trim();
	const gap = Math.max(1, width - xMinS.length - xMaxS.length);
	lines.push(`${pad}  ${xMinS}${" ".repeat(gap)}${xMaxS}`);

	if (xLabel) lines.push(centered(xLabel));

	return lines;
}

// =============================================================================
// Cp Distribution Chart (XFOIL-style) with Continuous Lines
// =============================================================================

export function renderCpChart(
	cp: CpDistribution,
	options: Partial<ChartOptions> = {},
): string[] {
	const width = options.width ?? 60;
	const height = options.height ?? 15;

	if (cp.x.length === 0) return ["[No Cp data]"];

	// Cp is typically negative on upper surface (suction), positive on lower
	// XFOIL convention: plot -Cp so suction is up
	const allCp = [...cp.cpUpper, ...cp.cpLower];
	const cpMin = Math.min(...allCp);
	const cpMax = Math.max(...allCp);

	// For -Cp plot, invert
	const yMin = -cpMax;
	const yMax = -cpMin;
	// `|| 0.1`: a constant Cp (e.g. all zero) makes the span 0 → NaN coordinates →
	// the Bresenham loop never advances and the TUI freezes. Matches renderLineChart.
	const yPadding = (yMax - yMin) * 0.1 || 0.1;
	const yLow = yMin - yPadding;
	const yHigh = yMax + yPadding;

	// Braille dot grid
	const dotsW = width * 2;
	const dotsH = height * 4;
	const upperDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));
	const lowerDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));

	// Draw zero line (Cp = 0) - sparse dots
	const zeroY = Math.round((1 - (0 - yLow) / (yHigh - yLow)) * (dotsH - 1));
	if (zeroY >= 0 && zeroY < dotsH) {
		for (let x = 0; x < dotsW; x += 4) {
			upperDots[zeroY][x] = true;
		}
	}

	const toDot = (xVal: number, cpVal: number) => ({
		dx: Math.round(xVal * (dotsW - 1)),
		dy: Math.round((1 - (-cpVal - yLow) / (yHigh - yLow)) * (dotsH - 1)),
	});

	// Draw upper surface as continuous line
	for (let i = 0; i < cp.x.length - 1; i++) {
		const p1 = toDot(cp.x[i], cp.cpUpper[i]);
		const p2 = toDot(cp.x[i + 1], cp.cpUpper[i + 1]);
		drawChartLine(upperDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}

	// Draw lower surface as continuous line
	for (let i = 0; i < cp.x.length - 1; i++) {
		const p1 = toDot(cp.x[i], cp.cpLower[i]);
		const p2 = toDot(cp.x[i + 1], cp.cpLower[i + 1]);
		drawChartLine(lowerDots, p1.dx, p1.dy, p2.dx, p2.dy);
	}

	// Combine into single grid (upper takes priority)
	const combinedDots: boolean[][] = Array(dotsH)
		.fill(null)
		.map(() => Array(dotsW).fill(false));
	for (let y = 0; y < dotsH; y++) {
		for (let x = 0; x < dotsW; x++) {
			combinedDots[y][x] = upperDots[y][x] || lowerDots[y][x];
		}
	}

	const brailleLines = chartDotsTobraille(combinedDots, width, height);

	// Calculate where zero line is in character coordinates
	// The zero dot lands in braille char row floor(zeroY/4) — the label must match that,
	// not round(), which sat a row below the line whenever zeroY % 4 was 2 or 3.
	const zeroCharY = Math.floor((zeroY / dotsH) * height);

	// Build output
	const lines: string[] = [];
	lines.push("       -Cp Distribution (upper surface / lower surface)");
	lines.push("");

	const pad = " ".repeat(AXIS_W);
	for (let y = 0; y < height; y++) {
		let gutter = `${pad} │`;
		// Row 0 is the TOP of the plot. toDot maps the plotted value v = −Cp with
		// v = yHigh at dy = 0, so the top label is yHigh and the bottom is yLow —
		// the old labels printed −yLow/−yHigh, i.e. swapped AND negated, so the
		// suction peak read "1.30" when the curve actually peaked at 2.30.
		if (y === 0) gutter = `${fmtAxisLabel(yHigh)} ┤`;
		else if (y === height - 1) gutter = `${fmtAxisLabel(yLow)} ┤`;
		else if (y === zeroCharY) gutter = `${fmtAxisLabel(0)} ┼`;
		lines.push(`${gutter}${brailleLines[y]}│`);
	}

	lines.push(`${pad} └${"─".repeat(width)}┘`);
	lines.push(`${pad}  0.0${" ".repeat(Math.max(1, width - 6))}1.0 x/c`);

	return lines;
}

// =============================================================================
// Polar Chart (CL vs CD)
// =============================================================================

export function renderPolarDragChart(
	data: { CL: number; CD: number }[],
	options: Partial<ChartOptions> = {},
): string[] {
	const width = options.width ?? 50;
	const height = options.height ?? 12;

	const points = data.map((d) => ({ x: d.CD * 10000, y: d.CL })); // CD in counts

	const lines = renderLineChart(points, {
		width,
		height,
		title: "CL vs CD (drag polar)",
		xLabel: "CD (counts)",
		showGrid: true,
		showAxis: true,
	});

	return lines;
}

// =============================================================================
// CL-Alpha Chart
// =============================================================================

export function renderClAlphaChart(
	data: { alpha: number; CL: number }[],
	options: Partial<ChartOptions> = {},
): string[] {
	const width = options.width ?? 50;
	const height = options.height ?? 12;

	const points = data.map((d) => ({ x: d.alpha, y: d.CL }));

	return renderLineChart(points, {
		width,
		height,
		title: "CL vs Alpha",
		xLabel: "α (deg)",
		showGrid: true,
		showAxis: true,
	});
}

// =============================================================================
// Airfoil Shape with Cp Overlay
// =============================================================================

export function renderAirfoilWithCp(
	coords: { x: number[]; y: number[] },
	cp?: CpDistribution,
	width = 60,
	height = 20,
): string[] {
	const lines: string[] = [];

	// First, render the airfoil shape in top portion
	const airfoilHeight = cp ? Math.floor(height * 0.4) : height;
	const cpHeight = height - airfoilHeight - 1;

	// Airfoil rendering
	const bounds = computeFiniteYBounds(coords.y);
	const yPad = bounds.extent * 0.3;
	const yRange = (bounds.extent + yPad) * 2;
	const yOffset = bounds.extent + yPad;

	const airfoilCanvas: string[][] = Array(airfoilHeight)
		.fill(null)
		.map(() => Array(width).fill(" "));

	// Plot airfoil outline
	for (let i = 0; i < coords.x.length; i++) {
		const px = Math.round(coords.x[i] * (width - 4)) + 2;
		const py = Math.round(
			((yOffset - coords.y[i]) / yRange) * (airfoilHeight - 1),
		);

		if (px >= 0 && px < width && py >= 0 && py < airfoilHeight) {
			airfoilCanvas[py][px] = "*";
		}
	}

	// Add chord line
	const chordY = Math.round((yOffset / yRange) * (airfoilHeight - 1));
	if (chordY >= 0 && chordY < airfoilHeight) {
		for (let x = 2; x < width - 2; x++) {
			if (airfoilCanvas[chordY][x] === " ") {
				airfoilCanvas[chordY][x] = "─";
			}
		}
		airfoilCanvas[chordY][2] = "○";
		airfoilCanvas[chordY][width - 3] = "▸";
	}

	lines.push("  Airfoil Shape");
	for (const row of airfoilCanvas) {
		lines.push(`  ${row.join("")}`);
	}

	// Cp distribution below
	if (cp && cp.x.length > 0) {
		lines.push("");
		const cpLines = renderCpChart(cp, { width: width - 4, height: cpHeight });
		lines.push(...cpLines);
	}

	return lines;
}

// =============================================================================
// Quick Polar Summary Table
// =============================================================================

export function renderPolarTable(
	data: {
		alpha: number;
		CL: number;
		CD: number;
		CM: number;
		Top_Xtr?: number;
		Bot_Xtr?: number;
	}[],
	showAll = false,
): string[] {
	const lines: string[] = [];

	// Header
	lines.push(
		"┌───────┬─────────┬──────────┬─────────┬───────┬────────┬────────┐",
	);
	lines.push(
		"│   α   │   CL    │    CD    │   CM    │  L/D  │ Xtr_u  │ Xtr_l  │",
	);
	lines.push(
		"├───────┼─────────┼──────────┼─────────┼───────┼────────┼────────┤",
	);

	const displayData = showAll ? data : data.slice(0, 15);

	for (const p of displayData) {
		const ld = (p.CL / p.CD).toFixed(1);
		const xtrU = p.Top_Xtr !== undefined ? p.Top_Xtr.toFixed(3) : "  -  ";
		const xtrL = p.Bot_Xtr !== undefined ? p.Bot_Xtr.toFixed(3) : "  -  ";

		lines.push(
			`│${p.alpha >= 0 ? " " : ""}${p.alpha.toFixed(1).padStart(5)} │` +
				`${p.CL >= 0 ? " " : ""}${p.CL.toFixed(4).padStart(7)} │` +
				` ${p.CD.toFixed(5).padStart(8)} │` +
				`${p.CM >= 0 ? " " : ""}${p.CM.toFixed(4).padStart(7)} │` +
				`${ld.padStart(6)} │` +
				` ${xtrU.padStart(6)} │` +
				` ${xtrL.padStart(6)} │`,
		);
	}

	lines.push(
		"└───────┴─────────┴──────────┴─────────┴───────┴────────┴────────┘",
	);

	if (!showAll && data.length > 15) {
		lines.push(`  ... ${data.length - 15} more points (press 't' to show all)`);
	}

	return lines;
}

// =============================================================================
// Sparkline (compact single-line series)
// =============================================================================

/**
 * Render values as a compact one-line sparkline using block characters — useful
 * for showing the shape of a curve (e.g. CL vs alpha) inline in a single colored
 * row. Resamples to `width` columns and scales to the value range.
 */
export function renderSparkline(values: number[], width = 24): string {
	if (values.length === 0) return "";
	const blocks = "▁▂▃▄▅▆▇█";
	const min = Math.min(...values);
	const max = Math.max(...values);
	const range = max - min || 1;
	let out = "";
	for (let i = 0; i < width; i++) {
		const idx = Math.min(
			values.length - 1,
			Math.floor((i / width) * values.length),
		);
		const level = Math.max(
			0,
			Math.min(7, Math.round(((values[idx] - min) / range) * 7)),
		);
		out += blocks[level];
	}
	return out;
}

// =============================================================================
// Export all
// =============================================================================

export default {
	renderLineChart,
	renderCpChart,
	renderPolarDragChart,
	renderClAlphaChart,
	renderAirfoilWithCp,
	renderPolarTable,
	renderSparkline,
};
