/**
 * AeroTUI Cloud AI Provider — Not yet available.
 *
 * This provider will offer a hosted AI service for aerodynamic analysis.
 * Currently non-functional. Use Anthropic (ANTHROPIC_API_KEY) or a local
 * LLM (Ollama, llama.cpp) instead.
 */

import type { AIProvider, ProviderConfig, ProviderType } from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";

export class AeroTUICloudProvider implements AIProvider {
	readonly name = "AeroTUI Cloud";
	readonly type: ProviderType = "aerotui-cloud";

	private model: string;
	private maxTokens: number;
	private temperature: number;

	constructor(config: ProviderConfig) {
		this.model = config.model || "aerotui-default";
		this.maxTokens = config.maxTokens || 2048;
		this.temperature = config.temperature || 0.7;
	}

	/**
	 * Cloud service is not yet available.
	 * Future-proofed: will check AEROTUI_CLOUD_API_KEY when the service launches.
	 */
	async isAvailable(): Promise<boolean> {
		return !!process.env.AEROTUI_CLOUD_API_KEY;
	}

	/**
	 * Streaming chat - returns error message since service is not available
	 */
	async streamChat(
		_messages: ChatMessage[],
		_context: ChatContext,
		callbacks: StreamCallbacks,
	): Promise<void> {
		const message = this.getUnavailableMessage();

		// Stream the error message
		for (const char of message) {
			callbacks.onToken?.(char);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		callbacks.onComplete?.(message);
	}

	/**
	 * Non-streaming chat - returns error message since service is not available
	 */
	async chat(
		_messages: ChatMessage[],
		_context: ChatContext,
	): Promise<string> {
		return this.getUnavailableMessage();
	}

	private getUnavailableMessage(): string {
		return "AeroTUI Cloud is in development (no hosted backend yet). Use a local LLM (Ollama, llama.cpp, LM Studio, vLLM) or a cloud API (Google, OpenAI) instead. See docs for setup.";
	}
}
