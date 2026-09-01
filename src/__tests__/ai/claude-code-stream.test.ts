/**
 * F5 provider integration — Claude Code streaming uses the incremental
 * extractor: a tool call split across stream writes is reported exactly once
 * (the old whole-buffer re-extract dropped splits and re-reported dupes), and
 * onComplete carries every call of the run.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAICliProvider } from "../../integrations/ai-cli";
import type { AICliToolCall } from "../../integrations/ai-cli/types";

let restoreEnv: (() => void) | null = null;

function installFakeClaude(script: string): void {
	const binDir = mkdtempSync(join(tmpdir(), "fake-claude-"));
	const bin = join(binDir, "claude");
	writeFileSync(bin, script);
	chmodSync(bin, 0o755);
	const fakeHome = mkdtempSync(join(tmpdir(), "fake-claude-home-"));
	const oldPath = process.env.PATH;
	const oldHome = process.env.HOME;
	process.env.PATH = `${binDir}:${oldPath ?? ""}`;
	process.env.HOME = fakeHome;
	restoreEnv = () => {
		process.env.PATH = oldPath;
		process.env.HOME = oldHome;
		rmSync(binDir, { recursive: true, force: true });
		rmSync(fakeHome, { recursive: true, force: true });
	};
}

afterEach(() => {
	restoreEnv?.();
	restoreEnv = null;
});

function streamClaude(
	prompt: string,
	opts: { timeout?: number; signal?: AbortSignal; cwd?: string } = {},
): Promise<{
	calls: AICliToolCall[];
	content: string;
	toolCalls: AICliToolCall[] | undefined;
	success: boolean;
	terminals: string[];
}> {
	return new Promise((resolve, reject) => {
		const calls: AICliToolCall[] = [];
		const terminals: string[] = [];
		void createAICliProvider("claude-code")
			.streamExecute(
				{
					prompt,
					context: undefined,
					continueSession: false,
					timeout: opts.timeout ?? 15000,
					signal: opts.signal,
					cwd: opts.cwd,
				},
				{
					onToken: () => {},
					onToolCall: (tc) => calls.push(tc),
					onComplete: (r) => {
						terminals.push("complete");
						resolve({
							calls,
							content: r.content ?? "",
							toolCalls: r.toolCalls,
							success: r.success,
							terminals,
						});
					},
					onError: (e) => {
						terminals.push(`error:${e.message}`);
						resolve({
							calls,
							content: "",
							toolCalls: undefined,
							success: false,
							terminals,
						});
					},
				},
			)
			.catch(reject);
	});
}

const FAKE_BASE = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then
  echo "claude v1.0.0"
  exit 0
fi
`;

describe("Claude Code streaming tool-call extraction", () => {
	test("a call split across stream writes is reported exactly once, fully parsed", async () => {
		installFakeClaude(
			FAKE_BASE +
				`printf '{"tool_use": {"id":"tc1","name":"read",'
sleep 0.05
printf '"input":{"path":"a.dat"}}} done'
sleep 0.05
echo ""
exit 0
`,
		);
		const { calls, toolCalls, success } = await streamClaude("analyze a.dat");
		expect(success).toBe(true);
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({ id: "tc1", name: "read", parameters: { path: "a.dat" } });
		// onComplete carries the same call (deduped, not duplicated).
		expect(toolCalls).toHaveLength(1);
		expect(toolCalls![0].id).toBe("tc1");
	});

	test("a marker split mid-stream is still extracted", async () => {
		installFakeClaude(
			FAKE_BASE +
				`printf 'prose {"tool_'
sleep 0.05
printf 'use": {"id":"tc2","name":"edit","input":{"path":"b.dat"}}} done'
sleep 0.05
echo ""
exit 0
`,
		);
		const { calls } = await streamClaude("edit b.dat");
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({ id: "tc2", name: "edit", parameters: { path: "b.dat" } });
	});

	test("repeated overlapping output never re-reports a call", async () => {
		installFakeClaude(
			FAKE_BASE +
				`printf '{"tool_use": {"id":"tc3","name":"read","input":{}}}'
sleep 0.05
printf '{"tool_use": {"id":"tc3","name":"read","input":{}}}'
echo ""
exit 0
`,
		);
		const { calls, toolCalls } = await streamClaude("dup");
		expect(calls).toHaveLength(1);
		expect(toolCalls).toHaveLength(1);
	});

	test("timeout emits EXACTLY ONE terminal callback; the later close is silent", async () => {
		// The fake hangs (0.6s) past the 100ms timeout, so the timeout fires
		// first and the close arrives later — the close must not emit a second
		// onError/onComplete.
		installFakeClaude(FAKE_BASE + `sleep 0.6\necho "late reply"\nexit 0\n`);
		const { terminals, success } = await streamClaude("hang past timeout", { timeout: 100 });
		expect(terminals).toHaveLength(1);
		expect(terminals[0]).toBe("error:Command timed out");
		expect(success).toBe(false);
	}, 5000);

	test("abort racing the timeout still emits exactly one terminal callback", async () => {
		installFakeClaude(FAKE_BASE + `sleep 0.5\nexit 0\n`);
		const controller = new AbortController();
		const pending = streamClaude("abort + timeout", { timeout: 120, signal: controller.signal });
		await Bun.sleep(60);
		controller.abort();
		const { terminals } = await pending;
		expect(terminals).toHaveLength(1);
		// Either the timeout or the abort wins — but never both.
		expect(terminals[0]).toMatch(/^error:(?:Command timed out|(?:This|The) operation was aborted\.?)$/i);
	}, 5000);

	test("a spawn error emits exactly one terminal callback (no close echo)", async () => {
		// A cwd that cannot exist forces spawn ENOENT deterministically,
		// regardless of whether a real `claude` is on PATH.
		const { terminals, success } = await streamClaude("no binary", { cwd: "/nonexistent-dir-xyz" });
		expect(terminals).toHaveLength(1);
		expect(terminals[0]).toContain("error:");
		expect(success).toBe(false);
	}, 5000);
});
