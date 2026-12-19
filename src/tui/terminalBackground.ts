/**
 * Terminal Background Manager
 * 
 * Saves the original terminal background color on startup,
 * sets AeroTUI's background while running, and restores
 * the original on exit.
 */

import type { Writable } from "node:stream";

// AeroTUI's background color
export const AEROTUI_BG = "#0a0a1a";
export const AEROTUI_BG_RGB = { r: 10, g: 10, b: 26 };

// Store the original terminal background (if we can query it)
let originalBackground: string | null = null;
let isInitialized = false;

/**
 * Query the terminal's current background color using OSC 11
 * Note: This is async because we need to read the terminal's response
 * Many terminals support this, but not all.
 */
export async function queryTerminalBackground(): Promise<string | null> {
	return new Promise((resolve) => {
		// Set a timeout - if terminal doesn't respond, give up
		const timeout = setTimeout(() => {
			cleanup();
			resolve(null);
		}, 100);

		let response = "";
		
		const onData = (data: Buffer) => {
			response += data.toString();
			// Response format: \x1b]11;rgb:RRRR/GGGG/BBBB\x07 or similar
			// Some terminals use \x1b\\ instead of \x07
			if (response.includes("\x07") || response.includes("\x1b\\")) {
				cleanup();
				// Parse the response
				const match = response.match(/rgb:([0-9a-fA-F]+)\/([0-9a-fA-F]+)\/([0-9a-fA-F]+)/);
				if (match) {
					// Convert to #RRGGBB format (take first 2 chars of each component)
					const r = match[1].substring(0, 2).padStart(2, '0');
					const g = match[2].substring(0, 2).padStart(2, '0');
					const b = match[3].substring(0, 2).padStart(2, '0');
					resolve(`#${r}${g}${b}`);
				} else {
					resolve(null);
				}
			}
		};

		const cleanup = () => {
			clearTimeout(timeout);
			process.stdin.removeListener("data", onData);
			process.stdin.setRawMode?.(false);
		};

		// Some terminals need raw mode to respond
		try {
			process.stdin.setRawMode?.(true);
		} catch {
		/* terminal may not support raw mode (piped stdin, etc.) — query will time out */
		}
		
		process.stdin.on("data", onData);
		
		// Query background color with OSC 11
		process.stdout.write("\x1b]11;?\x07");
		
		// Also try the ST terminator version
		setTimeout(() => {
			if (!response) {
				process.stdout.write("\x1b]11;?\x1b\\");
			}
		}, 20);
	});
}

/**
 * Set the terminal's background color using OSC 11
 */
export function setTerminalBackground(color: string): void {
	// Convert #RRGGBB to rgb:RR/GG/BB format
	const hex = color.replace("#", "");
	const r = hex.substring(0, 2);
	const g = hex.substring(2, 4);
	const b = hex.substring(4, 6);
	process.stdout.write(`\x1b]11;rgb:${r}/${g}/${b}\x07`);
}

/**
 * Reset terminal background to default (OSC 111)
 */
export function resetTerminalBackground(): void {
	process.stdout.write("\x1b]111\x07");
}

/**
 * Restore the original terminal background color
 */
export function restoreOriginalBackground(): void {
	if (originalBackground) {
		setTerminalBackground(originalBackground);
	} else {
		// If we couldn't query the original, reset to terminal default
		resetTerminalBackground();
	}
}

/**
 * Initialize terminal background management
 * Call this once at AeroTUI startup
 */
export async function initTerminalBackground(): Promise<void> {
	if (isInitialized) return;
	isInitialized = true;
	
	// Try to query and save the original background
	// This may not work on all terminals, but we try
	try {
		originalBackground = await queryTerminalBackground();
	} catch {
		/* background query unsupported in this terminal — will reset to default on exit */
		originalBackground = null;
	}
	
	// Set AeroTUI's background
	setTerminalBackground(AEROTUI_BG);
}

/**
 * Initialize terminal background synchronously (simpler approach)
 * Sets AeroTUI's background without querying; omitted when `bgColor` is
 * undefined (e.g. `terminal-native` transparent theme).
 */
export function initTerminalBackgroundSync(bgColor: string | undefined = AEROTUI_BG): void {
	if (isInitialized) return;
	isInitialized = true;
	if (!bgColor) return;
	setTerminalBackground(bgColor);
}

/**
 * Sync the terminal's OSC 11 background to the active theme (or restore the
 * native terminal background when switching to `terminal-native`).
 * No-op outside an interactive TTY (headless tests / piped output).
 */
export function syncTerminalBackgroundForTheme(bgColor: string | undefined): void {
	if (!process.stdout.isTTY) return;
	if (bgColor) {
		setTerminalBackground(bgColor);
	} else {
		restoreOriginalBackground();
	}
}

/**
 * Cleanup terminal background on exit
 * Call this before exiting AeroTUI
 */
export function cleanupTerminalBackground(): void {
	resetTerminalBackground();
}

/** Best-effort final reset, including errors emitted after stdout.write returns. */
export async function restoreTerminalAfterShutdown(output: Writable = process.stdout): Promise<void> {
	if (output.destroyed || !output.writable) return;
	await new Promise<void>((resolve) => {
		let resolved = false;
		let finished = false;
		const resolveOnce = (): void => {
			if (resolved) return;
			resolved = true;
			clearTimeout(deadline);
			resolve();
		};
		const finish = (): void => {
			if (finished) return;
			finished = true;
			resolveOnce();
			setImmediate(() => {
				output.removeListener("error", finish);
				output.removeListener("close", finish);
			});
		};
		// An unresponsive terminal must not hold shutdown open. If a write remains
		// outstanding, keep its single error guard until it completes or closes.
		const deadline = setTimeout(resolveOnce, 250);
		output.once("error", finish);
		output.once("close", finish);
		try {
			output.write("\x1b]111\x07\x1b[0m\x1b[2J\x1b[3J\x1b[H\x1b[?25h", (error) => {
				// A failed callback can precede an asynchronous _destroy. Retain the
				// guard until its actual error/close event, even after shutdown resumes.
				if (error) resolveOnce();
				else finish();
			});
		} catch {
			finish();
		}
	});
}

/**
 * Get stored original background (for debugging)
 */
export function getOriginalBackground(): string | null {
	return originalBackground;
}
