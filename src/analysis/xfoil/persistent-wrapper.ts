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
import { hasExplicitViscousFailure, parseLegacyTransition, parseSideTransition } from "./parsers";
import { findScientificExecutable, scientificExecutableIdentity } from "../../integrations/scientific-executable";
import { killProcessTree } from "../../integrations/process-runner";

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
	/**
	 * Quiet period after response data before the pending command completes
	 * (default: 50). XFOIL delivers each command's response as a flush (its
	 * runtime flushes stdout before the next stdin read), so a short quiet
	 * window after the last chunk is a reliable completion signal — unlike
	 * prompt position, which XFOIL prints BEFORE trailing output on LOAD/NACA
	 * responses.
	 */
	settleMs?: number;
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

/** How a pending command's response completion is decided. */
type CompletionPolicy = "prompt" | "quiet";

export class PersistentXfoilSession {
	private process: Subprocess<"pipe", "pipe", "pipe"> | null = null;
	private executableIdentity: string | null = null;
	private starting: { controller: AbortController; promise: Promise<void> } | null = null;
	private closing: Promise<void> | null = null;
	private state: SessionState;
	private options: Required<PersistentSessionOptions>;
	private lastActivity: number = Date.now();
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private tempDir: string;
	private responseBuffer = "";
	private pendingResolve: ((value: string) => void) | null = null;
	private pendingPolicy: CompletionPolicy = "quiet";
	private pendingTimer: ReturnType<typeof setTimeout> | null = null;
	private settleTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(options: PersistentSessionOptions = {}) {
		this.options = {
			xfoilPath: options.xfoilPath || "",
			timeout: options.timeout || 60000,
			maxIdleTime: options.maxIdleTime || 30000,
			settleMs: options.settleMs || 50,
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
		if (this.starting) return this.starting.promise;
		const controller = new AbortController();
		const promise = this.startOwned(controller.signal);
		const starting = { controller, promise };
		this.starting = starting;
		try { await promise; }
		finally { if (this.starting === starting) this.starting = null; }
	}

	private async startOwned(signal: AbortSignal): Promise<void> {
		const checkCancelled = (): void => {
			if (signal.aborted) throw new Error("XFOIL session start cancelled");
		};
		await this.closing;
		checkCancelled();
		const selected = await findScientificExecutable("xfoil", signal, this.options.xfoilPath || undefined);
		checkCancelled();
		if (selected.state !== "found") throw new Error(selected.reason);
		const identity = await scientificExecutableIdentity(selected.path);
		checkCancelled();
		if (!identity) throw new Error("XFOIL setup changed or executable could not be inspected");
		if (this.process && this.executableIdentity === identity) return;
		await this.closeProcess();
		checkCancelled();

		const owner = spawn([selected.path], {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			detached: process.platform !== "win32",
			env: { ...process.env, DISPLAY: undefined, WAYLAND_DISPLAY: undefined, GFORTRAN_UNBUFFERED_ALL: "1" },
		});
		this.process = owner;
		this.executableIdentity = identity;

		// A fresh process starts in inviscid OPER mode — the in-memory state
		// must match (stop()/restart resets here, not in loadAirfoil: the real
		// mode survives reloads).
		this.state.viscousMode = false;
		this.state.Re = 0;
		this.state.Mach = 0;
		this.state.Ncrit = 9;

		// Set up stdout reader
		this.setupOutputReader();

		try {
			await this.waitForPrompt();
			checkCancelled();
			// Disable plotting before any command can try to open a display.
			for (const command of ["PLOP", "G", ""]) {
				await this.sendCommand(command);
				checkCancelled();
			}
			this.resetIdleTimer();
		} catch (error) {
			if (this.process === owner) await this.closeProcess();
			throw error;
		}
	}

	/**
	 * Stop the XFOIL session
	 */
	async stop(): Promise<void> {
		const starting = this.starting;
		starting?.controller.abort();
		await this.closeProcess();
		// Selection may still be awaiting filesystem or PATH inspection. Its
		// cancellation guard prevents it from publishing a process after stop.
		await starting?.promise.catch(() => {});
	}

	private async closeProcess(): Promise<void> {
		if (this.closing) return this.closing;
		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
		const owner = this.process;
		this.process = null;
		// Never send a shutdown command over a pending startup/analysis response:
		// it would replace that response's resolver and leave its caller hanging.
		this.finishPending();
		this.executableIdentity = null;
		this.state.loadedAirfoil = null;
		this.state.viscousMode = false;
		if (!owner) return;
		const closing = (async () => {
			await killProcessTree(owner.pid, { graceMs: 100 });
			await owner.exited;
		})();
		this.closing = closing;
		try { await closing; }
		finally { if (this.closing === closing) this.closing = null; }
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
		// NOTE: the viscous mode deliberately is NOT reset here — real XFOIL's
		// viscous/inviscid flag persists across airfoil reloads (verified
		// against /usr/bin/xfoil: exit OPER → NACA/PANE → OPER still prompts
		// ".OPERv"). Resetting would make the next ensureViscous issue
		// "VISC <Re>" into a still-viscous session and TOGGLE it inviscid.

		// Cleanup temp file
		(await Bun.file(airfoilFile).exists()) &&
			(await Bun.$`rm ${airfoilFile}`.quiet());
	}

	/**
	 * Ensure the OPER session is in viscous mode with the given Re.
	 *
	 * Real XFOIL's `VISC` command is a TOGGLE (verified against
	 * /usr/bin/xfoil): issued from inviscid mode it enters viscous mode and
	 * stores Re; issued WHILE already viscous it LEAVES viscous mode (the Re
	 * argument is ignored) and the ALFA that follows runs inviscid. The mode
	 * persists across OPER exit/re-entry and airfoil reloads. So:
	 *   - already viscous, same Re      -> nothing
	 *   - already viscous, different Re -> bare `VISC` (leave), `VISC <Re>`
	 *   - inviscid                      -> `VISC <Re>` (enter)
	 * In-memory state is updated only after each command completes.
	 */
	private async ensureViscous(Re: number): Promise<void> {
		if (this.state.viscousMode && this.state.Re === Re) return;
		if (this.state.viscousMode) {
			await this.sendCommand("VISC");
			this.state.viscousMode = false;
		}
		await this.sendCommand(`VISC ${Re}`);
		this.state.viscousMode = true;
		this.state.Re = Re;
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

		// Ensure viscous mode at the requested Re (VISC is a toggle in XFOIL —
		// see ensureViscous).
		await this.ensureViscous(Re);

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

		// Ensure viscous mode at the requested Re (VISC is a toggle in XFOIL —
		// see ensureViscous).
		await this.ensureViscous(Re);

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
		await this.start();
		this.resetIdleTimer();
	}

	private setupOutputReader(): void {
		if (!this.process?.stdout) return;
		const owner = this.process;

		const decoder = new TextDecoder();

		(async () => {
			const reader = owner.stdout.getReader();
			while (true) {
				const { value, done } = await reader.read();
				if (owner !== this.process) break;
				if (done) {
					// stdout closed (QUIT, process death): nothing more can arrive —
					// resolve the pending command NOW with what we have. The old
					// code broke out here without resolving, so every EOF-terminated
					// command (shutdown!) sat out the full session timeout.
					this.finishPending();
					break;
				}

				this.responseBuffer += decoder.decode(value);

				if (!this.pendingResolve) {
					// No command is waiting for this data: it is stale residue of a
					// response that already completed (settle fired, prompt, timeout,
					// EOF). Drop it so it can't leak into the NEXT command's response.
					this.responseBuffer = "";
					continue;
				}

				if (this.pendingPolicy === "prompt") {
					// PARSED solver responses resolve only on a terminal prompt at
					// the END of the buffer — never on quiet time: a slow solver can
					// legitimately sit silent longer than settleMs between Newton
					// iterations, and quiet-time completion would return a stale
					// prefix. No settle timer is ever armed for these.
					if (this.responseBuffer.trimEnd().endsWith("c>")) {
						this.finishPending();
					}
				} else {
					// Setup/question commands (LOAD/NACA/PANE stats, PACC filename
					// prompts, menu navigation) have UNPARSED output and some have
					// NO terminal prompt — completion is a bounded quiet period
					// after the last chunk.
					this.armSettle();
				}
			}
		})();
	}

	/**
	 * Completion policy per command, derived from the actual call graph: the
	 * ONLY response the exported persistent API parses is the single-point
	 * solver result — analyzePoint → parseAlphaOutput on its ALFA response
	 * (generatePolar results come from the polar FILE, not the command
	 * responses; loadAirfoil/setup responses are never parsed). Parsed
	 * responses get "prompt"; every setup/navigation/file-I/O command with
	 * unparsed output gets "quiet" — its output is discarded, so a stale
	 * truncation is harmless, and some of them (LOAD/NACA/PANE stats, PACC
	 * questions) never end with a prompt.
	 */
	private completionPolicy(command: string): CompletionPolicy {
		return /^ALFA\b/.test(command) ? "prompt" : "quiet";
	}

	/** (Re)start the quiet-period completion timer for the pending command. */
	private armSettle(): void {
		if (this.settleTimer) clearTimeout(this.settleTimer);
		this.settleTimer = setTimeout(() => {
			this.settleTimer = null;
			this.finishPending();
		}, this.options.settleMs);
	}

	/** Resolve the pending command exactly once with everything accumulated. */
	private finishPending(): void {
		const resolve = this.pendingResolve;
		if (!resolve) return;
		this.pendingResolve = null;
		this.pendingPolicy = "quiet";
		if (this.pendingTimer) {
			clearTimeout(this.pendingTimer);
			this.pendingTimer = null;
		}
		if (this.settleTimer) {
			clearTimeout(this.settleTimer);
			this.settleTimer = null;
		}
		const response = this.responseBuffer;
		this.responseBuffer = "";
		resolve(response);
	}

	private async sendCommand(command: string): Promise<string> {
		if (!this.process?.stdin) {
			throw new Error("XFOIL session not started");
		}

		// Send command (Bun's FileSink has write() directly)
		this.process.stdin.write(command + "\n");

		// Wait for response
		return this.waitForResponse(this.completionPolicy(command));
	}

	private waitForResponse(policy: CompletionPolicy): Promise<string> {
		return new Promise((resolve) => {
			this.pendingResolve = resolve;
			this.pendingPolicy = policy;

			// Outer bound: the reader resolves via the settle timer (quiet
			// policy), the terminal prompt (prompt policy), or EOF; this timer
			// only fires when a silent process never produces data.
			this.pendingTimer = setTimeout(() => {
				if (this.pendingResolve === resolve) {
					this.pendingResolve = null;
					this.pendingPolicy = "quiet";
					this.pendingTimer = null;
					if (this.settleTimer) {
						clearTimeout(this.settleTimer);
						this.settleTimer = null;
					}
					const response = this.responseBuffer;
					this.responseBuffer = "";
					resolve(response);
				}
			}, this.options.timeout);
		});
	}

	private async waitForPrompt(): Promise<void> {
		// Startup handshake — the banner is not parsed; quiet completion
		// covers both a prompt-terminated banner and one that is not.
		await this.waitForResponse("quiet");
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
		let CL = Number.NaN,
			CD = Number.NaN,
			CM = Number.NaN,
			CDp = Number.NaN, // not parsed from the persistent session — honest "unknown"
			Top_Xtr = Number.NaN,
			Bot_Xtr = Number.NaN;

		for (const line of lines) {
			// XFOIL 6.99 splits the result over TWO lines ("a = … CL = …" then
			// "Cm = … CD = …"), so the old single-line "CL … CD" regex never matched.
			// Parse each field independently across lines.
			const clMatch = line.match(/CL\s*=\s*([\d.eE+-]+)/i);
			if (clMatch) CL = Number.parseFloat(clMatch[1]);
			const cdMatch = line.match(/CD\s*=\s*([\d.eE+-]+)/i);
			if (cdMatch) CD = Number.parseFloat(cdMatch[1]);

			// Parse CM
			const cmMatch = line.match(/Cm\s*=\s*([\d.-]+)/i);
			if (cmMatch) CM = Number.parseFloat(cmMatch[1]);
		}

		// Transition points — the same shared extractors as the batch parser,
		// so the two cannot drift: the current XFOIL 6.99 "Side 1/Side 2 …
		// transition at x/c = …" lines win; the legacy pre-6.99 line
		// ("Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)") is the fallback.
		const side = parseSideTransition(output);
		const legacy = parseLegacyTransition(output);
		Top_Xtr = Number.isFinite(side.Top_Xtr) ? side.Top_Xtr : legacy.Top_Xtr;
		Bot_Xtr = Number.isFinite(side.Bot_Xtr) ? side.Bot_Xtr : legacy.Bot_Xtr;

		// Converged = a COMPLETE finite viscous result with no explicit solver
		// failure — identical semantics to the batch parser (parsers.ts). The
		// failure check honours ONLY the outer "VISCAL: Convergence failed", NOT
		// a bare "Convergence failed": XFOIL prints "MRCHDU/MRCHUE: Convergence
		// failed" for transient BL-march retries that then succeed, so matching
		// those would false-flag a genuinely converged point.
		const converged =
			Number.isFinite(CL) &&
			Number.isFinite(CD) &&
			!hasExplicitViscousFailure(output);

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
