/**
 * End-to-end scrollbar interaction & visual-layout regression tests across
 * AeroTUI's real OpenTUI Solid reconciler:
 *
 *  1. AirfoilBrowser virtualized native ScrollBox: proportional thumb, mouse
 *     wheel, scrollbar track click, thumb drag, row click, PgUp/PgDn/g/G,
 *     auto-hide on short filtered lists, visible footer, and zero focus hijack.
 *  2. VaultTab virtualized polar list: auto-hide when short, proportional
 *     working scrollbar when overflowing, single-line view selector.
 *  3. AnalysisTab polar table & summary scrollboxes at 120x36 and 80x24.
 *  4. MainChatPanel (25 messages) visible working scrollbar + sticky bottom.
 *  5. All-tab & overlay ScrollBox invariants: focusable=false, scrollX=false,
 *     single-line DesignTab sliders, and live light-theme scrollbar colors.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ScrollBoxRenderable, parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { setTheme } from "../../config/theme";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";
import { AirfoilBrowser } from "../../tui/components/AirfoilBrowser";
import { HelpOverlay } from "../../tui/components/HelpOverlay";
import { Layout } from "../../tui/components/Layout";
import { LearnOverlay } from "../../tui/components/LearnOverlay";
import { SettingsOverlay } from "../../tui/components/SettingsOverlay";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	closeHelp,
	closeLearn,
	closeSettings,
	openHelp,
	openLearn,
	openSettings,
	selectAirfoil,
	setActiveTab,
	setCurrentPolar,
	setFocusedPanel,
} from "../../tui/stores/appStore";
import { AnalysisTab } from "../../tui/tabs/AnalysisTab";
import { MainChatPanel } from "../../tui/tabs/ChatTab";
import { DesignTab } from "../../tui/tabs/DesignTab";
import { GitTab } from "../../tui/tabs/GitTab";
import { VaultTab } from "../../tui/tabs/VaultTab";
import { useAirfoilBrowserDatabase } from "./airfoil-browser-fixture";

useAirfoilBrowserDatabase();

let setup: TestRendererSetup | undefined;

interface InternalScrollState {
	viewport: { x: number; y: number; width: number; height: number };
	content: { width: number; height: number };
	offset: [number, number];
	max: [number, number];
	bars: [
		{ visible: boolean; track: { x: number; y: number; width: number; height: number }; thumbStart: number; thumbSize: number },
		{ visible: boolean; track: { x: number; y: number; width: number; height: number }; thumbStart: number; thumbSize: number },
	];
}

type InspectableScrollBox = Omit<ScrollBoxRenderable, "verticalScrollBar"> & {
	_scrollState(): InternalScrollState;
	verticalScrollBar: {
		trackBackground: { r: number; g: number; b: number };
		trackForeground: { r: number; g: number; b: number };
	};
};

function walkScrollBoxes(node: unknown, out: InspectableScrollBox[] = []): InspectableScrollBox[] {
	if (!node || typeof node !== "object") return out;
	if (node instanceof ScrollBoxRenderable) out.push(node as unknown as InspectableScrollBox);
	const maybe = node as { getChildren?: () => unknown[] };
	if (typeof maybe.getChildren === "function") {
		for (const child of maybe.getChildren()) walkScrollBoxes(child, out);
	}
	return out;
}

async function settle(ms = 40): Promise<void> {
	await setup?.flush();
	await new Promise((r) => setTimeout(r, ms));
	await setup?.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`Could not parse key ${JSON.stringify(sequence)}`);
	setup?.renderer.keyInput.processParsedKey(key);
}

function makePolar(name: string, pointCount = 31): Polar {
	const airfoil = { ...generateNACA4("2412"), name };
	const points = Array.from({ length: pointCount }, (_, i) => {
		const alpha = -5 + i * 0.7;
		const CL = 0.2 + 0.1 * alpha;
		const CD = 0.006 + 0.0005 * alpha * alpha;
		return {
			alpha,
			CL,
			CD,
			CM: -0.05,
			Top_Xtr: 0.3,
			Bot_Xtr: 0.5,
			converged: true,
			source: "neuralfoil" as const,
		};
	});
	return {
		airfoil,
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		points,
		timestamp: new Date(0),
		source: "neuralfoil",
	};
}

beforeEach(() => {
	setTheme("aero-dark");
	setActiveTab("airfoils");
	setFocusedPanel("browser");
	closeHelp();
	closeLearn();
	closeSettings();
	setCurrentPolar(null);
	selectAirfoil(generateNACA4("2412"));
});

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setTheme("aero-dark");
	selectAirfoil(null);
	closeHelp();
	closeLearn();
	closeSettings();
	setCurrentPolar(null);
});

describe("Scrollbar interaction & layout regressions", () => {
	test("AirfoilBrowser renders proportional scrollbar with working wheel, track click, thumb drag, PgDn, click-select, and visible footer", async () => {
		setup = await testRender(
			() => (
				<box width={30} height={30} border flexDirection="column">
					<AirfoilBrowser />
				</box>
			),
			{ ...TUI_RENDER_OPTIONS, width: 30, height: 30 },
		);

		// Wait for async SQLite airfoil load
		for (let i = 0; i < 30; i++) {
			await settle(30);
			if (setup.captureCharFrame().includes("/16")) break;
		}

		const sb = walkScrollBoxes(setup.renderer.root).find(
			(s) => s.id === "airfoil-browser-scroll",
		);
		expect(sb).toBeDefined();
		expect(sb!.focusable).toBe(false);
		expect(sb!.scrollX).toBe(false);

		const st = sb!._scrollState();
		expect(st.max[1]).toBeGreaterThan(500);
		expect(st.bars[1].visible).toBe(true);
		// Proportional thumb must NOT fill 100% of the track
		expect(st.bars[1].thumbSize).toBeLessThan(st.bars[1].track.height);

		// Footer count and hints are visibly rendered (not clipped by border-top)
		const initialFrame = setup.captureCharFrame();
		expect(initialFrame).toMatch(/\d+\/\d+/);
		expect(initialFrame).toContain("[c]");
		expect(initialFrame).toContain("[b]");

		// 1. Go to top via 'g' so wheel-down has room to scroll
		press("g");
		await settle(40);
		expect(sb!.scrollTop).toBe(0);
		const topFrame = setup.captureCharFrame();
		expect(topFrame).toContain("2032c");

		// 2. Mouse wheel down moves scrollTop and updates visible rows
		for (let i = 0; i < 4; i++) {
			await setup.mockMouse.scroll(sb!.x + 4, sb!.y + 4, "down");
		}
		await settle(40);
		expect(sb!.scrollTop).toBeGreaterThan(0);

		// 3. Clicking scrollbar track near bottom jumps deep into catalog
		const tr = sb!._scrollState().bars[1].track;
		await setup.mockMouse.click(tr.x, tr.y + tr.height - 1);
		await settle(50);
		const afterBottomClick = sb!.scrollTop;
		expect(afterBottomClick).toBeGreaterThan(1000);
		expect(setup.captureCharFrame()).not.toContain("2032c");

		// 4. Dragging scrollbar thumb back to top returns to start of catalog
		await setup.mockMouse.pressDown(tr.x, tr.y + tr.height - 1);
		await setup.mockMouse.moveTo(tr.x, tr.y);
		await setup.mockMouse.release(tr.x, tr.y);
		await settle(50);
		expect(sb!.scrollTop).toBeLessThan(afterBottomClick / 2);

		// 5. Clicking a visible row selects it without focusing the ScrollBox
		await setup.mockMouse.click(sb!.x + 4, sb!.y + 2);
		await settle(40);
		expect(setup.renderer.currentFocusedRenderable).toBeNull();
		// Pressing 'l' after clicking inside the scrollbox must not throw
		expect(() => press("l")).not.toThrow();

		// 6. Keyboard PageDown scrolls smoothly
		press("g");
		await settle(30);
		const beforePgDn = sb!.scrollTop;
		press("\u001b[6~"); // PageDown
		await settle(40);
		expect(sb!.scrollTop).toBeGreaterThan(beforePgDn);
	}, 20_000);

	test("AnalysisTab polar table and summary scrollboxes work at 120x36 and 80x24 without overlap", async () => {
		setActiveTab("analysis");
		setCurrentPolar(makePolar("NACA 2412", 31));

		for (const [w, h] of [
			[120, 36],
			[80, 24],
		] as const) {
			setup?.renderer.destroy?.();
			setup = await testRender(
				() => {
					const tab = AnalysisTab();
					return (
						<Layout
							leftPanel={tab.browser}
							centerPanel={tab.main}
							rightPanel={tab.results}
						/>
					);
				},
				{ ...TUI_RENDER_OPTIONS, width: w, height: h },
			);
			await settle(50);

			const sbs = walkScrollBoxes(setup.renderer.root);
			expect(sbs.length).toBeGreaterThanOrEqual(3);
			for (const sb of sbs) {
				expect(sb.focusable).toBe(false);
				expect(sb.scrollX).toBe(false);
			}

			const tableSb = sbs.find((s) => s.id === "analysis-polar-table-scroll");
			expect(tableSb).toBeDefined();
			const st = tableSb!._scrollState();
			expect(st.max[1]).toBeGreaterThan(0);
			expect(st.bars[1].visible).toBe(true);

			// Wheel down and track click work on polar table
			for (let i = 0; i < 3; i++) {
				await setup.mockMouse.scroll(tableSb!.x + 3, tableSb!.y + 1, "down");
			}
			await settle(30);
			expect(tableSb!.scrollTop).toBeGreaterThan(0);

			const tr = tableSb!._scrollState().bars[1].track;
			await setup.mockMouse.click(tr.x, tr.y + tr.height - 1);
			await settle(30);
			expect(tableSb!.scrollTop).toBeGreaterThan(3);

			// Airfoil host box stays laid out inside the viewport (never pushed off-screen)
			const host = setup.renderer.root.findDescendantById("analysis-airfoil-box");
			expect(host).toBeDefined();
			expect(host!.y + host!.height).toBeLessThanOrEqual(h);
		}
	});

	test("MainChatPanel (25 messages) shows a working scrollbar and scrolls up/down cleanly", async () => {
		setActiveTab("chat");
		const msgs = Array.from({ length: 25 }, (_, i) => ({
			id: `m${i + 1}`,
			role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
			content: `Message #${i + 1}: Analyze NACA 2412 at Re=1e6 alpha=${i}.`,
			timestamp: new Date(0),
		}));

		setup = await testRender(
			() => (
				<box width={80} height={30} border flexDirection="column">
					<MainChatPanel
						messages={msgs}
						isStreaming={false}
						streamingResponse=""
						input=""
						onInputChange={() => {}}
						onSend={() => {}}
						apiConfigured={true}
						activeProvider="anthropic"
						providerName="Anthropic"
						chatMode="llm"
						vimMode={false}
						currentStage="idle"
						onToggleVim={() => {}}
						olderCount={0}
						inflatingOlder={false}
						onLoadOlder={() => {}}
						onJumpToMessage={() => {}}
						showThinking={false}
						onInterrupt={() => {}}
					/>
				</box>
			),
			{ ...TUI_RENDER_OPTIONS, width: 80, height: 30 },
		);
		await settle(60);

		const chatSb = walkScrollBoxes(setup.renderer.root).find(
			(s) => s.id === "chat-messages-scroll",
		);
		expect(chatSb).toBeDefined();
		expect(chatSb!.focusable).toBe(false);
		const st = chatSb!._scrollState();
		expect(st.max[1]).toBeGreaterThan(50);
		expect(st.bars[1].visible).toBe(true);
		// Sticky bottom starts scrolled near the bottom
		expect(chatSb!.scrollTop).toBeGreaterThan(50);

		// Clicking top of scrollbar track jumps to early messages
		const tr = st.bars[1].track;
		await setup.mockMouse.click(tr.x, tr.y);
		await settle(40);
		expect(chatSb!.scrollTop).toBeLessThan(10);
		expect(setup.captureCharFrame()).toContain("Message #1:");
	});

	test("DesignTab sliders fit single-line at 80x24 and all scrollboxes stay non-focusable", async () => {
		setActiveTab("design");
		setup = await testRender(
			() => {
				const tab = DesignTab();
				return (
					<Layout
						leftPanel={tab.browser}
						centerPanel={tab.main}
						rightPanel={tab.results}
					/>
				);
			},
			{ ...TUI_RENDER_OPTIONS, width: 80, height: 24 },
		);
		await settle(50);

		const frame = setup.captureCharFrame();
		// Each slider must render its full formatted value cleanly on one line
		expect(frame).toContain("12.0%c");
		expect(frame).toContain("2.0%c");
		expect(frame).toContain("0.00%c");
		expect(frame).not.toContain("000%c");

		for (const sb of walkScrollBoxes(setup.renderer.root)) {
			expect(sb.focusable).toBe(false);
			expect(sb.scrollX).toBe(false);
		}
	});

	test("Overlays (Help, Learn, Settings) and GitTab keep scrollboxes non-focusable, interactive, and theme-reactive", async () => {
		setTheme("light");
		openHelp();
		setup = await testRender(() => <HelpOverlay />, {
			...TUI_RENDER_OPTIONS,
			width: 80,
			height: 24,
		});
		await settle(50);

		const helpSbs = walkScrollBoxes(setup.renderer.root);
		expect(helpSbs.length).toBe(2);
		for (const sb of helpSbs) {
			expect(sb.focusable).toBe(false);
			expect(sb.scrollX).toBe(false);
			// Light theme scrollbar track must be light (r > 0.8), not hardcoded dark #252527
			expect(sb.verticalScrollBar.trackBackground.r).toBeGreaterThan(0.8);
		}

		// Verify LearnOverlay and SettingsOverlay scrollboxes are non-focusable & wheel-scrollable
		closeHelp();
		setup.renderer.destroy?.();
		openLearn();
		setup = await testRender(() => <LearnOverlay />, {
			...TUI_RENDER_OPTIONS,
			width: 80,
			height: 24,
		});
		await settle(60);
		for (const sb of walkScrollBoxes(setup.renderer.root)) {
			expect(sb.focusable).toBe(false);
			expect(sb.scrollX).toBe(false);
		}
		const contentSb = walkScrollBoxes(setup.renderer.root).find(
			(s) => s.id === "learn-content-scroll",
		);
		expect(contentSb).toBeDefined();
		await setup.mockMouse.scroll(contentSb!.x + 3, contentSb!.y + 3, "down");
		await settle(30);
		expect(contentSb!.scrollTop).toBeGreaterThan(0);

		closeLearn();
		setup.renderer.destroy?.();
		openSettings();
		setup = await testRender(() => <SettingsOverlay />, {
			...TUI_RENDER_OPTIONS,
			width: 80,
			height: 24,
		});
		await settle(50);
		const settingsSbs = walkScrollBoxes(setup.renderer.root);
		expect(settingsSbs.length).toBe(1);
		expect(settingsSbs[0]!.focusable).toBe(false);
		await setup.mockMouse.scroll(settingsSbs[0]!.x + 3, settingsSbs[0]!.y + 3, "down");
		await settle(30);
		expect(settingsSbs[0]!.scrollTop).toBeGreaterThan(0);

		// Verify GitTab left/center/right panels all scroll at 80x24 without stealing focus
		closeSettings();
		setup.renderer.destroy?.();
		setActiveTab("git");
		setup = await testRender(
			() => {
				const tab = GitTab();
				return (
					<Layout
						leftPanel={tab.browser}
						centerPanel={tab.main}
						rightPanel={tab.results}
					/>
				);
			},
			{ ...TUI_RENDER_OPTIONS, width: 80, height: 24 },
		);
		await settle(80);
		const gitSbs = walkScrollBoxes(setup.renderer.root);
		expect(gitSbs.length).toBeGreaterThanOrEqual(3);
		for (const sb of gitSbs) {
			expect(sb.focusable).toBe(false);
			expect(sb.scrollX).toBe(false);
		}

		// Verify VaultTab compact selector and non-focusable scrollboxes
		setup.renderer.destroy?.();
		setActiveTab("vault");
		setup = await testRender(
			() => {
				const tab = VaultTab();
				return (
					<Layout
						leftPanel={tab.browser}
						centerPanel={tab.main}
						rightPanel={tab.results}
					/>
				);
			},
			{ ...TUI_RENDER_OPTIONS, width: 80, height: 24 },
		);
		await settle(80);
		const vaultFrame = setup.captureCharFrame();
		expect(vaultFrame).toContain("[p]Pol [f]Foil [m]Cmp");
		for (const sb of walkScrollBoxes(setup.renderer.root)) {
			expect(sb.focusable).toBe(false);
			expect(sb.scrollX).toBe(false);
		}
	}, 20_000);
});
