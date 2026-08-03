/**
 * TUI error log.
 *
 * OpenTUI owns the alternate screen and swallows `console.*`, so a bare
 * `console.error` in the TUI is invisible AND can corrupt the rendered frame.
 * Route diagnostics here instead: they're appended to ~/.aerotui/aerotui.log,
 * out of the render path, where they stay inspectable after the fact.
 */

import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "../core/paths";

/** Rotate the log once it passes this size (bytes) so it can't grow unbounded. */
const MAX_LOG_BYTES = 5_000_000;

// getDataDir honors AEROTUI_HOME — hardcoding homedir() here sent isolated
// e2e runs' (and unit tests') errors into the user's real log.
const LOG_DIR = getDataDir();
const LOG_FILE = join(LOG_DIR, "aerotui.log");

/** Append a timestamped error line. Best-effort — never throws from the log path. */
export function logError(context: string, err: unknown): void {
	try {
		mkdirSync(LOG_DIR, { recursive: true });
		// Rotate when the log gets large (keep one previous generation) — it's one
		// appendFileSync per error and otherwise grew without bound.
		try {
			if (statSync(LOG_FILE).size > MAX_LOG_BYTES) {
				renameSync(LOG_FILE, `${LOG_FILE}.1`);
			}
		} catch {
			/* no existing log yet, or rename raced — fine, just append */
		}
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
