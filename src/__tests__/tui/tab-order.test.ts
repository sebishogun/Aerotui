/**
 * Tab order is the single source of truth in TabBar.TABS; the App.tsx number-key
 * switches and the CommandMode `:N` aliases mirror it by hand. This locks the
 * canonical order so a future edit to one place that forgets the others trips a
 * test instead of shipping a mismatched UI. Workflow grouping, Git last.
 */
import { describe, expect, it } from "bun:test";
import { TABS } from "../../tui/components/TabBar";

const EXPECTED = [
	"airfoils",
	"analysis",
	"design",
	"vsp",
	"cfd",
	"vault",
	"chat",
	"git",
] as const;

describe("tab order (TabBar.TABS — canonical)", () => {
	it("matches the workflow-grouped order, Git last", () => {
		expect(TABS.map((t) => t.id)).toEqual([...EXPECTED]);
	});

	it("binds number keys 1..8 in order", () => {
		expect(TABS.map((t) => t.shortcut)).toEqual([
			"1",
			"2",
			"3",
			"4",
			"5",
			"6",
			"7",
			"8",
		]);
	});

	it("has all eight tabs exactly once (no dupes, none dropped)", () => {
		const ids = TABS.map((t) => t.id);
		expect(new Set(ids).size).toBe(8);
		expect(new Set(ids)).toEqual(new Set(EXPECTED));
	});

	it("ends on Git and starts on Airfoils", () => {
		expect(TABS[0].id).toBe("airfoils");
		expect(TABS[TABS.length - 1].id).toBe("git");
	});
});
