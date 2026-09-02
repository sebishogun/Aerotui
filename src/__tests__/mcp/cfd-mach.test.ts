/**
 * F1/F4 round-1 OpenFOAM findings at the MCP boundary: analyze_airfoil /
 * generate_polar / cfd_run must not relabel a fixed-speed tutorial solve
 * as arbitrary requested Mach — a finite nonzero Mach rejects with the shared boundary
 * message (before any solver spawn), and the messages match the CLI/service
 * wording. No OpenFOAM is required: validation precedes detection.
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

function firstTextContent(content: unknown): string {
	if (!Array.isArray(content) || content.length === 0) return "";
	const first = content[0];
	if (typeof first !== "object" || first === null) return "";
	const record = first as Record<string, unknown>;
	return record.type === "text" && typeof record.text === "string" ? record.text : "";
}

beforeAll(async () => {
	testHome = mkdtempSync(join(tmpdir(), "aerotui-mcp-cfd-"));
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
	client = new Client({ name: "cfd-mach-regression", version: "1.0.0" }, { capabilities: {} });
	await client.connect(transport);
});

afterAll(async () => {
	try {
		await client?.close();
	} finally {
		if (testHome) rmSync(testHome, { recursive: true, force: true });
	}
});

describe("MCP CFD Mach gate (F1)", () => {
	test("describes the tutorial case as a low-Mach compressible diagnostic", () => {
		expect(TOOL_CATALOG.cfd_run.description).toContain("low-Mach compressible diagnostic");
		expect(TOOL_CATALOG.cfd_run.schema.Mach.description).toContain("request sentinel");
		expect(TOOL_CATALOG.cfd_run.description).not.toContain("solver is incompressible");
	});

	test("analyze_airfoil with engine=openfoam rejects nonzero Mach", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "analyze_airfoil",
				arguments: {
					airfoil: "NACA 2412",
					alpha: 5,
					Re: 1e6,
					Mach: 0.3,
					engine: "openfoam",
				},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("Mach must be 0");
	});

	test("cfd_run rejects nonzero Mach", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "cfd_run",
				arguments: { airfoil: "NACA 2412", alpha: 5, Re: 1e6, Mach: 0.2 },
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("Mach must be 0");
	});

	test("generate_polar with engine=openfoam rejects nonzero Mach", async () => {
		const result = await client.callTool({
			name: "execute_tool",
			arguments: {
				tool_name: "generate_polar",
				arguments: {
					airfoil: "NACA 2412",
					Re: 1e6,
					alpha_start: 0,
					alpha_end: 2,
					alpha_step: 1,
					Mach: 0.4,
					engine: "openfoam",
				},
			},
		});
		expect(result.isError).toBe(true);
		expect(firstTextContent(result.content)).toContain("Mach must be 0");
	});
});
