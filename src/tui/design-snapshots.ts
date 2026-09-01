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
 * The ENTIRE module is async — no synchronous fs calls and no synchronous
 * child-process calls anywhere (F7 audit: nothing blocking the event loop is
 * reachable from the Design-tab save key). Git runs through a bounded,
 * detached, group-killed, always-reaped argv subprocess runner (never a
 * shell): a hung git is killed with its whole child tree after
 * SNAPSHOT_GIT_TIMEOUT_MS (AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS, default 10s),
 * transient state (.git/index.lock) is cleaned, and the save returns a
 * concise failure instead of crashing. All mutating operations
 * (save/delete/note/ensure) are serialized through one write queue, so
 * concurrent saves commit in request order and one commit can never race
 * another. Broken git stays fail-soft: files are written and the snapshot is
 * listed even when the commit cannot happen.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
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

/**
 * Result of a save: the snapshot plus whether its commit landed.
 * `ok: false` with `reason` is the concise, non-crashing failure the TUI
 * surfaces verbatim (e.g. a hung git that had to be killed).
 */
export type SnapshotSaveOutcome =
	| {
			ok: true;
			snapshot: DesignSnapshot;
			/** False when the files were written but the commit failed. */
			committed: boolean;
	  }
	| {
			ok: false;
			committed: false;
			/** Concise human-readable failure reason. */
			reason: string;
	  };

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

// ---------------------------------------------------------------------------
// Bounded git subprocess runner
// ---------------------------------------------------------------------------

/** Default per-command bound; tests shrink it via AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS. */
const GIT_TIMEOUT_MS = Number(process.env.AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS) || 10_000;
/** Grace between SIGTERM and SIGKILL escalation, and after the final kill. */
const KILL_GRACE_MS = 500;

function gitTimeoutMs(): number {
	const fromEnv = Number(process.env.AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS);
	return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : GIT_TIMEOUT_MS;
}

/**
 * Kill the whole child tree: the child leads its own process group (detached
 * spawn), so signalling -pid reaps git's own children (hooks, pager) with it —
 * otherwise the pipes stay open and 'close' would wait on the orphan forever.
 */
function killTree(child: ChildProcess): void {
	const pid = child.pid;
	if (pid === undefined) return;
	try {
		process.kill(-pid, "SIGTERM");
	} catch {
		try {
			child.kill("SIGTERM");
		} catch {
			/* already gone */
		}
	}
}

/**
 * Run git asynchronously, bounded and reaped: stdout/stderr are drained as
 * they arrive, the process is awaited to 'close' (reaped), and a hung git is
 * killed with its whole tree after the timeout. Always resolves — never
 * throws. `timedOut` distinguishes the kill from a normal failure.
 */
function runGit(args: string[], cwd: string): Promise<{ ok: boolean; timedOut: boolean }> {
	return new Promise((resolve) => {
		let child: ChildProcess | null = null;
		let settled = false;
		const finish = (r: { ok: boolean; timedOut: boolean }): void => {
			if (settled) return;
			settled = true;
			clearTimeout(termTimer);
			clearTimeout(killTimer);
			resolve(r);
		};
		const termTimer = setTimeout(() => {
			if (child) killTree(child);
			// If SIGTERM did not land within the grace, escalate to SIGKILL;
			// the last-resort finish keeps the queue from wedging forever.
			killTimer = setTimeout(() => {
				if (!settled && child) {
					const pid = child.pid;
					if (pid !== undefined) {
						try {
							process.kill(-pid, "SIGKILL");
						} catch {
							try {
								child.kill("SIGKILL");
							} catch {
								/* gone */
							}
						}
					}
					setTimeout(() => finish({ ok: false, timedOut: true }), KILL_GRACE_MS);
				}
			}, KILL_GRACE_MS);
		}, gitTimeoutMs());
		let killTimer: ReturnType<typeof setTimeout>;
		try {
			// argv only — never a shell. detached: own process group for killTree.
			child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
		} catch {
			finish({ ok: false, timedOut: false });
			return;
		}
		child.stdout?.on("data", () => {});
		child.stderr?.on("data", () => {});
		child.on("error", () => finish({ ok: false, timedOut: false }));
		// A signal-terminated close is OUR timeout kill (no external signals are
		// passed) — report it as timedOut so callers clean up and fail concisely.
		child.on("close", (code, signal) =>
			finish({ ok: code === 0 && signal === null, timedOut: signal !== null }),
		);
	});
}

/**
 * Remove git's transient state after a kill: the index lock is the one thing
 * a dead add/commit leaves behind, and since all writes are serialized no
 * other git process can legitimately hold it. Best-effort.
 */
async function cleanGitTransients(dir: string): Promise<void> {
	try {
		await rm(join(dir, ".git", "index.lock"), { force: true });
	} catch {
		/* best-effort */
	}
}

/** One serialized git step with the shared failure taxonomy. */
async function gitStep(
	args: string[],
	dir: string,
): Promise<{ ok: boolean; timedOut: boolean }> {
	const r = await runGit(args, dir);
	if (r.timedOut) await cleanGitTransients(dir);
	return r;
}

// ---------------------------------------------------------------------------
// Serialized write queue — one commit can never race another
// ---------------------------------------------------------------------------

let writeTail: Promise<unknown> = Promise.resolve();

/** Run `fn` after every previously enqueued write settled, in call order. */
function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
	const run = writeTail.then(fn, fn);
	writeTail = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

async function pathExists(p: string): Promise<boolean> {
	try {
		await access(p);
		return true;
	} catch {
		return false;
	}
}

let tmpSeq = 0;

/** Atomic write (temp + rename) with ZERO sync I/O. */
async function atomicWriteSnapshot(path: string, data: string): Promise<void> {
	const tmp = `${path}.${process.pid}.${tmpSeq++}.tmp`;
	try {
		await writeFile(tmp, data, "utf8");
		await rename(tmp, path);
	} catch (err) {
		try {
			await rm(tmp, { force: true });
		} catch {
			/* best-effort */
		}
		throw err;
	}
}

/** Create the repo on first use (safe to call every time). */
export async function ensureSnapshotRepo(): Promise<string> {
	const ensured = await ensureRepo();
	return ensured.dir;
}

/** ensureRepo: mkdir + init + identity, timedOut surfaces a hung init. */
async function ensureRepo(): Promise<{ dir: string; timedOut: boolean }> {
	const dir = snapshotDir();
	await mkdir(dir, { recursive: true });
	if (!(await pathExists(join(dir, ".git")))) {
		for (const args of [
			["init", "-q"],
			["config", "user.email", "aerotui@local"],
			["config", "user.name", "AeroTUI"],
		]) {
			const r = await gitStep(args, dir);
			if (r.timedOut) return { dir, timedOut: true };
		}
	}
	return { dir, timedOut: false };
}

function errMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/**
 * Save geometry + metadata, committed to the repo. Files are always written
 * first (the snapshot is real on disk even if git is broken); the outcome
 * reports whether the commit landed, and a hung git produces a concise
 * failure with the transient state cleaned, never a crash.
 */
export async function saveSnapshot(
	airfoil: Airfoil,
	opts: { result?: AeroResult; note?: string; now?: number; parentId?: string } = {},
): Promise<SnapshotSaveOutcome> {
	return enqueueWrite(async () => {
		let dir: string;
		try {
			const ensured = await ensureRepo();
			dir = ensured.dir;
			if (ensured.timedOut) {
				return {
					ok: false,
					committed: false,
					reason: "git init timed out — snapshot store not initialized",
				};
			}
		} catch (err) {
			return {
				ok: false,
				committed: false,
				reason: `cannot create snapshot store: ${errMessage(err)}`,
			};
		}
		const now = opts.now ?? Date.now();
		// Two saves in the same millisecond with the same name collide on the id
		// (snap-<epoch>-<slug>) and silently overwrite each other's files. Nudge the
		// id until it's free. Serialized, so the check sees every prior save.
		let id = snapshotId(airfoil.name, now);
		let nudge = 1;
		while (
			(await pathExists(join(dir, `${id}.dat`))) ||
			(await pathExists(join(dir, `${id}.json`)))
		) {
			id = `${snapshotId(airfoil.name, now)}-${nudge++}`;
		}
		const meta = snapshotMeta(id, airfoil.name, now, opts.result, opts.note, opts.parentId);
		try {
			await atomicWriteSnapshot(join(dir, `${id}.dat`), exportAirfoilDat(airfoil));
			await atomicWriteSnapshot(join(dir, `${id}.json`), JSON.stringify(meta, null, 2));
		} catch (err) {
			return { ok: false, committed: false, reason: `snapshot write failed: ${errMessage(err)}` };
		}
		const msg = `snapshot: ${airfoil.name}${meta.result ? ` (CL ${meta.result.CL.toFixed(3)} @ α=${meta.result.alpha}°)` : ""}`;
		const add = await gitStep(["add", "-A"], dir);
		if (add.timedOut) {
			return {
				ok: false,
				committed: false,
				reason: `git add timed out — ${id} written but NOT committed; retry to commit`,
			};
		}
		if (!add.ok) return { ok: true, snapshot: meta, committed: false };
		const commit = await gitStep(["commit", "-q", "-m", msg], dir);
		if (commit.timedOut) {
			return {
				ok: false,
				committed: false,
				reason: `git commit timed out — ${id} written but NOT committed; retry to commit`,
			};
		}
		return { ok: true, snapshot: meta, committed: commit.ok };
	});
}

/** All snapshots, newest first. Corrupt sidecars are skipped. */
export async function listSnapshots(): Promise<DesignSnapshot[]> {
	const dir = snapshotDir();
	let entries: string[];
	try {
		entries = await readdir(dir);
	} catch {
		return [];
	}
	const out: DesignSnapshot[] = [];
	for (const f of entries) {
		if (!f.endsWith(".json")) continue;
		try {
			const meta = JSON.parse(await readFile(join(dir, f), "utf8")) as DesignSnapshot;
			if (meta.id && meta.name && typeof meta.savedAt === "number") out.push(meta);
		} catch {
			/* corrupt sidecar — skip */
		}
	}
	return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** Re-parse a snapshot's geometry as a fresh Airfoil (null if missing). */
export async function restoreSnapshot(id: string): Promise<Airfoil | null> {
	const path = join(snapshotDir(), `${id}.dat`);
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch {
		return null;
	}
	try {
		return parseAirfoilDat(text);
	} catch {
		return null;
	}
}

/** Remove a snapshot (git rm + commit so the history keeps it recoverable). */
export async function deleteSnapshot(id: string): Promise<boolean> {
	return enqueueWrite(async () => {
		const dir = snapshotDir();
		if (!(await pathExists(join(dir, `${id}.json`)))) return false;
		// Report HONESTLY: if the rm fails (git broken/missing, snapshot dir gone),
		// the files still exist and the gallery would re-list the "deleted" snapshot.
		// The commit is best-effort on top of a successful rm.
		const rm = await gitStep(["rm", "-q", "--ignore-unmatch", `${id}.dat`, `${id}.json`], dir);
		if (rm.timedOut) {
			// The rm may have partially run; the listing is json-driven, so if the
			// sidecar is gone the delete is effective regardless of the commit.
			return !(await pathExists(join(dir, `${id}.json`)));
		}
		if (!rm.ok && (await pathExists(join(dir, `${id}.json`)))) return false;
		await gitStep(["commit", "-q", "-m", `delete snapshot ${id}`], dir);
		return true;
	});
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
export async function updateSnapshotNote(id: string, note: string): Promise<DesignSnapshot | null> {
	return enqueueWrite(async () => {
		const dir = snapshotDir();
		const jsonPath = join(dir, `${id}.json`);
		let meta: DesignSnapshot;
		try {
			meta = JSON.parse(await readFile(jsonPath, "utf8")) as DesignSnapshot;
		} catch {
			return null;
		}
		if (meta.id !== id || !meta.name || typeof meta.savedAt !== "number") return null;
		const updated: DesignSnapshot = { ...meta, note };
		try {
			await atomicWriteSnapshot(jsonPath, JSON.stringify(updated, null, 2));
		} catch {
			return null;
		}
		await gitStep(["add", "--", `${id}.json`], dir);
		await gitStep(["commit", "-q", "-m", `snapshot note: ${meta.name}`], dir);
		return updated;
	});
}