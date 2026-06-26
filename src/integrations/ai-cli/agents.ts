/**
 * AI agent registry — the single source of truth for the coding agents AeroTUI
 * can drive (OpenCode, Crush, pi, Claude Code).
 *
 * Each agent is just data: the binary, how to launch it interactively vs run a
 * one-shot prompt, where to get it, and a human description shown in the Chat tab.
 * Adding an agent = one entry here (plus a `ProviderType`-style class only if it
 * needs bespoke streaming — the generic provider covers the common case).
 */

import type { AICliTool } from "./types";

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
	/** project homepage */
	homepage: string;
	/** copy-pasteable install command */
	installCommand: string;
	/**
	 * argv (after the binary) to run a single prompt non-interactively.
	 * `model` is optional and only used by agents that take a model flag.
	 */
	headlessArgs: (prompt: string, model?: string) => string[];
	/** argv (after the binary) to launch the interactive TUI */
	interactiveArgs: string[];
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
			"OpenCode is an open-source AI coding agent (by SST) that works with any model — a local LLM or a cloud provider like Anthropic. It's the AeroTUI default.",
		howItWorks:
			"Launches with your project as context and AeroTUI's MCP tools wired in, so it can run airfoil analysis, CFD, and FEA on your behalf. `o` opens it interactively; `h` runs a one-shot prompt headless (`opencode run -m <model>`).",
		homepage: "https://opencode.ai",
		installCommand: "bun install -g opencode",
		headlessArgs: (prompt, model) => ["run", "-m", model || "local/nemotron", prompt],
		interactiveArgs: [],
	},
	crush: {
		tool: "crush",
		displayName: "Crush",
		command: "crush",
		versionArgs: ["--version"],
		tagline: "Charm's glamorous multi-model agent",
		description:
			"Crush is Charm's AI coding agent — a polished terminal UI with multi-model support and MCP integration.",
		howItWorks:
			"`o` opens Crush interactively in your project; `h` pipes a one-shot prompt through `crush run`. It picks up AeroTUI's MCP server, so it can call the analysis tools.",
		homepage: "https://github.com/charmbracelet/crush",
		installCommand: "npm install -g @charmland/crush",
		headlessArgs: (prompt) => ["run", prompt],
		interactiveArgs: [],
	},
	pi: {
		tool: "pi",
		displayName: "pi",
		command: "pi",
		versionArgs: ["--version"],
		tagline: "Lightweight agent with an extension system",
		description:
			"pi (by earendil-works) is a fast AI coding assistant with read/bash/edit/write tools and an installable extension system; it works across providers.",
		howItWorks:
			"`o` opens pi interactively; `h` runs a one-shot prompt with `pi -p`. Point it at AeroTUI's MCP tools to let it drive the analysis. Configure its provider/model with `pi config`.",
		homepage: "https://www.npmjs.com/package/@earendil-works/pi-coding-agent",
		installCommand: "npm install -g @earendil-works/pi-coding-agent",
		headlessArgs: (prompt) => ["-p", prompt],
		interactiveArgs: [],
	},
	"claude-code": {
		tool: "claude-code",
		displayName: "Claude Code",
		command: "claude",
		versionArgs: ["--version"],
		tagline: "Anthropic's official agentic CLI",
		description:
			"Claude Code is Anthropic's official agentic coding tool, powered by Claude. It needs an Anthropic subscription or API key.",
		howItWorks:
			"`o` opens Claude Code interactively in your project; `h` runs a one-shot prompt with `claude -p`. It reads AeroTUI's MCP tools to run the analysis.",
		homepage: "https://claude.com/claude-code",
		installCommand: "npm install -g @anthropic-ai/claude-code",
		headlessArgs: (prompt) => ["-p", prompt],
		interactiveArgs: [],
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
