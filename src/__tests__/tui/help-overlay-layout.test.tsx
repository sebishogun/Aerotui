/**
 * HelpOverlay LAYOUT regressions — rendered through the real OpenTUI Solid
 * reconciler, not data-length checks:
 *
 *  1. The section nav is a real scrollbox: the ACTIVE `> …` item is always
 *     inside the bordered viewport — bottom groups (CFD/Git/Command Mode) land
 *     there on open, and j/k navigation keeps it there. Nothing paints below
 *     the overlay's bottom border.
 *  2. Binding rows have no fixed height: long descriptions wrap and the FULL
 *     text is visible at 120 and 80 cols; key text never bleeds over the
 *     description column.
 *
 * Rows are located from setup.captureCharFrame() (the char grid); the overlay's
 * viewport is derived from its own top border and footer row, so the assertions
 * stay robust to exact height rounding. The active nav marker "> " only ever
 * appears on the ACTIVE item, and only inside the 20-col nav rail (descriptions
 * with "> " live in the content column), so a column-scoped search is unique.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { HelpOverlay, HELP_KEYBINDINGS } from "../../tui/components/HelpOverlay";
import { closeHelp, openHelp, setActiveTab } from "../../tui/stores/appStore";
import type { TabId } from "../../core/types";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	closeHelp();
});

/** Mount the real overlay with help open on `tab`, letting deferred scroll
 *  timers land (flush + real 10ms + flush — same settle as LearnOverlay tests).
 *  Any previous mount's renderer is destroyed first — multi-mount tests (e.g.
 *  80x24 chat then design) must never leak the earlier renderer. Store state is
 *  pinned per mount (activeTab feeds the landing section, helpOpen gates the
 *  overlay), so each mount renders deterministically. */
async function mountHelp(tab: TabId, width: number, height: number): Promise<void> {
	setup?.renderer.destroy?.();
	setup = undefined;
	setActiveTab(tab);
	openHelp();
	setup = await testRender(() => <HelpOverlay />, { width, height });
	await settle();
}

async function settle(): Promise<void> {
	await setup?.flush();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await setup?.flush();
}

function press(name: string, sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`OpenTUI did not parse key sequence ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

function frameRows(): string[] {
	return (setup?.captureCharFrame() ?? "").split("\n");
}

/** Locate the overlay's own top and bottom borders. */
function overlayRowRange(rows: string[]): { top: number; bottom: number } {
	const top = rows.findIndex((r) => r.includes("┌"));
	const bottom = rows.findIndex((r) => r.includes("└"));
	return {
		top: top >= 0 ? top : 0,
		bottom: bottom >= 0 ? bottom : rows.length - 1,
	};
}

/** Assert the ACTIVE nav marker (" > " in the 20-col rail) renders on a row
 *  inside the bordered viewport, and that row belongs to `title` (rail titles
 *  clip at ~10-19 cols when the rail scrollbar shows, so compare a short
 *  prefix). Dumps the frame on failure. */
function expectActiveNavVisible(title: string, label: string): void {
	const rows = frameRows();
	const idx = rows.findIndex((r) => r.slice(0, 20).includes("> "));
	const { top, bottom } = overlayRowRange(rows);
	if (idx < top || idx > bottom || !rows[idx]?.includes(title.slice(0, 6))) {
		throw new Error(
			`${label}: active nav item for "${title}" at row ${idx}, expected within ` +
				`[${top}, ${bottom}]\nframe:\n${rows.join("\n")}`,
		);
	}
}

/** Assert nothing paints below the overlay's footer row. */
function expectNothingBelowOverlay(): void {
	const rows = frameRows();
	const { bottom } = overlayRowRange(rows);
	for (let r = bottom + 1; r < rows.length; r++) {
		expect(rows[r]?.trim() ?? "", `row ${r} below the overlay must be empty`).toBe("");
	}
}

describe("HelpOverlay layout", () => {
	for (const [width, height] of [[80, 24], [100, 30], [120, 40], [160, 50]]) {
		test(`${width}x${height}: footer stays inside its border and all bindings can be paged`, async () => {
			await mountHelp("cfd", width, height);
			let rows = frameRows();
			const { top, bottom } = overlayRowRange(rows);
			const footer = rows.findIndex((row) => row.includes("j/k sections"));
			expect(footer, rows.join("\n")).toBeGreaterThan(top);
			expect(footer, rows.join("\n")).toBeLessThan(bottom);
			expect(rows[footer]).toContain("PgUp/PgDn scroll");
			expect(rows[bottom]).not.toContain("j/k");
			for (let index = 0; index < 20; index++) press("pagedown", "\u001b[6~");
			await settle();
			expect(setup!.captureCharFrame()).toContain("Powered by");
			expectActiveNavVisible("CFD Tab (OpenFOAM)", "after paging");
			press("k", "k");
			await settle();
			rows = frameRows();
			expect(rows.join("\n")).toContain("VSP Tab (OpenVSP)");
			expectActiveNavVisible("VSP Tab (OpenVSP)", "after changing section");
			for (let index = 0; index < 20; index++) press("pagedown", "\u001b[6~");
			await settle();
			for (let index = 0; index < 20; index++) press("pageup", "\u001b[5~");
			await settle();
			expect(setup!.captureCharFrame()).toContain("VSP Tab (OpenVSP)");
			expectNothingBelowOverlay();
		});
	}

	test("120x40: opening help on CFD/Git shows the active nav item inside the viewport", async () => {
		for (const [tab, title] of [["cfd", "CFD Tab (OpenFOAM)"], ["git", "Git Tab"]] as const) {
			await mountHelp(tab, 120, 40);
			expectActiveNavVisible(title, `open on ${tab}`);
		}
	});

	// This walks every section in both directions, settling and checking every
	// frame. Its total deadline is separate from each flush's bounded frame wait.
	test("120x40: j/k navigation keeps the active nav item visible and leaks nothing below the overlay", async () => {
		await mountHelp("design", 120, 40);
		expectActiveNavVisible("Design Tab (geometry + inverse)", "landing");

		const start = HELP_KEYBINDINGS.findIndex((g) => g.title === "Design Tab (geometry + inverse)");
		// Walk down to the last group, then back up to the first; the active
		// marker must stay inside the viewport after EVERY step.
		for (let i = start + 1; i < HELP_KEYBINDINGS.length; i++) {
			press("j", "j");
			await settle();
			expectActiveNavVisible(HELP_KEYBINDINGS[i]!.title, `after j → ${HELP_KEYBINDINGS[i]!.title}`);
		}
		expectNothingBelowOverlay();

		for (let i = HELP_KEYBINDINGS.length - 2; i >= 0; i--) {
			press("k", "k");
			await settle();
			expectActiveNavVisible(HELP_KEYBINDINGS[i]!.title, `after k → ${HELP_KEYBINDINGS[i]!.title}`);
		}
		expectNothingBelowOverlay();
	}, 30_000);

	test("80x30: the Chat section wraps long descriptions completely with no key bleed", async () => {
		await mountHelp("chat", 80, 30);
		expectActiveNavVisible("Chat", "nav");

		// Descriptions wrap at the row width, so assert per-line fragments —
		// the LAST fragment of each proves the full text is visible (nothing
		// height-clipped).
		const frame = setup!.captureCharFrame();
		// The shortened stop key fits the key column…
		expect(frame).toContain("Esc/Ctrl+C/Stop");
		// …and every description is fully visible (wrapped, never height-clipped).
		expect(frame).toContain("Stop a running");
		expect(frame).toContain("partial output");
		expect(frame).toContain("Toggle Vim editing");
		expect(frame).toContain("app-wide");
		expect(frame).toContain("every note editor)");
		expect(frame).toContain("Paste the system");
		expect(frame).toContain("clipboard (insert");
		expect(frame).toContain("mode)");
		expect(frame).toContain("Send the prompt");
	});

	test("80x24: small terminals keep the active nav item and the full Chat text visible", async () => {
		await mountHelp("chat", 80, 24);
		expectActiveNavVisible("Chat", "nav");
		expect(setup!.captureCharFrame()).toContain("clipboard (insert");

		// Deep group at a short viewport: scroll-into-view must bring it in.
		await mountHelp("design", 80, 24);
		expectActiveNavVisible("Design Tab (geometry + inverse)", "nav (deep group)");
	});
});
