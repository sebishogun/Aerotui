/**
 * Reactive Theme Engine and Curated Palettes
 *
 * Backed by a SolidJS signal so theme changes (Ctrl+T, :theme, Settings)
 * re-render every subscribed component live without restarting AeroTUI.
 *
 * Includes `terminal-native` (transparent `bg: undefined`) so terminals like
 * Ghostty, Kitty, and Omarchy themes shine through untouched.
 */

import { createSignal } from "solid-js";

// =============================================================================
// Theme Types
// =============================================================================

export type ThemeMode = "dark" | "light" | "auto";

export type ThemeName =
	| "aero-dark"
	| "terminal-native"
	| "catppuccin-mocha"
	| "tokyo-night"
	| "gruvbox-dark"
	| "light";

export type ThemeSetting = ThemeName | "dark" | "auto" | "custom";

export interface ThemePalette {
	/** Root viewport background (`undefined` = inherit native terminal bg) */
	bg?: string;
	/** Primary accent color (e.g., selected items, locked panel border) */
	primary: string;
	/** Secondary accent color (e.g., focused panel border, headings) */
	secondary: string;
	/** Shortcut / badge highlight accent */
	accent: string;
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
	/** Elevated bar / modal surface background */
	surface: string;
	/** Idle border color */
	border: string;
	/** Focused panel border color */
	borderFocused: string;
	/** Locked/selected panel border color */
	borderSelected: string;
	/** Highlighted row / chip background */
	highlight: string;
	/** High-contrast text color placed on top of accent badges */
	onAccent: string;
}

export interface ThemeDefinition {
	readonly id: ThemeName;
	readonly label: string;
	readonly description: string;
	readonly mode: "dark" | "light";
	readonly palette: ThemePalette;
}

export interface Theme {
	name: ThemeName;
	label: string;
	mode: "dark" | "light";
	palette: ThemePalette;
}

// =============================================================================
// Curated Color Palettes
// =============================================================================

const AERO_DARK_PALETTE: ThemePalette = {
	bg: "#0a0a1a",
	primary: "#00ff88",
	secondary: "#00aaff",
	accent: "#ffcc00",
	success: "#00ff88",
	warning: "#ff8800",
	error: "#ff4444",
	muted: "#888888",
	dim: "#555555",
	text: "#ffffff",
	surface: "#1a1a2e",
	border: "#444444",
	borderFocused: "#00aaff",
	borderSelected: "#00ff88",
	highlight: "#2a2a4e",
	onAccent: "#000000",
};

const TERMINAL_NATIVE_PALETTE: ThemePalette = {
	bg: undefined, // Transparent — inherits Ghostty / Omarchy / terminal theme
	primary: "#5fd7a7",
	secondary: "#61afef",
	accent: "#e5c07b",
	success: "#98c379",
	warning: "#d19a66",
	error: "#e06c75",
	muted: "#9aa5b1",
	dim: "#636d83",
	text: "#e6edf3",
	surface: "#1f232b",
	border: "#4b5263",
	borderFocused: "#61afef",
	borderSelected: "#5fd7a7",
	highlight: "#2c313c",
	onAccent: "#0b0e14",
};

const CATPPUCCIN_MOCHA_PALETTE: ThemePalette = {
	bg: "#1e1e2e",
	primary: "#a6e3a1",
	secondary: "#89b4fa",
	accent: "#f9e2af",
	success: "#a6e3a1",
	warning: "#fab387",
	error: "#f38ba8",
	muted: "#a6adc8",
	dim: "#6c7086",
	text: "#cdd6f4",
	surface: "#181825",
	border: "#45475a",
	borderFocused: "#89b4fa",
	borderSelected: "#a6e3a1",
	highlight: "#313244",
	onAccent: "#11111b",
};

const TOKYO_NIGHT_PALETTE: ThemePalette = {
	bg: "#1a1b26",
	primary: "#9ece6a",
	secondary: "#7aa2f7",
	accent: "#e0af68",
	success: "#9ece6a",
	warning: "#ff9e64",
	error: "#f7768e",
	muted: "#a9b1d6",
	dim: "#565f89",
	text: "#c0caf5",
	surface: "#16161e",
	border: "#3b4261",
	borderFocused: "#7aa2f7",
	borderSelected: "#9ece6a",
	highlight: "#292e42",
	onAccent: "#15161e",
};

const GRUVBOX_DARK_PALETTE: ThemePalette = {
	bg: "#1d2021",
	primary: "#b8bb26",
	secondary: "#83a598",
	accent: "#fabd2f",
	success: "#b8bb26",
	warning: "#fe8019",
	error: "#fb4934",
	muted: "#a89984",
	dim: "#7c6f64",
	text: "#ebdbb2",
	surface: "#282828",
	border: "#504945",
	borderFocused: "#83a598",
	borderSelected: "#b8bb26",
	highlight: "#3c3836",
	onAccent: "#1d2021",
};

const LIGHT_PALETTE: ThemePalette = {
	bg: "#f8f9fa",
	primary: "#007744",
	secondary: "#0066bb",
	accent: "#b57614",
	success: "#007744",
	warning: "#cc6600",
	error: "#cc0000",
	muted: "#495057",
	dim: "#6c757d",
	text: "#1a1d21",
	surface: "#e9ecef",
	border: "#adb5bd",
	borderFocused: "#0066bb",
	borderSelected: "#007744",
	highlight: "#dee2e6",
	onAccent: "#ffffff",
};

export const THEME_LIST: readonly ThemeDefinition[] = [
	{
		id: "aero-dark",
		label: "Aero Dark",
		description: "Signature deep-navy cockpit palette with crisp cyan/emerald telemetry",
		mode: "dark",
		palette: AERO_DARK_PALETTE,
	},
	{
		id: "terminal-native",
		label: "Terminal Native",
		description: "Transparent background — blends seamlessly with Ghostty, Kitty & Omarchy",
		mode: "dark",
		palette: TERMINAL_NATIVE_PALETTE,
	},
	{
		id: "catppuccin-mocha",
		label: "Catppuccin Mocha",
		description: "Warm soothing pastel dark palette with balanced contrast",
		mode: "dark",
		palette: CATPPUCCIN_MOCHA_PALETTE,
	},
	{
		id: "tokyo-night",
		label: "Tokyo Night",
		description: "Clean indigo midnight palette with soft blue and amber accents",
		mode: "dark",
		palette: TOKYO_NIGHT_PALETTE,
	},
	{
		id: "gruvbox-dark",
		label: "Gruvbox Dark",
		description: "Retro warm earthy contrast engineered for long sessions",
		mode: "dark",
		palette: GRUVBOX_DARK_PALETTE,
	},
	{
		id: "light",
		label: "Paper Light",
		description: "High-contrast daylight theme for bright rooms and light terminals",
		mode: "light",
		palette: LIGHT_PALETTE,
	},
];

const THEMES_BY_ID: Record<ThemeName, ThemeDefinition> = {
	"aero-dark": THEME_LIST[0]!,
	"terminal-native": THEME_LIST[1]!,
	"catppuccin-mocha": THEME_LIST[2]!,
	"tokyo-night": THEME_LIST[3]!,
	"gruvbox-dark": THEME_LIST[4]!,
	light: THEME_LIST[5]!,
};

export function isThemeName(value: string | undefined): value is ThemeName {
	return !!value && value in THEMES_BY_ID;
}

/** Normalize user input / config aliases (`dark`, `native`, `catppuccin`, etc.) to a ThemeName. */
export function resolveThemeName(value: string | undefined): ThemeName | null {
	if (!value) return null;
	const norm = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
	if (isThemeName(norm)) return norm;
	switch (norm) {
		case "dark":
		case "default":
		case "aero":
			return "aero-dark";
		case "native":
		case "terminal":
		case "ghostty":
		case "transparent":
			return "terminal-native";
		case "catppuccin":
		case "mocha":
			return "catppuccin-mocha";
		case "tokyo":
		case "tokyonight":
			return "tokyo-night";
		case "gruvbox":
			return "gruvbox-dark";
		case "paper":
		case "paper-light":
			return "light";
		default:
			return null;
	}
}

function buildTheme(def: ThemeDefinition, customPalette?: Partial<ThemePalette>): Theme {
	return {
		name: def.id,
		label: def.label,
		mode: def.mode,
		palette: customPalette ? { ...def.palette, ...customPalette } : def.palette,
	};
}

// =============================================================================
// Terminal Background Detection (OSC 11)
// =============================================================================

/**
 * Parse RGB values from OSC 11 response
 * Format: rgb:RRRR/GGGG/BBBB (4 hex digits each)
 */
function parseOsc11Response(response: string): { r: number; g: number; b: number } | null {
	const match = response.match(/rgb:([0-9a-f]{2,4})\/([0-9a-f]{2,4})\/([0-9a-f]{2,4})/i);
	if (!match) return null;

	const r = Math.round(Number.parseInt(match[1]!.slice(0, 2), 16));
	const g = Math.round(Number.parseInt(match[2]!.slice(0, 2), 16));
	const b = Math.round(Number.parseInt(match[3]!.slice(0, 2), 16));

	return { r, g, b };
}

/** Calculate relative luminance (WCAG formula) */
function luminance(r: number, g: number, b: number): number {
	const sRGB = [r, g, b].map((c) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * sRGB[0]! + 0.7152 * sRGB[1]! + 0.0722 * sRGB[2]!;
}

/**
 * Detect if terminal has dark or light background using OSC 11 query.
 * Falls back to dark mode if detection fails.
 */
export async function detectTerminalBackground(
	timeoutMs = 100,
): Promise<"dark" | "light"> {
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
				resolve("dark");
			}
		}, timeoutMs);

		const cleanup = () => {
			process.stdin.setRawMode?.(false);
			process.stdin.removeListener("data", onData);
			clearTimeout(timeout);
		};

		const onData = (data: Buffer) => {
			response += data.toString();

			if (response.includes("\x07") || response.includes("\x1b\\")) {
				if (!resolved) {
					resolved = true;
					cleanup();

					const rgb = parseOsc11Response(response);
					if (rgb) {
						const lum = luminance(rgb.r, rgb.g, rgb.b);
						resolve(lum > 0.5 ? "light" : "dark");
					} else {
						resolve("dark");
					}
				}
			}
		};

		try {
			process.stdin.setRawMode?.(true);
			process.stdin.resume();
			process.stdin.on("data", onData);
			process.stdout.write("\x1b]11;?\x07");
		} catch {
			if (!resolved) {
				resolved = true;
				cleanup();
				resolve("dark");
			}
		}
	});
}

// =============================================================================
// Reactive Theme State (SolidJS Signal)
// =============================================================================

const [currentThemeSignal, setCurrentThemeSignal] = createSignal<Theme>(
	buildTheme(THEMES_BY_ID["aero-dark"]),
);

/**
 * Get the current theme (reactive when called inside a SolidJS tracking scope).
 */
export function getTheme(): Theme {
	return currentThemeSignal();
}

/**
 * Get the current theme identifier (reactive).
 */
export function getThemeName(): ThemeName {
	return currentThemeSignal().name;
}

/**
 * Get the current palette (reactive when called inside JSX / memos / effects).
 */
export function getPalette(): ThemePalette {
	return currentThemeSignal().palette;
}

/**
 * Check if current theme is dark (reactive).
 */
export function isDarkMode(): boolean {
	return currentThemeSignal().mode === "dark";
}

/**
 * Initialize theme at app startup (supports named presets, `"auto"` detection,
 * `"dark"` / `"light"`, and `"custom"` with `[theme.palette]` overrides).
 */
export async function initializeTheme(
	modeOrName: ThemeSetting | ThemeMode = "auto",
	customPalette?: Partial<ThemePalette>,
): Promise<Theme> {
	let targetName: ThemeName;
	if (modeOrName === "auto" || modeOrName === "custom") {
		const detected = await detectTerminalBackground();
		targetName = detected === "light" ? "light" : "aero-dark";
	} else {
		targetName = resolveThemeName(modeOrName) ?? "aero-dark";
	}
	const theme = buildTheme(THEMES_BY_ID[targetName], customPalette);
	setCurrentThemeSignal(theme);
	return theme;
}

/**
 * Set theme manually by mode (`"dark"` | `"light"`) or curated ThemeName.
 * Updates the reactive SolidJS signal immediately.
 */
export function setTheme(
	nameOrMode: ThemeName | "dark" | "light",
	customPalette?: Partial<ThemePalette>,
): Theme {
	const resolved = resolveThemeName(nameOrMode) ?? "aero-dark";
	const theme = buildTheme(THEMES_BY_ID[resolved], customPalette);
	setCurrentThemeSignal(theme);
	return theme;
}

/**
 * Cycle to the next (or previous) curated theme in `THEME_LIST`.
 */
export function cycleTheme(dir: 1 | -1 = 1): Theme {
	const current = currentThemeSignal().name;
	const idx = THEME_LIST.findIndex((t) => t.id === current);
	const nextIdx = (Math.max(0, idx) + dir + THEME_LIST.length) % THEME_LIST.length;
	const next = buildTheme(THEME_LIST[nextIdx]!);
	setCurrentThemeSignal(next);
	return next;
}
