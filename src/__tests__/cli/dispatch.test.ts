/**
 * CLI dispatch tests — spawn the real entry point (src/cli/index.ts) and pin
 * argv → behavior: exit codes, help completeness, JSON output shape, and the
 * default-engine chain (NODE_ENV=test forces the deterministic analytical
 * path, so no Python bridge or XFOIL binary is needed — CI-safe).
 *
 * standalone.test.ts covers the core functions the commands call; this file
 * covers the wiring users actually type.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { VaultManager } from "../../core/vault";

interface CliRunOptions {
	cwd?: string;
	env?: Record<string, string>;
}

const CLI_ENTRY = resolve(import.meta.dir, "../../cli/index.ts");

async function cli(
	args: string[],
	options: CliRunOptions = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn([process.execPath, "run", CLI_ENTRY, ...args], {
		cwd: options.cwd,
		env: { ...process.env, NODE_ENV: "test", ...options.env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	const code = await proc.exited;
	return { code, stdout, stderr };
}

describe("cli dispatch", () => {
	test("--help exits 0 and names every documented command", async () => {
		const { code, stdout } = await cli(["--help"]);
		expect(code).toBe(0);
		for (const cmd of [
			"analyze",
			"polar",
			"clpolar",
			"resweep",
			"machsweep",
			"cp",
			"bl",
			"design",
			"inviscid",
			"compare",
			"stall",
			"render",
			"completion",
			"vault",
			"doctor",
			"learn notes",
		])
			expect(stdout).toContain(cmd);
		// the default-engine chain is documented right in the help
		expect(stdout).toContain("Default: auto = NeuralFoil");
	}, 20000);

	test("unknown command exits non-zero with a usage hint", async () => {
		const { code, stderr, stdout } = await cli(["frobnicate"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain('Unknown command "frobnicate"');
		expect(stdout).toContain("--help");
	}, 20000);

	test("analyze --json emits the documented shape with an honest source tag", async () => {
		const { code, stdout } = await cli(["analyze", "NACA 2412", "-a", "5", "-r", "1e6", "--json"]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		expect(out.airfoil).toBe("NACA 2412");
		expect(out.conditions).toMatchObject({ alpha: 5, Re: 1e6 });
		expect(out.result.source).toBe("analytical"); // test env: bridge disabled
		expect(out.result.CL).toBeGreaterThan(0);
		expect(out.result.converged).toBe(true);
	}, 20000);

	test("polar --json sweeps the requested alpha range", async () => {
		const { code, stdout } = await cli([
			"polar",
			"NACA 0012",
			"-r",
			"1e6",
			"--alpha-start",
			"0",
			"--alpha-end",
			"2",
			"--alpha-step",
			"1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		const points = out.points ?? out.polar?.points;
		expect(points).toHaveLength(3);
		expect(points.map((p: { alpha: number }) => p.alpha)).toEqual([0, 1, 2]);
	}, 20000);

	test("boolean flags do not consume a following negative positional", async () => {
		const { code, stdout, stderr } = await cli([
			"flap",
			"NACA 2412",
			"--json",
			"-2",
		]);
		expect(code).toBe(0);
		expect(stderr).not.toContain("does not take an argument");
		expect(() => JSON.parse(stdout)).not.toThrow();
	}, 20000);

	test("negative values for string options still parse", async () => {
		const { code, stdout } = await cli([
			"polar",
			"NACA 0012",
			"-r",
			"1e6",
			"--alpha-start",
			"-2",
			"--alpha-end",
			"0",
			"--alpha-step",
			"1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		const points = out.points ?? out.polar?.points;
		expect(points.map((point: { alpha: number }) => point.alpha)).toEqual([-2, -1, 0]);
	}, 20000);

	test("tokens after the option terminator remain separate positionals", async () => {
		// The first `--` terminates `bun run`; the second reaches AeroTUI's argv.
		const { code, stdout, stderr } = await cli(["--", "--", "-r", "-2"]);
		expect(code).toBe(1);
		expect(stderr + stdout).toContain('Unknown command "-r"');
		expect(stderr + stdout).not.toContain('Unknown command "-r-2"');
	}, 20000);

	test("vault commands use AEROTUI_HOME/workspace outside the current directory", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cli-vault-"));
		const dataDir = join(root, "data");
		const unrelatedCwd = join(root, "elsewhere");
		mkdirSync(unrelatedCwd, { recursive: true });
		try {
			await new VaultManager(join(dataDir, "workspace")).initializeWorkspace("audit-vault");
			const { code, stdout, stderr } = await cli(["vault", "list"], {
				cwd: unrelatedCwd,
				env: { AEROTUI_HOME: dataDir, AEROTUI_VAULT: "" },
			});
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("No polars stored in vault.");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 20000);

	test("vault commands migrate a legacy current-directory vault", async () => {
		const root = mkdtempSync(join(tmpdir(), "aerotui-cli-vault-migrate-"));
		const dataDir = join(root, "data");
		const legacyCwd = join(root, "legacy");
		mkdirSync(legacyCwd, { recursive: true });
		try {
			await new VaultManager(legacyCwd).initializeWorkspace("legacy-vault");
			const { code, stdout, stderr } = await cli(["vault", "list"], {
				cwd: legacyCwd,
				env: { AEROTUI_HOME: dataDir, AEROTUI_VAULT: "" },
			});
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("No polars stored in vault.");
			expect(await Bun.file(join(dataDir, "workspace", "aerotui.json")).exists()).toBe(true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 20000);

	test("vault help describes the centralized default path", async () => {
		const { code, stdout } = await cli(["vault"]);
		expect(code).toBe(0);
		expect(stdout).toContain("Initialize the configured default vault");
		expect(stdout).toContain("default: AEROTUI_HOME/workspace");
		expect(stdout).not.toContain("default: current dir");
	}, 20000);

	test("completion --shell bash emits a bash completion script", async () => {
		const { code, stdout } = await cli(["completion", "--shell", "bash"]);
		expect(code).toBe(0);
		expect(stdout).toContain("complete");
		expect(stdout).toContain("aerotui");
	}, 20000);

	test("learn notes exports the study sheet", async () => {
		const { code, stdout } = await cli(["learn", "notes"]);
		expect(code).toBe(0);
		expect(stdout).toContain("# My Learn notes");
	}, 20000);
});
