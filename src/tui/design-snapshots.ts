/**
 * Design snapshots — git-versioned saves of (geometry + analysis result).
 *
 * Every snapshot writes a .dat (the exact modified coordinates) and a .json
 * (name, modification summary, analysis numbers) into a dedicated git repo
 * (~/.aerotui/design-snapshots by default, AEROTUI_SNAPSHOT_DIR to override —
 * same env pattern as the database) and commits — so the history is REAL
 * versioning: inspectable with plain git, diffable, and safe against
 * overwrites. The gallery lists newest-first; restore re-parses the .dat.
 *
 * Pure JSON/naming logic is unit-tested; git calls go through spawnSync and
 * fail soft (a broken git never blocks saving the in-memory state).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { atomicWriteFileSync } from "../core/atomic-write";
import { getDataDir } from "../core/paths";
import { join } from "node:path";
import type { AeroResult, Airfoil } from "../core/types";
import { exportAirfoilDat, parseAirfoilDat } from "../core/airfoil";

export interface DesignSnapshot {
	/** Filename stem, unique + sortable (snap-<epoch>-<slug>). */
	id: string;
	name: string;
	/** Epoch ms of the save. */
	savedAt: number;
	/** What the analysis said at save time (subset we display). */
	result?: {
		alpha: number;
		CL: number;
		CD: number;
		CM: number;
		source: string;
	};
	/** One-line description of the modifications applied. */
	note?: string;
	/** The snapshot this state was derived from (restore + modify = fork).
	 * Absent on pre-fork snapshots — the tree renders those as a linear
	 * chain in save order, which is how they were actually made. */
	parentId?: string;
}

export function snapshotDir(): string {
	// getDataDir honors AEROTUI_HOME (same isolation family as session/log fixes).
	return process.env.AEROTUI_SNAPSHOT_DIR ?? join(getDataDir(), "design-snapshots");
}

/** Filesystem-safe, unique, time-sortable id. Pure. */
export function snapshotId(name: string, now: number): string {
	const slug =
		name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 32) || "airfoil";
	return `snap-${now}-${slug}`;
}

/** Serialize the metadata sidecar. Pure. */
export function snapshotMeta(
	id: string,
	name: string,
	now: number,
	result?: AeroResult,
	note?: string,
	parentId?: string,
): DesignSnapshot {
	return {
		id,
		name,
		savedAt: now,
		note,
		parentId,
		result: result
			? {
					alpha: result.alpha,
					CL: result.CL,
					CD: result.CD,
					CM: result.CM,
					source: result.source,
				}
			: undefined,
	};
}

function git(args: string[], cwd: string): { ok: boolean; out: string } {
	const r = spawnSync("git", args, { cwd, encoding: "utf-8", timeout: 10000 });
	return { ok: r.status === 0, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

/** Create the repo on first use (safe to call every time). */
export function ensureSnapshotRepo(): string {
	const dir = snapshotDir();
	mkdirSync(dir, { recursive: true });
	if (!existsSync(join(dir, ".git"))) {
		git(["init", "-q"], dir);
		git(["config", "user.email", "aerotui@local"], dir);
		git(["config", "user.name", "AeroTUI"], dir);
	}
	return dir;
}

/** Save geometry + metadata, committed to the repo. Returns the snapshot. */
export function saveSnapshot(
	airfoil: Airfoil,
	opts: { result?: AeroResult; note?: string; now?: number; parentId?: string } = {},
): DesignSnapshot {
	const dir = ensureSnapshotRepo();
	const now = opts.now ?? Date.now();
	// Two saves in the same millisecond with the same name collide on the id
	// (snap-<epoch>-<slug>) and silently overwrite each other's files. Nudge the
	// id until it's free.
	let id = snapshotId(airfoil.name, now);
	let nudge = 1;
	while (existsSync(join(dir, `${id}.dat`)) || existsSync(join(dir, `${id}.json`))) {
		id = `${snapshotId(airfoil.name, now)}-${nudge++}`;
	}
	const meta = snapshotMeta(id, airfoil.name, now, opts.result, opts.note, opts.parentId);
	writeFileSync(join(dir, `${id}.dat`), exportAirfoilDat(airfoil), "utf8");
	writeFileSync(join(dir, `${id}.json`), JSON.stringify(meta, null, 2), "utf8");
	const msg = `snapshot: ${airfoil.name}${meta.result ? ` (CL ${meta.result.CL.toFixed(3)} @ α=${meta.result.alpha}°)` : ""}`;
	git(["add", "-A"], dir);
	git(["commit", "-q", "-m", msg], dir);
	return meta;
}

/** All snapshots, newest first. Corrupt sidecars are skipped. */
export function listSnapshots(): DesignSnapshot[] {
	const dir = snapshotDir();
	if (!existsSync(dir)) return [];
	const out: DesignSnapshot[] = [];
	for (const f of readdirSync(dir)) {
		if (!f.endsWith(".json")) continue;
		try {
			const meta = JSON.parse(readFileSync(join(dir, f), "utf8")) as DesignSnapshot;
			if (meta.id && meta.name && typeof meta.savedAt === "number") out.push(meta);
		} catch {
			/* corrupt sidecar — skip */
		}
	}
	return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** Re-parse a snapshot's geometry as a fresh Airfoil (null if missing). */
export function restoreSnapshot(id: string): Airfoil | null {
	const path = join(snapshotDir(), `${id}.dat`);
	if (!existsSync(path)) return null;
	try {
		return parseAirfoilDat(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

/** Remove a snapshot (git rm + commit so the history keeps it recoverable). */
export function deleteSnapshot(id: string): boolean {
	const dir = snapshotDir();
	const existed = existsSync(join(dir, `${id}.json`));
	if (!existed) return false;
	// Report HONESTLY: if the rm fails (git broken/missing, snapshot dir gone),
	// the files still exist and the gallery would re-list the "deleted" snapshot.
	// The commit is best-effort on top of a successful rm.
	const rm = git(["rm", "-q", "--ignore-unmatch", `${id}.dat`, `${id}.json`], dir);
	if (!rm.ok && existsSync(join(dir, `${id}.json`))) return false;
	git(["commit", "-q", "-m", `delete snapshot ${id}`], dir);
	return true;
}

/**
 * Replace a snapshot's note in place, git-versioned. Reads the EXACT sidecar,
 * validates its identity, preserves every other property (object spread — an
 * unknown sidecar property written by a future version survives), atomically
 * rewrites ONLY the .json, then `git add -- <id>.json` and commits with the
 * exact subject `snapshot note: <name>` — the .dat geometry is never touched
 * and unrelated dirty/untracked files never enter the commit.
 *
 * Returns the updated snapshot, or null when the sidecar is missing/corrupt/
 * identity-mismatched or the atomic rewrite fails — a filesystem/parse failure
 * never falsely claims success. Normal git failures stay fail-soft (the file
 * is already rewritten; the note is still the truth on disk) in line with
 * saveSnapshot.
 */
export function updateSnapshotNote(id: string, note: string): DesignSnapshot | null {
	const dir = snapshotDir();
	const jsonPath = join(dir, `${id}.json`);
	let meta: DesignSnapshot;
	try {
		meta = JSON.parse(readFileSync(jsonPath, "utf8")) as DesignSnapshot;
	} catch {
		return null;
	}
	if (meta.id !== id || !meta.name || typeof meta.savedAt !== "number") return null;
	const updated: DesignSnapshot = { ...meta, note };
	try {
		atomicWriteFileSync(jsonPath, JSON.stringify(updated, null, 2));
	} catch {
		return null;
	}
	git(["add", "--", `${id}.json`], dir);
	git(["commit", "-q", "-m", `snapshot note: ${meta.name}`], dir);
	return updated;
}
