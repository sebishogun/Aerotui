/**
 * Claude Code Provider
 *
 * Integration with Claude Code CLI for AI-powered assistance.
 *
 * @see https://docs.anthropic.com/en/docs/claude-code
 */

import { spawn } from "node:child_process";
import type {
	AICliProvider,
	AICliStatus,
	AICliExecuteOptions,
	AICliResponse,
	AICliStreamCallbacks,
	AICliToolCall,
	AICliStage,
} from "../types";
import { checkClaudeCode, getInstallCommand } from "../checker";
import {
	serializeContextForPrompt,
	cleanupContextFile,
} from "../context";
import { ToolCallExtractor } from "../tool-call-extractor";
import { runAgentCommand } from "../run-agent";

// =============================================================================
// Claude Code Provider
// =============================================================================

export class ClaudeCodeProvider implements AICliProvider {
	readonly tool = "claude-code" as const;
	readonly displayName = "Claude Code";

	/**
	 * Check if Claude Code is installed
	 */
	async isInstalled(): Promise<AICliStatus> {
		return checkClaudeCode();
	}

	/**
	 * Get the installation command
	 */
	getInstallCommand(): string {
		return getInstallCommand("claude-code");
	}

	/**
	 * Execute a prompt (non-streaming)
	 */
	async execute(options: AICliExecuteOptions): Promise<AICliResponse> {
		const status = await this.isInstalled();
		if (!status.installed) {
			return {
				success: false,
				error: `Claude Code is not installed. ${status.error}`,
			};
		}
		if (options.signal?.aborted) return { success: false, error: "Command aborted" };

		const { args } = this.buildArgs(options, { streaming: false });

		try {
			// Drains stdout+stderr concurrently from spawn (awaiting exit first
			// deadlocks once the child outgrows the pipe buffer), bounded by the
			// same timeout/abort with process-TREE termination, resolving once.
			const result = await runAgentCommand({
				command: "claude",
				args,
				cwd: options.cwd,
				env: {
					...process.env,
					// Non-interactive mode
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
					error: detail || `Claude Code exited with code ${result.exitCode ?? "unknown"}`,
				};
			}

			return this.parseResponse(result.stdout);
		} catch (err) {
			return {
				success: false,
				error: err instanceof Error ? err.message : String(err),
			};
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
			callbacks.onError?.(new Error(`Claude Code is not installed. ${status.error}`));
			return;
		}
		if (options.signal?.aborted) {
			const reason = options.signal.reason;
			callbacks.onError?.(reason instanceof Error ? reason : new DOMException("Aborted", "AbortError"));
			return;
		}

		const { args } = this.buildArgs(options, { streaming: true });

		try {
			const proc = spawn("claude", args, {
				cwd: options.cwd || process.cwd(),
				stdio: ["pipe", "pipe", "pipe"],
				env: {
					...process.env,
					CI: "true",
				},
			});
			const abortProcess = (): void => {
				proc.kill("SIGTERM");
			};
			if (options.signal?.aborted) abortProcess();
			else options.signal?.addEventListener("abort", abortProcess, { once: true });

			let fullResponse = "";
			// Incremental extractor: scans only NEW bytes per chunk, preserves
			// calls split across chunk boundaries, and emits each call exactly
			// once — the old whole-buffer re-extract was O(n²) and dropped or
			// duplicated calls. `allToolCalls` carries the run's full set into
			// onComplete (the extractor only returns each call the first time).
			const extractor = new ToolCallExtractor();
			const allToolCalls: AICliToolCall[] = [];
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

			proc.stdout?.on("data", (data: Buffer) => {
				if (options.signal?.aborted) return;
				const text = data.toString();
				fullResponse += text;

				// Detect stage changes
				detectStage(text);

				// Emit tokens as they come
				callbacks.onToken?.(text);

				// Incremental tool-call extraction — each call fires ONCE, even
				// when its JSON spans several chunks.
				for (const toolCall of extractor.push(text)) {
					allToolCalls.push(toolCall);
					callbacks.onToolCall?.(toolCall);
				}
			});

			proc.stderr?.on("data", (data: Buffer) => {
				if (options.signal?.aborted) return;
				const text = data.toString();
				// stderr is PROGRESS noise (spinner frames, update notices) — never
				// stream it into the visible chat bubble. The old code passed through
				// any line that didn't start with two specific spinner glyphs, so
				// other frames ("›", "·", notices) polluted the bubble AND disagreed
				// with the stored message (tokens here were never added to
				// fullResponse).
				// Thinking lines: complete lines only, control chars stripped —
				// \r-terminated spinner redraws would flood the thinking buffer and
				// corrupt the chat render.
				if (text.endsWith("\n")) {
					// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal control bytes are the intended match.
					const clean = text.replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F]/g, "");
					if (clean.trim()) callbacks.onThinking?.(clean);
				}
			});

			const timeout = options.timeout || 120000;
			// Exactly ONE terminal callback per run: whichever of timeout /
			// abort / close / error fires first wins; every later event is
			// silent (the old code let a post-timeout `close` emit a second
			// onError/onComplete).
			let finished = false;
			const emitError = (err: Error): void => {
				if (finished) return;
				finished = true;
				clearTimeout(timeoutId);
				options.signal?.removeEventListener("abort", abortProcess);
				callbacks.onError?.(err);
			};
			const emitComplete = (result: AICliResponse): void => {
				if (finished) return;
				finished = true;
				clearTimeout(timeoutId);
				options.signal?.removeEventListener("abort", abortProcess);
				callbacks.onComplete?.(result);
			};

			const timeoutId = setTimeout(() => {
				emitError(new Error("Command timed out"));
				proc.kill("SIGTERM");
			}, timeout);

			proc.on("close", (code) => {
				if (finished) return;
				clearTimeout(timeoutId);
				options.signal?.removeEventListener("abort", abortProcess);

				if (options.signal?.aborted) {
					const reason = options.signal.reason;
					emitError(reason instanceof Error ? reason : new DOMException("Aborted", "AbortError"));
				} else if (code === 0) {
					// Flush any final partial data once, then report the full set.
					for (const toolCall of extractor.flush()) {
						allToolCalls.push(toolCall);
						callbacks.onToolCall?.(toolCall);
					}
					emitComplete({
						success: true,
						content: fullResponse,
						toolCalls: allToolCalls,
					});
				} else {
					emitError(new Error(`Claude Code exited with code ${code}`));
				}
			});

			proc.on("error", (err) => {
				emitError(err instanceof Error ? err : new Error(String(err)));
			});
		} catch (err) {
			callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
		}
	}

	/**
	 * Build command arguments
	 */
	private buildArgs(
		options: AICliExecuteOptions,
		opts: { streaming?: boolean } = {},
	): { args: string[] } {
		const args: string[] = [];

		// Use print mode for non-interactive execution
		args.push("-p");

		// Continue the most recent session so the chat has native memory +
		// autocompaction; the first turn starts fresh.
		if (options.continueSession) args.push("--continue");

		// Reasoning effort for the session.
		if (options.effort) args.push("--effort", options.effort);

		// Forward the picked model (opus/sonnet/haiku) — without this the ModelPalette
		// selection was a no-op (and the per-model session key silently forked sessions).
		if (options.model) args.push("--model", options.model);

		// Claude Code brings its own system prompt and reads the AeroTUI MCP tools
		// from its config. On the first turn, prime it with the current context;
		// continued turns just send the user's message (the session keeps the rest).
		let userPrompt = "";
		if (!options.continueSession && options.context) {
			const contextStr = serializeContextForPrompt(options.context);
			if (contextStr) userPrompt += `Current AeroTUI session context:\n${contextStr}\n\n`;
		}
		userPrompt += options.prompt;
		args.push(userPrompt);

		// Output format:
		// - streaming chat wants the assistant's TEXT, token by token. `--output-format
		//   json` emits one envelope object ({"type":"result","result":"…"}) at the END,
		//   so streaming it char-by-char showed the user raw JSON and stored the envelope
		//   as the message. Default (text) mode streams the real text — use it when streaming.
		// - non-streaming execute() parses the structured envelope, so it keeps json.
		if (!opts.streaming) args.push("--output-format", "json");

		return { args };
	}

	/**
	 * Parse Claude Code response
	 */
	private parseResponse(output: string): AICliResponse {
		try {
			// Try to parse as JSON
			const parsed = JSON.parse(output);

			// Claude Code's `--output-format json` envelope puts the assistant text in a
			// STRING `result` field ({"type":"result","result":"…"}). Handle that first —
			// otherwise `parsed.result?.content` is undefined and we fell through to the
			// raw JSON envelope as the message.
			const content =
				(typeof parsed.result === "string" ? parsed.result : undefined) ||
				parsed.result?.content ||
				parsed.result?.message ||
				parsed.content ||
				parsed.message ||
				output;

			// Extract tool calls from the response
			const toolCalls: AICliToolCall[] = [];
			if (parsed.result?.tool_calls) {
				for (const tc of parsed.result.tool_calls) {
					toolCalls.push({
						id: tc.id || `tool_${Date.now()}`,
						name: tc.name,
						parameters: tc.input || tc.parameters || {},
						result: tc.result ? {
							content: tc.result.content || JSON.stringify(tc.result),
							isError: tc.result.is_error || false,
						} : undefined,
					});
				}
			}

			return {
				success: true,
				content: typeof content === "string" ? content : JSON.stringify(content),
				toolCalls,
			};
	} catch {
			/* JSON parsing failed — Claude Code output is plain text, not structured JSON */
			return {
				success: true,
				content: output.trim(),
			};
		}
	}
}

export default ClaudeCodeProvider;
