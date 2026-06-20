/**
 * Cross-platform path/command tests. The platform-branching helpers take an
 * explicit platform argument, so the macOS / Windows / Linux behaviour can be
 * verified from a single (Linux) CI runner.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
	ensureDir,
	findExecutable,
	getDataDir,
	getDefaultVaultDir,
	getExportDir,
	openCommand,
	pythonExecutable,
} from "../../core/paths";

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
