/**
 * CLI terminal-signal abort spec (round-2 audit finding):
 *  - createTerminalAbort registers SIGINT+SIGTERM, aborts ONCE, and dispose()
 *    always removes both listeners — no persistent global listeners.
 *  - withTerminalAbort (the wrapper every OpenFOAM-facing CLI command uses)
 *    threads the scoped signal into the detached solver/VTK process group, so
 *    Ctrl-C kills the whole tree instead of orphaning it, and removes the
 *    listeners in finally.
 *  - Exit semantics: 130 for SIGINT, 143 for SIGTERM; polar cancellation
 *    retains completed points + an explicit cancelled summary.
 *
 * Signals are emitted on a FAKE EventEmitter only — the test runner's process
 * group is never signalled. Kill-tree fixtures are detached bash + sleep
 * grandchildren (never a real solver, no OpenFOAM).
 */
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test } from "bun:test";
import { EventEmitter, getEventListeners } from "node:events";
import { homedir } from "node:os";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";
import { analyze, generatePolar } from "../../analysis/router";
import {
	runBashScript,
	__setOpenFOAMStatusForTests,
	__setSpawnForTests,
} from "../../integrations/openfoam/service";
import {
	createTerminalAbort,
	interruptedExitCode,
	polarExitDisposition,
	renderFoamPolar,
	reportInterrupted,
	withTerminalAbort,
} from "../../cli/abort";

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

async function assertPidDead(pid: number, label: string): Promise<void> {
	for (let i = 0; i < 30; i++) {
		try {
			process.kill(pid, 0);
			await sleep(50);
		} catch {
			return;
		}
	}
	throw new Error(`${label} (pid ${pid}) is still alive`);
}

/** A cancelled polar: 2 of 4 requested points completed, then aborted. */
function cancelledPolar(): Polar {
	return {
		airfoil: generateNACA4("2412"),
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		source: "openfoam",
		timestamp: new Date(),
		cancelled: true,
		convergenceStats: { totalPoints: 4, convergedPoints: 2, failedAlphas: [] },
		points: [
			{ alpha: -2, CL: 0.1, CD: 0.012, CM: -0.02, Top_Xtr: 0, Bot_Xtr: 0, source: "openfoam", converged: true },
			{ alpha: 0, CL: 0.32, CD: 0.0098, CM: -0.03, Top_Xtr: 0, Bot_Xtr: 0, source: "openfoam", converged: true },
		],
	};
}

describe("createTerminalAbort", () => {
	test("registers SIGINT+SIGTERM listeners and removes BOTH on dispose (no leaks)", () => {
		const emitter = new EventEmitter();
		const term = createTerminalAbort(emitter);
		expect(getEventListeners(emitter, "SIGINT").length).toBe(1);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(1);
		term.dispose();
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
		// dispose is idempotent — a second call must not throw or re-add.
		term.dispose();
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
	});

	test("defaults to the real process emitter and leaves no global listeners after dispose", () => {
		const sigintBefore = getEventListeners(process, "SIGINT").length;
		const sigtermBefore = getEventListeners(process, "SIGTERM").length;
		const term = createTerminalAbort();
		expect(getEventListeners(process, "SIGINT").length).toBe(sigintBefore + 1);
		expect(getEventListeners(process, "SIGTERM").length).toBe(sigtermBefore + 1);
		term.dispose();
		expect(getEventListeners(process, "SIGINT").length).toBe(sigintBefore);
		expect(getEventListeners(process, "SIGTERM").length).toBe(sigtermBefore);
	});

	test("aborts ONCE on SIGINT and reports the SIGINT exit convention (130)", () => {
		const emitter = new EventEmitter();
		const term = createTerminalAbort(emitter);
		expect(term.signal.aborted).toBe(false);
		emitter.emit("SIGINT");
		expect(term.signal.aborted).toBe(true);
		expect(term.terminatedBy).toBe("SIGINT");
		expect(term.exitCode()).toBe(130);
		// A second SIGINT or a late SIGTERM must not change the disposition.
		emitter.emit("SIGINT");
		emitter.emit("SIGTERM");
		expect(term.terminatedBy).toBe("SIGINT");
		expect(term.exitCode()).toBe(130);
	});

	test("SIGTERM equivalence: aborts once and reports the SIGTERM convention (143)", () => {
		const emitter = new EventEmitter();
		const term = createTerminalAbort(emitter);
		emitter.emit("SIGTERM");
		expect(term.signal.aborted).toBe(true);
		expect(term.terminatedBy).toBe("SIGTERM");
		expect(term.exitCode()).toBe(143);
		emitter.emit("SIGINT");
		expect(term.terminatedBy).toBe("SIGTERM");
	});

	test("reportInterrupted/interruptedExitCode are the documented strings and codes", () => {
		expect(interruptedExitCode("SIGINT")).toBe(130);
		expect(interruptedExitCode("SIGTERM")).toBe(143);
		expect(reportInterrupted("SIGINT")).toBe("Interrupted (SIGINT)");
		expect(reportInterrupted("SIGTERM")).toBe("Interrupted (SIGTERM)");
	});
});

describe("withTerminalAbort (the CLI-facing wrapper)", () => {
	test("resolves clean work and removes both listeners in finally", async () => {
		const emitter = new EventEmitter();
		const outcome = await withTerminalAbort(async (term) => {
			expect(term.signal.aborted).toBe(false);
			return 42;
		}, emitter);
		expect(outcome.interrupted).toBe(false);
		expect(outcome.result).toBe(42);
		expect(outcome.terminatedBy).toBeNull();
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
	});

	test("rethrows non-abort errors unchanged and still disposes", async () => {
		const emitter = new EventEmitter();
		await expect(
			withTerminalAbort(async () => {
				throw new Error("boom");
			}, emitter),
		).rejects.toThrow("boom");
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
	});

	test("an abort during work reports interrupted (no throw, no stack noise) and disposes", async () => {
		const emitter = new EventEmitter();
		const run = withTerminalAbort(async (term) => {
			await sleep(500);
			if (term.signal.aborted) throw new Error("OpenFOAM run cancelled");
			return "done";
		}, emitter);
		emitter.emit("SIGINT");
		const outcome = await run;
		expect(outcome.interrupted).toBe(true);
		expect(outcome.terminatedBy).toBe("SIGINT");
		expect(outcome.result).toBeNull();
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
	});

	test("SIGINT propagation kills the detached bash group AND its grandchildren", async () => {
		const emitter = new EventEmitter();
		const dir = mkdtempSync(join(tmpdir(), "cli-abort-int-"));
		const pidFile = join(dir, "pids");
		const pending = withTerminalAbort(async (term) => {
			const r = await runBashScript(
				`echo $$ > '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; wait`,
				{ signal: term.signal, graceMs: 5000 },
			);
			return r;
		}, emitter);
		await sleep(300);
		emitter.emit("SIGINT");
		const outcome = await pending;
		expect(outcome.interrupted).toBe(true);
		expect(outcome.terminatedBy).toBe("SIGINT");
		const r = outcome.result;
		expect(r?.code).toBeNull();
		const pids = readFileSync(pidFile, "utf8").trim().split("\n").map(Number);
		expect(pids.length).toBe(3); // bash + two sleep grandchildren
		for (const pid of pids) await assertPidDead(pid, "group member");
		expect(getEventListeners(emitter, "SIGINT").length).toBe(0);
		expect(getEventListeners(emitter, "SIGTERM").length).toBe(0);
		rmSync(dir, { recursive: true, force: true });
	}, 15000);

	test("SIGTERM equivalence: same kill-tree propagation, 143 disposition", async () => {
		const emitter = new EventEmitter();
		const dir = mkdtempSync(join(tmpdir(), "cli-abort-term-"));
		const pidFile = join(dir, "pids");
		const pending = withTerminalAbort(async (term) => {
			const r = await runBashScript(
				`echo $$ > '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; wait`,
				{ signal: term.signal, graceMs: 5000 },
			);
			return r;
		}, emitter);
		await sleep(300);
		emitter.emit("SIGTERM");
		const outcome = await pending;
		expect(outcome.interrupted).toBe(true);
		expect(outcome.terminatedBy).toBe("SIGTERM");
		const pids = readFileSync(pidFile, "utf8").trim().split("\n").map(Number);
		expect(pids.length).toBe(2);
		for (const pid of pids) await assertPidDead(pid, "group member");
		rmSync(dir, { recursive: true, force: true });
	}, 15000);
});

describe("polar cancellation output + exit semantics", () => {
	test("polarExitDisposition: cancelled polar keeps the interrupted status over retained points", () => {
		expect(polarExitDisposition(cancelledPolar(), "SIGINT")).toEqual({ code: 130, interrupted: true });
		expect(polarExitDisposition(cancelledPolar(), "SIGTERM")).toEqual({ code: 143, interrupted: true });
	});

	test("polarExitDisposition: completed polar exits 0; empty non-cancelled exits 1", () => {
		const done = cancelledPolar();
		done.cancelled = undefined;
		expect(polarExitDisposition(done, null)).toEqual({ code: 0, interrupted: false });
		const empty: Polar = {
			...done,
			points: [],
			cancelled: undefined,
			convergenceStats: { totalPoints: 4, convergedPoints: 0, failedAlphas: [0, 2] },
		};
		expect(polarExitDisposition(empty, null)).toEqual({ code: 1, interrupted: false });
		const cancelledEmpty: Polar = { ...empty, cancelled: true };
		expect(polarExitDisposition(cancelledEmpty, "SIGINT")).toEqual({ code: 130, interrupted: true });
	});

	test("renderFoamPolar prints RETAINED completed points + failure count + explicit cancelled summary", () => {
		const text = renderFoamPolar(cancelledPolar(), "NACA 2412");
		// The two retained (completed) points are shown...
		expect(text).toContain("NACA 2412 polar (OpenFOAM RANS)");
		expect(text).toContain("-2.0");
		expect(text).toContain("0.0");
		expect(text).toContain("2 of 4 points completed");
		// ...with the explicit cancelled indicator — nothing discarded silently.
		expect(text).toContain("cancelled — kept the completed points above");
	});

	test("renderFoamPolar for a completed polar carries no cancelled note", () => {
		const done = cancelledPolar();
		done.cancelled = undefined;
		done.convergenceStats = { totalPoints: 4, convergedPoints: 2, failedAlphas: [0, 2] };
		const text = renderFoamPolar(done, "NACA 2412");
		expect(text).toContain("2 diverged/failed");
		expect(text).not.toContain("cancelled");
	});
});

describe("router threads the CLI signal into the OpenFOAM calls", () => {
	const FAKE_STATUS = {
		available: true,
		version: "test",
		bashrc: "/fake/bashrc",
		tutorialsDir: "/fake/tutorials",
		paraviewAvailable: false,
	};

	// The router tests may create managed case dirs (before the pre-aborted
	// signal rejects) — they must land in a TEMPORARY AEROTUI_HOME, never the
	// host data dir. The host runs root is snapshotted and asserted unchanged.
	const realRunsRoot = join(homedir(), ".aerotui", "openfoam", "runs");
	let realCaseDirsBefore = new Set<string>();
	let isoHome: string;

	beforeAll(() => {
		try {
			realCaseDirsBefore = new Set(
				readdirSync(realRunsRoot).filter((n) => n.startsWith("case-")),
			);
		} catch {
			realCaseDirsBefore = new Set();
		}
	});

	beforeEach(() => {
		isoHome = mkdtempSync(join(tmpdir(), "aerotui-ta-iso-"));
		process.env.AEROTUI_HOME = isoHome;
		__setOpenFOAMStatusForTests(FAKE_STATUS);
	});

	afterEach(() => {
		__setOpenFOAMStatusForTests(null);
		__setSpawnForTests(null);
		delete process.env.AEROTUI_HOME;
		if (isoHome) rmSync(isoHome, { recursive: true, force: true });
	});

	afterAll(() => {
		// Proof of isolation: the tests must never have created a case dir in
		// the REAL (default) data dir. Nothing there is touched or deleted.
		let now: string[] = [];
		try {
			now = readdirSync(realRunsRoot).filter((n) => n.startsWith("case-"));
		} catch {
			now = [];
		}
		const added = now.filter((n) => !realCaseDirsBefore.has(n));
		expect(added).toEqual([]);
	});

	test("a pre-aborted terminal signal rejects a single-point solve before any spawn", async () => {
		// Fake child: if the signal were NOT threaded, the solve would "run" and
		// resolve — the test would fail. With threading, the pre-aborted signal
		// rejects before any spawn (fake or real).
		let spawns = 0;
		__setSpawnForTests((() => {
			spawns++;
			throw new Error("must not spawn");
		}) as unknown as typeof import("node:child_process").spawn);
		const ac = new AbortController();
		ac.abort();
		await expect(
			analyze(generateNACA4("2412"), { alpha: 5, Re: 1e6, Mach: 0 }, { engine: "openfoam", signal: ac.signal }),
		).rejects.toThrow(/cancelled/);
		expect(spawns).toBe(0);
		// The case dir the run created lives under the TEMP home, not the host.
		const tempRuns = readdirSync(join(isoHome, "openfoam", "runs")).filter((n) =>
			n.startsWith("case-"),
		);
		expect(tempRuns.length).toBe(1);
	});

	test("a pre-aborted terminal signal yields a cancelled polar, not a fake completion", async () => {
		let spawns = 0;
		__setSpawnForTests((() => {
			spawns++;
			throw new Error("must not spawn");
		}) as unknown as typeof import("node:child_process").spawn);
		const ac = new AbortController();
		ac.abort();
		const polar = await generatePolar(
			generateNACA4("2412"),
			{ start: 0, end: 4, step: 2 },
			1e6,
			{ engine: "openfoam", signal: ac.signal },
		);
		expect(polar.cancelled).toBe(true);
		expect(polar.points).toEqual([]);
		expect(spawns).toBe(0);
		// The pre-aborted polar loop breaks before any point — no case dir was
		// created anywhere, and certainly none in the host data dir.
		let tempRuns: string[] = [];
		try {
			tempRuns = readdirSync(join(isoHome, "openfoam", "runs")).filter((n) =>
				n.startsWith("case-"),
			);
		} catch {
			tempRuns = [];
		}
		expect(tempRuns).toEqual([]);
	});
});