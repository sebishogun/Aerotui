/**
 * F3 eager-mode smoke: in standard (non-lazy) mode every catalogue tool must
 * register with the MCP server through the SDK — listTools() must expose all
 * of them (the F3 refactor moved the schemas into TOOL_CATALOG; a broken
 * registration would silently drop tools here).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TOOL_CATALOG } from "../../mcp/catalog";

const PROJECT_ROOT = resolve(import.meta.dir, "../../..");
let client: Client;
let testHome: string;

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-eager-"));
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: ["run", resolve(PROJECT_ROOT, "src/mcp/server.ts")],
		cwd: PROJECT_ROOT,
		env: {
			...process.env,
			AEROTUI_HOME: testHome,
			AEROTUI_VAULT: "",
			// No AEROTUI_MCP_LAZY → standard mode, all tools registered directly.
		},
		stderr: "pipe",
	});
	client = new Client({ name: "eager-catalog-smoke", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
	}
});

describe("eager MCP catalogue registration", () => {
	test("every catalogue tool is exposed by the server", async () => {
		const { tools } = await client.listTools();
		const exposed = new Set(tools.map((t) => t.name));
		const catalogued = new Set(Object.keys(TOOL_CATALOG));
		expect(exposed.size).toBe(catalogued.size);
		expect([...catalogued].filter((n) => !exposed.has(n))).toEqual([]);
	}, 20000);

	test("a registered tool's exposed schema matches the catalogue schema (names + required)", () => {
		return client.listTools().then(async ({ tools }) => {
			const analyze = tools.find((t) => t.name === "analyze_airfoil");
			expect(analyze).toBeDefined();
			const inputSchema = analyze?.inputSchema as Record<string, unknown> | undefined;
			const props = (inputSchema?.properties ?? {}) as Record<string, { type?: string }>;
			expect(Object.keys(props).sort()).toEqual(
				Object.keys(TOOL_CATALOG.analyze_airfoil.schema).sort(),
			);
			const required = (inputSchema?.required ?? []) as string[];
			expect(required.sort()).toEqual(
				Object.entries(TOOL_CATALOG.analyze_airfoil.schema)
					.filter(([, f]) => !f.isOptional())
					.map(([k]) => k)
					.sort(),
			);
		});
	}, 20000);
});