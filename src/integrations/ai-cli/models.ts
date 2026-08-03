/**
 * Model discovery — ask each agent for the models it actually supports.
 *
 * Runs the tool's own `… models` / `--list-models` command and parses it with the
 * registry's parser, so a chosen model is always one the tool really accepts (never
 * a made-up id). Cached per tool — the list rarely changes within a session.
 */

import { getAgent, type ModelInfo } from "./agents";
import type { AICliTool } from "./types";

const cache = new Map<AICliTool, ModelInfo[]>();

/**
 * List an agent's models. Returns [] if the tool isn't installed or errors;
 * curated agents (no list command) return their fixed set.
 */
export async function listAgentModels(
	tool: AICliTool,
	opts: { refresh?: boolean; timeout?: number } = {},
): Promise<ModelInfo[]> {
	if (!opts.refresh && cache.has(tool)) return cache.get(tool) ?? [];
	const agent = getAgent(tool);

	// No list command → curated set (e.g. Claude's aliases).
	if (agent.listModelsArgs === null) {
		const curated = agent.parseModels("");
		cache.set(tool, curated);
		return curated;
	}

	try {
		const proc = Bun.spawn([agent.command, ...agent.listModelsArgs], {
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, CI: "true" },
		});
		const timeout = opts.timeout ?? 20000;
		let timeoutId: ReturnType<typeof setTimeout> | undefined;
		const timer = new Promise<never>((_, reject) => {
			timeoutId = setTimeout(() => {
				proc.kill();
				reject(new Error("model list timed out"));
			}, timeout);
		});
		const read = (async () => {
			const out = await new Response(proc.stdout).text();
			await proc.exited;
			return out;
		})();
		let out: string;
		try {
			out = await Promise.race([read, timer]);
		} finally {
			// Clear the timer so a fast `list-models` doesn't leave a 20s timeout
			// alive (event-loop leak + proc.kill() on a dead process).
			clearTimeout(timeoutId);
		}
		const models = agent.parseModels(out);
		if (models.length > 0) cache.set(tool, models);
		return models;
	} catch {
		return [];
	}
}

/** Drop the cache (e.g. after the user re-auths a provider). */
export function clearModelCache(): void {
	cache.clear();
}
