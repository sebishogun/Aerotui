import { expect, test } from "bun:test";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import { type JSONRPCMessage, LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_RETRY_STRATEGY } from "../../core/types";

const root = resolve(import.meta.dir, "../../..");
const requestId = "held-xfoil-request";
const reason = "fixture MCP client cancelled XFOIL request";
const cases = [
	{
		label: "CSEQ", name: "generate_cl_polar", command: "CSEQ 0.2 0.4 0.2",
		outcomes: ["cancel", "channel-preparation"],
		input: { airfoil: "NACA 0012", Re: 1e6, cl_start: 0.2, cl_end: 0.4, cl_step: 0.2 },
	},
	{
		label: "XFOIL alpha", name: "generate_polar", command: "ALFA 5",
		outcomes: ["cancel", "channel-preparation"],
		input: { airfoil: "NACA 0012", Re: 1e6, engine: "xfoil", alphas: [5, 6], output_format: "json" },
	},
	{
		label: "XFOIL point", name: "analyze_airfoil", command: "ALFA 5",
		outcomes: ["cancel", "fallback", "channel-preparation"],
		input: { airfoil: "NACA 0012", Re: 1e6, engine: "xfoil", alpha: 5, fallback: true, output_format: "json" },
	},
	{
		label: "XFOIL batch", name: "batch_analyze", command: "ALFA 5",
		outcomes: ["cancel", "channel-preparation"],
		input: { airfoil: "NACA 0012", Re_list: [1e6, 2e6], engine: "xfoil", alpha_range: { start: 5, end: 6, step: 1 } },
	},
] as const;

const scenarios = cases.flatMap(scenario =>
	[false, true].flatMap(lazy => scenario.outcomes.map(mode => ({ scenario, lazy, mode }))),
);
for (const { lazy, mode, scenario } of scenarios) {
	const cancel = mode === "cancel";
	const observeBatch = cancel && scenario.name === "batch_analyze";
	const expected = cancel ? "settles on cancellation without retry, fallback, or reply"
		: mode === "channel-preparation" ? "reports a retained channel preparation failure without recovery"
		: "retries and falls back without cancellation";
	test(`MCP ${lazy ? "lazy" : "eager"} ${scenario.label} ${expected}`, async () => {
		const directory = await mkdtemp(join(tmpdir(), "aerotui-xfoil-mcp-"));
		try {
			const home = join(directory, "home"), tmp = join(directory, "tmp");
			await Promise.all([mkdir(home), mkdir(tmp)]);
			const entered = Promise.withResolvers<unknown>(), settled = Promise.withResolvers<unknown>();
			const batchHandler = Promise.withResolvers<{ wrapperSettled: boolean }>();
			let released: unknown;
			let wrapperSettled = false;
			let batchHandlerSettled = false;
			const child = Bun.spawn([
				process.execPath, "--config=/dev/null", "run", "--preload",
				join(root, "src/__tests__/fixtures/xfoil/mcp-polar-transport.ts"),
				join(root, "src/mcp/server.ts"),
			], {
				cwd: directory,
				env: {
					HOME: home, TMPDIR: tmp, AEROTUI_HOME: home,
					AEROTUI_MCP_LAZY: String(lazy), NODE_ENV: "test",
					XFOIL_FIXTURE_UNCONVERGED: scenario.name === "analyze_airfoil" ? "1" : "0",
					XFOIL_FIXTURE_CHANNEL_PREPARATION_FAILURE: mode === "channel-preparation" ? "1" : "0",
					XFOIL_FIXTURE_OBSERVE_BATCH: observeBatch ? "1" : "0",
				},
				stdin: "pipe", stdout: "pipe", stderr: "pipe",
				ipc(message: unknown) {
					if (!message || typeof message !== "object" || !("event" in message)) return;
					if (message.event === "entered") entered.resolve(message);
					else if (message.event === "released") released = message;
					else if (message.event === "settled") {
						wrapperSettled = true;
						settled.resolve(message);
					} else if (message.event === "batch-handler-settled") {
						batchHandlerSettled = true;
						batchHandler.resolve({ wrapperSettled });
					}
				},
			});
			const replies: JSONRPCMessage[] = [];
			const waiting = new Map<string, (message: JSONRPCMessage) => void>();
			const stderr = new Response(child.stderr).text();
			const drained = (async () => {
				const buffer = new ReadBuffer();
				for await (const chunk of child.stdout) {
					buffer.append(Buffer.from(chunk));
					for (let message; (message = buffer.readMessage()) !== null;) {
						replies.push(message);
						if ("id" in message && typeof message.id === "string") waiting.get(message.id)?.(message);
					}
				}
			})();
			void drained.catch(() => {}); // Also awaited in teardown.
			const deadline = setTimeout(() => child.kill("SIGKILL"), 4000);
			const send = (message: JSONRPCMessage): void => {
				child.stdin.write(serializeMessage(message));
				child.stdin.flush();
			};
			const beforeExit = <T>(promise: Promise<T>, label: string): Promise<T> =>
				Promise.race([promise, child.exited.then(async code => {
					throw new Error(`MCP exited ${code} before ${label}: ${await stderr}`);
				})]);
			async function reply(id: string, method: string, params?: Record<string, unknown>) {
				const pending = Promise.withResolvers<JSONRPCMessage>();
				waiting.set(id, pending.resolve);
				try {
					send({ jsonrpc: "2.0", id, method, params });
					return await beforeExit(pending.promise, id);
				} finally {
					waiting.delete(id);
				}
			}
			try {
				expect(await reply("init", "initialize", {
					protocolVersion: LATEST_PROTOCOL_VERSION,
					capabilities: {},
					clientInfo: { name: "xfoil-cancel-fixture", version: "1" },
				})).toMatchObject({ id: "init", result: { protocolVersion: LATEST_PROTOCOL_VERSION } });
				send({ jsonrpc: "2.0", method: "notifications/initialized" });
				const toolReply = Promise.withResolvers<JSONRPCMessage>();
				if (!cancel) waiting.set(requestId, toolReply.resolve);
				send({
					jsonrpc: "2.0", id: requestId, method: "tools/call",
					params: lazy
						? { name: "execute_tool", arguments: { tool_name: scenario.name, arguments: scenario.input } }
						: { name: scenario.name, arguments: scenario.input },
				});
				expect(await beforeExit(entered.promise, "XFOIL entry")).toEqual({
					event: "entered", command: scenario.command, reynoldsCommand: "VISC 1000000",
				});
				if (cancel) {
					send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId, reason } });
					// Same-stream ping fences notification dispatch before the fake worker settles.
					expect(await reply("after-cancel", "ping")).toMatchObject({ id: "after-cancel", result: {} });
					expect(wrapperSettled).toBe(false);
					if (observeBatch) expect(batchHandlerSettled).toBe(false);
					expect(replies.some(message => "id" in message && message.id === requestId)).toBe(false);
				} else if (mode === "channel-preparation") {
					expect(await reply("while-held", "ping")).toMatchObject({ id: "while-held", result: {} });
					expect(wrapperSettled).toBe(false);
					expect(replies.some(message => "id" in message && message.id === requestId)).toBe(false);
				}
				child.send("release");
				const outcome = await beforeExit(settled.promise, "XFOIL settlement");
				if (observeBatch) {
					expect(await beforeExit(batchHandler.promise, "batch handler settlement")).toEqual({ wrapperSettled: true });
				}
				if (!cancel) await beforeExit(toolReply.promise, "tool reply");
				expect(await reply("after-settlement", "ping")).toMatchObject({ id: "after-settlement", result: {} });
				child.stdin.end();
				child.disconnect();
				expect(await child.exited).toBe(0);
				await drained;
				const attempts = (await readFile(join(directory, "xfoil-attempts.jsonl"), "utf8"))
					.trimEnd().split("\n").map(line => JSON.parse(line));
				const toolReplies = replies.filter(message => "id" in message && message.id === requestId);
				if (mode === "channel-preparation") {
					expect({ released, outcome, attempts, toolReplies }).toEqual({
						released: { event: "released", aborted: false, reason: null, workspacePresent: true },
						outcome: {
							event: "settled", status: "rejected", exactReason: false,
							exactPreparationFailure: true, workspacePresent: false,
						},
						attempts: [scenario.command],
						toolReplies: [{
							jsonrpc: "2.0", id: requestId,
							result: {
								isError: true,
								content: [{
									type: "text",
									text: "Error: SupervisorChannelPreparationError: Supervisor channel preparation retained resources",
								}],
							},
						}],
					});
					return;
				}
				if (mode === "fallback") {
					expect(outcome).toEqual({ event: "settled", status: "fulfilled", workspacePresent: false });
					expect(attempts).toEqual([
						...Array.from({ length: DEFAULT_RETRY_STRATEGY.maxRetries + 1 }, () => scenario.command),
						"fallback",
					]);
					expect(toolReplies).toEqual([expect.objectContaining({
						result: { content: [{ type: "text", text: expect.stringContaining('"engine": "analytical"') }] },
					})]);
					return;
				}
				expect({
					released,
					outcome,
					attempts,
					toolReplies,
				}).toEqual({
					released: { event: "released", aborted: true, reason, workspacePresent: true },
					outcome: { event: "settled", status: "rejected", exactReason: true, workspacePresent: false },
					attempts: [scenario.command],
					toolReplies: [],
				});
			} finally {
				clearTimeout(deadline);
				if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
				await child.exited;
				await Promise.all([drained, stderr]);
			}
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}, 6500);
}
