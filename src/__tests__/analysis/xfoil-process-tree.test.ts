/**
 * SEC-2026-011 regression: timeout and cancellation must stop the WHOLE
 * XFOIL process tree before the workspace is removed.
 *
 * Batch XFOIL runs under `script -qefc`, which starts the solver in a new
 * session. The fixture ignores TERM/HUP/INT and spawns a child, so only a
 * descendant SIGKILL stops it. Linux-only (/proc), and needs script(1).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { descendantPids, terminateAllXfoil, XfoilWrapper } from "../../analysis/xfoil/wrapper";

const FIXTURE = resolve(import.meta.dir, "../fixtures/xfoil/stubborn-xfoil.sh");
const supported = process.platform === "linux" && Bun.which("script") !== null;

let scratch: string | undefined;
let savedPidfile: string | undefined;

afterEach(async () => {
	await terminateAllXfoil();
	if (savedPidfile === undefined) delete process.env.XFOIL_STUBBORN_PIDFILE;
	else process.env.XFOIL_STUBBORN_PIDFILE = savedPidfile;
	if (scratch) rmSync(scratch, { recursive: true, force: true });
	scratch = undefined;
});

function setup(): string {
	chmodSync(FIXTURE, 0o755);
	scratch = mkdtempSync(join(tmpdir(), "xfoil-tree-test-"));
	savedPidfile = process.env.XFOIL_STUBBORN_PIDFILE;
	const pidfile = join(scratch, "pids");
	process.env.XFOIL_STUBBORN_PIDFILE = pidfile;
	return pidfile;
}

/** Alive = exists and is not a zombie. */
function alive(pid: number): boolean {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
		return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
	} catch {
		return false;
	}
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		if (check()) return true;
		await Bun.sleep(20);
	}
	return check();
}

async function readPids(pidfile: string): Promise<{ solver: number; child: number; cwd: string }> {
	expect(await waitFor(() => existsSync(pidfile), 5000)).toBe(true);
	const [solver, child, ...cwd] = readFileSync(pidfile, "utf8").trim().split(" ");
	return { solver: Number(solver), child: Number(child), cwd: cwd.join(" ") };
}

describe("XFOIL process-tree termination (SEC-2026-011)", () => {
	test.skipIf(!supported)("abort kills the solver and its child, then removes the workspace", async () => {
		const pidfile = setup();
		const wrapper = new XfoilWrapper({ binary: FIXTURE, timeout: 60_000 });
		const controller = new AbortController();
		const run = wrapper.analyze("naca 0012", { alpha: 2, Re: 1e6 }, { signal: controller.signal });
		const { solver, child, cwd } = await readPids(pidfile);
		expect(alive(solver)).toBe(true);
		expect(alive(child)).toBe(true);
		expect(existsSync(cwd)).toBe(true);

		const reason = new Error("user cancelled");
		controller.abort(reason);
		await expect(run).rejects.toBe(reason);

		// Settlement happens after the tree is killed: the solver cannot outlive
		// the call. Reaping by init may lag a few ms, so poll briefly.
		expect(await waitFor(() => !alive(solver) && !alive(child), 2000)).toBe(true);
		expect(existsSync(cwd)).toBe(false);
	}, 15_000);

	test.skipIf(!supported)("timeout kills the solver and its child, then removes the workspace", async () => {
		const pidfile = setup();
		const wrapper = new XfoilWrapper({ binary: FIXTURE, timeout: 1500 });
		const run = wrapper.analyze("naca 0012", { alpha: 2, Re: 1e6 });
		const { solver, child, cwd } = await readPids(pidfile);

		await expect(run).rejects.toThrow(/timed out/);
		expect(await waitFor(() => !alive(solver) && !alive(child), 2000)).toBe(true);
		expect(existsSync(cwd)).toBe(false);
	}, 15_000);

	test.skipIf(!supported)("terminateAllXfoil stops every running batch tree (app shutdown)", async () => {
		const pidfile = setup();
		const wrapper = new XfoilWrapper({ binary: FIXTURE, timeout: 60_000 });
		const run = wrapper.analyze("naca 0012", { alpha: 2, Re: 1e6 });
		const { solver, child } = await readPids(pidfile);

		await terminateAllXfoil();
		await expect(run).rejects.toThrow();
		expect(await waitFor(() => !alive(solver) && !alive(child), 2000)).toBe(true);
	}, 15_000);

	test("descendantPids walks the whole tree, children before grandchildren", () => {
		const parents = new Map([
			[10, 1],
			[11, 10],
			[12, 10],
			[13, 11],
			[14, 13],
			[20, 1],
		]);
		expect(descendantPids(10, parents)).toEqual([11, 12, 13, 14]);
		expect(descendantPids(20, parents)).toEqual([]);
	});
});
