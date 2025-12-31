/**
 * AI Provider Types
 * Common interfaces for all AI providers
 */

import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";

// =============================================================================
// Provider Configuration
// =============================================================================

export type ProviderType = "anthropic" | "ollama" | "llamacpp" | "lmstudio";

export interface ProviderConfig {
	/** Provider type */
	type: ProviderType;
	/** Model name/ID */
	model: string;
	/** Base URL for API (required for OpenAI-compatible providers) */
	baseUrl?: string;
	/** API key (required for Anthropic) */
	apiKey?: string;
	/** Temperature (0-1) */
	temperature?: number;
	/** Max tokens for response */
	maxTokens?: number;
}

// =============================================================================
// Provider Interface
// =============================================================================

/**
 * AI Provider interface
 * All providers must implement this interface
 */
export interface AIProvider {
	/** Provider name for display */
	readonly name: string;

	/** Provider type */
	readonly type: ProviderType;

	/**
	 * Check if the provider is available (API key set, server running, etc.)
	 */
	isAvailable(): Promise<boolean>;

	/**
	 * Stream a chat response with callbacks
	 */
	streamChat(
		messages: ChatMessage[],
		context: ChatContext,
		callbacks: StreamCallbacks,
	): Promise<void>;

	/**
	 * Non-streaming chat (for simple queries)
	 */
	chat(
		messages: ChatMessage[],
		context: ChatContext,
	): Promise<string>;
}

// =============================================================================
// Provider Factory Type
// =============================================================================

export type ProviderFactory = (config: ProviderConfig) => AIProvider;
