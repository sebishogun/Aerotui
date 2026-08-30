/**
 * CLI `polar` short-sweep regressions (audit section-6 F4).
 *
 * A generated polar with 1, 2 or 0 valid points must print/export SUCCESSFULLY
 * (exit 0): the JSON payload carries `characteristics: null` + a note, the
 * text output prints the table and an unavailable note, and the .plr/.xlsx/.py
 * exporters still write. A 3-point polar keeps the normal shape (characteristics
 * object, no note). Old code: every short sweep crashed with
 * "Error: Not enough valid points to analyze polar" and exited 1.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI_ENTRY = resolve(import.meta.dir, "../../cli/index.ts");

interface CliRunOptions {
	cwd?: string;
	env?: Record<string, string>;
}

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

const BASE = ["polar", "NACA 0012", "-e", "analytical", "-r", "1e6"];

describe("cli polar with short sweeps", () => {
	test("1-point polar --json: exit 0, characteristics null + note", async () => {
		const { code, stdout, stderr } = await cli([
			...BASE,
			"--alpha-start", "0", "--alpha-end", "0", "--alpha-step", "1",
			"--json",
		]);
		expect(code).toBe(0);
		expect(stderr).toBe("");
		const out = JSON.parse(stdout);
		expect(out.polar.points).toHaveLength(1);
		expect(out.polar.points[0].alpha).toBe(0);
		expect(out.characteristics).toBeNull();
		expect(out.note).toContain("at least 3 valid");
	}, 20000);

	test("2-point polar --json: exit 0, characteristics null + note", async () => {
		const { code, stdout } = await cli([
			...BASE,
			"--alpha-start", "0", "--alpha-end", "1", "--alpha-step", "1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		expect(out.polar.points.map((p: { alpha: number }) => p.alpha)).toEqual([0, 1]);
		expect(out.characteristics).toBeNull();
		expect(out.note).toContain("at least 3 valid");
	}, 20000);

	test("3-point polar --json keeps the normal shape: characteristics object, no note", async () => {
		const { code, stdout } = await cli([
			...BASE,
			"--alpha-start", "0", "--alpha-end", "2", "--alpha-step", "1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		expect(out.polar.points).toHaveLength(3);
		expect(out.characteristics).not.toBeNull();
		expect(out.characteristics.CL_max).toBeGreaterThan(0);
		expect("note" in out).toBe(false);
	}, 20000);

	test("0-point polar --json: exit 0, empty dataset, characteristics null + note", async () => {
		const { code, stdout } = await cli([
			...BASE,
			"--alpha-start", "5", "--alpha-end", "0", "--alpha-step", "1",
			"--json",
		]);
		expect(code).toBe(0);
		const out = JSON.parse(stdout);
		expect(out.polar.points).toEqual([]);
		expect(out.characteristics).toBeNull();
		expect(out.note).toContain("at least 3 valid");
	}, 20000);

	test("1-point polar text: prints the table and an unavailable note, no error/stack", async () => {
		const { code, stdout, stderr } = await cli([
			...BASE,
			"--alpha-start", "0", "--alpha-end", "0", "--alpha-step", "1",
		]);
		expect(code).toBe(0);
		expect(stderr).toBe("");
		expect(stdout).toContain("Polar: NACA 0012");
		expect(stdout).toContain("0.0");
		expect(stdout).toContain("Characteristics unavailable");
		expect(stdout).toContain("at least 3 valid");
		expect(stdout).not.toContain("Error:");
	}, 20000);

	test("1-point polar exports to .plr and exits 0", async () => {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-polar-few-"));
		try {
			const outPath = join(dir, "short.plr");
			const { code, stdout, stderr } = await cli([
				...BASE,
				"--alpha-start", "0", "--alpha-end", "0", "--alpha-step", "1",
				"-o", outPath,
			]);
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("Wrote XFOIL polar");
			expect(existsSync(outPath)).toBe(true);
			const content = await Bun.file(outPath).text();
			expect(content).toContain("Calculated polar for: NACA 0012");
			expect(content).toContain("0.000");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 20000);

	test("1-point polar exports to .py and exits 0", async () => {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-polar-few-"));
		try {
			const outPath = join(dir, "short.py");
			const { code, stdout, stderr } = await cli([
				...BASE,
				"--alpha-start", "0", "--alpha-end", "0", "--alpha-step", "1",
				"-o", outPath,
			]);
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("Wrote matplotlib figure script");
			expect(existsSync(outPath)).toBe(true);
			expect(await Bun.file(outPath).text()).toContain("matplotlib");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 20000);

	test("1-point polar exports to .xlsx and exits 0", async () => {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-polar-few-"));
		try {
			const outPath = join(dir, "short.xlsx");
			const { code, stdout, stderr } = await cli([
				...BASE,
				"--alpha-start", "0", "--alpha-end", "0", "--alpha-step", "1",
				"-o", outPath,
			]);
			expect(code).toBe(0);
			expect(stderr).toBe("");
			expect(stdout).toContain("Wrote Excel workbook");
			expect(existsSync(outPath)).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 20000);
});