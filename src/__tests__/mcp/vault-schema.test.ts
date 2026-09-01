/**
 * F5 + F6: vault schema boundaries.
 *
 * F5 — vault_save_polar must require at least one polar point, surfacing a
 * clean validation error (not the raw ZodError dump).
 * F6 — vault_list_polars.limit must clamp like list_airfoils: finite positive
 * integers only; negative/zero/NaN/huge are deterministic (default/clamped),
 * never reaching `slice(0, limit)` with a negative or absurd value.
 */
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
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-vault-"));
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
	client = new Client({ name: "vault-schema-regression", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
	}
});

async function saveOnePointPolar(airfoil = "NACA 0012"): Promise<void> {
	const result = await client.callTool({
		name: "execute_tool",
		arguments: {
			tool_name: "vault_save_polar",
			arguments: {
				airfoil,
				Re: 1e6,
				polar: [{ alpha: 5, CL: 0.5, CD: 0.01 }],
			},
		},
	});
	expect(result.isError).not.toBe(true);
}

describe("vault_save_polar schema (F5)", () => {
	test("rejects an empty polar with a clean validation error", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "vault_save_polar",
				arguments: { airfoil: "NACA 0012", Re: 1e6, polar: [] },
			},
		});
		expect(result.isError).toBe(true);
		const text = firstTextContent(result.content);
		expect(text).toContain("vault_save_polar");
		expect(text).toMatch(/at least one point|minimum of 1|must contain at least/i);
		// A clean error, not the raw ZodError issue dump.
		expect(text).not.toContain('"too_small"');
		expect(text).not.toContain('"issues"');
	}, 20000);

	test("accepts a one-point polar", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "vault_save_polar",
				arguments: {
					airfoil: "NACA 2412",
					Re: 1e6,
					polar: [{ alpha: 0, CL: 0, CD: 0.02 }],
				},
			},
		});
		expect(result.isError).not.toBe(true);
		const text = firstTextContent(result.content);
		expect(text).toContain('"points": 1');
	}, 20000);
});

describe("vault_list_polars limit clamp (F6)", () => {
	test("a stored polar survives any limit shape (deterministic at the boundary)", async () => {
		await saveOnePointPolar("NACA 23012");
		const cases: Array<{ limit: unknown; expectCount: number }> = [
			{ limit: 20, expectCount: 1 },
			{ limit: 1, expectCount: 1 },
			{ limit: -5, expectCount: 1 }, // negative previously sliced from the END
			{ limit: 0, expectCount: 1 }, // zero → documented default
			{ limit: 1e9, expectCount: 1 }, // huge → clamped
			{ limit: 2.7, expectCount: 1 }, // non-integer → floored
		];
		for (const { limit, expectCount } of cases) {
			const result = await client.callTool({
				name: "execute_tool",
				arguments: {
					tool_name: "vault_list_polars",
					arguments: { airfoil: "NACA 23012", limit: limit as number },
				},
			});
			expect(result.isError).not.toBe(true);
			const text = firstTextContent(result.content);
			expect(text, `limit=${String(limit)}`).toContain(`"count": ${expectCount}`);
		}
	}, 20000);

	test("a non-number limit fails at the schema boundary (no silent slice)", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "vault_list_polars",
				arguments: { limit: null },
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("vault_list_polars");
	}, 20000);
});