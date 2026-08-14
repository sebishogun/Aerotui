/**
 * Design snapshot store — real git repo in a temp dir (AEROTUI_SNAPSHOT_DIR
 * override; the user's real store is never touched). CI has git.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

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
} from "../../tui/design-snapshots";
import { generateNACA4 } from "../../core/airfoil";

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
	test("save → list → restore round-trips geometry and metadata", () => {
		const af = generateNACA4("2412");
		const snap = saveSnapshot(af, {
			note: "tfac 1.2",
			now: 1000,
			result: { alpha: 5, CL: 0.8, CD: 0.01, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "analytical" },
		});
		const snap2 = saveSnapshot(generateNACA4("0012"), { now: 2000 });

		const list = listSnapshots();
		expect(list.map((s) => s.id)).toEqual([snap2.id, snap.id]); // newest first
		expect(list[1].note).toBe("tfac 1.2");
		expect(list[1].result?.CL).toBe(0.8);

		const restored = restoreSnapshot(snap.id);
		expect(restored?.coordinates?.x.length).toBeGreaterThan(50);
		expect(restored?.name).toContain("2412");
	});

	test("saves are real git commits", () => {
		const log = spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf-8" });
		expect(log.status).toBe(0);
		expect(log.stdout).toContain("snapshot: NACA 2412");
		expect(log.stdout.trim().split("\n").length).toBeGreaterThanOrEqual(2);
	});

	test("delete removes from the listing but stays in git history", () => {
		const victim = listSnapshots()[0];
		expect(deleteSnapshot(victim.id)).toBe(true);
		expect(listSnapshots().find((s) => s.id === victim.id)).toBeUndefined();
		expect(restoreSnapshot(victim.id)).toBeNull();
		const log = spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf-8" });
		expect(log.stdout).toContain(`delete snapshot ${victim.id}`);
		expect(deleteSnapshot(victim.id)).toBe(false); // already gone
	});
});

describe("updateSnapshotNote (git-versioned note edits)", () => {
	const gitCount = (): number =>
		Number(
			spawnSync("git", ["rev-list", "--count", "HEAD"], { cwd: dir, encoding: "utf-8" })
				.stdout.trim(),
		);

	test("rewrites only the sidecar, preserves every property, and commits exactly <id>.json", () => {
		const snap = saveSnapshot(generateNACA4("2412"), {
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

		const updated = updateSnapshotNote(snap.id, "new note");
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

	test("returns null for a missing sidecar and creates no commit", () => {
		const before = gitCount();
		expect(updateSnapshotNote("snap-999999-missing", "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("returns null for a corrupt sidecar — never a false success", () => {
		const victim = saveSnapshot(generateNACA4("0012"), { now: 4000 });
		writeFileSync(join(dir, `${victim.id}.json`), "{not json", "utf8");
		const before = gitCount();
		expect(updateSnapshotNote(victim.id, "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("returns null when the sidecar identity does not match the requested id", () => {
		const victim = saveSnapshot(generateNACA4("0012"), { now: 5000 });
		const jsonPath = join(dir, `${victim.id}.json`);
		const raw = JSON.parse(readFileSync(jsonPath, "utf8")) as Record<string, unknown>;
		writeFileSync(jsonPath, JSON.stringify({ ...raw, id: "someone-else" }, null, 2), "utf8");
		const before = gitCount();
		expect(updateSnapshotNote(victim.id, "x")).toBeNull();
		expect(gitCount()).toBe(before);
	});

	test("an empty note clears the note and still commits the update", () => {
		const snap = saveSnapshot(generateNACA4("2412"), { note: "has note", now: 6000 });
		const updated = updateSnapshotNote(snap.id, "");
		expect(updated?.note).toBe("");
		const raw = JSON.parse(
			readFileSync(join(dir, `${snap.id}.json`), "utf8"),
		) as Record<string, unknown>;
		expect(raw.note).toBe("");
		expect(listSnapshots().find((s) => s.id === snap.id)?.note).toBe("");
		const log = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf-8" });
		expect(log.stdout.trim()).toBe(`snapshot note: ${snap.name}`);
	});

	test("a filesystem write failure surfaces as null, never a false success", () => {
		// Root bypasses permission checks, so the write can't be forced to fail.
		if (process.getuid?.() === 0) return;
		const victim = saveSnapshot(generateNACA4("0012"), { now: 7000 });
		chmodSync(dir, 0o555); // read-only: the atomic temp write must fail
		try {
			const before = gitCount();
			expect(updateSnapshotNote(victim.id, "nope")).toBeNull();
			expect(gitCount()).toBe(before);
		} finally {
			chmodSync(dir, 0o755);
		}
	});
});
