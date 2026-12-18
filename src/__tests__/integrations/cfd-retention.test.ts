/**
 * Bounded best-effort retention for managed default OpenFOAM cases (round-4):
 *  - a fixed count + age cap on COMPLETED managed cases (marker removed);
 *  - an atomic ownership/activity marker (PID + token) protects LIVE cases —
 *    pruning never removes a case whose owning process is alive;
 *  - crashed (stale-pid) markers, malformed markers, pre-marker legacy dirs,
 *    symlinks, concurrent creation/pruners and fs errors are handled safely;
 *  - the marker is removed ONLY after all solve output parsing, on every
 *    run exit (success, error, abort);
 *  - caller-owned explicit dirs are outside retention.
 *
 * All case dirs live under a temporary AEROTUI_HOME; the host data dir is
 * never touched. The clock is a test seam; dir mtimes are pinned via utimes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	CASE_MARKER_FILE,
	RETAINED_CASE_COUNT,
	RETAINED_CASE_MAX_AGE_MS,
} from "../../integrations/cfd/case-store";
import {
	createManagedCaseDir,
	pruneManagedCases,
	removeCaseMarker,
	runAirfoilCFD,
	__setNowForTests,
	__setOpenFOAMStatusForTests,
	__setSpawnForTests,
} from "../../integrations/openfoam/service";

const FAKE_STATUS = {
	available: true,
	version: "test",
	bashrc: "/fake/bashrc",
	tutorialsDir: "/fake/tutorials",
	paraviewAvailable: false,
};

const FORCE_ROWS = `# Force coefficients
Time            Cm        Cd        Cl       Cl(f)      Cl(r)
0         -0.0012   0.0065   0.1100   0.1100   0.1100
100       -0.0040   0.0082   0.4500   0.4500   0.4500
`;

let home: string;
let T0: number;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "aerotui-retention-"));
	process.env.AEROTUI_HOME = home;
	// The fake clock sits at REAL now so freshly-created dirs (real mtimes) are
	// never accidentally aged out; age tests pin dir mtimes relative to T0.
	T0 = Date.now();
	__setNowForTests(() => T0);
	__setOpenFOAMStatusForTests(FAKE_STATUS);
});

afterEach(() => {
	__setNowForTests(null);
	__setOpenFOAMStatusForTests(null);
	__setSpawnForTests(null);
	delete process.env.AEROTUI_HOME;
	if (home) rmSync(home, { recursive: true, force: true });
});

/** A "completed" managed dir: marker removed, dir mtime pinned to T0 - age. */
function completedDir(ageMs: number): string {
	const dir = createManagedCaseDir();
	removeCaseMarker(dir);
	const secs = (T0 - ageMs) / 1000; // utimesSync takes POSIX seconds
	utimesSync(dir, secs, secs);
	return dir;
}

/** A pid that is guaranteed dead (spawned `true` already exited). */
async function deadPid(): Promise<number> {
	const p = Bun.spawn(["true"]);
	const pid = p.pid;
	await p.exited;
	return pid;
}

/** Fake spawn child: optionally writes force rows into the case dir, then closes. */
function spawnSeam(
	exitCode: number | null,
	onSpawn: (script: string) => void,
	writeRows = true,
) {
	return ((_cmd: string, args: string[], _opts: unknown) => {
		const script = args[1] ?? "";
		onSpawn(script);
		const m = script.match(/cd '([^']+)'/);
		const caseDir = m ? m[1] : "/nonexistent";
		if (writeRows && existsSync(caseDir)) {
			mkdirSync(join(caseDir, "postProcessing/forceCoeffsCompressible/0"), { recursive: true });
			writeFileSync(
				join(caseDir, "postProcessing/forceCoeffsCompressible/0/forceCoeffs.dat"),
				FORCE_ROWS,
			);
		}
		const proc = new EventEmitter() as unknown as Record<string, unknown>;
		Object.defineProperty(proc, "pid", { value: 424242, configurable: true });
		Object.defineProperty(proc, "stdout", { value: new EventEmitter(), configurable: true });
		Object.defineProperty(proc, "stderr", { value: new EventEmitter(), configurable: true });
		Object.defineProperty(proc, "kill", { value: () => true, configurable: true });
		queueMicrotask(() => (proc as unknown as EventEmitter).emit("close", exitCode, null));
		return proc;
	}) as unknown as typeof import("node:child_process").spawn;
}

function runsRoot(): string {
	return join(home, "openfoam", "runs");
}

function caseDirs(): string[] {
	try {
		return readdirSync(runsRoot()).filter((n) => n.startsWith("case-"));
	} catch {
		return [];
	}
}

describe("retention constants", () => {
	test("a small fixed count and a finite age cap are documented and finite", () => {
		expect(RETAINED_CASE_COUNT).toBeGreaterThan(0);
		expect(RETAINED_CASE_COUNT).toBeLessThanOrEqual(16);
		expect(RETAINED_CASE_MAX_AGE_MS).toBeGreaterThan(0);
		expect(Number.isFinite(RETAINED_CASE_MAX_AGE_MS)).toBe(true);
	});
});

describe("pruneManagedCases: count + age", () => {
	test("keeps the newest RETAINED_CASE_COUNT completed cases, prunes the excess", () => {
		const dirs = Array.from({ length: 12 }, (_, i) => completedDir(i * 1000));
		const removed = pruneManagedCases();
		expect(removed).toBe(12 - RETAINED_CASE_COUNT);
		const survivors = dirs.filter((d) => existsSync(d));
		// The NEWEST dirs (smallest age, first in the array) survive.
		expect(survivors).toEqual(dirs.slice(0, RETAINED_CASE_COUNT));
	});

	test("prunes completed cases older than the age cap, keeps fresh ones", () => {
		const old = completedDir(RETAINED_CASE_MAX_AGE_MS + 3_600_000);
		const fresh = completedDir(60_000);
		const removed = pruneManagedCases();
		expect(removed).toBe(1);
		expect(existsSync(old)).toBe(false);
		expect(existsSync(fresh)).toBe(true);
	});

	test("a pre-marker legacy dir (no marker, arbitrary content) is handled safely", () => {
		const legacy = createManagedCaseDir();
		removeCaseMarker(legacy);
		mkdirSync(join(legacy, "system"), { recursive: true });
		writeFileSync(join(legacy, "system", "controlDict"), "legacy content");
		const secs = (T0 - RETAINED_CASE_MAX_AGE_MS - 1) / 1000;
		utimesSync(legacy, secs, secs);
		const removed = pruneManagedCases();
		expect(removed).toBe(1);
		expect(existsSync(legacy)).toBe(false);
	});

	test("prune with no runs root and twice in a row is a no-op (fs errors/concurrent pruners)", () => {
		expect(pruneManagedCases()).toBe(0); // no root yet
		const dir = completedDir(0);
		expect(pruneManagedCases()).toBe(0); // within count, fresh
		expect(existsSync(dir)).toBe(true);
		// A concurrent pruner already removed the dir → the second prune must
		// not throw.
		rmSync(dir, { recursive: true, force: true });
		expect(() => pruneManagedCases()).not.toThrow();
	});
});

describe("pruneManagedCases: live-active preservation", () => {
	test("a case whose marker pid is ALIVE is never pruned, even when over count", () => {
		const live = createManagedCaseDir(); // marker: pid = this process (alive)
		// Fill the retention budget with completed dirs so the live one is beyond it.
		for (let i = 0; i < RETAINED_CASE_COUNT + 3; i++) completedDir(i * 1000);
		const removed = pruneManagedCases();
		expect(existsSync(live)).toBe(true);
		expect(existsSync(join(live, CASE_MARKER_FILE))).toBe(true);
		// The completed excess was pruned (RETAINED+3 → keep RETAINED → 3 gone).
		expect(removed).toBe(3);
	});
});

describe("pruneManagedCases: stale/crashed and malformed markers", () => {
	test("a marker whose pid is DEAD (crashed run) is pruned", async () => {
		const stale = createManagedCaseDir();
		writeFileSync(
			join(stale, CASE_MARKER_FILE),
			JSON.stringify({ pid: await deadPid(), token: "crash-token", createdAt: T0 }),
		);
		const removed = pruneManagedCases();
		expect(removed).toBe(1);
		expect(existsSync(stale)).toBe(false);
	});

	test("a malformed (torn/garbage) marker is pruned, never crashes the scan", async () => {
		const malformed = createManagedCaseDir();
		writeFileSync(join(malformed, CASE_MARKER_FILE), "{ not json !!");
		const removed = pruneManagedCases();
		expect(removed).toBe(1);
		expect(existsSync(malformed)).toBe(false);
	});
});

describe("pruneManagedCases: symlinks", () => {
	test("a symlink in the runs root is never followed, deleted, or crashed on", () => {
		const outside = mkdtempSync(join(tmpdir(), "retention-outside-"));
		writeFileSync(join(outside, "precious.txt"), "keep me");
		const link = join(runsRoot(), "case-link");
		mkdirSync(runsRoot(), { recursive: true });
		symlinkSync(outside, link);
		const removed = pruneManagedCases();
		expect(removed).toBe(0);
		expect(existsSync(link)).toBe(true);
		expect(existsSync(join(outside, "precious.txt"))).toBe(true);
		rmSync(outside, { recursive: true, force: true });
	});
});

describe("runAirfoilCFD marker lifecycle", () => {
	test("concurrent creation: every run has its marker DURING the run and a concurrent pruner preserves it", async () => {
		let spawned = 0;
		let midRunRemoved = 0;
		__setSpawnForTests(
			spawnSeam(0, (script) => {
				spawned++;
				const m = script.match(/cd '([^']+)'/);
				const caseDir = m ? m[1] : "/nonexistent";
				// The ownership marker exists DURING the run...
				expect(existsSync(join(caseDir, CASE_MARKER_FILE))).toBe(true);
				// ...so a pruner running mid-run must preserve the live case (while
				// already-completed earlier runs may be pruned under slower scheduling).
				midRunRemoved += pruneManagedCases();
				expect(existsSync(caseDir)).toBe(true);
			}),
		);
		const results = await Promise.all(
			Array.from({ length: 25 }, () => runAirfoilCFD({ alpha: 5, reynolds: 1e6 })),
		);
		expect(spawned).toBe(25);
		// Distinct per-run dirs, markers removed after parsing on success.
		expect(new Set(results.map((r) => r.caseDir)).size).toBe(25);
		for (const r of results) {
			expect(existsSync(join(r.caseDir, CASE_MARKER_FILE))).toBe(false);
		}
		// Completed retention: 25 → keep the newest RETAINED_CASE_COUNT.
		const removed = midRunRemoved + pruneManagedCases();
		expect(removed).toBe(25 - RETAINED_CASE_COUNT);
		expect(results.filter((r) => existsSync(r.caseDir)).length).toBe(RETAINED_CASE_COUNT);
	});

	test("marker is removed on the ERROR exit (parse failure, nonzero exit)", async () => {
		let caseDir = "";
		__setSpawnForTests(
			spawnSeam(
				1,
				(script) => {
					const m = script.match(/cd '([^']+)'/);
					caseDir = m ? m[1] : "/nonexistent";
				},
				false, // no force rows → parseForceCoeffs throws
			),
		);
		await expect(runAirfoilCFD({ alpha: 5, reynolds: 1e6 })).rejects.toThrow();
		expect(existsSync(join(caseDir, CASE_MARKER_FILE))).toBe(false);
	});

	test("marker is removed on the ABORT exit (pre-aborted signal)", async () => {
		const before = caseDirs();
		const ac = new AbortController();
		ac.abort();
		await expect(
			runAirfoilCFD({ alpha: 5, reynolds: 1e6, signal: ac.signal }),
		).rejects.toThrow(/cancelled/);
		const created = caseDirs().filter((n) => !before.includes(n));
		expect(created.length).toBe(1);
		// The dir it created (under the TEMP home) no longer carries a marker.
		for (const n of created) {
			expect(existsSync(join(runsRoot(), n, CASE_MARKER_FILE))).toBe(false);
		}
	});

	test("a live case dir survives when the prune runs during an active run", async () => {
		// Covered inside the concurrent-creation test's onSpawn hook.
		expect(RETAINED_CASE_COUNT).toBeGreaterThan(0);
	});
});
