/**
 * Display/Window Fix Utilities for OpenVSP
 *
 * Handles resolution and window positioning issues on various platforms,
 * particularly for Arch Linux with different display servers and WMs.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { runCommandTreeArgv } from "../process-runner";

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
	/** Cancel pending display checks or launch preparation. */
	signal?: AbortSignal;
}

// =============================================================================
// Display Detection
// =============================================================================

/**
 * Detect current display environment
 */
function environmentDisplay(): DisplayInfo {
	const scale = Number(process.env.GDK_SCALE || process.env.QT_SCALE_FACTOR || 1);
	return {
		server: process.env.WAYLAND_DISPLAY ? "wayland" : process.env.DISPLAY ? "x11" : "unknown",
		resolution: { width: 1920, height: 1080 }, dpi: 96,
		scaleFactor: Number.isFinite(scale) && scale > 0 ? scale : 1,
		windowManager: (process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION)?.toLowerCase(),
	};
}

/** Bounded optional display inspection, called only for an explicit GUI action. */
export async function detectDisplay(options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<DisplayInfo> {
	const info = environmentDisplay();
	if (process.platform !== "linux" || info.server === "unknown" || options.signal?.aborted) return info;
	const timeout = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs! > 0 ? Math.min(options.timeoutMs!, 1200) : 1200;
	const result = await runCommandTreeArgv({
		args: ["xrandr", "--current"], stdin: "ignore", timeout,
		killGraceMs: 150, maxOutputBytes: 32 * 1024, signal: options.signal,
	});
	if (!result.success) return info;
	const match = result.stdout.match(/(?:primary\s+)?(\d+)x(\d+)\+[-]?\d+\+[-]?\d+/);
	if (match) {
		const width = Number(match[1]); const height = Number(match[2]);
		if (Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0) info.resolution = { width, height };
	}
	const dpi = Number(result.stdout.match(/DPI:\s*(\d+)/i)?.[1]);
	if (Number.isFinite(dpi) && dpi > 0) info.dpi = dpi;
	if (!process.env.GDK_SCALE && !process.env.QT_SCALE_FACTOR && info.dpi > 120) info.scaleFactor = Math.round(info.dpi / 96 * 10) / 10;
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
function displayOverrides(display: DisplayInfo, options: LaunchOptions = {}): Record<string, string> {
	const env: Record<string, string> = {};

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
	env.LC_ALL = process.env.LC_ALL || "C.UTF-8";

	// Mesa/OpenGL fixes for Arch Linux
	env.MESA_GL_VERSION_OVERRIDE = process.env.MESA_GL_VERSION_OVERRIDE || "4.5";

	// Apply any custom env vars
	if (options.env) {
		for (const [key, value] of Object.entries(options.env)) {
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || value.includes("\0")) throw new TypeError("Invalid launch environment entry");
			Object.defineProperty(env, key, { value, enumerable: true, configurable: true, writable: true });
		}
	}

	return env;
}

/** The launched child inherits the environment; generated scripts persist only overrides. */
export function getDisplayFixEnv(display: DisplayInfo, options: LaunchOptions = {}): Record<string, string> {
	return { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ...displayOverrides(display, options) };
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
/** Resize only windows reporting the newly launched process's PID. */
async function resizeLaunchedWindow(proc: ChildProcess, geometry: string, signal?: AbortSignal): Promise<void> {
	if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null || signal?.aborted) return;
	const windows = await runCommandTreeArgv({ args: ["wmctrl", "-lp"], stdin: "ignore", timeout: 800, killGraceMs: 150, maxOutputBytes: 32 * 1024, signal });
	if (!windows.success || proc.exitCode !== null || proc.signalCode !== null || signal?.aborted) return;
	for (const line of windows.stdout.split("\n")) {
		const match = /^(0x[0-9a-f]+)\s+\S+\s+(\d+)\s+/i.exec(line);
		if (!match || Number(match[2]) !== proc.pid) continue;
		const args = buildWmctrlResizeArgs(match[1]!, geometry);
		if (args && proc.exitCode === null && proc.signalCode === null) await runCommandTreeArgv({ args: ["wmctrl", "-i", ...args], stdin: "ignore", timeout: 800, killGraceMs: 150, maxOutputBytes: 4096, signal });
		return;
	}
}

export async function launchVSPWithFixes(
	vspPath: string,
	args: string[] = [],
	options: LaunchOptions = {},
): Promise<ChildProcess> {
	const display = await detectDisplay({ signal: options.signal });
	if (options.signal?.aborted) throw new Error("OpenVSP launch cancelled");
	const geometry = options.geometry ?? (display.scaleFactor > 1 ? calculateOptimalGeometry(display) : undefined);
	const proc = spawn(vspPath, args, { detached: true, stdio: "ignore", env: getDisplayFixEnv(display, options), cwd: options.cwd });
	await new Promise<void>((resolve, reject) => { proc.once("spawn", resolve); proc.once("error", reject); });
	proc.unref();
	if (geometry && parseWindowGeometry(geometry)) {
		const timer = setTimeout(() => { void resizeLaunchedWindow(proc, geometry, options.signal).catch(() => {}); }, 1500);
		timer.unref();
		proc.once("exit", () => clearTimeout(timer));
	}
	return proc;
}

/**
 * Create a shell script that launches VSP with fixes
 * Users can use this if the programmatic launch doesn't work
 */
function quoteShell(value: string): string {
	if (value.includes("\0")) throw new TypeError("A shell argument cannot contain NUL");
	return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Pure generation: inherit unrelated variables when the script is executed. */
export function generateLaunchScript(vspPath: string, options: LaunchOptions = {}): string {
	const overrides = displayOverrides(environmentDisplay(), options);
	// XWayland's display number can change between logins. Inherit the current
	// session at execution unless the caller explicitly selected a display.
	const inheritDisplay = "DISPLAY" in overrides && !Object.hasOwn(options.env ?? {}, "DISPLAY");
	if (inheritDisplay) delete overrides.DISPLAY;
	const exports = Object.entries(overrides).map(([key, value]) => `export ${key}=${quoteShell(value)}`).join("\n");
	const sessionDisplay = inheritDisplay ? 'export DISPLAY="${DISPLAY:-:0}"\n' : "";
	return `#!/bin/bash\n# AeroTUI OpenVSP launcher\n${exports}\n${sessionDisplay}exec ${quoteShell(vspPath)} "$@"\n`;
}

async function writePrivateFile(path: string, text: string, mode: number): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		const file = await open(temporary, "wx", mode);
		try { await file.writeFile(text); } finally { await file.close(); }
		await rename(temporary, path);
	} finally { await rm(temporary, { force: true }).catch(() => {}); }
}

/** Explicitly install a private launcher; never called by tab mounting. */
export async function installLaunchScript(vspPath: string): Promise<string> {
	const scriptPath = join(process.env.HOME || homedir(), ".local", "bin", "aerotui-vsp");
	await writePrivateFile(scriptPath, generateLaunchScript(vspPath), 0o700);
	return scriptPath;
}

// =============================================================================
// VSP Configuration
// =============================================================================

/**
 * Get VSP preferences file path
 */
export function getVSPPrefsPath(): string {
	return join(process.env.HOME || homedir(), ".vsprc");
}

/**
 * Read VSP preferences
 */
export async function readVSPPrefs(): Promise<Record<string, string>> {
	const prefs: Record<string, string> = {};
	const content = await readFile(getVSPPrefsPath(), "utf8").catch(() => "");
	for (const line of content.split("\n")) {
		const match = /^(\w+)\s*=\s*(.*)$/.exec(line);
		if (match) Object.defineProperty(prefs, match[1]!, { value: match[2]!.trim(), enumerable: true, configurable: true, writable: true });
	}
	return prefs;
}

/**
 * Update VSP preferences for better display
 */
export async function updateVSPPrefs(updates: Record<string, string>): Promise<void> {
	const prefs = await readVSPPrefs();
	Object.assign(prefs, updates);

	const prefsPath = getVSPPrefsPath();
	const content = Object.entries(prefs)
		.map(([key, value]) => `${key} = ${value}`)
		.join("\n");

	await writePrivateFile(prefsPath, content + "\n", 0o600);
}

/**
 * Apply recommended VSP settings for the current display
 */
export async function applyRecommendedVSPSettings(): Promise<void> {
	const display = await detectDisplay();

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
		await updateVSPPrefs(settings);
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
