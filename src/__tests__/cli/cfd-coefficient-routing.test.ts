import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = resolve(import.meta.dir, "../../..");
let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), "aerotui-cfd-coefficients-")); });
afterEach(async () => { await rm(home, { recursive: true, force: true }); });
async function run(args: string[], mode = "unconverged") {
	await writeFile(join(home, "control.json"), JSON.stringify({ mode }));
	const process = Bun.spawn([Bun.argv[0], "run", "--preload", join(root, "src/__tests__/fixtures/cfd/coefficient-backend.ts"), join(root, "src/cli/index.ts"), ...args],
		{ cwd: home, env: { ...Bun.env, AEROTUI_HOME: home, AEROTUI_VAULT: join(home, "vault") }, stdout: "pipe", stderr: "pipe" });
	const [code, stdout, stderr] = await Promise.all([process.exited, new Response(process.stdout).text(), new Response(process.stderr).text()]);
	return { code, stdout, stderr };
}

describe("generic CFD CLI reporting", () => {
	test("analyze and polar return diagnostic data but exit nonzero when unconverged", async () => {
		const point = await run(["analyze", "NACA 0012", "-e", "openfoam", "--json"]);
		expect(point.code).toBe(1); expect(JSON.parse(point.stdout).result.cfd.convergence).toBe("unconverged");
		const polar = await run(["polar", "NACA 0012", "-e", "openfoam", "--alpha-start", "0", "--alpha-end", "2", "--alpha-step", "1", "--json"]);
		expect(polar.code).toBe(1); expect(JSON.parse(polar.stdout).characteristics).toBeNull();
		expect(JSON.parse(polar.stdout).polar.points).toHaveLength(3);
	});
	test("comparison never names an unconverged diagnostic as best L/D", async () => {
		const result = await run(["compare", "NACA 0012", "NACA 2412", "-e", "openfoam"]);
		expect(result.code).toBe(1); expect(result.stdout).toContain("Best L/D unavailable");
		expect(result.stdout).toContain("unconverged, diagnostic-only");
	});
	test("batch retains failed data without a success count or CL maximum", async () => {
		const result = await run(["batch", "polar", "NACA 0012", "-e", "openfoam", "--alpha-start", "0", "--alpha-end", "2", "--alpha-step", "1", "--json"]);
		expect(result.code).toBe(1);
		const data = JSON.parse(result.stdout);
		expect(data[0].result.points).toHaveLength(3); expect(data[0].error).toContain("unconverged");
		expect(result.stderr).toContain("0/1 successful"); expect(result.stderr).not.toContain("CL_max=");
	});
	test("stall rejects unconverged evidence before issuing a verdict", async () => {
		const result = await run(["stall", "NACA 0012", "-e", "openfoam", "--alpha-start", "0", "--alpha-end", "2", "--alpha-step", "1", "--json"]);
		expect(result.code).toBe(1); expect(result.stderr).toContain("Stall analysis unavailable");
		expect(result.stdout).not.toContain("No stall detected");
	});
	test("explicit SU2 honors qualification and never substitutes another engine", async () => {
		const args = ["analyze", "NACA 0012", "-e", "su2", "-M", "0.15", "--json"];
		const good = await run(args, "completed");
		expect(good.code).toBe(0); expect(JSON.parse(good.stdout).result.source).toBe("su2");
		const rejected = await run(args, "unsupported");
		expect(rejected.code).toBe(1); expect(rejected.stderr).toContain("No qualification for this fixture runtime");
	});
});
