/**
 * Fast detection of locally-running AI backends (Ollama, llama.cpp, LM Studio,
 * vLLM) for `aerotui doctor` and the Chat tab. Probes the well-known local
 * endpoints with a short timeout so a full scan stays snappy even when nothing
 * is running.
 */

export interface AiBackendStatus {
	type: string;
	name: string;
	/** The URL that responded (or the primary URL if unavailable). */
	url: string;
	available: boolean;
	/** First model id the backend reported (when a models endpoint answered). */
	model?: string;
}

interface BackendSpec {
	type: string;
	name: string;
	urls: string[];
	probes: string[];
}

// Endpoints mirror src/ai/providers/openai-compat.ts; kept here so the scan can
// use a short per-request timeout independent of the chat client.
const BACKENDS: BackendSpec[] = [
	{
		type: "ollama",
		name: "Ollama",
		urls: ["http://localhost:11434"],
		probes: ["/api/tags", "/v1/models"],
	},
	{
		type: "llamacpp",
		name: "llama.cpp",
		urls: [
			"http://localhost:8080",
			"http://localhost:8081",
			"http://localhost:8888",
		],
		probes: ["/health", "/v1/models"],
	},
	{
		type: "lmstudio",
		name: "LM Studio",
		urls: ["http://localhost:1234", "http://localhost:1235"],
		probes: ["/v1/models"],
	},
	{
		type: "vllm",
		name: "vLLM",
		urls: ["http://localhost:8000", "http://localhost:8001"],
		probes: ["/v1/models", "/health"],
	},
];

/**
 * Probe a backend endpoint. For a MODELS endpoint we require the response to
 * actually be a model list with ≥1 entry — a bare 200 is NOT enough. This
 * stops two false positives: an unrelated service answering /health 200 (a
 * "video-studio" server was being reported as llama.cpp), and a model server
 * that's up but has NO model loaded (vLLM with an empty models list is not
 * usable). Returns the first model id when it can read one.
 */
async function probe(
	url: string,
	path: string,
	timeoutMs: number,
): Promise<{ ok: boolean; model?: string }> {
	try {
		const res = await fetch(`${url}${path}`, {
			method: "GET",
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!res.ok) return { ok: false };
		const isModelsPath = /\/(models|tags)$/.test(path);
		if (!isModelsPath) return { ok: true }; // /health etc — weak signal only
		const body = (await res.json().catch(() => null)) as
			| { data?: Array<{ id?: string }>; models?: Array<{ name?: string; model?: string }> }
			| null;
		// OpenAI shape ({data:[{id}]}) or Ollama shape ({models:[{name}]}).
		const list = body?.data ?? body?.models ?? [];
		if (!Array.isArray(list) || list.length === 0) return { ok: false };
		const first = list[0] as { id?: string; name?: string; model?: string };
		return { ok: true, model: first.id ?? first.name ?? first.model };
	} catch {
		return { ok: false };
	}
}

/**
 * Probe every known local AI backend. A backend is "available" only if a MODELS
 * endpoint returns a non-empty model list (so a live server with no model, or
 * an unrelated service, is not falsely reported). `timeoutMs` is per request.
 */
export async function detectAiBackends(
	timeoutMs = 700,
): Promise<AiBackendStatus[]> {
	return Promise.all(
		BACKENDS.map(async (b) => {
			// Availability requires a MODELS endpoint that returns ≥1 model. A bare
			// /health 200 is NOT sufficient (an unrelated service, or a live server
			// with no model loaded, both answer /health). Only fall back to /health
			// for a backend that has no models endpoint at all.
			const models = b.probes.filter((p) => /\/(models|tags)$/.test(p));
			const probes = models.length ? models : b.probes;
			for (const url of b.urls) {
				for (const path of probes) {
					const r = await probe(url, path, timeoutMs);
					if (r.ok) {
						return { type: b.type, name: b.name, url, available: true, model: r.model };
					}
				}
			}
			return { type: b.type, name: b.name, url: b.urls[0], available: false };
		}),
	);
}
