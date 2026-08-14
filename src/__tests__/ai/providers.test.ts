/**
 * AI provider tests — factory wiring, the OpenAI-compatible client
 * (construction, availability probing, SSE streaming, request/response), and the
 * local-backend detectors. All network access is stubbed via a fake `fetch`, so
 * these are deterministic and offline.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	createProvider,
	OpenAICompatibleProvider,
	AnthropicProvider,
	AeroTUICloudProvider,
	setDefaultProvider,
	getDefaultProvider,
	getProviderConfig,
	isAIAvailable,
	detectAvailableProviders,
	getProviderStatuses,
} from "../../ai/providers";
import { detectAiBackends } from "../../ai/providers/detect";
import type { ChatMessage } from "../../ai/client";
import type { AIProvider } from "../../ai/providers/types";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

/** Route fetch by URL substring; unmatched URLs reject (server down). */
function routeFetch(match: (url: string) => Response | null) {
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = typeof input === "string" ? input : input.toString();
		const res = match(url);
		if (res) return res;
		throw new Error("ECONNREFUSED");
	}) as typeof fetch;
}

const msg = (content: string): ChatMessage => ({
	role: "user",
	content,
	timestamp: new Date(0),
});

describe("createProvider factory", () => {
	test("maps each provider type to its implementation", () => {
		expect(createProvider({ type: "anthropic", model: "m" })).toBeInstanceOf(AnthropicProvider);
		expect(createProvider({ type: "ollama", model: "m" })).toBeInstanceOf(OpenAICompatibleProvider);
		expect(createProvider({ type: "llamacpp", model: "m" })).toBeInstanceOf(OpenAICompatibleProvider);
		expect(createProvider({ type: "lmstudio", model: "m" })).toBeInstanceOf(OpenAICompatibleProvider);
		expect(createProvider({ type: "vllm", model: "m" })).toBeInstanceOf(OpenAICompatibleProvider);
		expect(createProvider({ type: "aerotui-cloud", model: "m" })).toBeInstanceOf(AeroTUICloudProvider);
	});

	test("throws on an unknown provider type", () => {
		// deliberately bypass the type for the runtime guard
		expect(() => createProvider({ type: "bogus" as never, model: "m" })).toThrow(/Unknown provider/);
	});

	test("setDefaultProvider records the config and getDefaultProvider returns it", () => {
		const p = setDefaultProvider({ type: "ollama", model: "llama3" });
		expect(getProviderConfig()).toEqual({ type: "ollama", model: "llama3" });
		// getDefaultProvider returns the cached instance once one is set.
		expect(getDefaultProvider()).toBe(p);
	});

	test("isAIAvailable reflects the default provider's reachability", async () => {
		setDefaultProvider({ type: "ollama", model: "m" });
		routeFetch(() => null); // nothing listening
		expect(await isAIAvailable()).toBe(false);
	});
});

describe("OpenAICompatibleProvider construction", () => {
	test("applies display name and default base URL per type", () => {
		expect(new OpenAICompatibleProvider({ type: "ollama", model: "m" }).name).toBe("Ollama");
		expect(new OpenAICompatibleProvider({ type: "llamacpp", model: "m" }).name).toBe("llama.cpp");
		expect(new OpenAICompatibleProvider({ type: "ollama", model: "m" }).getBaseUrl()).toBe(
			"http://localhost:11434",
		);
	});

	test("strips a trailing slash from a custom base URL", () => {
		const p = new OpenAICompatibleProvider({
			type: "vllm",
			model: "m",
			baseUrl: "http://example.test:9000/",
		});
		expect(p.getBaseUrl()).toBe("http://example.test:9000");
	});
});

describe("OpenAICompatibleProvider.isAvailable", () => {
	test("true when /v1/models lists a model", async () => {
		// A bare /health is no longer trusted (any service answers it, then chat 404s);
		// availability requires the OpenAI-compatible /v1/models AND at least one model
		// (an empty list = server up with nothing loaded, so every chat still 404s).
		routeFetch((url) =>
			url.includes("/v1/models") ? new Response(JSON.stringify({ data: [{ id: "m" }] })) : null,
		);
		const p = new OpenAICompatibleProvider({ type: "llamacpp", model: "m" });
		expect(await p.isAvailable()).toBe(true);
	});

	test("false when /v1/models is a 200 with an empty model list", async () => {
		routeFetch((url) => (url.includes("/v1/models") ? new Response(JSON.stringify({ data: [] })) : null));
		const p = new OpenAICompatibleProvider({ type: "llamacpp", model: "m" });
		expect(await p.isAvailable()).toBe(false);
	});

	test("false when nothing responds", async () => {
		routeFetch(() => null);
		const p = new OpenAICompatibleProvider({ type: "vllm", model: "m" });
		expect(await p.isAvailable()).toBe(false);
	});

	test("discovers an alternative port and updates the base URL", async () => {
		// Primary 8080 is down; llama.cpp alt port 8081 answers /v1/models with a model.
		routeFetch((url) =>
			url.includes("localhost:8081/v1/models")
				? new Response(JSON.stringify({ data: [{ id: "m" }] }))
				: null,
		);
		const p = new OpenAICompatibleProvider({ type: "llamacpp", model: "m" });
		expect(await p.isAvailable()).toBe(true);
		expect(p.getBaseUrl()).toBe("http://localhost:8081");
	});

	test("ollama falls through to its native /api/tags endpoint", async () => {
		routeFetch((url) => (url.includes("/api/tags") ? new Response("[]") : null));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		expect(await p.isAvailable()).toBe(true);
	});
});

describe("OpenAICompatibleProvider.chat", () => {
	test("returns the assistant message content", async () => {
		routeFetch((url) =>
			url.includes("/v1/chat/completions")
				? new Response(JSON.stringify({ choices: [{ message: { content: "the answer" } }] }))
				: null,
		);
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		expect(await p.chat([msg("q")], {})).toBe("the answer");
	});

	test("returns empty string when the response has no content", async () => {
		routeFetch((url) =>
			url.includes("/v1/chat/completions") ? new Response(JSON.stringify({})) : null,
		);
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		expect(await p.chat([msg("q")], {})).toBe("");
	});

	test("throws on a non-OK response", async () => {
		routeFetch(() => new Response("", { status: 500, statusText: "Server Error" }));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		await expect(p.chat([msg("q")], {})).rejects.toThrow(/API error: 500/);
	});
});

describe("OpenAICompatibleProvider.streamChat", () => {
	test("parses SSE deltas into tokens and a full response", async () => {
		const sse = [
			'data: {"choices":[{"delta":{"content":"Hel"}}]}',
			'data: {"choices":[{"delta":{"content":"lo"}}]}',
			"data: [DONE]",
			"",
		].join("\n");
		routeFetch((url) =>
			url.includes("/v1/chat/completions") ? new Response(sse) : null,
		);
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });

		const tokens: string[] = [];
		let full = "";
		await p.streamChat([msg("hi")], {}, {
			onToken: (t) => tokens.push(t),
			onComplete: (r) => {
				full = r;
			},
		});
		expect(tokens).toEqual(["Hel", "lo"]);
		expect(full).toBe("Hello");
	});

	test("ignores malformed SSE chunks without throwing", async () => {
		const sse = [
			"data: not-json",
			'data: {"choices":[{"delta":{"content":"ok"}}]}',
			"",
		].join("\n");
		routeFetch((url) =>
			url.includes("/v1/chat/completions") ? new Response(sse) : null,
		);
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		let full = "";
		await p.streamChat([msg("hi")], {}, { onComplete: (r) => (full = r) });
		expect(full).toBe("ok");
	});

	test("routes failures to onError instead of throwing", async () => {
		routeFetch(() => new Response("", { status: 502, statusText: "Bad Gateway" }));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		let err: Error | null = null;
		await p.streamChat([msg("hi")], {}, { onError: (e) => (err = e) });
		expect(err).toBeInstanceOf(Error);
	});

	test("external abort cancels the fetch and prevents completion", async () => {
		let fetchSignal: AbortSignal | null = null;
		globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) =>
			new Promise<Response>((resolve, reject) => {
				fetchSignal = init?.signal ?? null;
				const timer = setTimeout(() => {
					resolve(new Response('data: {"choices":[{"delta":{"content":"late"}}]}\n'));
				}, 30);
				fetchSignal?.addEventListener(
					"abort",
					() => {
						clearTimeout(timer);
						reject(fetchSignal?.reason ?? new DOMException("Aborted", "AbortError"));
					},
					{ once: true },
				);
			})) as typeof fetch;

		const provider: AIProvider = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		const controller = new AbortController();
		let completed = false;
		let error: Error | null = null;
		const running = provider.streamChat(
			[msg("hi")],
			{},
			{
				onComplete: () => {
					completed = true;
				},
				onError: (cause) => {
					error = cause;
				},
			},
			{ signal: controller.signal },
		);

		controller.abort();
		await running;

		expect((fetchSignal as AbortSignal | null)?.aborted).toBe(true);
		expect(completed).toBe(false);
		expect((error as Error | null)?.name).toBe("AbortError");
	});
});

describe("detectAiBackends", () => {
	test("reports all backends unavailable when nothing responds", async () => {
		routeFetch(() => null);
		const backends = await detectAiBackends(50);
		expect(backends.length).toBeGreaterThanOrEqual(4);
		expect(backends.every((b) => !b.available)).toBe(true);
		// Unavailable backends still report their primary URL.
		expect(backends.find((b) => b.type === "ollama")?.url).toContain("11434");
	});

	test("flags a backend available only with a NON-EMPTY model list", async () => {
		// Ollama shape: {models:[{name}]}. A real model → available, model id read.
		routeFetch((url) =>
			url.includes("11434/api/tags")
				? new Response(JSON.stringify({ models: [{ name: "gemma3:4b" }] }))
				: null,
		);
		const backends = await detectAiBackends(50);
		const ollama = backends.find((b) => b.type === "ollama");
		expect(ollama?.available).toBe(true);
		expect(ollama?.model).toBe("gemma3:4b");
	});

	test("an EMPTY model list is NOT available (server up, no model loaded)", async () => {
		// vLLM up but no model: {data:[]}. Must NOT report available (the bug:
		// a bare 200 / empty list used to count).
		routeFetch((url) =>
			url.includes("8000/v1/models") ? new Response(JSON.stringify({ data: [] })) : null,
		);
		const backends = await detectAiBackends(50);
		expect(backends.find((b) => b.type === "vllm")?.available).toBe(false);
	});

	test("a bare /health 200 from an unrelated service is NOT available", async () => {
		// The false positive: a non-LLM service answering /health on 8081.
		routeFetch((url) =>
			url.includes("8081/health") ? new Response("{}") : null,
		);
		const backends = await detectAiBackends(50);
		expect(backends.find((b) => b.type === "llamacpp")?.available).toBe(false);
	});
});

describe("provider detection (env + probes)", () => {
	const hadKey = process.env.ANTHROPIC_API_KEY;
	beforeEach(() => {
		delete process.env.ANTHROPIC_API_KEY;
	});
	afterEach(() => {
		if (hadKey === undefined) delete process.env.ANTHROPIC_API_KEY;
		else process.env.ANTHROPIC_API_KEY = hadKey;
	});

	test("detectAvailableProviders includes anthropic only with an API key", async () => {
		routeFetch(() => null);
		expect(await detectAvailableProviders()).not.toContain("anthropic");
		process.env.ANTHROPIC_API_KEY = "sk-test";
		expect(await detectAvailableProviders()).toContain("anthropic");
	});

	test("getProviderStatuses describes anthropic and the in-dev cloud", async () => {
		routeFetch(() => null);
		const statuses = await getProviderStatuses();
		const anthropic = statuses.find((s) => s.type === "anthropic");
		expect(anthropic?.available).toBe(false);
		expect(anthropic?.error).toContain("ANTHROPIC_API_KEY");

		const cloud = statuses.find((s) => s.type === "aerotui-cloud");
		expect(cloud?.error?.toLowerCase()).toContain("development");

		// With nothing listening, every local backend reports an error.
		for (const s of statuses.filter((x) => ["ollama", "llamacpp", "lmstudio", "vllm"].includes(x.type))) {
			expect(s.available).toBe(false);
			expect(s.error).toBeDefined();
		}
	});
});

describe("AnthropicProvider (no network)", () => {
	test("is unavailable without an API key", async () => {
		const had = process.env.ANTHROPIC_API_KEY;
		delete process.env.ANTHROPIC_API_KEY;
		const p = new AnthropicProvider({ type: "anthropic", model: "claude" });
		expect(await p.isAvailable()).toBe(false);
		if (had !== undefined) process.env.ANTHROPIC_API_KEY = had;
	});

	test("is available when an API key is supplied in config", async () => {
		const p = new AnthropicProvider({ type: "anthropic", model: "claude", apiKey: "sk-test" });
		expect(await p.isAvailable()).toBe(true);
		expect(p.name).toBe("Anthropic Claude");
	});

	test("chat() without a key throws a clear error", async () => {
		const had = process.env.ANTHROPIC_API_KEY;
		delete process.env.ANTHROPIC_API_KEY;
		const p = new AnthropicProvider({ type: "anthropic", model: "claude" });
		await expect(p.chat([msg("hi")], {})).rejects.toThrow(/API key not configured/);
		if (had !== undefined) process.env.ANTHROPIC_API_KEY = had;
	});

	test("streamChat() without a key reports via onError", async () => {
		const had = process.env.ANTHROPIC_API_KEY;
		delete process.env.ANTHROPIC_API_KEY;
		const p = new AnthropicProvider({ type: "anthropic", model: "claude" });
		let err: Error | null = null;
		await p.streamChat([msg("hi")], {}, { onError: (e) => (err = e) });
		expect(err).toBeInstanceOf(Error);
		if (had !== undefined) process.env.ANTHROPIC_API_KEY = had;
	});
});

describe("AeroTUICloudProvider (in development)", () => {
	test("availability tracks AEROTUI_CLOUD_API_KEY", async () => {
		const had = process.env.AEROTUI_CLOUD_API_KEY;
		delete process.env.AEROTUI_CLOUD_API_KEY;
		const p = new AeroTUICloudProvider({ type: "aerotui-cloud", model: "m" });
		expect(await p.isAvailable()).toBe(false);
		if (had !== undefined) process.env.AEROTUI_CLOUD_API_KEY = had;
	});

	test("chat() returns the in-development guidance message", async () => {
		const p = new AeroTUICloudProvider({ type: "aerotui-cloud", model: "m" });
		const out = await p.chat([msg("hi")], {});
		expect(out.toLowerCase()).toContain("development");
		expect(out.toLowerCase()).toContain("local llm");
	});

	test("external abort stops the placeholder stream without completing", async () => {
		const provider: AIProvider = new AeroTUICloudProvider({ type: "aerotui-cloud", model: "m" });
		const controller = new AbortController();
		let tokens = "";
		let completed = false;
		let error: Error | null = null;

		await provider.streamChat(
			[msg("hi")],
			{},
			{
				onToken: (token) => {
					tokens += token;
					controller.abort();
				},
				onComplete: () => {
					completed = true;
				},
				onError: (cause) => {
					error = cause;
				},
			},
			{ signal: controller.signal },
		);

		expect(tokens).toHaveLength(1);
		expect(completed).toBe(false);
		expect((error as Error | null)?.name).toBe("AbortError");
	});
});
