/**
 * Agent command/help prefetch — the chat's `/help` shows the agent's OWN help
 * text, fetched in the background at app start and after agent detection,
 * never on the interactive path or blocking startup.
 *
 * The prefetch is best-effort: a missing binary or a slow run yields "" and
 * the UI falls back to "fetching…" / the static slash-command list.
 */
import { getAgent, AGENT_ORDER } from "./agents";
import type { AICliTool } from "./types";
import { setAgentCommandHelp } from "../../tui/stores/appStore";

/** Cap per-tool help text — opencode --help is small, but be safe. */
const HELP_TEXT_CAP = 8000;
const HELP_TIMEOUT_MS = 5_000;

/** Fetch one agent's `--help` text (async spawn, non-blocking). */
export async function fetchAgentHelp(
	tool: AICliTool,
	timeoutMs = HELP_TIMEOUT_MS,
): Promise<string> {
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		const agent = getAgent(tool);
		const proc = Bun.spawn([agent.command, "--help"], {
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, CI: "true" },
		});
		const stdout = new Response(proc.stdout).text();
		const stderr = new Response(proc.stderr).text();
		const exited = await Promise.race([
			proc.exited,
			new Promise<null>((resolve) => {
				timeout = setTimeout(() => {
					proc.kill();
					resolve(null);
				}, timeoutMs);
			}),
		]);
		if (exited === null || exited !== 0) return "";
		const [stdoutText, stderrText] = await Promise.all([stdout, stderr]);
		const text = `${stdoutText}\n${stderrText}`.trim();
		return text.length > HELP_TEXT_CAP ? text.slice(0, HELP_TEXT_CAP) : text;
	} catch {
		return "";
	} finally {
		if (timeout) clearTimeout(timeout);
	}
}

/** Dedupe concurrent prefetches (App startup + first chat visit can overlap). */
let prefetchInFlight: Promise<void> | null = null;

/**
 * Fetch each agent's help text and cache it in the store.
 * Fire-and-forget: never awaited on the startup path. Concurrent calls share
 * one in-flight run.
 */
export function prefetchAgentCommandHelp(): Promise<void> {
	if (prefetchInFlight) return prefetchInFlight;
	prefetchInFlight = (async () => {
		try {
			await Promise.all(
				AGENT_ORDER.map(async (tool) => {
					// fetchAgentHelp already maps a missing binary/non-zero exit to "";
					// probing `which` + `--version` first only doubles process startup.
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
