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

async function cli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn(["bun", "run", "src/cli/index.ts", ...args], {
		env: { ...process.env, NODE_ENV: "test" },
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
