/**
 * Anthropic Provider
 * Uses the official Anthropic SDK for Claude models
 */

import Anthropic from "@anthropic-ai/sdk";
import type { AIProvider, ProviderConfig, ProviderRequestOptions } from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import { formatContext, SYSTEM_PROMPT } from "../client";
import type { ChatToolCall, ChatToolExecutionResult } from "../tools";

interface AccumulatedAnthropicToolUse {
	id: string;
	name: string;
	inputJson: string;
}

function parseAnthropicToolInput(
	raw: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: {} };
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return { ok: true, value: parsed as Record<string, unknown> };
		}
		return { ok: false, error: "Tool input must decode to a JSON object" };
	} catch (err) {
		return {
			ok: false,
			error: `Invalid tool input JSON: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}

export class AnthropicProvider implements AIProvider {
	readonly name = "Anthropic Claude";
	readonly type = "anthropic" as const;

	private client: Anthropic | null = null;
	private model: string;
	private maxTokens: number;

	constructor(config: ProviderConfig) {
		this.model = config.model || "claude-sonnet-4-20250514";
		this.maxTokens = config.maxTokens || 2048;

		const apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY;
		if (apiKey) {
			this.client = new Anthropic({
				apiKey,
				...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
			});
		}
	}

	async isAvailable(): Promise<boolean> {
		return this.client !== null;
	}

	async streamChat(
		messages: ChatMessage[],
		context: ChatContext,
		callbacks: StreamCallbacks,
		options: ProviderRequestOptions = {},
	): Promise<void> {
		if (!this.client) {
			callbacks.onError?.(new Error("Anthropic API key not configured"));
			return;
		}

		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages: Anthropic.MessageParam[] = messages.map((m) => ({
			role: m.role === "assistant" ? "assistant" : "user",
			content: m.content,
		}));

		const toolRuntime = options.tools;
		const anthropicTools: Anthropic.Tool[] =
			toolRuntime?.tools.map((def) => ({
				name: def.name,
				description: def.description,
				input_schema: {
					type: "object",
					properties: def.inputSchema.properties,
					...(def.inputSchema.required ? { required: [...def.inputSchema.required] } : {}),
				},
			})) ?? [];
		const maxRounds =
			anthropicTools.length > 0 ? Math.max(0, Math.min(toolRuntime?.maxRounds ?? 5, 10)) : 0;

		let fullResponse = "";

		try {
			for (let round = 0; round <= maxRounds; round++) {
				options.signal?.throwIfAborted();
				const advertiseTools = anthropicTools.length > 0 && round < maxRounds;

				const stream = await this.client.messages.stream(
					{
						model: this.model,
						max_tokens: this.maxTokens,
						system: systemPrompt,
						messages: apiMessages,
						...(advertiseTools ? { tools: anthropicTools } : {}),
					},
					{ signal: options.signal },
				);

				let roundText = "";
				let needsSeparator =
					round > 0 && fullResponse.length > 0 && !fullResponse.endsWith("\n");
				const toolUsesByIndex = new Map<number, AccumulatedAnthropicToolUse>();

				for await (const event of stream) {
					options.signal?.throwIfAborted();
					if (
						event.type === "content_block_start" &&
						event.content_block.type === "tool_use"
					) {
						toolUsesByIndex.set(event.index, {
							id: event.content_block.id,
							name: event.content_block.name,
							inputJson: "",
						});
					} else if (event.type === "content_block_delta") {
						if (event.delta.type === "text_delta") {
							const token = event.delta.text;
							if (needsSeparator) {
								needsSeparator = false;
								fullResponse += "\n\n";
								callbacks.onToken?.("\n\n");
							}
							roundText += token;
							fullResponse += token;
							callbacks.onToken?.(token);
						} else if (event.delta.type === "input_json_delta") {
							const slot = toolUsesByIndex.get(event.index);
							if (slot) {
								slot.inputJson += event.delta.partial_json;
							}
						}
					}
				}

				options.signal?.throwIfAborted();

				const toolUses = [...toolUsesByIndex.entries()]
					.sort(([a], [b]) => a - b)
					.map(([, tu]) => tu);

				if (toolUses.length === 0 || !toolRuntime || round >= maxRounds) {
					callbacks.onComplete?.(fullResponse);
					return;
				}

				const assistantContent: Anthropic.ContentBlockParam[] = [];
				if (roundText) {
					assistantContent.push({ type: "text", text: roundText });
				}

				const parsedCalls: Array<{
					raw: AccumulatedAnthropicToolUse;
					parsed: ReturnType<typeof parseAnthropicToolInput>;
				}> = [];
				for (const tu of toolUses) {
					const parsed = parseAnthropicToolInput(tu.inputJson);
					parsedCalls.push({ raw: tu, parsed });
					assistantContent.push({
						type: "tool_use",
						id: tu.id,
						name: tu.name,
						input: parsed.ok ? parsed.value : {},
					});
				}

				apiMessages.push({
					role: "assistant",
					content: assistantContent,
				});

				const toolResultBlocks: Anthropic.ToolResultBlockParam[] = [];
				for (const { raw, parsed } of parsedCalls) {
					options.signal?.throwIfAborted();
					const definition = toolRuntime.tools.find((t) => t.name === raw.name);
					if (!definition) {
						const missing: ChatToolExecutionResult = {
							callId: raw.id,
							name: raw.name,
							ok: false,
							summary: `Unknown tool: ${raw.name}`,
							output: JSON.stringify({ error: `Unknown tool: ${raw.name}` }),
						};
						toolRuntime.onToolResult?.(missing);
						toolResultBlocks.push({
							type: "tool_result",
							tool_use_id: raw.id,
							content: missing.output,
							is_error: true,
						});
						continue;
					}

					if (!parsed.ok) {
						const badArgs: ChatToolExecutionResult = {
							callId: raw.id,
							name: raw.name,
							ok: false,
							summary: parsed.error,
							output: JSON.stringify({ error: parsed.error }),
						};
						toolRuntime.onToolResult?.(badArgs);
						toolResultBlocks.push({
							type: "tool_result",
							tool_use_id: raw.id,
							content: badArgs.output,
							is_error: true,
						});
						continue;
					}

					const call: ChatToolCall = {
						id: raw.id,
						name: raw.name,
						arguments: parsed.value,
					};
					const decision = await toolRuntime.requestApproval(call, definition, options.signal);
					options.signal?.throwIfAborted();

					if (decision === "deny") {
						const denied: ChatToolExecutionResult = {
							callId: call.id,
							name: call.name,
							ok: false,
							denied: true,
							summary: "Denied by user",
							output: JSON.stringify({ denied: true, message: "Tool call denied by user." }),
						};
						toolRuntime.onToolResult?.(denied);
						toolResultBlocks.push({
							type: "tool_result",
							tool_use_id: call.id,
							content: denied.output,
							is_error: true,
						});
						continue;
					}

					toolRuntime.onToolStart?.(call, definition);
					const execResult = await toolRuntime.execute(call, options.signal);
					options.signal?.throwIfAborted();
					toolRuntime.onToolResult?.(execResult);
					toolResultBlocks.push({
						type: "tool_result",
						tool_use_id: call.id,
						content: execResult.output,
						is_error: !execResult.ok,
					});
				}

				apiMessages.push({
					role: "user",
					content: toolResultBlocks,
				});
			}

			callbacks.onComplete?.(fullResponse);
		} catch (error) {
			callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
		}
	}

	async chat(
		messages: ChatMessage[],
		context: ChatContext,
		options: ProviderRequestOptions = {},
	): Promise<string> {
		if (!this.client) {
			throw new Error("Anthropic API key not configured");
		}

		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages = messages.map((m) => ({
			role: m.role as "user" | "assistant",
			content: m.content,
		}));

		const response = await this.client.messages.create(
			{
				model: this.model,
				max_tokens: this.maxTokens,
				system: systemPrompt,
				messages: apiMessages,
			},
			{ signal: options.signal },
		);

		const textBlock = response.content.find((block) => block.type === "text");
		return textBlock?.type === "text" ? textBlock.text : "";
	}
}
