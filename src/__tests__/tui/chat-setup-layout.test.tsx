import { afterEach, expect, test } from "bun:test";
import { type ScrollBoxRenderable, parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import { resetChatStore } from "../../../tests/golden/renderFrame";
import { closeHelp, focusAndEngagePanel, openHelp, setActiveTab, setAgentModel, setFocusedPanel, state } from "../../tui/stores/appStore";
import { MainChatPanel, ProviderPanel } from "../../tui/tabs/ChatTab";
import type { AGENTS } from "../../integrations/ai-cli";

let setup: TestRendererSetup | undefined;
const noop = () => {};

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	resetChatStore();
	closeHelp();
	setAgentModel("opencode", undefined);
});

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error("Cannot parse key");
	setup!.renderer.keyInput.processParsedKey(key);
}

/** Stitch only rows actually shown by keyboard paging, including wrapped fields
 * that straddle pages. Headers, scrollbars and fixed footers are excluded. */
function collectVisibleRows(id: string, observed: Map<number, string>): void {
	const scroll = setup!.renderer.root.findDescendantById(id) as ScrollBoxRenderable;
	const rows = setup!.captureCharFrame().split("\n");
	for (let index = 0; index < scroll.viewport.height; index++) {
		observed.set(scroll.scrollTop + index, rows[scroll.viewport.y + index]!.slice(scroll.viewport.x, scroll.viewport.x + scroll.viewport.width));
	}
}

function joinedRows(observed: Map<number, string>): string {
	return [...observed].sort(([a], [b]) => a - b).map(([, row]) => row).join("").replace(/\s/g, "");
}

function Guide(props: { vim?: boolean }) {
	return <box border height="100%"><MainChatPanel messages={[]} isStreaming={false}
		streamingResponse="" input="" onInputChange={noop} onSend={noop}
		apiConfigured={false} activeProvider={null} providerName="" chatMode="llm"
		vimMode={props.vim ?? false} currentStage="idle" onToggleVim={noop}
		olderCount={0} inflatingOlder={false} onLoadOlder={noop} onJumpToMessage={noop}
		showThinking={false} onInterrupt={noop} /></box>;
}

for (const [width, height] of [[32, 20], [42, 26], [56, 36]]) {
	test(`setup remains readable and all instructions are keyboard reachable at ${width}x${height}`, async () => {
		resetChatStore();
		setActiveTab("chat");
		setFocusedPanel("main");
		setup = await testRender(() => <Guide />, { width, height });
		await setup.flush();
		const first = setup.captureCharFrame();
		expect(first).toContain("No AI Provider Available");
		expect(first).toContain("PgUp/PgDn: Setup");
		let pages = first;
		const observed = new Map<number, string>();
		collectVisibleRows("chat-setup-guide", observed);
		for (let i = 0; i < 25; i++) {
			press("\x1b[6~");
			await setup.flush();
			const frame = setup.captureCharFrame();
			pages += frame;
			collectVisibleRows("chat-setup-guide", observed);
			expect(frame).toContain("PgUp/PgDn: Setup");
			expect(frame.split("\n").at(-2)).toMatch(/^└─+┘$/);
		}
		for (const label of ["Ollama", "llama.cpp", "LM Studio", "vLLM", "Anthropic Claude", "ollama serve", "llama-server -m model.gguf", "vllm serve MODEL", "ANTHROPIC_API_KEY", "Restart if you add it outside this session."]) expect(joinedRows(observed)).toContain(label.replace(/\s/g, ""));
		expect(pages).not.toMatch(/GEMINI_API_KEY|OPENAI_API_KEY|Google · OpenAI/);
		for (let i = 0; i < 25; i++) press("\x1b[5~");
		await setup.flush();
		expect(setup.captureCharFrame()).toBe(first);
	});
}

test("setup paging respects focus and blocking overlays; leaving needs one Escape without an editor", async () => {
	resetChatStore();
	setActiveTab("chat");
	focusAndEngagePanel("main");
	setup = await testRender(() => <Guide vim />, { width: 32, height: 20 });
	await setup.flush();
	expect(state.inputMode).toBe(false);
	press("\x1b");
	await setup.flush();
	expect(state.selectedPanel).toBeNull();
	const first = setup.captureCharFrame();
	setFocusedPanel("browser");
	press("\x1b[6~");
	await setup.flush();
	expect(setup.captureCharFrame()).toBe(first);
	setFocusedPanel("main");
	openHelp();
	press("\x1b[6~");
	await setup.flush();
	expect(setup.captureCharFrame()).toBe(first);
});

for (const [width, height] of [[25, 20], [30, 26]]) {
	test(`agent details page to the end and selection stays visible at ${width}x${height}`, async () => {
		resetChatStore();
		setActiveTab("chat");
		focusAndEngagePanel("browser");
		const [selected, select] = createSignal(0);
		const longModel = "student-course-long-model-name-with-a-visible-ending";
		setAgentModel("opencode", longModel);
		setup = await testRender(() => <box border height="100%"><ProviderPanel
			providers={[]} selectedProvider={null} selectedIdx={0} detecting={false}
			messages={[]} aiCliTools={["opencode", "crush", "pi", "claude-code"].map((tool) => ({ tool: tool as keyof typeof AGENTS, installed: true, version: "1.2.3" }))}
			selectedCliIdx={selected()} installing={false} onSelectIdx={noop}
			onSelectCliIdx={select} onSelectProvider={noop} onInstallTool={noop}
			onLaunchTool={noop} onLaunchInteractive={noop} onCycleEffort={noop}
			onRefresh={noop} onClear={noop} /></box>, { width, height });
		await setup.flush();
		let pages = setup.captureCharFrame();
		const observed = new Map<number, string>();
		collectVisibleRows("chat-provider-details", observed);
		const scroll = setup.renderer.root.findDescendantById("chat-provider-details") as ScrollBoxRenderable;
		expect(scroll.viewport.height).toBeGreaterThanOrEqual(scroll.height - 1);
		expect(pages).toContain(">[+] OpenCode");
		for (let i = 0; i < 30; i++) {
			press("\x1b[6~");
			await setup.flush();
			const frame = setup.captureCharFrame();
			pages += frame;
			collectVisibleRows("chat-provider-details", observed);
			expect(frame).toContain("PgUp/PgDn: Details");
			expect(frame.split("\n").at(-2)).toMatch(/^└─+┘$/);
		}
		expect(pages).toContain("How it works");
		expect(joinedRows(observed)).toContain(`model:${longModel}`);
		expect(setup.captureCharFrame()).toContain("0 messages");
		press("j");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await setup.flush();
		expect(setup.captureCharFrame()).toContain(">[+] Crush");
		press("\t");
		await setup.flush();
		expect(setup.captureCharFrame()).toContain("LLM Providers:");
	});
}
