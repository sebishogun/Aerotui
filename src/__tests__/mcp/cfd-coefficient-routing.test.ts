import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { CFD_MCP_RESPONSE_BYTES } from "../../mcp/cfd-resources";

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
	test("a partly failed CFD batch retains completed evidence without reporting sweep maxima", async () => {
		await configure("partial");
		const response = await call("batch_analyze", { ...input, alpha_range: { start: 0, end: 2, step: 1 }, Re_list: [1e6] });
		expect(response.isError).toBe(true);
		const data = JSON.parse(texts(response)[1].replace(/^```json\n|\n```$/g, ""));
		expect(data.results[0]).toMatchObject({ points: 2, CLmax: null, LDmax: null, alphaLDmax: null });
		expect(data.cfdRuns[0].accounting).toMatchObject({ requestedPoints: 3, completedPoints: 2 });
		expect(data.cfdRuns[0].results).toHaveLength(2);
	});
	test("SU2 is available through the advertised generic schemas and preserves its result resources", async () => {
		await configure("completed");
		if (lazy) {
			const schema = await client.callTool({ name: "get_tool_schema", arguments: { tool_name: "analyze_airfoil" } });
			expect(texts(schema).join("\n")).toContain("su2");
		} else {
			const listed = await client.listTools();
			for (const name of ["analyze_airfoil", "generate_polar", "batch_analyze"]) {
				expect(JSON.stringify(listed.tools.find(tool => tool.name === name)?.inputSchema)).toContain('"su2"');
			}
		}
		const point = await call("analyze_airfoil", { ...input, engine: "su2", Mach: 0.15, alpha: 5 });
		expect(point.isError).not.toBe(true);
		const data = JSON.parse(texts(point)[0]);
		expect(data.cfd).toMatchObject({ support: "qualified", convergence: "converged" });
		const resource = await client.readResource({ uri: `cfd-result://${data.cfd.resultId}/summary` });
		expect(JSON.parse((resource.contents[0] as { text: string }).text).backend).toBe("su2");
		for (const [name, args] of [
			["generate_polar", { alpha_start: 0, alpha_end: 2, alpha_step: 1 }],
			["batch_analyze", { alpha_range: { start: 0, end: 2, step: 1 }, Re_list: [1e6] }],
		] as const) expect((await call(name, { ...input, engine: "su2", Mach: 0.15, ...args })).isError).not.toBe(true);
	});
	test("invalid, unsupported and oversized CFD requests execute no points", async () => {
		await configure("completed");
		await writeFile(join(home, "events.jsonl"), "");
		for (const [name, args] of [
			["analyze_airfoil", { engine: "su2", Mach: 0, alpha: 5 }],
			["generate_polar", { alphas: [] }],
			["generate_polar", { alphas: Array.from({ length: 65 }, (_, i) => i / 10) }],
			["generate_polar", { alpha_start: 0, alpha_end: 8, alpha_step: 0.1 }],
			["generate_polar", { alpha_start: 0, alpha_end: 2, alpha_step: -1 }],
			["batch_analyze", { alpha_range: { start: 0, end: 2, step: 1 }, Re_list: [1e6, -1] }],
			["batch_analyze", { alpha_range: { start: 0, end: 7, step: 1 }, Re_list: Array(9).fill(1e6) }],
		] as const) {
			const response = await call(name, { ...input, ...args });
			expect(response.isError, `${name}: ${JSON.stringify(args)}`).toBe(true);
			expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
		}
		expect(await readFile(join(home, "events.jsonl"), "utf8")).toBe("");
		await configure("unsupported");
		const response = await call("analyze_airfoil", { ...input, engine: "su2", Mach: 0.15, alpha: 5 });
		expect(response.isError).toBe(true);
		expect(texts(response).join(" ")).toContain("qualification");
		expect(await readFile(join(home, "events.jsonl"), "utf8")).toBe("");
	});
	test("batch support is checked for later conditions before starting its first sweep", async () => {
		await configure("unsupported-later"); await writeFile(join(home, "events.jsonl"), "");
		const response = await call("batch_analyze", { ...input, engine: "su2", Mach: 0.15,
			alpha_range: { start: 0, end: 2, step: 1 }, Re_list: [1e6, 2e6] });
		expect(response.isError).toBe(true); expect(texts(response).join(" ")).toContain("later Reynolds");
		expect(await readFile(join(home, "events.jsonl"), "utf8")).toBe("");
	});
	test("64-point polar/batch replies stay bounded and retain every resource ID even with verbose diagnostics", async () => {
		await configure("verbose");
		for (const [name, args] of [
			["generate_polar", { alphas: Array.from({ length: 64 }, (_, i) => i / 10), output_format: "both" }],
			["batch_analyze", { alpha_range: { start: 0, end: 7, step: 1 }, Re_list: Array(8).fill(1e6) }],
		] as const) {
			const response = await call(name, { ...input, ...args });
			expect(response.isError).toBe(true);
			expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
			const raw = texts(response)[1].replace(/^\n---\nStructured Data:\n|^```json\n|\n```$/g, "");
			const data = JSON.parse(raw);
			const metadata = name === "generate_polar" ? data.points.map((point: { cfd: unknown }) => point.cfd) : data.cfdRuns.flatMap((run: { results: unknown[] }) => run.results);
			expect(metadata).toHaveLength(64);
			expect(new Set(metadata.map((entry: { resultId: string }) => entry.resultId)).size).toBe(64);
			for (const entry of [metadata[0], metadata.at(-1)]) {
				expect(entry.reasonCount).toBe(2);
				const resource = await client.readResource({ uri: entry.summaryUri });
				const summary = JSON.parse((resource.contents[0] as { text: string }).text);
				expect(summary.convergence.reasons[0].length).toBeGreaterThan(1000);
			}
		}
	});
	test("point formats and all-failed sweeps remain bounded with long Unicode/control-character errors", async () => {
		await configure("verbose");
		for (const output_format of ["text", "json", "both"]) {
			const response = await call("analyze_airfoil", { ...input, alpha: 5, output_format });
			expect(response.isError).toBe(true);
			expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
			expect(texts(response).join(" ")).toContain(output_format === "text" ? "cfd-result://" : '"resultId"');
		}
		await configure("failure");
		const point = await call("analyze_airfoil", { ...input, alpha: 5 });
		expect(point.isError).toBe(true);
		expect(Buffer.byteLength(JSON.stringify(point))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
		const response = await call("generate_polar", { ...input, alphas: Array.from({ length: 64 }, (_, i) => i / 10) });
		expect(response.isError).toBe(true);
		expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
		const data = JSON.parse(texts(response)[0]);
		expect(data.cfd.failures).toHaveLength(64);
		expect(data.cfd.failures.every((failure: { errorTruncated?: boolean }) => failure.errorTruncated)).toBe(true);
		expect(data.cfd.completedPoints).toBe(0);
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
