/**
 * Vault Tab - Polar storage and workspace management
 *
 * Features:
 * - Browse stored polars
 * - Compare polars
 * - View airfoil version history
 * - Workspace management
 */

import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import {
	For,
	Index,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
	untrack,
} from "solid-js";
import type { StoredPolar } from "../../core/workspace";
import { themedScrollbarOptions } from "../components/ui";
import {
	addPolarToComparison,
	deletePolarFromVault,
	getStoredPolars,
	getVaultState,
	initializeVault,
	openExport,
	refreshStoredPolars,
	selectAirfoil,
	setActiveTab,
	setCurrentPolar,
	setInputMode,
	setStatusMessage,
	isPanelEngaged,
	state,
	togglePolarPin,
	updateVaultPolarNotes,
} from "../stores/appStore";
import { isTutorialActive } from "../../tutorials/store";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { VimInput } from "../components/VimInput";

// =============================================================================
// Types
// =============================================================================

type VaultView = "polars" | "airfoils" | "comparisons" | "settings";

// =============================================================================
// Polar Browser Panel (Left)
// =============================================================================

function PolarBrowserPanel(props: {
	polars: StoredPolar[];
	selectedIdx: number;
	onSelect: (idx: number) => void;
	view: VaultView;
	onViewChange: (view: VaultView) => void;
	onRefresh: () => void;
	editingNote: boolean;
}) {
	// Virtualized native ScrollBox — mirrors AirfoilBrowser so mouse wheel,
	// scrollbar thumb drag, track click, row click, and j/k stay in lockstep.
	const [scrollRow, setScrollRow] = createSignal(0);
	const [viewportRows, setViewportRows] = createSignal(16);
	let listScroll: ScrollBoxRenderable | undefined;
	const terminalDimensions = useTerminalDimensions();

	const ITEM_HEIGHT = 2;
	const OVERSCAN = 2;
	const syncViewportRows = () => {
		const h = listScroll?.viewport.height ?? 0;
		if (h > 0 && h !== viewportRows()) setViewportRows(h);
	};
	const effectiveViewportRows = createMemo(() => {
		const measured = viewportRows();
		if (measured > 0) return measured;
		return Math.max(ITEM_HEIGHT * 3, terminalDimensions().height - 15);
	});
	const visibleItemCount = createMemo(() =>
		Math.max(1, Math.floor(effectiveViewportRows() / ITEM_HEIGHT)),
	);

	const windowStart = createMemo(() => {
		const listLen = props.polars.length;
		const vpRows = effectiveViewportRows();
		const maxScroll = Math.max(0, listLen * ITEM_HEIGHT - vpRows);
		const clamped = Math.max(0, Math.min(scrollRow(), maxScroll));
		return Math.max(0, Math.floor(clamped / ITEM_HEIGHT) - OVERSCAN);
	});

	const renderedCount = createMemo(() => {
		const listLen = props.polars.length;
		const start = windowStart();
		const maxSlots = Math.ceil(effectiveViewportRows() / ITEM_HEIGHT) + OVERSCAN * 2 + 1;
		return Math.max(0, Math.min(listLen - start, maxSlots));
	});

	const windowSlots = createMemo(() =>
		Array.from({ length: renderedCount() }, (_, i) => i),
	);

	const topSpacerHeight = () => windowStart() * ITEM_HEIGHT;
	const bottomSpacerHeight = () =>
		Math.max(0, (props.polars.length - windowStart() - renderedCount()) * ITEM_HEIGHT);

	let scrollIntentGen = 0;
	let lastProgrammaticTarget = 0;
	let initialLayoutSynced = false;

	const scrollSelectionIntoView = (index: number, listLen: number) => {
		const vpRows = listScroll?.viewport.height || untrack(effectiveViewportRows);
		const maxScroll = Math.max(0, listLen * ITEM_HEIGHT - vpRows);
		const currentTop = Math.max(
			0,
			Math.min(listScroll ? listScroll.scrollTop : untrack(scrollRow), maxScroll),
		);
		const itemTop = index * ITEM_HEIGHT;
		const itemBottom = itemTop + ITEM_HEIGHT;
		let target = currentTop;
		if (itemBottom > currentTop + vpRows) {
			target = Math.ceil((itemBottom - vpRows) / ITEM_HEIGHT) * ITEM_HEIGHT;
		}
		if (itemTop < target) target = itemTop;
		target = Math.max(0, Math.min(target, maxScroll));
		lastProgrammaticTarget = target;
		scrollIntentGen += 1;
		if (listScroll && listScroll.scrollTop !== target) listScroll.scrollTo(target);
		if (untrack(scrollRow) !== target) setScrollRow(target);
	};

	const handleNativeScrollChange = (position: number) => {
		const next = Math.max(0, Math.round(position));
		if (next !== lastProgrammaticTarget) scrollIntentGen += 1;
		if (next !== untrack(scrollRow)) setScrollRow(next);
	};

	createEffect(() => {
		const index = props.selectedIdx;
		const listLen = props.polars.length;
		if (listLen === 0) {
			lastProgrammaticTarget = 0;
			scrollIntentGen += 1;
			setScrollRow(0);
			listScroll?.scrollTo(0);
			return;
		}
		scrollSelectionIntoView(index, listLen);
		const gen = scrollIntentGen;
		listScroll?.afterLayout(() => {
			syncViewportRows();
			if (gen !== scrollIntentGen) return;
			scrollSelectionIntoView(props.selectedIdx, props.polars.length);
		});
	});

	useGuardedKeyboard("base", (key) => {

		// The open note editor owns the keystrokes — never navigate the list
		// (or switch views) while typing.
		if (props.editingNote) return;

		// Navigate the list when the browser is FOCUSED (free-nav) — same as the
		// Airfoils browser. Requiring Enter-to-engage here was the inconsistency
		// that made vault j/k feel broken.
		if (state.focusedPanel !== "browser" || state.activeTab !== "vault") return;

		switch (key.name) {
			case "j":
			case "down":
				if (props.polars.length > 0) {
					props.onSelect(
						Math.min(props.selectedIdx + 1, props.polars.length - 1),
					);
				}
				break;
			case "k":
			case "up":
				props.onSelect(Math.max(props.selectedIdx - 1, 0));
				break;
			case "pagedown":
				if (props.polars.length > 0) {
					props.onSelect(
						Math.min(
							props.selectedIdx + Math.max(1, visibleItemCount()),
							props.polars.length - 1,
						),
					);
				}
				break;
			case "pageup":
				props.onSelect(Math.max(props.selectedIdx - Math.max(1, visibleItemCount()), 0));
				break;
			case "home":
				props.onSelect(0);
				break;
			case "end":
				if (props.polars.length > 0) props.onSelect(props.polars.length - 1);
				break;
			// Use p/f/c instead of 1/2/3 to avoid conflict with global tab switching
			case "p":
				props.onViewChange("polars");
				break;
			case "f":
				props.onViewChange("airfoils");
				break;
			case "m": // 'm' for "compare"
				props.onViewChange("comparisons");
				break;
			case "r":
				props.onRefresh();
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column" height="100%">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Vault
			</text>
			<box height={1} />

			{/* View selector — compact labels so all three stay on one row at 80 cols */}
			<box flexDirection="row" gap={1} flexShrink={0}>
				<text flexShrink={0} fg={props.view === "polars" ? "#00ff88" : "#666666"}>
					[p]Pol
				</text>
				<text flexShrink={0} fg={props.view === "airfoils" ? "#00ff88" : "#666666"}>
					[f]Foil
				</text>
				<text flexShrink={0} fg={props.view === "comparisons" ? "#00ff88" : "#666666"}>
					[m]Cmp
				</text>
			</box>
			<box height={1} flexShrink={0} />

			<Show when={props.view === "polars"}>
				<Show
					when={props.polars.length > 0}
					fallback={
						<box flexDirection="column">
							<text fg="#666666">No polars stored</text>
							<box height={1} />
							<text fg="#555555">Generate a polar in</text>
							<text fg="#555555">the Analysis tab.</text>
							<text fg="#555555">Polars are auto-saved.</text>
							<box height={1} />
							<text fg="#555555">[r] Refresh</text>
						</box>
					}
				>
					<text flexShrink={0} fg="#888888">
						{props.selectedIdx + 1}/{props.polars.length} polars
					</text>
					<box height={1} flexShrink={0} />

					<scrollbox
						id="vault-polar-list-scroll"
						ref={(node: ScrollBoxRenderable) => {
							listScroll = node;
							syncViewportRows();
						}}
						flexGrow={1}
						minHeight={0}
						scrollX={false}
						focusable={false}
						onSizeChange={() => {
							syncViewportRows();
							if (!initialLayoutSynced) {
								initialLayoutSynced = true;
								if (props.polars.length > 0) {
									scrollSelectionIntoView(props.selectedIdx, props.polars.length);
								}
							}
						}}
						contentOptions={{ paddingRight: 1 }}
						verticalScrollbarOptions={themedScrollbarOptions({
							onChange: handleNativeScrollChange,
						})}
						horizontalScrollbarOptions={{ visible: false }}
					>
						<box flexDirection="column" width="100%">
							<Show when={topSpacerHeight() > 0}>
								<box height={topSpacerHeight()} flexShrink={0} />
							</Show>
							<Index each={windowSlots()}>
								{(_slot, slotIndex) => {
									const globalIdx = () => windowStart() + slotIndex;
									const polar = () => props.polars[globalIdx()];
									const isSelected = () => globalIdx() === props.selectedIdx;
									return (
										<Show when={polar()}>
											<box
												height={2}
												flexShrink={0}
												flexDirection="column"
												maxWidth="100%"
												onMouseDown={() => props.onSelect(globalIdx())}
											>
												<text
													fg={isSelected() ? "#ffffff" : "#888888"}
													attributes={isSelected() ? TextAttributes.BOLD : 0}
													truncate
												>
													{isSelected() ? ">" : " "} {polar()!.polar.airfoil.name}
												</text>
												<text fg={isSelected() ? "#00ff88" : "#555555"}>
													{"  "}Re={polar()!.polar.Re.toExponential(0)}{" "}
													{polar()!.pinned ? "★" : ""}
												</text>
											</box>
										</Show>
									);
								}}
							</Index>
							<Show when={bottomSpacerHeight() > 0}>
								<box height={bottomSpacerHeight()} flexShrink={0} />
							</Show>
						</box>
					</scrollbox>
				</Show>
			</Show>

			<Show when={props.view === "airfoils"}>
				<text fg="#666666">Airfoil Versions</text>
				<box height={1} />
				<text fg="#555555">Track design iterations with git.</text>
				<text fg="#555555">Switch to Git tab (8) to manage versions.</text>
			</Show>

			<Show when={props.view === "comparisons"}>
				<text fg="#666666">Polar Comparisons</text>
				<box height={1} />
				<text fg="#555555">Export polars to CSV for comparison:</text>
				<text fg="#555555">Press 'e' in Analysis tab or use exports/</text>
			</Show>

			{/* Spacer only when no scrollbox is taking remaining space.
			    With polars present, scrollbox flexGrow={1} fills the
			    column on its own — adding another flexGrow here would
			    halve the visible list height. */}
			<Show when={props.view !== "polars" || props.polars.length === 0}>
				<box flexGrow={1} />
			</Show>
			<text flexShrink={0} fg="#555555">j/k nav · [r] ref</text>
		</box>
	);
}

// =============================================================================
// Polar Detail Panel (Main)
// =============================================================================

function PolarDetailPanel(props: {
	polar: StoredPolar | null;
	editingNote: boolean;
	noteDraft: string;
	noteBaseline: string;
	noteFocused: boolean;
	onEditNotes: () => void;
	onNoteDraft: (value: string) => void;
	onSaveNote: () => unknown;
	onCloseNoteEditor: (options?: { discard?: boolean }) => void;
}) {
	const characteristics = () => props.polar?.characteristics;

	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					Polar Details
				</text>
				<box height={1} />
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
			<Show
				when={props.polar}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">Select a polar to view details</text>
						<box height={2} />
						<text fg="#888888">The Vault stores your polars</text>
						<text fg="#888888">for later comparison and</text>
						<text fg="#888888">analysis.</text>
						<box height={2} />
						<text fg="#666666">Features:</text>
						<text fg="#555555">- Auto-save polars on generation</text>
						<text fg="#555555">- Compare multiple polars</text>
						<text fg="#555555">- Track airfoil versions</text>
						<text fg="#555555">- Export in various formats</text>
						<box height={2} />
						<text fg="#888888">Polars are saved to:</text>
						<text fg="#666666">{getVaultState().workspacePath}/polars/</text>
					</box>
				}
			>
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>
					{props.polar?.polar.airfoil.name}
				</text>
				<box height={1} />

				{/* Conditions */}
				<text fg="#888888">
					Re = {props.polar?.polar.Re.toExponential(2)} | M ={" "}
					{props.polar?.polar.Mach} | Ncrit = {props.polar?.polar.Ncrit}
				</text>
				<text fg="#888888">Source: {props.polar?.polar.source}</text>
				<text fg="#888888">Points: {props.polar?.polar.points.length}</text>
				<box height={1} />

				{/* Characteristics */}
				<Show when={characteristics()}>
					<text fg="#666666">───────────────────</text>
					<text fg="#00ff88">
						CL_max: {characteristics()?.CL_max.toFixed(3)}
					</text>
					<text fg="#888888">
						{"  "}at α = {characteristics()?.alpha_CLmax.toFixed(1)}°
					</text>
					<box height={1} />
					<text fg="#00ff88">
						L/D_max: {characteristics()?.LD_max.toFixed(1)}
					</text>
					<text fg="#888888">
						{"  "}at α = {characteristics()?.alpha_LDmax.toFixed(1)}°
					</text>
					<box height={1} />
					<text fg="#ffffff">
						CD_min: {characteristics()?.CD_min.toFixed(5)}
					</text>
					<text fg="#ffffff">
						α_0: {characteristics()?.alpha_0.toFixed(2)}°
					</text>
					<text fg="#ffffff">
						CL_α: {((characteristics()?.CL_alpha ?? 0) * 57.3).toFixed(2)}/rad
					</text>
				</Show>

				{/* Notes — one row per line so multiline notes stay readable
				    (a single <text> with embedded newlines corrupts the layout). */}
				<Show when={props.polar?.notes}>
					<box height={1} />
					<text fg="#666666">Notes:</text>
					<For each={props.polar!.notes.split("\n")}>
						{(line) => <text fg="#888888">{line}</text>}
					</For>
				</Show>

				{/* Edit Notes affordance (mouse) — `n` from the engaged actions
				    panel is the keyboard twin. */}
				<Show when={props.polar}>
					<box height={1} />
					<text
						fg={props.editingNote ? "#e0b000" : "#00aaff"}
						attributes={props.editingNote ? TextAttributes.BOLD : 0}
						onMouseDown={props.onEditNotes}
					>
						{props.editingNote
							? "▸ Editing note… (:w save · :q close · :q! discard)"
							: "[n] Edit Notes"}
					</text>
				</Show>

				{/* Note editor — the shared VimInput (note profile): full Vim
				    editing (motions, text objects, Ctrl+V paste, local :w/:q/:q!/
				    :wq), Enter inserts newlines, Ctrl+S/:w save while staying
				    open, the global editorVimMode flag drives the mode, and
				    clearing the text then saving clears the note. */}
				<Show when={props.editingNote}>
					<box height={1} />
					<VimInput
						value={props.noteDraft}
						onInput={props.onNoteDraft}
						onSubmit={() => {}}
						enabled={props.editingNote}
						focused={props.noteFocused}
						vimMode={state.editorVimMode}
						profile="note"
						placeholder="Type notes for this polar…"
						maxRows={5}
						dirty={props.noteDraft !== props.noteBaseline}
						onSave={props.onSaveNote}
						onClose={props.onCloseNoteEditor}
					/>
				</Show>

				{/* Tags */}
				<Show when={props.polar?.tags && props.polar.tags.length > 0}>
					<box height={1} />
					<text fg="#666666">Tags: {props.polar?.tags.join(", ")}</text>
				</Show>
			</Show>
				</box>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Actions Panel (Right)
// =============================================================================

function VaultActionsPanel(props: {
	polar: StoredPolar | null;
	onLoad: () => void;
	onExport: () => void;
	onDelete: () => void;
	onCompare: () => void;
	onTogglePin: () => void;
	onEditNotes: () => void;
	editingNote: boolean;
}) {
	useGuardedKeyboard("base", (key) => {

		if (!isPanelEngaged("results") || state.activeTab !== "vault") return;

		// The open note editor owns the keystrokes — never fire vault actions
		// while typing in it.
		if (props.editingNote) return;

		switch (key.name) {
			case "return":
				if (props.polar) props.onLoad();
				break;
			case "e":
				if (props.polar) props.onExport();
				break;
			case "d":
				if (props.polar) props.onDelete();
				break;
			case "c":
				props.onCompare();
				break;
			case "p":
				if (props.polar) props.onTogglePin();
				break;
			case "n":
				if (props.polar) props.onEditNotes();
				break;
		}
	});

	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					Actions
				</text>
				<box height={1} />
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
			<Show
				when={props.polar}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">No polar selected</text>
						<box height={2} />
						<text fg="#555555">Select a polar from</text>
						<text fg="#555555">the list to view</text>
						<text fg="#555555">available actions.</text>
					</box>
				}
			>
				<text fg="#00ff88">[Enter] Load to analysis</text>
				<text fg="#666666">[e] Export polar</text>
				<text fg="#666666">[c] Add to comparison</text>
				<text fg="#666666">
					[p] Toggle pin {props.polar?.pinned ? "(★)" : ""}
				</text>
				<text fg="#00aaff">[n] Edit notes</text>
				<text fg="#ff6666">[d] Delete</text>

				<box height={1} />

				<text fg="#555555">───────────────</text>
				<text fg="#888888">
					Created: {props.polar?.createdAt.toLocaleDateString()}
				</text>
				<text fg="#666666">ID: {props.polar?.id.slice(0, 8)}...</text>
			</Show>
				</box>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Main Vault Tab Export
// =============================================================================

export function VaultTab() {
	const [view, setView] = createSignal<VaultView>("polars");
	const [selectedIdx, setSelectedIdx] = createSignal(0);

	// Get polars from vault state (reactive)
	const polars = () => getStoredPolars();

	onMount(async () => {
		// Initialize vault on mount
		await initializeVault();
	});

	// Reset selection when polars change
	createEffect(() => {
		const list = polars();
		if (selectedIdx() >= list.length && list.length > 0) {
			setSelectedIdx(list.length - 1);
		}
	});

	const selectedPolar = createMemo(() => {
		const list = polars();
		if (list.length === 0) return null;
		return list[selectedIdx()] ?? null;
	});

	// --- Polar note editor (shared VimInput, note profile) ---
	// `n` from the engaged actions panel and the details panel's Edit Notes
	// affordance open it; the global editorVimMode flag drives the mode.
	const [editingNote, setEditingNote] = createSignal(false);
	const [noteDraft, setNoteDraft] = createSignal("");
	// The last SAVED text (loaded at open, refreshed after each successful
	// save). The editor is clean when the draft equals the baseline — a dirty
	// note refuses :q, and :q! discards back to the baseline.
	const [noteBaseline, setNoteBaseline] = createSignal("");
	const [noteFocused, setNoteFocused] = createSignal(false);
	// The editor session's save target, captured ONCE at open — every save in
	// the session writes to that polar even if the selection changes.
	let noteTargetId: string | null = null;

	// Focus the editor on the next microtask AFTER it opens so the `n` keypress
	// (or click) that opened it isn't delivered to the freshly-focused input,
	// without racing macrotask timers against renders or test flushes.
	createEffect(() => {
		if (!editingNote()) {
			setNoteFocused(false);
			return;
		}
		let cancelled = false;
		queueMicrotask(() => {
			if (!cancelled) setNoteFocused(true);
		});
		onCleanup(() => {
			cancelled = true;
		});
	});

	// While the note editor is open, the shared VimInput owns the keystrokes:
	// set the GLOBAL input mode so App tab/panel shortcuts (q quit, : command
	// mode, digits, panel cycling) can't leak. Restored when the editor closes
	// AND when the tab unmounts (onCleanup) — leaving the tab drops the draft
	// with no implicit save.
	createEffect(() => {
		if (editingNote()) {
			setInputMode(true);
			onCleanup(() => setInputMode(false));
		}
	});

	// With vim OFF (plain insert editing) Esc cancels the editor without
	// saving, like Learn; with vim ON every Esc belongs to VimInput.
	useGuardedKeyboard("base", (key) => {
		if (state.activeTab !== "vault" || !editingNote()) return;
		if (!state.editorVimMode && key.name === "escape") closeNoteEditor({ discard: true });
	});

	const openNoteEditor = (): void => {
		if (editingNote()) return;
		const polar = selectedPolar();
		if (!polar) return;
		noteTargetId = polar.id;
		setNoteDraft(polar.notes ?? "");
		setNoteBaseline(polar.notes ?? "");
		setEditingNote(true);
	};

	// Close the editor. A discard (:q!) restores the draft to the baseline so
	// nothing unsaved lingers; a clean close (:q, :wq) keeps the saved text.
	const closeNoteEditor = (options?: { discard?: boolean }): void => {
		if (options?.discard) setNoteDraft(noteBaseline());
		setEditingNote(false);
	};

	// Persist the current draft WITHOUT closing (Ctrl+S, :w). The baseline is
	// refreshed only after the save RESOLVES, from the text that was actually
	// saved — typing during the async write must not clean the dirty flag for
	// text that never reached the vault. Failures reject, so the shared save
	// path publishes "Save failed: …" and :wq stays open.
	const saveNote = async (): Promise<string> => {
		if (!noteTargetId) throw new Error("No polar selected");
		const saved = noteDraft();
		const message = await updateVaultPolarNotes(noteTargetId, saved);
		setNoteBaseline(saved);
		return message;
	};

	const handleRefresh = () => {
		refreshStoredPolars();
		setStatusMessage("Vault refreshed");
	};

	// Load/export must select the airfoil BEFORE publishing the stored polar:
	// selectAirfoil's documented invalidation clears every output owned by the
	// PREVIOUS airfoil (currentPolar included), so publishing first would be
	// wiped and the analysis tab would land on an airfoil with no polar. A
	// failed selection aborts with a status message instead of publishing a
	// polar that no longer matches the selected airfoil.
	const selectStoredAirfoil = (polar: StoredPolar, action: string): boolean => {
		try {
			selectAirfoil(polar.polar.airfoil);
			return true;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			setStatusMessage(`${action} failed: ${message}`);
			return false;
		}
	};

	const handleLoad = () => {
		const polar = selectedPolar();
		if (polar) {
			if (!selectStoredAirfoil(polar, "Load")) return;
			setCurrentPolar(polar.polar);
			setStatusMessage(`Loaded polar: ${polar.polar.airfoil.name}`);
			setActiveTab("analysis");
		}
	};

	const handleExport = () => {
		const polar = selectedPolar();
		if (polar) {
			if (!selectStoredAirfoil(polar, "Export")) return;
			// Set the current polar and airfoil in state so ExportOverlay can use them
			setCurrentPolar(polar.polar);
			openExport();
		}
	};

	const handleDelete = async () => {
		const polar = selectedPolar();
		if (polar) {
			const deleted = await deletePolarFromVault(polar.id);
			if (deleted) {
				// Keep the highlight on the item that slid into the slot (the next
				// entry) — only step back when the LAST item was deleted. Blindly
				// decrementing moved a middle-item selection to the PREVIOUS entry.
				const len = polars().length;
				setSelectedIdx(Math.min(selectedIdx(), Math.max(0, len - 1)));
			}
		}
	};

	const handleCompare = () => {
		const polar = selectedPolar();
		if (polar) {
			// Add the vault polar to comparison
			const added = addPolarToComparison(polar.polar);
			if (added) {
				setStatusMessage(`Added ${polar.polar.airfoil.name} to comparison. Press 2 for Analysis tab.`);
			}
		}
	};

	const handleTogglePin = async () => {
		const polar = selectedPolar();
		if (polar) {
			await togglePolarPin(polar.id);
		}
	};

	return {
		browser: (
			<PolarBrowserPanel
				polars={polars()}
				selectedIdx={selectedIdx()}
				onSelect={setSelectedIdx}
				view={view()}
				onViewChange={setView}
				onRefresh={handleRefresh}
				editingNote={editingNote()}
			/>
		),
		main: (
			<PolarDetailPanel
				polar={selectedPolar()}
				editingNote={editingNote()}
				noteDraft={noteDraft()}
				noteBaseline={noteBaseline()}
				noteFocused={noteFocused()}
				onEditNotes={openNoteEditor}
				onNoteDraft={setNoteDraft}
				onSaveNote={saveNote}
				onCloseNoteEditor={closeNoteEditor}
			/>
		),
		results: (
			<VaultActionsPanel
				polar={selectedPolar()}
				onLoad={handleLoad}
				onExport={handleExport}
				onDelete={handleDelete}
				onCompare={handleCompare}
				onTogglePin={handleTogglePin}
				onEditNotes={openNoteEditor}
				editingNote={editingNote()}
			/>
		),
	};
}
