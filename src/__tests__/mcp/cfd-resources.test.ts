import { afterEach, describe, expect, test } from "bun:test";
import { copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCfdResultStore, CFD_RESULT_FILE_BYTES, CFD_RETAINED_HISTORY_SAMPLES } from "../../integrations/cfd/result-store";
import { readCfdResource, CFD_MCP_RESPONSE_BYTES } from "../../mcp/cfd-resources";
import { cfdFixture } from "./cfd-fixture";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const temporary: string[] = [];
async function fixture() {
	const parent = await mkdtemp(join(tmpdir(), "aerotui-cfd-resources-"));
	temporary.push(parent);
	const root = join(parent, "results");
	return { parent, root, store: createCfdResultStore(root) };
}
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe("owned bounded CFD results", () => {
	test("preserves tutorial residual-window evidence through stored summary resources", async () => {
		const { store } = await fixture();
		const result = cfdFixture();
		const residualWindow = { samples: 100, requiredSamples: 100, firstIteration: 1901, lastIteration: 2000, maxima: { p: 4e-5, k: 2e-4, h: 2e-5 }, limits: { p: 1e-5, U: 1e-5, h: 1e-5, k: 1e-5, omega: 1e-5 } };
		const saved = await store.save({ ...result, convergence: { ...result.convergence, state: "unconverged", residualWindow } });
		const read = await store.read(saved.id);
		expect(read.summary.convergence.residualWindow).toEqual(residualWindow);
		const resource = await readCfdResource(`cfd-result://${saved.id}/summary`, store);
		expect(JSON.parse(resource.text).convergence.residualWindow).toEqual(residualWindow);
	});
	test("retains finite typed histories, opaque IDs and metadata without reading volume files", async () => {
		const { root, store } = await fixture();
		const saved = await store.save(cfdFixture());
		expect(saved.id).toMatch(/^[a-f0-9]{32}$/);
		expect(await readdir(join(root, saved.id))).toEqual(["result.json"]);
		const loaded = await store.read(saved.id);
		expect(loaded.summary).toMatchObject({ CL: 0.5, support: "diagnostic-only", topTransition: null });
		expect(loaded.history.coefficient.columns).toEqual(["sample", "CL", "CD", "CM"]);
		expect(loaded.history.coefficient.rows[0]).toEqual([0, 0.5, 0.01, -0.02]);
		expect(loaded.history.residual.rows[1][0]).toBe(2);
		expect(loaded.summary.artifacts[0].bytes).toBe(1_000_000_000);
		if (process.platform !== "win32") expect((await lstat(join(root, saved.id, "result.json"))).mode & 0o777).toBe(0o600);
	});

	test("keeps the dense history tail and reports original counts and offsets", async () => {
		const { store, root } = await fixture();
		const count = CFD_RETAINED_HISTORY_SAMPLES + 71;
		const saved = await store.save(cfdFixture(count));
		const loaded = await store.read(saved.id);
		expect(loaded.history.coefficient.totalSamples).toBe(count);
		expect(loaded.history.coefficient.offset).toBe(71);
		expect(loaded.history.coefficient.rows).toHaveLength(CFD_RETAINED_HISTORY_SAMPLES);
		expect(loaded.history.coefficient.rows.at(-1)![0]).toBe(count - 1);
		expect((await lstat(join(root, saved.id, "result.json"))).size).toBeLessThanOrEqual(CFD_RESULT_FILE_BYTES);
	});

	test.each(["../outside", "..", "/tmp/test", "A".repeat(32), "a".repeat(31), "%2e%2e", "a".repeat(32) + "/result.json"])("rejects invalid ID %s", async id => {
		const { store } = await fixture();
		await expect(store.read(id)).rejects.toThrow("Invalid CFD result ID");
	});
	test("rejects an unknown ID", async () => {
		const { store } = await fixture();
		await expect(store.read("a".repeat(32))).rejects.toThrow();
	});
	test.each(["root", "directory", "file", "hardlink"])("rejects %s redirection", async kind => {
		const { store, root, parent } = await fixture();
		const saved = await store.save(cfdFixture());
		const original = join(root, saved.id, "result.json");
		const outside = join(parent, "outside.json");
		await copyFile(original, outside);
		if (kind === "root") {
			await rm(root, { recursive: true });
			await mkdir(join(parent, "elsewhere", saved.id), { recursive: true });
			await copyFile(outside, join(parent, "elsewhere", saved.id, "result.json"));
			await symlink(join(parent, "elsewhere"), root, "dir");
		} else if (kind === "directory") {
			await rm(join(root, saved.id), { recursive: true });
			await mkdir(join(parent, "elsewhere"));
			await copyFile(outside, join(parent, "elsewhere", "result.json"));
			await symlink(join(parent, "elsewhere"), join(root, saved.id), "dir");
		} else {
			await rm(original);
			if (kind === "file") await symlink(outside, original);
			else await link(outside, original);
		}
		await expect(store.read(saved.id)).rejects.toThrow();
	});
	test("rejects copied records under a different case ID", async () => {
		const { store, root } = await fixture();
		const a = await store.save(cfdFixture()), b = await store.save(cfdFixture());
		await copyFile(join(root, a.id, "result.json"), join(root, b.id, "result.json"));
		await expect(store.read(b.id)).rejects.toThrow("identity");
	});
	test.each(["oversized", "invalid-json", "invalid-number", "ragged-history"])("rejects %s data", async kind => {
		const { store, root } = await fixture();
		const saved = await store.save(cfdFixture()), path = join(root, saved.id, "result.json");
		const record = JSON.parse(await readFile(path, "utf8"));
		if (kind === "oversized") await writeFile(path, " ".repeat(CFD_RESULT_FILE_BYTES + 1));
		else if (kind === "invalid-json") await writeFile(path, "{");
		else {
			if (kind === "invalid-number") record.summary.CL = null;
			else record.history.coefficient.rows[0].pop();
			await writeFile(path, JSON.stringify(record));
		}
		await expect(store.read(saved.id)).rejects.toThrow();
	});
	test("does not publish a pre-cancelled result", async () => {
		const { store, root } = await fixture();
		const controller = new AbortController(); controller.abort();
		await expect(store.save(cfdFixture(), controller.signal)).rejects.toThrow();
		expect(await readdir(root).catch(() => [])).toEqual([]);
	});
	test("cancellation after persistence begins leaves no published record", async () => {
		const { store, root } = await fixture();
		const controller = new AbortController();
		const saving = store.save(cfdFixture(1000), controller.signal);
		controller.abort();
		await expect(saving).rejects.toThrow();
		expect(await readdir(root).catch(() => [])).toEqual([]);
	});
	test("adapts large multi-field histories to both disk and response limits", async () => {
		const { store, root } = await fixture();
		const result = cfdFixture(1000);
		const fields = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`field${i}`, Float64Array.from({ length: 1000 }, () => 1.2345678901234567e-123)]));
		const saved = await store.save({ ...result, residualHistory: { sample: result.residualHistory.sample, fields } });
		expect(saved.history.residual.rows.length).toBeLessThan(1000);
		expect((await lstat(join(root, saved.id, "result.json"))).size).toBeLessThanOrEqual(CFD_RESULT_FILE_BYTES);
		const response = await readCfdResource(`cfd-result://${saved.id}/history`, store);
		expect(Buffer.byteLength(JSON.stringify({ contents: [response] }))).toBeLessThanOrEqual(CFD_MCP_RESPONSE_BYTES);
		const page = JSON.parse(response.text);
		expect(page.residual.rows.length).toBeGreaterThan(0);
		expect(page.residual.nextOffset).toBe(page.residual.rows.length);
	});
});

describe("CFD resource projections", () => {
	test("pages JSON/CSV histories with independent sample columns and bounded replies", async () => {
		const { store } = await fixture();
		const saved = await store.save(cfdFixture(1000));
		const json = await readCfdResource(`cfd-result://${saved.id}/history?offset=2&limit=3`, store);
		const page = JSON.parse(json.text);
		expect(page.coefficient.rows).toHaveLength(3);
		expect(page.coefficient.rows[0][0]).toBe(2);
		expect(page.residual.rows[0][0]).toBe(4);
		expect(page.coefficient.nextOffset).toBe(5);
		const csv = await readCfdResource(`cfd-result://${saved.id}/history?format=csv&series=coefficient&limit=2`, store);
		expect(csv.mimeType).toBe("text/csv");
		expect(csv.text.split("\n")[0]).toBe("sample,CL,CD,CM");
		for (const part of ["summary", "history", "artifacts"]) {
			const result = await readCfdResource(`cfd-result://${saved.id}/${part}`, store);
			expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(CFD_MCP_RESPONSE_BYTES);
		}
	});
	test.each(["history?offset=-1", "history?offset=1.5", "history?limit=99999", "history?format=xml", "history?format=csv", "history?file=/etc/passwd", "summary?offset=1", "history?limit=1&limit=2", "artifacts/../../summary"])("rejects unsupported resource %s", async suffix => {
		const { store } = await fixture(); const saved = await store.save(cfdFixture());
		await expect(readCfdResource(`cfd-result://${saved.id}/${suffix}`, store)).rejects.toThrow();
	});
});

describe("CFD resources through the production MCP server", () => {
	for (const lazy of [false, true]) {
		test(`${lazy ? "lazy" : "eager"} mode exposes and reads all CFD resources and the shared tools`, async () => {
			const { parent } = await fixture();
			const store = createCfdResultStore(join(parent, "cfd", "results"));
			const saved = await store.save(cfdFixture());
			const binary = process.env.AEROTUI_TEST_BINARY;
			const transport = new StdioClientTransport({ command: binary ?? process.execPath,
				args: binary ? ["--mcp"] : ["run", join(import.meta.dir, "../../mcp/server.ts")], cwd: parent,
				env: { ...process.env, AEROTUI_HOME: parent, AEROTUI_VAULT: "", AEROTUI_MCP_LAZY: String(lazy) }, stderr: "pipe" });
			let stderr = "";
			transport.stderr?.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-8192); });
			const client = new Client({ name: "cfd-resource-regression", version: "1" });
			try {
				await client.connect(transport);
				const templates = await client.listResourceTemplates();
				expect(templates.resourceTemplates.filter(t => t.uriTemplate.startsWith("cfd-result://"))).toHaveLength(3);
				if (!lazy) {
					for (const uri of ["airfoil://naca", "settings://defaults", "docs://analysis"]) {
						expect((await client.readResource({ uri })).contents).toHaveLength(1);
					}
				}
				for (const part of ["summary", "artifacts", "history", "history?offset=1&limit=1", "history?format=csv&series=residual&limit=2"]) {
					const result = await client.readResource({ uri: `cfd-result://${saved.id}/${part}` });
					expect(result.contents).toHaveLength(1);
					expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(CFD_MCP_RESPONSE_BYTES);
				}
				for (const suffix of ["history?limit=9999", "summary?path=/etc/passwd", "artifacts/../../summary"]) {
					await expect(client.readResource({ uri: `cfd-result://${saved.id}/${suffix}` })).rejects.toThrow();
				}
				await expect(client.readResource({ uri: `cfd-result://${"f".repeat(32)}/summary` })).rejects.toThrow();
				const invalidRecord = structuredClone(saved);
				// A corrupt file can contain many invalid cells; protocol errors
				// must remain bounded instead of returning a giant schema report.
				const malformed = { ...invalidRecord, history: { ...invalidRecord.history, coefficient: {
					...invalidRecord.history.coefficient, rows: Array.from({ length: 1000 }, () => [null, null, null, null]),
				} } };
				await writeFile(join(parent, "cfd", "results", saved.id, "result.json"), JSON.stringify(malformed));
				const error = await client.readResource({ uri: `cfd-result://${saved.id}/summary` }).catch(error => error);
				expect(error).toBeInstanceOf(Error);
				expect(Buffer.byteLength(String(error))).toBeLessThan(8192);
				const call = (name: string, args: Record<string, unknown>) => client.callTool(lazy ? { name: "execute_tool", arguments: { tool_name: name, arguments: args } } : { name, arguments: args });
				const list = await call("cfd_list_presets", {});
				const first = list.content as { type: string; text: string }[];
				expect(list.isError, stderr).not.toBe(true);
				const catalog = JSON.parse(first[0].text);
				expect(catalog.presets).toHaveLength(5);
				const diagnostic = catalog.diagnostics[0];
				const verify = await call("cfd_verify", { preset: diagnostic.id, cl: (diagnostic.expect.cl[0] + diagnostic.expect.cl[1]) / 2, cd: (diagnostic.expect.cd[0] + diagnostic.expect.cd[1]) / 2 });
				expect(JSON.parse((verify.content as { text: string }[])[0].text).qualification).toBe("not-assessed");
				const invalid = await call("cfd_run", { airfoil: "NACA 0012", alpha: 5, Re: 1e6, Mach: 0.2 });
				expect(invalid.isError).toBe(true);
			} finally { await client.close(); await transport.close(); }
		}, 60_000);
	}
});
