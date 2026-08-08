/**
 * AI CLI Tool Integration Types
 *
 * Type definitions for OpenCode and Claude Code CLI tool integration.
 */

// =============================================================================
// CLI Tool Types
// =============================================================================

export type AICliTool = "opencode" | "claude-code" | "crush" | "pi";

export interface AICliStatus {
	tool: AICliTool;
	installed: boolean;
	version?: string;
	path?: string;
	error?: string;
}

// =============================================================================
// Execution Types
// =============================================================================

export interface AICliExecuteOptions {
	/** The prompt to send to the AI */
	prompt: string;
	/** Context to include (serialized as JSON) */
	context?: AeroContext;
	/** Model to use (e.g., "openai/gpt-5", "google/gemini-3-pro") */
	model?: string;
	/**
	 * Continue the agent's most recent session instead of starting fresh. This is
	 * how headless chats get memory: each agent keeps the conversation (and
	 * autocompacts it) natively across runs, so we only prime the first turn.
	 */
	continueSession?: boolean;
	/** reasoning/thinking effort level (tool-specific, e.g. "high"); omit for default */
	effort?: string;
	/** Whether to stream the response */
	stream?: boolean;
	/** Timeout in milliseconds */
	timeout?: number;
	/** Abort signal — aborts the run (kills the agent process); the partial
	 *  output is discarded and onError fires. The chat's Esc-during-streaming. */
	signal?: AbortSignal;
	/** Working directory for execution */
	cwd?: string;
}

export interface AICliResponse {
	success: boolean;
	content?: string;
	error?: string;
	toolCalls?: AICliToolCall[];
}

export interface AICliToolCall {
	id: string;
	name: string;
	parameters: Record<string, unknown>;
	result?: {
		content: string;
		isError: boolean;
	};
}

// =============================================================================
// Context Types (passed to AI tools)
// =============================================================================

export interface AeroContext {
	/** Currently selected airfoil */
	airfoil?: {
		name: string;
		coordinates?: Array<{ x: number; y: number }>;
		source?: string;
	};
	/** Latest analysis result */
	analysisResult?: {
		alpha: number;
		CL: number;
		CD: number;
		CM?: number;
		Cpmin?: number;
		engine?: string;
	};
	/** Current polar data */
	polarData?: {
		Re: number;
		Mach?: number;
		points: Array<{
			alpha: number;
			CL: number;
			CD: number;
			CM?: number;
		}>;
	};
	/** Analysis settings */
	settings?: {
		Re: number;
		Mach: number;
		Ncrit: number;
		alphaMin: number;
		alphaMax: number;
		alphaStep: number;
	};
	/** MCP server info for tool access */
	mcpServer?: {
		command: string;
		args: string[];
	};
	/** Session history - all polars generated this session */
	sessionPolars?: Array<{
		airfoilName: string;
		Re: number;
		points: number;
		maxLD: number;
		maxCL: number;
	}>;
	/** Session history - recent analysis results */
	recentAnalyses?: Array<{
		airfoilName: string;
		alpha: number;
		CL: number;
		CD: number;
		timestamp: string;
	}>;
	/** Summary of session activity */
	sessionSummary?: string;
}

// =============================================================================
// Streaming Callbacks
// =============================================================================

/** Agent stage for stage labeling */
export type AICliStage = "thinking" | "responding" | "tool_use" | "idle";

export interface AICliStreamCallbacks {
	onToken?: (token: string) => void;
	onToolCall?: (toolCall: AICliToolCall) => void;
	onComplete?: (response: AICliResponse) => void;
	onError?: (error: Error) => void;
	onStageChange?: (stage: AICliStage) => void;
	/** Raw agent status/progress text (stderr) — the model's "thinking" lines. */
	onThinking?: (text: string) => void;
}

// =============================================================================
// Provider Interface
// =============================================================================

export interface AICliProvider {
	/** Tool name */
	readonly tool: AICliTool;

	/** Display name for UI */
	readonly displayName: string;

	/** Check if the tool is installed */
	isInstalled(): Promise<AICliStatus>;

	/** Execute a prompt (non-streaming) */
	execute(options: AICliExecuteOptions): Promise<AICliResponse>;

	/** Execute a prompt with streaming */
	streamExecute(
		options: AICliExecuteOptions,
		callbacks: AICliStreamCallbacks,
	): Promise<void>;

	/** Get the installation command */
	getInstallCommand(): string;
}
