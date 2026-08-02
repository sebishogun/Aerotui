/**
 * MCP catalogue ↔ server tool-list parity guard.
 *
 * There are two hand-maintained MCP lists: the lazy-router catalogue (TOOL_REGISTRY
 * in server.ts, which is also what the server exposes) and the agent-facing
 * MCP_TOOLS registry (tools-registry.ts, what an agent browses via searchTools /
 * getToolByName). They drifted — all 8 vsp_fea_* tools were exposed but missing
 * from MCP_TOOLS, so agents couldn't discover working tools. This pins them equal.
 *
 * Importing server.ts is side-effect-free now (main() is guarded by import.meta.main).
 */
import { describe, expect, test } from "bun:test";
import { TOOL_REGISTRY } from "../../mcp/server";
import { MCP_TOOLS } from "../../mcp/tools-registry";

const exposedNames = new Set(
	Object.values(TOOL_REGISTRY).flat().map((t) => t.name),
);
const catalogueNames = new Set(MCP_TOOLS.map((t) => t.name));

describe("MCP catalogue parity", () => {
	test("every exposed tool is in the agent catalogue (no undiscoverable tools)", () => {
		const missing = [...exposedNames].filter((n) => !catalogueNames.has(n)).sort();
		expect(missing, `exposed but not in MCP_TOOLS: ${missing.join(", ")}`).toEqual([]);
	});

	test("every catalogue tool is actually exposed (no phantom tools)", () => {
		const phantom = [...catalogueNames].filter((n) => !exposedNames.has(n)).sort();
		expect(phantom, `in MCP_TOOLS but not exposed: ${phantom.join(", ")}`).toEqual([]);
	});

	test("the two lists have identical size", () => {
		expect(catalogueNames.size).toBe(exposedNames.size);
	});
});
