/**
 * Named alpha point-distribution presets — save a distribution once, reuse it
 * across airfoils and sessions ("copy the config to another airfoil").
 *
 * Stored as JSON at <data>/alpha-presets.json (getDataDir → AEROTUI_HOME-aware).
 * The distribution itself is airfoil-agnostic (just angles), so a preset built
 * for one airfoil applies to any other.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { atomicWriteFileSync } from "./atomic-write";
import { join } from "node:path";
import { getDataDir } from "./paths";
import type { AlphaSegment } from "./alpha-distribution";

export interface AlphaPreset {
	name: string;
	segments: AlphaSegment[];
	/** Which axis the segments live on: angle-of-attack (default) or chord x/c. */
	axis: "alpha" | "chord";
	/** Epoch ms of the last save (for display / sorting). */
	savedAt: number;
}

function presetsPath(): string {
	return join(getDataDir(), "alpha-presets.json");
}

/** Parse a presets file's text into a clean list. Pure (for tests). */
export function parsePresets(text: string): AlphaPreset[] {
	try {
		const raw = JSON.parse(text);
		if (!Array.isArray(raw)) return [];
		return raw
			.filter(
				(p): p is AlphaPreset =>
					!!p &&
					typeof p.name === "string" &&
					Array.isArray(p.segments) &&
					p.segments.every(
						(s: unknown) =>
							!!s &&
							typeof (s as AlphaSegment).start === "number" &&
							typeof (s as AlphaSegment).end === "number" &&
							typeof (s as AlphaSegment).count === "number",
					),
			)
			.map((p) => ({
				name: p.name,
				segments: p.segments,
				axis: p.axis === "chord" ? "chord" : "alpha",
				savedAt: p.savedAt ?? 0,
			}));
	} catch {
		return [];
	}
}

/** All saved presets, newest first. Missing/corrupt file ⇒ empty. */
export function listAlphaPresets(): AlphaPreset[] {
	const path = presetsPath();
	if (!existsSync(path)) return [];
	return parsePresets(readFileSync(path, "utf8")).sort((a, b) => b.savedAt - a.savedAt);
}

/** Save (or overwrite) a named preset. `now` is injectable for tests. */
export function saveAlphaPreset(
	name: string,
	segments: AlphaSegment[],
	now: number,
	axis: "alpha" | "chord" = "alpha",
): void {
	const dir = getDataDir();
	mkdirSync(dir, { recursive: true });
	// A name is unique within its axis (an α preset and an x/c preset can share a name).
	const others = listAlphaPresets().filter((p) => !(p.name === name && p.axis === axis));
	const next: AlphaPreset[] = [{ name, segments, axis, savedAt: now }, ...others];
	atomicWriteFileSync(presetsPath(), JSON.stringify(next, null, 2));
}

/** Remove a preset by name (no-op if absent). Axis-scoped when given. */
export function deleteAlphaPreset(name: string, axis?: "alpha" | "chord"): void {
	const path = presetsPath();
	if (!existsSync(path)) return;
	const next = listAlphaPresets().filter(
		(p) => !(p.name === name && (axis === undefined || p.axis === axis)),
	);
	atomicWriteFileSync(path, JSON.stringify(next, null, 2));
}
