/**
 * OpenCode Provider
 *
 * Integration with OpenCode CLI for AI-powered assistance.
 * OpenCode is the recommended open-source option.
 *
 * @see https://opencode.ai
 */

import type {
	AICliProvider,
	AICliStatus,
	AICliExecuteOptions,
	AICliResponse,
	AICliStreamCallbacks,
	AICliToolCall,
	AICliStage,
} from "../types";
import { checkOpenCode, getInstallCommand } from "../checker";
import {
	serializeContextForPrompt,
	cleanupContextFile,
	stripAnsi,
} from "../context";
import { runAgentCommand } from "../run-agent";

const MAX_STDERR_LINE_CODE_UNITS = 64 * 1024;

// =============================================================================
// OpenCode Provider
// =============================================================================

export class OpenCodeProvider implements AICliProvider {
	readonly tool = "opencode" as const;
	readonly displayName = "OpenCode";

	/**
	 * Check if OpenCode is installed
	 */
	async isInstalled(): Promise<AICliStatus> {
		return checkOpenCode();
	}

	/**
	 * Get the installation command
	 */
	getInstallCommand(): string {
		return getInstallCommand("opencode");
	}

	/**
	 * Execute a prompt (non-streaming)
	 */
	async execute(options: AICliExecuteOptions): Promise<AICliResponse> {
		const status = await this.isInstalled();
		if (!status.installed) {
			return {
				success: false,
				error: `OpenCode is not installed. ${status.error}`,
			};
		}
		if (options.signal?.aborted) return { success: false, error: "Command aborted" };

		const args = this.buildArgs(options);

		try {
			// Drains stdout+stderr concurrently from spawn (awaiting exit first
			// deadlocks once the child outgrows the pipe buffer), bounded by the
			// same timeout/abort with process-TREE termination, resolving once.
			const result = await runAgentCommand({
				command: "opencode",
				args,
				cwd: options.cwd,
				env: {
					...process.env,
					// Ensure non-interactive mode
					CI: "true",
				},
				timeout: options.timeout,
				signal: options.signal,
			});

			if (result.aborted) return { success: false, error: "Command aborted" };
			if (result.timedOut) return { success: false, error: "Command timed out" };
			if (!result.success) {
				const detail = result.error ?? result.stderr.trim();
				return {
					success: false,
					error: detail || `OpenCode exited with code ${result.exitCode ?? "unknown"}`,
				};
			}

			return this.parseResponse(result.stdout);
		} catch (err) {
			return {
				success: false,
				error: err instanceof Error ? err.message : String(err),
			};
		} finally {
			// Clean up context file
			cleanupContextFile();
		}
	}

	/**
	 * Execute a prompt with streaming
	 */
	async streamExecute(
		options: AICliExecuteOptions,
		callbacks: AICliStreamCallbacks,
	): Promise<void> {
		const status = await this.isInstalled();
		if (!status.installed) {
			callbacks.onError?.(new Error(`OpenCode is not installed. ${status.error}`));
			return;
		}

		const args = this.buildArgs(options);

		try {
			// Use Bun.spawn with stdin: "ignore" so process doesn't wait for input
			const proc = Bun.spawn(["opencode", ...args], {
				cwd: options.cwd || process.cwd(),
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
					env: {
						...process.env,
						CI: "true",
					},
				});
			const abortProcess = (): void => {
				proc.kill();
			};
			if (options.signal?.aborted) abortProcess();
			else options.signal?.addEventListener("abort", abortProcess, { once: true });

			let fullResponse = "";
			let currentStage: AICliStage = "thinking";

			// Stage detection patterns
			const stagePatterns = {
				thinking: /\[thinking\]|\[Thinking\.\.\.\]|<thinking>|thinking\.\.\./i,
				responding: /\[responding\]|<response>|Answer:|Response:/i,
				tool_use: /Tool call:|Calling tool:|Using tool|Running:|Executing:/i,
			};

			const detectStage = (text: string) => {
				for (const [stage, pattern] of Object.entries(stagePatterns)) {
					if (pattern.test(text)) {
						const newStage = stage as AICliStage;
						if (newStage !== currentStage) {
							currentStage = newStage;
							callbacks.onStageChange?.(newStage);
						}
						return;
					}
				}
			};
			let stderrBuffer = "";
			let stderrScanOffset = 0;
			const emitThinkingLine = (rawLine: string) => {
				// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal control bytes are the intended match.
				const clean = stripAnsi(rawLine).replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F]/g, "");
				if (clean.trim()) callbacks.onThinking?.(`${clean}\n`);
			};
			const consumeStderr = (text: string) => {
				stderrBuffer += text;
				let lineStart = 0;
				let index = stderrScanOffset;
				for (; index < stderrBuffer.length; index++) {
					const code = stderrBuffer.charCodeAt(index);
					if (code === 10) {
						emitThinkingLine(stderrBuffer.slice(lineStart, index));
						lineStart = index + 1;
						continue;
					}
					if (code !== 13) continue;
					// Hold a trailing CR until the next chunk distinguishes CRLF from a spinner redraw.
					if (index + 1 === stderrBuffer.length) break;
					if (stderrBuffer.charCodeAt(index + 1) === 10) {
						emitThinkingLine(stderrBuffer.slice(lineStart, index));
						index++;
					}
					lineStart = index + 1;
				}
				if (lineStart > 0) {
					stderrBuffer = stderrBuffer.slice(lineStart);
					index -= lineStart;
				}
				stderrScanOffset = index;
				if (stderrBuffer.length > MAX_STDERR_LINE_CODE_UNITS) {
					const excess = stderrBuffer.length - MAX_STDERR_LINE_CODE_UNITS;
					stderrBuffer = stderrBuffer.slice(excess);
					stderrScanOffset = Math.max(0, stderrScanOffset - excess);
				}
			};

			// Read stdout stream
			const readStream = async () => {
				const reader = proc.stdout.getReader();
				const decoder = new TextDecoder();

				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						if (options.signal?.aborted) break;

						const text = stripAnsi(decoder.decode(value, { stream: true }));
						fullResponse += text;

						// Detect stage changes
						detectStage(text);

						callbacks.onToken?.(text);
					}
				} catch (err) {
					// Stream closed
				}
			};

			// Read stderr ONLY to drive the stage indicator. OpenCode's reply comes on
			// stdout; stderr carries status/progress lines ("> build · gpt-5.5",
			// "→ Read …", spinners) that are NOT the answer — emitting them as content
			// polluted the chat message. A genuine failure surfaces via the non-zero
			// exit code below, so dropping stderr content is safe. The same lines are
			// ALSO the model's visible "thinking", forwarded to onThinking (the chat's
			// thinking toggle renders them dimmed; nothing is sent to stdout).
			const readStderr = async () => {
				const reader = proc.stderr.getReader();
				const decoder = new TextDecoder();

				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						if (options.signal?.aborted) break;
						const text = decoder.decode(value, { stream: true });
						detectStage(text);
						consumeStderr(text);
					}
				} catch (err) {
					// Stream closed
				}
			};

			// Set up timeout
			const timeout = options.timeout || 120000;
			let timeoutId: ReturnType<typeof setTimeout> | undefined;
			const timeoutPromise = new Promise<never>((_, reject) => {
				timeoutId = setTimeout(() => {
					proc.kill();
					reject(new Error("Command timed out"));
				}, timeout);
			});

			// Wait for process to complete
			const processPromise = (async () => {
				await Promise.all([readStream(), readStderr()]);
				const exitCode = await proc.exited;
				return exitCode;
			})();

			try {
				const exitCode = await Promise.race([processPromise, timeoutPromise]);

				if (options.signal?.aborted) {
					const reason = options.signal.reason;
					callbacks.onError?.(reason instanceof Error ? reason : new DOMException("Aborted", "AbortError"));
				} else if (exitCode === 0) {
					callbacks.onComplete?.({
						success: true,
						content: fullResponse,
						toolCalls: this.extractToolCalls(fullResponse),
					});
				} else {
					callbacks.onError?.(new Error(`OpenCode exited with code ${exitCode}`));
				}
			} catch (err) {
				callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
			} finally {
				// Clear the timer so a completed stream doesn't leave a 120s timeout
				// alive (event-loop leak + proc.kill() on a dead process).
				clearTimeout(timeoutId);
				options.signal?.removeEventListener("abort", abortProcess);
			}
		} catch (err) {
			callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
		}
	}

	/**
	 * Build command arguments
	 */
	private buildArgs(options: AICliExecuteOptions): string[] {
		const args: string[] = ["run"];

		// Continue OpenCode's last session so the chat has native memory +
		// autocompaction across runs; the first turn starts fresh.
		if (options.continueSession) args.push("--continue");

		// Only pass a model when one is explicitly chosen; otherwise OpenCode uses
		// the model you've configured in it. (Forcing a default here is how we used
		// to send requests to an irrelevant junk model.)
		const model = options.model || process.env.OPENCODE_MODEL;
		if (model) args.push("-m", model);

		// Reasoning effort (provider-specific variant, e.g. high/max).
		if (options.effort) args.push("--variant", options.effort);

		// OpenCode brings its own system prompt and discovers the AeroTUI MCP tools
		// from its config, so a continued turn is just the user's message; the first
		// turn primes it with the current AeroTUI context.
		let fullPrompt = "";
		if (!options.continueSession && options.context) {
			const contextStr = serializeContextForPrompt(options.context);
			if (contextStr) fullPrompt += `Current AeroTUI session context:\n${contextStr}\n\n`;
		}
		fullPrompt += options.prompt;

		// Add the prompt
		args.push(fullPrompt);

		return args;
	}

	/**
	 * Parse OpenCode response
	 */
	private parseResponse(output: string): AICliResponse {
		try {
			// Try to parse as JSON
			const parsed = JSON.parse(output);
			return {
				success: true,
				content: parsed.content || parsed.message || output,
				toolCalls: parsed.toolCalls || [],
			};
	} catch {
			/* JSON parsing failed — OpenCode output is plain text, not structured JSON */
			return {
				success: true,
				content: output.trim(),
			};
		}
	}

	/**
	 * Extract tool calls from output
	 */
	private extractToolCalls(output: string): AICliToolCall[] {
		const toolCalls: AICliToolCall[] = [];

		// Look for tool call patterns in the output
		// OpenCode format: {"tool_use": {"id": "...", "name": "...", "parameters": {...}}}
		const toolCallPattern = /\{"tool_use":\s*\{[^}]+\}\}/g;
		const matches = output.match(toolCallPattern);

		if (matches) {
			for (const match of matches) {
				try {
					const parsed = JSON.parse(match);
					if (parsed.tool_use) {
						toolCalls.push({
							id: parsed.tool_use.id || `tool_${Date.now()}`,
							name: parsed.tool_use.name,
							parameters: parsed.tool_use.parameters || {},
						});
					}
			} catch {
					/* tool_use JSON fragment malformed — skip this match */
				}
			}
		}

		return toolCalls;
	}
}

export default OpenCodeProvider;
