import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import { resetChatStore } from "../../../tests/golden/renderFrame";
import type { ToolApprovalDecision } from "../../ai/tools";
import { formatToolCallPreview, getChatToolDefinition } from "../../chat/tool-runtime";
import { focusAndEngagePanel, setActiveTab, state } from "../../tui/stores/appStore";
import { MainChatPanel, type PendingToolApproval } from "../../tui/tabs/ChatTab";

let setup: TestRendererSetup | undefined;
const noop = () => {};

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	resetChatStore();
});

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error("Cannot parse key");
	setup!.renderer.keyInput.processParsedKey(key);
}

test("tool approval banner handles y, a, n, and Esc without leaving the chat panel", async () => {
	resetChatStore();
	setActiveTab("chat");
	focusAndEngagePanel("main");

	const def = getChatToolDefinition("analyze_airfoil")!;
	const call = {
		id: "c1",
		name: "analyze_airfoil",
		arguments: { airfoil: "NACA 2412", alpha: 4, Re: 1_000_000 },
	};
	const [pending, setPending] = createSignal<PendingToolApproval | null>({
		call,
		definition: def,
		preview: formatToolCallPreview(call, 96),
	});
	const decisions: ToolApprovalDecision[] = [];

	setup = await testRender(
		() => (
			<MainChatPanel
				messages={[]}
				isStreaming={true}
				streamingResponse=""
				input=""
				onInputChange={noop}
				onSend={noop}
				apiConfigured={true}
				activeProvider="openai"
				providerName="OpenAI"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={noop}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={noop}
				onJumpToMessage={noop}
				showThinking={false}
				onInterrupt={noop}
				pendingApproval={pending()}
				onResolveApproval={(d) => decisions.push(d)}
			/>
		),
		{ width: 100, height: 30 },
	);
	await setup.flush();

	const frame = setup.captureCharFrame();
	expect(frame).toContain("Tool approval");
	expect(frame).toContain("analyze_airfoil [compute]");
	expect(frame).toContain("[y/Enter] Allow");
	expect(frame).toContain("[a] Auto read/analysis");
	expect(frame).toContain("[n/Esc] Deny");
	expect(state.inputMode).toBe(true);

	press("y");
	press("a");
	press("n");
	press("\x1b");
	await setup.flush();

	expect(decisions).toEqual(["allow", "allow-read-only", "deny", "deny"]);
	// Esc denied the pending tool call without deselecting the engaged chat panel.
	expect(state.selectedPanel).toBe("main");

	setPending(null);
	await setup.flush();
	expect(setup.captureCharFrame()).not.toContain("Tool approval");
});

test("mutating vault_save_polar hides auto-allow and ignores 'a' hotkey while Enter allows", async () => {
	resetChatStore();
	setActiveTab("chat");
	focusAndEngagePanel("main");

	const def = getChatToolDefinition("vault_save_polar")!;
	const call = {
		id: "c_mut",
		name: "vault_save_polar",
		arguments: { airfoil: "NACA 2412", Re: 1_000_000 },
	};
	const decisions: ToolApprovalDecision[] = [];

	setup = await testRender(
		() => (
			<MainChatPanel
				messages={[]}
				isStreaming={true}
				streamingResponse=""
				input=""
				onInputChange={noop}
				onSend={noop}
				apiConfigured={true}
				activeProvider="anthropic"
				providerName="Anthropic Claude"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={noop}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={noop}
				onJumpToMessage={noop}
				showThinking={false}
				onInterrupt={noop}
				pendingApproval={{
					call,
					definition: def,
					preview: formatToolCallPreview(call, 96),
				}}
				onResolveApproval={(d) => decisions.push(d)}
			/>
		),
		{ width: 100, height: 30 },
	);
	await setup.flush();

	const frame = setup.captureCharFrame();
	expect(frame).toContain("vault_save_polar [mutating]");
	expect(frame).not.toContain("[a] Auto read/analysis");
	expect(frame).toContain("[y/Enter] Allow");
	expect(frame).toContain("[n/Esc] Deny");

	press("a");
	press("\r");
	await setup.flush();

	expect(decisions).toEqual(["allow"]);
});
