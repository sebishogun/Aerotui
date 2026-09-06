import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { solveCalculix } from "../../integrations/openvsp/fea-solve";

const live = process.env.AEROTUI_RUN_CALCULIX_INTEGRATION === "1" ? test : test.skip;
live("public CalculiX solve retains complete results and scales with elastic load", async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-shell-live-"));
	try {
		const path = join(root, "shell.inp");
		const input = await readFile("src/__tests__/fixtures/calculix/clamped-shell.inp");
		await writeFile(path, input);
		const first = await solveCalculix(path, { load: 10 }, 15000);
		expect(first.success, first.error).toBe(true);
		expect(first.maxDisp).toBeGreaterThan(0);
		expect(first.maxVonMises).toBeGreaterThan(0);
		const original = await readFile(first.frdPath!);
		const second = await solveCalculix(path, { load: 20 }, 15000);
		expect(second.success, second.error).toBe(true);
		expect(second.frdPath).not.toBe(first.frdPath);
		expect(second.maxDisp! / first.maxDisp!).toBeCloseTo(2, 3);
		expect(second.maxVonMises! / first.maxVonMises!).toBeCloseTo(2, 3);
		expect(first.nodes).toBeGreaterThan(13);
		expect(first.results!.size).toBe(first.nodes!);
		expect(second.results!.size).toBe(second.nodes!);
		expect(await readFile(first.frdPath!)).toEqual(original);
		expect(await readFile(path)).toEqual(input);
	} finally { await rm(root, { recursive: true, force: true }); }
}, 40000);
