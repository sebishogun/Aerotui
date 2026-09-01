import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAICliProvider } from "../../integrations/ai-cli";
import type {
	AICliExecuteOptions,
	AICliStreamCallbacks,
	AICliTool,
} from "../../integrations/ai-cli/types";

const FAKE_AGENT_SCRIPT = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then
  echo "fake-agent v9.9.9"
  exit 0
fi
echo "Part one before abort."
sleep 0.2
echo "Part two after abort."
exit 0
`;

let restoreEnv: (() => void) | null = null;

function installFakeAgent(command: string): void {
	const binDir = mkdtempSync(join(tmpdir(), "fake-ai-agent-"));
	const bin = join(binDir, command);
	writeFileSync(bin, FAKE_AGENT_SCRIPT);
	chmodSync(bin, 0o755);
	const fakeHome = mkdtempSync(join(tmpdir(), "fake-ai-agent-home-"));
	const oldPath = process.env.PATH;
	const oldHome = process.env.HOME;
	const oldAerotuiHome = process.env.AEROTUI_HOME;
	process.env.PATH = `${binDir}:${oldPath ?? ""}`;
	process.env.HOME = fakeHome;
	process.env.AEROTUI_HOME = join(fakeHome, ".aerotui");
	restoreEnv = () => {
		process.env.PATH = oldPath;
		process.env.HOME = oldHome;
		if (oldAerotuiHome === undefined) delete process.env.AEROTUI_HOME;
		else process.env.AEROTUI_HOME = oldAerotuiHome;
		rmSync(binDir, { recursive: true, force: true });
		rmSync(fakeHome, { recursive: true, force: true });
	};
}

afterEach(() => {
	restoreEnv?.();
	restoreEnv = null;
});

function stream(tool: AICliTool, signal: AbortSignal, onFirstToken?: () => void): Promise<{
	tokens: string[];
	result: { success: boolean; content?: string; error?: string };
}> {
	const tokens: string[] = [];
	let firstTokenSeen = false;
	return new Promise((resolve) => {
		const callbacks: AICliStreamCallbacks = {
			onToken: (token) => {
				tokens.push(token);
				if (!firstTokenSeen) {
					firstTokenSeen = true;
					onFirstToken?.();
				}
			},
			onComplete: (result) => resolve({ tokens, result }),
			onError: (error) => resolve({ tokens, result: { success: false, error: error.message } }),
		};
		void createAICliProvider(tool).streamExecute(
			{
				prompt: "SLOW_REPLY",
				continueSession: false,
				timeout: 15_000,
				signal,
			} as AICliExecuteOptions,
			callbacks,
		);
	});
}

describe("headless agent cancellation", () => {
	for (const [tool, command] of [["crush", "crush"], ["claude-code", "claude"]] as const) {
		test(`${tool} aborts its streaming process and discards post-abort output`, async () => {
			installFakeAgent(command);
			const controller = new AbortController();
			let resolveFirstToken!: () => void;
			const firstToken = new Promise<void>((resolve) => {
				resolveFirstToken = resolve;
			});
			const running = stream(tool, controller.signal, resolveFirstToken);
			await firstToken;
			controller.abort();
			const { tokens, result } = await running;

			expect(result.success).toBe(false);
			expect(result.content).toBeUndefined();
			expect(tokens.join("")).toContain("Part one before abort.");
			expect(tokens.join("")).not.toContain("Part two after abort.");
		});
	}

	for (const [tool, command] of [
		["crush", "crush"],
		["claude-code", "claude"],
		["opencode", "opencode"],
	] as const) {
		test(`${tool} aborts a non-streaming process without returning partial output`, async () => {
			installFakeAgent(command);
			const controller = new AbortController();
			const running = createAICliProvider(tool).execute({
				prompt: "SLOW_REPLY",
				timeout: 15_000,
				signal: controller.signal,
			});
			await Bun.sleep(30);
			controller.abort();
			const result = await running;

			expect(result.success).toBe(false);
			expect(result.content).toBeUndefined();
		});
	}
});
