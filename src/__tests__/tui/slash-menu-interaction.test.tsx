import { afterEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal, type Setter } from "solid-js";
import { captureFrame, resetChatStore } from "../../../tests/golden/renderFrame";
import {
	focusAndEngagePanel,
	closeChatHelp,
	setActiveTab,
	setChatInput,
	setChatMode,
	setChatSlashMenuDismissed,
	setChatSlashMenuOpen,
	state,
} from "../../tui/stores/appStore";
import { ChatTab, MainChatPanel } from "../../tui/tabs/ChatTab";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	resetChatStore();
	setChatSlashMenuOpen(false);
	setChatSlashMenuDismissed(false);
	closeChatHelp();
});

function resetMenuState(): void {
	resetChatStore();
	setActiveTab("chat");
	setChatMode("opencode");
	setChatSlashMenuOpen(false);
	setChatSlashMenuDismissed(false);
	closeChatHelp();
	focusAndEngagePanel("main");
}

function panel(input: () => string, onInputChange: (value: string) => void = () => {}) {
	return (
		<box width={120} height={40} flexDirection="column" backgroundColor="#0a0a1a">
			<MainChatPanel
				messages={[]}
				isStreaming={false}
				streamingResponse=""
				input={input()}
				onInputChange={onInputChange}
				onSend={() => {}}
				apiConfigured={true}
				activeProvider={null}
				providerName=""
				chatMode="opencode"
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
	);
}

function press(name: string, sequence: string): void {
	setup?.renderer.keyInput.processParsedKey({
		name,
		sequence,
		raw: sequence,
		ctrl: false,
		meta: false,
		shift: false,
		option: false,
		number: false,
		eventType: "press",
		source: "raw",
	});
}

describe("slash menu interaction", () => {
	test("all command rows stay above the input instead of overflowing through it", async () => {
		resetMenuState();
		const capture = await captureFrame(
			() => panel(() => "/"),
			120,
			40,
			(frame) => frame.includes("Initialize the project"),
		);
		const inputRow = capture.rows.findIndex((row) => row.includes("[I]"));

		expect(inputRow).toBeGreaterThan(0);
		expect(capture.rows[inputRow - 1]).toContain("└");
		expect(capture.rows.slice(inputRow).join("\n")).not.toMatch(
			/\/(?:init|help|agents|tabs|context|model|clear|compact|skills|undo|redo|diff)/,
		);
	});

	test("one Esc dismisses only the menu; the next Esc leaves the panel", async () => {
		resetMenuState();
		let setInput!: Setter<string>;
		setup = await testRender(() => {
			const [input, set] = createSignal("/");
			setInput = set;
			return panel(input, set);
		}, { width: 120, height: 40 });
		await setup.flush();
		expect(state.chatSlashMenuOpen).toBe(true);
		expect(state.activeTab).toBe("chat");
		expect(state.selectedPanel).toBe("main");

		press("escape", "\x1b");
		expect(state.chatSlashMenuDismissed).toBe(true);
		expect(state.chatSlashMenuOpen).toBe(false);
		await setup.flush();
		expect(state.chatSlashMenuOpen).toBe(false);
		expect(state.chatSlashMenuDismissed).toBe(true);
		expect(state.selectedPanel).toBe("main");

		press("escape", "\x1b");
		await setup.flush();
		expect(state.selectedPanel).toBeNull();

		setInput("/h");
		await setup.flush();
		expect(state.chatSlashMenuDismissed).toBe(false);
		expect(state.chatSlashMenuOpen).toBe(true);
	});

	test("changing the filter resets the stored selection used by Enter", async () => {
		resetMenuState();
		let setInput!: Setter<string>;
		setup = await testRender(() => {
			const [input, set] = createSignal("/");
			setInput = set;
			return panel(input, set);
		}, { width: 120, height: 40 });
		await setup.flush();

		press("down", "\x1b[B");
		press("down", "\x1b[B");
		press("down", "\x1b[B");
		expect(state.chatSlashMenuIndex).toBe(3);

		setInput("/h");
		await setup.flush();
		expect(state.chatSlashMenuIndex).toBe(0);
	});

	test("the menu stays hidden once command arguments begin", async () => {
		resetMenuState();
		setup = await testRender(() => panel(() => "/help topic"), {
			width: 120,
			height: 40,
		});
		await setup.flush();

		expect(state.chatSlashMenuOpen).toBe(false);
	});

	test("selecting a command closes the menu so the next Enter executes it", async () => {
		resetMenuState();
		setChatInput("/he");
		setup = await testRender(() => {
			const panes = ChatTab();
			return <box width={120} height={40}>{panes.main}</box>;
		}, { width: 120, height: 40 });
		await setup.flush();

		press("return", "\r");
		await setup.flush();
		expect(state.chatInput).toBe("/help ");
		expect(state.chatSlashMenuOpen).toBe(false);

		press("return", "\r");
		await setup.flush();
		expect(state.chatHelpOpen).toBe(true);
	});
});
