/**
 * AI CLI Tool Detection
 *
 * Detects installed AI CLI tools (OpenCode, Claude Code).
 */

import type { AICliStatus, AICliTool } from "./types";

// =============================================================================
// Tool Commands
// =============================================================================

const TOOL_COMMANDS: Record<AICliTool, { which: string; version: string }> = {
	opencode: {
		which: "opencode",
		version: "opencode --version",
	},
	"claude-code": {
		which: "claude",
		version: "claude --version",
	},
};

// =============================================================================
// Detection Functions
// =============================================================================

/**
 * Check if a command exists and get its path
 */
async function whichCommand(command: string): Promise<string | null> {
	try {
		const proc = Bun.spawn(["which", command], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const exitCode = await proc.exited;
		if (exitCode === 0) {
			const output = await new Response(proc.stdout).text();
			return output.trim() || null;
		}
		return null;
	} catch {
		/* command lookup failed (not in PATH, spawn error) — treat as not found */
		return null;
	}
}

/**
 * Get version of a CLI tool
 */
async function getVersion(command: string): Promise<string | null> {
	try {
		const proc = Bun.spawn(command.split(" "), {
			stdout: "pipe",
			stderr: "pipe",
		});
		const exitCode = await proc.exited;
		if (exitCode === 0) {
			const output = await new Response(proc.stdout).text();
			// Extract version number (e.g., "opencode v1.2.3" -> "1.2.3")
			const match = output.match(/v?(\d+\.\d+\.\d+)/);
			return match?.[1] || output.trim();
		}
		return null;
	} catch {
		/* version command failed or timed out — version unknown */
		return null;
	}
}

/**
 * Check OpenCode installation status
 */
export async function checkOpenCode(): Promise<AICliStatus> {
	const commands = TOOL_COMMANDS.opencode;
	const path = await whichCommand(commands.which);

	if (!path) {
		return {
			tool: "opencode",
			installed: false,
			error: "OpenCode not found. Install with: bun install -g opencode",
		};
	}

	const version = await getVersion(commands.version);

	return {
		tool: "opencode",
		installed: true,
		version: version || undefined,
		path,
	};
}

/**
 * Check Claude Code installation status
 */
export async function checkClaudeCode(): Promise<AICliStatus> {
	const commands = TOOL_COMMANDS["claude-code"];
	const path = await whichCommand(commands.which);

	if (!path) {
		return {
			tool: "claude-code",
			installed: false,
			error: "Claude Code not found. Install with: npm install -g @anthropic-ai/claude-code",
		};
	}

	const version = await getVersion(commands.version);

	return {
		tool: "claude-code",
		installed: true,
		version: version || undefined,
		path,
	};
}

/**
 * Check all AI CLI tools
 */
export async function checkAllTools(): Promise<AICliStatus[]> {
	const [opencode, claudeCode] = await Promise.all([
		checkOpenCode(),
		checkClaudeCode(),
	]);
	return [opencode, claudeCode];
}

/**
 * Get the best available AI CLI tool
 * Prefers OpenCode (open source) over Claude Code
 */
export async function getBestAvailableTool(): Promise<AICliStatus | null> {
	const tools = await checkAllTools();

	// Prefer OpenCode (open source)
	const opencode = tools.find((t) => t.tool === "opencode" && t.installed);
	if (opencode) return opencode;

	// Fall back to Claude Code
	const claudeCode = tools.find((t) => t.tool === "claude-code" && t.installed);
	if (claudeCode) return claudeCode;

	return null;
}

/**
 * Get display name for a tool
 */
export function getToolDisplayName(tool: AICliTool): string {
	switch (tool) {
		case "opencode":
			return "OpenCode";
		case "claude-code":
			return "Claude Code";
	}
}

/**
 * Get installation command for a tool
 */
export function getInstallCommand(tool: AICliTool): string {
	switch (tool) {
		case "opencode":
			return "bun install -g opencode";
		case "claude-code":
			return "npm install -g @anthropic-ai/claude-code";
	}
}
