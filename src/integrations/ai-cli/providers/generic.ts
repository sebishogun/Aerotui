/**
 * Generic CLI agent provider.
 *
 * Drives any agent described in the registry (`agents.ts`) by spawning its binary
 * with the registry's headless args and streaming stdout/stderr back. Used for
 * Crush and pi; OpenCode and Claude Code keep their bespoke providers (richer
 * stage detection / arg building), but this could back them too.
 */

import type {
	AICliExecuteOptions,
	AICliProvider,
	AICliResponse,
	AICliStatus,
	AICliStreamCallbacks,
	AICliTool,
} from "../types";
import { getAgent } from "../agents";
import { checkTool, getInstallCommand } from "../checker";
import { serializeContextForPrompt, stripAnsi } from "../context";
import { runAgentCommand } from "../run-agent";

export class GenericCliAgentProvider implements AICliProvider {
	readonly tool: AICliTool;
	readonly displayName: string;

	constructor(tool: AICliTool) {
		this.tool = tool;
		this.displayName = getAgent(tool).displayName;
	}

	isInstalled(): Promise<AICliStatus> {
		return checkTool(this.tool);
	}

	getInstallCommand(): string {
		return getInstallCommand(this.tool);
	}

	/**
	 * The prompt to send. The agent keeps its own system prompt + conversation
	 * across runs (we pass --continue), so a continued turn is just the user's
	 * message; the first turn primes it with the current AeroTUI context.
	 */
	private buildPrompt(options: AICliExecuteOptions): string {
		if (options.continueSession) return options.prompt;
		let prompt = "";
		if (options.context) {
			const ctx = serializeContextForPrompt(options.context);
			if (ctx) prompt += `Current AeroTUI session context:\n${ctx}\n\n`;
		}
		return prompt + options.prompt;
	}

	async execute(options: AICliExecuteOptions): Promise<AICliResponse> {
		const status = await this.isInstalled();
		if (!status.installed) {
			return { success: false, error: `${this.displayName} is not installed. ${status.error}` };
		}
		if (options.signal?.aborted) return { success: false, error: "Command aborted" };
		const agent = getAgent(this.tool);
		const args = agent.headlessArgs(this.buildPrompt(options), options.model, options.continueSession, options.effort);
		try {
			// Drains stdout+stderr concurrently from spawn (awaiting exit first
			// deadlocks once the child outgrows the pipe buffer), bounded by the
			// same timeout/abort with process-TREE termination, resolving once.
			const result = await runAgentCommand({
				command: agent.command,
				args,
				cwd: options.cwd,
				env: { ...process.env, CI: "true" },
				timeout: options.timeout,
				signal: options.signal,
			});

			if (result.aborted) return { success: false, error: "Command aborted" };
			if (result.timedOut) return { success: false, error: "Command timed out" };
			if (!result.success) {
				const detail = result.error ?? result.stderr.trim();
				return {
					success: false,
					error: detail || `${this.displayName} exited with code ${result.exitCode ?? "unknown"}`,
				};
			}

			return { success: true, content: result.stdout.trim() } as AICliResponse;
		} catch (err) {
			return { success: false, error: err instanceof Error ? err.message : String(err) };
		}
	}

	async streamExecute(
		options: AICliExecuteOptions,
		callbacks: AICliStreamCallbacks,
	): Promise<void> {
		const status = await this.isInstalled();
		if (!status.installed) {
			callbacks.onError?.(new Error(`${this.displayName} is not installed. ${status.error}`));
			return;
		}
		if (options.signal?.aborted) {
			const reason = options.signal.reason;
			callbacks.onError?.(reason instanceof Error ? reason : new DOMException("Aborted", "AbortError"));
			return;
		}
		const agent = getAgent(this.tool);
		const args = agent.headlessArgs(this.buildPrompt(options), options.model, options.continueSession, options.effort);
		callbacks.onStageChange?.("thinking");
		try {
			const proc = Bun.spawn([agent.command, ...args], {
				cwd: options.cwd || process.cwd(),
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
				env: { ...process.env, CI: "true" },
			});
			const abortProcess = (): void => {
				proc.kill();
			};
			if (options.signal?.aborted) abortProcess();
			else options.signal?.addEventListener("abort", abortProcess, { once: true });

			let full = "";
			let responded = false;
			const pump = async (stream: ReadableStream<Uint8Array>, isErr: boolean) => {
				const reader = stream.getReader();
				const decoder = new TextDecoder();
				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						if (options.signal?.aborted) break;
						const text = stripAnsi(decoder.decode(value, { stream: true }));
						// stderr is usually progress/log noise; only surface stdout as content.
						if (isErr) continue;
						if (!responded) {
							responded = true;
							callbacks.onStageChange?.("responding");
						}
						full += text;
						callbacks.onToken?.(text);
					}
				} catch {
					/* stream closed */
				}
			};

			const timeout = options.timeout || 120000;
			let timeoutId: ReturnType<typeof setTimeout> | undefined;
			const timer = new Promise<never>((_, reject) => {
				timeoutId = setTimeout(() => {
					proc.kill();
					reject(new Error("Command timed out"));
				}, timeout);
			});
			const run = (async () => {
				await Promise.all([pump(proc.stdout, false), pump(proc.stderr, true)]);
				return proc.exited;
			})();

			let code: number;
			try {
				code = await Promise.race([run, timer]);
			} finally {
				// Clear the timer so a completed stream doesn't leave a 120s timeout
				// alive (event-loop leak + proc.kill() on a dead process).
				clearTimeout(timeoutId);
				options.signal?.removeEventListener("abort", abortProcess);
			}
			if (options.signal?.aborted) {
				const reason = options.signal.reason;
				callbacks.onError?.(reason instanceof Error ? reason : new DOMException("Aborted", "AbortError"));
			} else if (code === 0) {
				callbacks.onStageChange?.("idle");
				callbacks.onComplete?.({ success: true, content: full });
			} else {
				callbacks.onError?.(new Error(`${this.displayName} exited with code ${code}`));
			}
		} catch (err) {
			callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
		}
	}
}

export default GenericCliAgentProvider;
