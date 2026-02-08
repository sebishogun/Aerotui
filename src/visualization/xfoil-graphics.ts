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
import { join, resolve } from "node:path";
import { exportAirfoilDat } from "../core/airfoil";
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

	constructor(config: XfoilGraphicsConfig = {}) {
		this.instanceId = `xfoil_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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
		const locations = [
			"xfoil",
			"/usr/bin/xfoil",
			"/usr/local/bin/xfoil",
			"/opt/xfoil/bin/xfoil",
			`${process.env.HOME}/.local/bin/xfoil`,
		];

		for (const loc of locations) {
			if (existsSync(loc)) {
				return loc;
			}
		}

		// Try which command
		try {
			const result = Bun.spawnSync(["which", "xfoil"]);
			if (result.exitCode === 0) {
				return result.stdout.toString().trim();
			}
		} catch {
			// Continue
		}

		return "xfoil"; // Hope it's in PATH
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
				startupOutput += data.toString();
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
						// Ignore
					}
				}
				this.tempFiles = [];
			});

			this.process.on("error", (err) => {
				console.error("XFOIL process error:", err);
				this.process = null;
				this.isReady = false;
				resolve(false);
			});

			// Timeout
			setTimeout(() => {
				if (!this.isReady) {
					this.isReady = true; // Assume ready anyway
					resolve(true);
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
			// Write to temp file
			const tempFile = `/tmp/${this.instanceId}_airfoil.dat`;
			writeFileSync(tempFile, exportAirfoilDat(airfoil));
			this.tempFiles.push(tempFile);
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

		// Plot the polar - PPLO opens a submenu for polar plotting
		this.sendCommand("PPLO");
		await new Promise((resolve) => setTimeout(resolve, 100));

		// Select polar 1 
		this.sendCommand("1");
		await new Promise((resolve) => setTimeout(resolve, 300));

		// PPLO now shows CL vs CD by default.
		// User can switch views via AeroTUI keybindings:
		//   a → CL vs alpha (sends "A" to PPLO)
		//   m → CM vs alpha (sends "M" to PPLO)
		//   c → CL vs CD    (sends "1" to PPLO — reselects polar 1)
		// These keybindings are handled in App.tsx and forwarded
		// via getLastActiveGraphics().rawCommand()
	}

	/**
	 * Show specific polar plot type
	 * Call after plotPolar() to change what's displayed
	 */
	showPolarPlotType(plotType: "cl_cd" | "cl_alpha" | "cm_alpha"): void {
		// Robust re-entry: exit PPLO (if in it), re-enter, then send the view command.
		// "" in PPLO exits to OPER; "" in OPER is harmless (ignored).
		// This ensures we're always in the correct submenu state.
		switch (plotType) {
			case "cl_cd":
				this.sendCommand("");
				this.sendCommand("PPLO");
				this.sendCommand("1");
				break;
			case "cl_alpha":
				this.sendCommand("");
				this.sendCommand("PPLO");
				this.sendCommand("A");
				break;
			case "cm_alpha":
				this.sendCommand("");
				this.sendCommand("PPLO");
				this.sendCommand("M");
				break;
		}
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

		// Plot requested variable
		this.sendCommand(variable);

		// Exit VPLO
		this.sendCommand("");
	}

	/**
	 * Enter geometry design mode and display
	 * Window stays open until user closes it or calls close()
	 */
	async showGeometry(airfoil: Airfoil | string): Promise<void> {
		await this.loadAirfoil(airfoil);

		// GDES shows geometry with plot
		this.sendCommand("GDES");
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
				// Fall back to copy + delete (cross-filesystem)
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
	 * Zoom in on plot region
	 */
	zoom(): void {
		this.sendCommand("Z");
	}

	/**
	 * Unzoom (reset view)
	 */
	unzoom(): void {
		this.sendCommand("U");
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
				// stdin may already be closed — ignore
			}
			try {
				this.process.kill();
			} catch {
				// process may already be dead — ignore
			}
			this.process = null;
		}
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
const openWindows: Map<string, XfoilGraphics> = new Map();

/** Track the most recently created XFOIL graphics instance for keybinding forwarding */
let lastActiveGraphics: XfoilGraphics | null = null;

/**
 * Get the most recently opened XFOIL graphics instance.
 * Used by App.tsx to forward view-switching keybindings (a/m/c).
 */
export function getLastActiveGraphics(): XfoilGraphics | null {
	// Return lastActive only if it's still running
	if (lastActiveGraphics?.isRunning()) {
		return lastActiveGraphics;
	}
	// Fallback: find any running instance
	for (const instance of openWindows.values()) {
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
		return false;
	}
}

/**
 * Create a NEW XFOIL graphics instance (opens new window)
 * @throws Error if XFOIL is not installed
 */
export function createXfoilGraphics(): XfoilGraphics {
	if (!isXfoilInstalled()) {
		throw new Error(
			"XFOIL is not installed. Install it with: sudo apt install xfoil",
		);
	}
	const instance = new XfoilGraphics();
	const id = `window_${Date.now()}`;
	openWindows.set(id, instance);
	lastActiveGraphics = instance;
	return instance;
}

/**
 * Close all open XFOIL graphics windows
 */
export function closeAllXfoilGraphics(): void {
	for (const [, instance] of openWindows) {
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
		// Remove from tracking
		for (const [id, inst] of openWindows) {
			if (inst === instance) {
				openWindows.delete(id);
				break;
			}
		}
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
