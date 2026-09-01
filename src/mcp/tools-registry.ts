/**
 * MCP Tools Registry
 *
 * Metadata about available MCP tools for UI display.
 *
 * The canonical source is `TOOL_CATALOG` (mcp/catalog.ts) — one registration
 * descriptor per tool holding the Zod schema + prose. MCP_TOOLS is DERIVED from
 * it: parameter names/required/default/description/enum come from each tool's
 * registered Zod schema via deriveParameters(). There is no second hand-written
 * parameter list (F3 — lazy tool-catalog schema drift).
 */

import {
	CATEGORY_DISPLAY_NAMES,
	CATEGORY_ORDER,
	TOOL_CATALOG,
	deriveParameters,
	type MCPToolCategory,
	type MCPToolParameter,
} from "./catalog";

export type { MCPToolCategory, MCPToolParameter };

export interface MCPToolDefinition {
	name: string;
	displayName: string;
	description: string;
	category: MCPToolCategory;
	parameters: MCPToolParameter[];
	returns: string;
}

// =============================================================================
// Tool Definitions (derived from the canonical catalogue — never hand-written)
// =============================================================================

export const MCP_TOOLS: MCPToolDefinition[] = Object.entries(TOOL_CATALOG).map(
	([name, entry]) => ({
		name,
		displayName: entry.displayName,
		description: entry.description,
		category: entry.category,
		parameters: deriveParameters(entry.schema, name),
		returns: entry.returns,
	}),
);

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Get tools by category
 */
export function getToolsByCategory(category: MCPToolCategory): MCPToolDefinition[] {
	return MCP_TOOLS.filter((tool) => tool.category === category);
}

/**
 * Get all categories with tool counts
 */
export function getCategoriesWithCounts(): Array<{ category: MCPToolCategory; count: number; displayName: string }> {
	return CATEGORY_ORDER.map((category) => ({
		category,
		count: getToolsByCategory(category).length,
		displayName: CATEGORY_DISPLAY_NAMES[category],
	}));
}

/**
 * Get tool by name
 */
export function getToolByName(name: string): MCPToolDefinition | undefined {
	return MCP_TOOLS.find((tool) => tool.name === name);
}

/**
 * Search tools by keyword
 */
export function searchTools(query: string): MCPToolDefinition[] {
	const lowerQuery = query.toLowerCase();
	return MCP_TOOLS.filter(
		(tool) =>
			tool.name.toLowerCase().includes(lowerQuery) ||
			tool.displayName.toLowerCase().includes(lowerQuery) ||
			tool.description.toLowerCase().includes(lowerQuery),
	);
}

/**
 * Get a short description for a tool (first sentence)
 */
export function getShortDescription(tool: MCPToolDefinition): string {
	const firstSentence = tool.description.split(/[.!?]/)[0];
	return firstSentence.length > 60
		? firstSentence.substring(0, 57) + "..."
		: firstSentence;
}

/**
 * Format parameters for display
 */
export function formatParametersForDisplay(tool: MCPToolDefinition): string {
	const required = tool.parameters.filter((p) => p.required);
	const optional = tool.parameters.filter((p) => !p.required);

	let result = "";

	if (required.length > 0) {
		result += "Required:\n";
		for (const p of required) {
			result += `  ${p.name}: ${p.type} - ${p.description}\n`;
		}
	}

	if (optional.length > 0) {
		result += "Optional:\n";
		for (const p of optional) {
			const defaultStr = p.default !== undefined ? ` (default: ${p.default})` : "";
			result += `  ${p.name}: ${p.type} - ${p.description}${defaultStr}\n`;
		}
	}

	return result.trim();
}

export default {
	MCP_TOOLS,
	getToolsByCategory,
	getCategoriesWithCounts,
	getToolByName,
	searchTools,
	getShortDescription,
	formatParametersForDisplay,
};