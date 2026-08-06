/**
 * FEA run history — a persistent log of the meshes/solves/wizard runs you've made
 * in the Structures workbench, so you can revisit what you built, re-view its
 * render, recreate the structure, and export it. Mirrors the alpha-presets store:
 * one JSON list at <data>/fea-history/runs.json (getDataDir → AEROTUI_HOME-aware),
 * plus a thumbnail PNG per run under <data>/fea-history/thumbs/.
 *
 * The record is a compact SUMMARY (parts, material, load, mesh size, peak σ/δ,
 * safety factor / verdict) — not the multi-megabyte per-node field, which is only
 * available live at solve time (the `e` export). Recreating a structure rebuilds
 * its parts so you can re-mesh/re-solve.
 */

import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { atomicWriteFileSync } from "./atomic-write";
import { join } from "node:path";
import { getDataDir } from "./paths";

/** A part on the structure that produced a run (enough to recreate it). */
export interface FeaRunPart {
	type: string;
	isSkin: boolean;
	relLocation: number | null;
}

/** One recorded FEA run (a mesh, a solve, or a wizard sizing). */
export interface FeaRun {
	/** unique id (caller-supplied, e.g. `String(Date.now())`); also the thumb basename. */
	id: string;
	/** epoch ms — for display + newest-first sorting. */
	savedAt: number;
	kind: "mesh" | "solve" | "wizard";
	geomName?: string;
	structName?: string;
	parts: FeaRunPart[];
	material?: string;
	weightKg?: number;
	loadFactor?: number;
	distribution?: string;
	designLoadN?: number;
	nodes?: number;
	elements?: number;
	maxVonMisesMPa?: number;
	maxDispMm?: number;
	safetyFactor?: number | null;
	pass?: boolean;
	/** thumbnail PNG filename under thumbs/ (e.g. "<id>.png"), if one was saved. */
	thumb?: string;
}

/** Keep the log bounded — the newest this many runs. */
export const FEA_HISTORY_MAX = 60;

export function feaHistoryDir(): string {
	return join(getDataDir(), "fea-history");
}
export function feaThumbsDir(): string {
	return join(feaHistoryDir(), "thumbs");
}
function historyPath(): string {
	return join(feaHistoryDir(), "runs.json");
}

/** Absolute path to a run's thumbnail PNG, or null if it has none. */
export function feaThumbPath(run: FeaRun): string | null {
	return run.thumb ? join(feaThumbsDir(), run.thumb) : null;
}

function isPart(p: unknown): p is FeaRunPart {
	return !!p && typeof (p as FeaRunPart).type === "string";
}

/** Parse a history file's text into a clean list. Pure (for tests). */
/** Coerce a persisted value to a finite number (a corrupt runs.json must not crash). */
function num(v: unknown, d = 0): number {
	return typeof v === "number" && Number.isFinite(v) ? v : d;
}

export function parseFeaRuns(text: string): FeaRun[] {
	try {
		const raw = JSON.parse(text);
		if (!Array.isArray(raw)) return [];
		return raw
			.filter(
				(r): r is FeaRun =>
					!!r && typeof r.id === "string" && typeof r.savedAt === "number" && Array.isArray(r.parts),
			)
			.map((r) => ({
				id: r.id,
				savedAt: r.savedAt,
				kind: r.kind === "solve" || r.kind === "wizard" ? r.kind : "mesh",
				geomName: typeof r.geomName === "string" ? r.geomName : undefined,
				structName: typeof r.structName === "string" ? r.structName : undefined,
				parts: (r.parts as unknown[]).filter(isPart).map((p) => ({
					type: p.type,
					isSkin: !!p.isSkin,
					relLocation: typeof p.relLocation === "number" ? p.relLocation : null,
				})),
				material: r.material,
				// Coerce numerics — a corrupt runs.json (string/null here) otherwise
				// crashed the history overlay at .toFixed(1).
				weightKg: num(r.weightKg),
				loadFactor: num(r.loadFactor),
				distribution: r.distribution,
				designLoadN: num(r.designLoadN),
				nodes: num(r.nodes),
				elements: num(r.elements),
				maxVonMisesMPa: num(r.maxVonMisesMPa),
				maxDispMm: num(r.maxDispMm),
				safetyFactor: Number.isFinite(r.safetyFactor as number) ? (r.safetyFactor as number) : null,
				pass: r.pass,
				thumb: typeof r.thumb === "string" ? r.thumb : undefined,
			}));
	} catch {
		return [];
	}
}

/** All recorded runs, newest first. Missing/corrupt file ⇒ empty. */
export function listFeaRuns(): FeaRun[] {
	const path = historyPath();
	if (!existsSync(path)) return [];
	return parseFeaRuns(readFileSync(path, "utf8")).sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Prepend a run (newest first), cap the log at FEA_HISTORY_MAX, and delete the
 * thumbnails of any runs evicted by the cap. The record already carries its
 * `thumb` filename; the caller writes the actual PNG next to it.
 */
export function saveFeaRun(run: FeaRun): void {
	mkdirSync(feaHistoryDir(), { recursive: true });
	const all = [run, ...listFeaRuns().filter((r) => r.id !== run.id)];
	const kept = all.slice(0, FEA_HISTORY_MAX);
	for (const evicted of all.slice(FEA_HISTORY_MAX)) removeThumb(evicted);
	atomicWriteFileSync(historyPath(), JSON.stringify(kept, null, 2));
}

function removeThumb(run: FeaRun): void {
	const t = feaThumbPath(run);
	if (t && existsSync(t)) {
		try {
			rmSync(t);
		} catch {
			/* best-effort */
		}
	}
}

/** Remove a run by id (and its thumbnail). No-op if absent. */
export function deleteFeaRun(id: string): void {
	const path = historyPath();
	if (!existsSync(path)) return;
	const all = listFeaRuns();
	const gone = all.find((r) => r.id === id);
	if (gone) removeThumb(gone);
	atomicWriteFileSync(path, JSON.stringify(all.filter((r) => r.id !== id), null, 2));
}
