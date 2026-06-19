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

async function probe(
	url: string,
	path: string,
	timeoutMs: number,
): Promise<boolean> {
	try {
		const res = await fetch(`${url}${path}`, {
			method: "GET",
			signal: AbortSignal.timeout(timeoutMs),
		});
		return res.ok;
	} catch {
		return false;
	}
}

/**
 * Probe every known local AI backend. Returns one status per backend type; the
 * first reachable url/endpoint wins. `timeoutMs` is per request.
 */
export async function detectAiBackends(
	timeoutMs = 700,
): Promise<AiBackendStatus[]> {
	return Promise.all(
		BACKENDS.map(async (b) => {
			for (const url of b.urls) {
				for (const path of b.probes) {
					if (await probe(url, path, timeoutMs)) {
						return { type: b.type, name: b.name, url, available: true };
					}
				}
			}
			return { type: b.type, name: b.name, url: b.urls[0], available: false };
		}),
	);
}
