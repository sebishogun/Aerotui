/**
 * Unified Graphics Airfoil Renderer
 *
 * Provides a single interface for rendering airfoils with automatic
 * protocol detection and graceful fallback.
 *
 * Priority order:
 * 1. Kitty graphics (kitty, Ghostty, WezTerm)
 * 2. Sixel graphics (Windows Terminal 1.22+, iTerm2, Konsole, VS Code)
 * 3. Text fallback (braille/line mode)
 */

import type { AirfoilCoordinates } from "../core/types";
import {
	detectGraphicsProtocol,
	getGraphicsProtocol,
	detectFromEnvSync,
	type GraphicsProtocol,
} from "./terminal-graphics-detect";
import {
	renderIterm,
	renderItermComparison,
	renderSixel,
	renderSixelComparison,
	type SixelRenderOptions,
} from "./sixel-airfoil-renderer";
import {
	renderKitty,
	renderKittyComparison,
	deleteKittyImage,
	deleteAllKittyImages,
	type KittyRenderOptions,
} from "./kitty-airfoil-renderer";
import { renderAirfoil, type RenderOptions as TextRenderOptions } from "./airfoil-renderer";

// =============================================================================
// Types
// =============================================================================

export interface GraphicsRenderOptions {
	/** Width in pixels (for graphics) or columns (for text) */
	width?: number;
	/** Height in pixels (for graphics) or rows (for text) */
	height?: number;
	/** Show chord line */
	showChord?: boolean;
	/** Airfoil line color (hex for graphics, ANSI name for text) */
	lineColor?: string;
	/** Chord line color */
	chordColor?: string;
	/** Background color (hex) */
	backgroundColor?: string;
	/** Line thickness in pixels (graphics only) */
	lineWidth?: number;
	/** Number of interpolation points */
	interpolationPoints?: number;
	/** Force specific protocol (bypass detection) */
	forceProtocol?: GraphicsProtocol;
	/** Image ID for Kitty protocol (for updates/deletion) */
	imageId?: number;
	/** Text fallback mode */
	textFallbackMode?: "braille" | "line" | "halfblock" | "points";
}

export interface GraphicsRenderResult {
	/** The rendered output (escape sequences or text) */
	output: string;
	/** Protocol used for rendering */
	protocol: GraphicsProtocol | "text";
	/** Width in terminal columns */
	terminalCols: number;
	/** Height in terminal rows */
	terminalRows: number;
	/** Image ID if using Kitty (for cleanup) */
	imageId?: number;
}

// =============================================================================
// Protocol Detection State
// =============================================================================

let detectionComplete = false;
let detectedProtocol: GraphicsProtocol = "none";

/**
 * Initialize graphics detection (call early in app startup)
 * This runs the async detection and caches the result
 */
export async function initGraphics(): Promise<GraphicsProtocol> {
	const result = await detectGraphicsProtocol();
	detectedProtocol = result.protocol;
	detectionComplete = true;
	return detectedProtocol;
}

/**
 * Get the current graphics protocol (sync)
 * Uses cached result if available, otherwise does env-based detection
 */
export function getProtocol(): GraphicsProtocol {
	if (detectionComplete) {
		return detectedProtocol;
	}
	// Fall back to sync environment detection
	return detectFromEnvSync();
}

/**
 * Check if graphics are available
 */
export function hasGraphics(): boolean {
	const protocol = getProtocol();
	return protocol !== "none";
}

// =============================================================================
// Rendering Functions
// =============================================================================

// Counter for auto-generating Kitty image IDs
let kittyImageIdCounter = 1000;

/**
 * Render an airfoil using the best available graphics protocol
 *
 * @param coords Airfoil coordinates
 * @param options Rendering options
 * @returns Rendered output with metadata
 */
export function renderGraphics(
	coords: AirfoilCoordinates,
	options: GraphicsRenderOptions = {},
): GraphicsRenderResult {
	const protocol = options.forceProtocol ?? getProtocol();

	// Graphics dimensions (higher res for graphics protocols)
	const graphicsWidth = options.width ?? 400;
	const graphicsHeight = options.height ?? 150;

	// Terminal dimensions (for text fallback)
	const textWidth = Math.min(options.width ?? 80, 120);
	const textHeight = Math.min(options.height ?? 20, 40);

	switch (protocol) {
		case "kitty": {
			const imageId = options.imageId ?? kittyImageIdCounter++;
			const kittyOpts: KittyRenderOptions = {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				lineColor: options.lineColor ?? "#00ff88",
				chordColor: options.chordColor ?? "#666666",
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
				imageId,
			};

			const output = renderKitty(coords, kittyOpts);

			// Estimate terminal size (assuming ~8px per col, ~16px per row)
			const terminalCols = Math.ceil(graphicsWidth / 8);
			const terminalRows = Math.ceil(graphicsHeight / 16);

			return {
				output,
				protocol: "kitty",
				terminalCols,
				terminalRows,
				imageId,
			};
		}

		case "sixel": {
			const sixelOpts: SixelRenderOptions = {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				lineColor: options.lineColor ?? "#00ff88",
				chordColor: options.chordColor ?? "#666666",
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
				maxColors: 64,
			};

			const output = renderSixel(coords, sixelOpts);

			const terminalCols = Math.ceil(graphicsWidth / 8);
			const terminalRows = Math.ceil(graphicsHeight / 16);

			return {
				output,
				protocol: "sixel",
				terminalCols,
				terminalRows,
			};
		}

		case "iterm": {
			const itermOpts: SixelRenderOptions = {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				lineColor: options.lineColor ?? "#00ff88",
				chordColor: options.chordColor ?? "#666666",
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
			};

			const output = renderIterm(coords, itermOpts);
			return {
				output,
				protocol: "iterm",
				terminalCols: Math.ceil(graphicsWidth / 8),
				terminalRows: Math.ceil(graphicsHeight / 16),
			};
		}

		case "none":
		default: {
			// Text fallback
			const textOpts: TextRenderOptions = {
				width: textWidth,
				height: textHeight,
				showChord: options.showChord ?? true,
				mode: options.textFallbackMode ?? "braille",
				interpolationPoints: options.interpolationPoints ?? 400,
			};

			const lines = renderAirfoil(coords, textOpts);
			const output = lines.join("\n");

			return {
				output,
				protocol: "text",
				terminalCols: textWidth,
				terminalRows: textHeight,
			};
		}
	}
}

/**
 * Render a comparison between two airfoils
 */
export function renderGraphicsComparison(
	original: AirfoilCoordinates,
	modified: AirfoilCoordinates,
	options: GraphicsRenderOptions = {},
): GraphicsRenderResult {
	const protocol = options.forceProtocol ?? getProtocol();

	const graphicsWidth = options.width ?? 400;
	const graphicsHeight = options.height ?? 150;

	switch (protocol) {
		case "kitty": {
			const imageId = options.imageId ?? kittyImageIdCounter++;
			const output = renderKittyComparison(original, modified, {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
				imageId,
			});

			return {
				output,
				protocol: "kitty",
				terminalCols: Math.ceil(graphicsWidth / 8),
				terminalRows: Math.ceil(graphicsHeight / 16),
				imageId,
			};
		}

		case "sixel": {
			const output = renderSixelComparison(original, modified, {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
			});

			return {
				output,
				protocol: "sixel",
				terminalCols: Math.ceil(graphicsWidth / 8),
				terminalRows: Math.ceil(graphicsHeight / 16),
			};
		}

		case "iterm": {
			const output = renderItermComparison(original, modified, {
				width: graphicsWidth,
				height: graphicsHeight,
				showChord: options.showChord ?? true,
				backgroundColor: options.backgroundColor ?? "#0a0a1a",
				lineWidth: options.lineWidth ?? 2,
				interpolationPoints: options.interpolationPoints ?? 1200,
			});

			return {
				output,
				protocol: "iterm",
				terminalCols: Math.ceil(graphicsWidth / 8),
				terminalRows: Math.ceil(graphicsHeight / 16),
			};
		}

		case "none":
		default: {
			// Text comparison fallback - render side by side or overlaid
			const textWidth = Math.min(options.width ?? 80, 120);
			const textHeight = Math.min(options.height ?? 20, 40);

			// For text, we'll render modified only (can't easily overlay)
			const lines = renderAirfoil(modified, {
				width: textWidth,
				height: textHeight,
				showChord: options.showChord ?? true,
				mode: options.textFallbackMode ?? "braille",
			});
			const output = lines.join("\n");

			return {
				output,
				protocol: "text",
				terminalCols: textWidth,
				terminalRows: textHeight,
			};
		}
	}
}

// =============================================================================
// Cleanup Functions
// =============================================================================

/**
 * Delete a specific Kitty graphics image
 */
export function cleanupKittyImage(imageId: number): string {
	return deleteKittyImage(imageId);
}

/**
 * Delete all Kitty graphics images
 */
export function cleanupAllKittyImages(): string {
	return deleteAllKittyImages();
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Get a description of the current graphics protocol
 */
export function getProtocolDescription(): string {
	const protocol = getProtocol();
	switch (protocol) {
		case "kitty":
			return "Kitty Graphics (smooth, antialiased)";
		case "sixel":
			return "Sixel Graphics (smooth, antialiased)";
		case "iterm":
			return "iTerm2 Graphics (smooth, antialiased)";
		case "none":
			return "Text Mode (braille/line characters)";
	}
}

/**
 * Get recommended dimensions for the current protocol
 */
export function getRecommendedDimensions(terminalCols: number, terminalRows: number): {
	width: number;
	height: number;
} {
	const protocol = getProtocol();

	if (protocol === "none") {
		// Text mode - use character dimensions directly
		return {
			width: Math.min(terminalCols - 2, 80),
			height: Math.min(terminalRows - 4, 20),
		};
	}

	// Graphics mode - scale up for pixel-based rendering
	// Typical terminal cell is ~8x16 pixels
	return {
		width: Math.min((terminalCols - 2) * 8, 800),
		height: Math.min((terminalRows - 4) * 16, 300),
	};
}

// =============================================================================
// Export
// =============================================================================

export default {
	initGraphics,
	getProtocol,
	hasGraphics,
	renderGraphics,
	renderGraphicsComparison,
	cleanupKittyImage,
	cleanupAllKittyImages,
	getProtocolDescription,
	getRecommendedDimensions,
};
