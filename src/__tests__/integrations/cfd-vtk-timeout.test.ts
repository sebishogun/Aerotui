/**
 * F6: external-case foamToVTK inspection needs a finite configurable timeout,
 * abort/kill-tree behavior, streamed progress, and failure context — with safe
 * arg quoting preserved. Uses a FAKE OpenFOAM environment: a bashrc that puts
 * a fake `foamToVTK` on PATH (a hanging or recording script), never a real
 * solver.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	convertCaseToVtk,
	inspectCase,
	__setOpenFOAMStatusForTests,
} from "../../integrations/openfoam/service";

function sleep(ms: number): Promise<void> {
	return new Promise((r) => setTimeout(r, ms));
}

async function assertPidDead(pid: number): Promise<void> {
	for (let i = 0; i < 30; i++) {
		try {
			process.kill(pid, 0);
			await sleep(50);
		} catch {
			return;
		}
	}
	throw new Error(`pid ${pid} is still alive`);
}

/** A fake OpenFOAM env: a bashrc putting `bin/` on PATH + an empty case dir. */
function fakeFoamEnv(): { dir: string; bashrc: string; binDir: string; caseDir: string } {
	const dir = mkdtempSync(join(tmpdir(), "cfd-vtk-"));
	const binDir = join(dir, "bin");
	mkdirSync(binDir);
	const bashrc = join(dir, "bashrc");
	writeFileSync(bashrc, `export PATH='${binDir}':$PATH\n`);
	const caseDir = join(dir, "case with spaces");
	mkdirSync(caseDir);
	return { dir, bashrc, binDir, caseDir };
}

afterEach(() => {
	__setOpenFOAMStatusForTests(null);
});

describe("convertCaseToVtk (F6)", () => {
	test("a hanging foamToVTK is killed by the timeout; no child survives; progress streams", async () => {
		const env = fakeFoamEnv();
		const pidFile = join(env.dir, "vtk.pid");
		writeFileSync(
			join(env.binDir, "foamToVTK"),
			`#!/bin/bash\necho 'vtk start'\necho $$ > '${pidFile}'\nsleep 300\n`,
			{ mode: 0o755 },
		);
		const lines: string[] = [];
		const res = await convertCaseToVtk(env.caseDir, {
			bashrc: env.bashrc,
			timeoutMs: 400,
			graceMs: 100,
			onLog: (l) => lines.push(l),
		});
		expect(res.ok).toBe(false);
		expect(res.error).toMatch(/timed out after 400ms/);
		expect(lines).toContain("vtk start");
		await assertPidDead(Number(readFileSync(pidFile, "utf8").trim()));
		rmSync(env.dir, { recursive: true, force: true });
	}, 15000);

	test("abort kills the conversion tree with a bounded grace", async () => {
		const env = fakeFoamEnv();
		const pidFile = join(env.dir, "vtk.pid");
		writeFileSync(
			join(env.binDir, "foamToVTK"),
			`#!/bin/bash\necho $$ > '${pidFile}'\nsleep 300\n`,
			{ mode: 0o755 },
		);
		const ac = new AbortController();
		const run = convertCaseToVtk(env.caseDir, {
			bashrc: env.bashrc,
			timeoutMs: 60000,
			graceMs: 100,
			signal: ac.signal,
		});
		await sleep(300);
		ac.abort();
		const res = await run;
		expect(res.ok).toBe(false);
		expect(res.error).toMatch(/interrupted|aborted|cancelled/);
		await assertPidDead(Number(readFileSync(pidFile, "utf8").trim()));
		rmSync(env.dir, { recursive: true, force: true });
	}, 15000);

	test("a successful conversion reaches the quoted case through a cleaned compatible alias", async () => {
		const env = fakeFoamEnv();
		const quoteCase = join(env.dir, "case'quoted");
		mkdirSync(quoteCase);
		const outFile = join(env.dir, "pwd.txt");
		writeFileSync(
			join(env.binDir, "foamToVTK"),
			`#!/bin/bash\nprintf '%s\\n' "$PWD" "$2" "$(realpath "$2")" > '${outFile}'\n`,
			{ mode: 0o755 },
		);
		const res = await convertCaseToVtk(quoteCase, {
			bashrc: env.bashrc,
			timeoutMs: 5000,
		});
		expect(res.ok).toBe(true);
		// Native OpenFOAM requires a compatible physical cwd as well as argv.
		const [cwd, alias, target] = readFileSync(outFile, "utf8").trim().split("\n");
		expect(cwd).toMatch(/^[A-Za-z0-9_./+-]+$/);
		expect(alias).toMatch(/^[A-Za-z0-9_./+-]+$/);
		expect(target).toBe(quoteCase);
		expect(existsSync(cwd)).toBe(false);
		expect(existsSync(quoteCase)).toBe(true);
		rmSync(env.dir, { recursive: true, force: true });
	}, 15000);

	test("a nonzero exit surfaces the failure context", async () => {
		const env = fakeFoamEnv();
		writeFileSync(join(env.binDir, "foamToVTK"), "#!/bin/bash\necho boom >&2\nexit 3\n", {
			mode: 0o755,
		});
		const res = await convertCaseToVtk(env.caseDir, { bashrc: env.bashrc, timeoutMs: 5000 });
		expect(res.ok).toBe(false);
		expect(res.error).toMatch(/exit 3/);
		rmSync(env.dir, { recursive: true, force: true });
	});
});

describe("inspectCase external-case path (F6)", () => {
	test("surfaces a foamToVTK timeout as the inspection failure context", async () => {
		const env = fakeFoamEnv();
		const pidFile = join(env.dir, "vtk.pid");
		writeFileSync(
			join(env.binDir, "foamToVTK"),
			`#!/bin/bash\necho $$ > '${pidFile}'\nsleep 300\n`,
			{ mode: 0o755 },
		);
		mkdirSync(join(env.caseDir, "system"));
		mkdirSync(join(env.caseDir, "constant"));
		__setOpenFOAMStatusForTests({
			available: true,
			version: "test",
			bashrc: env.bashrc,
			tutorialsDir: join(env.dir, "tutorials"),
			paraviewAvailable: false,
		});
		const info = await inspectCase(env.caseDir, { timeoutMs: 400, graceMs: 100 });
		expect(info.ok).toBe(false);
		expect(info.error).toMatch(/timed out after 400ms/);
		await assertPidDead(Number(readFileSync(pidFile, "utf8").trim()));
		rmSync(env.dir, { recursive: true, force: true });
	}, 15000);
});