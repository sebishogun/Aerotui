import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { runCommandTreeArgv } from "../../integrations/process-runner";
import type { Su2SetupPlan } from "../../integrations/cfd/su2/setup";

const enabled = process.env.AEROTUI_RUN_SU2_SETUP_INTEGRATION === "1";
let root = "", application = "", good = "", bad = "", gmsh = "";
let sequence = 0;
let environment: NodeJS.ProcessEnv;
async function command(args: string[]) {
	const result = await runCommandTreeArgv({ args: [application, ...args], cwd: root, env: environment,
		timeout: 140_000, killGraceMs: 200, maxOutputBytes: 256 * 1024, stdin: "ignore" });
	await writeFile(join(root, `command-${sequence++}.json`), JSON.stringify({ args, ...result }, null, 2));
	return result;
}
describe.skipIf(!enabled)("compiled existing SU2 setup route", () => {
	beforeAll(async () => {
		const inputs = ["AEROTUI_TEST_APP_BINARY", "AEROTUI_TEST_SU2_CORRECTED", "AEROTUI_TEST_SU2_BASELINE", "AEROTUI_TEST_GMSH"].map(name => {
			const value = process.env[name];
			if (!value || !isAbsolute(value)) throw new Error(`Native setup test requires absolute ${name}`);
			return value;
		});
		for (const path of inputs) await access(path);
		[application] = inputs;
		root = await mkdtemp(join(tmpdir(), "aerotui SU2 activation-"));
		const tools = join(root, "tools with spaces"); await mkdir(tools);
		[good, bad, gmsh] = ["corrected SU2_CFD", "baseline SU2_CFD", "selected gmsh"].map(name => join(tools, name));
		for (const [index, path] of [good, bad, gmsh].entries()) { await copyFile(inputs[index + 1], path); await chmod(path, 0o700); }
		environment = { ...process.env, AEROTUI_HOME: join(root, "student data"), OMP_NUM_THREADS: "2", LD_AUDIT: "" };
	}, 20_000);
	afterAll(async () => {
		if (!root) return;
		if (process.env.AEROTUI_RETAIN_SU2_SETUP_EVIDENCE === "1") console.info(`Retained native SU2 setup evidence: ${root}`);
		else await rm(root, { recursive: true, force: true });
	});
	test("activates the verified pair and preserves it when the uncorrected build fails", async () => {
		const args = ["setup", "su2", "--executable", good, "--gmsh", gmsh, "--json"];
		const preview = await command(args);
		expect(preview.success, preview.stderr).toBe(true);
		const plan: Su2SetupPlan = JSON.parse(preview.stdout);
		expect(await Bun.file(plan.destination).exists()).toBe(false);
		const applied = await command([...args, "--apply", plan.digest]);
		expect(applied.success, applied.stderr).toBe(true);
		const receipt = JSON.parse(applied.stdout);
		expect(receipt.applied).toBe(true);
		expect(receipt.qualified).toBe(false);
		expect(receipt.verification.iterations).toBe(1);
		expect(receipt.verification.lastIteration).toBe(0);
		expect(receipt.verification.surfacePoints).toBeGreaterThan(100);
		const before = await readFile(plan.destination);
		const doctor = await command(["doctor", "--feature", "su2", "--json"]);
		const report = JSON.parse(doctor.stdout);
		expect(report.dependencies.su2.path).toBe(good);
		expect(report.dependencies.gmsh.path).toBe(gmsh);
		expect(report.dependencies.su2.state).toBe("detected");
		expect(report.dependencies.gmsh.applicableFeatures).toEqual(["su2"]);
		const verified = await command(["doctor", "--feature", "su2", "--verify", "--json"]);
		expect(verified.success, verified.stderr).toBe(true);
		const verifiedReport = JSON.parse(verified.stdout);
		expect(verifiedReport.ready).toBe(true);
		expect(verifiedReport.dependencies.su2.state).toBe("operational");
		expect(verifiedReport.dependencies.gmsh.state).toBe("operational");
		expect(verifiedReport.dependencies.su2.qualification.status).toBe("diagnostic-only");
		const badArgs = ["setup", "su2", "--executable", bad, "--gmsh", gmsh, "--json"];
		const badPreview = await command(badArgs);
		expect(badPreview.success, badPreview.stderr).toBe(true);
		const badPlan: Su2SetupPlan = JSON.parse(badPreview.stdout);
		const failed = await command([...badArgs, "--apply", badPlan.digest]);
		expect(failed.success).toBe(false);
		expect(failed.stderr).toMatch(/non-finite.*Orthogonality/);
		expect(await readFile(plan.destination)).toEqual(before);
	}, 290_000);
});
