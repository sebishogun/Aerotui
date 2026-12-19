/**
 * SnapshotNoteEditor — the ONE shared note editor for the design overlays
 * (SnapshotGallery detail and Design Compare), built on the shared VimInput
 * (note profile) bound to the global editorVimMode flag.
 *
 * The parent passes open/snapshot/overlayScope/onSaved/onClose. The editor
 * captures a STABLE snapshot id the moment it opens (never drifts if the
 * parent's selection or a refreshed snapshot object changes mid-session) and
 * initializes draft + baseline once per open session — a parent-driven
 * snapshot refresh (onSaved) never resets the draft. Persistence is the
 * module's asynchronous, git-versioned updateSnapshotNote (serialized through
 * the snapshot write queue): saves resolve when the sidecar is rewritten,
 * baseline advances only on success, failures throw so VimInput's :wq stays
 * open and the draft stays dirty.
 *
 * While open the GLOBAL inputMode is set (App tab/panel shortcuts can't
 * leak) and restored on close AND on unmount. With vim OFF, Esc discards;
 * with vim ON every Esc belongs to VimInput (insert/visual -> normal, cancel
 * the local Ex line) and closing is :q/:q!/:wq. Ctrl+C reaches the editor
 * through VimInput's own shared-vim-editor registry — nothing duplicated
 * here. The editor never saves implicitly on close or unmount.
 */

import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import { TextAttributes } from "@opentui/core";
import { VimInput } from "../VimInput";
import { updateSnapshotNote, type DesignSnapshot } from "../../design-snapshots";
import { setInputMode, state } from "../../stores/appStore";

export interface SnapshotNoteEditorProps {
	open: boolean;
	snapshot: DesignSnapshot | null;
	/** Which overlay hosts the editor — shown in the header ("Design History"
	 * / "Design Compare"). */
	overlayScope: "design-snapshots" | "design-compare";
	/** Active marker label in Compare ("A"/"B"); omitted in the Gallery. */
	targetLabel?: string;
	onSaved: (updated: DesignSnapshot) => void;
	onClose: (options?: { discard?: boolean }) => void;
}

export function SnapshotNoteEditor(props: SnapshotNoteEditorProps) {
	const [draft, setDraft] = createSignal("");
	const [baseline, setBaseline] = createSignal("");
	const [focused, setFocused] = createSignal(false);
	// The editor session's save target, captured ONCE at open: every save in
	// the session writes to that snapshot even if the parent's live selection
	// or a refreshed snapshot object changes (onSaved replaces allSnaps).
	let targetId: string | null = null;

	// Initialize draft + baseline exactly once per open session and hold the
	// global inputMode for the whole session. The snapshot is read UNTRACKED
	// so the effect depends ONLY on `open`: a parent-driven snapshot refresh
	// while open (onSaved -> new object, same id) can never re-run the effect
	// and reset the draft.
	createEffect(() => {
		if (!props.open) {
			setFocused(false);
			return;
		}
		const snap = untrack(() => props.snapshot);
		targetId = snap?.id ?? null;
		const saved = snap?.note ?? "";
		setDraft(saved);
		setBaseline(saved);
		setFocused(false);
		setInputMode(true);
		onCleanup(() => {
			setInputMode(false);
			setFocused(false);
		});
	});

	// Deferred focus: the `n` keypress (or click) that opened the editor runs
	// synchronously across keyboard listeners, so deferring via microtask keeps
	// `focused` false for that event while landing deterministically before any
	// subsequent input or renderer flush (no setTimeout macrotask race).
	createEffect(() => {
		if (!props.open) {
			setFocused(false);
			return;
		}
		let cancelled = false;
		queueMicrotask(() => {
			if (!cancelled) setFocused(true);
		});
		onCleanup(() => {
			cancelled = true;
		});
	});

	// With vim OFF (plain insert editing) Esc cancels the editor without
	// saving; with vim ON every Esc belongs to VimInput.
	useKeyboard((key) => {
		if (!props.open) return;
		if (!state.editorVimMode && key.name === "escape") {
			closeEditor({ discard: true });
		}
	});

	// Persist the current draft WITHOUT closing (Ctrl+S, :w). Async under the
	// hood (serialized with the save queue), so the editor never blocks the
	// event loop. The baseline advances only when the write truly succeeded,
	// from the text actually saved; a null update (missing/corrupt sidecar,
	// write failure) THROWS so VimInput publishes "Save failed" and :wq does
	// not close. Resolves with the domain message so the shared save path
	// publishes the right status.
	const saveNote = async (): Promise<string> => {
		if (!targetId) throw new Error("No snapshot selected");
		const saved = draft();
		const updated = await updateSnapshotNote(targetId, saved);
		if (!updated) throw new Error("Snapshot note update failed");
		setBaseline(saved);
		props.onSaved(updated);
		return saved.trim() ? "Snapshot note saved" : "Snapshot note cleared";
	};

	// Close the editor. A discard (:q!) restores the draft to the baseline so
	// nothing unsaved lingers; a clean close (:q, :wq) keeps the saved text.
	const closeEditor = (options?: { discard?: boolean }): void => {
		if (options?.discard) setDraft(baseline());
		props.onClose(options);
	};

	const scopeLabel = () =>
		props.overlayScope === "design-compare" ? "Design Compare" : "Design History";

	return (
		<Show when={props.open}>
			<box
				flexDirection="column"
				flexShrink={0}
				border
				borderColor="#e0b000"
				paddingLeft={1}
				paddingRight={1}
				marginTop={1}
			>
				<box flexDirection="row">
					<text fg="#f0c850" attributes={TextAttributes.BOLD}>
						📝 note{props.targetLabel ? ` — ${props.targetLabel}` : ""} ·{" "}
						{props.snapshot?.name ?? ""}
					</text>
					<box flexGrow={1} />
					<text fg="#7a8290">
						{scopeLabel()} · Ctrl+S/:w save · :q close · :q! discard · Alt+V Vim
					</text>
				</box>
				<VimInput
					value={draft()}
					onInput={setDraft}
					onSubmit={() => {}}
					enabled={props.open}
					focused={focused()}
					vimMode={state.editorVimMode}
					profile="note"
					placeholder="Type a note for this snapshot…"
					maxRows={5}
					dirty={draft() !== baseline()}
					onSave={() => saveNote()}
					onClose={(options) => closeEditor(options)}
					allowInOverlay
				/>
			</box>
		</Show>
	);
}

export default SnapshotNoteEditor;
