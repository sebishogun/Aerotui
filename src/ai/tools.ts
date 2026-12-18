/**
 * Shared types for native in-process LLM tool calling and interactive approval.
 *
 * Used by both OpenAI-compatible providers (OpenAI, Gemini, Ollama, llama.cpp,
 * LM Studio, vLLM) and the Anthropic provider so ChatTab can offer one uniform
 * approval banner, safety tier policy, and provenance log across all providers.
 */

export type ToolSafetyTier = "read-only" | "compute" | "mutating";

export type ToolApprovalPolicy = "ask" | "auto-read" | "off";

export type ToolApprovalDecision = "allow" | "allow-read-only" | "deny";

export interface ChatToolParameterProperty {
	readonly type: "string" | "number" | "boolean" | "array" | "object";
	readonly description: string;
	readonly enum?: readonly string[];
	readonly items?: {
		readonly type: "string" | "number" | "boolean" | "object";
	};
	readonly default?: unknown;
}

export interface ChatToolInputSchema {
	readonly type: "object";
	readonly properties: Readonly<Record<string, ChatToolParameterProperty>>;
	readonly required?: readonly string[];
}

export interface ChatToolDefinition {
	readonly name: string;
	readonly description: string;
	readonly tier: ToolSafetyTier;
	readonly inputSchema: ChatToolInputSchema;
}

export interface ChatToolCall {
	readonly id: string;
	readonly name: string;
	readonly arguments: Record<string, unknown>;
}

export interface ChatToolExecutionResult {
	readonly callId: string;
	readonly name: string;
	readonly ok: boolean;
	readonly denied?: boolean;
	/** Short single-line summary rendered in TUI provenance lines. */
	readonly summary: string;
	/** Bounded text/JSON payload fed back to the LLM as the tool result. */
	readonly output: string;
}

export interface ChatToolRuntime {
	readonly tools: readonly ChatToolDefinition[];
	/** Maximum number of tool-calling rounds per assistant turn (default 5). */
	readonly maxRounds?: number;
	readonly requestApproval: (
		call: ChatToolCall,
		definition: ChatToolDefinition,
		signal?: AbortSignal,
	) => Promise<ToolApprovalDecision>;
	readonly execute: (
		call: ChatToolCall,
		signal?: AbortSignal,
	) => Promise<ChatToolExecutionResult>;
	readonly onToolStart?: (call: ChatToolCall, definition: ChatToolDefinition) => void;
	readonly onToolResult?: (result: ChatToolExecutionResult) => void;
}
