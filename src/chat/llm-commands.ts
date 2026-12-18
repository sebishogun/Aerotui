/**
 * Built-in slash commands for direct LLM Chat mode (/context, /model, /export, /clear, /help).
 * Kept pure and UI-independent so command parsing, transcript formatting, and file export
 * are exhaustively unit-tested without launching the TUI.
 */

import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ToolApprovalPolicy } from "../ai/tools";
import { getDataDir } from "../core/paths";
import type { ChatMessage } from "../core/types";
import type { SlashCommand } from "../tui/components/SlashMenu";

export const LLM_SLASH_COMMANDS: readonly SlashCommand[] = Object.freeze([
	{ name: "/context", description: "Show live workspace context (airfoil, polar, CFD, FEA, VSP)" },
	{ name: "/model", description: "Show or switch the active LLM model (/model <id>)" },
	{ name: "/tools", description: "Configure built-in tool approval (/tools [ask|auto|off])" },
	{ name: "/export", description: "Export this chat transcript to Markdown" },
	{ name: "/clear", description: "Clear conversation and start a fresh session" },
	{ name: "/help", description: "List built-in LLM chat slash commands" },
]);

export interface ParsedLlmSlashCommand {
	readonly name: "/context" | "/model" | "/tools" | "/export" | "/clear" | "/help";
	readonly arg: string;
}

/** Parse `/tools <arg>` into a canonical tool-approval policy, or null if unrecognized. */
export function parseToolPolicyArg(arg: string): ToolApprovalPolicy | null {
	switch (arg.trim().toLowerCase()) {
		case "ask":
		case "confirm":
		case "prompt":
			return "ask";
		case "auto":
		case "auto-read":
		case "read":
			return "auto-read";
		case "off":
		case "disable":
		case "disabled":
		case "none":
			return "off";
		default:
			return null;
	}
}

export function formatToolPolicyLabel(policy: ToolApprovalPolicy): string {
	switch (policy) {
		case "ask":
			return "ask (confirm every tool call)";
		case "auto-read":
			return "auto-read (auto-allow read/analysis; always confirm vault writes)";
		case "off":
			return "off (built-in tools disabled)";
	}
}

const KNOWN_COMMANDS = new Set<string>(LLM_SLASH_COMMANDS.map((c) => c.name));

/** Parse an LLM-mode slash command line (e.g. "/model gpt-4.1"), or null for normal prompts. */
export function parseLlmSlashCommand(input: string): ParsedLlmSlashCommand | null {
	const trimmed = input.trim();
	if (!trimmed.startsWith("/")) return null;
	const spaceIdx = trimmed.search(/\s/);
	const rawName = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
	if (!KNOWN_COMMANDS.has(rawName)) return null;
	const arg = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
	return {
		name: rawName as ParsedLlmSlashCommand["name"],
		arg,
	};
}

export interface TranscriptExportMetadata {
	sessionName?: string;
	provider?: string;
	model?: string;
	exportedAt?: Date;
}

/** Format a Chat conversation as a clean, shareable Markdown transcript. */
export function formatChatTranscriptMarkdown(
	messages: readonly ChatMessage[],
	meta: TranscriptExportMetadata = {},
): string {
	const now = meta.exportedAt ?? new Date();
	const lines: string[] = [
		`# AeroTUI Chat Transcript${meta.sessionName ? ` — ${meta.sessionName}` : ""}`,
		"",
		`- Exported: ${now.toISOString()}`,
	];
	if (meta.provider) lines.push(`- Provider: ${meta.provider}`);
	if (meta.model) lines.push(`- Model: ${meta.model}`);
	lines.push(`- Messages: ${messages.length}`, "", "---", "");

	for (const message of messages) {
		const author = message.role === "user" ? "You" : (message.author ?? "Assistant");
		const ts =
			message.timestamp instanceof Date && Number.isFinite(message.timestamp.getTime())
				? ` (${message.timestamp.toISOString()})`
				: "";
		lines.push(`## ${author}${ts}`, "", message.content.trimEnd(), "");
	}
	return `${lines.join("\n").trimEnd()}\n`;
}

function safeSlug(input: string): string {
	return (
		input
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "chat"
	);
}

/** Write a Markdown chat transcript atomically into AEROTUI_HOME/exports (or custom dir). */
export async function exportChatTranscript(
	messages: readonly ChatMessage[],
	meta: TranscriptExportMetadata & { exportDir?: string } = {},
): Promise<string> {
	if (messages.length === 0) {
		throw new Error("No messages to export");
	}
	const exportedAt = meta.exportedAt ?? new Date();
	const dir = meta.exportDir ?? join(getDataDir(), "exports");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const stamp = exportedAt.toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const slug = safeSlug(meta.sessionName ?? "session");
	const filePath = join(dir, `aerotui-chat-${slug}-${stamp}.md`);
	const markdown = formatChatTranscriptMarkdown(messages, { ...meta, exportedAt });
	const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	try {
		await writeFile(tmp, markdown, { encoding: "utf8", mode: 0o600, flag: "wx" });
		await rename(tmp, filePath);
	} catch (err) {
		await rm(tmp, { force: true }).catch(() => {});
		throw err;
	}
	return filePath;
}

/** Human-readable reference for `/help` in LLM mode. */
export function formatLlmHelpMarkdown(): string {
	const rows = LLM_SLASH_COMMANDS.map((c) => `- \`${c.name}\` — ${c.description}`);
	return [
		"**Built-in LLM Slash Commands**",
		"",
		...rows,
		"",
		"Use `Tab` in the Browser panel to switch between AI CLI agents and LLM providers, `Ctrl+L` to clear, and `Esc` to interrupt streaming.",
	].join("\n");
}
