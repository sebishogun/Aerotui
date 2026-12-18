/**
 * AI Provider Factory
 * Creates and manages AI providers based on configuration
 */

import type { AIProvider, ProviderConfig, ProviderType, ProviderStatus } from "./types";
import { AnthropicProvider } from "./anthropic";
import { OpenAICompatibleProvider } from "./openai-compat";
import { AeroTUICloudProvider } from "./aerotui-cloud";

export * from "./types";
export { AnthropicProvider } from "./anthropic";
export { OpenAICompatibleProvider } from "./openai-compat";
export { AeroTUICloudProvider } from "./aerotui-cloud";

// =============================================================================
// Provider Factory
// =============================================================================

/**
 * Create an AI provider from configuration
 */
export function createProvider(config: ProviderConfig): AIProvider {
	switch (config.type) {
		case "anthropic":
			return new AnthropicProvider(config);
		case "openai":
		case "gemini":
		case "ollama":
		case "llamacpp":
		case "lmstudio":
		case "vllm":
			return new OpenAICompatibleProvider(config);
		case "aerotui-cloud":
			return new AeroTUICloudProvider(config);
		default:
			throw new Error(`Unknown provider type: ${config.type}`);
	}
}

/** Curated default model lists for cloud providers (overridable via env vars). */
function cloudModelsFor(type: "anthropic" | "openai" | "gemini"): string[] {
	const defaults: Record<"anthropic" | "openai" | "gemini", { env?: string; list: string[] }> = {
		anthropic: {
			env: process.env.ANTHROPIC_MODEL,
			list: ["claude-sonnet-4-20250514", "claude-opus-4-1-20250805", "claude-3-5-haiku-20241022"],
		},
		openai: {
			env: process.env.OPENAI_MODEL,
			list: ["gpt-4.1-mini", "gpt-4.1", "o4-mini", "gpt-4o"],
		},
		gemini: {
			env: process.env.GEMINI_MODEL,
			list: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
		},
	};
	const { env, list } = defaults[type];
	return env ? [env, ...list.filter((m) => m !== env)] : list;
}

/** Pick the right initial model for a provider type without sending invalid "default" strings. */
export function defaultModelForProvider(type: ProviderType, discoveredModels?: readonly string[]): string {
	if (type === "anthropic" || type === "openai" || type === "gemini") {
		return discoveredModels?.[0] ?? cloudModelsFor(type)[0];
	}
	return discoveredModels?.[0] ?? "default";
}

// =============================================================================
// Default Provider
// =============================================================================

let _defaultProvider: AIProvider | null = null;
let _defaultConfig: ProviderConfig | null = null;

/**
 * Get the default provider (creates one if needed)
 * Uses Anthropic by default if API key is available
 */
export function getDefaultProvider(): AIProvider | null {
	if (_defaultProvider) {
		return _defaultProvider;
	}

	// Try cloud APIs in order if configured
	if (process.env.ANTHROPIC_API_KEY) {
		_defaultConfig = {
			type: "anthropic",
			model: defaultModelForProvider("anthropic"),
		};
		_defaultProvider = createProvider(_defaultConfig);
		return _defaultProvider;
	}
	if (process.env.OPENAI_API_KEY) {
		_defaultConfig = {
			type: "openai",
			model: defaultModelForProvider("openai"),
			baseUrl: process.env.OPENAI_BASE_URL || undefined,
		};
		_defaultProvider = createProvider(_defaultConfig);
		return _defaultProvider;
	}
	if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
		_defaultConfig = {
			type: "gemini",
			model: defaultModelForProvider("gemini"),
		};
		_defaultProvider = createProvider(_defaultConfig);
		return _defaultProvider;
	}

	// No provider available
	return null;
}

/**
 * Set the default provider configuration
 */
export function setDefaultProvider(config: ProviderConfig): AIProvider {
	_defaultConfig = config;
	_defaultProvider = createProvider(config);
	return _defaultProvider;
}

/**
 * Get the current provider configuration
 */
export function getProviderConfig(): ProviderConfig | null {
	return _defaultConfig;
}

/**
 * Check if any AI provider is available
 */
export async function isAIAvailable(): Promise<boolean> {
	const provider = getDefaultProvider();
	if (!provider) return false;
	return provider.isAvailable();
}

// =============================================================================
// Auto-detect available providers
// =============================================================================

/** Provider display names */
export const PROVIDER_DISPLAY_NAMES: Record<ProviderType, string> = {
	anthropic: "Anthropic Claude",
	openai: "OpenAI",
	gemini: "Google Gemini",
	ollama: "Ollama",
	llamacpp: "llama.cpp",
	lmstudio: "LM Studio",
	vllm: "vLLM",
	"aerotui-cloud": "AeroTUI Cloud",
};

/** Default URLs for providers */
const PROVIDER_URLS: Partial<Record<ProviderType, string>> = {
	openai: "https://api.openai.com/v1",
	gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
	ollama: "http://localhost:11434",
	llamacpp: "http://localhost:8080",
	lmstudio: "http://localhost:1234",
	vllm: "http://localhost:8000",
};

/**
 * Detect which providers are available
 */
export async function detectAvailableProviders(): Promise<ProviderType[]> {
	const available: ProviderType[] = [];

	// Check cloud APIs
	if (process.env.ANTHROPIC_API_KEY) {
		available.push("anthropic");
	}
	if (process.env.OPENAI_API_KEY) {
		available.push("openai");
	}
	if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
		available.push("gemini");
	}

	// Check local providers (including vLLM)
	const localProviders: ProviderType[] = ["ollama", "llamacpp", "lmstudio", "vllm"];
	const checks = localProviders.map(async (type) => {
		const provider = new OpenAICompatibleProvider({ type, model: "" });
		const isAvail = await provider.isAvailable();
		if (isAvail) available.push(type);
	});

	await Promise.all(checks);
	return available;
}

/**
 * Get detailed status for all providers (for UI display)
 */
export async function getProviderStatuses(): Promise<ProviderStatus[]> {
	const statuses: ProviderStatus[] = [];

	// Check Anthropic
	const anthropicAvailable = !!process.env.ANTHROPIC_API_KEY;
	statuses.push({
		type: "anthropic",
		available: anthropicAvailable,
		displayName: PROVIDER_DISPLAY_NAMES.anthropic,
		models: cloudModelsFor("anthropic"),
		error: anthropicAvailable ? undefined : "Set ANTHROPIC_API_KEY environment variable",
	});

	// Check OpenAI (supports custom OPENAI_BASE_URL gateways)
	const openaiAvailable = !!process.env.OPENAI_API_KEY;
	statuses.push({
		type: "openai",
		available: openaiAvailable,
		displayName: PROVIDER_DISPLAY_NAMES.openai,
		baseUrl: process.env.OPENAI_BASE_URL || PROVIDER_URLS.openai,
		models: cloudModelsFor("openai"),
		error: openaiAvailable ? undefined : "Set OPENAI_API_KEY environment variable",
	});

	// Check Google Gemini (OpenAI-compatible endpoint)
	const geminiAvailable = !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
	statuses.push({
		type: "gemini",
		available: geminiAvailable,
		displayName: PROVIDER_DISPLAY_NAMES.gemini,
		baseUrl: PROVIDER_URLS.gemini,
		models: cloudModelsFor("gemini"),
		error: geminiAvailable ? undefined : "Set GEMINI_API_KEY (or GOOGLE_API_KEY) environment variable",
	});

	// Check local providers
	const localProviders: ProviderType[] = ["ollama", "llamacpp", "lmstudio", "vllm"];
	const checks = localProviders.map(async (type) => {
		const provider = new OpenAICompatibleProvider({ type, model: "" });
		let available = false;
		let error: string | undefined;
		let models: string[] | undefined;
		let discoveredUrl: string | undefined;

		try {
			available = await provider.isAvailable();
			if (available) {
				// Get the discovered URL (may differ from default if alt port was found)
				discoveredUrl = provider.getBaseUrl();

				if (type === "ollama") {
					// Try to fetch available models from Ollama
					try {
						const response = await fetch(`${discoveredUrl}/api/tags`, {
							signal: AbortSignal.timeout(2000),
						});
						if (response.ok) {
							const data = await response.json() as { models?: Array<{ name: string }> };
							models = data.models?.map((m) => m.name) || [];
						}
				} catch {
						/* Ollama model list fetch failed — provider is available but model list unknown */
					}
				} else {
					// llama.cpp / LM Studio / vLLM are OpenAI-compatible — fetch /v1/models so
					// the chat sends a REAL model id. Without this, models stayed undefined and
					// the ChatTab fell back to "default", the exact string these servers reject.
					try {
						const response = await fetch(`${discoveredUrl}/v1/models`, {
							signal: AbortSignal.timeout(2000),
						});
						if (response.ok) {
							const data = await response.json() as { data?: Array<{ id: string }> };
							models = data.data?.map((m) => m.id) || [];
						}
					} catch {
						/* model list fetch failed — provider available but model list unknown */
					}
				}
			}
		} catch (e) {
			error = e instanceof Error ? e.message : "Connection failed";
		}

		if (!available && !error) {
			error = "Server not running";
		}

		statuses.push({
			type,
			available,
			displayName: PROVIDER_DISPLAY_NAMES[type],
			baseUrl: discoveredUrl || PROVIDER_URLS[type],
			models,
			error,
			recommended: type === "ollama" && available, // Ollama is recommended if available
		});
	});

	await Promise.all(checks);

	// Add AeroTUI Cloud (in development — no hosted backend yet)
	const cloudAvailable = !!process.env.AEROTUI_CLOUD_API_KEY;
	statuses.push({
		type: "aerotui-cloud",
		available: cloudAvailable,
		displayName: PROVIDER_DISPLAY_NAMES["aerotui-cloud"],
		error: cloudAvailable
			? undefined
			: "In development — use a local LLM (Ollama, llama.cpp) or a cloud API (Google, OpenAI) for now",
	});

	return statuses;
}
