/**
 * Slash-command menu — the pure filter shared by the menu and handleSend's
 * Enter-guard (they must agree on the list), plus the store flags.
 */
import { describe, expect, test } from "bun:test";
import { filterSlashCommands } from "../../tui/components/SlashMenu";
import {
	setChatSlashMenuIndex,
	setChatSlashMenuOpen,
	state,
} from "../../tui/stores/appStore";

const CMDS = ["/help", "/model", "/clear", "/context", "/session", "/share", "/doctor"] as const;

describe("filterSlashCommands", () => {
	test("empty query lists every command", () => {
		expect(filterSlashCommands(CMDS, "/")).toEqual([...CMDS]);
	});

	test("prefix filters case-insensitively", () => {
		expect(filterSlashCommands(CMDS, "/he")).toEqual(["/help"]);
		expect(filterSlashCommands(CMDS, "/CL")).toEqual(["/clear"]);
	});

	test("no match yields an empty list", () => {
		expect(filterSlashCommands(CMDS, "/zzz")).toEqual([]);
	});

	test("matches on the full command including the slash", () => {
		expect(filterSlashCommands(["/help", "help"], "/")).toEqual(["/help", "help"]);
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
