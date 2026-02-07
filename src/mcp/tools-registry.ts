/**
 * MCP Tools Registry
 *
 * Metadata about available MCP tools for UI display.
 * This is derived from server.ts tool definitions.
 */

// =============================================================================
// Types
// =============================================================================

export type MCPToolCategory = "analysis" | "geometry" | "advanced" | "batch";

export interface MCPToolParameter {
	name: string;
	type: "string" | "number" | "boolean" | "array" | "object";
	description: string;
	required: boolean;
	default?: unknown;
	enum?: string[];
}

export interface MCPToolDefinition {
	name: string;
	displayName: string;
	description: string;
	category: MCPToolCategory;
	parameters: MCPToolParameter[];
	returns: string;
}

// =============================================================================
// Tool Definitions
// =============================================================================

export const MCP_TOOLS: MCPToolDefinition[] = [
	// Analysis Tools
	{
		name: "analyze_airfoil",
		displayName: "Analyze Airfoil",
		description: "Single-point aerodynamic analysis of an airfoil at specified conditions",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil", "analytical"] },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "CL, CD, CM, L/D ratio, transition locations",
	},
	{
		name: "generate_polar",
		displayName: "Generate Polar",
		description: "Generate an alpha-sweep polar for performance characterization",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "alpha_start", type: "number", description: "Starting angle of attack", required: false, default: -5 },
			{ name: "alpha_end", type: "number", description: "Ending angle of attack", required: false, default: 15 },
			{ name: "alpha_step", type: "number", description: "Angle step size", required: false, default: 1 },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "Polar data table with CL, CD, CM at each alpha; key characteristics (CL_max, L/D_max)",
	},
	{
		name: "generate_cl_polar",
		displayName: "CL-Sweep Polar",
		description: "Generate a CL-sweep polar using XFOIL CSEQ mode",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "cl_start", type: "number", description: "Starting CL", required: false, default: 0 },
			{ name: "cl_end", type: "number", description: "Ending CL", required: false, default: 1.5 },
			{ name: "cl_step", type: "number", description: "CL step", required: false, default: 0.1 },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
		],
		returns: "Polar with CL as independent variable, alpha found for each CL",
	},
	{
		name: "compare_airfoils",
		displayName: "Compare Airfoils",
		description: "Compare multiple airfoils at the same operating point",
		category: "analysis",
		parameters: [
			{ name: "airfoils", type: "array", description: "List of airfoil names to compare", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack for comparison", required: false, default: 5 },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "output_format", type: "string", description: "Output format", required: false, default: "both", enum: ["text", "json", "both"] },
		],
		returns: "Comparison table ranked by L/D",
	},
	{
		name: "analyze_stall",
		displayName: "Stall Analysis",
		description: "Analyze stall characteristics including type and severity",
		category: "analysis",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "alpha_start", type: "number", description: "Starting alpha for polar", required: false, default: -2 },
			{ name: "alpha_end", type: "number", description: "Ending alpha for polar", required: false, default: 20 },
		],
		returns: "Stall type, severity, critical alpha, CL at stall",
	},

	// Geometry Tools
	{
		name: "generate_naca",
		displayName: "Generate NACA",
		description: "Generate a NACA 4-digit airfoil with coordinates and Kulfan parameters",
		category: "geometry",
		parameters: [
			{ name: "designation", type: "string", description: "NACA designation (e.g., '2412', '0012')", required: true },
		],
		returns: "Airfoil geometry, Kulfan parameters, thickness/camber info",
	},
	{
		name: "export_coordinates",
		displayName: "Export Coordinates",
		description: "Export airfoil coordinates in DAT or JSON format",
		category: "geometry",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "format", type: "string", description: "Export format", required: false, default: "dat", enum: ["dat", "json"] },
		],
		returns: "Coordinate data in specified format",
	},
	{
		name: "list_airfoils",
		displayName: "List Airfoils",
		description: "List available NACA airfoil designations",
		category: "geometry",
		parameters: [],
		returns: "List of available airfoil names",
	},

	// Advanced Analysis Tools
	{
		name: "get_cp_distribution",
		displayName: "Cp Distribution",
		description: "Get pressure coefficient distribution over the airfoil surface",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
		],
		returns: "Upper and lower surface Cp values at each x/c location",
	},
	{
		name: "get_bl_data",
		displayName: "Boundary Layer Data",
		description: "Get detailed boundary layer data including displacement thickness, momentum thickness, and shape factor",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "Ncrit", type: "number", description: "Transition N-factor", required: false, default: 9 },
		],
		returns: "BL parameters (delta*, theta, Cf, H) at each station; separation and transition info",
	},
	{
		name: "analyze_inviscid",
		displayName: "Inviscid Analysis",
		description: "Analyze airfoil without boundary layer (potential flow)",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack in degrees", required: true },
		],
		returns: "CL, CM (no CD without viscous effects)",
	},
	{
		name: "inverse_design",
		displayName: "Inverse Design",
		description: "Design airfoil to match a target Cp distribution using MDES or QDES",
		category: "advanced",
		parameters: [
			{ name: "airfoil", type: "string", description: "Baseline airfoil for inverse design", required: true },
			{ name: "mode", type: "string", description: "Design mode", required: true, enum: ["mdes", "qdes"] },
			{ name: "alpha", type: "number", description: "Design angle of attack", required: false, default: 5 },
			{ name: "Re", type: "number", description: "Reynolds number for baseline Cp", required: false, default: 1e6 },
			{ name: "cp_scale", type: "number", description: "Scale factor for target Cp", required: false, default: 1.0 },
		],
		returns: "New airfoil geometry, convergence info, RMS error",
	},

	// Batch Analysis Tools
	{
		name: "batch_analyze",
		displayName: "Batch Analysis",
		description: "Run polars at multiple Reynolds numbers for parametric studies",
		category: "batch",
		parameters: [
			{ name: "airfoil", type: "string", description: "NACA designation or airfoil name", required: true },
			{ name: "alpha_range", type: "object", description: "Alpha range {start, end, step}", required: true },
			{ name: "Re_list", type: "array", description: "List of Reynolds numbers", required: true },
			{ name: "Mach", type: "number", description: "Mach number", required: false, default: 0 },
			{ name: "engine", type: "string", description: "Analysis engine", required: false, default: "auto", enum: ["auto", "neuralfoil", "xfoil"] },
		],
		returns: "Summary table with CL_max, L/D_max for each Re; full JSON data",
	},
	{
		name: "sensitivity_analysis",
		displayName: "Sensitivity Analysis",
		description: "Analyze sensitivity of aerodynamic coefficients to geometry changes",
		category: "batch",
		parameters: [
			{ name: "baseline_airfoil", type: "string", description: "Baseline NACA airfoil", required: true },
			{ name: "alpha", type: "number", description: "Angle of attack for analysis", required: true },
			{ name: "Re", type: "number", description: "Reynolds number", required: true },
			{ name: "variables", type: "array", description: "Variables to analyze", required: true, enum: ["thickness", "camber", "camber_pos"] },
			{ name: "delta", type: "number", description: "Perturbation size", required: false, default: 0.01 },
		],
		returns: "Sensitivity derivatives dCL/dvar, dCD/dvar, d(L/D)/dvar",
	},
];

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
	const categories: MCPToolCategory[] = ["analysis", "geometry", "advanced", "batch"];
	const displayNames: Record<MCPToolCategory, string> = {
		analysis: "Analysis",
		geometry: "Geometry",
		advanced: "Advanced",
		batch: "Batch",
	};

	return categories.map((category) => ({
		category,
		count: getToolsByCategory(category).length,
		displayName: displayNames[category],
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
