/**
 * Central, cross-platform path helpers.
 *
 * Everything that writes to disk should go through here so behaviour is
 * consistent and works the same on Linux, macOS and Windows (uses the OS home
 * directory and path.join — never hard-coded "/" or "~"). Locations are
 * overridable via environment variables so users can point AeroTUI at whatever
 * folder they like.
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Root data/config directory for AeroTUI. Defaults to `<home>/.aerotui`
 * (e.g. `C:\Users\me\.aerotui` on Windows). Override with `AEROTUI_HOME`.
 */
export function getDataDir(): string {
	return process.env.AEROTUI_HOME || join(homedir(), ".aerotui");
}

/** Create a directory (recursively) if it doesn't exist; best-effort. */
export function ensureDir(dir: string): string {
	if (!existsSync(dir)) {
		try {
			mkdirSync(dir, { recursive: true });
		} catch {
			/* surfaced when the subsequent write fails */
		}
	}
	return dir;
}

/**
 * Where exported files (.dat, .csv, polars, JSON) are written from the TUI.
 * Defaults to `<data dir>/exports`; override with `AEROTUI_OUTPUT_DIR` to send
 * them anywhere (e.g. your Documents folder). The directory is created if
 * missing and the resolved absolute path is returned so the UI can show it.
 */
export function getExportDir(): string {
	const dir = process.env.AEROTUI_OUTPUT_DIR || join(getDataDir(), "exports");
	return ensureDir(dir);
}

/**
 * Default vault (polar storage) directory: `<data dir>/workspace`.
 * Override with `AEROTUI_VAULT`.
 */
export function getDefaultVaultDir(): string {
	return process.env.AEROTUI_VAULT || join(getDataDir(), "workspace");
}
