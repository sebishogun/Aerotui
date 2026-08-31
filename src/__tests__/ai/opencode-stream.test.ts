/**
 * Headless regression net for "the model did not display":
 *
 * The opencode CLI provider's streaming contract — tokens arrive via onToken,
 * onComplete carries the FULL streamed content (so the pushed chat message
 * matches what was shown while streaming), and failures surface via onError.
 *
 * A deterministic fake `opencode` binary (fixture style, like fake-xfoil.sh)
 * replaces the real CLI via PATH; HOME/AEROTUI_HOME are redirected to temp
 * dirs so the provider's system-wide MCP setup writes nowhere real.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAICliProvider } from "../../integrations/ai-cli";
import { checkOpenCode } from "../../integrations/ai-cli/checker";
import type {
	AICliExecuteOptions,
	AICliStreamCallbacks,
} from "../../integrations/ai-cli/types";

const FAKE_OPENDOCE_SCRIPT = `#!/usr/bin/env bash
# Deterministic fake opencode for provider streaming tests (see fake-xfoil.sh).
if [ "$1" = "--version" ]; then
  echo "opencode v9.9.9"
  exit 0
fi
case "$*" in
  *FAIL_NOW*)
    echo "build failing" >&2
    exit 1
    ;;
  *EMPTY_REPLY*)
    exit 0
    ;;
  *SLOW_REPLY*)
    echo "Part one before abort."
    sleep 0.2
    echo "Part two after abort."
    exit 0
    ;;
  *)
    printf ">> reasoning about the airfoil...\n⠋ working...\r⠙ working...\rdone\r" >&2
    sleep 0.01
    echo "Part one of the answer."
    sleep 0.01
    echo "Part two of the answer."
    sleep 0.01
    echo "The answer is 42."
    exit 0
    ;;
esac
`;

let restoreEnv: (() => void) | null = null;

function installFakeOpenCode(): string {
	const binDir = mkdtempSync(join(tmpdir(), "fake-opencode-"));
	const bin = join(binDir, "opencode");
	writeFileSync(bin, FAKE_OPENDOCE_SCRIPT);
	chmodSync(bin, 0o755);
	const fakeHome = mkdtempSync(join(tmpdir(), "fake-opencode-home-"));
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
	return bin;
}

afterEach(() => {
	restoreEnv?.();
	restoreEnv = null;
});

function stream(
	prompt: string,
	options: Partial<AICliExecuteOptions> = {},
	onFirstToken?: () => void,
): Promise<{
	signal?: AbortSignal;
	tokens: string[];
	thinking: string[];
	result: {
		success: boolean;
		content?: string;
		error?: string;
	};
}> {
	const tokens: string[] = [];
	const thinking: string[] = [];
	let firstTokenSeen = false;
	return new Promise((resolve) => {
		const { signal, ...rest } = options;
		const callbacks: AICliStreamCallbacks = {
			onToken: (t) => {
				tokens.push(t);
				if (!firstTokenSeen) {
					firstTokenSeen = true;
					onFirstToken?.();
				}
			},
			onThinking: (t) => thinking.push(t),
			onComplete: (result) =>
				resolve({ tokens, thinking, result: { success: result.success, content: result.content } }),
			onError: (error) =>
				resolve({ tokens, thinking, result: { success: false, error: error.message } }),
		};
		void createAICliProvider("opencode")
			.streamExecute(
				{
					prompt,
					context: undefined,
					continueSession: false,
					timeout: 15000,
					...rest,
					signal,
				} as AICliExecuteOptions,
				callbacks,
			)
			.catch((err) =>
				resolve({ tokens, thinking, result: { success: false, error: String(err) } }),
			);
	});
}

describe("opencode provider streaming (fake CLI)", () => {
	test("detection uses the current PATH instead of Bun's startup environment", async () => {
		const fakeOpenCode = installFakeOpenCode();
		const status = await checkOpenCode();
		expect(status.installed).toBe(true);
		expect(status.path).toBe(fakeOpenCode);
		expect(status.version).toBe("9.9.9");
	});

	test("onComplete content is exactly the streamed tokens — nothing lost", async () => {
		installFakeOpenCode();
		const { tokens, result } = await stream("Tell me the answer");
		expect(result.success).toBe(true);
		const streamed = tokens.join("");
		expect(streamed).toContain("Part one of the answer.");
		expect(streamed).toContain("The answer is 42.");
		// The pushed chat message uses result.content — it must equal what the
		// streaming bubble showed, or the reply "disappears" on completion.
		expect(result.content).toBe(streamed);
	});

	test("non-zero exit surfaces onError with the exit code", async () => {
		installFakeOpenCode();
		const { result } = await stream("FAIL_NOW please");
		expect(result.success).toBe(false);
		expect(result.error).toContain("1");
	});

	test("empty reply completes successfully with empty content (no phantom error)", async () => {
		installFakeOpenCode();
		const { tokens, result } = await stream("EMPTY_REPLY");
		expect(result.success).toBe(true);
		expect(result.content).toBe("");
		expect(tokens.join("")).toBe("");
	});

	test("stderr status lines surface via onThinking (the thinking toggle's source)", async () => {
		installFakeOpenCode();
		const { thinking, result } = await stream("Tell me the answer");
		expect(result.success).toBe(true);
		// The agent's reasoning/status text must reach the thinking callback so
		// the chat's :set thinking toggle has something to render.
		expect(thinking.join("")).toContain("reasoning about the airfoil");
	});

	test("thinking excludes control chars and spinner redraws (\\r fragments)", async () => {
		installFakeOpenCode();
		const { thinking, result } = await stream("Tell me the answer");
		expect(result.success).toBe(true);
		const joined = thinking.join("");
		// \r-terminated spinner redraws are dropped (no complete line)
		expect(joined).not.toContain("working...");
		expect(joined).not.toContain("\r");
		// complete status lines survive
		expect(joined).toContain("reasoning about the airfoil");
	});

	test("abort kills the streaming process and prevents completion", async () => {
		installFakeOpenCode();
		const controller = new AbortController();
		let resolveFirstToken!: () => void;
		const firstToken = new Promise<void>((resolve) => {
			resolveFirstToken = resolve;
		});
		const running = stream("SLOW_REPLY", { signal: controller.signal }, resolveFirstToken);
		await firstToken;
		controller.abort();
		const { tokens, result } = await running;

		expect(result.success).toBe(false);
		expect(result.content).toBeUndefined();
		expect(tokens.join("")).toContain("Part one before abort.");
		expect(tokens.join("")).not.toContain("Part two after abort.");
	});
});
