/**
 * Slash-command menu — the pure filter shared by the menu and handleSend's
 * Enter-guard (they must agree on the list), plus the store flags.
 */
import { describe, expect, test } from "bun:test";
import { filterSlashCommands, type SlashCommand } from "../../tui/components/SlashMenu";
import {
	setChatSlashMenuIndex,
	setChatSlashMenuOpen,
	state,
} from "../../tui/stores/appStore";

const CMDS: SlashCommand[] = [
	{ name: "/help", description: "Get help" },
	{ name: "/model", description: "Switch the model" },
	{ name: "/clear", description: "Clear the conversation" },
	{ name: "/context", description: "Manage context" },
	{ name: "/session", description: "Manage sessions" },
	{ name: "/share", description: "Share a conversation" },
	{ name: "/doctor", description: "Diagnose issues" },
];

describe("filterSlashCommands", () => {
	test("empty query lists every command", () => {
		expect(filterSlashCommands(CMDS, "/")).toEqual([...CMDS]);
	});

	test("prefix filters case-insensitively", () => {
		expect(filterSlashCommands(CMDS, "/he").map((c) => c.name)).toEqual(["/help"]);
		expect(filterSlashCommands(CMDS, "/CL").map((c) => c.name)).toEqual(["/clear"]);
	});

	test("no match yields an empty list", () => {
		expect(filterSlashCommands(CMDS, "/zzz")).toEqual([]);
	});

	test("matches on the full command including the slash", () => {
		expect(
			filterSlashCommands(
				[
					{ name: "/help", description: "h" },
					{ name: "help", description: "h" },
				],
				"/",
			).map((c) => c.name),
		).toEqual(["/help", "help"]);
	});
});

describe("slash menu store flags", () => {
	test("open flag defaults closed; close resets the index", () => {
		expect(state.chatSlashMenuOpen).toBe(false);
		setChatSlashMenuOpen(true);
		setChatSlashMenuIndex(3);
		expect(state.chatSlashMenuIndex).toBe(3);
		setChatSlashMenuOpen(false);
		expect(state.chatSlashMenuOpen).toBe(false);
		expect(state.chatSlashMenuIndex).toBe(0);
	});
});
