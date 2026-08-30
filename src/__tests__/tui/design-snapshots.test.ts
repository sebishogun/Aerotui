/**
 * Design snapshot store — real git repo in a temp dir (AEROTUI_SNAPSHOT_DIR
 * override; the user's real store is never touched). CI has git.
 *
 * The module is fully async (async fs + bounded, reaped git subprocesses;
 * NO sync I/O anywhere — the F7 key-handler guard, asserted at the bottom).
 * Saves are serialized through an internal write queue, so concurrent saves
 * can never race each other's commits.
 */

import { afterAll, describe, expect, test } from "bun:test";
import {
	accessSync,
	chmodSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "aerotui-snap-test-"));
process.env.AEROTUI_SNAPSHOT_DIR = dir;

import {
	deleteSnapshot,
	listSnapshots,
	restoreSnapshot,
	saveSnapshot,
	snapshotId,
	snapshotMeta,
	updateSnapshotNote,
	type DesignSnapshot,
	type SnapshotSaveOutcome,
} from "../../tui/design-snapshots";
import { exportAirfoilDat, generateNACA4 } from "../../core/airfoil";

/** Await a save and unwrap the snapshot (throws on failure — test noise). */
async function saveOk(
	...args: Parameters<typeof saveSnapshot>
): Promise<DesignSnapshot> {
	const outcome = await saveSnapshot(...args);
	if (!outcome.ok) throw new Error(`saveSnapshot failed: ${outcome.reason}`);
	return outcome.snapshot;
}

/** Path-scoped env swap: returns the restore function. */
function swapEnv(
	next: Record<string, string | undefined>,
	prev: Record<string, string | undefined> = {},
): () => void {
	for (const [k, v] of Object.entries(next)) {
		if (k in prev) continue;
		prev[k] = process.env[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	return () => {
		for (const [k] of Object.entries(next)) {
			if (prev[k] === undefined) delete process.env[k];
			else process.env[k] = prev[k];
		}
	};
}

/** A fake `git` that hangs forever, recording its pid in a marker file. */
function installHangingGit(binDir: string, marker: string): void {
	writeFileSync(
		join(binDir, "git"),
		`#!/bin/sh\nprintf '%s' "$$" > "${marker}"\n/bin/sleep 60\n`,
		{ mode: 0o755 },
	);
}

/** Seed a real git repo (init + identity) in a dir — test-side, sync git is fine. */
function initRealRepo(where: string): void {
	spawnSync("git", ["init", "-q"], { cwd: where });
	spawnSync("git", ["config", "user.email", "t@t"], { cwd: where });
	spawnSync("git", ["config", "user.name", "t"], { cwd: where });
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("snapshot pure logic", () => {
	test("ids are filesystem-safe, unique by time, sortable", () => {
		expect(snapshotId("NACA 2412 (mod!)", 1000)).toBe("snap-1000-naca-2412-mod");
		expect(snapshotId("///", 2000)).toBe("snap-2000-airfoil");
	});

	test("meta captures the display subset of a result", () => {
		const m = snapshotMeta("snap-1-x", "X", 1, {
			alpha: 5,
			CL: 0.81,
			CD: 0.008,
			CM: -0.05,
			Top_Xtr: 0.4,
			Bot_Xtr: 1,
			source: "xfoil",
		});
		expect(m.result).toEqual({ alpha: 5, CL: 0.81, CD: 0.008, CM: -0.05, source: "xfoil" });
	});
});

describe("snapshot store (real git, temp dir)", () => {
	test("save → list → restore round-trips geometry and metadata", async () => {
		const af = generateNACA4("2412");
		const snap = await saveOk(af, {
			note: "tfac 1.2",
			now: 1000,
			result: { alpha: 5, CL: 0.8, CD: 0.01, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "analytical" },
		});
		const snap2 = await saveOk(generateNACA4("0012"), { now: 2000 });

		const list = await listSnapshots();
		expect(list.map((s) => s.id)).toEqual([snap2.id, snap.id]); // newest first
		expect(list[1].note).toBe("tfac 1.2");
		expect(list[1].result?.CL).toBe(0.8);

		const restored = await restoreSnapshot(snap.id);
		expect(restored?.coordinates?.x.length).toBeGreaterThan(50);
		expect(restored?.name).toContain("2412");
	});

	test("saves are real git commits", async () => {
		const log = spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf-8" });
		expect(log.status).toBe(0);
		expect(log.stdout).toContain("snapshot: NACA 2412");
		expect(log.stdout.trim().split("\n").length).toBeGreaterThanOrEqual(2);
	});

	test("delete removes from the listing but stays in git history", async () => {
		const victim = (await listSnapshots())[0];
		expect(await deleteSnapshot(victim.id)).toBe(true);
		expect((await listSnapshots()).find((s) => s.id === victim.id)).toBeUndefined();
		expect(await restoreSnapshot(victim.id)).toBeNull();
		const log = spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf-8" });
		expect(log.stdout).toContain(`delete snapshot ${victim.id}`);
		expect(await deleteSnapshot(victim.id)).toBe(false); // already gone
	});
});

describe("updateSnapshotNote (git-versioned note edits)", () => {
	const gitCount = (): number =>
		Number(
			spawnSync("git", ["rev-list", "--count", "HEAD"], { cwd: dir, encoding: "utf-8" })
				.stdout.trim(),
		);

	test("rewrites only the sidecar, preserves every property, and commits exactly <id>.json", async () => {
		const snap = await saveOk(generateNACA4("2412"), {
			note: "old note",
			now: 3000,
			result: {
				alpha: 5,
				CL: 0.8,
				CD: 0.01,
				CM: -0.05,
				Top_Xtr: 0.5,
				Bot_Xtr: 1,
				source: "analytical",
			},
			parentId: "snap-0-root",
		});
		// Inject an unknown property the app never writes (forward-compat).
		const jsonPath = join(dir, `${snap.id}.json`);
		const raw = JSON.parse(readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
		writeFileSync(
			jsonPath,
			JSON.stringify({ ...raw, futureProp: "keep-me" }, null, 2),
			"utf8",
		);
		const datBefore = readFileSync(join(dir, `${snap.id}.dat`), "utf8");

		// A tracked-but-dirty file and an untracked file must never enter the
		// note commit.
		writeFileSync(join(dir, "unrelated.dat"), "v1", "utf8");
		spawnSync("git", ["add", "unrelated.dat"], { cwd: dir });
		spawnSync("git", ["commit", "-q", "-m", "unrelated"], { cwd: dir });
		writeFileSync(join(dir, "unrelated.dat"), "v2 dirty", "utf8");
		writeFileSync(join(dir, "untracked.json"), "{}", "utf8");
		const commitsBefore = gitCount();

		const updated = await updateSnapshotNote(snap.id, "new note");
		expect(updated).not.toBeNull();
		expect(updated?.note).toBe("new note");
		expect(updated?.id).toBe(snap.id);
		expect((updated as unknown as Record<string, unknown>).futureProp).toBe("keep-me");

		// Sidecar: note replaced, every other property preserved (incl. unknown).
		const after = JSON.parse(readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
		expect(after.note).toBe("new note");
		expect(after.id).toBe(snap.id);
		expect(after.name).toBe(snap.name);
		expect(after.savedAt).toBe(snap.savedAt);
		expect((after.result as Record<string, unknown>).CL).toBe(0.8);
		expect(after.parentId).toBe("snap-0-root");
		expect(after.futureProp).toBe("keep-me");

		// .dat geometry untouched.
		expect(readFileSync(join(dir, `${snap.id}.dat`), "utf8")).toBe(datBefore);

		// The commit contains ONLY the sidecar, with the exact subject.
		expect(gitCount()).toBe(commitsBefore + 1);
		const files = spawnSync("git", ["show", "--name-only", "--format=", "HEAD"], {
			cwd: dir,
			encoding: "utf-8",
		});
		expect(files.stdout.trim().split("\n").filter(Boolean)).toEqual([`${snap.id}.json`]);
		const log = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf-8" });
		expect(log.stdout.trim()).toBe(`snapshot note: ${snap.name}`);

		// Unrelated dirty/untracked files are untouched by the commit.
		const status = spawnSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf-8" });
		expect(status.stdout).toContain(" M unrelated.dat");
		expect(status.stdout).toContain("?? untracked.json");
	});

	test("returns null for a missing sidecar and creates no commit", async () => {
		const before = gitCount();
		expect(await updateSnapshotNote("snap-999999-missing", "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("returns null for a corrupt sidecar — never a false success", async () => {
		const victim = await saveOk(generateNACA4("0012"), { now: 4000 });
		writeFileSync(join(dir, `${victim.id}.json`), "{not json", "utf8");
		const before = gitCount();
		expect(await updateSnapshotNote(victim.id, "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("returns null when the sidecar identity does not match the requested id", async () => {
		const victim = await saveOk(generateNACA4("0012"), { now: 5000 });
		const jsonPath = join(dir, `${victim.id}.json`);
		const raw = JSON.parse(readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
		writeFileSync(jsonPath, JSON.stringify({ ...raw, id: "someone-else" }, null, 2), "utf8");
		const before = gitCount();
		expect(await updateSnapshotNote(victim.id, "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("an empty note clears the note and still commits the update", async () => {
		const snap = await saveOk(generateNACA4("2412"), { note: "has note", now: 6000 });
		const updated = await updateSnapshotNote(snap.id, "");
		expect(updated?.note).toBe("");
		const raw = JSON.parse(
			readFileSync(join(dir, `${snap.id}.json`), "utf8"),
		) as Record<string, unknown>;
		expect(raw.note).toBe("");
		expect((await listSnapshots()).find((s) => s.id === snap.id)?.note).toBe("");
		const log = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf-8" });
		expect(log.stdout.trim()).toBe(`snapshot note: ${snap.name}`);
	});

	test("a filesystem write failure surfaces as null, never a false success", async () => {
		// Root bypasses permission checks, so the write can't be forced to fail.
		if (process.getuid?.() === 0) return;
		const victim = await saveOk(generateNACA4("0012"), { now: 7000 });
		chmodSync(dir, 0o555); // read-only: the atomic temp write must fail
		try {
			const before = gitCount();
			expect(await updateSnapshotNote(victim.id, "nope")).toBeNull();
			expect(gitCount()).toBe(before);
		} finally {
			chmodSync(dir, 0o755);
		}
	});
});

describe("hung git (fake-git timer)", () => {
	test("a hung git add is killed, transient state is cleaned, the failure is concise — and a retry commits", async () => {
		const fakeBin = mkdtempSync(join(tmpdir(), "aerotui-fake-git-"));
		const marker = join(fakeBin, "git.marker");
		installHangingGit(fakeBin, marker);
		const hangDir = mkdtempSync(join(tmpdir(), "aerotui-snap-hang-"));
		initRealRepo(hangDir);
		// A planted lock proves the cleanup step really runs after a kill.
		writeFileSync(join(hangDir, ".git", "index.lock"), "planted", "utf8");

		const restoreDir = swapEnv({
			AEROTUI_SNAPSHOT_DIR: hangDir,
			AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS: "250",
		});
		const restorePath = swapEnv({ PATH: fakeBin });
		try {
			const outcome = await saveSnapshot(generateNACA4("0012"), { now: 100 });
			if (outcome.ok) throw new Error("expected a hung-git failure");
			expect(outcome.reason).toMatch(/timed out/i);

			// The hung git was killed and reaped (no lingering process tree).
			const pid = Number(readFileSync(marker, "utf8").trim());
			expect(Number.isInteger(pid) && pid > 0).toBe(true);
			expect(isProcessAlive(pid)).toBe(false);

			// Transient git state cleaned up; the save's own files are on disk.
			expect(() => accessSync(join(hangDir, ".git", "index.lock"))).toThrow();
			expect(existsSync(join(hangDir, "snap-100-naca-0012.dat"))).toBe(true);
		} finally {
			restorePath(); // real git back, SAME snapshot dir for the retry
		}

		// Retry with real git: the queue is not wedged and the repo is usable.
		const retry = await saveSnapshot(generateNACA4("0012"), { now: 200 });
		expect(retry.ok).toBe(true);
		expect(retry.committed).toBe(true);
		restoreDir();
		const log = spawnSync("git", ["log", "--oneline"], { cwd: hangDir, encoding: "utf-8" });
		expect(log.stdout).toContain("snapshot: NACA 0012");
	});

	test("a hung git init on a fresh store fails cleanly without wedging the queue", async () => {
		const fakeBin = mkdtempSync(join(tmpdir(), "aerotui-fake-git-"));
		const marker = join(fakeBin, "git.marker");
		installHangingGit(fakeBin, marker);
		const freshDir = mkdtempSync(join(tmpdir(), "aerotui-snap-fresh-")); // NO .git yet

		const restoreDir = swapEnv({
			AEROTUI_SNAPSHOT_DIR: freshDir,
			AEROTUI_SNAPSHOT_GIT_TIMEOUT_MS: "250",
		});
		const restorePath = swapEnv({ PATH: fakeBin });
		try {
			const outcome = await saveSnapshot(generateNACA4("0012"), { now: 300 });
			if (outcome.ok) throw new Error("expected a hung-git failure");
			expect(outcome.reason).toMatch(/init.*timed out|timed out/i);

			const pid = Number(readFileSync(marker, "utf8").trim());
			expect(isProcessAlive(pid)).toBe(false);
		} finally {
			restorePath(); // real git back, SAME fresh dir for the retry
		}

		// The store dir exists (mkdir happened); real git then initializes it.
		expect(existsSync(freshDir)).toBe(true);
		const retry = await saveSnapshot(generateNACA4("0012"), { now: 400 });
		expect(retry.ok).toBe(true);
		expect(retry.committed).toBe(true);
		restoreDir();
		const log = spawnSync("git", ["log", "--oneline"], { cwd: freshDir, encoding: "utf-8" });
		expect(log.stdout).toContain("snapshot: NACA 0012");
	});
});

describe("concurrent save serialization", () => {
	test("fires in request order, one commit at a time — no racing commits, all ids unique", async () => {
		const orderDir = mkdtempSync(join(tmpdir(), "aerotui-snap-order-"));
		const restore = swapEnv({ AEROTUI_SNAPSHOT_DIR: orderDir });
		const af = generateNACA4("2412");
		try {
			// Five saves fired back-to-back WITHOUT awaiting — the queue must
			// serialize them in REQUEST order and each must land its own commit.
			const pending = [1000, 2000, 3000, 4000, 5000].map((now) =>
				saveSnapshot(af, { now }),
			);
			const outcomes = await Promise.all(pending);
			expect(outcomes.every((o) => o.ok && o.committed)).toBe(true);
			const okOutcomes = outcomes.filter(
				(o): o is Extract<SnapshotSaveOutcome, { ok: true }> => o.ok,
			);
			const ids = okOutcomes.map((o) => o.snapshot.id);
			expect(new Set(ids).size).toBe(5);
			expect(ids[0]).toBe("snap-1000-naca-2412");
			expect(ids[4]).toBe("snap-5000-naca-2412");

			// Commit order == request order (the id embeds the save epoch).
			const revs = spawnSync("git", ["rev-list", "--reverse", "HEAD"], {
				cwd: orderDir,
				encoding: "utf-8",
			}).stdout.trim().split("\n").filter(Boolean);
			const idOf = (rev: string): string =>
				spawnSync("git", ["show", "--name-only", "--format=", rev], {
					cwd: orderDir,
					encoding: "utf-8",
				}).stdout
					.trim()
					.split("\n")
					.find((f) => f.endsWith(".dat"))!
					.replace(".dat", "");
			const commitIds = revs.map(idOf);
			expect(commitIds).toEqual(ids);

			// Listing: newest first, all five present.
			const list = await listSnapshots();
			expect(list.map((s) => s.id)).toEqual([...ids].reverse());
		} finally {
			restore();
		}
	});

	test("two saves in the same millisecond with the same name nudge distinct ids", async () => {
		const sameDir = mkdtempSync(join(tmpdir(), "aerotui-snap-samems-"));
		const restore = swapEnv({ AEROTUI_SNAPSHOT_DIR: sameDir });
		try {
			const [a, b] = await Promise.all([
				saveSnapshot(generateNACA4("0012"), { now: 5000 }),
				saveSnapshot(generateNACA4("0012"), { now: 5000 }),
			]);
			if (!a.ok || !b.ok) throw new Error("expected both same-ms saves to land");
			expect(a.snapshot.id).toBe("snap-5000-naca-0012");
			expect(b.snapshot.id).toBe("snap-5000-naca-0012-1");
			const list = await listSnapshots();
			expect(list.map((s) => s.id).sort()).toEqual([
				"snap-5000-naca-0012",
				"snap-5000-naca-0012-1",
			]);
		} finally {
			restore();
		}
	});
});

describe("failure and compatibility", () => {
	test("a missing git binary fails soft: files written and listed, commit skipped", async () => {
		const emptyBin = mkdtempSync(join(tmpdir(), "aerotui-nogit-"));
		const nogitDir = mkdtempSync(join(tmpdir(), "aerotui-snap-nogit-"));
		initRealRepo(nogitDir);
		const restore = swapEnv({ AEROTUI_SNAPSHOT_DIR: nogitDir, PATH: emptyBin });
		try {
			const outcome = await saveSnapshot(generateNACA4("0012"), { now: 700 });
			expect(outcome.ok).toBe(true);
			expect(outcome.committed).toBe(false);
			expect(existsSync(join(nogitDir, "snap-700-naca-0012.dat"))).toBe(true);
			expect(existsSync(join(nogitDir, "snap-700-naca-0012.json"))).toBe(true);
			expect((await listSnapshots()).some((s) => s.id === "snap-700-naca-0012")).toBe(true);
		} finally {
			restore();
		}
	});

	test("old-format stores (legacy sidecars, no new fields) list and restore", async () => {
		const oldDir = mkdtempSync(join(tmpdir(), "aerotui-snap-old-"));
		initRealRepo(oldDir);
		// Hand-write a snapshot EXACTLY as the pre-async module did: .dat +
		// .json with id/name/savedAt/result/note, no parentId, no extras.
		const id = "snap-111-old-style";
		writeFileSync(
			join(oldDir, `${id}.dat`),
			exportAirfoilDat(generateNACA4("0012")),
			"utf8",
		);
		writeFileSync(
			join(oldDir, `${id}.json`),
			JSON.stringify(
				{
					id,
					name: "NACA 0012",
					savedAt: 111,
					note: "legacy note",
					result: { alpha: 5, CL: 0.4, CD: 0.01, CM: -0.02, source: "xfoil" },
				},
				null,
				2,
			),
			"utf8",
		);
		spawnSync("git", ["add", "-A"], { cwd: oldDir });
		spawnSync("git", ["commit", "-q", "-m", `snapshot: NACA 0012`], { cwd: oldDir });

		const restore = swapEnv({ AEROTUI_SNAPSHOT_DIR: oldDir });
		try {
			const list = await listSnapshots();
			expect(list.map((s) => s.id)).toEqual([id]);
			expect(list[0].name).toBe("NACA 0012");
			expect(list[0].note).toBe("legacy note");
			expect(list[0].result?.CL).toBe(0.4);
			expect(list[0].parentId).toBeUndefined();

			const restored = await restoreSnapshot(id);
			expect(restored?.coordinates?.x.length).toBeGreaterThan(50);
			expect(restored?.name).toContain("0012");
		} finally {
			restore();
		}
	});
});

describe("F7 key-handler guard (no sync I/O in the snapshot module)", () => {
	test("the module has no sync fs or sync git calls anywhere", () => {
		const src = readFileSync(
			join(import.meta.dir, "../../tui/design-snapshots.ts"),
			"utf8",
		);
		for (const banned of [
			"spawnSync",
			"existsSync",
			"readFileSync",
			"writeFileSync",
			"readdirSync",
			"mkdirSync",
			"renameSync",
			"rmSync",
			"chmodSync",
			"atomicWriteFileSync",
			'from "node:fs"',
		]) {
			expect(src).not.toContain(banned);
		}
		// The async primitives it must use instead.
		expect(src).toContain("fs/promises");
		expect(src).toContain("spawn(");
	});
});