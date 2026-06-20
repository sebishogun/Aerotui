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

/** True on Windows. Use this for any platform-specific branching. */
export const isWindows = process.platform === "win32";

/**
 * The Python interpreter command for a platform: `python` on Windows (where
 * `python3` is usually not on PATH), `python3` elsewhere. Pure for testing.
 */
export function pythonExecutable(
	plat: NodeJS.Platform = process.platform,
): string {
	return plat === "win32" ? "python" : "python3";
}

/**
 * Open a file (or URL) in the OS default application, detached — `xdg-open` on
 * Linux/BSD, `open` on macOS, `start` on Windows. Compositor-agnostic: the
 * desktop's own handler picks the window, so it works the same under Hyprland,
 * X11, GNOME, macOS, Windows. Fire-and-forget; returns true if a launcher was
 * spawned (not whether the app actually opened).
 */
/**
 * The OS "open in the default app" command for a given platform — `open` on
 * macOS, `start` (via cmd) on Windows, `xdg-open` elsewhere. Pure so the
 * platform branching can be unit-tested without actually being on that OS.
 */
export function openCommand(
	target: string,
	plat: NodeJS.Platform = process.platform,
): string[] {
	return plat === "darwin"
		? ["open", target]
		: plat === "win32"
			? ["cmd", "/c", "start", "", target]
			: ["xdg-open", target];
}

export function openPath(target: string): boolean {
	try {
		Bun.spawn(openCommand(target), {
			stdout: "ignore",
			stderr: "ignore",
			stdin: "ignore",
		});
		return true;
	} catch {
		return false;
	}
}

/**
 * Locate an executable cross-platform: first a PATH lookup (Bun.which, which
 * resolves `.exe`/PATHEXT on Windows), then the given platform-specific
 * candidate locations. Returns the resolved absolute path or null.
 *
 * This is the single place that decides "which path on which platform" so the
 * rest of the code never hard-codes `/usr/bin/...` vs `C:\Program Files\...`.
 */
export function findExecutable(
	name: string,
	candidates: { win32?: string[]; posix?: string[] } = {},
): string | null {
	try {
		const onPath = Bun.which(name) ?? (isWindows ? Bun.which(`${name}.exe`) : null);
		if (onPath) return onPath;
	} catch {
		/* Bun.which unavailable — fall back to the candidate list */
	}
	const list = (isWindows ? candidates.win32 : candidates.posix) ?? [];
	for (const p of list) {
		if (existsSync(p)) return p;
	}
	return null;
}
