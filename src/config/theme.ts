/**
 * Theme Detection and Color Palette
 * Automatically detects terminal background and provides appropriate colors
 */

// =============================================================================
// Theme Types
// =============================================================================

export type ThemeMode = "dark" | "light" | "auto";

export interface ThemePalette {
	/** Primary accent color (e.g., selected items, highlights) */
	primary: string;
	/** Secondary accent color */
	secondary: string;
	/** Success/positive color (e.g., converged, valid) */
	success: string;
	/** Warning color */
	warning: string;
	/** Error/negative color */
	error: string;
	/** Muted text color */
	muted: string;
	/** Dimmed text color (less visible than muted) */
	dim: string;
	/** Normal text color */
	text: string;
	/** Background color (for elements, not terminal) */
	surface: string;
	/** Border color */
	border: string;
	/** Highlight background */
	highlight: string;
}

export interface Theme {
	mode: "dark" | "light";
	palette: ThemePalette;
}

// =============================================================================
// Color Palettes
// =============================================================================

const darkPalette: ThemePalette = {
	primary: "#00ff88", // Bright green for primary actions
	secondary: "#00aaff", // Blue for secondary elements
	success: "#00ff88", // Green for success
	warning: "#ff8800", // Orange for warnings
	error: "#ff4444", // Red for errors
	muted: "#888888", // Gray for muted text
	dim: "#555555", // Darker gray for very muted text
	text: "#ffffff", // White text
	surface: "#1a1a2e", // Dark surface
	border: "#333333", // Dark border
	highlight: "#2a2a4e", // Highlighted row background
};

const lightPalette: ThemePalette = {
	primary: "#007744", // Dark green for primary actions
	secondary: "#0066bb", // Dark blue for secondary elements
	success: "#007744", // Green for success
	warning: "#cc6600", // Dark orange for warnings
	error: "#cc0000", // Dark red for errors
	muted: "#666666", // Gray for muted text
	dim: "#999999", // Lighter gray for very muted text
	text: "#000000", // Black text
	surface: "#f5f5f5", // Light surface
	border: "#cccccc", // Light border
	highlight: "#e0e0e0", // Highlighted row background
};

// =============================================================================
// Terminal Background Detection (OSC 11)
// =============================================================================

/**
 * Parse RGB values from OSC 11 response
 * Format: rgb:RRRR/GGGG/BBBB (4 hex digits each)
 */
function parseOsc11Response(response: string): { r: number; g: number; b: number } | null {
	// Match rgb:XXXX/XXXX/XXXX pattern
	const match = response.match(/rgb:([0-9a-f]{2,4})\/([0-9a-f]{2,4})\/([0-9a-f]{2,4})/i);
	if (!match) return null;

	// Convert to 8-bit values (terminals send 16-bit but we only need 8-bit precision)
	const r = Math.round(Number.parseInt(match[1].slice(0, 2), 16));
	const g = Math.round(Number.parseInt(match[2].slice(0, 2), 16));
	const b = Math.round(Number.parseInt(match[3].slice(0, 2), 16));

	return { r, g, b };
}

/**
 * Calculate relative luminance (WCAG formula)
 */
function luminance(r: number, g: number, b: number): number {
	const sRGB = [r, g, b].map((c) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * sRGB[0] + 0.7152 * sRGB[1] + 0.0722 * sRGB[2];
}

/**
 * Detect if terminal has dark or light background using OSC 11 query
 * Falls back to dark mode if detection fails
 */
export async function detectTerminalBackground(
	timeoutMs = 100,
): Promise<"dark" | "light"> {
	// Skip detection if not a TTY
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		return "dark";
	}

	return new Promise((resolve) => {
		let response = "";
		let resolved = false;

		const timeout = setTimeout(() => {
			if (!resolved) {
				resolved = true;
				cleanup();
				resolve("dark"); // Default to dark
			}
		}, timeoutMs);

		const cleanup = () => {
			process.stdin.setRawMode?.(false);
			process.stdin.removeListener("data", onData);
			clearTimeout(timeout);
		};

		const onData = (data: Buffer) => {
			response += data.toString();

			// Look for OSC response terminator (BEL or ST)
			if (response.includes("\x07") || response.includes("\x1b\\")) {
				if (!resolved) {
					resolved = true;
					cleanup();

					const rgb = parseOsc11Response(response);
					if (rgb) {
						const lum = luminance(rgb.r, rgb.g, rgb.b);
						// If luminance > 0.5, it's a light background
						resolve(lum > 0.5 ? "light" : "dark");
					} else {
						resolve("dark");
					}
				}
			}
		};

		try {
			// Enable raw mode to read response
			process.stdin.setRawMode?.(true);
			process.stdin.resume();
			process.stdin.on("data", onData);

			// Send OSC 11 query (request background color)
			// \x1b]11;?\x07 or \x1b]11;?\x1b\\
			process.stdout.write("\x1b]11;?\x07");
	} catch {
			/* terminal doesn't support OSC 11 background query or raw mode — default to dark */
			if (!resolved) {
				resolved = true;
				cleanup();
				resolve("dark");
			}
		}
	});
}

// =============================================================================
// Theme Management
// =============================================================================

let _currentTheme: Theme | null = null;
let _detectedMode: "dark" | "light" | null = null;

/**
 * Get the current theme
 * Initializes with detection if not already set
 */
export function getTheme(): Theme {
	if (!_currentTheme) {
		// Return dark theme by default (async detection should be called at startup)
		_currentTheme = {
			mode: "dark",
			palette: darkPalette,
		};
	}
	return _currentTheme;
}

/**
 * Initialize theme with auto-detection
 * Should be called once at app startup
 */
export async function initializeTheme(
	mode: ThemeMode = "auto",
	customPalette?: Partial<ThemePalette>,
): Promise<Theme> {
	if (mode === "auto") {
		_detectedMode = await detectTerminalBackground();
	} else {
		_detectedMode = mode;
	}

	// Overlay the config's [theme.palette] onto the resolved base palette — it was
	// parsed from config.toml but previously never applied (name "custom" just fell
	// back to auto-detection with the stock dark/light palette).
	const base = _detectedMode === "light" ? lightPalette : darkPalette;
	_currentTheme = {
		mode: _detectedMode,
		palette: customPalette ? { ...base, ...customPalette } : base,
	};

	return _currentTheme;
}

/**
 * Set theme manually
 */
export function setTheme(mode: "dark" | "light"): Theme {
	_currentTheme = {
		mode,
		palette: mode === "light" ? lightPalette : darkPalette,
	};
	return _currentTheme;
}

/**
 * Get just the palette for convenience
 */
export function getPalette(): ThemePalette {
	return getTheme().palette;
}

/**
 * Check if current theme is dark
 */
export function isDarkMode(): boolean {
	return getTheme().mode === "dark";
}
