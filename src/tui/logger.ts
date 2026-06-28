/**
 * TUI error log.
 *
 * OpenTUI owns the alternate screen and swallows `console.*`, so a bare
 * `console.error` in the TUI is invisible AND can corrupt the rendered frame.
 * Route diagnostics here instead: they're appended to ~/.aerotui/aerotui.log,
 * out of the render path, where they stay inspectable after the fact.
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LOG_DIR = join(homedir(), ".aerotui");
const LOG_FILE = join(LOG_DIR, "aerotui.log");

/** Append a timestamped error line. Best-effort — never throws from the log path. */
export function logError(context: string, err: unknown): void {
	try {
		mkdirSync(LOG_DIR, { recursive: true });
		const detail =
			err instanceof Error ? (err.stack ?? err.message) : String(err);
		appendFileSync(
			LOG_FILE,
			`[${new Date().toISOString()}] ${context}: ${detail}\n`,
		);
	} catch {
		/* logging must never break the app — drop it if the disk write fails */
	}
}

/** Path to the log file, for surfacing in `doctor` / help. */
export function logFilePath(): string {
	return LOG_FILE;
}
