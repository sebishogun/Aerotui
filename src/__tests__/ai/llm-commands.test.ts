import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	LLM_SLASH_COMMANDS,
	exportChatTranscript,
	formatChatTranscriptMarkdown,
	formatLlmHelpMarkdown,
	parseLlmSlashCommand,
} from "../../chat/llm-commands";
import type { ChatMessage } from "../../core/types";

const tempDirs: string[] = [];
afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("built-in LLM slash commands", () => {
	test("parses known slash commands case-insensitively and ignores normal prompts or unknown commands", () => {
		expect(parseLlmSlashCommand("/context")).toEqual({ name: "/context", arg: "" });
		expect(parseLlmSlashCommand("  /MODEL   gpt-4.1  ")).toEqual({ name: "/model", arg: "gpt-4.1" });
		expect(parseLlmSlashCommand("/export")).toEqual({ name: "/export", arg: "" });
		expect(parseLlmSlashCommand("/clear")).toEqual({ name: "/clear", arg: "" });
		expect(parseLlmSlashCommand("/help")).toEqual({ name: "/help", arg: "" });
		expect(parseLlmSlashCommand("/unknown foo")).toBeNull();
		expect(parseLlmSlashCommand("What is NACA 2412?")).toBeNull();
	});

	test("formatLlmHelpMarkdown covers every registered LLM slash command", () => {
		const help = formatLlmHelpMarkdown();
		for (const cmd of LLM_SLASH_COMMANDS) {
			expect(help).toContain(cmd.name);
		}
	});

	test("formats and atomically exports a Markdown transcript with owner-private permissions", async () => {
		const messages: ChatMessage[] = [
			{ role: "user", content: "Compare NACA 2412 and NACA 0012", timestamp: new Date("2026-12-18T12:00:00Z") },
			{
				role: "assistant",
				author: "Google Gemini",
				content: "NACA 2412 has 2% camber, shifting CL0 positive.",
				timestamp: new Date("2026-12-18T12:00:05Z"),
			},
		];

		const md = formatChatTranscriptMarkdown(messages, {
			sessionName: "Wing Study",
			provider: "Google Gemini",
			model: "gemini-2.5-flash",
			exportedAt: new Date("2026-12-18T12:05:00Z"),
		});
		expect(md).toContain("# AeroTUI Chat Transcript — Wing Study");
		expect(md).toContain("- Provider: Google Gemini");
		expect(md).toContain("- Model: gemini-2.5-flash");
		expect(md).toContain("## You (2026-12-18T12:00:00.000Z)");
		expect(md).toContain("## Google Gemini (2026-12-18T12:00:05.000Z)");

		const dir = await mkdtemp(join(tmpdir(), "aerotui-chat-export-"));
		tempDirs.push(dir);
		const filePath = await exportChatTranscript(messages, {
			sessionName: "Wing Study",
			provider: "Google Gemini",
			model: "gemini-2.5-flash",
			exportDir: dir,
			exportedAt: new Date("2026-12-18T12:05:00Z"),
		});
		expect(filePath).toContain("aerotui-chat-wing-study-2026-12-18T12-05-00.md");
		expect(await readFile(filePath, "utf8")).toBe(md);
		if (process.platform !== "win32") {
			expect((await stat(filePath)).mode & 0o777).toBe(0o600);
		}
		await expect(exportChatTranscript([], { exportDir: dir })).rejects.toThrow("No messages to export");
	});
});
