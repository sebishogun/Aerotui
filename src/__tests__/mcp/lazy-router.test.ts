import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PROJECT_ROOT = resolve(import.meta.dir, "../../..");
let client: Client;
let testHome: string;

function firstTextContent(content: unknown): string {
	if (!Array.isArray(content) || content.length === 0) return "";
	const first = content[0];
	if (typeof first !== "object" || first === null) return "";
	const record = first as Record<string, unknown>;
	return record.type === "text" && typeof record.text === "string" ? record.text : "";
}

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-lazy-"));
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: ["run", resolve(PROJECT_ROOT, "src/mcp/server.ts")],
		cwd: PROJECT_ROOT,
		env: {
			...process.env,
			AEROTUI_HOME: testHome,
			AEROTUI_VAULT: "",
			AEROTUI_MCP_LAZY: "true",
		},
		stderr: "pipe",
	});
	client = new Client({ name: "lazy-router-regression", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
	}
});

describe("lazy MCP router", () => {
	test("applies schema defaults before dispatch", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "export_coordinates",
				arguments: { airfoil: "NACA 0012" },
			},
		});
		const text = firstTextContent(result.content);
		expect(result.isError).not.toBe(true);
		expect(text.trimStart().startsWith("{")).toBe(false);
		expect(text).toContain("NACA 0012");
	}, 20000);

	test("rejects arguments that fail the registered schema", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "export_coordinates",
				arguments: {},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("airfoil");
	}, 20000);
});
