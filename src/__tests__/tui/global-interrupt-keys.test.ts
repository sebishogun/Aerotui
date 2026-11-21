import { afterEach, beforeEach, describe, expect, test, mock, spyOn } from "bun:test";
import { parseKeypress } from "@opentui/core";
import {
	closeCommandMode,
	closeExport,
	closeExerciseChooser,
	closeHelp,
	closeSettings,
	closeSetup,
	closeTutorialList,
	cancelActiveChatRequest,
	beginChatRequest,
	deselectPanel,
	focusAndEngagePanel,
	hasActiveChatRequest,
	isSharedVimEditorFocused,
	openCommandMode,
	openExerciseChooser,
	openExport,
	openHelp,
	openSettings,
	openSetup,
	registerSharedVimEditorFocus,
	resetChatScrollback,
	setActiveTab,
	setChatMessages,
	setChatMode,
	setChatProvider,
	setChatSessionId,
	setChatStreamingResponse,
	setEditorVimMode,
	setFocusedPanel,
	setInputMode,
	setSettingsEditing,
	setStatusMessage,
	state,
} from "../../tui/stores/appStore";
import {
	handleExerciseChooserCtrlCKey,
	handleGlobalCtrlCKey,
	handleGlobalEscapeKey,
	handleGlobalVimModeKey,
	isEditorVimToggleKey,
	type GlobalInterruptKeyEvent,
} from "../../tui/global-interrupt-keys";
import { cfdControls } from "../../tui/stores/cfdControlsStore";
import { cancelCfdRun } from "../../tui/stores/cfdViewerStore";

function key(
	name: string,
	ctrl = false,
	extra: Partial<GlobalInterruptKeyEvent> = {},
): {
	event: GlobalInterruptKeyEvent;
	stops: () => number;
} {
	let stopped = 0;
	return {
		event: {
			name,
			ctrl,
			...extra,
			stopPropagation: () => {
				stopped++;
			},
		},
		stops: () => stopped,
	};
}

function resetState(): void {
	cancelActiveChatRequest();
	cancelCfdRun();
	closeCommandMode();
	closeHelp();
	closeSettings();
	closeExport();
	closeTutorialList();
	resetChatScrollback();
	setChatSessionId(null);
	setChatStreamingResponse("");
	setChatMode("llm");
	setChatProvider(null);
	setEditorVimMode(false);
	setActiveTab("chat");
	setFocusedPanel("browser");
	deselectPanel();
	setInputMode(false);
	setSettingsEditing(false);
	setStatusMessage(null);
}

beforeEach(resetState);
afterEach(() => { mock.restore(); resetState(); });

describe("global Chat interruption keys", () => {
	test.each([null, "browser", "main", "results"] as const)(
		"Escape interrupts without changing the %s panel state",
		(panel) => {
			if (panel) focusAndEngagePanel(panel);
			beginChatRequest();
			const pressed = key("escape");

			expect(handleGlobalEscapeKey(pressed.event)).toBe(true);

			expect(hasActiveChatRequest()).toBe(false);
			expect(state.selectedPanel).toBe(panel);
			expect(state.statusMessage).toBe("Interrupted");
			expect(pressed.stops()).toBe(1);
		},
	);

	test.each([
		["command", openCommandMode, () => state.commandModeOpen],
		["help", openHelp, () => state.helpOpen],
		["settings", openSettings, () => state.settingsOpen],
		["export", openExport, () => state.exportOpen],
	] as const)("Escape closes the %s overlay before interrupting Chat", (_, open, isOpen) => {
		focusAndEngagePanel("main");
		beginChatRequest();
		open();

		const first = key("escape");
		expect(handleGlobalEscapeKey(first.event)).toBe(true);
		expect(isOpen()).toBe(false);
		expect(hasActiveChatRequest()).toBe(true);
		expect(state.selectedPanel).toBe("main");
		expect(first.stops()).toBe(0);

		const second = key("escape");
		expect(handleGlobalEscapeKey(second.event)).toBe(true);
		expect(hasActiveChatRequest()).toBe(false);
		expect(state.selectedPanel).toBe("main");
		expect(second.stops()).toBe(1);
	});

	test("first Ctrl+C preserves a partial reply; second Ctrl+C exits", () => {
		setInputMode(true);
		setChatMessages([
			{ role: "user", content: "question", timestamp: new Date("2026-01-01T00:00:00Z") },
		]);
		setChatStreamingResponse("useful partial answer");
		beginChatRequest();
		let exits = 0;

		const first = key("c", true);
		expect(handleGlobalCtrlCKey(first.event, () => exits++)).toBe(true);
		expect(exits).toBe(0);
		expect(hasActiveChatRequest()).toBe(false);
		expect(state.chatMessages.at(-1)).toMatchObject({
			role: "assistant",
			content: "useful partial answer",
			interrupted: true,
		});
		expect(state.statusMessage).toBe("Interrupted — partial response saved");
		expect(first.stops()).toBe(1);

		const second = key("c", true);
		expect(handleGlobalCtrlCKey(second.event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
		expect(second.stops()).toBe(1);
	});

	test("idle Ctrl+C propagates to a focused shared Vim editor instead of exiting", () => {
		setInputMode(true);
		setEditorVimMode(true);
		const unregister = registerSharedVimEditorFocus();
		let exits = 0;
		const pressed = key("c", true);

		expect(handleGlobalCtrlCKey(pressed.event, () => exits++)).toBe(false);

		expect(exits).toBe(0);
		expect(pressed.stops()).toBe(0);

		// The editor's cleanup releases the registration — Ctrl+C exits again.
		unregister();
		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
	});

	test("idle Ctrl+C passes through a Vault/note focused shared editor — no chat-tab dependency", () => {
		setActiveTab("vault");
		setInputMode(true);
		setEditorVimMode(true);
		const unregister = registerSharedVimEditorFocus();
		let exits = 0;

		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(false);
		expect(exits).toBe(0);

		unregister();
		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
	});

	test("idle Ctrl+C exits when the shared Vim editor is focused but the vim preference is OFF", () => {
		setInputMode(true);
		setEditorVimMode(false);
		const unregister = registerSharedVimEditorFocus();
		let exits = 0;

		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
		unregister();
	});

	test("one editor's cleanup never clears another active editor's registration", () => {
		setInputMode(true);
		setEditorVimMode(true);
		const first = registerSharedVimEditorFocus();
		const second = registerSharedVimEditorFocus();
		first(); // the first editor unmounts — the second is still focused
		let exits = 0;

		expect(isSharedVimEditorFocused()).toBe(true);
		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(false);
		expect(exits).toBe(0);

		second(); // now the last editor unmounts too
		expect(isSharedVimEditorFocused()).toBe(false);
		expect(handleGlobalCtrlCKey(key("c", true).event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
	});

	test("Chat interruption and CFD cancellation still outrank a focused shared Vim editor", () => {
		beginChatRequest();
		const cfdRun = new AbortController();
		const cancel = spyOn(cfdControls, "cancel").mockImplementation(() => { cfdRun.abort(); return true; });
		const unregister = registerSharedVimEditorFocus();
		setEditorVimMode(true);
		setInputMode(true);
		let exits = 0;

		const chatKey = key("c", true);
		handleGlobalCtrlCKey(chatKey.event, () => exits++);
		expect(hasActiveChatRequest()).toBe(false); // chat interruption wins
		expect(cfdRun.signal.aborted).toBe(false);
		expect(exits).toBe(0);

		const cfdKey = key("c", true);
		handleGlobalCtrlCKey(cfdKey.event, () => exits++);
		expect(cfdRun.signal.aborted).toBe(true); // CFD cancellation wins
		expect(exits).toBe(0);

		unregister();
	});

	test("LLM interruption uses the active provider display name", () => {
		setChatProvider("ollama");
		setChatMessages([
			{ role: "user", content: "question", timestamp: new Date("2026-01-01T00:00:00Z") },
		]);
		setChatStreamingResponse("partial");
		beginChatRequest();

		handleGlobalCtrlCKey(key("c", true).event, () => {});

		expect(state.chatMessages.at(-1)?.author).toBe("Ollama");
	});

	test("Ctrl+C prioritizes Chat, then CFD, then exit", () => {
		const cfdRun = new AbortController();
		const cancel = spyOn(cfdControls, "cancel").mockImplementation(() => { cfdRun.abort(); return true; });
		beginChatRequest();
		let exits = 0;

		const chatKey = key("c", true);
		handleGlobalCtrlCKey(chatKey.event, () => exits++);
		expect(hasActiveChatRequest()).toBe(false);
		expect(cfdRun.signal.aborted).toBe(false);
		expect(exits).toBe(0);
		expect(chatKey.stops()).toBe(1);

		const cfdKey = key("c", true);
		handleGlobalCtrlCKey(cfdKey.event, () => exits++);
		expect(cfdRun.signal.aborted).toBe(true);
		expect(exits).toBe(0);
		expect(cfdKey.stops()).toBe(1);

		handleGlobalCtrlCKey(key("c", true).event, () => exits++);
		expect(exits).toBe(0); // repeated interrupt still belongs to cleanup
		cancel.mockReturnValue(false);
		handleGlobalCtrlCKey(key("c", true).event, () => exits++);
		expect(exits).toBe(1);
	});
});

describe("global settings overlay Escape: edit deferral", () => {
	test("Escape while a settings field edit is active defers to the overlay (no close)", () => {
		openSettings();
		setSettingsEditing(true);

		// First Esc: the router consumes the key WITHOUT closing — the overlay's
		// own handler cancels the edit on the same keypress (and clears the
		// authoritative flag). It must not stopPropagation, or the overlay never
		// sees the key.
		const cancel = key("escape");
		expect(handleGlobalEscapeKey(cancel.event)).toBe(true);
		expect(state.settingsOpen).toBe(true);
		expect(state.settingsEditingOpen).toBe(true);
		expect(cancel.stops()).toBe(0);

		// The overlay canceled the edit; the NEXT Esc closes Settings.
		setSettingsEditing(false);
		const close = key("escape");
		expect(handleGlobalEscapeKey(close.event)).toBe(true);
		expect(state.settingsOpen).toBe(false);
		expect(close.stops()).toBe(0);
	});

	test("Escape with no settings edit active closes the overlay immediately", () => {
		openSettings();
		const pressed = key("escape");
		expect(handleGlobalEscapeKey(pressed.event)).toBe(true);
		expect(state.settingsOpen).toBe(false);
		expect(pressed.stops()).toBe(0);
	});
});

describe("global Alt+V editor vim toggle", () => {
	test("the meta variant toggles the shared flag ON with a status and stops propagation", () => {
		const pressed = key("v", false, { meta: true });

		expect(handleGlobalVimModeKey(pressed.event)).toBe(true);

		expect(state.editorVimMode).toBe(true);
		expect(state.statusMessage).toBe("Vim mode ON");
		expect(pressed.stops()).toBe(1);
	});

	test("toggling OFF reports Vim mode OFF", () => {
		setEditorVimMode(true);
		const pressed = key("v", false, { option: true });

		expect(handleGlobalVimModeKey(pressed.event)).toBe(true);
		expect(state.editorVimMode).toBe(false);
		expect(state.statusMessage).toBe("Vim mode OFF");
		expect(pressed.stops()).toBe(1);
	});

	test("real parseKeypress Alt+V sequences carry meta/option and toggle", () => {
		// ESC+v (non-kitty) and kitty CSI-u Alt+v — the parser sets meta (and
		// option in the kitty protocol). The handler must rely on those flags,
		// never on sniffing the raw sequence.
		for (const seq of ["\u001bv", "\x1b[118;3u"]) {
			const parsed = parseKeypress(seq, { useKittyKeyboard: true });
			expect(parsed).not.toBeNull();
			expect(parsed!.meta || parsed!.option).toBe(true);
			const pressed = key(parsed!.name, parsed!.ctrl, {
				meta: parsed!.meta,
				option: parsed!.option,
			});
			expect(handleGlobalVimModeKey(pressed.event)).toBe(true);
			expect(state.editorVimMode).toBe(true);
			expect(pressed.stops()).toBe(1);
			setEditorVimMode(false);
			setStatusMessage(null);
		}
	});

	test("a fast Esc then a plain v does not toggle — only the parsed modifier counts", () => {
		// A terminal that splits Alt+V into two events sends Esc, then a plain
		// "v" with NO modifier flag. The v must not toggle (the Esc already did
		// its own thing), or fast Alt+V double-fires.
		const esc = parseKeypress("\u001b", { useKittyKeyboard: true });
		const v = parseKeypress("v", { useKittyKeyboard: true });
		expect(esc!.name).toBe("escape");
		expect(v!.meta).toBe(false);
		expect(v!.option).toBe(false);

		const pressed = key(v!.name, v!.ctrl, { meta: v!.meta, option: v!.option });
		expect(handleGlobalVimModeKey(pressed.event)).toBe(false);
		expect(state.editorVimMode).toBe(false);
		expect(pressed.stops()).toBe(0);
	});

	test("a bare v with an ESC-prefixed sequence but no meta/option flag does not toggle", () => {
		// The old sequence.startsWith("\x1b") fallback matched THIS event and
		// toggled on a crafted/non-modifier sequence — ambiguous by design.
		const pressed = key("v", false, { sequence: "\u001bv" });
		expect(handleGlobalVimModeKey(pressed.event)).toBe(false);
		expect(state.editorVimMode).toBe(false);
		expect(pressed.stops()).toBe(0);
	});

	test("kitty Ctrl+Alt+v does not toggle — ctrl wins over alt", () => {
		const parsed = parseKeypress("\x1b[118;5u", { useKittyKeyboard: true });
		expect(parsed!.ctrl).toBe(true);
		const pressed = key(parsed!.name, parsed!.ctrl, {
			meta: parsed!.meta,
			option: parsed!.option,
		});
		expect(handleGlobalVimModeKey(pressed.event)).toBe(false);
		expect(state.editorVimMode).toBe(false);
	});

	test("plain v, Ctrl+V, and non-v keys never toggle", () => {
		expect(handleGlobalVimModeKey(key("v").event)).toBe(false);
		expect(handleGlobalVimModeKey(key("v", true).event)).toBe(false);
		expect(handleGlobalVimModeKey(key("v", false, { meta: true, name: "V" }).event)).toBe(false);
		expect(handleGlobalVimModeKey(key("a", false, { meta: true }).event)).toBe(false);

		expect(state.editorVimMode).toBe(false);
		expect(state.statusMessage).toBeNull();
	});

	test("Ctrl+V leaves the shared flag untouched even with vim on", () => {
		setEditorVimMode(true);
		expect(handleGlobalVimModeKey(key("v", true).event)).toBe(false);
		expect(state.editorVimMode).toBe(true);
	});
});

describe("first-run chooser Ctrl+C route", () => {
	afterEach(() => {
		closeExerciseChooser();
		closeSetup();
	});

	test("exits only while the chooser is the TOP keyboard owner", () => {
		openExerciseChooser();
		let exits = 0;

		const chooserOwned = key("c", true);
		expect(handleExerciseChooserCtrlCKey(chooserOwned.event, () => exits++)).toBe(true);
		expect(exits).toBe(1);

		// A higher real Setup owns the keyboard (it cancels its own session):
		// the chooser route must not turn Ctrl+C into an app exit.
		openSetup("su2");
		const setupOwned = key("c", true);
		expect(handleExerciseChooserCtrlCKey(setupOwned.event, () => exits++)).toBe(false);
		expect(exits).toBe(1);
		expect(setupOwned.stops()).toBe(0);
	});

	test("plain keys are never consumed by the route", () => {
		openExerciseChooser();
		let exits = 0;

		for (const name of ["c", "escape", "q", "1", "return"]) {
			expect(handleExerciseChooserCtrlCKey(key(name).event, () => exits++)).toBe(false);
		}
		expect(handleExerciseChooserCtrlCKey(key("v", true).event, () => exits++)).toBe(false);
		expect(exits).toBe(0);
	});

	test("an active Chat request is interrupted instead of exiting", () => {
		openExerciseChooser();
		beginChatRequest();
		let exits = 0;

		const pressed = key("c", true);
		expect(handleExerciseChooserCtrlCKey(pressed.event, () => exits++)).toBe(true);
		expect(exits).toBe(0);
		expect(hasActiveChatRequest()).toBe(false);
		expect(pressed.stops()).toBe(1);
	});

	test("a focused shared Vim editor still receives the chord", () => {
		openExerciseChooser();
		setEditorVimMode(true);
		const unregister = registerSharedVimEditorFocus();
		let exits = 0;

		expect(handleExerciseChooserCtrlCKey(key("c", true).event, () => exits++)).toBe(false);
		expect(exits).toBe(0);

		unregister();
		expect(handleExerciseChooserCtrlCKey(key("c", true).event, () => exits++)).toBe(true);
		expect(exits).toBe(1);
	});
});
