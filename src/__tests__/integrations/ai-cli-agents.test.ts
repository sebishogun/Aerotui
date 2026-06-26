/**
 * AI agent registry — pure-logic unit tests (no agent binaries needed).
 */

import { describe, expect, test } from "bun:test";
import {
	AGENTS,
	AGENT_ORDER,
	DEFAULT_AGENT,
	getAgent,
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
