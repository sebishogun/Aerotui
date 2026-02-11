/**
 * AI CLI Tool Installer
 *
 * Installs OpenCode or Claude Code CLI tools.
 */

import { spawn } from "node:child_process";
import type { AICliTool, AICliStatus } from "./types";
import { checkOpenCode, checkClaudeCode, getToolDisplayName, getInstallCommand } from "./checker";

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
		const result = await executeInstall(command, { timeout, onOutput, onProgress });

		if (result.success) {
			onProgress?.(`${displayName} installation complete!`);

			// Verify installation
			const status = tool === "opencode" ? await checkOpenCode() : await checkClaudeCode();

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
 * Execute installation command
 */
async function executeInstall(
	command: string,
	options: {
		timeout?: number;
		onOutput?: (line: string) => void;
		onProgress?: (message: string) => void;
	} = {},
): Promise<ExecuteResult> {
	const { timeout = 300000, onOutput, onProgress } = options;

	return new Promise((resolve) => {
		const parts = command.split(" ");
		const cmd = parts[0];
		const args = parts.slice(1);

		onProgress?.(`Executing: ${cmd} ${args.join(" ")}`);

		// Use shell to handle npm/bun global installs
		const proc = spawn(cmd, args, {
			stdio: ["inherit", "pipe", "pipe"],
			shell: true,
		});

		let output = "";
		let stderr = "";

		proc.stdout?.on("data", (data: Buffer) => {
			const text = data.toString();
			output += text;
			onOutput?.(text);
		});

		proc.stderr?.on("data", (data: Buffer) => {
			const text = data.toString();
			stderr += text;
			// Some tools output progress to stderr
			onOutput?.(text);
		});

		const timeoutId = setTimeout(() => {
			proc.kill("SIGTERM");
			resolve({ success: false, output, error: "Command timed out" });
		}, timeout);

		proc.on("close", (code) => {
			clearTimeout(timeoutId);
			if (code === 0) {
				resolve({ success: true, output });
			} else {
				resolve({
					success: false,
					output,
					error: stderr || `Command exited with code ${code}`,
				});
			}
		});

		proc.on("error", (err) => {
			clearTimeout(timeoutId);
			resolve({ success: false, output, error: err.message });
		});
	});
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Check if bun is available (for OpenCode installation)
 */
export async function isBunAvailable(): Promise<boolean> {
	try {
		const proc = Bun.spawn(["which", "bun"], { stdout: "pipe", stderr: "pipe" });
		const exitCode = await proc.exited;
		return exitCode === 0;
	} catch {
		/* `which bun` failed — bun not available */
		return false;
	}
}

/**
 * Check if npm is available (for Claude Code installation)
 */
export async function isNpmAvailable(): Promise<boolean> {
	try {
		const proc = Bun.spawn(["which", "npm"], { stdout: "pipe", stderr: "pipe" });
		const exitCode = await proc.exited;
		return exitCode === 0;
	} catch {
		/* `which npm` failed — npm not available */
		return false;
	}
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
