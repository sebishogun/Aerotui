/**
 * AI agent registry — the single source of truth for the coding agents AeroTUI
 * can drive (OpenCode, Crush, pi, Claude Code).
 *
 * Each agent is just data: the binary, how to launch it interactively vs run a
 * one-shot prompt, how to list + select its models, where to get it, and a human
 * description shown in the Chat tab. Adding an agent = one entry here.
 */

import type { AICliTool } from "./types";

/** One selectable model, as the tool itself reports it. */
export interface ModelInfo {
	/** the exact id to pass to the tool's model flag (e.g. "anthropic/claude-sonnet-4") */
	id: string;
	/** provider segment (for grouping in the palette) */
	provider: string;
	/** display label */
	label: string;
}

// ---------------------------------------------------------------------------
// Model-list parsers — match each tool's actual `… models` output exactly so a
// chosen model is always one the tool really supports.
// ---------------------------------------------------------------------------

/** opencode/crush: one `provider/model` id per line. */
export function parseSlashModels(out: string): ModelInfo[] {
	const seen = new Set<string>();
	const models: ModelInfo[] = [];
	for (const raw of out.split("\n")) {
		const id = raw.trim();
		if (!id || !id.includes("/") || id.startsWith("#") || /\s/.test(id)) continue;
		if (seen.has(id)) continue;
		seen.add(id);
		const slash = id.indexOf("/");
		models.push({ id, provider: id.slice(0, slash), label: id.slice(slash + 1) });
	}
	return models;
}

/** pi `--list-models`: a whitespace table whose first two columns are provider, model. */
export function parsePiModels(out: string): ModelInfo[] {
	const models: ModelInfo[] = [];
	for (const line of out.split("\n")) {
		const row = line.trim();
		if (!row) continue;
		const cols = row.split(/\s{2,}/);
		if (cols.length < 2) continue;
		if (cols[0].toLowerCase() === "provider") continue; // header
		models.push({ id: cols[1], provider: cols[0], label: cols[1] });
	}
	return models;
}

/** Claude Code has no list command — these are its current aliases. */
export const CLAUDE_MODELS: ModelInfo[] = [
	{ id: "opus", provider: "claude", label: "Claude Opus (latest)" },
	{ id: "sonnet", provider: "claude", label: "Claude Sonnet (latest)" },
	{ id: "haiku", provider: "claude", label: "Claude Haiku (latest)" },
];

export interface AgentMeta {
	tool: AICliTool;
	/** UI display name */
	displayName: string;
	/** the executable on PATH */
	command: string;
	/** `--version`-style command (array of argv after the binary) */
	versionArgs: string[];
	/** the recommended default agent */
	recommended?: boolean;
	/** one-line tagline */
	tagline: string;
	/** what it is */
	description: string;
	/** how it works inside AeroTUI */
	howItWorks: string;
	/**
	 * The tool's in-chat slash commands (a curated core subset, for teaching —
	 * they work BOTH interactively and inside headless one-shot prompts). Shown
	 * in the Chat tab so students know what they can type.
	 */
	/** Slash commands with descriptions (the chat's `/` menu, opencode-style). */
	slashCommands: Array<{ name: string; description: string }>;
	/** project homepage */
	homepage: string;
	/** copy-pasteable install command */
	installCommand: string;
	/**
	 * argv to list the tool's supported models, or null if it has no list command
	 * (then `parseModels` returns a curated set regardless of input).
	 */
	listModelsArgs: string[] | null;
	/** parse the list-models stdout into selectable models */
	parseModels: (stdout: string) => ModelInfo[];
	/**
	 * Reasoning-effort / thinking control: the tool's flag + the levels it accepts,
	 * or null if it has none. Used both for the UI options and to build the arg.
	 */
	effort: { flag: string; levels: string[] } | null;
	/**
	 * argv (after the binary) to run a single prompt non-interactively. A chosen
	 * `model` is passed through; when omitted the tool uses ITS OWN configured
	 * default (never a hardcoded one — that's how we used to land on a junk model).
	 * `continueSession` adds the agent's "continue last session" flag so the chat
	 * has native memory across runs. `effort` sets the thinking/effort level.
	 */
	headlessArgs: (
		prompt: string,
		model?: string,
		continueSession?: boolean,
		effort?: string,
	) => string[];
	/** argv (after the binary) to launch the interactive TUI, optionally on a model + effort */
	interactiveArgs: (model?: string, effort?: string) => string[];
}

/**
 * The registry. Order here is the UI order; `opencode` is the recommended default.
 */
export const AGENTS: Record<AICliTool, AgentMeta> = {
	opencode: {
		tool: "opencode",
		displayName: "OpenCode",
		command: "opencode",
		versionArgs: ["--version"],
		recommended: true,
		tagline: "Open-source, model-agnostic — recommended",
		description:
			"OpenCode is an open-source AI coding agent (by SST) that works with any model — a local LLM or a cloud provider like Google or OpenAI. It's the AeroTUI default.",
		howItWorks:
			"Launches with your project as context and AeroTUI's MCP tools wired in, so it can run airfoil analysis, CFD, and FEA on your behalf. `o` opens it interactively, `h` runs one-shot. By default it uses the model you've set in OpenCode; press `m` to pick another from its full list.",
		slashCommands: [
			{ name: "/init", description: "Initialize the project" },
			{ name: "/help", description: "Get help with opencode" },
			{ name: "/agents", description: "Manage agents" },
			{ name: "/tabs", description: "Manage tabs" },
			{ name: "/context", description: "Manage context" },
			{ name: "/model", description: "Switch the model" },
			{ name: "/clear", description: "Clear the conversation" },
			{ name: "/compact", description: "Compact the conversation" },
			{ name: "/skills", description: "Manage skills" },
			{ name: "/undo", description: "Undo the last action" },
			{ name: "/redo", description: "Redo the last action" },
			{ name: "/diff", description: "Show the current diff" },
			{ name: "/doctor", description: "Diagnose issues" },
		],
		homepage: "https://opencode.ai",
		installCommand: "bun install -g opencode",
		listModelsArgs: ["models"],
		parseModels: parseSlashModels,
		effort: { flag: "--variant", levels: ["minimal", "low", "medium", "high", "max"] },
		headlessArgs: (prompt, model, cont, effort) => [
			"run",
			...(cont ? ["--continue"] : []),
			...(model ? ["-m", model] : []),
			...(effort ? ["--variant", effort] : []),
			prompt,
		],
		interactiveArgs: (model, effort) => [
			...(model ? ["-m", model] : []),
			...(effort ? ["--variant", effort] : []),
		],
	},
	crush: {
		tool: "crush",
		displayName: "Crush",
		command: "crush",
		versionArgs: ["--version"],
		tagline: "Charm's glamorous multi-model agent",
		description:
			"Crush is Charm's AI coding agent — a polished terminal UI with multi-model support (Google, OpenAI, local, …) and MCP integration.",
		howItWorks:
			"`o` opens Crush interactively in your project; `h` pipes a one-shot prompt through `crush run`. It uses the model from your Crush config by default; press `m` to pick from its provider/model list. It picks up AeroTUI's MCP server to call the analysis tools.",
		slashCommands: [
			{ name: "/help", description: "Get help with Crush" },
			{ name: "/model", description: "Switch the model" },
			{ name: "/clear", description: "Clear the conversation" },
			{ name: "/context", description: "Manage context" },
			{ name: "/session", description: "Manage sessions" },
			{ name: "/share", description: "Share a conversation" },
			{ name: "/doctor", description: "Diagnose issues" },
		],
		homepage: "https://github.com/charmbracelet/crush",
		installCommand: "npm install -g @charmland/crush",
		listModelsArgs: ["models"],
		parseModels: parseSlashModels,
		// Crush has no run-time reasoning-effort flag (it's per-model in its config).
		effort: null,
		headlessArgs: (prompt, model, cont) => [
			"run",
			...(cont ? ["--continue"] : []),
			...(model ? ["-m", model] : []),
			prompt,
		],
		interactiveArgs: (model) => (model ? ["-m", model] : []),
	},
	pi: {
		tool: "pi",
		displayName: "pi",
		command: "pi",
		versionArgs: ["--version"],
		tagline: "Lightweight agent with an extension system",
		description:
			"pi (by earendil-works) is a fast AI coding assistant with read/bash/edit/write tools and an installable extension system; it works across providers (Google by default, OpenAI, local, …).",
		howItWorks:
			"`o` opens pi interactively; `h` runs a one-shot prompt with `pi -p`. It defaults to your configured pi provider/model; press `m` to pick another. Point it at AeroTUI's MCP tools to let it drive the analysis.",
		slashCommands: [
			{ name: "/help", description: "Get help with pi" },
			{ name: "/model", description: "Switch the model" },
			{ name: "/clear", description: "Clear the conversation" },
			{ name: "/context", description: "Manage context" },
			{ name: "/config", description: "Show/edit config" },
			{ name: "/exit", description: "Exit" },
		],
		homepage: "https://www.npmjs.com/package/@earendil-works/pi-coding-agent",
		installCommand: "npm install -g @earendil-works/pi-coding-agent",
		listModelsArgs: ["--list-models"],
		parseModels: parsePiModels,
		effort: { flag: "--thinking", levels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
		headlessArgs: (prompt, model, cont, effort) => [
			"-p",
			prompt,
			...(cont ? ["--continue"] : []),
			...(model ? ["--model", model] : []),
			...(effort ? ["--thinking", effort] : []),
		],
		interactiveArgs: (model, effort) => [
			...(model ? ["--model", model] : []),
			...(effort ? ["--thinking", effort] : []),
		],
	},
	"claude-code": {
		tool: "claude-code",
		displayName: "Claude Code",
		command: "claude",
		versionArgs: ["--version"],
		tagline: "Anthropic's agentic CLI (needs an Anthropic account)",
		description:
			"Claude Code is Anthropic's agentic coding tool. It's capable but locked to Anthropic and needs their subscription/API key — prefer OpenCode/Crush/pi with Google or OpenAI if you'd rather not depend on Anthropic.",
		howItWorks:
			"`o` opens Claude Code interactively in your project; `h` runs a one-shot prompt with `claude -p`. Press `m` to pick a Claude model. It reads AeroTUI's MCP tools to run the analysis.",
		slashCommands: [
			{ name: "/help", description: "Get help with Claude Code" },
			{ name: "/clear", description: "Clear the conversation" },
			{ name: "/compact", description: "Compact the conversation" },
			{ name: "/config", description: "Show/edit config" },
			{ name: "/doctor", description: "Diagnose issues" },
			{ name: "/init", description: "Initialize a project" },
			{ name: "/memorize", description: "Save a memory" },
			{ name: "/model", description: "Switch the model" },
			{ name: "/permissions", description: "Manage permissions" },
			{ name: "/review", description: "Review the diff" },
			{ name: "/status", description: "Show status" },
			{ name: "/usage", description: "Show usage" },
			{ name: "/vim", description: "Toggle vim bindings" },
			{ name: "/mcp", description: "Manage MCP servers" },
		],
		homepage: "https://claude.com/claude-code",
		installCommand: "npm install -g @anthropic-ai/claude-code",
		listModelsArgs: null,
		parseModels: () => CLAUDE_MODELS,
		effort: { flag: "--effort", levels: ["low", "medium", "high", "xhigh", "max"] },
		headlessArgs: (prompt, model, cont, effort) => [
			"-p",
			prompt,
			...(cont ? ["--continue"] : []),
			...(model ? ["--model", model] : []),
			...(effort ? ["--effort", effort] : []),
		],
		interactiveArgs: (model, effort) => [
			...(model ? ["--model", model] : []),
			...(effort ? ["--effort", effort] : []),
		],
	},
};

/** UI order — recommended first. */
export const AGENT_ORDER: AICliTool[] = ["opencode", "crush", "pi", "claude-code"];

/** The recommended default agent. */
export const DEFAULT_AGENT: AICliTool = "opencode";

/** Look up an agent's metadata. */
export function getAgent(tool: AICliTool): AgentMeta {
	return AGENTS[tool];
}
