import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { TOOL_CATALOG, deriveParameters } from "../../mcp/catalog";
import { createMcpCfdHandlers, type McpCfdDependencies } from "../../mcp/cfd-tools";
import { CFD_MCP_RESPONSE_BYTES } from "../../mcp/cfd-resources";
import { CfdError } from "../../integrations/cfd/errors";
import { createDependencyReport } from "../../integrations/deps/report";
import { createCfdResultStore, type StoredCfdResult } from "../../integrations/cfd/result-store";
import type { CfdRequestInput } from "../../integrations/cfd/types";
import { cfdFixture } from "./cfd-fixture";
import { createAirfoil } from "../../core/airfoil";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

function harness(overrides: Partial<McpCfdDependencies> = {}) {
	const calls: { kind: string; input: CfdRequestInput }[] = [];
	let saves = 0;
	const dependencies: McpCfdDependencies = {
		async run(input) { calls.push({ kind: "owned", input }); return cfdFixture(); },
		async runTutorial(input) { calls.push({ kind: "tutorial", input }); return cfdFixture(); },
		async extract() { return createAirfoil("NACA 0012"); },
		async detect(signal) {
			expect(signal.aborted).toBe(false);
			return { ...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"], observations: [] }),
				collection: { mode: "detect", status: "completed", unsettledDependencies: [] } };
		},
		getStore: () => ({ ...createCfdResultStore(), async save(result) {
			saves++;
			const { toCfdJsonSummary } = await import("../../integrations/cfd/types");
			// Persistence is exercised with real files in cfd-resources.test.ts.
			return { id: "a".repeat(32), schemaVersion: 1, createdAt: "test", summary: toCfdJsonSummary(result), history: {} } as StoredCfdResult;
		} }),
		...overrides,
	};
	return { handlers: createMcpCfdHandlers(dependencies), calls, saves: () => saves };
}
const input = { airfoil: "NACA 0012", alpha: 5, Re: 1e6 };
function parsed(result: { content: { text: string }[] }) { return JSON.parse(result.content[0].text); }

describe("shared MCP CFD tools", () => {
	test("derives backend and preset schemas from the catalog", () => {
		const params = deriveParameters(TOOL_CATALOG.cfd_run.schema);
		expect(params.find(p => p.name === "backend")?.enum).toEqual(["auto", "openfoam", "su2"]);
		expect(params.find(p => p.name === "preset")?.enum).toHaveLength(5);
		for (const invalid of [{ Re: -1 }, { Mach: Infinity }, { backend: "typo" }, { iterations: 1.2 }]) {
			expect(z.object(TOOL_CATALOG.cfd_run.schema).safeParse({ ...input, ...invalid }).success).toBe(false);
		}
	});
	test("omitted selection preserves tutorial Mach and area, and labels the diagnostic", async () => {
		const h = harness(), response = await h.handlers.run(input);
		expect(response.isError).not.toBe(true);
		expect(h.calls[0]).toMatchObject({ kind: "tutorial", input: { mach: 0, reference: { area: 1 }, backend: "openfoam" } });
		expect(parsed(response)).toMatchObject({ mode: "tutorial-diagnostic", resultId: "a".repeat(32), result: { support: "diagnostic-only", liftToDrag: 50 } });
		expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThan(CFD_MCP_RESPONSE_BYTES);
	});
	test.each(["auto", "openfoam", "su2"] as const)("explicit %s uses owned defaults and labels diagnostic-only support", async backend => {
		const h = harness(), response = await h.handlers.run({ ...input, backend });
		expect(h.calls[0]).toMatchObject({ kind: "owned", input: { backend, mach: 0.15, mesh: "medium", preset: "low-speed-steady" } });
		expect(response.isError).not.toBe(true);
		expect(parsed(response)).toMatchObject({ mode: "owned", result: { support: "diagnostic-only" } });
	});
	test("owned unconverged result still reports isError true", async () => {
		const h = harness({ async run() { const base = cfdFixture(); return { ...base, convergence: { ...base.convergence, state: "unconverged", reasons: ["residuals not settled"] } }; } });
		const response = await h.handlers.run({ ...input, backend: "openfoam" });
		expect(response.isError).toBe(true);
	});
	test("preset alone uses owned selection and preserves supplied physical conditions", async () => {
		const h = harness();
		await h.handlers.run({ ...input, preset: "compressible-steady", Mach: 0.7, chord: 2, iterations: 9000, mesh: "fine" });
		expect(h.calls[0]).toMatchObject({ kind: "owned", input: { backend: "auto", mach: 0.7, chord: 2, iterations: 9000, mesh: "fine" } });
	});
	test.each([{ componentId: "wing" }, { airfoil: undefined }, { Mach: 0.2 }, { mesh: "fine" }, { chord: 2 }, { iterations: 99 }, { station: 0.5 }])("rejects ambiguous/invalid tutorial input before a solve: %j", async change => {
		const h = harness();
		expect((await h.handlers.run({ ...input, ...change })).isError).toBe(true);
		expect(h.calls).toEqual([]); expect(h.saves()).toBe(0);
	});
	test("returns exact typed unsupported errors without publishing a result", async () => {
		const h = harness({ async run() { throw new CfdError("unsupported-request", "No reviewed SU2 tuple for this runtime", { backend: "su2", retryable: false }); } });
		const response = await h.handlers.run({ ...input, backend: "su2" });
		expect(parsed(response)).toMatchObject({ error: { code: "unsupported-request", backend: "su2", message: "No reviewed SU2 tuple for this runtime" } });
		expect(response.isError).toBe(true); expect(h.saves()).toBe(0);
	});
	test("forwards cancellation and waits for solver cleanup without publishing late results", async () => {
		const controller = new AbortController(); let cleaned = false;
		const h = harness({ async run(request) {
			expect(request.signal).toBe(controller.signal);
			controller.abort(); await Promise.resolve(); cleaned = true;
			return cfdFixture();
		} });
		const response = await h.handlers.run({ ...input, backend: "openfoam" }, { signal: controller.signal });
		expect(cleaned).toBe(true); expect(h.saves()).toBe(0);
		expect(parsed(response).error.code).toBe("cancellation");
	});
	test("cancellation during VSP extraction prevents the later solve", async () => {
		const controller = new AbortController();
		const h = harness({ async extract(component, station, signal) {
			expect(component).toBe("wing"); expect(station).toBe(0.4); expect(signal).toBe(controller.signal); controller.abort(); return createAirfoil("NACA 0012");
		} });
		const response = await h.handlers.run({ componentId: "wing", station: 0.4, alpha: 5, Re: 1e6 }, { signal: controller.signal });
		expect(response.isError).toBe(true); expect(h.calls).toEqual([]); expect(h.saves()).toBe(0);
	});
	test("MCP client cancellation reaches the solver and settles cleanup", async () => {
		let started!: () => void, finished!: () => void;
		const running = new Promise<void>(resolve => { started = resolve; });
		const settled = new Promise<void>(resolve => { finished = resolve; });
		let aborted = false;
		const h = harness({ async run(request) {
			started();
			await new Promise<void>(resolve => request.signal!.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true }));
			return cfdFixture();
		} });
		const server = new McpServer({ name: "cfd-cancellation-test", version: "1" });
		server.tool("cfd_run", TOOL_CATALOG.cfd_run.schema, async (args, extra) => {
			try { return await h.handlers.run(args, { signal: extra.signal }); } finally { finished(); }
		});
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "cfd-cancellation-client", version: "1" });
		const controller = new AbortController();
		try {
			await server.connect(serverTransport); await client.connect(clientTransport);
			const response = client.callTool({ name: "cfd_run", arguments: { ...input, backend: "openfoam" } }, undefined, { signal: controller.signal }).catch(error => error);
			await running; controller.abort();
			expect(await response).toBeInstanceOf(Error);
			await settled;
			expect(aborted).toBe(true); expect(h.saves()).toBe(0);
		} finally { await client.close(); await server.close(); }
	});
	test("lists the shared five product presets and separate diagnostics", async () => {
		const response = await harness().handlers.list();
		expect(parsed(response).presets).toHaveLength(5);
		expect(parsed(response).diagnostics.length).toBeGreaterThan(0);
		expect(parsed(response).presets.flatMap((p: { backends: { selectable: boolean }[] }) => p.backends).every((b: { selectable: boolean }) => !b.selectable)).toBe(true);
	});
	test("coefficient checks never claim qualification, including an unchecked CM", async () => {
		const h = harness(), list = parsed(await h.handlers.list());
		const preset = list.diagnostics[0];
		const result = parsed(await h.handlers.verify({ preset: preset.id, cl: (preset.expect.cl[0] + preset.expect.cl[1]) / 2, cd: (preset.expect.cd[0] + preset.expect.cd[1]) / 2, cm: 0.3 }));
		expect(result).toMatchObject({ qualification: "not-assessed", assessment: "coefficient-range", pass: true, unchecked: [{ coefficient: "cm" }] });
	});
});
