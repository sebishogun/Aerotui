import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { resetChatStore } from "../../../tests/golden/renderFrame";
import {
	engageFocusedPanelFromKeyboard,
	focusAndEngagePanel,
	setActiveTab,
	setEditorVimMode,
	setFocusedPanel,
	setInputMode,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";
import { handleGlobalVimModeKey } from "../../tui/global-interrupt-keys";
import { MainChatPanel } from "../../tui/tabs/ChatTab";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	setInputMode(false);
	setEditorVimMode(false);
	resetChatStore();
	// resetChatStore publishes "Display: braille" — clear it LAST.
	setStatusMessage(null);
	// Restore the real clock (the double-Esc tests mock Date.now()).
	setSystemTime();
});

function EngagementHarness(props: { onSend: () => void }) {
	// Mirror App's global routing: Alt+V is handled BEFORE the panel handlers
	// (registration order) and stops propagation so nothing double-toggles.
	useKeyboard((key) => {
		if (handleGlobalVimModeKey(key)) return;
	});
	useKeyboard((key) => {
		if (key.name === "return" && engageFocusedPanelFromKeyboard()) key.stopPropagation();
	});

	return (
		<box width={120} height={40} flexDirection="column">
			<MainChatPanel
				messages={[]}
				isStreaming={false}
				streamingResponse=""
				input="saved draft"
				onInputChange={() => {}}
				onSend={props.onSend}
				apiConfigured={true}
				activeProvider={null}
				providerName=""
				chatMode="llm"
				vimMode={state.editorVimMode}
				currentStage="idle"
				onToggleVim={() => {
					const next = !state.editorVimMode;
					setEditorVimMode(next);
					setStatusMessage(next ? "Vim mode ON" : "Vim mode OFF");
				}}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={() => {}}
				onJumpToMessage={() => {}}
				showThinking={false}
				onInterrupt={() => {}}
			/>
		</box>
	);
}

function NonChatEngagementHarness(props: { onEnter: () => void }) {
	useKeyboard((key) => {
		if (key.name === "return" && engageFocusedPanelFromKeyboard()) key.stopPropagation();
	});
	useKeyboard((key) => {
		if (key.name === "return") props.onEnter();
	});
	return <text>non-chat panel</text>;
}

function press(
	name: string,
	sequence: string,
	mods: { ctrl?: boolean; meta?: boolean; option?: boolean } = {},
): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence,
		raw: sequence,
		ctrl: mods.ctrl ?? false,
		meta: mods.meta ?? false,
		shift: false,
		option: mods.option ?? false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

const pressEnter = (): void => press("return", "\r");
const pressEscape = (): void => press("escape", "\x1b");

describe("Chat panel engagement", () => {
	test("Enter engages a drafted input without submitting until the next Enter", async () => {
		resetChatStore();
		setActiveTab("chat");
		focusAndEngagePanel("main");
		let sends = 0;

		setup = await testRender(() => <EngagementHarness onSend={() => sends++} />, {
			width: 120,
			height: 40,
		});
		await setup.flush();
		expect(state.inputMode).toBe(true);

		pressEscape();
		await setup.flush();
		expect(state.selectedPanel).toBeNull();
		expect(state.inputMode).toBe(false);
		expect(sends).toBe(0);

		pressEnter();
		await setup.flush();
		expect(state.selectedPanel).toBe("main");
		expect(sends).toBe(0);

		pressEnter();
		await setup.flush();
		expect(sends).toBe(1);
	});

	test("clicking Stop interrupts a streaming response", async () => {
		resetChatStore();
		setActiveTab("chat");
		let interruptions = 0;

		setup = await testRender(() => (
			<box width={120} height={40} flexDirection="column">
				<MainChatPanel
					messages={[
						{ role: "user", content: "question", timestamp: new Date("2026-01-01T00:00:00Z") },
					]}
					isStreaming={true}
					streamingResponse="partial"
					input=""
					onInputChange={() => {}}
					onSend={() => {}}
					apiConfigured={true}
					activeProvider="anthropic"
					providerName="Ollama"
					chatMode="llm"
					vimMode={false}
					currentStage="idle"
					onToggleVim={() => {}}
					olderCount={0}
					inflatingOlder={false}
					onLoadOlder={() => {}}
					onJumpToMessage={() => {}}
					showThinking={false}
					onInterrupt={() => interruptions++}
				/>
			</box>
		), { width: 120, height: 40 });
		await setup.flush();

		const lines = setup.captureCharFrame().split("\n");
		const y = lines.findIndex((line) => line.includes("Stop"));
		expect(y).toBeGreaterThan(-1);
		const x = lines[y]!.indexOf("Stop");

		await setup.mockMouse.click(x + 1, y);
		await setup.flush();
		expect(interruptions).toBe(1);
	});

	test("engaging a non-Chat panel does not consume its existing Enter action", async () => {
		resetChatStore();
		setActiveTab("airfoils");
		setFocusedPanel("browser");
		setInputMode(false);
		let enters = 0;

		setup = await testRender(() => <NonChatEngagementHarness onEnter={() => enters++} />, {
			width: 80,
			height: 8,
		});
		await setup.flush();

		pressEnter();
		expect(state.selectedPanel).toBe("browser");
		expect(enters).toBe(1);
	});

	test("Ctrl+V no longer toggles the shared editor vim flag in Chat", async () => {
		resetChatStore();
		setStatusMessage(null);
		setActiveTab("chat");
		focusAndEngagePanel("main");

		setup = await testRender(() => <EngagementHarness onSend={() => {}} />, {
			width: 120,
			height: 40,
		});
		await setup.flush();
		expect(state.editorVimMode).toBe(false);

		press("v", "\x16", { ctrl: true });
		await setup.flush();

		expect(state.editorVimMode).toBe(false);
		// Clipboard availability is environment-dependent; Ctrl+V may report an
		// unavailable system clipboard, but it must never change the Vim setting.
	});

	test("Alt+V toggles the shared flag and the VIM/INS chip reflects it", async () => {
		resetChatStore();
		setActiveTab("chat");
		focusAndEngagePanel("main");

		setup = await testRender(() => <EngagementHarness onSend={() => {}} />, {
			width: 120,
			height: 40,
		});
		await setup.flush();

		press("v", "\u001bv", { meta: true });
		await setup.flush();
		expect(state.editorVimMode).toBe(true);
		expect(state.statusMessage).toBe("Vim mode ON");
		expect(setup.captureCharFrame()).toContain("VIM");

		press("v", "\u001bv", { meta: true });
		await setup.flush();
		expect(state.editorVimMode).toBe(false);
		expect(setup.captureCharFrame()).toContain("INS");
	});

	test("Vim double-Esc: first Esc → normal without leaving, quick second Esc leaves, delayed second stays", async () => {
		resetChatStore();
		setStatusMessage(null);
		setEditorVimMode(true);
		setActiveTab("chat");
		focusAndEngagePanel("main");
		// Mocked clock: the quick/delayed distinction is deterministic, not a race.
		const base = 1_800_000_000_000;
		setSystemTime(new Date(base));

		setup = await testRender(() => <EngagementHarness onSend={() => {}} />, {
			width: 120,
			height: 40,
		});
		await setup.flush();
		expect(state.selectedPanel).toBe("main");

		// First Esc: insert → normal, STAYS engaged, arms the double-Esc timer.
		pressEscape();
		await setup.flush();
		expect(state.selectedPanel).toBe("main");
		expect(state.inputMode).toBe(true);
		expect(setup.captureCharFrame()).toContain("[N]");
		expect(state.statusMessage).toBe("Normal mode — press Esc again to leave chat");

		// Quick second Esc (same mocked instant): leaves the panel.
		pressEscape();
		await setup.flush();
		expect(state.selectedPanel).toBeNull();
		expect(state.inputMode).toBe(false);

		// Re-engage; a DELAYED second Esc stays engaged (timer expired).
		focusAndEngagePanel("main");
		await setup.flush();
		expect(state.selectedPanel).toBe("main");
		setSystemTime(new Date(base + 60_000));
		pressEscape();
		await setup.flush();
		expect(state.selectedPanel).toBe("main");
		expect(state.statusMessage).toBe("Normal mode — press Esc again to leave chat");
	});
});
