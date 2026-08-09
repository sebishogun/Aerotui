/**
 * Agent command-help prefetch — `/help` shows the agent's OWN help text,
 * fetched once in the background, never on the interactive path. Tests use an
 * isolated PATH containing only a fake `opencode` binary.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fetchAgentHelp, prefetchAgentCommandHelp } from "../../integrations/ai-cli/commands";
import { state } from "../../tui/stores/appStore";

let restoreEnv: (() => void) | null = null;

function installFakeOpenCode(helpDelaySeconds = 0): void {
	const binDir = mkdtempSync(join(tmpdir(), "fake-opencode-help-"));
	const bin = join(binDir, "opencode");
	writeFileSync(
		bin,
		`#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "opencode v9.9.9"
  exit 0
fi
if [ "$1" = "--help" ]; then
  ${helpDelaySeconds > 0 ? `/bin/sleep ${helpDelaySeconds}` : ""}
  echo "opencode — terminal AI"
  echo ""
  echo "USAGE:"
  echo "  opencode [options] [command]"
  echo ""
  echo "COMMANDS:"
  echo "  run       Run an agent"
  echo "  serve     Start the API server"
  echo "  auth      Manage authentication"
  exit 0
fi
exit 1
`,
	);
	chmodSync(bin, 0o755);
	const oldPath = process.env.PATH;
	process.env.PATH = binDir;
	restoreEnv = () => {
		process.env.PATH = oldPath;
		rmSync(binDir, { recursive: true, force: true });
	};
}

afterEach(() => {
	restoreEnv?.();
	restoreEnv = null;
});

describe("agent command-help prefetch", () => {
	test("fetchAgentHelp returns the agent's --help text", async () => {
		installFakeOpenCode();
		const help = await fetchAgentHelp("opencode");
		expect(help).toContain("COMMANDS:");
		expect(help).toContain("run       Run an agent");
	});

	test("fetchAgentHelp returns '' when the agent binary does not resolve", async () => {
		// PATH restricted to the fake dir (only "opencode" exists there) —
		// "crush" cannot resolve regardless of what the dev machine has.
		installFakeOpenCode();
		const oldPath = process.env.PATH;
		process.env.PATH = join(tmpdir(), "fake-opencode-help-does-not-exist");
		try {
			const help = await fetchAgentHelp("crush");
			expect(help).toBe("");
		} finally {
			process.env.PATH = oldPath;
		}
	});

	test("fetchAgentHelp kills a slow help process and returns ''", async () => {
		installFakeOpenCode(0.2);
		const help = await fetchAgentHelp("opencode", 25);
		expect(help).toBe("");
	});

	test("prefetchAgentCommandHelp caches the installed agent's help in the store", async () => {
		installFakeOpenCode();
		await prefetchAgentCommandHelp();
		// opencode resolves to the only binary on the isolated PATH.
		expect(state.agentCommandHelp["opencode"]).toContain("COMMANDS:");
		// Missing agents are cached as empty strings.
		for (const tool of ["opencode", "crush", "pi", "claude-code"] as const) {
			expect(typeof state.agentCommandHelp[tool]).toBe("string");
		}
	});
});
