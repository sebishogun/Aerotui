/**
 * Design snapshot store — real git repo in a temp dir (AEROTUI_SNAPSHOT_DIR
 * override; the user's real store is never touched). CI has git.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
