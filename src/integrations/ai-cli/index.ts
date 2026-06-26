/**
 * AI CLI Integration Module
 *
 * Provides integration with AI CLI tools (OpenCode, Claude Code)
 * for AI-powered assistance within AeroTUI.
 *
 * OpenCode is recommended as it's open source and works with any LLM.
 */

// Types
export * from "./types";

// Agent registry (metadata + descriptions + launch commands)
export {
	AGENTS,
	AGENT_ORDER,
	DEFAULT_AGENT,
	getAgent,
	type AgentMeta,
	type ModelInfo,
} from "./agents";

// Model discovery (list + select the tool's own supported models)
export { listAgentModels, clearModelCache } from "./models";

// Detection
export {
	checkTool,
	checkOpenCode,
	checkClaudeCode,
	checkCrush,
	checkPi,
	checkAllTools,
	getBestAvailableTool,
	getToolDisplayName,
	getInstallCommand,
} from "./checker";

// Installation
export {
	installAICliTool,
	installOpenCode,
	installClaudeCode,
	installRecommendedTool,
	isBunAvailable,
	isNpmAvailable,
	getPrerequisites,
} from "./installer";
export type { AICliInstallOptions, AICliInstallResult } from "./installer";

// Context
export {
	buildContextFromState,
	serializeContextForPrompt,
	serializeContextAsJSON,
	writeContextToFile,
	readContextFromFile,
	cleanupContextFile,
	writeMCPConfig,
	getMCPConfigPath,
	getConfigDir,
	ensureConfigDir,
} from "./context";

// Providers
export { OpenCodeProvider } from "./providers/opencode";
export { ClaudeCodeProvider } from "./providers/claude-code";
export { GenericCliAgentProvider } from "./providers/generic";

// =============================================================================
// Convenience Functions
// =============================================================================

import type { AICliProvider, AICliTool, AICliStatus } from "./types";
import { OpenCodeProvider } from "./providers/opencode";
import { ClaudeCodeProvider } from "./providers/claude-code";
import { GenericCliAgentProvider } from "./providers/generic";
import { getBestAvailableTool, checkAllTools } from "./checker";

/**
 * Create a provider for the specified tool
 */
export function createAICliProvider(tool: AICliTool): AICliProvider {
	switch (tool) {
		case "opencode":
			return new OpenCodeProvider();
		case "claude-code":
			return new ClaudeCodeProvider();
		case "crush":
		case "pi":
			return new GenericCliAgentProvider(tool);
		default:
			throw new Error(`Unknown AI CLI tool: ${tool}`);
	}
}

/**
 * Get the best available provider
 * Prefers OpenCode (open source) over Claude Code
 */
export async function getBestProvider(): Promise<AICliProvider | null> {
	const best = await getBestAvailableTool();
	if (!best) return null;
	return createAICliProvider(best.tool);
}

/**
 * Get all available providers with their status
 */
export async function getAvailableProviders(): Promise<{
	provider: AICliProvider;
	status: AICliStatus;
}[]> {
	const statuses = await checkAllTools();
	return statuses
		.filter((s) => s.installed)
		.map((status) => ({
			provider: createAICliProvider(status.tool),
			status,
		}));
}

/**
 * Get all providers (installed or not) with their status
 */
export async function getAllProviders(): Promise<{
	provider: AICliProvider;
	status: AICliStatus;
}[]> {
	const statuses = await checkAllTools();
	return statuses.map((status) => ({
		provider: createAICliProvider(status.tool),
		status,
	}));
}
