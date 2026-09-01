/**
 * AI CLI Tool Installer
 *
 * Installs OpenCode or Claude Code CLI tools.
 */

import type { AICliTool, AICliStatus } from "./types";
import { checkTool, getToolDisplayName, getInstallCommand } from "./checker";
import { resolveCommandPathAsync } from "../../core/paths";
import { runCommandTree } from "../process-runner";

// =============================================================================
// Types
// =============================================================================

export interface AICliInstallOptions {
	/** Callback to prompt user for permission */
	onPrompt?: (command: string) => Promise<boolean>;
	/** Callback for progress messages */
	onProgress?: (message: string) => void;
	/** Callback for errors */
	onError?: (error: string) => void;
	/** Callback for command output */
	onOutput?: (line: string) => void;
	/** Skip confirmation prompt */
	skipPrompt?: boolean;
	/** Timeout in ms (default: 5 minutes) */
	timeout?: number;
	/** Cancel the install; terminates the whole process tree. */
	signal?: AbortSignal;
}

export interface AICliInstallResult {
	success: boolean;
	tool: AICliTool;
	status?: AICliStatus;
	error?: string;
}

// =============================================================================
// Installer Functions
// =============================================================================

/**
 * Install an AI CLI tool
 */
export async function installAICliTool(
	tool: AICliTool,
	options: AICliInstallOptions = {},
): Promise<AICliInstallResult> {
	const {
		onPrompt,
		onProgress,
		onError,
		onOutput,
		skipPrompt = false,
		timeout = 300000,
		signal,
	} = options;

	const displayName = getToolDisplayName(tool);
	const command = getInstallCommand(tool);

	onProgress?.(`Preparing to install ${displayName}...`);
	onProgress?.(`Command: ${command}`);

	// Prompt user for permission
	if (!skipPrompt && onPrompt) {
		const approved = await onPrompt(command);
		if (!approved) {
			return {
				success: false,
				tool,
				error: "User cancelled installation",
			};
		}
	}

	// Execute installation
	onProgress?.("Running installation...");

	try {
		const result = await executeInstall(command, { timeout, onOutput, onProgress, signal });

		if (result.success) {
			onProgress?.(`${displayName} installation complete!`);

			// Verify installation — check the ACTUAL tool's binary (registry-driven), not
			// always Claude Code. A crush/pi install used to be "verified" against the
			// claude binary, so it reported failure even when it installed fine.
			const status = await checkTool(tool);

			if (status.installed) {
				onProgress?.(`Verified: ${displayName} v${status.version || "unknown"}`);
				return { success: true, tool, status };
			} else {
				onError?.("Installation completed but tool not found in PATH");
				return {
					success: false,
					tool,
					error: "Installation completed but tool not found in PATH. You may need to restart your terminal.",
				};
			}
		} else {
			onError?.(result.error || "Installation failed");
			return { success: false, tool, error: result.error };
		}
	} catch (err) {
		const error = err instanceof Error ? err.message : String(err);
		onError?.(error);
		return { success: false, tool, error };
	}
}

/**
 * Install OpenCode (recommended, open source)
 */
export async function installOpenCode(options: AICliInstallOptions = {}): Promise<AICliInstallResult> {
	return installAICliTool("opencode", options);
}

/**
 * Install Claude Code
 */
export async function installClaudeCode(options: AICliInstallOptions = {}): Promise<AICliInstallResult> {
	return installAICliTool("claude-code", options);
}

/**
 * Install the recommended AI CLI tool (OpenCode)
 */
export async function installRecommendedTool(options: AICliInstallOptions = {}): Promise<AICliInstallResult> {
	return installOpenCode(options);
}

// =============================================================================
// Execution Helpers
// =============================================================================

interface ExecuteResult {
	success: boolean;
	output: string;
	error?: string;
}

/**
 * Execute installation command through the shared process-tree runner: a
 * timeout or cancel terminates the whole `sh -c "…"` tree (TERM -> KILL
 * escalation; `taskkill` on Windows), never just the direct child.
 */
async function executeInstall(
	command: string,
	options: {
		timeout?: number;
		onOutput?: (line: string) => void;
		onProgress?: (message: string) => void;
		signal?: AbortSignal;
	} = {},
): Promise<ExecuteResult> {
	const { timeout = 300000, onOutput, onProgress, signal } = options;

	onProgress?.(`Executing: ${command}`);

	const result = await runCommandTree({
		command,
		timeout,
		signal,
		onOutput,
		onProgress,
		stdio: "pipe",
	});

	return {
		success: result.success,
		output: result.output,
		error: result.error,
	};
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Check if bun is available (for OpenCode installation) — cross-platform via
 * the shared ASYNC command-existence helper (TUI path must not block).
 */
export async function isBunAvailable(): Promise<boolean> {
	return (await resolveCommandPathAsync("bun")) !== null;
}

/**
 * Check if npm is available (for Claude Code installation) — cross-platform via
 * the shared ASYNC command-existence helper (TUI path must not block).
 */
export async function isNpmAvailable(): Promise<boolean> {
	return (await resolveCommandPathAsync("npm")) !== null;
}

/**
 * Get prerequisites for installing a tool
 */
export async function getPrerequisites(tool: AICliTool): Promise<{
	ready: boolean;
	missing: string[];
}> {
	const missing: string[] = [];

	if (tool === "opencode") {
		const hasBun = await isBunAvailable();
		if (!hasBun) missing.push("bun");
	} else if (tool === "claude-code") {
		const hasNpm = await isNpmAvailable();
		if (!hasNpm) missing.push("npm");
	}

	return {
		ready: missing.length === 0,
		missing,
	};
}

export default {
	installAICliTool,
	installOpenCode,
	installClaudeCode,
	installRecommendedTool,
	isBunAvailable,
	isNpmAvailable,
	getPrerequisites,
};
