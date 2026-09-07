/**
 * Context-aware help — pressing `?` lands on the active tab's section. This pins
 * the pure mapping (helpSectionForTab) against the real KEYBINDINGS so a tab can't
 * silently lose its help section, and so the CFD section (added here) stays present.
 *
 * Also pins the shared-editor contract the app ships: Alt+V is the ONE global Vim
 * toggle (chat composer + every note editor), Ctrl+V is SYSTEM clipboard paste
 * (never a Vim toggle), the Chat Editor documents the complete text-object set,
 * and the Shared Note Editor section documents the note commands/surfaces
 * (Ctrl+S/:w/:q/:q!/:wq, Enter newline, n at Learn/Vault/History detail/Compare).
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
		["chat", "Chat"],
	];

	for (const [tab, titleFragment] of cases) {
		test(`${tab} lands on its own section ("${titleFragment}")`, () => {
			const idx = helpSectionForTab(tab, HELP_KEYBINDINGS);
			const group = HELP_KEYBINDINGS[idx];
			expect(group.title).toContain(titleFragment);
			expect(group.tabs).toContain(tab);
		});
	}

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
		for (const key of ["b / Shift+B", "Esc", "i / u", "Shift+D", "Shift+S", "[ / ]"]) expect(keys).toContain(key);
	});

	test("Alt+V is the GLOBAL vim toggle — the Chat row says it is app-wide", () => {
		const chat = HELP_KEYBINDINGS.find((g) => g.title === "Chat");
		const toggle = chat?.bindings.find((b) => b.key === "Alt+V");
		expect(toggle).toBeDefined();
		expect(toggle?.description).toMatch(/app-wide|note editors|everywhere/i);
	});

	test("the Chat section promises Ctrl+V as SYSTEM clipboard paste, not a toggle", () => {
		const chat = HELP_KEYBINDINGS.find((g) => g.title === "Chat");
		const paste = chat?.bindings.find((b) => b.key.includes("Ctrl+V"));
		expect(paste).toBeDefined();
		expect(paste?.description).toMatch(/paste|clipboard/i);
		expect(paste?.description).not.toMatch(/toggle/i);
	});

	test("no help section anywhere promises Ctrl+V as a vim toggle", () => {
		for (const group of HELP_KEYBINDINGS) {
			for (const binding of group.bindings) {
				if (!binding.key.includes("Ctrl+V")) continue;
				expect(binding.description.toLowerCase()).toMatch(/paste|clipboard/);
				expect(binding.description.toLowerCase()).not.toContain("toggle");
			}
		}
	});

	test("the Chat Editor section documents the COMPLETE text-object set", () => {
		const editor = HELP_KEYBINDINGS.find((g) => g.title === "Chat Editor (Vim)");
		expect(editor).toBeDefined();
		const row = editor?.bindings.find((b) => b.description.includes("Text objects"));
		expect(row).toBeDefined();
		const desc = row!.description;
		// inner/around word + WORD, all paired objects incl. <>, every quote,
		// and the b=() / B={} aliases.
		for (const token of ["w", "W", "(", ")", "[", "]", "{", "}", "<", ">", '"', "'", "`", "b", "B"]) {
			expect(desc).toContain(token);
		}
	});

	test("the Chat Editor documents rendered-row jumps and bounded counted puts", () => {
		const editor = HELP_KEYBINDINGS.find((group) => group.title === "Chat Editor (Vim)");
		expect(editor).toBeDefined();

		const jump = editor!.bindings.find((binding) => binding.key === "gg / G");
		expect(jump).toBeDefined();
		expect(jump!.description).toMatch(/first \/ last/i);
		expect(jump!.description).toMatch(/one-based/i);
		expect(jump!.description).toMatch(/rendered row/i);
		expect(jump!.description).toMatch(/visual/i);
		expect(jump!.description).toMatch(/d\/c\/y/i);

		const count = editor!.bindings.find((binding) => binding.key === "1-9");
		expect(count).toBeDefined();
		expect(count!.description).toContain("2_147_483_647");

		const put = editor!.bindings.find((binding) => binding.key === "p / P");
		expect(put).toBeDefined();
		expect(put!.description).toMatch(/explicit counted/i);
		expect(put!.description).toMatch(/4 MiB/i);
		expect(put!.description).toMatch(/UTF-16 text/i);
		expect(put!.description).toMatch(/atomic/i);
		expect(put!.description).toMatch(/uncounted/i);
	});

	test("a Shared Note Editor section documents note commands and surfaces", () => {
		const section = HELP_KEYBINDINGS.find((g) => g.title === "Shared Note Editor");
		expect(section).toBeDefined();

		const keys = section!.bindings.map((b) => b.key);
		expect(keys).toContain("n");
		expect(keys).toContain("Enter");
		expect(keys).toContain("Alt+V");
		expect(keys).toContain("Ctrl+V");
		expect(keys).toContain("Ctrl+S / :w");
		expect(keys).toContain(":q");
		expect(keys).toContain(":q!");
		expect(keys).toContain(":wq");
		expect(keys).toContain("empty save");

		// The n row names every surface that opens the editor.
		const nRow = section!.bindings.find((b) => b.key === "n");
		expect(nRow?.description).toMatch(/Learn/);
		expect(nRow?.description).toMatch(/Vault/);
		expect(nRow?.description).toMatch(/Compare/);
		expect(nRow?.description).toMatch(/detail/i);

		// Save/close semantics stay accurate.
		expect(
			section!.bindings.find((b) => b.key === "Ctrl+S / :w")?.description,
		).toMatch(/save/i);
		expect(
			section!.bindings.find((b) => b.key === "Ctrl+S / :w")?.description,
		).toMatch(/open/i);
		expect(section!.bindings.find((b) => b.key === ":q")?.description).toMatch(/clean|saved/i);
		expect(section!.bindings.find((b) => b.key === ":q!")?.description).toMatch(/discard/i);
		expect(section!.bindings.find((b) => b.key === ":wq")?.description).toMatch(/save/i);
		expect(section!.bindings.find((b) => b.key === ":wq")?.description).toMatch(/close/i);
		expect(section!.bindings.find((b) => b.key === "Enter")?.description).toMatch(/newline|multiline/i);
		expect(section!.bindings.find((b) => b.key === "Ctrl+V")?.description).toMatch(/clipboard|paste/i);
		expect(section!.bindings.find((b) => b.key === "empty save")?.description).toMatch(/clear|delete/i);
		expect(section!.bindings.find((b) => b.key === "Alt+V")?.description).toMatch(/global|app-wide/i);
	});

	test("Design and Vault live sections advertise n; overlays say when n works", () => {
		const design = HELP_KEYBINDINGS.find((g) => g.title === "Design Tab (geometry + inverse)");
		expect(design?.bindings.some((b) => b.key === "n")).toBe(true);

		const vault = HELP_KEYBINDINGS.find((g) => g.title === "Vault Tab");
		const vaultN = vault?.bindings.find((b) => b.key === "n");
		expect(vaultN?.description).toMatch(/note/i);

		const history = HELP_KEYBINDINGS.find((g) => g.title === "Design History (Shift+V)");
		expect(history).toBeDefined();
		expect(history?.bindings.find((b) => b.key === "n")?.description).toMatch(/detail/i);

		const compare = HELP_KEYBINDINGS.find((g) => g.title === "Design Compare (Shift+C)");
		expect(compare).toBeDefined();
		expect(compare?.bindings.find((b) => b.key === "n")?.description).toMatch(/A\/B|active/i);
	});

	test("the global Ctrl+C row keeps the editor transition + blocking-overlay caveat", () => {
		const commands = HELP_KEYBINDINGS.find((g) => g.title === "Commands");
		const ctrlC = commands?.bindings.find((b) => b.key === "Ctrl+c");
		expect(ctrlC?.description).toContain("overlay");
		expect(ctrlC?.description).toContain("insert");
		expect(ctrlC?.description).toContain("normal");
	});
});
