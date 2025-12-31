/**
 * OpenAI-Compatible Provider
 * Works with Ollama, llama.cpp, LM Studio, and other OpenAI-compatible APIs
 */

import type { AIProvider, ProviderConfig, ProviderType } from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import { formatContext, SYSTEM_PROMPT } from "../client";

// Default URLs for different providers
const DEFAULT_URLS: Record<string, string> = {
	ollama: "http://localhost:11434",
	llamacpp: "http://localhost:8080",
	lmstudio: "http://localhost:1234",
};

// Provider display names
const PROVIDER_NAMES: Record<string, string> = {
	ollama: "Ollama",
	llamacpp: "llama.cpp",
	lmstudio: "LM Studio",
};

export class OpenAICompatibleProvider implements AIProvider {
	readonly name: string;
	readonly type: ProviderType;

	private baseUrl: string;
	private model: string;
	private maxTokens: number;
	private temperature: number;

	constructor(config: ProviderConfig) {
		this.type = config.type;
		this.name = PROVIDER_NAMES[config.type] || config.type;
		this.baseUrl = config.baseUrl || DEFAULT_URLS[config.type] || "http://localhost:8080";
		this.model = config.model || "mistral";
		this.maxTokens = config.maxTokens || 2048;
		this.temperature = config.temperature || 0.7;

		// Ensure baseUrl doesn't end with /
		if (this.baseUrl.endsWith("/")) {
			this.baseUrl = this.baseUrl.slice(0, -1);
		}
	}

	async isAvailable(): Promise<boolean> {
		try {
			// Try to connect to the API
			const response = await fetch(`${this.baseUrl}/v1/models`, {
				method: "GET",
				signal: AbortSignal.timeout(2000),
			});
			return response.ok;
		} catch {
			// For Ollama, try the native API endpoint
			if (this.type === "ollama") {
				try {
					const response = await fetch(`${this.baseUrl}/api/tags`, {
						method: "GET",
						signal: AbortSignal.timeout(2000),
					});
					return response.ok;
				} catch {
					return false;
				}
			}
			return false;
		}
	}

	async streamChat(
		messages: ChatMessage[],
		context: ChatContext,
		callbacks: StreamCallbacks,
	): Promise<void> {
		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages = [
			{ role: "system", content: systemPrompt },
			...messages.map((m) => ({
				role: m.role,
				content: m.content,
			})),
		];

		try {
			const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					model: this.model,
					messages: apiMessages,
					max_tokens: this.maxTokens,
					temperature: this.temperature,
					stream: true,
				}),
			});

			if (!response.ok) {
				throw new Error(`API error: ${response.status} ${response.statusText}`);
			}

			if (!response.body) {
				throw new Error("No response body");
			}

			let fullResponse = "";
			const reader = response.body.getReader();
			const decoder = new TextDecoder();

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;

				const chunk = decoder.decode(value, { stream: true });
				const lines = chunk.split("\n").filter((line) => line.trim() !== "");

				for (const line of lines) {
					if (line.startsWith("data: ")) {
						const data = line.slice(6);
						if (data === "[DONE]") continue;

						try {
							const parsed = JSON.parse(data);
							const content = parsed.choices?.[0]?.delta?.content;
							if (content) {
								fullResponse += content;
								callbacks.onToken?.(content);
							}
						} catch {
							// Ignore parse errors for incomplete JSON
						}
					}
				}
			}

			callbacks.onComplete?.(fullResponse);
		} catch (error) {
			callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
		}
	}

	async chat(
		messages: ChatMessage[],
		context: ChatContext,
	): Promise<string> {
		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages = [
			{ role: "system", content: systemPrompt },
			...messages.map((m) => ({
				role: m.role,
				content: m.content,
			})),
		];

		const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				model: this.model,
				messages: apiMessages,
				max_tokens: this.maxTokens,
				temperature: this.temperature,
				stream: false,
			}),
		});

		if (!response.ok) {
			throw new Error(`API error: ${response.status} ${response.statusText}`);
		}

		const data = await response.json() as {
			choices?: Array<{ message?: { content?: string } }>;
		};
		return data.choices?.[0]?.message?.content || "";
	}
}
