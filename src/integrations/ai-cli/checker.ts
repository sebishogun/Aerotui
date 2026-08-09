/**
 * AI CLI Tool Detection
 *
 * Detects installed AI coding agents (OpenCode, Crush, pi, Claude Code) from the
 * agent registry.
 */

import type { AICliStatus, AICliTool } from "./types";
import { AGENT_ORDER, AGENTS, DEFAULT_AGENT, getAgent } from "./agents";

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
			env: { ...process.env },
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
 * Get version of a CLI tool. Bounded — an installed tool whose `--version`
 * hangs (first-run telemetry, broken install) must not stall the chat tab's
 * provider/agent detection forever (it did: the spawn had no timeout, and a
 * hanging tool left the tab on "Detecting…" permanently).
 */
const VERSION_TIMEOUT_MS = 5_000;

async function getVersion(command: string, args: string[]): Promise<string | null> {
	try {
		const proc = Bun.spawn([command, ...args], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const exit = await Promise.race([
			proc.exited,
			new Promise<null>((resolve) =>
				setTimeout(() => {
					proc.kill();
					resolve(null);
				}, VERSION_TIMEOUT_MS),
			),
		]);
		if (exit !== 0 || exit === null) return null;
		const output = await new Response(proc.stdout).text();
		// Extract version number (e.g., "opencode v1.2.3" -> "1.2.3")
		const match = output.match(/v?(\d+\.\d+\.\d+)/);
		return match?.[1] || output.trim();
	} catch {
		/* version command failed or timed out — version unknown */
		return null;
	}
}

/**
 * Check a single agent's installation status from the registry.
 */
export async function checkTool(tool: AICliTool): Promise<AICliStatus> {
	const agent = getAgent(tool);
	const path = await whichCommand(agent.command);

	if (!path) {
		return {
			tool,
			installed: false,
			error: `${agent.displayName} not found. Install with: ${agent.installCommand}`,
		};
	}

	const version = await getVersion(path, agent.versionArgs);
	return {
		tool,
		installed: true,
		version: version || undefined,
		path,
	};
}

/** Back-compat thin wrappers (used by the bespoke OpenCode/Claude providers). */
export const checkOpenCode = (): Promise<AICliStatus> => checkTool("opencode");
export const checkClaudeCode = (): Promise<AICliStatus> => checkTool("claude-code");
export const checkCrush = (): Promise<AICliStatus> => checkTool("crush");
export const checkPi = (): Promise<AICliStatus> => checkTool("pi");

/**
 * Check all AI CLI tools (registry order).
 */
export async function checkAllTools(): Promise<AICliStatus[]> {
	return Promise.all(AGENT_ORDER.map((tool) => checkTool(tool)));
}

/**
 * Get the best available AI CLI tool — the recommended default if installed,
 * otherwise the first installed agent in registry order.
 */
export async function getBestAvailableTool(): Promise<AICliStatus | null> {
	const tools = await checkAllTools();
	const preferred = tools.find((t) => t.tool === DEFAULT_AGENT && t.installed);
	if (preferred) return preferred;
	return tools.find((t) => t.installed) ?? null;
}

/**
 * Get display name for a tool
 */
export function getToolDisplayName(tool: AICliTool): string {
	return AGENTS[tool].displayName;
}

/**
 * Get installation command for a tool
 */
export function getInstallCommand(tool: AICliTool): string {
	return AGENTS[tool].installCommand;
}
