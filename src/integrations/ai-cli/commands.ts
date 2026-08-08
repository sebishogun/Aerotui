/**
 * Agent command/help prefetch — the chat's `/help` shows the agent's OWN help
 * text, fetched ONCE in the background (app start / agent version change),
 * never on the interactive path and never blocking startup.
 *
 * The prefetch is best-effort: a missing binary or a slow run yields "" and
 * the UI falls back to "fetching…" / the static slash-command list.
 */
import { getAgent, AGENT_ORDER } from "./agents";
import type { AICliTool } from "./types";
import { checkAllTools } from "./checker";
import { setAgentCommandHelp } from "../../tui/stores/appStore";

/** Cap per-tool help text — opencode --help is small, but be safe. */
const HELP_TEXT_CAP = 8000;

/** Fetch one agent's `--help` text (async spawn, non-blocking). */
export async function fetchAgentHelp(tool: AICliTool): Promise<string> {
	try {
		const agent = getAgent(tool);
		const proc = Bun.spawn([agent.command, "--help"], {
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, CI: "true" },
		});
		const stdout = await new Response(proc.stdout).text();
		const stderr = await new Response(proc.stderr).text();
		const exited = await proc.exited;
		if (exited !== 0) return "";
		const text = `${stdout}\n${stderr}`.trim();
		return text.length > HELP_TEXT_CAP ? text.slice(0, HELP_TEXT_CAP) : text;
	} catch {
		return "";
	}
}

/** Dedupe concurrent prefetches (App startup + first chat visit can overlap). */
let prefetchInFlight: Promise<void> | null = null;

/**
 * Probe the installed agents and cache each one's help text in the store.
 * Fire-and-forget: never awaited on the startup path. Concurrent calls share
 * one in-flight run.
 */
export function prefetchAgentCommandHelp(): Promise<void> {
	if (prefetchInFlight) return prefetchInFlight;
	prefetchInFlight = (async () => {
		try {
			const statuses = await checkAllTools();
			await Promise.all(
				AGENT_ORDER.map(async (tool) => {
					const status = statuses.find((s) => s.tool === tool);
					if (!status?.installed) {
						setAgentCommandHelp(tool, "");
						return;
					}
					const help = await fetchAgentHelp(tool);
					setAgentCommandHelp(tool, help);
				}),
			);
		} catch {
			// best-effort — the /help overlay shows "fetching…" / falls back
		} finally {
			prefetchInFlight = null;
		}
	})();
	return prefetchInFlight;
}
