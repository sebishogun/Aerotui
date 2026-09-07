import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = resolve(import.meta.dir, "../../..");
const fixture = join(root, "src/__tests__/fixtures/cfd/coefficient-backend.ts");
const input = { airfoil: "NACA 0012", engine: "openfoam", Re: 1e6, Mach: 0, output_format: "json" };
function texts(response: Record<string, unknown>): string[] {
	return ((response.content ?? []) as { text?: string }[]).flatMap(item => item.text ? [item.text] : []);
}

for (const lazy of [false, true]) describe(`generic CFD MCP (${lazy ? "lazy" : "eager"})`, () => {
	let home: string, client: Client;
	const configure = (mode: string) => writeFile(join(home, "control.json"), JSON.stringify({ mode }));
	const call = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => client.callTool(
		lazy ? { name: "execute_tool", arguments: { tool_name: name, arguments: args } } : { name, arguments: args }, undefined, { signal });
	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), "aerotui-cfd-coefficients-")); await configure("completed");
		client = new Client({ name: "cfd-coefficient-routing", version: "1" });
		await client.connect(new StdioClientTransport({ command: process.execPath,
			args: ["run", fixture, "--fixture-mcp"], cwd: root, stderr: "pipe",
			env: { ...process.env, AEROTUI_HOME: home, AEROTUI_VAULT: "", AEROTUI_MCP_LAZY: String(lazy) } }));
	});
	afterAll(async () => { try { await client?.close(); } finally { if (home) await rm(home, { recursive: true, force: true }); } });
	test("single-point diagnostic retains support, unknown transitions, and a readable result resource", async () => {
		await configure("completed");
		const response = await call("analyze_airfoil", { ...input, alpha: 5 });
		expect(response.isError).not.toBe(true);
		const data = JSON.parse(texts(response)[0]);
		expect(data.cfd).toMatchObject({ status: "completed", convergence: "converged", support: "diagnostic-only" });
		expect(data.transition).toEqual({ top_xtr: null, bot_xtr: null });
		const resource = await client.readResource({ uri: `cfd-result://${data.cfd.resultId}/summary` });
		const summary = JSON.parse((resource.contents[0] as { text: string }).text);
		expect(summary).toMatchObject({ backend: "openfoam", support: "diagnostic-only", CL: data.results.CL });
	});
	test("unconverged point and polar are errors with retained evidence, without fabricated characteristics", async () => {
		await configure("unconverged");
		const point = await call("analyze_airfoil", { ...input, alpha: 5 });
		expect(point.isError).toBe(true); expect(JSON.parse(texts(point)[0]).cfd.reasons).toContain("forces not settled");
		const response = await call("generate_polar", { ...input, alpha_start: 0, alpha_end: 2, alpha_step: 1 });
		expect(response.isError).toBe(true);
		const data = JSON.parse(texts(response)[0]);
		expect(data.points).toHaveLength(3); expect(data.characteristics).toBeNull();
		expect(data.cfd).toMatchObject({ requestedPoints: 3, completedPoints: 3 });
		expect(data.convergenceStats.convergedPoints).toBe(0);
		expect(data.points.every((point: { cfd: { resultId: string } }) => /^[a-f0-9]{32}$/.test(point.cfd.resultId))).toBe(true);
	});
	test("batch reports unavailable maxima and an error for unconverged evidence", async () => {
		await configure("unconverged");
		const response = await call("batch_analyze", { ...input, alpha_range: { start: 0, end: 2, step: 1 }, Re_list: [1e6] });
		expect(response.isError).toBe(true);
		const data = JSON.parse(texts(response)[1].replace(/^```json\n|\n```$/g, ""));
		expect(data.results[0]).toMatchObject({ CLmax: null, LDmax: null });
		expect(texts(response)[0]).toContain("n/a");
		expect(texts(response)[0]).not.toContain("NaN");
		expect(data.cfdRuns[0].results).toHaveLength(3);
	});
	test("client cancellation reaches the generic solver and completes cleanup", async () => {
		await configure("wait"); await writeFile(join(home, "events.jsonl"), "");
		const controller = new AbortController();
		const running = call("analyze_airfoil", { ...input, alpha: 5 }, controller.signal).catch(error => error);
		try {
			const until = async (text: string) => {
				for (let i = 0; i < 100; i++) {
					if ((await readFile(join(home, "events.jsonl"), "utf8")).includes(text)) return;
					await Bun.sleep(20);
				}
				throw new Error(`Solver did not report ${text}`);
			};
			await until('"started"'); controller.abort();
			expect(await running).toBeInstanceOf(Error);
			await until('"aborted":true');
		} finally { controller.abort(); await running; }
	});
});
