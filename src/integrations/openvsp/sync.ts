/**
 * OpenVSP State Synchronization Service
 *
 * Provides real-time synchronization between OpenVSP and AeroTUI:
 * - File watching for .vsp3 model files
 * - Process detection for VSP GUI
 * - Event-based state updates
 */

import { watch, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import type { VSPModel } from "./types";
import { loadModel } from "./service";

// =============================================================================
// Types
// =============================================================================

export interface VSPSyncState {
	/** Whether VSP GUI is currently running */
	vspRunning: boolean;
	/** PID of VSP process if running */
	vspPid?: number;
	/** Currently loaded model path */
	currentModelPath?: string;
	/** Last modification time of current model */
	lastModified?: Date;
	/** Whether model has unsaved changes in TUI */
	tuiModified: boolean;
	/** Whether model was modified externally */
	externallyModified: boolean;
}

export interface SyncOptions {
	/** Directory to watch for .vsp3 files */
	watchDir?: string;
	/** Specific file to watch */
	watchFile?: string;
	/** Poll interval for process detection (ms) */
	pollInterval?: number;
	/** Auto-reload on external changes */
	autoReload?: boolean;
}

export type SyncEventType =
	| "vsp-started"
	| "vsp-stopped"
	| "model-changed"
	| "model-saved"
	| "external-change"
	| "sync-error";

export interface SyncEvent {
	type: SyncEventType;
	data?: unknown;
	timestamp: Date;
}

// =============================================================================
// VSP Process Detection
// =============================================================================

/**
 * Check if OpenVSP GUI is running
 */
export function isVSPRunning(): { running: boolean; pid?: number } {
	try {
		// Check for vsp process (main GUI)
		const pgrep = spawnSync("pgrep", ["-x", "vsp"], { encoding: "utf-8" });
		if (pgrep.status === 0 && pgrep.stdout.trim()) {
			const pids = pgrep.stdout.trim().split("\n").map(p => parseInt(p, 10));
			return { running: true, pid: pids[0] };
		}

		// Also check for OpenVSP (some installations use this name)
		const pgrepAlt = spawnSync("pgrep", ["-f", "OpenVSP"], { encoding: "utf-8" });
		if (pgrepAlt.status === 0 && pgrepAlt.stdout.trim()) {
			const pids = pgrepAlt.stdout.trim().split("\n").map(p => parseInt(p, 10));
			return { running: true, pid: pids[0] };
		}
	} catch {
		/* pgrep not available or process lookup failed — treat VSP as not running */
	}

	return { running: false };
}

/**
 * Get the current working file of VSP (if detectable)
 * Note: This is platform-specific and may not always work
 */
export function getVSPCurrentFile(pid: number): string | undefined {
	try {
		// Try to get the current working directory and find recently modified .vsp3 files
		const lsof = spawnSync("lsof", ["-p", String(pid)], { encoding: "utf-8" });
		if (lsof.status === 0) {
			const lines = lsof.stdout.split("\n");
			for (const line of lines) {
				if (line.includes(".vsp3")) {
					const parts = line.split(/\s+/);
					const pathIndex = parts.findIndex(p => p.includes(".vsp3"));
					if (pathIndex >= 0) {
						return parts[pathIndex];
					}
				}
			}
		}
	} catch {
		/* lsof not available or failed — cannot determine VSP current file */
	}

	return undefined;
}

// =============================================================================
// Sync Service Class
// =============================================================================

export class VSPSyncService extends EventEmitter {
	private state: VSPSyncState;
	private watchHandles: Map<string, ReturnType<typeof watch>> = new Map();
	private pollTimer?: ReturnType<typeof setInterval>;
	private options: Required<SyncOptions>;
	// mtime of the app's own last save, so the watcher doesn't report it as an EXTERNAL
	// change (saving from the TUI bumps the file mtime just like an outside edit would).
	private ownWriteMtimeMs = 0;

	constructor(options: SyncOptions = {}) {
		super();

		this.options = {
			watchDir: options.watchDir || process.cwd(),
			watchFile: options.watchFile || "",
			pollInterval: options.pollInterval || 2000,
			autoReload: options.autoReload ?? true,
		};

		this.state = {
			vspRunning: false,
			tuiModified: false,
			externallyModified: false,
		};
	}

	/**
	 * Get current sync state
	 */
	getState(): VSPSyncState {
		return { ...this.state };
	}

	/**
	 * Start synchronization monitoring
	 */
	start(): void {
		// Initial state check
		this.checkVSPProcess();

		// Start polling for VSP process
		this.pollTimer = setInterval(() => {
			this.checkVSPProcess();
		}, this.options.pollInterval);

		// Watch specific file if provided
		if (this.options.watchFile && existsSync(this.options.watchFile)) {
			this.watchFile(this.options.watchFile);
		}
	}

	/**
	 * Stop synchronization monitoring
	 */
	stop(): void {
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = undefined;
		}

		for (const [path, handle] of this.watchHandles) {
			handle.close();
			this.watchHandles.delete(path);
		}
	}

	/**
	 * Watch a specific .vsp3 file for changes
	 */
	watchFile(filePath: string): void {
		if (this.watchHandles.has(filePath)) {
			return; // Already watching
		}

		if (!existsSync(filePath)) {
			return;
		}

		const stat = statSync(filePath);
		let lastMtime = stat.mtimeMs;

		const handle = watch(filePath, { persistent: false }, (eventType) => {
			if (eventType === "change") {
				try {
					const newStat = statSync(filePath);
					if (newStat.mtimeMs !== lastMtime) {
						lastMtime = newStat.mtimeMs;
						// Skip the app's OWN save — only outside edits are "external".
						if (newStat.mtimeMs === this.ownWriteMtimeMs) return;
						this.handleExternalChange(filePath);
					}
			} catch {
					/* watched file may have been deleted between change event and stat — non-fatal */
				}
			}
		});

		this.watchHandles.set(filePath, handle);
		this.state.currentModelPath = filePath;
		this.state.lastModified = stat.mtime;
	}

	/**
	 * Stop watching a file
	 */
	unwatchFile(filePath: string): void {
		const handle = this.watchHandles.get(filePath);
		if (handle) {
			handle.close();
			this.watchHandles.delete(filePath);
		}

		if (this.state.currentModelPath === filePath) {
			this.state.currentModelPath = undefined;
			this.state.lastModified = undefined;
		}
	}

	/**
	 * Mark that TUI has local changes
	 */
	markModified(): void {
		this.state.tuiModified = true;
	}

	/**
	 * Mark that TUI changes have been saved
	 */
	markSaved(): void {
		this.state.tuiModified = false;
		this.state.externallyModified = false;

		if (this.state.currentModelPath) {
			try {
				const stat = statSync(this.state.currentModelPath);
				this.state.lastModified = stat.mtime;
				// Record this mtime as our own so the file-watcher doesn't re-report it.
				this.ownWriteMtimeMs = stat.mtimeMs;
		} catch {
				/* file may not exist yet after markSaved — lastModified stays unchanged */
			}
		}

		this.emitEvent("model-saved");
	}

	/**
	 * Reload model from file
	 */
	async reloadModel(): Promise<VSPModel | null> {
		if (!this.state.currentModelPath) {
			return null;
		}

		try {
			const result = await loadModel(this.state.currentModelPath);
			if (result.success && result.data) {
				this.state.externallyModified = false;
				this.emitEvent("model-changed", result.data);
				return result.data;
			}
		} catch (error) {
			this.emitEvent("sync-error", { error, path: this.state.currentModelPath });
		}

		return null;
	}

	/**
	 * Check and update VSP process state
	 */
	private checkVSPProcess(): void {
		const { running, pid } = isVSPRunning();
		const wasRunning = this.state.vspRunning;

		this.state.vspRunning = running;
		this.state.vspPid = pid;

		if (running && !wasRunning) {
			this.emitEvent("vsp-started", { pid });

			// Try to detect what file VSP has open
			if (pid) {
				const currentFile = getVSPCurrentFile(pid);
				if (currentFile && currentFile !== this.state.currentModelPath) {
					this.watchFile(currentFile);
				}
			}
		} else if (!running && wasRunning) {
			this.emitEvent("vsp-stopped");
		}
	}

	/**
	 * Handle external file change
	 */
	private handleExternalChange(filePath: string): void {
		this.state.externallyModified = true;

		try {
			const stat = statSync(filePath);
			this.state.lastModified = stat.mtime;
	} catch {
			/* file may be temporarily locked during external save — proceed with stale mtime */
		}

		this.emitEvent("external-change", { path: filePath });

		// Auto-reload if enabled and no local changes
		if (this.options.autoReload && !this.state.tuiModified) {
			this.reloadModel();
		}
	}

	/**
	 * Emit a sync event
	 */
	private emitEvent(type: SyncEventType, data?: unknown): void {
		const event: SyncEvent = {
			type,
			data,
			timestamp: new Date(),
		};
		this.emit("sync", event);
		this.emit(type, data);
	}
}

// =============================================================================
// Convenience Functions
// =============================================================================

/**
 * Create a sync service for a specific model file
 */
export function createModelSync(modelPath: string, options: Partial<SyncOptions> = {}): VSPSyncService {
	const sync = new VSPSyncService({
		...options,
		watchFile: modelPath,
	});
	sync.start();
	return sync;
}

/**
 * One-shot check of VSP and model state
 */
export async function checkSyncState(modelPath?: string): Promise<VSPSyncState> {
	const { running, pid } = isVSPRunning();

	const state: VSPSyncState = {
		vspRunning: running,
		vspPid: pid,
		tuiModified: false,
		externallyModified: false,
	};

	if (modelPath && existsSync(modelPath)) {
		const stat = statSync(modelPath);
		state.currentModelPath = modelPath;
		state.lastModified = stat.mtime;
	}

	return state;
}

export default VSPSyncService;
