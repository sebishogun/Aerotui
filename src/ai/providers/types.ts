/**
 * AI Provider Types
 * Common interfaces for all AI providers
 */

import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import type { ChatToolRuntime } from "../tools";

// =============================================================================
// Provider Configuration
// =============================================================================

export type ProviderType =
	| "anthropic"
	| "openai"
	| "gemini"
	| "ollama"
	| "llamacpp"
	| "lmstudio"
	| "vllm"
	| "aerotui-cloud";

// =============================================================================
// Provider Status (for UI display)
// =============================================================================

export interface ProviderStatus {
	/** Provider type */
	type: ProviderType;
	/** Is the provider available */
	available: boolean;
	/** Display name for UI */
	displayName: string;
	/** Base URL if applicable */
	baseUrl?: string;
	/** Available models (for local providers) */
	models?: string[];
	/** Error message if unavailable */
	error?: string;
	/** Whether this is the recommended provider */
	recommended?: boolean;
}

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

export interface ProviderRequestOptions {
	/** Abort the active request or stream. */
	signal?: AbortSignal;
	/** Non-streaming chat: hard cap for the whole request (default 120s). */
	hardTimeoutMs?: number;
	/** Non-streaming chat: body-read stall watchdog (default 60s). */
	idleTimeoutMs?: number;
	/** Optional in-process tool runtime with interactive user approval. */
	tools?: ChatToolRuntime;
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
		options?: ProviderRequestOptions,
	): Promise<void>;

	/**
	 * Non-streaming chat (for simple queries)
	 */
	chat(
		messages: ChatMessage[],
		context: ChatContext,
		options?: ProviderRequestOptions,
	): Promise<string>;
}

// =============================================================================
// Provider Factory Type
// =============================================================================

export type ProviderFactory = (config: ProviderConfig) => AIProvider;
