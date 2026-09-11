/**
 * F9 — the non-streaming OpenAICompatibleProvider.chat() must be bounded like
 * the streaming path: a hard timeout (first byte) plus an idle body-read
 * watchdog, a combined caller signal, abort of fetch AND body, cleaned-up
 * timers/listeners on every outcome, and DISTINCT timeout vs caller-abort
 * errors. generateChatName must never leave an unsignalled request forever.
 *
 * Real local servers (Bun.serve) exercise the real fetch/abort plumbing;
 * a fake fetch captures the internal AbortSignal for the cleanup assertions.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { OpenAICompatibleProvider, setDefaultProvider } from "../../ai/providers";
import { generateChatName } from "../../core/chat-auto-namer";
import type { ChatMessage } from "../../ai/client";

const realFetch = globalThis.fetch;

let server: ReturnType<typeof Bun.serve> | null = null;

function startServer(fetchHandler: (req: Request) => Response | Promise<Response>): string {
	server = Bun.serve({ port: 0, fetch: fetchHandler });
	return `http://127.0.0.1:${server.port}`;
}

afterEach(() => {
	globalThis.fetch = realFetch;
	server?.stop(true);
	server = null;
});

const msg = (content: string): ChatMessage => ({ role: "user", content, timestamp: new Date(0) });

/** A response whose headers arrive but whose body never emits a byte. */
function stalledBody(init?: ResponseInit): Response {
	return new Response(new ReadableStream({ start() {} }), init);
}

/** A response whose body trickles out in pieces, one every `gapMs`. */
function slowBody(pieces: string[], gapMs: number, init?: ResponseInit): Response {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			async start(controller) {
				for (const piece of pieces) {
					await Bun.sleep(gapMs);
					controller.enqueue(encoder.encode(piece));
				}
				controller.close();
			},
		}),
		init,
	);
}

describe("OpenAICompatibleProvider.chat timeouts (local server)", () => {
	async function rejectMessage(promise: Promise<unknown>): Promise<string> {
		try {
			await promise;
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
		return "(resolved)";
	}

	test("accepts the request but never responds → hard timeout with a clear error", async () => {
		const base = startServer(() => new Promise<Response>(() => {}));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const t0 = performance.now();
		const message = await rejectMessage(p.chat([msg("q")], {}, { hardTimeoutMs: 150, idleTimeoutMs: 1000 }));
		expect(message).toContain("Chat request timed out");
		expect(performance.now() - t0).toBeLessThan(3000);
	}, 5000);

	test("headers arrive but the body stalls → the idle watchdog aborts the read", async () => {
		const base = startServer(() => stalledBody());
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const t0 = performance.now();
		const message = await rejectMessage(p.chat([msg("q")], {}, { hardTimeoutMs: 3000, idleTimeoutMs: 150 }));
		expect(message).toContain("Chat request timed out");
		expect(performance.now() - t0).toBeLessThan(3000);
	}, 5000);

	test("a slow but progressing body succeeds — idle re-arms on every chunk", async () => {
		// Bound the fixture by elapsed time: delayed timer callbacks must not
		// multiply a fixed chunk count until the independent hard deadline fires.
		const idleTimeoutMs = 500;
		const json = `{"choices":[{"message":{"content":"slow but steady"}}]}`;
		const encoder = new TextEncoder();
		const base = startServer(() => new Response(new ReadableStream({
			async start(controller) {
				const started = performance.now();
				do {
					controller.enqueue(encoder.encode(" "));
					await Bun.sleep(20);
				} while (performance.now() - started < idleTimeoutMs * 2);
				controller.enqueue(encoder.encode(json));
				controller.close();
			},
		})));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const started = performance.now();
		const out = await p.chat([msg("q")], {}, { hardTimeoutMs: 5000, idleTimeoutMs });
		expect(out).toBe("slow but steady");
		expect(performance.now() - started).toBeGreaterThan(idleTimeoutMs);
	}, 10_000);

	test("caller abort during the body read rejects with AbortError, not timeout", async () => {
		let serverSawAbort = false;
		const base = startServer((req) => {
			req.signal?.addEventListener("abort", () => {
				serverSawAbort = true;
			});
			return stalledBody();
		});
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const controller = new AbortController();
		const pending = p.chat([msg("q")], {}, { signal: controller.signal, hardTimeoutMs: 3000, idleTimeoutMs: 3000 });
		await Bun.sleep(100); // let the headers land so the abort hits the body read
		controller.abort(new DOMException("caller stopped it", "AbortError"));
		await expect(pending).rejects.toMatchObject({ name: "AbortError" });
		await Bun.sleep(50);
		expect(serverSawAbort).toBe(true);
	}, 5000);

	test("a pre-aborted caller signal rejects immediately with the caller's reason", async () => {
		const base = startServer(() => new Promise<Response>(() => {}));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const controller = new AbortController();
		controller.abort(new Error("user pressed Esc"));
		await expect(
			p.chat([msg("q")], {}, { signal: controller.signal, hardTimeoutMs: 3000, idleTimeoutMs: 3000 }),
		).rejects.toThrow("user pressed Esc");
	}, 5000);

	test("success clears the hard timer — the fetch signal is not aborted later", async () => {
		let captured: AbortSignal | null = null;
		globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
			captured = init?.signal ?? null;
			return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] })));
		}) as typeof fetch;
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		expect(await p.chat([msg("q")], {}, { hardTimeoutMs: 50, idleTimeoutMs: 50 })).toBe("ok");
		// If the hard timer were still armed it would have fired at 50ms and
		// aborted the captured signal; it must stay clear past that point.
		await Bun.sleep(120);
		expect((captured as AbortSignal | null)?.aborted).toBe(false);
	}, 5000);

	test("success removes the abort-forwarding listener — aborting the caller later is a no-op", async () => {
		let captured: AbortSignal | null = null;
		globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
			captured = init?.signal ?? null;
			return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] })));
		}) as typeof fetch;
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m" });
		const controller = new AbortController();
		expect(await p.chat([msg("q")], {}, { signal: controller.signal })).toBe("ok");
		controller.abort();
		await Bun.sleep(30);
		expect((captured as AbortSignal | null)?.aborted).toBe(false);
	}, 5000);
});

describe("generateChatName never leaves an unsignalled request", () => {
	test("a server that accepts but never answers still yields a fallback, and the request is aborted", async () => {
		let serverSawAbort = false;
		const base = startServer((req) => {
			if (req.url.endsWith("/v1/models")) return Response.json({ data: [{ id: "m" }] });
			if (req.url.endsWith("/v1/chat/completions")) {
				req.signal?.addEventListener("abort", () => {
					serverSawAbort = true;
				});
				return new Promise<Response>(() => {});
			}
			return new Response("not found", { status: 404 });
		});
		setDefaultProvider({ type: "ollama", model: "m", baseUrl: base });
		const t0 = performance.now();
		const name = await generateChatName("Design a high-lift airfoil for a glider", { timeoutMs: 150 });
		expect(performance.now() - t0).toBeLessThan(3000);
		expect(name).toMatch(/^Design A High/);
		await Bun.sleep(50);
		expect(serverSawAbort).toBe(true);
	}, 5000);

	test("a fast provider's answer is used as the name", async () => {
		globalThis.fetch = ((input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/v1/models")) return Promise.resolve(Response.json({ data: [{ id: "m" }] }));
			return Promise.resolve(Response.json({ choices: [{ message: { content: "Rapid Wing Design" } }] }));
		}) as typeof fetch;
		setDefaultProvider({ type: "ollama", model: "m" });
		const name = await generateChatName("Design a high-lift airfoil", { timeoutMs: 500 });
		expect(name).toBe("Rapid Wing Design");
	}, 5000);

	test("an unreachable provider falls back without a chat request", async () => {
		setDefaultProvider({ type: "ollama", model: "m", baseUrl: "http://127.0.0.1:1" });
		const name = await generateChatName("Design a high-lift airfoil", { timeoutMs: 200 });
		expect(name).toMatch(/^Design A High/);
	}, 5000);
});

/** Collect a streamChat run's terminal callbacks (errors carry their names). */
function streamRun(
	p: OpenAICompatibleProvider,
	options: { hardTimeoutMs?: number; idleTimeoutMs?: number; signal?: AbortSignal } = {},
): { errors: string[]; completed: number; done: Promise<void> } {
	const errors: string[] = [];
	let completed = 0;
	const done = p
		.streamChat(
			[msg("q")],
			{},
			{
				onToken: () => {},
				onError: (e) => {
					errors.push(`${e.name}:${e.message}`);
				},
				onComplete: () => {
					completed++;
				},
			},
			options,
		)
		.then(() => {});
	return { errors, completed, done };
}

describe("OpenAICompatibleProvider.streamChat error body stays bounded", () => {
	test("error headers + stalled body → the idle watchdog settles onError without hanging", async () => {
		const base = startServer(() => stalledBody({ status: 500, statusText: "Server Error" }));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const { errors, completed, done } = streamRun(p, { hardTimeoutMs: 3000, idleTimeoutMs: 150 });
		const t0 = performance.now();
		await done;
		expect(performance.now() - t0).toBeLessThan(3000);
		// EXACTLY ONE terminal callback — the stalled body must not hang, and
		// nothing may fire a second time.
		expect(errors).toHaveLength(1);
		expect(completed).toBe(0);
	}, 5000);

	test("a slow progressing error body is consumed fully and the API error carries its detail", async () => {
		const detail = "model 'default' not found; load a model first";
		const pieces = [detail.slice(0, 10), detail.slice(10, 25), detail.slice(25)];
		const base = startServer(() => slowBody(pieces, 30, { status: 500, statusText: "Server Error" }));
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const { errors, completed, done } = streamRun(p, { hardTimeoutMs: 3000, idleTimeoutMs: 1000 });
		await done;
		expect(errors).toHaveLength(1);
		expect(errors[0]).toContain("API error: 500");
		expect(errors[0]).toContain(detail);
		expect(completed).toBe(0);
	}, 5000);

	test("caller abort during the error body read → AbortError, and the fetch/body is aborted", async () => {
		let serverSawAbort = false;
		const base = startServer((req) => {
			req.signal?.addEventListener("abort", () => {
				serverSawAbort = true;
			});
			return stalledBody({ status: 500, statusText: "Server Error" });
		});
		const p = new OpenAICompatibleProvider({ type: "ollama", model: "m", baseUrl: base });
		const controller = new AbortController();
		const { errors, done } = streamRun(p, { hardTimeoutMs: 3000, idleTimeoutMs: 3000, signal: controller.signal });
		await Bun.sleep(100); // headers land, then the abort hits the body read
		controller.abort(new DOMException("caller stopped it", "AbortError"));
		await done;
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/^AbortError:/);
		await Bun.sleep(50);
		expect(serverSawAbort).toBe(true);
	}, 5000);
});
