/**
 * UIUC Airfoil Database Parser
 * Parses .dat airfoil coordinate files from the UIUC database
 */

import type { AirfoilCoordinates } from "../../core/types";
import type { SeedAirfoil, AirfoilCategory } from "../sqlite/seed";
import { categorizeAirfoil } from "./categorizer";

// =============================================================================
// Types
// =============================================================================

export interface ParsedDatFile {
	name: string;
	coordinates: AirfoilCoordinates;
	format: "selig" | "lednicer";
	pointCount: number;
}

export interface ParseError {
	file: string;
	error: string;
	line?: number;
}

export interface ParseResult {
	success: ParsedDatFile[];
	errors: ParseError[];
}

// =============================================================================
// Parser Functions
// =============================================================================

/**
 * Detect the format of a .dat file (Selig vs Lednicer)
 * 
 * Selig format: x y pairs from TE upper surface to LE to TE lower surface
 * Lednicer format: Has separate upper/lower sections with point counts
 */
function detectFormat(lines: string[]): "selig" | "lednicer" {
	// Skip name line
	let dataStart = 0;
	for (let i = 0; i < Math.min(3, lines.length); i++) {
		const parts = lines[i].trim().split(/\s+/);
		if (parts.length >= 2) {
			const x = Number.parseFloat(parts[0]);
			const y = Number.parseFloat(parts[1]);
			if (!Number.isNaN(x) && !Number.isNaN(y)) {
				dataStart = i;
				break;
			}
		}
	}

	// Check if second data line looks like a point count (Lednicer format)
	if (dataStart < lines.length - 1) {
		const firstDataLine = lines[dataStart].trim().split(/\s+/);
		const secondDataLine = lines[dataStart + 1]?.trim().split(/\s+/) ?? [];
		
		// Lednicer format typically has a line with just two integers (upper/lower point counts)
		if (firstDataLine.length === 2 && secondDataLine.length === 2) {
			const a1 = Number.parseFloat(firstDataLine[0]);
			const b1 = Number.parseFloat(firstDataLine[1]);
			
			// If first data looks like point counts (integers, first > second is rare)
			// and y-value is 0 or very small for what would be x=1.0, it's likely Lednicer
			if (Number.isInteger(a1) && Number.isInteger(b1) && a1 > 10 && b1 > 10) {
				return "lednicer";
			}
		}
	}

	return "selig";
}

/**
 * Check if a comment line is a multi-element separator (e.g. "# Slat", "# Main Element", "# Flap")
 */
function isElementSeparator(line: string): boolean {
	const trimmed = line.trim();
	if (!trimmed.startsWith("#")) return false;
	const label = trimmed.slice(1).trim().toLowerCase();
	// Match common multi-element section labels
	return /^(slat|main|main\s+element|flap|fore|aft|front|rear|element|vane|spoiler)$/i.test(label);
}

/**
 * Parse Selig format .dat file
 * Format: name on first line, then x y pairs
 *
 * Multi-element airfoils (e.g. MDA 30P-30N with slat + main + flap) are detected
 * by comment-line separators between coordinate blocks. When found, only the main
 * element (largest segment) is kept — slats/flaps cannot be rendered as a single
 * airfoil contour.
 */
function parseSeligFormat(lines: string[], fileName: string): ParsedDatFile {
	let name = fileName.replace(/\.dat$/i, "");
	let startLine = 0;
	let isMultiElement = false;

	// Check if first line is a name (or a header comment block)
	const firstLine = lines[0].trim();
	const firstParts = firstLine.split(/\s+/);
	if (firstParts.length < 2 || Number.isNaN(Number.parseFloat(firstParts[0]))) {
		// Some UIUC/Eppler headers carry only a thickness annotation, e.g.
		// "(Dicke 12.28%)" (e171) or "E174  (Dicke 8.92%)" — strip those so the
		// airfoil isn't NAMED after its thickness, and fall back to the filename
		// when nothing else remains.
		const cleaned = firstLine
			.replace(/^#\s*/, "")
			.replace(/\s*\([^)]*(?:dicke|%)[^)]*\)\s*/gi, " ")
			.replace(/\s+/g, " ")
			.trim();
		name = cleaned || name;
		startLine = 1;
	}

	// Skip additional header comment lines (metadata like "# Delta  30  30")
	// but stop at element separators (e.g. "# Slat", "# Main Element")
	while (startLine < lines.length && lines[startLine].trim().startsWith("#") && !isElementSeparator(lines[startLine])) {
		startLine++;
	}

	// First pass: detect multi-element files by scanning for element separator comments
	for (let i = startLine; i < lines.length; i++) {
		if (isElementSeparator(lines[i])) {
			isMultiElement = true;
			break;
		}
	}

	if (isMultiElement) {
		return parseMultiElementSelig(lines, startLine, name, fileName);
	}

	// Standard single-element parsing
	const x: number[] = [];
	const y: number[] = [];

	for (let i = startLine; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith("#")) continue;

		const parts = line.split(/\s+/);
		if (parts.length >= 2) {
			const xi = Number.parseFloat(parts[0]);
			const yi = Number.parseFloat(parts[1]);
			
			if (!Number.isNaN(xi) && !Number.isNaN(yi)) {
				x.push(xi);
				y.push(yi);
			}
		}
	}

	return {
		name,
		coordinates: { x, y },
		format: "selig",
		pointCount: x.length,
	};
}

/**
 * Parse a multi-element Selig format file.
 * Splits coordinates into segments at element separator comments,
 * then returns only the largest segment (the main element).
 */
function parseMultiElementSelig(
	lines: string[],
	startLine: number,
	name: string,
	_fileName: string,
): ParsedDatFile {
	const segments: Array<{ label: string; x: number[]; y: number[] }> = [];
	let currentLabel = "unknown";
	let currentX: number[] = [];
	let currentY: number[] = [];

	for (let i = startLine; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;

		if (isElementSeparator(line)) {
			// Save previous segment if it has data
			if (currentX.length > 0) {
				segments.push({ label: currentLabel, x: [...currentX], y: [...currentY] });
			}
			currentLabel = line.replace(/^#\s*/, "").trim();
			currentX = [];
			currentY = [];
			continue;
		}

		// Skip non-separator comment lines
		if (line.startsWith("#")) continue;

		const parts = line.split(/\s+/);
		if (parts.length >= 2) {
			const xi = Number.parseFloat(parts[0]);
			const yi = Number.parseFloat(parts[1]);
			if (!Number.isNaN(xi) && !Number.isNaN(yi)) {
				currentX.push(xi);
				currentY.push(yi);
			}
		}
	}

	// Push final segment
	if (currentX.length > 0) {
		segments.push({ label: currentLabel, x: currentX, y: currentY });
	}

	// Prefer "Main Element" or "Main" by label, otherwise pick the largest segment
	let mainSegment = segments.find(s => /main/i.test(s.label));
	if (!mainSegment) {
		mainSegment = segments.reduce((a, b) => (a.x.length >= b.x.length ? a : b), segments[0]);
	}

	// Level the chord line (LE→TE) to horizontal BEFORE normalizing. Multi-element
	// .dat files (e.g. 30P-30N) store the main element tilted at its deployment angle;
	// leaving it tilted bakes a false camber (~5% for 30P-30N, a ~2% section) into the
	// extracted geometry. Rotate about the LE so LE and TE share a y — real camber then
	// reads relative to the chord.
	const rawX = mainSegment.x;
	const rawY = mainSegment.y;
	let iLE = 0;
	let iTE = 0;
	for (let i = 1; i < rawX.length; i++) {
		if (rawX[i] < rawX[iLE]) iLE = i;
		if (rawX[i] > rawX[iTE]) iTE = i;
	}
	const xLE = rawX[iLE];
	const yLE = rawY[iLE];
	const theta = Math.atan2(rawY[iTE] - yLE, rawX[iTE] - xLE);
	const cosT = Math.cos(theta);
	const sinT = Math.sin(theta);
	const rotX = rawX.map((x, i) => xLE + (x - xLE) * cosT + (rawY[i] - yLE) * sinT);
	const rotY = rawY.map((y, i) => -(rawX[i] - xLE) * sinT + (y - yLE) * cosT);

	// Normalize coordinates: shift so x ranges from 0 to 1 (y scales by the same factor)
	const xMin = Math.min(...rotX);
	const xMax = Math.max(...rotX);
	const xRange = xMax - xMin;
	const normalizedX = xRange > 0 ? rotX.map(xi => (xi - xMin) / xRange) : rotX;
	const normalizedY = xRange > 0 ? rotY.map(yi => yi / xRange) : rotY;

	// Update name to indicate main element was extracted
	const elementNames = segments.map(s => s.label).join(" + ");
	const multiName = `${name} [${mainSegment.label} of ${elementNames}]`;

	return {
		name: multiName,
		coordinates: { x: normalizedX, y: normalizedY },
		format: "selig",
		pointCount: normalizedX.length,
	};
}

/**
 * Parse Lednicer format .dat file
 * Format: name, point counts, upper surface coords, lower surface coords
 */
function parseLednicerFormat(lines: string[], fileName: string): ParsedDatFile {
	let name = fileName.replace(/\.dat$/i, "");
	let lineIdx = 0;

	// First line is name
	const firstLine = lines[0].trim();
	const firstParts = firstLine.split(/\s+/);
	if (firstParts.length < 2 || Number.isNaN(Number.parseFloat(firstParts[0]))) {
		name = firstLine || name;
		lineIdx = 1;
	}

	// Find point count line
	let upperCount = 0;
	let lowerCount = 0;
	
	while (lineIdx < lines.length) {
		const line = lines[lineIdx].trim();
		const parts = line.split(/\s+/);
		
		if (parts.length === 2) {
			const a = Number.parseFloat(parts[0]);
			const b = Number.parseFloat(parts[1]);
			
			if (Number.isInteger(a) && Number.isInteger(b) && a > 5 && b > 5) {
				upperCount = a;
				lowerCount = b;
				lineIdx++;
				break;
			}
		}
		lineIdx++;
	}

	// Parse upper surface (LE to TE)
	const upperX: number[] = [];
	const upperY: number[] = [];
	let count = 0;

	while (lineIdx < lines.length && count < upperCount) {
		const line = lines[lineIdx].trim();
		if (!line) {
			lineIdx++;
			continue;
		}

		const parts = line.split(/\s+/);
		if (parts.length >= 2) {
			const xi = Number.parseFloat(parts[0]);
			const yi = Number.parseFloat(parts[1]);
			
			if (!Number.isNaN(xi) && !Number.isNaN(yi)) {
				upperX.push(xi);
				upperY.push(yi);
				count++;
			}
		}
		lineIdx++;
	}

	// Skip any blank lines between surfaces
	while (lineIdx < lines.length && !lines[lineIdx].trim()) {
		lineIdx++;
	}

	// Parse lower surface (LE to TE)
	const lowerX: number[] = [];
	const lowerY: number[] = [];
	count = 0;

	while (lineIdx < lines.length && count < lowerCount) {
		const line = lines[lineIdx].trim();
		if (!line) {
			lineIdx++;
			continue;
		}

		const parts = line.split(/\s+/);
		if (parts.length >= 2) {
			const xi = Number.parseFloat(parts[0]);
			const yi = Number.parseFloat(parts[1]);
			
			if (!Number.isNaN(xi) && !Number.isNaN(yi)) {
				lowerX.push(xi);
				lowerY.push(yi);
				count++;
			}
		}
		lineIdx++;
	}

	// A truncated / malformed Lednicer file yields fewer points than its header declared,
	// which used to pass silently as a half-airfoil. Fail loudly instead.
	if (upperX.length < upperCount || lowerX.length < lowerCount) {
		throw new Error(
			`Lednicer file '${fileName}': header declared ${upperCount} upper + ${lowerCount} lower ` +
				`points but only ${upperX.length} + ${lowerX.length} were found (truncated or malformed).`,
		);
	}

	// Convert to Selig format (TE-upper to LE to TE-lower)
	// Upper surface: reverse so it goes from TE to LE
	const x: number[] = [];
	const y: number[] = [];

	// Upper surface (reverse: TE to LE)
	for (let i = upperX.length - 1; i >= 0; i--) {
		x.push(upperX[i]);
		y.push(upperY[i]);
	}

	// Lower surface (skip LE if duplicate, then LE to TE)
	const startIdx = (lowerX.length > 0 && lowerX[0] === upperX[0]) ? 1 : 0;
	for (let i = startIdx; i < lowerX.length; i++) {
		x.push(lowerX[i]);
		y.push(lowerY[i]);
	}

	return {
		name,
		coordinates: { x, y },
		format: "lednicer",
		pointCount: x.length,
	};
}

/**
 * Parse a single .dat file content
 */
export function parseDatFile(content: string, fileName: string): ParsedDatFile {
	const lines = content.trim().split(/\r?\n/).filter(line => line.trim());
	
	if (lines.length < 5) {
		throw new Error("File too short to be valid airfoil data");
	}

	const format = detectFormat(lines);
	
	if (format === "lednicer") {
		return parseLednicerFormat(lines, fileName);
	}
	return parseSeligFormat(lines, fileName);
}

/**
 * Parse a .dat file and convert to SeedAirfoil for database insertion
 */
export function parseDatFileToSeedAirfoil(
	content: string,
	fileName: string,
	defaultCategory?: AirfoilCategory
): SeedAirfoil {
	const parsed = parseDatFile(content, fileName);
	const { category, designRe } = categorizeAirfoil(parsed.name);
	
	// Compute geometry metadata
	const metadata = computeGeometryMetadata(parsed.coordinates);

	// Generate ID from filename
	const id = fileName
		.replace(/\.dat$/i, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

	return {
		id: `uiuc-${id}`,
		name: parsed.name,
		source: "uiuc",
		category: defaultCategory ?? category,
		description: null,
		designRe,
		designCl: null,
		coordinates: parsed.coordinates,
		kulfan: null,
		metadata,
	};
}

/**
 * Compute geometry metadata from coordinates
 */
function computeGeometryMetadata(coords: AirfoilCoordinates): {
	maxThickness: number | null;
	maxThicknessLocation: number | null;
	maxCamber: number | null;
	maxCamberLocation: number | null;
} {
	const { x, y } = coords;
	
	if (x.length < 10) {
		return {
			maxThickness: null,
			maxThicknessLocation: null,
			maxCamber: null,
			maxCamberLocation: null,
		};
	}

	// Find leading edge (minimum x)
	let leIdx = 0;
	let minX = x[0];
	for (let i = 1; i < x.length; i++) {
		if (x[i] < minX) {
			minX = x[i];
			leIdx = i;
		}
	}

	// Split into upper (0 to leIdx) and lower (leIdx to end) surfaces
	const upperX = x.slice(0, leIdx + 1);
	const upperY = y.slice(0, leIdx + 1);
	const lowerX = x.slice(leIdx);
	const lowerY = y.slice(leIdx);

	// Sample at regular x positions to compute thickness and camber
	let maxThickness = 0;
	let maxThicknessLoc = 0;
	let maxCamber = 0;
	let maxCamberLoc = 0;

	for (let xi = 0.05; xi <= 0.95; xi += 0.05) {
		// Interpolate upper surface y at xi
		const yUpper = interpolateY(upperX, upperY, xi);
		// Interpolate lower surface y at xi  
		const yLower = interpolateY(lowerX, lowerY, xi);

		if (yUpper !== null && yLower !== null) {
			const thickness = Math.abs(yUpper - yLower);
			const camber = (yUpper + yLower) / 2;

			if (thickness > maxThickness) {
				maxThickness = thickness;
				maxThicknessLoc = xi;
			}

			if (Math.abs(camber) > Math.abs(maxCamber)) {
				maxCamber = camber;
				maxCamberLoc = xi;
			}
		}
	}

	return {
		maxThickness: maxThickness > 0 ? maxThickness : null,
		maxThicknessLocation: maxThickness > 0 ? maxThicknessLoc : null,
		maxCamber: Math.abs(maxCamber) > 0.001 ? maxCamber : null,
		maxCamberLocation: Math.abs(maxCamber) > 0.001 ? maxCamberLoc : null,
	};
}

/**
 * Interpolate y value at given x position
 */
function interpolateY(xArr: number[], yArr: number[], targetX: number): number | null {
	// Find bracketing points
	for (let i = 0; i < xArr.length - 1; i++) {
		const x1 = xArr[i];
		const x2 = xArr[i + 1];

		// Check if target is between these two points
		if ((x1 <= targetX && targetX <= x2) || (x2 <= targetX && targetX <= x1)) {
			if (Math.abs(x2 - x1) < 1e-10) continue;
			
			const t = (targetX - x1) / (x2 - x1);
			return yArr[i] + t * (yArr[i + 1] - yArr[i]);
		}
	}

	return null;
}

/**
 * Parse multiple .dat files
 */
export async function parseMultipleDatFiles(
	files: Array<{ name: string; content: string }>
): Promise<ParseResult> {
	const success: ParsedDatFile[] = [];
	const errors: ParseError[] = [];

	for (const file of files) {
		try {
			const parsed = parseDatFile(file.content, file.name);
			success.push(parsed);
		} catch (error) {
			errors.push({
				file: file.name,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	return { success, errors };
}

/**
 * Read and parse a .dat file from disk
 */
export async function readDatFile(filePath: string): Promise<ParsedDatFile> {
	const file = Bun.file(filePath);
	const content = await file.text();
	const fileName = filePath.split("/").pop() ?? "unknown.dat";
	return parseDatFile(content, fileName);
}

/**
 * Read and parse all .dat files in a directory
 */
export async function readDatFilesFromDirectory(
	dirPath: string
): Promise<ParseResult> {
	const glob = new Bun.Glob("*.dat");
	const files: Array<{ name: string; content: string }> = [];

	for await (const fileName of glob.scan({ cwd: dirPath })) {
		const filePath = `${dirPath}/${fileName}`;
		const file = Bun.file(filePath);
		const content = await file.text();
		files.push({ name: fileName, content });
	}

	return parseMultipleDatFiles(files);
}
