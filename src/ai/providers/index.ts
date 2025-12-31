/**
 * AI Provider Factory
 * Creates and manages AI providers based on configuration
 */

import type { AIProvider, ProviderConfig, ProviderType } from "./types";
import { AnthropicProvider } from "./anthropic";
import { OpenAICompatibleProvider } from "./openai-compat";

export * from "./types";
export { AnthropicProvider } from "./anthropic";
export { OpenAICompatibleProvider } from "./openai-compat";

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
		case "ollama":
		case "llamacpp":
		case "lmstudio":
			return new OpenAICompatibleProvider(config);
		default:
			throw new Error(`Unknown provider type: ${config.type}`);
	}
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

	// Try Anthropic first if API key is set
	if (process.env.ANTHROPIC_API_KEY) {
		_defaultConfig = {
			type: "anthropic",
			model: "claude-sonnet-4-20250514",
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

/**
 * Detect which providers are available
 */
export async function detectAvailableProviders(): Promise<ProviderType[]> {
	const available: ProviderType[] = [];

	// Check Anthropic
	if (process.env.ANTHROPIC_API_KEY) {
		available.push("anthropic");
	}

	// Check local providers
	const localProviders: ProviderType[] = ["ollama", "llamacpp", "lmstudio"];
	const checks = localProviders.map(async (type) => {
		const provider = new OpenAICompatibleProvider({ type, model: "" });
		const isAvail = await provider.isAvailable();
		if (isAvail) available.push(type);
	});

	await Promise.all(checks);
	return available;
}
