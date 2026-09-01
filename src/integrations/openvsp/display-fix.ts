/**
 * Display/Window Fix Utilities for OpenVSP
 *
 * Handles resolution and window positioning issues on various platforms,
 * particularly for Arch Linux with different display servers and WMs.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, platform } from "node:os";

// =============================================================================
// Types
// =============================================================================

export interface DisplayInfo {
	server: "x11" | "wayland" | "unknown";
	resolution: { width: number; height: number };
	dpi: number;
	scaleFactor: number;
	compositor?: string;
	windowManager?: string;
}

export interface LaunchOptions {
	/** Force specific geometry (WIDTHxHEIGHT+X+Y) */
	geometry?: string;
	/** Scale factor override */
	scale?: number;
	/** Force X11 backend on Wayland */
	forceX11?: boolean;
	/** Additional environment variables */
	env?: Record<string, string>;
	/** Working directory */
	cwd?: string;
}

// =============================================================================
// Display Detection
// =============================================================================

/**
 * Detect current display environment
 */
export function detectDisplay(): DisplayInfo {
	const info: DisplayInfo = {
		server: "unknown",
		resolution: { width: 1920, height: 1080 },
		dpi: 96,
		scaleFactor: 1,
	};

	// Detect display server
	if (process.env.WAYLAND_DISPLAY) {
		info.server = "wayland";
	} else if (process.env.DISPLAY) {
		info.server = "x11";
	}

	// Get resolution using xrandr (works on both X11 and XWayland)
	try {
		const xrandr = spawnSync("xrandr", ["--current"], { encoding: "utf-8", timeout: 5000 });
		if (xrandr.status === 0) {
			// Parse primary display resolution
			const match = xrandr.stdout.match(/(\d+)x(\d+)\+\d+\+\d+/);
			if (match) {
				info.resolution.width = parseInt(match[1]);
				info.resolution.height = parseInt(match[2]);
			}

			// Parse DPI if available
			const dpiMatch = xrandr.stdout.match(/DPI:\s*(\d+)/i);
			if (dpiMatch) {
				info.dpi = parseInt(dpiMatch[1]);
			}
		}
	} catch {
		/* xrandr not available (Wayland-only, headless, etc.) — continue with defaults */
	}

	// Detect scale factor from various sources
	const gdkScale = process.env.GDK_SCALE;
	const qtScale = process.env.QT_SCALE_FACTOR;
	if (gdkScale) {
		info.scaleFactor = parseFloat(gdkScale);
	} else if (qtScale) {
		info.scaleFactor = parseFloat(qtScale);
	} else if (info.dpi > 120) {
		// Estimate scale from DPI
		info.scaleFactor = Math.round(info.dpi / 96 * 10) / 10;
	}

	// Detect window manager/compositor
	const wmEnv = process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION;
	if (wmEnv) {
		info.windowManager = wmEnv.toLowerCase();
	}

	// Detect compositor
	try {
		// NO shell:true — with it, args join to `sh -c 'pgrep -x picom|compton|…'`, a
		// PIPELINE that actually LAUNCHES compton/compiz/kwin/mutter and returns the last
		// command's status. pgrep takes the alternation as one ERE arg (with -x = exact).
		const pgrep = spawnSync("pgrep", ["-x", "picom|compton|compiz|kwin|mutter"], { encoding: "utf-8" });
		if (pgrep.status === 0) {
			const compositors = pgrep.stdout.trim().split("\n").filter(Boolean);
			if (compositors.length > 0) {
				info.compositor = compositors[0];
			}
		}
	} catch {
		/* compositor detection failed (pgrep unavailable, etc.) — non-essential */
	}

	return info;
}

/**
 * Calculate optimal window geometry for VSP
 */
export function calculateOptimalGeometry(display: DisplayInfo): string {
	// Account for scaling
	const effectiveWidth = Math.floor(display.resolution.width / display.scaleFactor);
	const effectiveHeight = Math.floor(display.resolution.height / display.scaleFactor);

	// VSP works best at around 1280x800 minimum
	const width = Math.min(Math.max(effectiveWidth * 0.8, 1280), effectiveWidth - 100);
	const height = Math.min(Math.max(effectiveHeight * 0.8, 800), effectiveHeight - 100);

	// Center the window
	const x = Math.floor((effectiveWidth - width) / 2);
	const y = Math.floor((effectiveHeight - height) / 2);

	return `${Math.floor(width)}x${Math.floor(height)}+${x}+${y}`;
}

// =============================================================================
// Environment Setup
// =============================================================================

/**
 * Get environment variables to fix common display issues
 */
export function getDisplayFixEnv(display: DisplayInfo, options: LaunchOptions = {}): Record<string, string> {
	// Filter out undefined values from process.env
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (value !== undefined) {
			env[key] = value;
		}
	}

	// Force X11 backend if on Wayland (VSP/FLTK has issues with native Wayland)
	if (display.server === "wayland" || options.forceX11) {
		env.GDK_BACKEND = "x11";
		env.QT_QPA_PLATFORM = "xcb";
		env.FLTK_BACKEND = "x11"; // OpenVSP uses FLTK - this is the critical one
		// XWayland display
		env.DISPLAY = process.env.DISPLAY || ":0";
	}

	// Scale factor fixes for HiDPI
	// FLTK apps often look tiny on HiDPI without these fixes
	if (display.scaleFactor > 1 || options.scale) {
		const scale = options.scale || display.scaleFactor;

		// Disable toolkit scaling - let FLTK handle it natively
		env.GDK_SCALE = "1";
		env.GDK_DPI_SCALE = "1";
		env.QT_AUTO_SCREEN_SCALE_FACTOR = "0";
		env.QT_SCALE_FACTOR = "1";
	}

	// For large resolution displays without explicit scaling,
	// FLTK apps may still appear tiny. Check if we should hint larger sizes.
	if (display.resolution.width >= 2560 && display.scaleFactor === 1) {
		// Suggest a DPI that makes the UI more readable
		// 96 DPI is standard, 144 gives 1.5x scaling
		env.FLTK_SCALING_FACTOR = "1.25";
	}

	// Font fixes for various locales
	env.LC_ALL = env.LC_ALL || "C.UTF-8";

	// Mesa/OpenGL fixes for Arch Linux
	env.MESA_GL_VERSION_OVERRIDE = env.MESA_GL_VERSION_OVERRIDE || "4.5";

	// Apply any custom env vars
	if (options.env) {
		Object.assign(env, options.env);
	}

	return env;
}

// =============================================================================
// Window Management (wmctrl)
// =============================================================================

/**
 * A parsed WxH+X+Y window geometry (the format {@link calculateOptimalGeometry}
 * returns).
 */
export interface WindowGeometry {
	width: number;
	height: number;
	x: number;
	y: number;
}

/**
 * Parse a `WIDTHxHEIGHT+X+Y` geometry string into its parts. Pure — null when
 * the string isn't that shape.
 */
export function parseWindowGeometry(geometry: string): WindowGeometry | null {
	const m = /^(\d+)x(\d+)\+(-?\d+)\+(-?\d+)$/.exec(geometry.trim());
	if (!m) return null;
	return { width: +m[1], height: +m[2], x: +m[3], y: +m[4] };
}

/**
 * Build the `wmctrl -r <title> -e <tuple>` argument list for a window-resize.
 * The tuple is `gravity,x,y,w,h` — the old inline code emitted `w,h,x,y`, so
 * the window was resized to the intended position and moved to the intended
 * size (usually off-screen). Pure — the caller decides whether to spawn.
 * Returns null when the geometry can't be parsed.
 */
export function buildWmctrlResizeArgs(title: string, geometry: string): string[] | null {
	const g = parseWindowGeometry(geometry);
	if (!g) return null;
	return ["-r", title, "-e", `0,${g.x},${g.y},${g.width},${g.height}`];
}

// =============================================================================
// VSP Launcher
// =============================================================================

/**
 * Launch OpenVSP with display fixes applied
 */
export function launchVSPWithFixes(
	vspPath: string,
	args: string[] = [],
	options: LaunchOptions = {}
): ReturnType<typeof spawn> {
	const display = detectDisplay();

	// Calculate geometry if not specified
	let geometry = options.geometry;
	if (!geometry && display.scaleFactor > 1) {
		geometry = calculateOptimalGeometry(display);
	}

	// Get fixed environment
	const env = getDisplayFixEnv(display, options);

	// Build command arguments
	const finalArgs = [...args];

	// Some apps support --geometry
	if (geometry) {
		// Try to use window manager to position if available
		// VSP doesn't have a --geometry flag, so we'll use devilspie2 or wmctrl later
	}

	// Launch VSP
	const proc = spawn(vspPath, finalArgs, {
		detached: true,
		stdio: "ignore",
		env,
		cwd: options.cwd,
	});

	proc.unref();

	// If geometry specified, try to resize window after launch
	if (geometry) {
		setTimeout(() => {
			try {
				// Try wmctrl first
				const wmctrl = spawnSync("which", ["wmctrl"], { encoding: "utf-8" });
				if (wmctrl.status === 0) {
					// Give VSP time to create window
					setTimeout(() => {
						// wmctrl -r does case-insensitive substring matching. The
						// actual main window is "Vehicle Sketch Pad" (older builds:
						// "OpenVSP") — try both, the second is a harmless no-op.
						for (const title of ["Vehicle Sketch Pad", "OpenVSP"]) {
							const args = buildWmctrlResizeArgs(title, geometry);
							if (args) {
								spawnSync("wmctrl", args, { encoding: "utf-8" });
							}
						}
					}, 2000);
				}
			} catch {
				/* wmctrl window positioning is best-effort — VSP works without it */
			}
		}, 1000);
	}

	return proc;
}

/**
 * Create a shell script that launches VSP with fixes
 * Users can use this if the programmatic launch doesn't work
 */
export function generateLaunchScript(vspPath: string, options: LaunchOptions = {}): string {
	const display = detectDisplay();
	const env = getDisplayFixEnv(display, options);

	const envLines = Object.entries(env)
		.filter(([key]) => !key.startsWith("_") && key !== "PATH")
		.map(([key, value]) => `export ${key}="${value}"`)
		.join("\n");

	return `#!/bin/bash
# AeroTUI OpenVSP Launch Script
# Generated for: ${display.server} @ ${display.resolution.width}x${display.resolution.height} (scale: ${display.scaleFactor})

${envLines}

# Launch OpenVSP
"${vspPath}" "$@"
`;
}

/**
 * Install the launch script to ~/.local/bin/aerotui-vsp
 */
export function installLaunchScript(vspPath: string): string {
	const scriptPath = join(homedir(), ".local", "bin", "aerotui-vsp");
	const script = generateLaunchScript(vspPath);

	writeFileSync(scriptPath, script, { mode: 0o755 });

	return scriptPath;
}

// =============================================================================
// VSP Configuration
// =============================================================================

/**
 * Get VSP preferences file path
 */
export function getVSPPrefsPath(): string {
	return join(homedir(), ".vsprc");
}

/**
 * Read VSP preferences
 */
export function readVSPPrefs(): Record<string, string> {
	const prefsPath = getVSPPrefsPath();
	const prefs: Record<string, string> = {};

	if (existsSync(prefsPath)) {
		try {
			const content = readFileSync(prefsPath, "utf-8");
			for (const line of content.split("\n")) {
				const match = line.match(/^(\w+)\s*=\s*(.*)$/);
				if (match) {
					prefs[match[1]] = match[2].trim();
				}
			}
		} catch {
			/* VSP prefs file may be corrupted or locked — return empty prefs */
		}
	}

	return prefs;
}

/**
 * Update VSP preferences for better display
 */
export function updateVSPPrefs(updates: Record<string, string>): void {
	const prefs = readVSPPrefs();
	Object.assign(prefs, updates);

	const prefsPath = getVSPPrefsPath();
	const content = Object.entries(prefs)
		.map(([key, value]) => `${key} = ${value}`)
		.join("\n");

	writeFileSync(prefsPath, content + "\n");
}

/**
 * Apply recommended VSP settings for the current display
 */
export function applyRecommendedVSPSettings(): void {
	const display = detectDisplay();

	const settings: Record<string, string> = {};

	// Adjust font size for HiDPI
	if (display.scaleFactor > 1) {
		const fontSize = Math.round(12 * display.scaleFactor);
		settings.FontSize = String(fontSize);
	}

	// Set default window size
	const geometry = calculateOptimalGeometry(display);
	const [size] = geometry.split("+");
	const [width, height] = size.split("x");
	settings.ScreenWidth = width;
	settings.ScreenHeight = height;

	if (Object.keys(settings).length > 0) {
		updateVSPPrefs(settings);
	}
}

export default {
	detectDisplay,
	calculateOptimalGeometry,
	getDisplayFixEnv,
	launchVSPWithFixes,
	generateLaunchScript,
	installLaunchScript,
	applyRecommendedVSPSettings,
	parseWindowGeometry,
	buildWmctrlResizeArgs,
};
