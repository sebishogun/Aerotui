/**
 * AI agent registry — pure-logic unit tests (no agent binaries needed).
 */

import { describe, expect, test } from "bun:test";
import {
	AGENTS,
	AGENT_ORDER,
	CLAUDE_MODELS,
	DEFAULT_AGENT,
	getAgent,
	parsePiModels,
	parseSlashModels,
} from "../../integrations/ai-cli/agents";
import type { AICliTool } from "../../integrations/ai-cli/types";

const ALL: AICliTool[] = ["opencode", "crush", "pi", "claude-code"];

describe("AI agent registry", () => {
	test("has an entry for every tool, keyed correctly", () => {
		for (const tool of ALL) {
			expect(AGENTS[tool]).toBeDefined();
			expect(AGENTS[tool].tool).toBe(tool);
		}
	});

	test("AGENT_ORDER lists every tool, recommended first", () => {
		expect([...AGENT_ORDER].sort()).toEqual([...ALL].sort());
		expect(AGENT_ORDER[0]).toBe(DEFAULT_AGENT);
	});

	test("opencode is the recommended default", () => {
		expect(DEFAULT_AGENT).toBe("opencode");
		expect(AGENTS.opencode.recommended).toBe(true);
		// exactly one recommended agent
		expect(AGENT_ORDER.filter((t) => AGENTS[t].recommended)).toEqual(["opencode"]);
	});

	test("every agent has the user-facing fields populated", () => {
		for (const tool of ALL) {
			const a = getAgent(tool);
			expect(a.displayName.length).toBeGreaterThan(0);
			expect(a.command.length).toBeGreaterThan(0);
			expect(a.tagline.length).toBeGreaterThan(0);
			expect(a.description.length).toBeGreaterThan(20);
			expect(a.howItWorks.length).toBeGreaterThan(20);
			expect(a.homepage).toMatch(/^https?:\/\//);
			expect(a.installCommand).toMatch(/install/);
		}
	});

	test("headlessArgs put the prompt into the argv", () => {
		for (const tool of ALL) {
			const args = getAgent(tool).headlessArgs("HELLO WORLD", "some/model");
			expect(args).toContain("HELLO WORLD");
		}
	});

	test("opencode's headless run passes the model flag", () => {
		expect(getAgent("opencode").headlessArgs("p", "anthropic/claude")).toEqual([
			"run",
			"-m",
			"anthropic/claude",
			"p",
		]);
	});

	test("crush/pi use their documented one-shot invocations", () => {
		expect(getAgent("crush").headlessArgs("p")).toEqual(["run", "p"]);
		expect(getAgent("pi").headlessArgs("p")).toEqual(["-p", "p"]);
		expect(getAgent("claude-code").headlessArgs("p")).toEqual(["-p", "p"]);
	});
});

describe("model selection", () => {
	test("no model → no model flag (never a hardcoded junk default)", () => {
		// The bug was forcing `-m local/nemotron`; now omitting model omits -m.
		expect(getAgent("opencode").headlessArgs("p")).toEqual(["run", "p"]);
		expect(getAgent("opencode").headlessArgs("p")).not.toContain("-m");
		expect(getAgent("opencode").headlessArgs("p")).not.toContain("local/nemotron");
	});

	test("a chosen model is passed with each tool's own flag", () => {
		expect(getAgent("opencode").headlessArgs("p", "openai/gpt-5")).toEqual([
			"run",
			"-m",
			"openai/gpt-5",
			"p",
		]);
		expect(getAgent("pi").headlessArgs("p", "google/gemini")).toEqual([
			"-p",
			"p",
			"--model",
			"google/gemini",
		]);
	});

	test("interactiveArgs is model-aware", () => {
		expect(getAgent("opencode").interactiveArgs()).toEqual([]);
		expect(getAgent("opencode").interactiveArgs("openai/gpt-5")).toEqual(["-m", "openai/gpt-5"]);
		expect(getAgent("claude-code").interactiveArgs("opus")).toEqual(["--model", "opus"]);
	});

	test("continueSession adds each tool's --continue flag for native memory", () => {
		// first turn (no continue) vs follow-up (continue)
		expect(getAgent("opencode").headlessArgs("p")).not.toContain("--continue");
		expect(getAgent("opencode").headlessArgs("p", undefined, true)).toEqual(["run", "--continue", "p"]);
		expect(getAgent("crush").headlessArgs("p", undefined, true)).toEqual(["run", "--continue", "p"]);
		expect(getAgent("pi").headlessArgs("p", undefined, true)).toEqual(["-p", "p", "--continue"]);
		expect(getAgent("claude-code").headlessArgs("p", undefined, true)).toEqual(["-p", "p", "--continue"]);
		// continue + a chosen model
		expect(getAgent("opencode").headlessArgs("p", "openai/gpt-5", true)).toEqual([
			"run",
			"--continue",
			"-m",
			"openai/gpt-5",
			"p",
		]);
	});

	test("parseSlashModels (opencode/crush): provider/model lines", () => {
		const out = "openai/gpt-5\ngoogle/gemini-3-pro\n\n# comment\nopenai/gpt-5\n";
		const models = parseSlashModels(out);
		expect(models).toEqual([
			{ id: "openai/gpt-5", provider: "openai", label: "gpt-5" },
			{ id: "google/gemini-3-pro", provider: "google", label: "gemini-3-pro" },
		]);
	});

	test("parsePiModels: skips the header, takes provider + model columns", () => {
		const out = [
			"provider           model                    context  max-out",
			"gemma4-31b         gemma4-31b-local         200K     8.2K",
			"google             gemini-3-pro             1M       64K",
		].join("\n");
		const models = parsePiModels(out);
		expect(models).toEqual([
			{ id: "gemma4-31b-local", provider: "gemma4-31b", label: "gemma4-31b-local" },
			{ id: "gemini-3-pro", provider: "google", label: "gemini-3-pro" },
		]);
	});

	test("Claude has a curated alias set (no list command)", () => {
		expect(getAgent("claude-code").listModelsArgs).toBeNull();
		expect(getAgent("claude-code").parseModels("")).toBe(CLAUDE_MODELS);
		expect(CLAUDE_MODELS.map((m) => m.id)).toContain("sonnet");
	});

	test("opencode/crush/pi expose a list command", () => {
		expect(getAgent("opencode").listModelsArgs).toEqual(["models"]);
		expect(getAgent("crush").listModelsArgs).toEqual(["models"]);
		expect(getAgent("pi").listModelsArgs).toEqual(["--list-models"]);
	});
});

describe("stripAnsi", () => {
	const ESC = String.fromCharCode(27);
	test("removes colour/reset SGR codes, keeps the text", () => {
		const { stripAnsi } = require("../../integrations/ai-cli/context");
		const input = `${ESC}[32m> build${ESC}[0m hello`;
		expect(stripAnsi(input)).toBe("> build hello");
		expect(stripAnsi(input)).not.toContain(ESC);
		expect(stripAnsi(input)).not.toContain("[0m");
	});
	test("leaves plain text (incl. markdown) untouched", () => {
		const { stripAnsi } = require("../../integrations/ai-cli/context");
		expect(stripAnsi("Hello **world** | a | b |")).toBe("Hello **world** | a | b |");
	});
});

describe("reasoning effort", () => {
	test("each agent declares the right effort flag + levels (or null for Crush)", () => {
		expect(getAgent("opencode").effort).toEqual({
			flag: "--variant",
			levels: ["minimal", "low", "medium", "high", "max"],
		});
		expect(getAgent("pi").effort?.flag).toBe("--thinking");
		expect(getAgent("pi").effort?.levels).toContain("xhigh");
		expect(getAgent("claude-code").effort?.flag).toBe("--effort");
		expect(getAgent("crush").effort).toBeNull();
	});

	test("effort is appended with the tool's own flag", () => {
		expect(getAgent("opencode").headlessArgs("p", undefined, false, "high")).toEqual([
			"run",
			"--variant",
			"high",
			"p",
		]);
		expect(getAgent("pi").headlessArgs("p", undefined, false, "xhigh")).toEqual([
			"-p",
			"p",
			"--thinking",
			"xhigh",
		]);
		expect(getAgent("claude-code").headlessArgs("p", undefined, false, "max")).toEqual([
			"-p",
			"p",
			"--effort",
			"max",
		]);
		// Crush ignores effort (no flag)
		expect(getAgent("crush").headlessArgs("p", undefined, false, "high")).toEqual(["run", "p"]);
	});

	test("interactiveArgs carries model + effort together", () => {
		expect(getAgent("opencode").interactiveArgs("openai/gpt-5", "high")).toEqual([
			"-m",
			"openai/gpt-5",
			"--variant",
			"high",
		]);
	});
});
