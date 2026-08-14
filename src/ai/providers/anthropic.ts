/**
 * Anthropic Provider
 * Uses the official Anthropic SDK for Claude models
 */

import Anthropic from "@anthropic-ai/sdk";
import type { AIProvider, ProviderConfig, ProviderRequestOptions } from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import { formatContext, SYSTEM_PROMPT } from "../client";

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
			this.client = new Anthropic({ apiKey });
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

		const apiMessages = messages.map((m) => ({
			role: m.role as "user" | "assistant",
			content: m.content,
		}));

		try {
			const stream = await this.client.messages.stream(
				{
					model: this.model,
					max_tokens: this.maxTokens,
					system: systemPrompt,
					messages: apiMessages,
				},
				{ signal: options.signal },
			);

			let fullResponse = "";

			for await (const event of stream) {
				options.signal?.throwIfAborted();
				if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
					const token = event.delta.text;
					fullResponse += token;
					callbacks.onToken?.(token);
				}
			}

			options.signal?.throwIfAborted();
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
