/**
 * MCP tool registry — pure structural + helper unit tests (no server needed).
 *
 * The registry is the contract every AI agent sees, so these lock in that the
 * 31 tools stay well-formed (unique names, valid categories, sane enums/defaults)
 * and that the lookup/search/format helpers behave.
 */

import { describe, expect, test } from "bun:test";
import {
	MCP_TOOLS,
	type MCPToolCategory,
	type MCPToolDefinition,
	getToolsByCategory,
	getCategoriesWithCounts,
	getToolByName,
	searchTools,
	getShortDescription,
	formatParametersForDisplay,
} from "../../mcp/tools-registry";

const CATEGORIES: MCPToolCategory[] = [
	"analysis",
	"geometry",
	"advanced",
	"batch",
	"vault",
	"vsp",
];

/** Minimal valid tool definition for helper-function tests. */
const mkTool = (
	description: string,
	parameters: MCPToolDefinition["parameters"] = [],
): MCPToolDefinition => ({
	name: "x",
	displayName: "X",
	category: "analysis",
	description,
	parameters,
	returns: "result",
});

describe("MCP_TOOLS registry shape", () => {
	test("is non-empty", () => {
		expect(MCP_TOOLS.length).toBeGreaterThan(0);
	});

	test("every tool has a name, displayName, description and a valid category", () => {
		for (const tool of MCP_TOOLS) {
			expect(tool.name.length).toBeGreaterThan(0);
			expect(tool.displayName.length).toBeGreaterThan(0);
			expect(tool.description.length).toBeGreaterThan(0);
			expect(CATEGORIES).toContain(tool.category);
			expect(Array.isArray(tool.parameters)).toBe(true);
		}
	});

	test("tool names are unique", () => {
		const names = MCP_TOOLS.map((t) => t.name);
		expect(new Set(names).size).toBe(names.length);
	});

	test("tool names use snake_case", () => {
		for (const tool of MCP_TOOLS) {
			expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
		}
	});

	test("parameter names are unique within each tool", () => {
		for (const tool of MCP_TOOLS) {
			const pnames = tool.parameters.map((p) => p.name);
			expect(new Set(pnames).size).toBe(pnames.length);
		}
	});

	test("every parameter has a name, type and description", () => {
		for (const tool of MCP_TOOLS) {
			for (const p of tool.parameters) {
				expect(p.name.length).toBeGreaterThan(0);
				expect(p.type.length).toBeGreaterThan(0);
				expect(p.description.length).toBeGreaterThan(0);
			}
		}
	});

	test("enum parameters list options, and any default is a member", () => {
		for (const tool of MCP_TOOLS) {
			for (const p of tool.parameters) {
				if (p.enum) {
					expect(Array.isArray(p.enum)).toBe(true);
					expect(p.enum.length).toBeGreaterThan(0);
					if (p.default !== undefined) {
						expect(p.enum).toContain(p.default as string);
					}
				}
			}
		}
	});
});

describe("getToolsByCategory / getCategoriesWithCounts", () => {
	test("category counts partition the whole registry", () => {
		const total = CATEGORIES.reduce(
			(sum, c) => sum + getToolsByCategory(c).length,
			0,
		);
		expect(total).toBe(MCP_TOOLS.length);
	});

	test("getToolsByCategory only returns tools of that category", () => {
		for (const c of CATEGORIES) {
			for (const tool of getToolsByCategory(c)) {
				expect(tool.category).toBe(c);
			}
		}
	});

	test("getCategoriesWithCounts covers all six categories with display names", () => {
		const counts = getCategoriesWithCounts();
		expect(counts.length).toBe(CATEGORIES.length);
		for (const entry of counts) {
			expect(CATEGORIES).toContain(entry.category);
			expect(entry.displayName.length).toBeGreaterThan(0);
			expect(entry.count).toBe(getToolsByCategory(entry.category).length);
		}
		const sum = counts.reduce((s, e) => s + e.count, 0);
		expect(sum).toBe(MCP_TOOLS.length);
	});
});

describe("getToolByName", () => {
	test("finds a known tool", () => {
		const tool = getToolByName("analyze_airfoil");
		expect(tool).toBeDefined();
		expect(tool?.name).toBe("analyze_airfoil");
	});

	test("returns undefined for an unknown tool", () => {
		expect(getToolByName("not_a_real_tool")).toBeUndefined();
	});

	test("round-trips every registered name", () => {
		for (const tool of MCP_TOOLS) {
			expect(getToolByName(tool.name)?.name).toBe(tool.name);
		}
	});
});

describe("searchTools", () => {
	test("is case-insensitive on the name", () => {
		expect(searchTools("ANALYZE_AIRFOIL").some((t) => t.name === "analyze_airfoil")).toBe(true);
	});

	test("matches on description keywords", () => {
		const hits = searchTools("polar");
		expect(hits.length).toBeGreaterThan(0);
		for (const t of hits) {
			const hay = `${t.name} ${t.displayName} ${t.description}`.toLowerCase();
			expect(hay).toContain("polar");
		}
	});

	test("an empty query returns every tool", () => {
		expect(searchTools("").length).toBe(MCP_TOOLS.length);
	});

	test("a nonsense query returns nothing", () => {
		expect(searchTools("zzz_no_such_tool_xyz").length).toBe(0);
	});
});

describe("getShortDescription", () => {
	test("returns the first sentence", () => {
		expect(getShortDescription(mkTool("Does a thing. Then another thing."))).toBe(
			"Does a thing",
		);
	});

	test("truncates long first sentences to 57 chars + ellipsis", () => {
		const short = getShortDescription(mkTool("a".repeat(80)));
		expect(short.length).toBe(60);
		expect(short.endsWith("...")).toBe(true);
	});
});

describe("formatParametersForDisplay", () => {
	test("groups required and optional parameters with defaults", () => {
		const tool = getToolByName("analyze_airfoil")!;
		const text = formatParametersForDisplay(tool);
		expect(text).toContain("Required:");
		// analyze_airfoil has optional params (Mach, Ncrit, …) with defaults.
		expect(text).toContain("Optional:");
		expect(text).toContain("airfoil");
	});

	test("a no-parameter tool formats to an empty string", () => {
		expect(formatParametersForDisplay(mkTool("d"))).toBe("");
	});
});
