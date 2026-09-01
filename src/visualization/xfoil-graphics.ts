/**
 * XFOIL Graphics Window Manager
 *
 * Spawns XFOIL with X11 graphics enabled for interactive visualization.
 * Supports multiple windows - each plot type opens a NEW XFOIL instance.
 *
 * Supports all XFOIL plotting commands:
 * - CPX: Cp vs x distribution
 * - PPLO: Polar plots
 * - BL: Boundary layer velocity profiles
 * - VPlo: BL variables (H, Dstar, Theta, Ue, Cf, etc.)
 */

import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { exportAirfoilDat } from "../core/airfoil";
import { findExecutable } from "../core/paths";
import type { Airfoil, Polar } from "../core/types";

// =============================================================================
// Types
// =============================================================================

export interface XfoilGraphicsConfig {
	/** Path to XFOIL binary */
	binary?: string;
	/** Keep window open after plot (default: true) */
	persistent?: boolean;
	/** Display environment (e.g., ":0") */
	display?: string;
}

export type PlotType =
	| "geometry" // Airfoil shape
	| "cp" // Cp vs x
	| "polar_cl_cd" // CL vs CD
	| "polar_cl_alpha" // CL vs alpha
	| "polar_cm_alpha" // CM vs alpha
	| "bl_profiles" // Boundary layer profiles
	| "bl_h" // Shape parameter H
	| "bl_ue" // Edge velocity
	| "bl_cf" // Skin friction
	| "bl_delta" // Displacement thickness
	| "bl_n" // Amplification ratio
	| "all"; // All available plots

/**
 * Plot types for showPlot() — maps to XFOIL OPER-level commands.
 * Each command clears the XFOIL graphics window and redraws.
 *
 * OPER-level:   CPX, CPV, PPLO, BL (overlay)
 * VPLO submenu: H, UE, CF, CD, N, DT, DB, CT, RT
 */
export type XfoilPlotType =
	| "cp"        // CPX  — Cp vs x at current alpha
	| "cpv"       // CPV  — Airfoil with pressure vectors
	| "polar"     // PPLO — Multi-panel polar (CL-CD, CL-alpha, CM-alpha, transition)
	| "bl"        // BL   — Boundary layer velocity profiles (overlays on Cp plot)
	| "bl_h"      // H    — Shape parameter Hk vs x
	| "bl_ue"     // UE   — Edge velocity Ue/Vinf vs x
	| "bl_cf"     // CF   — Skin friction coefficient vs x
	| "bl_cd"     // CD   — Dissipation coefficient vs x (NOT drag coefficient)
	| "bl_n"      // N    — Amplification ratio (e^n) vs x
	| "bl_dt"     // DT   — Top side displacement & momentum thickness vs x
	| "bl_db"     // DB   — Bottom side displacement & momentum thickness vs x
	| "bl_ct"     // CT   — Max shear stress coefficient vs x
	| "bl_rt";    // RT   — Re_theta vs x

/** Human-readable labels for each plot type */
export const XFOIL_PLOT_LABELS: Record<XfoilPlotType, string> = {
	cp: "Cp vs x",
	cpv: "Pressure vectors",
	polar: "Polar (multi-panel)",
	bl: "BL velocity profiles",
	bl_h: "Shape parameter H",
	bl_ue: "Edge velocity Ue",
	bl_cf: "Skin friction Cf",
	bl_cd: "Dissipation coeff CD'",
	bl_n: "Amplification ratio N",
	bl_dt: "Top Dstar/Theta",
	bl_db: "Bottom Dstar/Theta",
	bl_ct: "Max shear stress Ct",
	bl_rt: "Re_theta",
};

export interface PlotRequest {
	type: PlotType;
	airfoil: Airfoil | string;
	alpha?: number;
	Re?: number;
	Mach?: number;
	Ncrit?: number;
	polarData?: Polar;
}

// =============================================================================
// XFOIL Graphics Instance
// =============================================================================

export class XfoilGraphics {
	private config: Required<XfoilGraphicsConfig>;
	private process: ChildProcess | null = null;
	private isReady = false;
	private tempFiles: string[] = [];
	private instanceId: string;
	private closeNotified = false;
	private readonly onClosed?: () => void;
	/** Tracks which XFOIL menu we're currently in for correct command routing */
	private menuState: "top" | "oper" | "vplo" | "gdes" = "top";

	constructor(config: XfoilGraphicsConfig = {}, onClosed?: () => void) {
		this.instanceId = `xfoil_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
		this.onClosed = onClosed;
		this.config = {
			binary: config.binary || this.findXfoil(),
			persistent: config.persistent ?? true,
			display: config.display || process.env.DISPLAY || ":0",
		};
	}

	/**
	 * Find XFOIL binary
	 */
	private findXfoil(): string {
		const found = findExecutable("xfoil", {
			posix: [
				"/usr/bin/xfoil",
				"/usr/local/bin/xfoil",
				"/opt/xfoil/bin/xfoil",
				join(homedir(), ".local", "bin", "xfoil"),
			],
			win32: [
				"C:\\Program Files\\XFOIL\\xfoil.exe",
				"C:\\xfoil\\xfoil.exe",
				join(homedir(), "xfoil", "xfoil.exe"),
			],
		});
		return found ?? "xfoil"; // fall back to the bare PATH name
	}

	/**
	 * Start XFOIL process with graphics enabled
	 */
	async start(): Promise<boolean> {
		if (this.process) {
			return true; // Already running
		}

		return new Promise((resolve) => {
			// Set DISPLAY for X11
			const env = {
				...process.env,
				DISPLAY: this.config.display,
			};

			this.process = nodeSpawn(this.config.binary, [], {
				stdio: ["pipe", "pipe", "pipe"],
				env,
			});

			let startupOutput = "";

			this.process.stdout?.on("data", (data: Buffer) => {
				// Cap the buffer — this handler stays attached for the process's life, so
				// appending unbounded grew the string forever. The prompt is in the first chunk.
				if (startupOutput.length < 8192) startupOutput += data.toString();
				// XFOIL is ready when we see the prompt
				if (startupOutput.includes("XFOIL") || startupOutput.includes("c>")) {
					this.isReady = true;
					resolve(true);
				}
			});

			this.process.stderr?.on("data", (data: Buffer) => {
				// Suppress stderr noise
			});

			this.process.on("close", () => {
				this.process = null;
				this.isReady = false;
				// Clean up temp files
				for (const f of this.tempFiles) {
					try {
						unlinkSync(f);
					} catch {
						/* temp file cleanup on process close is best-effort */
					}
				}
				this.tempFiles = [];
				this.notifyClosed();
			});

			this.process.on("error", (err) => {
				console.error("XFOIL process error:", err);
				this.process = null;
				this.isReady = false;
				this.notifyClosed();
				resolve(false);
			});

			// Timeout
			setTimeout(() => {
				if (!this.isReady) {
					// Only assume ready if the child is STILL ALIVE. A process that already
					// exited (e.g. XFOIL couldn't open the X display) was previously reported
					// as ready, so commands silently dropped and the UI claimed "plot open"
					// with no window.
					const alive =
						this.process != null &&
						this.process.exitCode === null &&
						!this.process.killed;
					this.isReady = alive;
					resolve(alive);
				}
			}, 2000);
		});
	}

	/**
	 * Send command to XFOIL
	 */
	private sendCommand(cmd: string): void {
		if (!this.process?.stdin) {
			console.error("XFOIL not running");
			return;
		}
		this.process.stdin.write(`${cmd}\n`);
	}

	/**
	 * Load an airfoil into XFOIL
	 */
	async loadAirfoil(airfoil: Airfoil | string): Promise<void> {
		if (!this.process) {
			await this.start();
		}

		if (typeof airfoil === "string") {
			if (airfoil.match(/^naca\s*\d{4,5}$/i)) {
				this.sendCommand(airfoil.toUpperCase());
			} else {
				this.sendCommand(`LOAD ${airfoil}`);
			}
		} else {
			// Write to temp file (tmpdir, not hardcoded /tmp — Windows has none).
			// One path per instance: repeated LOADs overwrite instead of leaking a
			// new file each time (only the first registers it for cleanup).
			const tempFile = join(tmpdir(), `${this.instanceId}_airfoil.dat`);
			writeFileSync(tempFile, exportAirfoilDat(airfoil));
			if (!this.tempFiles.includes(tempFile)) this.tempFiles.push(tempFile);
			this.sendCommand(`LOAD ${tempFile}`);
		}

		// Always repanel for good graphics
		this.sendCommand("PANE");
	}

	/**
	 * Plot Cp distribution at given alpha
	 */
	async plotCp(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: { Mach?: number; Ncrit?: number } = {},
	): Promise<void> {
		await this.loadAirfoil(airfoil);

		// Enter OPER mode
		this.sendCommand("OPER");
		this.menuState = "oper";

		// Set viscous parameters
		this.sendCommand(`VISC ${Re}`);
		if (options.Mach != null) this.sendCommand(`MACH ${options.Mach}`);

		// Set transition
		if (options.Ncrit) {
			this.sendCommand("VPAR");
			this.sendCommand(`N ${options.Ncrit}`);
			this.sendCommand("");
		}

		// Run at alpha - this displays Cp vs x
		this.sendCommand(`ALFA ${alpha}`);

		// Explicitly plot Cp
		this.sendCommand("CPX");
	}

	/**
	 * Plot polar (runs sequence and plots)
	 * The graphics window stays open for user interaction
	 * Shows CL-alpha, CL-CD, and CM-alpha plots
	 */
	async plotPolar(
		airfoil: Airfoil | string,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		options: { Mach?: number; Ncrit?: number; showAllPlots?: boolean } = {},
	): Promise<void> {
		await this.loadAirfoil(airfoil);

		// Enter OPER mode
		this.sendCommand("OPER");
		this.menuState = "oper";
		this.sendCommand(`VISC ${Re}`);
		if (options.Mach != null) this.sendCommand(`MACH ${options.Mach}`);

		if (options.Ncrit) {
			this.sendCommand("VPAR");
			this.sendCommand(`N ${options.Ncrit}`);
			this.sendCommand("");
		}

		// Set iterations for better convergence
		this.sendCommand("ITER 100");

		// Enable polar accumulation
		this.sendCommand("PACC");
		this.sendCommand(""); // No save file
		this.sendCommand(""); // No dump file

		// Calculate expected time: ~100-200ms per alpha point
		const numPoints =
			Math.ceil((alphaRange.end - alphaRange.start) / alphaRange.step) + 1;
		const estimatedTime = Math.max(2000, numPoints * 150); // At least 2s, plus 150ms per point

		// Run alpha sequence
		this.sendCommand(
			`ASEQ ${alphaRange.start} ${alphaRange.end} ${alphaRange.step}`,
		);

		// Wait for ASEQ to complete - XFOIL needs time to compute each point
		await new Promise((resolve) => setTimeout(resolve, estimatedTime));

		// Disable polar accumulation
		this.sendCommand("PACC");

		// Small delay before plotting
		await new Promise((resolve) => setTimeout(resolve, 200));

		// Plot the polar — PPLO draws multi-panel plot (CL-CD, CL-alpha,
		// CM-alpha, transition) and returns to the OPER prompt.
		// PPLO is NOT a submenu — it takes polar indices as arguments.
		this.sendCommand("PPLO");
		await new Promise((resolve) => setTimeout(resolve, 300));
		// menuState stays "oper" — PPLO returns to OPER after drawing.

		// User can switch views with :xfoil <cp|bl|h|cf|n|...> commands.
		// Each command clears the window and redraws the requested plot.
	}

	/**
	 * Navigate XFOIL to the OPER menu from any state.
	 * Uses menuState tracker to send minimal commands.
	 */
	private async ensureOperMode(): Promise<void> {
		const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

		switch (this.menuState) {
			case "oper":
				// Already in OPER — nothing to do
				return;
			case "vplo":
				// VPLO → OPER: send empty line
				this.sendCommand("");
				await delay(50);
				this.menuState = "oper";
				return;
			case "gdes":
				// GDES → Top Level: send empty line
				this.sendCommand("");
				await delay(50);
				// Top Level → OPER
				this.sendCommand("OPER");
				await delay(50);
				this.menuState = "oper";
				return;
			case "top":
				// Top Level → OPER
				this.sendCommand("OPER");
				await delay(50);
				this.menuState = "oper";
				return;
		}
	}

	/**
	 * Switch the XFOIL graphics window to a different plot type.
	 *
	 * Each OPER-level command (CPX, PPLO, etc.) clears the graphics window
	 * and redraws from scratch. VPLO commands enter the BL variable submenu.
	 *
	 * Prerequisites:
	 * - A viscous solution must exist (from plotPolar/plotCp) for BL plots
	 * - A stored polar must exist (from plotPolar with PACC) for PPLO
	 *
	 * @param plotType - Which plot to display
	 */
	async showPlot(plotType: XfoilPlotType): Promise<void> {
		const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

		// VPLO commands need special handling (enter/exit submenu)
		const vploCommands: Record<string, string> = {
			bl_h: "H", bl_ue: "UE", bl_cf: "CF", bl_cd: "CD",
			bl_n: "N", bl_dt: "DT", bl_db: "DB", bl_ct: "CT", bl_rt: "RT",
		};

		if (plotType in vploCommands) {
			// Navigate to VPLO submenu
			if (this.menuState === "vplo") {
				// Already in VPLO — just send the variable command
				this.sendCommand(vploCommands[plotType]);
			} else {
				await this.ensureOperMode();
				this.sendCommand("VPLO");
				await delay(50);
				this.menuState = "vplo";
				this.sendCommand(vploCommands[plotType]);
			}
			return;
		}

		// OPER-level commands
		await this.ensureOperMode();

		switch (plotType) {
			case "cp":
				this.sendCommand("CPX");
				break;
			case "cpv":
				this.sendCommand("CPV");
				break;
			case "polar":
				this.sendCommand("PPLO");
				break;
			case "bl":
				// BL overlays velocity profiles onto the current Cp plot.
				// Show Cp first so there's something to overlay on.
				this.sendCommand("CPX");
				await delay(100);
				this.sendCommand("BL");
				break;
		}
	}

	/**
	 * Change the operating point alpha and redisplay.
	 * After this, CPX/BL/VPLO plots will reflect the new alpha.
	 * The polar (PPLO) is unaffected — it shows all accumulated points.
	 *
	 * @param alpha - New angle of attack in degrees
	 */
	async changeAlpha(alpha: number): Promise<void> {
		await this.ensureOperMode();
		this.sendCommand(`ALFA ${alpha}`);
		// ALFA auto-displays Cp vs x after computation
	}

	/**
	 * Plot boundary layer profiles at given locations
	 */
	async plotBoundaryLayer(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options: { Mach?: number; Ncrit?: number } = {},
	): Promise<void> {
		await this.loadAirfoil(airfoil);

		this.sendCommand("OPER");
		this.menuState = "oper";
		this.sendCommand(`VISC ${Re}`);
		if (options.Mach != null) this.sendCommand(`MACH ${options.Mach}`);

		if (options.Ncrit) {
			this.sendCommand("VPAR");
			this.sendCommand(`N ${options.Ncrit}`);
			this.sendCommand("");
		}

		this.sendCommand(`ALFA ${alpha}`);

		// Plot BL profiles
		this.sendCommand("BL");
	}

	/**
	 * Enter VPLO menu and plot BL variable
	 */
	async plotBLVariable(
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		variable: "H" | "DT" | "DB" | "UE" | "CF" | "CD" | "N" | "CT" | "RT",
		options: { Mach?: number; Ncrit?: number } = {},
	): Promise<void> {
		await this.loadAirfoil(airfoil);

		this.sendCommand("OPER");
		this.menuState = "oper";
		this.sendCommand(`VISC ${Re}`);
		if (options.Mach != null) this.sendCommand(`MACH ${options.Mach}`);

		if (options.Ncrit) {
			this.sendCommand("VPAR");
			this.sendCommand(`N ${options.Ncrit}`);
			this.sendCommand("");
		}

		this.sendCommand(`ALFA ${alpha}`);

		// Enter VPLO menu
		this.sendCommand("VPLO");
		this.menuState = "vplo";

		// Plot requested variable
		this.sendCommand(variable);

		// Exit VPLO back to OPER
		this.sendCommand("");
		this.menuState = "oper";
	}

	/**
	 * Enter geometry design mode and display
	 * Window stays open until user closes it or calls close()
	 */
	async showGeometry(airfoil: Airfoil | string): Promise<void> {
		await this.loadAirfoil(airfoil);

		// GDES shows geometry with plot
		this.sendCommand("GDES");
		this.menuState = "gdes";
		this.sendCommand("PLOT");

		// Stay in GDES mode - window remains open
		// User can interact with XFOIL window directly
		// Window closes when user presses 'q' in XFOIL or we call close()
	}

	/**
	 * Keep XFOIL window open and responsive
	 * Call this after any plot command to prevent XFOIL from exiting
	 */
	keepAlive(): void {
		// XFOIL stays alive as long as we don't send QUIT
		// The graphics window persists
	}

	/**
	 * Generate hardcopy (PostScript file)
	 * @param filename - Target filename for the PostScript output
	 */
	async saveHardcopy(filename = "plot.ps"): Promise<void> {
		this.sendCommand("HARD");

		// XFOIL writes to plot.ps in the current working directory
		const defaultFile = join(process.cwd(), "plot.ps");
		const targetFile = resolve(filename);

		// Wait for XFOIL to write the file (give it some time)
		await new Promise((resolve) => setTimeout(resolve, 500));

		// If user specified a different filename, rename/copy the file
		if (defaultFile !== targetFile && existsSync(defaultFile)) {
			try {
				// Try rename first (same filesystem)
				renameSync(defaultFile, targetFile);
			} catch {
				/* rename failed (likely cross-filesystem) — fall back to copy + delete */
				try {
					copyFileSync(defaultFile, targetFile);
					unlinkSync(defaultFile);
				} catch (copyErr) {
					console.error(`Failed to save hardcopy to ${filename}:`, copyErr);
				}
			}
		}
	}

	/**
	 * Zoom in on the plot region.
	 *
	 * NOTE: XFOIL's zoom is a GUI/cursor operation inside its X11 plot window — there is
	 * NO stdin text command for it ("Z"/"U" are not XFOIL commands; the top-level menu
	 * just ignores them). These are kept as documented no-ops; nothing calls them.
	 */
	zoom(): void {
		// no-op: XFOIL zoom is cursor-driven, not scriptable over stdin.
	}

	/** Unzoom (reset view). See zoom() — a no-op for the same reason. */
	unzoom(): void {
		// no-op: XFOIL zoom is cursor-driven, not scriptable over stdin.
	}

	/**
	 * Close XFOIL process.
	 * Sends QUIT command then immediately kills to avoid orphaned processes
	 * (the previous 500ms setTimeout was pre-empted by process.exit).
	 */
	close(): void {
		if (this.process) {
			try {
				this.sendCommand("QUIT");
			} catch {
				/* stdin may already be closed during shutdown — safe to ignore */
			}
			try {
				this.process.kill();
			} catch {
				/* process may already be dead during shutdown — safe to ignore */
			}
			this.process = null;
		}
		this.notifyClosed();
	}

	private notifyClosed(): void {
		if (this.closeNotified) return;
		this.closeNotified = true;
		this.onClosed?.();
	}

	/**
	 * Check if graphics window is running
	 */
	isRunning(): boolean {
		return this.process !== null;
	}

	/**
	 * Send raw command to XFOIL (for advanced users)
	 */
	rawCommand(cmd: string): void {
		this.sendCommand(cmd);
	}
}

// =============================================================================
// Multiple Window Management
// =============================================================================

/** Track all open XFOIL graphics windows */
const openWindows: Set<XfoilGraphics> = new Set();

/** Track the most recently created XFOIL graphics instance for keybinding forwarding */
let lastActiveGraphics: XfoilGraphics | null = null;

/**
 * Get the most recently opened XFOIL graphics instance.
 * Used by App.tsx and CommandMode.tsx for plot switching via showPlot().
 */
export function getLastActiveGraphics(): XfoilGraphics | null {
	// Return lastActive only if it's still running
	if (lastActiveGraphics?.isRunning()) {
		return lastActiveGraphics;
	}
	// Fallback: find any running instance
	for (const instance of openWindows) {
		if (instance.isRunning()) {
			return instance;
		}
	}
	return null;
}

/**
 * Check if XFOIL is installed and available
 */
export function isXfoilInstalled(): boolean {
	const locations = [
		"xfoil",
		"/usr/bin/xfoil",
		"/usr/local/bin/xfoil",
		"/opt/xfoil/bin/xfoil",
		`${process.env.HOME}/.local/bin/xfoil`,
	];

	for (const loc of locations) {
		if (existsSync(loc)) {
			return true;
		}
	}

	// Try which command
	try {
		const result = Bun.spawnSync(["which", "xfoil"]);
		return result.exitCode === 0;
	} catch {
		/* `which xfoil` command failed — treat as not installed */
		return false;
	}
}

/**
 * Create a NEW XFOIL graphics instance (opens new window)
 * @throws Error if XFOIL is not installed
 */
export function createXfoilGraphics(config: XfoilGraphicsConfig = {}): XfoilGraphics {
	if (!config.binary && !isXfoilInstalled()) {
		throw new Error(
			"XFOIL is not installed. Install it with: sudo apt install xfoil",
		);
	}
	let instance: XfoilGraphics;
	instance = new XfoilGraphics(config, () => {
		openWindows.delete(instance);
		if (lastActiveGraphics === instance) lastActiveGraphics = null;
	});
	openWindows.add(instance);
	lastActiveGraphics = instance;
	return instance;
}

/**
 * Close all open XFOIL graphics windows
 */
export function closeAllXfoilGraphics(): void {
	for (const instance of openWindows) {
		instance.close();
	}
	openWindows.clear();
	lastActiveGraphics = null;
}

/**
 * Close specific XFOIL graphics window
 */
export function closeXfoilGraphics(instance?: XfoilGraphics): void {
	if (instance) {
		instance.close();
	} else {
		// Close all
		closeAllXfoilGraphics();
	}
}

/**
 * Get count of open windows
 */
export function getOpenWindowCount(): number {
	return openWindows.size;
}

// =============================================================================
// Convenience functions - Each opens a NEW window
// =============================================================================

/**
 * Quick plot Cp distribution - opens NEW XFOIL window
 */
export async function showCpPlot(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options?: { Mach?: number; Ncrit?: number },
): Promise<XfoilGraphics> {
	const gfx = createXfoilGraphics();
	await gfx.plotCp(airfoil, alpha, Re, options);
	return gfx;
}

/**
 * Quick plot polar - opens NEW XFOIL window
 */
export async function showPolarPlot(
	airfoil: Airfoil | string,
	alphaRange: { start: number; end: number; step: number },
	Re: number,
	options?: { Mach?: number; Ncrit?: number; showAllPlots?: boolean },
): Promise<XfoilGraphics> {
	const gfx = createXfoilGraphics();
	await gfx.plotPolar(airfoil, alphaRange, Re, options);
	return gfx;
}

/**
 * Quick show geometry - opens NEW XFOIL window
 */
export async function showGeometry(airfoil: Airfoil | string): Promise<XfoilGraphics> {
	const gfx = createXfoilGraphics();
	await gfx.showGeometry(airfoil);
	return gfx;
}

/**
 * Quick plot BL profiles - opens NEW XFOIL window
 */
export async function showBLProfiles(
	airfoil: Airfoil | string,
	alpha: number,
	Re: number,
	options?: { Mach?: number; Ncrit?: number },
): Promise<XfoilGraphics> {
	const gfx = createXfoilGraphics();
	await gfx.plotBoundaryLayer(airfoil, alpha, Re, options);
	return gfx;
}

export default XfoilGraphics;
