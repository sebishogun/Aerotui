/**
 * Persistent XFOIL Session
 *
 * Keeps XFOIL process alive between calls for better performance.
 * Avoids startup overhead by reusing the same process.
 */

import { tmpdir } from "os";
import { join } from "path";
import { type Subprocess, spawn } from "bun";
import { exportAirfoilDat } from "../../core/airfoil";
import type { AeroResult, Airfoil, CpDistribution } from "../../core/types";

// =============================================================================
// Types
// =============================================================================

export interface PersistentSessionOptions {
	/** XFOIL binary path */
	xfoilPath?: string;
	/** Session timeout in ms (default: 60000) */
	timeout?: number;
	/** Max idle time before auto-close in ms (default: 30000) */
	maxIdleTime?: number;
}

export interface SessionAnalysisOptions {
	alpha: number;
	Re: number;
	Mach?: number;
	Ncrit?: number;
	maxIter?: number;
}

interface SessionState {
	loadedAirfoil: string | null;
	viscousMode: boolean;
	Re: number;
	Mach: number;
	Ncrit: number;
}

// =============================================================================
// Persistent XFOIL Session
// =============================================================================

export class PersistentXfoilSession {
	private process: Subprocess<"pipe", "pipe", "pipe"> | null = null;
	private state: SessionState;
	private options: Required<PersistentSessionOptions>;
	private lastActivity: number = Date.now();
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private tempDir: string;
	private responseBuffer = "";
	private pendingResolve: ((value: string) => void) | null = null;

	constructor(options: PersistentSessionOptions = {}) {
		this.options = {
			xfoilPath: options.xfoilPath || process.env.XFOIL_PATH || "xfoil",
			timeout: options.timeout || 60000,
			maxIdleTime: options.maxIdleTime || 30000,
		};
		this.state = {
			loadedAirfoil: null,
			viscousMode: false,
			Re: 0,
			Mach: 0,
			Ncrit: 9,
		};
		this.tempDir = tmpdir();
	}

	/**
	 * Start the XFOIL session
	 */
	async start(): Promise<void> {
		if (this.process) return;

		this.process = spawn([this.options.xfoilPath], {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});

		// Set up stdout reader
		this.setupOutputReader();

		// Wait for XFOIL to be ready
		await this.waitForPrompt();

		// Same headless guard as the batch wrapper's execute(): disable plotting
		// so a display-less host doesn't abort ("Cannot open display") the first
		// time a command draws.
		await this.sendCommand("PLOP");
		await this.sendCommand("G");
		await this.sendCommand("");

		// Reset idle timer
		this.resetIdleTimer();
	}

	/**
	 * Stop the XFOIL session
	 */
	async stop(): Promise<void> {
		if (!this.process) return;

		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}

		try {
			await this.sendCommand("QUIT");
		} catch {
			/* QUIT command may fail if process already exited — safe to ignore during shutdown */
		}

		this.process.kill();
		this.process = null;
		this.state.loadedAirfoil = null;
		this.state.viscousMode = false;
	}

	/**
	 * Check if session is active
	 */
	isActive(): boolean {
		return this.process !== null;
	}

	/**
	 * Load an airfoil (only if different from current)
	 */
	async loadAirfoil(airfoil: Airfoil): Promise<void> {
		await this.ensureStarted();

		// Skip if same airfoil already loaded
		if (this.state.loadedAirfoil === airfoil.name) {
			return;
		}

		// Write airfoil to temp file
		const airfoilFile = join(this.tempDir, `session_${Date.now()}.dat`);
		const datContent = exportAirfoilDat(airfoil);
		await Bun.write(airfoilFile, datContent);

		// Load in XFOIL
		await this.sendCommand(`LOAD ${airfoilFile}`);
		await this.sendCommand("PANE");

		this.state.loadedAirfoil = airfoil.name;
		this.state.viscousMode = false;

		// Cleanup temp file
		(await Bun.file(airfoilFile).exists()) &&
			(await Bun.$`rm ${airfoilFile}`.quiet());
	}

	/**
	 * Analyze at a single point (fast, reuses session)
	 */
	async analyzePoint(
		airfoil: Airfoil,
		options: SessionAnalysisOptions,
	): Promise<AeroResult> {
		await this.loadAirfoil(airfoil);

		const { alpha, Re, Mach = 0, Ncrit = 9, maxIter = 100 } = options;

		// Enter OPER mode
		await this.sendCommand("OPER");

		// Set viscous parameters if changed
		if (!this.state.viscousMode || this.state.Re !== Re) {
			await this.sendCommand(`VISC ${Re}`);
			this.state.viscousMode = true;
			this.state.Re = Re;
		}

		if (this.state.Mach !== Mach) {
			await this.sendCommand(`MACH ${Mach}`);
			this.state.Mach = Mach;
		}

		if (this.state.Ncrit !== Ncrit) {
			await this.sendCommand(`VPAR`);
			await this.sendCommand(`N ${Ncrit}`);
			await this.sendCommand("");
			this.state.Ncrit = Ncrit;
		}

		// Set iterations
		await this.sendCommand(`ITER ${maxIter}`);

		// Run analysis
		const output = await this.sendCommand(`ALFA ${alpha}`);

		// Exit OPER
		await this.sendCommand("");

		// Parse result
		return this.parseAlphaOutput(output, alpha);
	}

	/**
	 * Run a polar sweep (efficient with session reuse)
	 */
	async generatePolar(
		airfoil: Airfoil,
		alphaRange: { start: number; end: number; step: number },
		Re: number,
		options: { Mach?: number; Ncrit?: number; maxIter?: number } = {},
	): Promise<AeroResult[]> {
		await this.loadAirfoil(airfoil);

		const { Mach = 0, Ncrit = 9, maxIter = 100 } = options;
		const results: AeroResult[] = [];

		// Enter OPER mode
		await this.sendCommand("OPER");

		// Set viscous parameters
		await this.sendCommand(`VISC ${Re}`);
		this.state.viscousMode = true;
		this.state.Re = Re;

		await this.sendCommand(`MACH ${Mach}`);
		this.state.Mach = Mach;

		await this.sendCommand(`VPAR`);
		await this.sendCommand(`N ${Ncrit}`);
		await this.sendCommand("");
		this.state.Ncrit = Ncrit;

		await this.sendCommand(`ITER ${maxIter}`);

		// Initialize BL from easy angle
		await this.sendCommand("ALFA 0");

		// Write polar to temp file
		const polarFile = join(this.tempDir, `polar_${Date.now()}.txt`);
		await this.sendCommand(`PACC`);
		await this.sendCommand(polarFile);
		await this.sendCommand(""); // No dump file

		// Run alpha sequence
		await this.sendCommand(
			`ASEQ ${alphaRange.start} ${alphaRange.end} ${alphaRange.step}`,
		);

		// End accumulation
		await this.sendCommand("PACC");

		// Exit OPER
		await this.sendCommand("");

		// Parse polar file
		const polarContent = await Bun.file(polarFile).text();
		const points = this.parsePolarFile(polarContent);

		// Cleanup
		await Bun.$`rm -f ${polarFile}`.quiet();

		return points;
	}

	// ===========================================================================
	// Private Methods
	// ===========================================================================

	private async ensureStarted(): Promise<void> {
		if (!this.process) {
			await this.start();
		}
		this.resetIdleTimer();
	}

	private setupOutputReader(): void {
		if (!this.process?.stdout) return;

		const decoder = new TextDecoder();

		(async () => {
			const reader = this.process!.stdout.getReader();
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;

				const text = decoder.decode(value);
				this.responseBuffer += text;

				// Check if we have a complete response (prompt received)
				if (
					this.responseBuffer.includes("XFOIL") ||
					this.responseBuffer.includes(".OPER") ||
					this.responseBuffer.includes(".VPAR") ||
					this.responseBuffer.includes("c>")
				) {
					if (this.pendingResolve) {
						const response = this.responseBuffer;
						this.responseBuffer = "";
						this.pendingResolve(response);
						this.pendingResolve = null;
					}
				}
			}
		})();
	}

	private async sendCommand(command: string): Promise<string> {
		if (!this.process?.stdin) {
			throw new Error("XFOIL session not started");
		}

		// Send command (Bun's FileSink has write() directly)
		this.process.stdin.write(command + "\n");

		// Wait for response
		return this.waitForResponse();
	}

	private waitForResponse(): Promise<string> {
		return new Promise((resolve, reject) => {
			this.pendingResolve = resolve;

			// Timeout
			setTimeout(() => {
				if (this.pendingResolve === resolve) {
					this.pendingResolve = null;
					const response = this.responseBuffer;
					this.responseBuffer = "";
					resolve(response);
				}
			}, this.options.timeout);
		});
	}

	private async waitForPrompt(): Promise<void> {
		await this.waitForResponse();
	}

	private resetIdleTimer(): void {
		this.lastActivity = Date.now();

		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
		}

		this.idleTimer = setTimeout(() => {
			if (Date.now() - this.lastActivity >= this.options.maxIdleTime) {
				this.stop();
			}
		}, this.options.maxIdleTime);
	}

	private parseAlphaOutput(output: string, alpha: number): AeroResult {
		// Look for result line
		const lines = output.split("\n");
		let CL = 0,
			CD = 0,
			CM = 0,
			CDp = Number.NaN, // not parsed from the persistent session — honest "unknown"
			Top_Xtr = 0,
			Bot_Xtr = 0;
		let converged = false;

		for (const line of lines) {
			// XFOIL 6.99 splits the result over TWO lines ("a = … CL = …" then
			// "Cm = … CD = …"), so the old single-line "CL … CD" regex never matched.
			// Parse each field independently across lines.
			const clMatch = line.match(/CL\s*=\s*([\d.eE+-]+)/i);
			if (clMatch) {
				CL = Number.parseFloat(clMatch[1]);
				converged = true;
			}
			const cdMatch = line.match(/CD\s*=\s*([\d.eE+-]+)/i);
			if (cdMatch) CD = Number.parseFloat(cdMatch[1]);

			// Parse CM
			const cmMatch = line.match(/Cm\s*=\s*([\d.-]+)/i);
			if (cmMatch) {
				CM = Number.parseFloat(cmMatch[1]);
			}

			// Parse transition
			const xtrMatch = line.match(
				/Top\s+Xtr\s*=\s*([\d.]+).*Bot\s+Xtr\s*=\s*([\d.]+)/i,
			);
			if (xtrMatch) {
				Top_Xtr = Number.parseFloat(xtrMatch[1]);
				Bot_Xtr = Number.parseFloat(xtrMatch[2]);
			}
		}

		// Honour ONLY the outer viscous-solver failure "VISCAL: Convergence failed"
		// (as the batch parser does), NOT a bare "Convergence failed" — XFOIL prints
		// "MRCHDU/MRCHUE: Convergence failed" for transient BL-march retries that then
		// succeed, so matching those would false-flag a genuinely converged point.
		if (converged && /VISCAL:\s+Convergence failed/i.test(lines.join("\n"))) converged = false;

		return {
			alpha,
			CL,
			CD,
			CM,
			CDp,
			Top_Xtr,
			Bot_Xtr,
			source: "xfoil",
			converged,
		};
	}

	private parsePolarFile(content: string): AeroResult[] {
		const results: AeroResult[] = [];
		const lines = content.split("\n");

		// Skip header lines
		let dataStarted = false;
		for (const line of lines) {
			// Look for data start (line with "---")
			if (line.includes("---")) {
				dataStarted = true;
				continue;
			}

			if (!dataStarted) continue;

			const parts = line.trim().split(/\s+/);
			if (parts.length >= 7) {
				const alpha = Number.parseFloat(parts[0]);
				const CL = Number.parseFloat(parts[1]);
				const CD = Number.parseFloat(parts[2]);
				const CDp = Number.parseFloat(parts[3]);
				const CM = Number.parseFloat(parts[4]);
				const Top_Xtr = Number.parseFloat(parts[5]);
				const Bot_Xtr = Number.parseFloat(parts[6]);

				if (!isNaN(alpha) && !isNaN(CL) && !isNaN(CD)) {
					results.push({
						alpha,
						CL,
						CD,
						CDp,
						CM,
						Top_Xtr,
						Bot_Xtr,
						source: "xfoil",
						converged: true,
					});
				}
			}
		}

		return results;
	}
}

// =============================================================================
// Singleton Session Manager
// =============================================================================

let _session: PersistentXfoilSession | null = null;

/**
 * Get or create the persistent XFOIL session
 */
export function getPersistentSession(
	options?: PersistentSessionOptions,
): PersistentXfoilSession {
	if (!_session) {
		_session = new PersistentXfoilSession(options);
	}
	return _session;
}

/**
 * Close the persistent session
 */
export async function closePersistentSession(): Promise<void> {
	if (_session) {
		await _session.stop();
		_session = null;
	}
}

// =============================================================================
// Convenience Functions
// =============================================================================

/**
 * Quick single-point analysis using persistent session
 */
export async function analyzeWithPersistentSession(
	airfoil: Airfoil,
	alpha: number,
	Re: number,
	options: { Mach?: number; Ncrit?: number } = {},
): Promise<AeroResult> {
	const session = getPersistentSession();
	return session.analyzePoint(airfoil, { alpha, Re, ...options });
}

/**
 * Generate polar using persistent session
 */
export async function generatePolarWithPersistentSession(
	airfoil: Airfoil,
	alphaRange: { start: number; end: number; step: number },
	Re: number,
	options: { Mach?: number; Ncrit?: number } = {},
): Promise<AeroResult[]> {
	const session = getPersistentSession();
	return session.generatePolar(airfoil, alphaRange, Re, options);
}
