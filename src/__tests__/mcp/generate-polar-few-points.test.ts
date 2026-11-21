/**
 * MCP generate_polar short-sweep regressions (audit section-6 F4).
 *
 * A generated polar with 1, 2 or 0 valid points must come back as DATA with
 * `characteristics: null` and a concise note — never as an isError response.
 * A 3-point polar keeps the normal shape (characteristics object, no note).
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

/** Run generate_polar through the lazy router and return its structured JSON. */
async function generatePolarJson(
	args: Record<string, unknown>,
): Promise<{ isError?: boolean; structured: any; text: string }> {
	const result = await client.callTool({
		name: "execute_tool",
		arguments: {
			tool_name: "generate_polar",
			arguments: { ...args, engine: "analytical", output_format: "both" },
		},
	});
	const text = firstTextContent(result.content);
	// "both": content[1] is the "Structured Data:" JSON block.
	const structuredText =
		Array.isArray(result.content) && result.content.length > 1
			? ((result.content[1] as { text?: string }).text ?? "")
			: "";
	const jsonMatch = structuredText.match(/Structured Data:\n([\s\S]*)$/);
	const structured = jsonMatch ? JSON.parse(jsonMatch[1]) : null;
	return { isError: result.isError === true, structured, text };
}

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-polar-few-"));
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
	client = new Client({ name: "polar-few-points-regression", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
	}
});

describe("MCP generate_polar with short sweeps", () => {
	test("oversized explicit requests fail rather than returning a truncated or oversized polar", async () => {
		const result = await generatePolarJson({
			airfoil: "NACA 0012", Re: 1e6, alphas: Array(1001).fill(0),
		});
		expect(result.isError).toBe(true);
		expect(result.text).toContain("1000");
	}, 20000);

	test("batch rejects the whole alpha/Re product before its first polar", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "batch_analyze",
				arguments: {
					airfoil: "NACA 0012", engine: "analytical",
					alpha_range: { start: 0, end: 500, step: 1 }, Re_list: [1e6, 2e6],
				},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("1000");
	}, 20000);

	test("batch row count is bounded even for short polars", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "batch_analyze",
				arguments: {
					airfoil: "NACA 0012", engine: "analytical",
					alpha_range: { start: 0, end: 1, step: 1 }, Re_list: Array(1001).fill(1e6),
				},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("1000");
	}, 20000);

	test("oversized batch admission precedes geometry resolution", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "batch_analyze",
				arguments: {
					airfoil: "not-a-real-airfoil-geometry-fixture", engine: "analytical",
					alpha_range: { start: 0, end: 500, step: 1 }, Re_list: [1e6, 2e6],
				},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("1000");
	}, 20000);

	test("1-point polar returns the data with characteristics null and a note, not isError", async () => {
		const { isError, structured, text } = await generatePolarJson({
			airfoil: "NACA 0012",
			alpha_start: 0,
			alpha_end: 0,
			alpha_step: 1,
			Re: 1e6,
		});
		expect(isError).not.toBe(true);
		expect(structured).not.toBeNull();
		expect(structured.points).toHaveLength(1);
		expect(structured.points[0]).toMatchObject({ alpha: 0 });
		expect(structured.characteristics).toBeNull();
		expect(structured.note).toContain("at least 3 valid");
		expect(text).toContain("Characteristics unavailable");
		expect(text).toContain("at least 3 valid");
	}, 20000);

	test("2-point polar returns the data with characteristics null and a note, not isError", async () => {
		const { isError, structured } = await generatePolarJson({
			airfoil: "NACA 0012",
			alpha_start: 0,
			alpha_end: 1,
			alpha_step: 1,
			Re: 1e6,
		});
		expect(isError).not.toBe(true);
		expect(structured.points.map((p: { alpha: number }) => p.alpha)).toEqual([0, 1]);
		expect(structured.characteristics).toBeNull();
		expect(structured.note).toContain("at least 3 valid");
	}, 20000);

	test("3-point polar keeps the normal shape: characteristics object, no note", async () => {
		const { isError, structured, text } = await generatePolarJson({
			airfoil: "NACA 0012",
			alpha_start: 0,
			alpha_end: 2,
			alpha_step: 1,
			Re: 1e6,
		});
		expect(isError).not.toBe(true);
		expect(structured.points).toHaveLength(3);
		expect(structured.characteristics).not.toBeNull();
		expect(structured.characteristics.CL_max).toBeGreaterThan(0);
		expect("note" in structured).toBe(false);
		expect(text).toContain("Key Characteristics:");
		expect(text).not.toContain("Characteristics unavailable");
	}, 20000);

	test("0-point polar (legitimate empty sweep) returns the dataset with characteristics null, not isError", async () => {
		const { isError, structured } = await generatePolarJson({
			airfoil: "NACA 0012",
			alpha_start: 5,
			alpha_end: 0,
			alpha_step: 1,
			Re: 1e6,
		});
		expect(isError).not.toBe(true);
		expect(structured.points).toEqual([]);
		expect(structured.characteristics).toBeNull();
		expect(structured.note).toContain("at least 3 valid");
	}, 20000);

	test("non-finite ranges still fail at the router boundary", async () => {
		// NaN/Infinity cannot cross the JSON-RPC wire (serialized as null), so the
		// boundary rejection surfaces at the schema: a non-numeric range must be
		// an isError at the router, never a data response.
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "generate_polar",
				arguments: { airfoil: "NACA 0012", alpha_start: "abc", Re: 1e6 },
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("alpha_start");
	}, 20000);
});
