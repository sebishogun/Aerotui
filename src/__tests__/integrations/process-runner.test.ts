/**
 * F2 — process-tree termination.
 *
 * The AI CLI installer and the system dependency installer kill only the direct
 * child on timeout (`proc.kill("SIGTERM")`), leaving `sh -c "…"` grandchildren
 * running forever (a timed-out `apt install` / `bun install -g` keeps its
 * subprocesses alive). A shared runner must: spawn in its own process group,
 * TERM the whole group, escalate to KILL after a bounded grace, clean every
 * timer/listener, and on Windows use `taskkill /pid <pid> /T /F`.
 *
 * Tests use harmless `sleep` grandchildren only — no package managers.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	killProcessTree,
	runCommandTree,
	runCommandTreeArgv,
	type RunCommandTreeOptions,
} from "../../integrations/process-runner";

test("argv checks deliver literal bounded input and close stdin", async () => {
	const input = "NACA 0012\nALFA 2\nQUIT\n$literal `text`\n";
	const result = await runCommandTreeArgv({ args: [process.execPath, "-e", "process.stdout.write(await Bun.stdin.text())"], input, timeout: 2000, maxOutputBytes: 4096 });
	expect(result.success).toBe(true);
	expect(result.stdout).toBe(input);
});

test("argv checks use their supplied child environment without changing the parent", async () => {
	const before = process.env.AEROTUI_SYNTHETIC_INPUT_TEST;
	const result = await runCommandTreeArgv({ args: [process.execPath, "-e", "process.stdout.write(process.env.AEROTUI_SYNTHETIC_INPUT_TEST ?? 'unset')"], env: { ...process.env, AEROTUI_SYNTHETIC_INPUT_TEST: "owned-child" }, stdin: "ignore", timeout: 2000, maxOutputBytes: 4096 });
	expect(result.success).toBe(true);
	expect(result.stdout).toBe("owned-child");
	expect(process.env.AEROTUI_SYNTHETIC_INPUT_TEST).toBe(before);
});

test("an explicitly empty input immediately delivers EOF", async () => {
	const result = await runCommandTreeArgv({ args: [process.execPath, "-e", "process.stdout.write(String((await Bun.stdin.arrayBuffer()).byteLength))"], input: "", timeout: 2000, maxOutputBytes: 1024 });
	expect(result.success).toBe(true);
	expect(result.stdout).toBe("0");
});

test("binary command input preserves exact bytes", async () => {
	const result = await runCommandTreeArgv({ args: [process.execPath, "-e", "process.stdout.write(Buffer.from(await Bun.stdin.arrayBuffer()).toString('hex'))"], input: Uint8Array.from([0, 1, 254, 255]), timeout: 2000, maxOutputBytes: 1024 });
	expect(result.success).toBe(true);
	expect(result.stdout).toBe("0001feff");
});

(process.platform === "win32" ? test.skip : test)("a child closing stdin early reports input failure and is terminated", async () => {
	// Read one byte before closing so input is flowing when the reader goes
	// away. Closing during spawn races Bun's stdin setup: it can report the
	// write as finished instead of emitting EPIPE. No sleep-based handshake.
	const result = await runCommandTreeArgv({ args: ["/bin/sh", "-c", "head -c 1 >/dev/null; exec 0<&-; sleep 10"], input: "x".repeat(1024 * 1024), timeout: 3000, killGraceMs: 50, maxOutputBytes: 1024 });
	expect(result.success).toBe(false);
	expect(result.inputFailed).toBe(true);
	expect(result.timedOut).toBe(false);
});

(process.platform === "win32" ? test.skip : test)("a child closing stdin after a partial drain still reports input failure", async () => {
	// Writing to stderr between the initial read and closing stdin widens the
	// partial-drain window where single-shot stdin.end(1 MiB) can silently finish
	// in Bun 1.3.x without emitting EPIPE.
	const result = await runCommandTreeArgv({ args: ["/bin/sh", "-c", "head -c 1 >/dev/null; echo drained >&2; exec 0<&-; sleep 10"], input: "x".repeat(1024 * 1024), timeout: 3000, killGraceMs: 50, maxOutputBytes: 1024 });
	expect(result.success).toBe(false);
	expect(result.inputFailed).toBe(true);
	expect(result.timedOut).toBe(false);
});

test("oversized stdin is rejected before starting a process", async () => {
	let launched = false;
	const result = await runCommandTreeArgv({ args: ["unused"], input: "x".repeat(1024 * 1024 + 1), spawnFn: () => { launched = true; throw new Error("must not launch"); } });
	expect(launched).toBe(false);
	expect(result.success).toBe(false);
	expect(result.inputFailed).toBe(true);
});

test("cancellation also owns a child that never reads supplied input", async () => {
	const controller = new AbortController();
	let started!: () => void;
	const ready = new Promise<void>(resolve => { started = resolve; });
	const pending = runCommandTreeArgv({ args: [process.execPath, "-e", "process.stdout.write('ready'); setInterval(() => {}, 1000)"], input: "x".repeat(1024 * 1024), signal: controller.signal, killGraceMs: 50, timeout: 2000, maxOutputBytes: 1024, onOutput: () => started() });
	await ready;
	controller.abort();
	expect((await pending).cancelled).toBe(true);
});

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function readPids(pidfile: string): number[] {
	return readFileSync(pidfile, "utf-8")
		.trim()
		.split("\n")
		.map((s) => Number(s.trim()))
		.filter((n) => Number.isFinite(n) && n > 0);
}

async function waitForDead(pids: number[], deadlineMs = 4000): Promise<void> {
	const start = Date.now();
	while (pids.some(isAlive)) {
		if (Date.now() - start > deadlineMs) {
			throw new Error(`processes still alive after ${deadlineMs}ms: ${pids.filter(isAlive).join(", ")}`);
		}
		await Bun.sleep(25);
	}
}

/** Spawn a detached shell whose grandchildren write their pids to pidfile, then wait. */
function spawnTreeScript(delaySec = 30): { parent: number; pids: () => number[]; pidfile: string; cleanup: () => void } {
	const dir = mkdtempSync(join(tmpdir(), "tree-proc-"));
	const pidfile = join(dir, "pids");
	const script = `echo $$ > ${pidfile}; sleep ${delaySec} & echo $! >> ${pidfile}; sleep ${delaySec} & echo $! >> ${pidfile}; wait`;
	const proc = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
	const parent = proc.pid as number;
	return {
		parent,
		pids: () =>
			readFileSync(pidfile, "utf-8")
				.trim()
				.split("\n")
				.map((s) => Number(s.trim()))
				.filter((n) => Number.isFinite(n) && n > 0),
		pidfile,
		cleanup: () => {
			try {
				process.kill(-parent, "SIGKILL");
			} catch {
				/* already gone */
			}
			try {
				rmSync(dir, { recursive: true, force: true });
			} catch {
				/* already gone */
			}
		},
	};
}

/** A pidfile for a tree that runCommandTree itself will spawn (one tree per file — never share). */
function runnerPidfile(): { pidfile: string; cleanup: () => void } {
	const dir = mkdtempSync(join(tmpdir(), "tree-runner-"));
	return {
		pidfile: join(dir, "pids"),
		cleanup: () => {
			try {
				rmSync(dir, { recursive: true, force: true });
			} catch {
				/* already gone */
			}
		},
	};
}

afterEach(() => {
	/* nothing to restore — cleanup is per-test */
});

describe("killProcessTree", () => {
	test("TERMs the whole group: parent and both sleep grandchildren die", async () => {
		const tree = spawnTreeScript();
		try {
			await Bun.sleep(80); // let grandchildren spawn and write pids
			await killProcessTree(tree.parent, { graceMs: 1000 });
			await waitForDead([tree.parent, ...tree.pids()]);
		} finally {
			tree.cleanup();
		}
	}, 10000);

	test("escalates to KILL when the leader ignores SIGTERM", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tree-stubborn-"));
		const script = `trap '' TERM; sleep 30 & echo $! > ${dir}/pid; wait`;
		const proc = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
		try {
			await Bun.sleep(80);
			const start = Date.now();
			await killProcessTree(proc.pid as number, { graceMs: 400 });
			const elapsed = Date.now() - start;
			const child = Number(readFileSync(join(dir, "pid"), "utf-8").trim());
			await waitForDead([proc.pid as number, child]);
			// The leader ignored TERM, so the kill only completed via the KILL escalation.
			expect(elapsed).toBeGreaterThanOrEqual(350);
		} finally {
			try {
				process.kill(-(proc.pid as number), "SIGKILL");
			} catch {
				/* already gone */
			}
			rmSync(dir, { recursive: true, force: true });
		}
	}, 10000);

	test("win32 uses taskkill /pid /T /F (tree kill) instead of POSIX signals", async () => {
		const calls: { cmd: string; args: string[] }[] = [];
		await killProcessTree(4242, {
			platform: "win32",
			spawnCmd: (cmd: string, args: string[]) => {
				calls.push({ cmd, args });
				const listeners: Record<string, (code?: number | null) => void> = {};
				const fake = {
					once: (e: string, cb: (code?: number | null) => void) => {
						listeners[e] = cb;
						return fake;
					},
					removeAllListeners: () => {},
				} as unknown as ChildProcess;
				queueMicrotask(() => listeners.close?.(0));
				return fake;
			},
		});
		expect(calls).toEqual([{ cmd: "taskkill", args: ["/pid", "4242", "/T", "/F"] }]);
	});
});

describe("runCommandTree", () => {
	test("timeout TERM->KILLs the whole tree and resolves with 'Command timed out'", async () => {
		const file = runnerPidfile();
		try {
			const result = await runCommandTree({
				command: `echo $$ > ${file.pidfile}; sleep 30 & echo $! >> ${file.pidfile}; sleep 30 & echo $! >> ${file.pidfile}; wait`,
				timeout: 300,
				killGraceMs: 800,
			});
			expect(result.success).toBe(false);
			expect(result.error).toBe("Command timed out");
			await waitForDead(readPids(file.pidfile));
		} finally {
			file.cleanup();
		}
	}, 10000);

	test("cancel (AbortSignal) kills the whole tree, not just the shell", async () => {
		const file = runnerPidfile();
		try {
			const controller = new AbortController();
			const pending = runCommandTree({
				command: `echo $$ > ${file.pidfile}; sleep 30 & echo $! >> ${file.pidfile}; sleep 30 & echo $! >> ${file.pidfile}; wait`,
				killGraceMs: 800,
				signal: controller.signal,
			});
			await Bun.sleep(120);
			controller.abort();
			const result = await pending;
			expect(result.success).toBe(false);
			expect(result.error).toBe("Command cancelled");
			await waitForDead(readPids(file.pidfile));
		} finally {
			file.cleanup();
		}
	}, 10000);

	test("a fast command resolves success with captured output", async () => {
		const result = await runCommandTree({ command: "echo hello" });
		expect(result.success).toBe(true);
		expect(result.output).toContain("hello");
		expect(result.stdout).toContain("hello");
		expect(result.stderr).toBe("");
		expect(result.code).toBe(0);
		expect(result.signal).toBeNull();
		expect(result.timedOut).toBe(false);
		expect(result.cancelled).toBe(false);
	});

	test("exit code and stderr surface on failure", async () => {
		const result = await runCommandTree({ command: "echo boom >&2; exit 3" });
		expect(result.success).toBe(false);
		expect(result.error).toContain("boom");
		expect(result.error).toContain("3");
		expect(result.code).toBe(3);
		expect(result.stderr).toContain("boom");
	});

	test("onOutput streams both stdout and stderr", async () => {
		const seen: string[] = [];
		await runCommandTree({ command: "printf out; printf err >&2", onOutput: (t) => seen.push(t) });
		expect(seen.join("")).toContain("out");
		expect(seen.join("")).toContain("err");
	});

	test("can disconnect stdin while retaining captured stdout and stderr", async () => {
		const child = fakeChild(999982);
		let spawnOptions: Record<string, unknown> | undefined;
		const pending = runCommandTree({
			command: "anything",
			stdin: "ignore",
			spawnFn: ((_command: string, _args: string[], options: Record<string, unknown>) => {
				spawnOptions = options;
				queueMicrotask(() => child.emit("close", 0));
				return child;
			}) as unknown as RunCommandTreeOptions["spawnFn"],
		});

		expect((await pending).success).toBe(true);
		expect(spawnOptions?.stdio).toEqual(["ignore", "pipe", "pipe"]);
	});

	test("a captured-output byte limit kills a noisy process without retaining excess output", async () => {
		const result = await runCommandTree({
			command: "dd if=/dev/zero bs=2048 count=1 2>/dev/null",
			maxOutputBytes: 1024,
			timeout: 5000,
			killGraceMs: 200,
		});
		expect(result.success).toBe(false);
		expect(result.error).toBe("Command output exceeded 1024 bytes");
		expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(1024);
		expect(result.outputLimitExceeded).toBe(true);
	}, 10000);
	test("one output budget covers stdout and stderr together", async () => {
		const result = await runCommandTreeArgv({
			args: [process.execPath, "-e", "process.stdout.write('a'.repeat(40000)); process.stderr.write('b'.repeat(40000));"],
			maxOutputBytes: 65536, timeout: 5000, killGraceMs: 100,
		});
		expect(result.success).toBe(false);
		expect(result.outputLimitExceeded).toBe(true);
		expect(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(65536);
	}, 10000);
	test.skipIf(process.platform === "win32")("cancellation escalates after the leader closes while a redirected child ignores TERM", async () => {
		const root = mkdtempSync(join(tmpdir(), "tree-leader-first-"));
		const pidfile = join(root, "pids");
		const childScript = join(root, "child.sh");
		const controller = new AbortController();
		let pids: number[] = [];
		try {
			writeFileSync(childScript, `trap '' TERM\necho $$ >> '${pidfile}'\nexec /bin/sleep 30\n`);
			const pending = runCommandTreeArgv({
				args: ["/bin/sh", "-c", `echo $$ > '${pidfile}'; /bin/sh '${childScript}' >/dev/null 2>&1 & wait`],
				signal: controller.signal, killGraceMs: 150, timeout: 5000,
			});
			const deadline = Date.now() + 1000;
			while ((!existsSync(pidfile) || readPids(pidfile).length < 2) && Date.now() < deadline) await Bun.sleep(10);
			pids = readPids(pidfile);
			expect(pids.length).toBe(2);
			const start = Date.now();
			controller.abort();
			const result = await pending;
			expect(result.cancelled).toBe(true);
			expect(Date.now() - start).toBeGreaterThanOrEqual(125);
			await waitForDead(pids, 1000);
		} finally {
			controller.abort();
			for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
			rmSync(root, { recursive: true, force: true });
		}
	}, 8000);

	test("argv form preserves literal metacharacters and disables the shell", async () => {
		const child = fakeChild(999981);
		let received: { command: string; args: string[]; options: SpawnOptions } | undefined;
		const pending = runCommandTreeArgv({
			args: ["solver path", "a'b", "$(touch /tmp/must-not-exist)", "; exit 9"],
			cwd: "/tmp/a directory;still-literal",
			spawnFn: (command, args, options) => {
				received = { command, args, options };
				queueMicrotask(() => child.emit("close", 0, null));
				return child;
			},
		});

		expect((await pending).success).toBe(true);
		expect(received).toEqual({
			command: "solver path",
			args: ["a'b", "$(touch /tmp/must-not-exist)", "; exit 9"],
			options: {
				shell: false,
				detached: true,
				stdio: ["inherit", "pipe", "pipe"],
				cwd: "/tmp/a directory;still-literal",
			},
		});
	});

	function fakeChild(pid: number): ChildProcess {
	return Object.assign(new EventEmitter(), {
		pid,
		kill: () => {},
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
	}) as unknown as ChildProcess;
}

test("a delayed spawn 'error' arriving after settle is swallowed, not uncaught", async () => {
		const child = fakeChild(999983);

		const pending = runCommandTree({
			command: "anything",
			timeout: 40,
			killGraceMs: 60,
			spawnFn: () => child,
		} as RunCommandTreeOptions);

		// Timeout fires → terminate → the killed child closes → settle.
		await Bun.sleep(90);
		child.emit("close", null);
		const result = await pending;
		expect(result.error).toBe("Command timed out");

		// A late spawn/stream error must find a listener (no uncaught crash)
		// and must NOT emit a second resolution.
		let threw = false;
		try {
			child.emit("error", new Error("late spawn error"));
		} catch {
			threw = true;
		}
		expect(threw).toBe(false);
	});

	test("spawn 'error' followed by 'close' still settles exactly once", async () => {
		const child = fakeChild(999984);

		const pending = runCommandTree({
			command: "anything",
			timeout: 5000,
			spawnFn: () => child,
		} as RunCommandTreeOptions);
		child.emit("error", new Error("spawn ENOENT"));
		const result = await pending;
		expect(result.error).toContain("ENOENT");

		// Node fires 'close' after 'error' — it must not double-settle or throw.
		let threw = false;
		try {
			child.emit("close", -2);
		} catch {
			threw = true;
		}
		expect(threw).toBe(false);
	});
	test.skipIf(process.platform === "win32").each(["error", "close", "error-and-close"])("preserves the first terminal result through late %s events during cleanup", async (lateEvent) => {
		const controller = new AbortController();
		const owned = spawn("/bin/sh", ["-c", "trap '' TERM; echo ready; exec /bin/sleep 30"], {
			detached: true, stdio: ["ignore", "pipe", "ignore"],
		});
		try {
			await new Promise<void>((resolve, reject) => {
				owned.once("error", reject);
				owned.stdout?.once("data", () => resolve());
			});
			const child = fakeChild(owned.pid as number);
			const pending = runCommandTree({ command: "controlled events", signal: controller.signal, killGraceMs: 150, spawnFn: () => child });
			controller.abort();
			child.emit("close", null, "SIGTERM");
			if (lateEvent !== "close") child.emit("error", new Error("late child error"));
			if (lateEvent !== "error") child.emit("close", 0, null);
			const result = await pending;
			expect(result.cancelled).toBe(true);
			expect(result.spawnFailed).toBe(false);
			expect(result.code).toBeNull();
			expect(result.signal).toBe("SIGTERM");
			expect(result.error).toBe("Command cancelled");
			await waitForDead([owned.pid as number]);
		} finally {
			controller.abort();
			try { process.kill(-(owned.pid as number), "SIGKILL"); } catch { /* already gone */ }
		}
	}, 5000);
});
