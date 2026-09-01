/**
 * CLI registry ↔ dispatch-chain sync guard.
 *
 * The registry (src/cli/registry.ts) is the single source of truth for the
 * command list and generates --help's Commands section. This test pins the
 * two-way sync with the actual dispatch chain in index.ts: every registered
 * command must be dispatched, and every dispatched command must be
 * registered — the drift that let five shipped commands (stall, foam,
 * foampolar, neuralfoil, wireframe) go undocumented can't reopen.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CLI_COMMANDS, buildCommandsHelp } from "../../cli/registry";

const indexSrc = readFileSync("src/cli/index.ts", "utf8");
const dispatched = new Set(
	[...indexSrc.matchAll(/command === "([a-z-]+)"/g)].map((m) => m[1]),
);
const registered = new Set(CLI_COMMANDS.map((c) => c.name));

describe("cli registry sync", () => {
	test("every registered command is dispatched by index.ts", () => {
		const missing = [...registered].filter((n) => !dispatched.has(n));
		expect(missing, `registered but not dispatched: ${missing.join(", ")}`).toEqual([]);
	});

	test("every dispatched command is registered (documented)", () => {
		const undocumented = [...dispatched].filter((n) => !registered.has(n));
		expect(undocumented, `dispatched but undocumented: ${undocumented.join(", ")}`).toEqual([]);
	});

	test("generated help section lists every command with usage", () => {
		const help = buildCommandsHelp();
		for (const c of CLI_COMMANDS) {
			expect(help).toContain(c.display);
			expect(help).toContain(c.summary);
		}
	});

	test("registry entries are well-formed", () => {
		for (const c of CLI_COMMANDS) {
			expect(c.name.length).toBeGreaterThan(1);
			expect(c.summary.length).toBeGreaterThan(8);
			expect(c.display.startsWith(c.name)).toBe(true);
		}
	});

	test("vault init usage describes the configured default vault, not the current directory", () => {
		const vault = CLI_COMMANDS.find((c) => c.name === "vault");
		const usage = vault?.usage.join(" ") ?? "";
		expect(usage).not.toContain("current directory");
		expect(usage).toMatch(/default vault/);
		expect(usage).toContain("AEROTUI_VAULT");
	});
});
