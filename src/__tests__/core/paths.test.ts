/**
 * Cross-platform path/command tests. The platform-branching helpers take an
 * explicit platform argument, so the macOS / Windows / Linux behaviour can be
 * verified from a single (Linux) CI runner.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import * as paths from "../../core/paths";
import {
	ensureDir,
	findExecutable,
	getDataDir,
	getDefaultVaultDir,
	getExportDir,
	openCommand,
	pythonExecutable,
	resolveCommandPathAsync,
} from "../../core/paths";

const resolveCommandPathEvidenceAsync = paths.resolveCommandPathEvidenceAsync;

describe("openCommand — OS open-in-default-app", () => {
	test("macOS uses `open`", () => {
		expect(openCommand("/a/b.png", "darwin")).toEqual(["open", "/a/b.png"]);
	});
	test("Windows uses `start` via cmd with an empty title arg", () => {
		expect(openCommand("C:\\a\\b.png", "win32")).toEqual([
			"cmd",
			"/c",
			"start",
			"",
			"C:\\a\\b.png",
		]);
	});
	test("Linux / other POSIX use `xdg-open`", () => {
		expect(openCommand("/a/b.png", "linux")).toEqual(["xdg-open", "/a/b.png"]);
		expect(openCommand("/a/b.png", "freebsd")).toEqual(["xdg-open", "/a/b.png"]);
	});
});

describe("pythonExecutable — interpreter per platform", () => {
	test("Windows → python (python3 usually absent from PATH)", () => {
		expect(pythonExecutable("win32")).toBe("python");
	});
	test("macOS / Linux → python3", () => {
		expect(pythonExecutable("darwin")).toBe("python3");
		expect(pythonExecutable("linux")).toBe("python3");
	});
});

describe("data / export / vault dirs — env overrides", () => {
	const KEYS = ["AEROTUI_HOME", "AEROTUI_OUTPUT_DIR", "AEROTUI_VAULT"] as const;
	let saved: Record<string, string | undefined>;
	beforeEach(() => {
		saved = {};
		for (const k of KEYS) {
			saved[k] = process.env[k];
			delete process.env[k];
		}
	});
	afterEach(() => {
		for (const k of KEYS) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
	});

	test("getDataDir: AEROTUI_HOME override, else <home>/.aerotui", () => {
		process.env.AEROTUI_HOME = "/custom/home";
		expect(getDataDir()).toBe("/custom/home");
		delete process.env.AEROTUI_HOME;
		expect(getDataDir()).toBe(join(homedir(), ".aerotui"));
	});

	test("export/vault nest under the data dir and honour their own overrides", () => {
		const home = join(tmpdir(), `aerotui-paths-${process.pid}`);
		process.env.AEROTUI_HOME = home;
		expect(getDefaultVaultDir()).toBe(join(home, "workspace"));
		expect(getExportDir()).toBe(join(home, "exports"));
		expect(existsSync(join(home, "exports"))).toBe(true); // getExportDir creates it
		rmSync(home, { recursive: true, force: true });

		process.env.AEROTUI_VAULT = "/explicit/vault";
		expect(getDefaultVaultDir()).toBe("/explicit/vault");
	});
});

describe("ensureDir + findExecutable", () => {
	test("ensureDir creates a nested dir and returns it", () => {
		const root = join(tmpdir(), `aerotui-ensure-${process.pid}`);
		const d = join(root, "a", "b");
		expect(ensureDir(d)).toBe(d);
		expect(existsSync(d)).toBe(true);
		rmSync(root, { recursive: true, force: true });
	});

	test("findExecutable resolves a PATH binary, null for a bogus one + bad candidates", () => {
		if (process.platform !== "win32") expect(typeof findExecutable("sh")).toBe("string");
		expect(
			findExecutable("definitely-not-a-real-binary-xyz-123", {
				posix: ["/no/such/file"],
				win32: ["C:\\no\\such.exe"],
			}),
		).toBeNull();
	});
});

describe("asynchronous PATH lookup evidence", () => {
	test("the compatibility API selects the first Windows where result", async () => {
		const path = await resolveCommandPathAsync("python", {
			platform: "win32", run: async () => ({ status: 0, stdout: "C:\\Python312\\python.exe\r\nC:\\Windows\\python.exe\r\n" }),
		});
		expect(path).toBe("C:\\Python312\\python.exe");
	});
	test("distinguishes a conclusive absence from an unsuccessful lookup", async () => {
		const missing = await resolveCommandPathEvidenceAsync("xfoil", { run: async () => ({ status: 1, stdout: "" }) });
		const failed = await resolveCommandPathEvidenceAsync("xfoil", { run: async () => ({ status: 127, stdout: "", stderr: "secret-test-error" }) });
		const interrupted = await resolveCommandPathEvidenceAsync("xfoil", { run: async () => ({ status: null, stdout: "" }) });
		expect(missing.state).toBe("missing");
		expect(failed.state).toBe("not-checked");
		expect(interrupted.state).toBe("not-checked");
		expect(JSON.stringify(failed)).not.toContain("secret-test-error");
	});
	test.each([
		{ timedOut: true }, { cancelled: true }, { outputLimitExceeded: true }, { spawnFailed: true },
	])("partial stdout cannot prove detection after an interrupted lookup: %j", async (failure) => {
		const result = await resolveCommandPathEvidenceAsync("git", { run: async () => ({ status: 0, stdout: "/partial/path", ...failure }) });
		expect(result.state).toBe("not-checked");
	});
	test("empty or relative finder output cannot become an executable path", async () => {
		for (const stdout of ["", "Warning: something went wrong", "./untrusted-local-tool"]) {
			const result = await resolveCommandPathEvidenceAsync("git", { run: async () => ({ status: 0, stdout }) });
			expect(result.state).toBe("not-checked");
		}
	});
	test("a cancelled request launches neither lookup nor runner", async () => {
		let calls = 0;
		const result = await resolveCommandPathEvidenceAsync("git", {
			signal: AbortSignal.abort(),
			lookup: () => { calls++; return "/usr/bin/git"; },
			run: async () => { calls++; return { status: 0, stdout: "/usr/bin/git" }; },
		});
		expect(calls).toBe(0);
		expect(result.state).toBe("not-checked");
	});
	test("runner rejection stays inconclusive without exposing its exception", async () => {
		const result = await resolveCommandPathEvidenceAsync("git", { run: async () => { throw new Error("secret-test-error"); } });
		expect(result.state).toBe("not-checked");
		expect(JSON.stringify(result)).not.toContain("secret-test-error");
	});
	test("cancellation inside the injected lookup cannot return positive evidence", async () => {
		const controller = new AbortController();
		const result = await resolveCommandPathEvidenceAsync("git", {
			signal: controller.signal,
			lookup: () => { controller.abort(); return "/usr/bin/git"; },
		});
		expect(result.state).toBe("not-checked");
	});
	test.skipIf(process.platform === "win32")("the real finder respects runtime PATH and caps stderr without hanging", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-path-evidence-"));
		const savedPath = process.env.PATH;
		try {
			const finder = join(root, "which");
			writeFileSync(finder, "#!/bin/sh\nprintf '/fake/runtime/git\\n'\n");
			chmodSync(finder, 0o755);
			process.env.PATH = root;
			expect(await resolveCommandPathAsync("git")).toBe("/fake/runtime/git");
			writeFileSync(finder, "#!/bin/sh\nwhile :; do printf 'excess-output-excess-output-excess-output\\n' >&2; done\n");
			const started = Date.now();
			const result = await resolveCommandPathEvidenceAsync("git", { timeoutMs: 1000 });
			expect(result.state).toBe("not-checked");
			expect(result.reason).toContain("output");
			expect(Date.now() - started).toBeLessThan(3000);
		} finally {
			if (savedPath === undefined) delete process.env.PATH;
			else process.env.PATH = savedPath;
			rmSync(root, { recursive: true, force: true });
		}
	}, 6000);
	test.skipIf(process.platform === "win32")("cancellation reaps the actual finder and its child before returning", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-path-cancel-"));
		const savedPath = process.env.PATH;
		const controller = new AbortController();
		let pids: number[] = [];
		try {
			const finder = join(root, "which");
			const pidfile = join(root, "pids");
			writeFileSync(finder, `#!/bin/sh\ntrap 'wait; exit 0' TERM\necho $$ > '${pidfile}'\n/bin/sleep 30 &\necho $! >> '${pidfile}'\nwait\n`);
			chmodSync(finder, 0o755);
			process.env.PATH = root;
			const running = resolveCommandPathEvidenceAsync("git", { signal: controller.signal, timeoutMs: 2000 });
			const deadline = Date.now() + 1000;
			while ((!existsSync(pidfile) || readFileSync(pidfile, "utf8").trim().split("\n").length < 2) && Date.now() < deadline) await Bun.sleep(10);
			pids = readFileSync(pidfile, "utf8").trim().split("\n").map(Number);
			controller.abort();
			const result = await running;
			expect(result.state).toBe("not-checked");
			expect(result.reason).toContain("cancelled");
			for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
		} finally {
			controller.abort();
			for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already reaped */ } }
			if (savedPath === undefined) delete process.env.PATH;
			else process.env.PATH = savedPath;
			rmSync(root, { recursive: true, force: true });
		}
	}, 6000);
	test.skipIf(process.platform === "win32")("split-stream excess cannot return a positive executable path", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-path-split-output-"));
		const savedPath = process.env.PATH;
		try {
			const finder = join(root, "which");
			writeFileSync(finder, `#!${process.execPath}\nprocess.stdout.write('/fake/runtime/git\\n' + 'x'.repeat(40000)); process.stderr.write('y'.repeat(40000));\n`);
			chmodSync(finder, 0o755);
			process.env.PATH = root;
			const result = await resolveCommandPathEvidenceAsync("git", { timeoutMs: 2000 });
			expect(result.state).toBe("not-checked");
			expect(result.reason).toContain("output");
		} finally {
			if (savedPath === undefined) delete process.env.PATH;
			else process.env.PATH = savedPath;
			rmSync(root, { recursive: true, force: true });
		}
	}, 6000);
});
