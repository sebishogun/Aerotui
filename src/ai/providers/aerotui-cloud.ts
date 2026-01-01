/**
 * AeroTUI Cloud Provider (Stub)
 *
 * Placeholder for future subscription-based cloud AI service.
 * Currently returns "Coming soon - service not available".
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
	 * Cloud service is not yet available
	 */
	async isAvailable(): Promise<boolean> {
		return false;
	}

	/**
	 * Streaming chat - shows "coming soon" message
	 */
	async streamChat(
		_messages: ChatMessage[],
		_context: ChatContext,
		callbacks: StreamCallbacks,
	): Promise<void> {
		const message = this.getComingSoonMessage();

		// Simulate streaming the message
		for (const char of message) {
			callbacks.onToken?.(char);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		callbacks.onComplete?.(message);
	}

	/**
	 * Non-streaming chat - returns "coming soon" message
	 */
	async chat(
		_messages: ChatMessage[],
		_context: ChatContext,
	): Promise<string> {
		return this.getComingSoonMessage();
	}

	private getComingSoonMessage(): string {
		return `AeroTUI Cloud is coming soon!

This subscription-based service will provide:
- Unlimited AI-powered aerodynamic analysis
- Access to advanced models optimized for aerospace
- No API key management required
- Priority support

For now, please use one of the local providers:
- Ollama (recommended, open-source)
- llama.cpp
- LM Studio
- vLLM

Or set your ANTHROPIC_API_KEY to use Claude directly.

Stay tuned for updates!`;
	}
}
