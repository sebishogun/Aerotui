import type { AICliTool } from "../integrations/ai-cli";
import { AGENTS } from "../integrations/ai-cli/agents";
import { PROVIDER_DISPLAY_NAMES, type ProviderType } from "../ai/providers";
import { exitTutorial, isTutorialActive } from "../tutorials/store";
import { interruptActiveChatRequest } from "./chat-session-actions";
import {
	cancelCfdAnalysis,
	cancelXfoilPointAnalysis,
	cancelXfoilSweep,
	closeCommandMode,
	closeExport,
	closeHelp,
	closeSettings,
	closeTutorialList,
	deselectPanel,
	hasActiveChatRequest,
	isAnyOverlayOpen,
	isSharedVimEditorFocused,
	setEditorVimMode,
	setStatusMessage,
	setZenMode,
	state,
	topOverlayScope,
} from "./stores/appStore";
import { cancelCfdRun } from "./stores/cfdViewerStore";

export interface GlobalInterruptKeyEvent {
	name: string;
	ctrl: boolean;
	meta?: boolean;
	option?: boolean;
	sequence?: string;
	stopPropagation(): void;
}

function interruptActiveRequest(key: GlobalInterruptKeyEvent): void {
	const mode = state.chatMode;
	const author = mode === "llm"
		? state.chatProvider
			? (PROVIDER_DISPLAY_NAMES[state.chatProvider as ProviderType] ?? state.chatProvider)
			: "Assistant"
		: AGENTS[mode as AICliTool].displayName;
	const result = interruptActiveChatRequest(author);
	setStatusMessage(result.preserved ? "Interrupted — partial response saved" : "Interrupted");
	key.stopPropagation();
}

/**
 * True when the key event is Alt+V: the meta flag (set by the terminal parser
 * for ESC+v and the kitty CSI-u protocol) or the macOS option flag. The raw
 * sequence is deliberately NOT sniffed — a terminal that splits Alt+V into
 * Esc-then-v sends the plain "v" with no modifier, and matching it would
 * double-toggle. Ctrl+V never matches — it belongs to paste, not the vim
 * toggle.
 */
export function isEditorVimToggleKey(
	key: Pick<GlobalInterruptKeyEvent, "name" | "ctrl" | "meta" | "option">,
): boolean {
	if (key.ctrl) return false;
	if (key.name !== "v") return false;
	return key.meta === true || key.option === true;
}

/**
 * Global Alt+V: toggles the app-wide editor vim mode. Runs BEFORE the overlay
 * and input-mode early returns so it works from free navigation, focused
 * inputs, blocking overlays and note editors alike. stopPropagation keeps the
 * open overlay's / input's own handler from also seeing the chord (double
 * toggles); the global listener registers first, so later listeners never run.
 */
export function handleGlobalVimModeKey(key: GlobalInterruptKeyEvent): boolean {
	if (!isEditorVimToggleKey(key)) return false;
	setEditorVimMode(!state.editorVimMode);
	setStatusMessage(state.editorVimMode ? "Vim mode ON" : "Vim mode OFF");
	key.stopPropagation();
	return true;
}

export function handleGlobalEscapeKey(key: GlobalInterruptKeyEvent): boolean {
	if (key.name !== "escape") return false;
	// Setup owns cancellation and must await cleanup before it can close.
	if (state.setupOpen || state.exerciseChooserOpen) return false;
	if (state.tutorialListOpen) {
		// The active tutorial must not receive this same Escape after the list closes.
		key.stopPropagation();
		closeTutorialList();
		return true;
	}
	if (isTutorialActive()) {
		exitTutorial();
		return true;
	}
	if (state.commandModeOpen) {
		closeCommandMode();
		return true;
	}
	if (state.helpOpen) {
		closeHelp();
		return true;
	}
	if (state.settingsOpen) {
		// A numeric-field edit is active: the FIRST Esc belongs to the overlay —
		// it cancels the edit and Settings stays open; only the NEXT Esc closes.
		// Without this deferral the router closed the whole overlay over an
		// active edit. Deliberately no stopPropagation: the overlay's own
		// guarded handler must still receive the key to cancel the edit.
		if (state.settingsEditingOpen) return true;
		closeSettings();
		return true;
	}
	if (state.exportOpen) {
		closeExport();
		return true;
	}
	if (state.activeTab === "chat" && hasActiveChatRequest() && !isAnyOverlayOpen()) {
		interruptActiveRequest(key);
		return true;
	}
	if (state.activeTab === "cfd" && !isAnyOverlayOpen() && cancelCfdRun()) {
		setStatusMessage("Cancelling CFD — waiting for solver cleanup"); key.stopPropagation(); return true;
	}
	if (state.selectedPanel && !state.inputMode && !isAnyOverlayOpen()) {
		deselectPanel();
		return true;
	}
	if (state.zenMode && !state.inputMode && !isAnyOverlayOpen()) {
		setZenMode(false);
		return true;
	}
	return false;
}

export function handleGlobalCtrlCKey(
	key: GlobalInterruptKeyEvent,
	requestExit: () => void,
): boolean {
	if (!key.ctrl || key.name !== "c") return false;
	if (hasActiveChatRequest()) {
		interruptActiveRequest(key);
		return true;
	}
	if (cancelCfdAnalysis()) {
		setStatusMessage("Cancelling CFD analysis — waiting for solver cleanup");
		key.stopPropagation();
		return true;
	}
	if (cancelXfoilPointAnalysis() || cancelXfoilSweep()) {
		key.stopPropagation();
		return true;
	}
	if (cancelCfdRun()) {
		setStatusMessage("Cancelling active CFD run — waiting for solver cleanup");
		key.stopPropagation();
		return true;
	}
	// A focused shared Vim editor (the chat composer or a Learn/Vault note
	// editor) owns Ctrl+C while vim mode is on AND the chord means something
	// to it — insert/visual modes (first Ctrl+C returns to normal), an open
	// editor-local Ex line (Ctrl+C cancels it), or a pending normal-mode
	// operator/count (Ctrl+C clears the pending input). The App listener runs
	// BEFORE the editor's, so without this pass-through the chord would exit
	// the app instead of reaching the editor. Registration is counter-based —
	// one editor's cleanup can never clear another's — and the editor only
	// registers while enabled+focused AND vim mode is on AND a mode needs the
	// chord, so an idle normal-mode editor (or a plain insert-only editor)
	// still exits.
	if (state.editorVimMode && isSharedVimEditorFocused()) {
		return false;
	}
	requestExit();
	if (state.inputMode) key.stopPropagation();
	return true;
}

/**
 * Ctrl+C while the first-run exercise chooser is the TOP keyboard owner.
 *
 * App calls this before its general overlay return. The common top-owner
 * selector preserves higher Setup ownership; the shared handler preserves
 * active-work interruption and focused Vim-editor pass-through.
 */
export function handleExerciseChooserCtrlCKey(
	key: GlobalInterruptKeyEvent,
	requestExit: () => void,
): boolean {
	if (!key.ctrl || key.name !== "c") return false;
	if (topOverlayScope() !== "exercise-chooser") return false;
	return handleGlobalCtrlCKey(key, requestExit);
}
