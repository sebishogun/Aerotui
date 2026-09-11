/**
 * F10 — non-streaming execute() must drain stdout AND stderr concurrently from
 * spawn (awaiting `exited` first deadlocks the moment a child emits more than
 * the ~64KB pipe buffer), keep bounded timeout/abort with process-TREE
 * termination and exact-once semantics, and cap diagnostic stderr without
 * truncating valid stdout. streamExecute is untouched.
 *
 * Fixtures are harmless bash children on PATH: multi-megabyte stdout/stderr
 * floods before exit, silent and noisy failures, and a stalled tree whose
 * grandchild's TERM trap writes a kill-marker file.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAICliProvider } from "../../integrations/ai-cli";
import type { AICliTool } from "../../integrations/ai-cli/types";
import {
	MAX_STDERR_DIAGNOSTIC_BYTES,
	runAgentCommand,
} from "../../integrations/ai-cli/run-agent";

let restoreEnv: (() => void) | null = null;

/** Install a fake agent binary for `command` whose non-`--version` runs run `body`. */
function installFakeAgent(command: string, body: string): void {
	const binDir = mkdtempSync(join(tmpdir(), `fake-${command}-`));
	const bin = join(binDir, command);
	writeFileSync(
		bin,
		`#!/usr/bin/env bash\nif [ "$1" = "--version" ]; then echo "fake-agent v9.9.9"; exit 0; fi\n${body}\n`,
	);
	chmodSync(bin, 0o755);
	const fakeHome = mkdtempSync(join(tmpdir(), `fake-${command}-home-`));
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
	delete process.env.AEROTUI_TEST_KILLED;
});

/** A stalled tree: a grandchild (same process group) holds the pipes and its
 *  TERM trap writes the kill marker — only a GROUP kill reaches it. */
function stalledTreeBody(killedFile: string, readyFile?: string): string {
	return `(
  trap 'touch "${killedFile}"' TERM
  ${readyFile ? `touch "${readyFile}"` : ""}
  sleep 30
) &
wait
`;
}

async function waitForMarker(path: string): Promise<void> {
	const deadline = performance.now() + 3000;
	while (!await Bun.file(path).exists()) {
		if (performance.now() >= deadline) throw new Error(`Agent fixture did not publish ${path}`);
		await Bun.sleep(10);
	}
}

const TOOLS: Array<[AICliTool, string]> = [
	["opencode", "opencode"],
	["claude-code", "claude"],
	["crush", "crush"],
];

describe("execute() drains stdout and stderr concurrently", () => {
	for (const [tool, command] of TOOLS) {
		test(`${tool} returns multi-MB stdout intact when the child floods both pipes before exiting`, async () => {
			installFakeAgent(
				command,
				`head -c 2097152 /dev/zero | tr '\\0' 'A'
echo "STDOUT_END_MARKER"
head -c 1048576 /dev/zero | tr '\\0' 'B' >&2
exit 0`,
			);
			const result = await createAICliProvider(tool).execute({ prompt: "flood", timeout: 15000 });
			expect(result.success).toBe(true);
			// The pipe deadlock would hang the child forever; reaching the tail
			// marker proves the full stdout was drained, untruncated.
			expect(result.content?.endsWith("STDOUT_END_MARKER")).toBe(true);
			expect(result.content!.length).toBeGreaterThan(2_000_000);
		}, 20000);

		test(`${tool} caps the diagnostic stderr on failure without losing the leading detail`, async () => {
			installFakeAgent(command, `head -c 1048576 /dev/zero | tr '\\0' 'E' >&2\nexit 1`);
			const result = await createAICliProvider(tool).execute({ prompt: "fail", timeout: 15000 });
			expect(result.success).toBe(false);
			expect(result.content).toBeUndefined();
			expect(result.error?.startsWith("EEEE")).toBe(true);
			expect(result.error!.length).toBeLessThanOrEqual(MAX_STDERR_DIAGNOSTIC_BYTES);
			expect(result.error!.length).toBeGreaterThan(1000);
		}, 20000);

		test(`${tool} reports the exit code when the failure has no stderr`, async () => {
			installFakeAgent(command, `echo "no diagnostics here"\nexit 7`);
			const result = await createAICliProvider(tool).execute({ prompt: "fail silent", timeout: 15000 });
			expect(result.success).toBe(false);
			expect(result.error).toContain("exited with code 7");
		}, 20000);

		test(`${tool} timeout terminates the stalled process TREE and reports 'Command timed out'`, async () => {
			const killed = join(tmpdir(), `killed-${command}-${Date.now()}`);
			process.env.AEROTUI_TEST_KILLED = killed;
			installFakeAgent(command, stalledTreeBody(killed));
			const t0 = performance.now();
			const result = await createAICliProvider(tool).execute({ prompt: "stall", timeout: 150 });
			expect(performance.now() - t0).toBeLessThan(5000);
			expect(result.success).toBe(false);
			expect(result.error).toBe("Command timed out");
			expect(result.content).toBeUndefined();
			await Bun.sleep(200);
			expect(existsSync(killed)).toBe(true);
		}, 15000);

		test(`${tool} abort terminates the stalled process TREE and reports 'Command aborted'`, async () => {
			const killed = join(tmpdir(), `killed-${command}-${Date.now()}`);
			const ready = `${killed}.ready`;
			process.env.AEROTUI_TEST_KILLED = killed;
			installFakeAgent(command, stalledTreeBody(killed, ready));
			const controller = new AbortController();
			const pending = createAICliProvider(tool).execute({
				prompt: "stall",
				timeout: 15000,
				signal: controller.signal,
			});
			try {
				// Exercise an established tree, even when process startup is slow.
				await waitForMarker(ready);
				controller.abort();
				const result = await pending;
				expect(result.success).toBe(false);
				expect(result.error).toBe("Command aborted");
				expect(result.content).toBeUndefined();
				await waitForMarker(killed);
			} finally {
				controller.abort();
				await pending.catch(() => {});
				await Promise.all([rm(ready, { force: true }), rm(killed, { force: true })]);
			}
		}, 15000);

		test(`${tool} output past the stdout limit terminates the tree and reports a limit error`, async () => {
			// 8MiB A + 8MiB B + 8MiB C floods past the 16MiB cap; the grandchild's
			// TERM trap marks the tree kill. Current code (no cap) would run the
			// full 24MiB, hit the 15s timeout, and report "Command timed out".
			const killed = join(tmpdir(), `killed-flood-${command}-${Date.now()}`);
			installFakeAgent(
				command,
				`(
  trap 'touch "${killed}"' TERM
  head -c 8388608 /dev/zero | tr '\\0' 'A'
  head -c 8388608 /dev/zero | tr '\\0' 'B'
  head -c 8388608 /dev/zero | tr '\\0' 'C'
  sleep 30
) &
wait
`,
			);
			const t0 = performance.now();
			const result = await createAICliProvider(tool).execute({ prompt: "flood", timeout: 15000 });
			expect(performance.now() - t0).toBeLessThan(8000);
			expect(result.success).toBe(false);
			expect(result.content).toBeUndefined();
			expect(result.error).toMatch(/output.*limit|limit.*output/i);
			await Bun.sleep(200);
			expect(existsSync(killed)).toBe(true);
		}, 30000);
	}

	test("a spawn failure (missing cwd) is reported as an error, not a hang", async () => {
		const result = await createAICliProvider("opencode").execute({
			prompt: "x",
			cwd: "/nonexistent-dir-xyz",
			timeout: 15000,
		});
		expect(result.success).toBe(false);
		expect(result.error).toBeTruthy();
	}, 20000);
});

describe("runAgentCommand stdout bound", () => {
	test("a flooder past the limit is tree-terminated and returns bounded head/tail diagnostics", async () => {
		const killed = join(tmpdir(), `killed-flood-${Date.now()}`);
		const binDir = mkdtempSync(join(tmpdir(), "fake-flooder-"));
		const bin = join(binDir, "flooder");
		writeFileSync(
			bin,
			`#!/usr/bin/env bash
trap 'touch "${killed}"' TERM
head -c 8388608 /dev/zero | tr '\\0' 'A'
head -c 8388608 /dev/zero | tr '\\0' 'B'
head -c 8388608 /dev/zero | tr '\\0' 'C'
sleep 30
`,
		);
		chmodSync(bin, 0o755);
		try {
			const t0 = performance.now();
			const result = await runAgentCommand({ command: bin, args: [], timeout: 15000 });
			expect(performance.now() - t0).toBeLessThan(8000);
			expect(result.success).toBe(false);
			expect(result.error).toMatch(/output.*limit|limit.*output/i);
			// Retention bounded: the returned fragment is ≪ the 16MiB cap, keeps
			// the head (A's) and tail (B's) of the consumed output, and never
			// reaches the C region.
			expect(result.stdout.length).toBeLessThan(16 * 1024);
			expect(result.stdout).toContain("[output truncated]");
			expect(result.stdout).toContain("AAAA");
			expect(result.stdout).toContain("BBBB");
			expect(result.stdout).not.toContain("CCCC");
			await Bun.sleep(200);
			expect(existsSync(killed)).toBe(true);
		} finally {
			rmSync(binDir, { recursive: true, force: true });
		}
	}, 30000);
});
