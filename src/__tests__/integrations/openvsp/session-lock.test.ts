/**
 * Session-lock protocol — OS-managed cross-process lock via Bun SQLite (F1
 * hardening round 3).
 *
 * One SQLite write transaction IS the lock: each acquisition opens its own
 * connection, busy_timeout=0, and polls BEGIN IMMEDIATE asynchronously until a
 * bounded deadline. The transaction is held across the op and COMMIT/ROLLBACK
 * + close happen in finally. Process death lets SQLite/OS release the lock
 * automatically — no stale PID/token/mtime protocol exists anymore.
 *
 * Deterministic regressions use injected short wait/deadline; the process
 * tests spawn real independent bun processes against the same lock DB.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { clearStatusCache, runVSPPythonScript } from "../../../integrations/openvsp/service";
import { invalidateOpenVSPProbe } from "../../../integrations/deps/probe-cache";
import { createSessionFileLock, SESSION_LOCK_BUSY_ERROR } from "../../../integrations/openvsp/session-lock";

const LOCK_MODULE = resolve(import.meta.dir, "../../../integrations/openvsp/session-lock.ts");

let root: string;
let lockPath: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-session-lock-sqlite-"));
	lockPath = join(root, "vsp-session.lock.db");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

const FAST = { waitMs: 10, waitTotalMs: 100 };

test("cancelling a queued bridge never starts it or releases the active holder", async () => {
	const lock = createSessionFileLock({ lockPath, ...FAST });
	const holder = await lock.acquire();
	const controller = new AbortController();
	let ran = false;
	const queued = lock.withLock(async () => { ran = true; }, controller.signal);
	controller.abort();
	await expect(queued).rejects.toThrow();
	expect(ran).toBe(false);
	await expect(lock.acquire()).rejects.toThrow(SESSION_LOCK_BUSY_ERROR);
	holder.release();
	await lock.withLock(async () => { ran = true; });
	expect(ran).toBe(true);
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function spawnChild(
	holdMs: number,
	releasePath?: string,
): { proc: Bun.Subprocess; waitFor: (needle: string, ms?: number) => Promise<boolean> } {
	const code = `
const { createSessionFileLock } = await import(${JSON.stringify(LOCK_MODULE)});
const lock = createSessionFileLock({ lockPath: process.env.LOCK_PATH, waitMs: 5, waitTotalMs: 5000 });
(async () => {
  await lock.withLock(async () => {
    console.log("CHILD-HELD");
    if (process.env.LOCK_RELEASE_PATH) {
      while (!(await Bun.file(process.env.LOCK_RELEASE_PATH).exists())) await Bun.sleep(5);
    } else {
      await Bun.sleep(Number(process.env.LOCK_HOLD_MS ?? 30000));
    }
  });
  console.log("CHILD-DONE");
  process.exit(0);
})();
`;
	const proc = Bun.spawn([process.execPath, "-e", code], {
		env: {
			...process.env,
			LOCK_PATH: lockPath,
			LOCK_HOLD_MS: String(holdMs),
			...(releasePath ? { LOCK_RELEASE_PATH: releasePath } : {}),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	// Continuous pump — a poll loop must never race a pending read() and lose a chunk.
	const out: string[] = [];
	const pump = (async () => {
		const reader = proc.stdout.getReader();
		const dec = new TextDecoder();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			out.push(dec.decode(value));
		}
	})();
	const waitFor = async (needle: string, ms = 5000): Promise<boolean> => {
		const deadline = Date.now() + ms;
		while (Date.now() < deadline) {
			if (out.join("").includes(needle)) return true;
			await Bun.sleep(25);
		}
		return out.join("").includes(needle);
	};
	void pump;
	return { proc, waitFor };
}

describe("serialization (same-process)", () => {
	test("10+ concurrent acquisitions serialize — exactly one op active at a time", async () => {
		const lock = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 10000 });
		let active = 0;
		let maxActive = 0;
		let completed = 0;
		const ops = Array.from({ length: 12 }, (_, i) =>
			lock.withLock(async () => {
				active += 1;
				maxActive = Math.max(maxActive, active);
				await Bun.sleep(10 + i);
				active -= 1;
				completed += 1;
				return i;
			}),
		);
		const results = await Promise.all(ops);
		expect(results.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
		expect(maxActive).toBe(1); // strictly serialized
		expect(completed).toBe(12);
	}, 15000);

	test("concurrent acquisitions on a FRESH database initialize safely (init race)", async () => {
		// lockPath does not exist yet — every contender races to create + init it.
		const lock = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 10000 });
		const ops = Array.from({ length: 10 }, (_, i) => lock.withLock(async () => i));
		const results = await Promise.all(ops);
		expect(results.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
	}, 15000);
});

describe("cross-process serialization", () => {
	test("two independent processes serialize on the same lock DB", async () => {
		const releasePath = join(root, "release-child");
		const child = spawnChild(0, releasePath);
		expect(await child.waitFor("CHILD-HELD")).toBe(true);
		const lock = createSessionFileLock({ lockPath, waitMs: 10, waitTotalMs: 5000 });
		let parentEntered = false;
		const waiting = lock.withLock(async () => {
			parentEntered = true;
			return "after-child";
		});
		await Promise.resolve();
		await Promise.resolve();
		const enteredBeforeRelease = parentEntered;
		await Bun.write(releasePath, "release");
		const got = await waiting;
		expect(got).toBe("after-child");
		expect(enteredBeforeRelease).toBe(false);
		expect(parentEntered).toBe(true);
		expect(await child.waitFor("CHILD-DONE", 2000)).toBe(true);
		await child.proc.exited;
		expect(child.proc.exitCode).toBe(0);
	}, 15000);

	test("a killed lock-holder is immediately recoverable (crash-safe)", async () => {
		const child = spawnChild(30000); // holds for 30s…
		expect(await child.waitFor("CHILD-HELD")).toBe(true);
		child.proc.kill("SIGKILL"); // …until it is murdered mid-transaction
		await child.proc.exited;
		const lock = createSessionFileLock({ lockPath, waitMs: 20, waitTotalMs: 5000 });
		const started = Date.now();
		const got = await lock.withLock(async () => "recovered");
		expect(got).toBe("recovered");
		expect(Date.now() - started).toBeLessThan(2000); // no stale protocol, no waiting out a dead holder
	}, 15000);

	test("a child that releases cleanly leaves the lock immediately acquirable", async () => {
		const child = spawnChild(150);
		expect(await child.waitFor("CHILD-HELD")).toBe(true);
		expect(await child.waitFor("CHILD-DONE", 3000)).toBe(true);
		await child.proc.exited;
		const lock = createSessionFileLock({ lockPath, waitMs: 10, waitTotalMs: 2000 });
		await expect(lock.withLock(async () => "ok")).resolves.toBe("ok");
	}, 15000);
});

describe("bounded wait / busy contract", () => {
	test("a live holder is unaffected when a waiter times out with the busy error", async () => {
		const holder = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 1000 });
		const acquired = deferred();
		const release = deferred();
		const held = holder.withLock(async () => {
			acquired.resolve();
			await release.promise;
			return "held";
		});
		await acquired.promise;
		const contender = createSessionFileLock({ lockPath, ...FAST });
		try {
			await expect(contender.withLock(async () => "x")).rejects.toThrow(SESSION_LOCK_BUSY_ERROR);
		} finally {
			release.resolve();
		}
		await expect(held).resolves.toBe("held"); // the holder's transaction was untouched
	}, 5000);

	test("the event loop stays free while polling a busy slot (timer ticks)", async () => {
		const holder = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 1000 });
		const acquired = deferred();
		const release = deferred();
		const held = holder.withLock(async () => {
			acquired.resolve();
			await release.promise;
			return "held";
		});
		await acquired.promise;
		const contender = createSessionFileLock({ lockPath, waitMs: 10, waitTotalMs: 2000 });
		let contenderDone = false;
		const waiting = contender.withLock(async () => "c").then((value) => {
			contenderDone = true;
			return value;
		});
		try {
			await new Promise<void>((resolve) => setTimeout(resolve, 20));
			expect(contenderDone).toBe(false); // the contender remained blocked while the timer fired
		} finally {
			release.resolve();
		}
		await expect(held).resolves.toBe("held");
		await expect(waiting).resolves.toBe("c");
	}, 5000);

	test("an acquire/release handle holds then releases", async () => {
		const lock = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 1000 });
		const h = await lock.acquire();
		// While held, a contender times out…
		const contender = createSessionFileLock({ lockPath, ...FAST });
		await expect(contender.withLock(async () => "x")).rejects.toThrow(SESSION_LOCK_BUSY_ERROR);
		h.release();
		// …and after release the slot is free again.
		await expect(lock.withLock(async () => "again")).resolves.toBe("again");
	}, 5000);
});

describe("failure hygiene", () => {
	test("a thrown op rolls back and releases; the next op proceeds", async () => {
		const lock = createSessionFileLock({ lockPath, waitMs: 5, waitTotalMs: 1000 });
		await expect(
			lock.withLock(async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		await expect(lock.withLock(async () => "next")).resolves.toBe("next");
	}, 5000);

	test("a non-BUSY SQLite error surfaces immediately (never swallowed as busy)", async () => {
		mkdirSync(lockPath); // a directory cannot be opened as a SQLite db → SQLITE_CANTOPEN
		const lock = createSessionFileLock({ lockPath, waitMs: 20, waitTotalMs: 3000 });
		const started = Date.now();
		const err = await lock.withLock(async () => "x").catch((e: unknown) => e);
		expect(err).toBeInstanceOf(Error);
		expect((err as Error).message).not.toContain("busy");
		expect(Date.now() - started).toBeLessThan(1000); // immediate, not a deadline wait
	}, 5000);
});

const runtimeMetadataWriter = `import {statSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const [script,mode]=Bun.argv.slice(-2);const root=dirname(process.env.FAKE_PY_MODE!);
const path=join(root,'python3');const s=statSync(path,{bigint:true});
const value=mode.includes('installed')?{version:'3.46.0-'+(mode.match(/v[0-9]/)?.[0]??'base'),solverDirectory:root,
 files:{[path]:[s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.ctimeNs].join(':')}}:{problem:'missing-package'};
writeFileSync(join(dirname(script),'result.json'),JSON.stringify(value));`;
const runtimeFixtureQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
const runtimeFixtureCommand = `${runtimeFixtureQuote(process.execPath)} --eval ${runtimeFixtureQuote(runtimeMetadataWriter)}`;

describe("bridge integration (runVSPPythonScript uses the SQLite lock)", () => {
	// Flag-driven fake python: answers the availability probes, then runs bridge
	// scripts — logging start/end to a shared file and optionally delaying, so
	// overlapping bridge calls deterministically interleave without the lock.
	const FAKE_PYTHON = `#!/bin/sh
mode=$(cat "$FAKE_PY_MODE" 2>/dev/null)
case "$1" in
 */aerotui-openvsp-check-*/check.py)
  printf '%s\n' "$mode" > "$FAKE_PY_MODE.snapshot"
  case "$mode" in *slow*) sleep 0.4 ;; esac
  ${runtimeFixtureCommand} "$1" "$mode"
  exit $?
  ;;
esac
case "$*" in
  *sys.prefix*) echo "/fake/prefix"; exit 0 ;;
  *sysconfig*) echo "/fake/include"; exit 0 ;;
  *"import sys"*) echo "3.11"; exit 0 ;;
esac
case "$mode" in
  *installed*)
    if echo "$*" | grep -q "import openvsp"; then echo "3.46.0-fake"; echo "/fake/vspaero"; exit 0; fi
    script="$1"
    token=$(echo "$script" | sed 's/.*vsp_script_\\(.*\\)\\.py/\\1/')
    echo "start:$token" >> "$VSP_SESSION_LOG"
    if [ -n "$VSP_SESSION_DELAY" ]; then sleep "$VSP_SESSION_DELAY"; fi
    echo "end:$token" >> "$VSP_SESSION_LOG"
    if [ "$VSP_SESSION_FAIL" = "1" ]; then exit 1; fi
    echo "{\\"success\\": true, \\"data\\": {\\"ok\\": true}}" > "$(dirname "$script")/vsp_result_$token.json"
    exit 0
    ;;
  *) exit 1 ;;
esac
`;
	let bridgeRoot = "";
	let restorePath: (() => void) | null = null;
	let oldPython: string | undefined;

	beforeEach(() => {
		bridgeRoot = mkdtempSync(join(tmpdir(), "vsp-session-bridge-"));
		process.env.AEROTUI_HOME = bridgeRoot;
		writeFileSync(join(bridgeRoot, "python3"), FAKE_PYTHON);
		chmodSync(join(bridgeRoot, "python3"), 0o755);
		writeFileSync(join(bridgeRoot, "which"), "#!/bin/sh\nexec /usr/bin/which \"$@\"\n");
		chmodSync(join(bridgeRoot, "which"), 0o755);
		const whichDir = (() => {
			try {
				return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
			} catch {
				return "/usr/bin";
			}
		})();
		restorePath = (() => {
			const old = process.env.PATH;
			return () => {
				process.env.PATH = old;
			};
		})();
		process.env.PATH = `${bridgeRoot}:${whichDir}`;
		oldPython = process.env.AEROTUI_PYTHON;
		process.env.AEROTUI_PYTHON = join(bridgeRoot, "python3");
		process.env.FAKE_PY_MODE = join(bridgeRoot, "mode");
		writeFileSync(join(bridgeRoot, "mode"), "installed");
		process.env.VSP_SESSION_LOG = join(bridgeRoot, "session.log");
		invalidateOpenVSPProbe();
		clearStatusCache();
	});

	afterEach(() => {
		restorePath?.();
		if (oldPython === undefined) delete process.env.AEROTUI_PYTHON;
		else process.env.AEROTUI_PYTHON = oldPython;
		delete process.env.FAKE_PY_MODE;
		delete process.env.VSP_SESSION_LOG;
		delete process.env.VSP_SESSION_DELAY;
		delete process.env.VSP_SESSION_FAIL;
		rmSync(bridgeRoot, { recursive: true, force: true });
		invalidateOpenVSPProbe();
		clearStatusCache();
	});

	test("overlapping bridge calls serialize: one op fully before the next", async () => {
		process.env.VSP_SESSION_DELAY = "0.3";
		const a = runVSPPythonScript("result['data'] = {'op': 'A'}");
		const b = runVSPPythonScript("result['data'] = {'op': 'B'}");
		const [ra, rb] = await Promise.all([a, b]);
		expect(ra.success).toBe(true);
		expect(rb.success).toBe(true);
		const lines = require("node:fs").readFileSync(join(bridgeRoot, "session.log"), "utf-8").trim().split("\n").filter(Boolean);
		expect(lines.length).toBe(4);
		expect(lines[0].startsWith("start:")).toBe(true);
		expect(lines[1]).toBe(lines[0].replace("start:", "end:"));
		expect(lines[2].startsWith("start:")).toBe(true);
		expect(lines[3]).toBe(lines[2].replace("start:", "end:"));
	}, 15000);

	test("a failing bridge call releases the lock for the next call", async () => {
		process.env.VSP_SESSION_FAIL = "1";
		const failed = await runVSPPythonScript("result['data'] = {'x': 1}");
		expect(failed.success).toBe(false);
		delete process.env.VSP_SESSION_FAIL;
		const ok = await runVSPPythonScript("result['data'] = {'y': 2}");
		expect(ok.success).toBe(true);
	}, 15000);
});
