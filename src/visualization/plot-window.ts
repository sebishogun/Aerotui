/**
 * "Spawn plot window" display mode — dump a rendered PixelBuffer to a PNG under
 * the data dir and open it in the OS image viewer. Cross-platform + compositor-
 * agnostic (PNG via png-encoder, launch via paths.openPath), so a plot can live
 * in its own window alongside the TUI on Hyprland/X11/macOS/Windows.
 */
import { join } from "node:path";
import {
	ensureDir,
	getDataDir,
	getDefaultVaultDir,
	openPath,
} from "../core/paths";
import { encodePng } from "./png-encoder";

export interface RenderedBuffer {
	data: Uint8Array | Uint8ClampedArray;
	width: number;
	height: number;
}

/** Directory where spawned plot images are written (`<data>/plots`). */
export function getPlotsDir(): string {
	return ensureDir(join(getDataDir(), "plots"));
}

/**
 * Write `buf` to `<data>/plots/<label>-<seq>.png` and open it in the default image
 * viewer. Returns the file path (so the caller can report it). The unique suffix keeps
 * two windows that share a label (e.g. two airfoils' geometry views) from clobbering
 * each other's file.
 */
let imageWindowSeq = 0;
export async function spawnImageWindow(
	buf: RenderedBuffer,
	label: string,
): Promise<string> {
	const png = encodePng(buf.data, buf.width, buf.height);
	const safe = label.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "plot";
	// Unique suffix — two windows with the same label (e.g. two airfoils' geometry views)
	// otherwise wrote the SAME file, so the second silently replaced the first.
	const path = join(getPlotsDir(), `${safe}-${Date.now()}-${imageWindowSeq++}.png`);
	await Bun.write(path, png);
	openPath(path);
	return path;
}

/** Directory for kept plot images, under the project vault (`<vault>/plots`). */
export function getSavedPlotsDir(): string {
	return ensureDir(join(getDefaultVaultDir(), "plots"));
}

/**
 * Save `buf` as a timestamped PNG under the project vault — kept, never
 * overwritten, so plots accumulate per-project and can be recovered later.
 * Returns the file path (the caller reports it). Unlike {@link spawnImageWindow}
 * this does NOT open a viewer; it just persists the graph.
 */
export async function savePlotToProject(
	buf: RenderedBuffer,
	label: string,
): Promise<string> {
	const png = encodePng(buf.data, buf.width, buf.height);
	const safe = label.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "plot";
	// slice(0,23) keeps milliseconds — slice(0,19) dropped them, so two saves in the
	// same second overwrote each other.
	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
	const path = join(getSavedPlotsDir(), `${safe}-${stamp}.png`);
	await Bun.write(path, png);
	return path;
}
