/**
 * F5: abort/timeout must terminate the ENTIRE detached process group with
 * bounded escalation (SIGTERM → grace → SIGKILL), clean up listeners/timers,
 * and never touch the test process group. Uses real `sleep` children (never a
 * solver) spawned detached, and pidfiles to prove no survivor remains.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { getEventListeners } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBashScript, __setSpawnForTests } from "../../integrations/openfoam/service";

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

/** A pid is dead when kill(pid, 0) throws ESRCH — retried (kill+reap is async). */
async function assertPidDead(pid: number, label: string): Promise<void> {
	for (let i = 0; i < 30; i++) {
		try {
			process.kill(pid, 0);
			await sleep(50);
		} catch {
			return;
		}
	}
	throw new Error(`${label} (pid ${pid}) is still alive after the kill`);
}

afterEach(() => {
	__setSpawnForTests(null);
});

describe("runBashScript abort kill-tree (F5)", () => {
	test("abort SIGTERMs the whole detached group; grandchildren die; listeners cleaned", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cfd-abort-"));
		const pidFile = join(dir, "pids");
		const ac = new AbortController();
		const run = runBashScript(
			`echo $$ > '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; wait`,
			{ signal: ac.signal, graceMs: 5000 },
		);
		await sleep(300);
		ac.abort();
		const r = await run;
		expect(r.code).toBeNull();
		expect(r.timedOut).toBe(false);
		const pids = readFileSync(pidFile, "utf8").trim().split("\n").map(Number);
		expect(pids.length).toBe(3); // bash + two sleeps
		for (const pid of pids) await assertPidDead(pid, "group member");
		// The abort listener was removed on close — nothing left to fire later.
		expect(getEventListeners(ac.signal, "abort").length).toBe(0);
		rmSync(dir, { recursive: true, force: true });
	}, 15000);

	test("escalates to SIGKILL when the group ignores SIGTERM", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cfd-abort-esc-"));
		const pidFile = join(dir, "pids");
		const ac = new AbortController();
		const run = runBashScript(
			`trap '' TERM; echo $$ > '${pidFile}'; sleep 300 & echo $! >> '${pidFile}'; wait`,
			{ signal: ac.signal, graceMs: 150 },
		);
		await sleep(200);
		ac.abort();
		const r = await run;
		// The SIGTERM was ignored by the whole group (trap '' TERM is inherited
		// by the sleep children), so only the SIGKILL could have ended it.
		expect(r.signal).toBe("SIGKILL");
		const pids = readFileSync(pidFile, "utf8").trim().split("\n").map(Number);
		for (const pid of pids) await assertPidDead(pid, "escalation victim");
		rmSync(dir, { recursive: true, force: true });
	}, 15000);

	test("timeout caps a hanging script and kills the group", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cfd-abort-timeout-"));
		const pidFile = join(dir, "pids");
		const lines: string[] = [];
		const r = await runBashScript(
			`echo $$ > '${pidFile}'; echo starting; sleep 300`,
			{ timeoutMs: 250, graceMs: 100, onLog: (l) => lines.push(l) },
		);
		expect(r.timedOut).toBe(true);
		expect(r.code).toBeNull();
		expect(lines).toContain("starting");
		await assertPidDead(Number(readFileSync(pidFile, "utf8").trim()), "timeout victim");
		rmSync(dir, { recursive: true, force: true });
	}, 15000);

	test("a pre-aborted signal rejects without spawning", async () => {
		let spawns = 0;
		__setSpawnForTests((() => {
			spawns++;
			throw new Error("should not spawn");
		}) as unknown as typeof import("node:child_process").spawn);
		const ac = new AbortController();
		ac.abort();
		await expect(runBashScript("sleep 300", { signal: ac.signal })).rejects.toThrow(/cancelled/);
		expect(spawns).toBe(0);
	});

	test("streams lines through onLog and flushes the final partial line", async () => {
		const lines: string[] = [];
		await runBashScript("printf 'one\\ntwo\\npartial'", { onLog: (l) => lines.push(l) });
		expect(lines).toEqual(["one", "two", "partial"]);
	});
});