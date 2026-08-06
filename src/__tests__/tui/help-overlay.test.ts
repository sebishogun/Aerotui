/**
 * Context-aware help — pressing `?` lands on the active tab's section. This pins
 * the pure mapping (helpSectionForTab) against the real KEYBINDINGS so a tab can't
 * silently lose its help section, and so the CFD section (added here) stays present.
 */
import { describe, expect, test } from "bun:test";
import type { TabId } from "../../core/types";
import { HELP_KEYBINDINGS, helpSectionForTab } from "../../tui/components/HelpOverlay";

describe("helpSectionForTab", () => {
	// Each tab → a keyword expected in the landing group's title.
	const cases: Array<[TabId, string]> = [
		["airfoils", "Airfoil Browser"],
		["analysis", "Analysis (Analysis tab)"],
		["design", "Design Tab"],
		["vsp", "VSP Tab"],
		["cfd", "CFD Tab"],
		["vault", "Vault Tab"],
		["git", "Git Tab"],
	];

	for (const [tab, titleFragment] of cases) {
		test(`${tab} lands on its own section ("${titleFragment}")`, () => {
			const idx = helpSectionForTab(tab, HELP_KEYBINDINGS);
			const group = HELP_KEYBINDINGS[idx];
			expect(group.title).toContain(titleFragment);
			expect(group.tabs).toContain(tab);
		});
	}

	test("an untagged tab (chat) falls back to the first section (Navigation)", () => {
		expect(helpSectionForTab("chat", HELP_KEYBINDINGS)).toBe(0);
		expect(HELP_KEYBINDINGS[0].tabs).toBeUndefined();
	});

	test("every tab returns a valid, in-range index", () => {
		const tabs: TabId[] = ["airfoils", "analysis", "design", "vsp", "cfd", "vault", "git", "chat"];
		for (const t of tabs) {
			const idx = helpSectionForTab(t, HELP_KEYBINDINGS);
			expect(idx).toBeGreaterThanOrEqual(0);
			expect(idx).toBeLessThan(HELP_KEYBINDINGS.length);
		}
	});

	test("the CFD section exists with the real solver bindings (r/p/f/v)", () => {
		const cfd = HELP_KEYBINDINGS.find((g) => g.title.includes("CFD Tab"));
		expect(cfd).toBeDefined();
		const keys = cfd?.bindings.map((b) => b.key) ?? [];
		expect(keys).toContain("r");
		expect(keys).toContain("p");
		expect(keys).toContain("f");
		expect(keys).toContain("v");
	});
});
