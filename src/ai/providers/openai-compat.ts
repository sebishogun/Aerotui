/**
 * OpenAI-Compatible Provider
 * Works with Ollama, llama.cpp, LM Studio, and other OpenAI-compatible APIs
 */

import type { AIProvider, ProviderConfig, ProviderType } from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import { formatContext, SYSTEM_PROMPT } from "../client";

// Default URLs for different providers (primary)
const DEFAULT_URLS: Record<string, string> = {
	ollama: "http://localhost:11434",
	llamacpp: "http://localhost:8080",
	lmstudio: "http://localhost:1234",
	vllm: "http://localhost:8000",
};

// Alternative ports to check for each provider
const ALTERNATIVE_PORTS: Record<string, number[]> = {
	llamacpp: [9999, 8081, 8888],
	lmstudio: [1235, 8080],
	vllm: [8001, 8080],
};

// Provider display names
const PROVIDER_NAMES: Record<string, string> = {
	ollama: "Ollama",
	llamacpp: "llama.cpp",
	lmstudio: "LM Studio",
	vllm: "vLLM",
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
		// Try the configured URL first
		if (await this.checkUrl(this.baseUrl)) {
			return true;
		}

		// Try alternative ports for this provider type
		const altPorts = ALTERNATIVE_PORTS[this.type] || [];
		for (const port of altPorts) {
			const altUrl = `http://localhost:${port}`;
			if (await this.checkUrl(altUrl)) {
				// Update baseUrl to the working one
				this.baseUrl = altUrl;
				return true;
			}
		}

		return false;
	}

	/**
	 * Check if a URL is responding
	 */
	private async checkUrl(url: string): Promise<boolean> {
		// Try /health endpoint first (llama.cpp uses this)
		try {
			const healthResponse = await fetch(`${url}/health`, {
				method: "GET",
				signal: AbortSignal.timeout(2000),
			});
			if (healthResponse.ok) {
				return true;
			}
	} catch {
			/* /health endpoint not available — try other endpoints */
		}

		// Try /v1/models (OpenAI-compatible)
		try {
			const response = await fetch(`${url}/v1/models`, {
				method: "GET",
				signal: AbortSignal.timeout(2000),
			});
			if (response.ok) {
				return true;
			}
	} catch {
			/* /v1/models endpoint not available — try provider-specific endpoint */
		}

		// For Ollama, try the native API endpoint
		if (this.type === "ollama") {
			try {
				const response = await fetch(`${url}/api/tags`, {
					method: "GET",
					signal: AbortSignal.timeout(2000),
				});
				return response.ok;
		} catch {
				/* all Ollama API endpoints unreachable — server not running */
				return false;
			}
		}

		return false;
	}

	/**
	 * Get the discovered/configured base URL
	 */
	getBaseUrl(): string {
		return this.baseUrl;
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
							/* SSE data chunk contained incomplete JSON — skip this chunk */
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
