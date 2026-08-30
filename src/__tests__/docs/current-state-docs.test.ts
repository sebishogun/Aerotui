import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { HELP_KEYBINDINGS } from "../../tui/components/HelpOverlay";
import { TABS } from "../../tui/components/TabBar";

const repoRoot = path.resolve(import.meta.dir, "../../..");
const readRepoFile = (relativePath: string): string =>
	readFileSync(path.resolve(repoRoot, relativePath), "utf8");

describe("documentation and in-app guidance synchronization", () => {
	test("numeric headings in PANELS_GUIDE follow canonical TABS order and shortcuts", () => {
		const panelsGuide = readRepoFile("docs/guides/PANELS_GUIDE.md");
		const matches = [
			...panelsGuide.matchAll(/^##\s+(\d+)\s+[·\-]\s+([^\n—\-]+)/gm),
		];
		const headings = matches.map((m) => ({
			shortcut: m[1],
			title: m[2].trim(),
		}));

		expect(headings.length).toBe(TABS.length);
		expect(headings.map((h) => h.shortcut)).toEqual(
			TABS.map((t) => t.shortcut),
		);
		for (let i = 0; i < TABS.length; i++) {
			expect(headings[i].title.toLowerCase()).toContain(
				TABS[i].label.toLowerCase(),
			);
		}
	});

	test("Chat Help documents Ctrl+L clear", () => {
		const chatGroup = HELP_KEYBINDINGS.find((g) => g.title === "Chat");
		expect(chatGroup).toBeDefined();

		const ctrlL = chatGroup?.bindings.find(
			(b) => b.key === "Ctrl+L" || b.key.includes("Ctrl+L"),
		);
		expect(ctrlL).toBeDefined();
		expect(ctrlL?.description.toLowerCase()).toMatch(/clear/);
	});

	test("Vault source no longer contains 'Git tab (5)' and references Git tab (8)", () => {
		const vaultSource = readRepoFile("src/tui/tabs/VaultTab.tsx");
		expect(vaultSource).not.toContain("Git tab (5)");
		expect(vaultSource).toContain("Switch to Git tab (8)");
	});

	test("CFD source no longer contains stale condition shortcuts and displays 'j/k: condition · h/l: adjust'", () => {
		const cfdSource = readRepoFile("src/tui/tabs/CfdTab.tsx");
		expect(cfdSource).not.toContain("j/k: alpha");
		expect(cfdSource).not.toContain("h/l: iterations");
		expect(cfdSource).toContain("j/k: condition · h/l: adjust");
	});
});
