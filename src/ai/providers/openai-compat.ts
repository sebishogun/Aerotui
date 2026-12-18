/**
 * OpenAI-Compatible Provider
 * Works with OpenAI, Google Gemini (OpenAI-compat endpoint), Ollama, llama.cpp,
 * LM Studio, vLLM, and custom OpenAI-compatible gateways (OPENAI_BASE_URL).
 */

import type {
	AIProvider,
	ProviderConfig,
	ProviderRequestOptions,
	ProviderType,
} from "./types";
import type { ChatMessage, ChatContext, StreamCallbacks } from "../client";
import { formatContext, SYSTEM_PROMPT } from "../client";

// Chat request timeouts: a stalled server must not hang the chat forever.
// Detection probes are 2s-bounded but the generation POST had none — a server
// that answered /v1/models then hung left "Waiting…" permanently (Enter
// silently swallowed, no error surfaced). Hard cap + idle watchdog.
const CHAT_HARD_TIMEOUT_MS = 120_000; // first byte (or a non-streaming stall)
const CHAT_IDLE_MS = 60_000; // silence mid-stream aborts

// Default URLs for different providers (primary)
const DEFAULT_URLS: Record<string, string> = {
	openai: "https://api.openai.com/v1",
	gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
	ollama: "http://localhost:11434",
	llamacpp: "http://localhost:8080",
	lmstudio: "http://localhost:1234",
	vllm: "http://localhost:8000",
};

// Cloud providers authenticate with an API key rather than localhost probing.
const CLOUD_OPENAI_COMPAT_TYPES = new Set<ProviderType>(["openai", "gemini"]);

// Alternative ports to check for each local provider
const ALTERNATIVE_PORTS: Record<string, number[]> = {
	llamacpp: [9999, 8081, 8888],
	lmstudio: [1235, 8080],
	vllm: [8001, 8080],
};

// Provider display names
const PROVIDER_NAMES: Record<string, string> = {
	openai: "OpenAI",
	gemini: "Google Gemini",
	ollama: "Ollama",
	llamacpp: "llama.cpp",
	lmstudio: "LM Studio",
	vllm: "vLLM",
};

const DEFAULT_MODELS: Partial<Record<ProviderType, string>> = {
	openai: "gpt-4.1-mini",
	gemini: "gemini-2.5-flash",
};

function resolveProviderApiKey(type: ProviderType, explicitKey?: string): string | undefined {
	if (explicitKey) return explicitKey;
	if (type === "openai") return process.env.OPENAI_API_KEY || undefined;
	if (type === "gemini") return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined;
	return undefined;
}

function resolveDefaultBaseUrl(type: ProviderType, explicitUrl?: string): string {
	if (explicitUrl) return explicitUrl;
	if (type === "openai" && process.env.OPENAI_BASE_URL) return process.env.OPENAI_BASE_URL;
	return DEFAULT_URLS[type] || "http://localhost:8080";
}

/** Never leak a bearer token if an upstream error echoes request headers or credentials. */
function redactSecret(text: string, secret?: string): string {
	if (!secret || secret.length < 4) return text;
	return text.split(secret).join("[REDACTED]");
}

/**
 * Build an error message from a failed response INCLUDING its body. The status line
 * alone ("400 Bad Request") hides the actual cause — llama.cpp/vLLM put the real
 * reason ("model 'default' not found") in the body. Truncate so a huge HTML error
 * page doesn't flood the chat.
 */
function apiErrorFromBody(status: number, statusText: string, body: string, secret?: string): string {
	const base = `API error: ${status} ${statusText}`;
	const detail = redactSecret(body.trim(), secret);
	if (!detail) return base;
	const clipped = detail.length > 500 ? `${detail.slice(0, 500)}…` : detail;
	return `${base} — ${clipped}`;
}

/**
 * Read a response body to completion, re-arming the idle watchdog on every
 * chunk. The signal is the shared internal controller, so a hard timeout, an
 * idle stall, or a caller abort cuts the body read — not just the fetch.
 */
async function readBodyWithWatchdog(
	body: ReadableStream<Uint8Array> | null,
	armIdle: () => void,
	signal: AbortSignal,
): Promise<string> {
	if (!body) return "";
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let text = "";
	while (true) {
		signal.throwIfAborted();
		const { done, value } = await reader.read();
		if (done) break;
		armIdle();
		text += decoder.decode(value, { stream: true });
	}
	text += decoder.decode();
	return text;
}

export class OpenAICompatibleProvider implements AIProvider {
	readonly name: string;
	readonly type: ProviderType;

	private baseUrl: string;
	private apiKey?: string;
	private model: string;
	private maxTokens: number;
	private temperature: number;

	constructor(config: ProviderConfig) {
		this.type = config.type;
		this.name = PROVIDER_NAMES[config.type] || config.type;
		this.baseUrl = resolveDefaultBaseUrl(config.type, config.baseUrl);
		this.apiKey = resolveProviderApiKey(config.type, config.apiKey);
		this.model = config.model || DEFAULT_MODELS[config.type] || "mistral";
		this.maxTokens = config.maxTokens || 2048;
		this.temperature = config.temperature ?? 0.7;

		// Ensure baseUrl doesn't end with /
		if (this.baseUrl.endsWith("/")) {
			this.baseUrl = this.baseUrl.slice(0, -1);
		}
	}

	private buildHeaders(): Record<string, string> {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (this.apiKey) {
			headers.Authorization = `Bearer ${this.apiKey}`;
		}
		return headers;
	}

	/** Cloud endpoints (OpenAI /v1, Gemini /v1beta/openai) already include their API prefix. */
	private endpointUrl(resource: "chat/completions" | "models"): string {
		if (
			CLOUD_OPENAI_COMPAT_TYPES.has(this.type) ||
			/\/v1(?:beta\/openai)?$/i.test(this.baseUrl)
		) {
			return `${this.baseUrl}/${resource}`;
		}
		return `${this.baseUrl}/v1/${resource}`;
	}

	async isAvailable(): Promise<boolean> {
		// Cloud APIs authenticate via API key — do not fire unsolicited network probes on startup.
		if (CLOUD_OPENAI_COMPAT_TYPES.has(this.type)) {
			return Boolean(this.apiKey);
		}

		// Try the configured URL first
		if (await this.checkUrl(this.baseUrl)) {
			return true;
		}

		// Try alternative ports for this provider type
		const altPorts = ALTERNATIVE_PORTS[this.type] || [];
		for (const port of altPorts) {
			const altUrl = `http://localhost:${port}`;
			if (await this.checkUrl(altUrl)) {
				// Update baseUrl to the working one
				this.baseUrl = altUrl;
				return true;
			}
		}

		return false;
	}

	/**
	 * Check if a URL is responding
	 */
	private async checkUrl(url: string): Promise<boolean> {
		// NOTE: a bare `/health` 200 is NOT proof of an OpenAI-compatible endpoint —
		// any web service can answer it, and then our chat POST to /v1/chat/completions
		// 404s. Probe /v1/models (the OpenAI-compat capability) instead; llama.cpp
		// exposes it too, so this still detects the servers /health was meant to catch.

		// Try /v1/models (OpenAI-compatible)
		try {
			const response = await fetch(`${url}/v1/models`, {
				method: "GET",
				signal: AbortSignal.timeout(2000),
			});
			if (response.ok) {
				// A 200 with an EMPTY model list (llama.cpp / vLLM with nothing loaded) is
				// NOT usable — every chat POST then 404s. Require at least one model. Accept a
				// non-JSON 200 (some minimal servers) rather than reject a working endpoint.
				try {
					const data = (await response.json()) as { data?: unknown[] };
					if (Array.isArray(data.data)) return data.data.length > 0;
				} catch {
					/* non-JSON 200 — fall through and accept */
				}
				return true;
			}
	} catch {
			/* /v1/models endpoint not available — try provider-specific endpoint */
		}

		// For Ollama, try the native API endpoint
		if (this.type === "ollama") {
			try {
				const response = await fetch(`${url}/api/tags`, {
					method: "GET",
					signal: AbortSignal.timeout(2000),
				});
				return response.ok;
		} catch {
				/* all Ollama API endpoints unreachable — server not running */
				return false;
			}
		}

		return false;
	}

	/**
	 * Get the discovered/configured base URL
	 */
	getBaseUrl(): string {
		return this.baseUrl;
	}

	async streamChat(
		messages: ChatMessage[],
		context: ChatContext,
		callbacks: StreamCallbacks,
		options: ProviderRequestOptions = {},
	): Promise<void> {
		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages = [
			{ role: "system", content: systemPrompt },
			...messages.map((m) => ({
				role: m.role,
				content: m.content,
			})),
		];

		// Timeout handles live across try/catch (consts inside try aren't visible
		// in the catch block).
		let hardTimeout: ReturnType<typeof setTimeout> | undefined;
		let idleTimer: ReturnType<typeof setTimeout> | undefined;
		const abort = new AbortController();
		const forwardExternalAbort = (): void => abort.abort(options.signal?.reason);
		if (options.signal?.aborted) forwardExternalAbort();
		else options.signal?.addEventListener("abort", forwardExternalAbort, { once: true });

		try {
			// A stalled server must not hang the chat forever: the detection probes
			// are 2s-bounded, but the generation POST had NO timeout, so a server
			// that answered /v1/models and then hung left "Waiting…" permanently
			// (Enter silently swallowed, no error). Cover both phases: a hard
			// request timeout and an idle-read watchdog (abort after CHAT_IDLE_MS
			// of silence mid-stream — a healthy stream emits tokens continuously).
			const hardTimeoutMs = options.hardTimeoutMs ?? CHAT_HARD_TIMEOUT_MS;
			const idleMs = options.idleTimeoutMs ?? CHAT_IDLE_MS;
			hardTimeout = setTimeout(() => abort.abort(), hardTimeoutMs);
			const armIdle = (): void => {
				if (idleTimer) clearTimeout(idleTimer);
				idleTimer = setTimeout(() => abort.abort(), idleMs);
			};
			armIdle();

			const response = await fetch(this.endpointUrl("chat/completions"), {
				method: "POST",
				headers: this.buildHeaders(),
				signal: abort.signal,
				body: JSON.stringify({
					model: this.model,
					messages: apiMessages,
					max_tokens: this.maxTokens,
					temperature: this.temperature,
					stream: true,
				}),
			});

			if (!response.ok) {
				// The error body is consumed under the SAME watchdog — the
				// timers stay armed (the catch clears them), so a stalled error
				// body aborts exactly like a stalled success body, and the API
				// error is derived from the bounded body.
				const body = await readBodyWithWatchdog(response.body, armIdle, abort.signal);
				throw new Error(apiErrorFromBody(response.status, response.statusText, body, this.apiKey));
			}

			if (!response.body) {
				clearTimeout(hardTimeout);
				if (idleTimer) clearTimeout(idleTimer);
				throw new Error("No response body");
			}

			let fullResponse = "";
			const reader = response.body.getReader();
			const decoder = new TextDecoder();

			// Extract the token from one complete SSE line.
			const handleLine = (raw: string): void => {
				const line = raw.trim();
				if (!line.startsWith("data: ")) return;
				const data = line.slice(6);
				if (data === "[DONE]") return;
				try {
					const parsed = JSON.parse(data);
					const content = parsed.choices?.[0]?.delta?.content;
					if (content) {
						fullResponse += content;
						callbacks.onToken?.(content);
					}
				} catch {
					/* incomplete/non-JSON SSE line — skip */
				}
			};

			// Persist a line buffer ACROSS reads: an SSE `data:` line can split over two
			// reader.read() results, and the old per-chunk split dropped both halves
			// (the partial JSON failed to parse; the continuation wasn't `data:`-prefixed).
			let buffer = "";
			while (true) {
				abort.signal.throwIfAborted();
				const { done, value } = await reader.read();
				if (done) break;
				// Any chunk is progress — re-arm the idle watchdog.
				armIdle();
				buffer += decoder.decode(value, { stream: true });
				let nl: number;
				while ((nl = buffer.indexOf("\n")) !== -1) {
					handleLine(buffer.slice(0, nl));
					buffer = buffer.slice(nl + 1);
				}
			}
			// Flush the decoder's multi-byte tail + any final line with no trailing newline.
			buffer += decoder.decode();
			if (buffer.trim()) handleLine(buffer);
			abort.signal.throwIfAborted();

			clearTimeout(hardTimeout);
			if (idleTimer) clearTimeout(idleTimer);
			callbacks.onComplete?.(fullResponse);
		} catch (error) {
			clearTimeout(hardTimeout);
			if (idleTimer) clearTimeout(idleTimer);
			callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
		} finally {
			options.signal?.removeEventListener("abort", forwardExternalAbort);
		}
	}

	async chat(
		messages: ChatMessage[],
		context: ChatContext,
		options: ProviderRequestOptions = {},
	): Promise<string> {
		const contextStr = formatContext(context);
		const systemPrompt = contextStr
			? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
			: SYSTEM_PROMPT;

		const apiMessages = [
			{ role: "system", content: systemPrompt },
			...messages.map((m) => ({
				role: m.role,
				content: m.content,
			})),
		];

		// Non-streaming chat gets the SAME lifecycle as streamChat: a hard
		// timeout bounding the whole request plus an idle watchdog that aborts
		// once the body read stalls, with the caller's signal combined into one
		// internal controller so an abort cuts BOTH the fetch and the body
		// read. Timers and the forwarding listener are cleaned up on every
		// outcome; timeout and caller-abort are reported as distinct errors.
		let hardTimeout: ReturnType<typeof setTimeout> | undefined;
		let idleTimer: ReturnType<typeof setTimeout> | undefined;
		let timedOut = false;
		const abort = new AbortController();
		const forwardExternalAbort = (): void => abort.abort(options.signal?.reason);
		if (options.signal?.aborted) forwardExternalAbort();
		else options.signal?.addEventListener("abort", forwardExternalAbort, { once: true });

		const hardTimeoutMs = options.hardTimeoutMs ?? CHAT_HARD_TIMEOUT_MS;
		const idleMs = options.idleTimeoutMs ?? CHAT_IDLE_MS;

		try {
			hardTimeout = setTimeout(() => {
				timedOut = true;
				abort.abort(new DOMException("Chat request timed out", "TimeoutError"));
			}, hardTimeoutMs);
			const armIdle = (): void => {
				if (idleTimer) clearTimeout(idleTimer);
				idleTimer = setTimeout(() => {
					timedOut = true;
					abort.abort(new DOMException("Chat request timed out", "TimeoutError"));
				}, idleMs);
			};
			armIdle();

			const response = await fetch(this.endpointUrl("chat/completions"), {
				method: "POST",
				headers: this.buildHeaders(),
				signal: abort.signal,
				body: JSON.stringify({
					model: this.model,
					messages: apiMessages,
					max_tokens: this.maxTokens,
					temperature: this.temperature,
					stream: false,
				}),
			});

			if (!response.ok) {
				// The error body is read under the same watchdog — a stalled
				// error body must not hang the request either.
				const body = await readBodyWithWatchdog(response.body, armIdle, abort.signal);
				throw new Error(apiErrorFromBody(response.status, response.statusText, body, this.apiKey));
			}

			const body = await readBodyWithWatchdog(response.body, armIdle, abort.signal);
			const data = JSON.parse(body) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			return data.choices?.[0]?.message?.content || "";
		} catch (error) {
			if (timedOut) throw new Error("Chat request timed out");
			if (options.signal?.aborted) {
				const reason = options.signal.reason;
				throw reason instanceof Error ? reason : new DOMException("Aborted", "AbortError");
			}
			throw error instanceof Error ? error : new Error(String(error));
		} finally {
			clearTimeout(hardTimeout);
			if (idleTimer) clearTimeout(idleTimer);
			options.signal?.removeEventListener("abort", forwardExternalAbort);
		}
	}
}
