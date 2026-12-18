import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatMessage } from "../../ai/client";
import { AnthropicProvider } from "../../ai/providers/anthropic";
import { OpenAICompatibleProvider } from "../../ai/providers/openai-compat";
import type {
	ChatToolCall,
	ChatToolExecutionResult,
	ChatToolRuntime,
	ToolApprovalDecision,
	ToolApprovalPolicy,
	ToolSafetyTier,
} from "../../ai/tools";
import {
	formatToolPolicyLabel,
	parseLlmSlashCommand,
	parseToolPolicyArg,
} from "../../chat/llm-commands";
import {
	CHAT_TOOL_DEFINITIONS,
	executeChatTool,
	formatToolCallPreview,
	formatToolProvenanceLines,
	getChatToolDefinition,
	shouldAutoApprove,
} from "../../chat/tool-runtime";

const servers: Array<ReturnType<typeof Bun.serve>> = [];
const tempDirs: string[] = [];

function startServer(
	fetchHandler: (req: Request) => Response | Promise<Response>,
): { url: string; server: ReturnType<typeof Bun.serve> } {
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: fetchHandler,
	});
	servers.push(server);
	return { url: `http://127.0.0.1:${server.port}`, server };
}

function userMsg(content: string): ChatMessage {
	return { role: "user", content, timestamp: new Date("2026-01-01T00:00:00Z") };
}

function sseResponse(lines: string[]): Response {
	const body = `${lines.join("\n")}\n`;
	return new Response(body, {
		status: 200,
		headers: { "Content-Type": "text/event-stream" },
	});
}

afterEach(() => {
	while (servers.length > 0) {
		servers.pop()?.stop(true);
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("tool approval policy and formatting", () => {
	test("shouldAutoApprove enforces the full policy x safety-tier matrix", () => {
		const expected: Record<ToolApprovalPolicy, Record<ToolSafetyTier, boolean>> = {
			ask: { "read-only": false, compute: false, mutating: false },
			"auto-read": { "read-only": true, compute: true, mutating: false },
			off: { "read-only": false, compute: false, mutating: false },
		};
		for (const policy of ["ask", "auto-read", "off"] as const) {
			for (const tier of ["read-only", "compute", "mutating"] as const) {
				expect(shouldAutoApprove(policy, tier)).toBe(expected[policy][tier]);
			}
		}
	});

	test("formatToolCallPreview formats and bounds long arguments cleanly", () => {
		const preview = formatToolCallPreview(
			{
				id: "c1",
				name: "analyze_airfoil",
				arguments: { airfoil: "NACA 2412", alpha: 4, Re: 1_000_000 },
			},
			120,
		);
		expect(preview).toBe('analyze_airfoil(airfoil="NACA 2412", alpha=4, Re=1000000)');
		const clipped = formatToolCallPreview(
			{
				id: "c2",
				name: "generate_polar",
				arguments: { airfoil: "NACA 2412", notes: "a".repeat(200) },
			},
			40,
		);
		expect(clipped.length).toBe(40);
		expect(clipped.endsWith("…")).toBe(true);
	});

	test("formatToolProvenanceLines renders distinct glyphs for ok, denied, and error", () => {
		const md = formatToolProvenanceLines([
			{ callId: "1", name: "analyze_airfoil", ok: true, summary: "CL=0.68", output: "{}" },
			{ callId: "2", name: "vault_save_polar", ok: false, denied: true, summary: "Denied by user", output: "{}" },
			{ callId: "3", name: "generate_polar", ok: false, summary: "Unknown airfoil", output: "{}" },
		]);
		expect(md).toContain("> ⚙ `analyze_airfoil` — CL=0.68");
		expect(md).toContain("> ⊘ `vault_save_polar` — Denied by user");
		expect(md).toContain("> ✗ `generate_polar` — Unknown airfoil");
	});

	test("/tools slash command parsing and policy labels", () => {
		expect(parseLlmSlashCommand("/tools")).toEqual({ name: "/tools", arg: "" });
		expect(parseLlmSlashCommand("/tools auto")).toEqual({ name: "/tools", arg: "auto" });
		expect(parseToolPolicyArg("ask")).toBe("ask");
		expect(parseToolPolicyArg("auto")).toBe("auto-read");
		expect(parseToolPolicyArg("auto-read")).toBe("auto-read");
		expect(parseToolPolicyArg("off")).toBe("off");
		expect(parseToolPolicyArg("invalid")).toBeNull();
		expect(formatToolPolicyLabel("auto-read")).toContain("confirm vault writes");
	});

	test("built-in tool definitions tag mutating vault writes explicitly", () => {
		expect(CHAT_TOOL_DEFINITIONS.length).toBe(10);
		expect(getChatToolDefinition("list_airfoils")?.tier).toBe("read-only");
		expect(getChatToolDefinition("vault_list_polars")?.tier).toBe("read-only");
		expect(getChatToolDefinition("analyze_airfoil")?.tier).toBe("compute");
		expect(getChatToolDefinition("generate_polar")?.tier).toBe("compute");
		expect(getChatToolDefinition("compare_airfoils")?.tier).toBe("compute");
		expect(getChatToolDefinition("screen_airfoils")?.tier).toBe("compute");
		expect(getChatToolDefinition("analyze_wing_llt")?.tier).toBe("compute");
		expect(getChatToolDefinition("analyze_mission_performance")?.tier).toBe("compute");
		expect(getChatToolDefinition("analyze_longitudinal_stability")?.tier).toBe("compute");
		expect(getChatToolDefinition("vault_save_polar")?.tier).toBe("mutating");
	});
});

describe("in-process executeChatTool", () => {
	test("analyze_airfoil returns finite aerodynamic coefficients", async () => {
		const res = await executeChatTool({
			id: "call_1",
			name: "analyze_airfoil",
			arguments: { airfoil: "NACA 2412", alpha: 4, Re: 1_000_000 },
		});
		expect(res.ok).toBe(true);
		const parsed = JSON.parse(res.output) as { airfoil: string; CL: number; CD: number; LD: number };
		expect(parsed.airfoil).toContain("2412");
		expect(parsed.CL).toBeGreaterThan(0.2);
		expect(parsed.CD).toBeGreaterThan(0);
		expect(parsed.LD).toBeGreaterThan(10);
	});

	test("generate_polar computes sweep and enforces point bound", async () => {
		const res = await executeChatTool({
			id: "call_2",
			name: "generate_polar",
			arguments: {
				airfoil: "NACA 2412",
				alpha_start: -2,
				alpha_end: 8,
				alpha_step: 2,
				Re: 500_000,
			},
		});
		expect(res.ok).toBe(true);
		const parsed = JSON.parse(res.output) as {
			pointCount: number;
			characteristics: { CL_max: number; LD_max: number } | null;
		};
		expect(parsed.pointCount).toBe(6);
		expect(parsed.characteristics).not.toBeNull();
		expect(parsed.characteristics!.CL_max).toBeGreaterThan(0.5);

		const rejected = await executeChatTool({
			id: "call_big",
			name: "generate_polar",
			arguments: {
				airfoil: "NACA 2412",
				alpha_start: -20,
				alpha_end: 20,
				alpha_step: 0.1,
			},
		});
		expect(rejected.ok).toBe(false);
		expect(rejected.summary).toContain("maximum allowed");
	});

	test("compare_airfoils compares 2 airfoils and rejects invalid counts", async () => {
		const res = await executeChatTool({
			id: "call_cmp",
			name: "compare_airfoils",
			arguments: {
				airfoils: ["NACA 2412", "NACA 0012"],
				alpha_start: 0,
				alpha_end: 8,
				alpha_step: 2,
				Re: 1_000_000,
			},
		});
		expect(res.ok).toBe(true);
		const parsed = JSON.parse(res.output) as { comparisons: Array<{ airfoil: string; LD_max: number }> };
		expect(parsed.comparisons.length).toBe(2);
		expect(parsed.comparisons[0].LD_max).toBeGreaterThan(0);

		const bad = await executeChatTool({
			id: "call_cmp_bad",
			name: "compare_airfoils",
			arguments: { airfoils: ["NACA 2412"] },
		});
		expect(bad.ok).toBe(false);
	});

	test("list_airfoils searches the built-in airfoil catalogue", async () => {
		const res = await executeChatTool({
			id: "call_list",
			name: "list_airfoils",
			arguments: { query: "NACA", limit: 5 },
		});
		expect(res.ok).toBe(true);
		const parsed = JSON.parse(res.output) as { count: number; airfoils: Array<{ name: string }> };
		expect(parsed.count).toBeGreaterThan(0);
		expect(parsed.count).toBeLessThanOrEqual(5);
	});

	test("screen_airfoils ranks constrained mission candidates in-process", async () => {
		const res = await executeChatTool({
			id: "call_screen",
			name: "screen_airfoils",
			arguments: {
				Re: 500_000,
				query: "NACA",
				min_thickness_pct: 10,
				max_thickness_pct: 15,
				objective: "min-power",
				max_candidates: 8,
				top: 3,
			},
		});
		expect(res.ok).toBe(true);
		const parsed = JSON.parse(res.output) as { results: Array<{ rank: number; name: string }> };
		expect(parsed.results.length).toBeGreaterThan(0);
		expect(parsed.results.length).toBeLessThanOrEqual(3);
		expect(parsed.results[0].rank).toBe(1);
	});

	test("analyze_wing_llt computes 3D finite-wing aerodynamics and ISA loads in-process", async () => {
		const res = await executeChatTool({
			id: "call_wing",
			name: "analyze_wing_llt",
			arguments: {
				span: 10,
				aspect_ratio: 8,
				taper_ratio: 0.5,
				twist_deg: -2,
				airfoil: "NACA 2412",
				alpha: 4,
				airspeed_ms: 45,
				altitude_m: 1000,
			},
		});
		expect(res.ok).toBe(true);
		expect(res.summary).toContain("3D Wing");
		const parsed = JSON.parse(res.output) as {
			point: { CL: number; spanEfficiency: number; dimensional: { liftN: number } };
		};
		expect(parsed.point.CL).toBeGreaterThan(0.2);
		expect(parsed.point.spanEfficiency).toBeGreaterThan(0.9);
		expect(parsed.point.dimensional.liftN).toBeGreaterThan(1000);
	});

	test("analyze_mission_performance computes Breguet range, endurance, and climb in-process", async () => {
		const res = await executeChatTool({
			id: "call_mission",
			name: "analyze_mission_performance",
			arguments: {
				takeoff_mass_kg: 12,
				propulsion_type: "electric",
				battery_mass_kg: 3.5,
				wing_area_m2: 1.05,
				aspect_ratio: 11,
				cd0: 0.022,
				max_power_w: 1200,
				altitude_m: 500,
			},
		});
		expect(res.ok).toBe(true);
		expect(res.summary).toContain("Mission (electric");
		const parsed = JSON.parse(res.output) as {
			mission: { bestRangeKm: number; bestEnduranceHr: number };
			climb: { maxRateOfClimbMs: number };
		};
		expect(parsed.mission.bestRangeKm).toBeGreaterThan(50);
		expect(parsed.mission.bestEnduranceHr).toBeGreaterThan(0.5);
		expect(parsed.climb.maxRateOfClimbMs).toBeGreaterThan(2);
	});

	test("analyze_longitudinal_stability computes neutral point, static margin, and trim in-process", async () => {
		const res = await executeChatTool({
			id: "call_stab",
			name: "analyze_longitudinal_stability",
			arguments: {
				wing_area_m2: 16,
				mac_m: 1.5,
				aspect_ratio: 7.5,
				tail_area_m2: 3.0,
				tail_arm_m: 4.4,
				cg_position_mac: 0.3,
				target_cl: 0.5,
			},
		});
		expect(res.ok).toBe(true);
		expect(res.summary).toContain("Stability (conventional-tail)");
		const parsed = JSON.parse(res.output) as {
			stability: { isStaticallyStable: boolean; staticMarginPct: number };
			trim: { wingCl: number; tailLiftShare: number };
		};
		expect(parsed.stability.isStaticallyStable).toBe(true);
		expect(parsed.stability.staticMarginPct).toBeGreaterThan(5);
		expect(parsed.trim.wingCl + parsed.trim.tailLiftShare).toBeCloseTo(0.5, 2);
	});

	test("vault_save_polar persists a real polar and vault_list_polars reads it back", async () => {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-chat-vault-"));
		tempDirs.push(dir);
		const prevVault = process.env.AEROTUI_VAULT;
		process.env.AEROTUI_VAULT = dir;
		try {
			const empty = await executeChatTool({
				id: "v0",
				name: "vault_list_polars",
				arguments: {},
			});
			expect(empty.ok).toBe(true);
			expect(JSON.parse(empty.output).count).toBe(0);

			const saved = await executeChatTool({
				id: "v1",
				name: "vault_save_polar",
				arguments: {
					airfoil: "NACA 2412",
					alpha_start: 0,
					alpha_end: 6,
					alpha_step: 2,
					Re: 1_000_000,
					notes: "chat test run",
					tags: ["cruise"],
				},
			});
			expect(saved.ok).toBe(true);
			const savedJson = JSON.parse(saved.output) as { saved: boolean; id: string; points: number };
			expect(savedJson.saved).toBe(true);
			expect(savedJson.points).toBe(4);

			const listed = await executeChatTool({
				id: "v2",
				name: "vault_list_polars",
				arguments: { airfoil: "2412" },
			});
			expect(listed.ok).toBe(true);
			const listedJson = JSON.parse(listed.output) as {
				count: number;
				polars: Array<{ id: string; notes: string; tags: string[] }>;
			};
			expect(listedJson.count).toBe(1);
			expect(listedJson.polars[0].id).toBe(savedJson.id);
			expect(listedJson.polars[0].notes).toBe("chat test run");
			expect(listedJson.polars[0].tags).toEqual(["cruise"]);
		} finally {
			if (prevVault === undefined) delete process.env.AEROTUI_VAULT;
			else process.env.AEROTUI_VAULT = prevVault;
		}
	});
});

describe("OpenAICompatibleProvider native tool calling", () => {
	test("accumulates chunked SSE tool_calls, awaits approval, executes tool, and streams follow-up", async () => {
		const requests: Array<{ messages: Array<Record<string, unknown>>; tools?: unknown[] }> = [];
		const { url } = startServer(async (req) => {
			const body = (await req.json()) as {
				messages: Array<Record<string, unknown>>;
				tools?: unknown[];
			};
			requests.push(body);

			if (requests.length === 1) {
				return sseResponse([
					'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"analyze_airfoil","arguments":"{\\"airfoil\\":\\"NA"}}]}}]}',
					'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"CA 2412\\",\\"alpha\\":4,\\"Re\\":1000000}"}}]}}]}',
					"data: [DONE]",
				]);
			}

			return sseResponse([
				'data: {"choices":[{"delta":{"content":"At alpha=4 deg, "}}]}',
				'data: {"choices":[{"delta":{"content":"NACA 2412 produces positive lift."}}]}',
				"data: [DONE]",
			]);
		});

		const provider = new OpenAICompatibleProvider({
			type: "openai",
			baseUrl: `${url}/v1`,
			apiKey: "sk-test",
			model: "gpt-4.1-mini",
		});

		const approved: ChatToolCall[] = [];
		const results: ChatToolExecutionResult[] = [];
		let completed = "";
		let err: Error | null = null;

		const runtime: ChatToolRuntime = {
			tools: CHAT_TOOL_DEFINITIONS,
			requestApproval: async (call) => {
				approved.push(call);
				return "allow";
			},
			execute: (call, signal) => executeChatTool(call, signal),
			onToolResult: (res) => results.push(res),
		};

		await provider.streamChat(
			[userMsg("Analyze NACA 2412 at 4 deg")],
			{},
			{
				onComplete: (text) => {
					completed = text;
				},
				onError: (e) => {
					err = e;
				},
			},
			{ tools: runtime },
		);

		expect(err).toBeNull();
		expect(requests.length).toBe(2);
		expect(requests[0].tools?.length).toBe(CHAT_TOOL_DEFINITIONS.length);
		expect(approved.length).toBe(1);
		expect(approved[0].name).toBe("analyze_airfoil");
		expect(results.length).toBe(1);
		expect(results[0].ok).toBe(true);
		const toolMsg = requests[1].messages.find((m) => m.role === "tool");
		expect(toolMsg).toBeDefined();
		expect(toolMsg?.tool_call_id).toBe("call_abc");
		expect(String(toolMsg?.content)).toContain('"CL"');
		expect(completed).toBe("At alpha=4 deg, NACA 2412 produces positive lift.");
	});

	test("feeds user denial back to model without executing the tool", async () => {
		const requests: Array<{ messages: Array<Record<string, unknown>> }> = [];
		const { url } = startServer(async (req) => {
			const body = (await req.json()) as { messages: Array<Record<string, unknown>> };
			requests.push(body);
			if (requests.length === 1) {
				return sseResponse([
					'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_deny","type":"function","function":{"name":"vault_save_polar","arguments":"{\\"airfoil\\":\\"NACA 2412\\"}"}}]}}]}',
					"data: [DONE]",
				]);
			}
			return sseResponse([
				'data: {"choices":[{"delta":{"content":"Understood, I did not write to the vault."}}]}',
				"data: [DONE]",
			]);
		});

		const provider = new OpenAICompatibleProvider({
			type: "openai",
			baseUrl: `${url}/v1`,
			apiKey: "sk-test",
			model: "gpt-4.1-mini",
		});

		let executed = false;
		const results: ChatToolExecutionResult[] = [];
		let completed = "";

		await provider.streamChat(
			[userMsg("Save NACA 2412 polar")],
			{},
			{
				onComplete: (t) => {
					completed = t;
				},
			},
			{
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					requestApproval: async () => "deny",
					execute: async (call) => {
						executed = true;
						return executeChatTool(call);
					},
					onToolResult: (r) => results.push(r),
				},
			},
		);

		expect(executed).toBe(false);
		expect(results.length).toBe(1);
		expect(results[0].denied).toBe(true);
		const toolMsg = requests[1].messages.find((m) => m.role === "tool");
		expect(String(toolMsg?.content)).toContain("denied");
		expect(completed).toBe("Understood, I did not write to the vault.");
	});

	test("falls back cleanly without tools when a local server returns 400 rejecting tools", async () => {
		const bodies: Array<Record<string, unknown>> = [];
		const { url } = startServer(async (req) => {
			const body = (await req.json()) as Record<string, unknown>;
			bodies.push(body);
			if (body.tools) {
				return new Response(JSON.stringify({ error: "tools field not supported by this model" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				});
			}
			return sseResponse([
				'data: {"choices":[{"delta":{"content":"Fallback response works."}}]}',
				"data: [DONE]",
			]);
		});

		const provider = new OpenAICompatibleProvider({
			type: "ollama",
			baseUrl: url,
			model: "mistral",
		});

		let completed = "";
		let err: Error | null = null;
		await provider.streamChat(
			[userMsg("Hello")],
			{},
			{
				onComplete: (t) => {
					completed = t;
				},
				onError: (e) => {
					err = e;
				},
			},
			{
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					requestApproval: async () => "allow",
					execute: (c, s) => executeChatTool(c, s),
				},
			},
		);

		expect(err).toBeNull();
		expect(bodies.length).toBe(2);
		expect(bodies[0].tools).toBeDefined();
		expect(bodies[1].tools).toBeUndefined();
		expect(completed).toBe("Fallback response works.");
	});

	test("omits tools on the final maxRounds turn and honors AbortSignal during approval", async () => {
		const bodies: Array<Record<string, unknown>> = [];
		const { url } = startServer(async (req) => {
			const body = (await req.json()) as Record<string, unknown>;
			bodies.push(body);
			if (bodies.length === 1) {
				return sseResponse([
					'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"list_airfoils","arguments":"{\\"limit\\":2}"}}]}}]}',
					"data: [DONE]",
				]);
			}
			return sseResponse([
				'data: {"choices":[{"delta":{"content":"Final synthesis."}}]}',
				"data: [DONE]",
			]);
		});

		const provider = new OpenAICompatibleProvider({
			type: "openai",
			baseUrl: `${url}/v1`,
			apiKey: "sk-test",
			model: "gpt-4.1-mini",
		});

		let completed = "";
		await provider.streamChat(
			[userMsg("List airfoils")],
			{},
			{ onComplete: (t) => (completed = t) },
			{
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					maxRounds: 1,
					requestApproval: async () => "allow",
					execute: (c, s) => executeChatTool(c, s),
				},
			},
		);
		expect(bodies.length).toBe(2);
		expect(bodies[0].tools).toBeDefined();
		expect(bodies[1].tools).toBeUndefined();
		expect(completed).toBe("Final synthesis.");

		// Abort while awaiting approval
		bodies.length = 0;
		const controller = new AbortController();
		let abortedErr: Error | null = null;
		await provider.streamChat(
			[userMsg("List airfoils")],
			{},
			{
				onError: (e) => {
					abortedErr = e;
				},
			},
			{
				signal: controller.signal,
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					requestApproval: (_call, _def, signal) =>
						new Promise<ToolApprovalDecision>((resolve) => {
							signal?.addEventListener("abort", () => resolve("deny"), { once: true });
							setTimeout(() => controller.abort(), 10);
						}),
					execute: (c, s) => executeChatTool(c, s),
				},
			},
		);
		expect(abortedErr).not.toBeNull();
	});
});

describe("AnthropicProvider native tool calling", () => {
	test("handles streamed tool_use blocks, approval, execution, and tool_result follow-up", async () => {
		const requests: Array<{
			messages: Array<Record<string, unknown>>;
			tools?: Array<{ name: string }>;
		}> = [];

		const { url } = startServer(async (req) => {
			const body = (await req.json()) as {
				messages: Array<Record<string, unknown>>;
				tools?: Array<{ name: string }>;
			};
			requests.push(body);

			if (requests.length === 1) {
				return sseResponse([
					"event: message_start",
					'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-20250514","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}',
					"",
					"event: content_block_start",
					'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"analyze_airfoil","input":{}}}',
					"",
					"event: content_block_delta",
					'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"airfoil\\":\\"NACA 2412\\","}}',
					"",
					"event: content_block_delta",
					'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"alpha\\":5,\\"Re\\":1000000}"}}',
					"",
					"event: content_block_stop",
					'data: {"type":"content_block_stop","index":0}',
					"",
					"event: message_delta",
					'data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":20}}',
					"",
					"event: message_stop",
					'data: {"type":"message_stop"}',
				]);
			}

			return sseResponse([
				"event: message_start",
				'data: {"type":"message_start","message":{"id":"msg_2","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-20250514","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":30,"output_tokens":1}}}',
				"",
				"event: content_block_start",
				'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
				"",
				"event: content_block_delta",
				'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"NACA 2412 at 5 deg analyzed."}}',
				"",
				"event: content_block_stop",
				'data: {"type":"content_block_stop","index":0}',
				"",
				"event: message_delta",
				'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":10}}',
				"",
				"event: message_stop",
				'data: {"type":"message_stop"}',
			]);
		});

		const provider = new AnthropicProvider({
			type: "anthropic",
			apiKey: "sk-ant-test",
			baseUrl: url,
			model: "claude-sonnet-4-20250514",
		});

		const results: ChatToolExecutionResult[] = [];
		let completed = "";
		let err: Error | null = null;

		await provider.streamChat(
			[userMsg("Analyze NACA 2412 at 5 deg")],
			{},
			{
				onComplete: (t) => {
					completed = t;
				},
				onError: (e) => {
					err = e;
				},
			},
			{
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					requestApproval: async () => "allow",
					execute: (c, s) => executeChatTool(c, s),
					onToolResult: (r) => results.push(r),
				},
			},
		);

		expect(err).toBeNull();
		expect(requests.length).toBe(2);
		expect(requests[0].tools?.length).toBe(CHAT_TOOL_DEFINITIONS.length);
		expect(results.length).toBe(1);
		expect(results[0].ok).toBe(true);
		const lastUserContent = requests[1].messages.at(-1)?.content as Array<{
			type: string;
			tool_use_id?: string;
			content?: string;
			is_error?: boolean;
		}>;
		expect(lastUserContent[0].type).toBe("tool_result");
		expect(lastUserContent[0].tool_use_id).toBe("toolu_1");
		expect(lastUserContent[0].is_error).toBe(false);
		expect(completed).toBe("NACA 2412 at 5 deg analyzed.");
	});

	test("marks denied Anthropic tool_use with is_error=true and skips execution", async () => {
		const requests: Array<{ messages: Array<Record<string, unknown>> }> = [];
		const { url } = startServer(async (req) => {
			const body = (await req.json()) as { messages: Array<Record<string, unknown>> };
			requests.push(body);
			if (requests.length === 1) {
				return sseResponse([
					"event: message_start",
					'data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-20250514","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}',
					"",
					"event: content_block_start",
					'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_deny","name":"vault_save_polar","input":{}}}',
					"",
					"event: content_block_delta",
					'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"airfoil\\":\\"NACA 2412\\"}"}}',
					"",
					"event: content_block_stop",
					'data: {"type":"content_block_stop","index":0}',
					"",
					"event: message_delta",
					'data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":10}}',
					"",
					"event: message_stop",
					'data: {"type":"message_stop"}',
				]);
			}
			return sseResponse([
				"event: message_start",
				'data: {"type":"message_start","message":{"id":"msg_2","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-20250514","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":20,"output_tokens":1}}}',
				"",
				"event: content_block_start",
				'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
				"",
				"event: content_block_delta",
				'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Skipped saving."}}',
				"",
				"event: content_block_stop",
				'data: {"type":"content_block_stop","index":0}',
				"",
				"event: message_delta",
				'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5}}',
				"",
				"event: message_stop",
				'data: {"type":"message_stop"}',
			]);
		});

		const provider = new AnthropicProvider({
			type: "anthropic",
			apiKey: "sk-ant-test",
			baseUrl: url,
			model: "claude-sonnet-4-20250514",
		});

		let executed = false;
		let completed = "";
		await provider.streamChat(
			[userMsg("Save polar")],
			{},
			{ onComplete: (t) => (completed = t) },
			{
				tools: {
					tools: CHAT_TOOL_DEFINITIONS,
					requestApproval: async () => "deny",
					execute: async (c) => {
						executed = true;
						return executeChatTool(c);
					},
				},
			},
		);

		expect(executed).toBe(false);
		const lastUserContent = requests[1].messages.at(-1)?.content as Array<{
			is_error?: boolean;
			content?: string;
		}>;
		expect(lastUserContent[0].is_error).toBe(true);
		expect(lastUserContent[0].content).toContain("denied");
		expect(completed).toBe("Skipped saving.");
	});
});
