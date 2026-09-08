/**
 * Learn / Theory reader — a full-screen, navigable, searchable reference for the
 * aerospace curriculum + tool manuals (content in src/learn/).
 *
 * Layout: nav tree (modules → sections) · scrollable content and sources. Keys: j/k move
 * section · [ / ] previous/next module · g/G ends · Tab cycles code blocks ·
 * y copies the focused code block to the system clipboard (OSC-52) · / search ·
 * Esc closes (or leaves search/content focus). Figures and equations use
 * kitty/sixel graphics with a text fallback.
 */

import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { COURSE } from "../../learn/content";
import { searchCourse, type SearchHit } from "../../learn/search";
import { copyToClipboard } from "../../learn/clipboard";
import { type NoteMap, getNote, loadNotes, persistNotes, sectionHasNote, setNote } from "../../learn/notes";
import {
	type LearnProgress,
	EMPTY_PROGRESS,
	isRead,
	loadProgress,
	markRead,
	moduleReadCount,
	persistProgress,
} from "../../learn/progress";
import type { Block, Module, Section, Source, Tone } from "../../learn/types";
import { DIAGRAMS } from "../../visualization/learn-diagrams";
import { decodeAsset, scaleImage } from "../../learn/image-asset";
import type { DecodedImage } from "../../visualization/png-decoder";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import { closeLearn, consumeLearnJump, displayState, setStatusMessage, state } from "../stores/appStore";
import { KittyPlotImage } from "./KittyPlotImage";
import { VimInput } from "./VimInput";
import { BlockView, formatSource } from "./learn/BlockView";
import { fitCentered } from "../../visualization/fit-centered";
import { type FlatEntry, flattenCourse } from "../../learn/flatten";
import { EQ_IMAGES } from "../../learn/eq-manifest";

const FLAT: FlatEntry[] = flattenCourse(COURSE);

// Injectable persistence seam for the note editor — tests swap in a
// deterministic fake so overlapping saves can be driven without real disk I/O.
let persistNotesImpl: (map: NoteMap) => Promise<void> = persistNotes;
export function setLearnNotesPersistence(persist: (map: NoteMap) => Promise<void>): void {
	persistNotesImpl = persist;
}



function writeTerminalRaw(renderer: ReturnType<typeof useRenderer>, data: string): void {
	const internal = renderer as unknown as {
		realStdoutWrite?: (this: typeof process.stdout, chunk: string, enc?: BufferEncoding) => boolean;
	};
	if (typeof internal.realStdoutWrite === "function") {
		internal.realStdoutWrite.call(process.stdout, data, "utf8");
		return;
	}
	process.stdout.write(data);
}




export function LearnOverlay(props: { decodeImage?: typeof decodeAsset } = {}) {
	const renderer = useRenderer();
	const dimensions = useTerminalDimensions();
	const navWidth = (): number => dimensions().width < 100 ? 22 : 30;
	const [cursor, setCursor] = createSignal(0);
	const [codeIdx, setCodeIdx] = createSignal(0);
	// Three-state focus (like the app's panels): "nav" = j/k move between sections;
	// "content" = keyboard is locked into the reading pane, j/k move a block cursor
	// and scroll the material, and `n` pins a note where that cursor sits.
	const [contentFocus, setContentFocus] = createSignal(false);
	const [blockCursor, setBlockCursor] = createSignal(0);
	const [searching, setSearching] = createSignal(false);
	const [query, setQuery] = createSignal("");
	const [hitSel, setHitSel] = createSignal(0);
	const [diagramOpen, setDiagramOpen] = createSignal(false);
	const [diagramSel, setDiagramSel] = createSignal(0);
	const [diagramTick, setDiagramTick] = createSignal(0);
	const [revealAnswers, setRevealAnswers] = createSignal(false);
	// Personal notes pinned to sections (persisted to ~/.aerotui/learn-notes.json).
	const [notes, setNotes] = createSignal<NoteMap>({});
	// Reading progress: visited sections + resume point (~/.aerotui/learn-progress.json).
	const [progress, setProgress] = createSignal<LearnProgress>(EMPTY_PROGRESS);
	const [progressLoaded, setProgressLoaded] = createSignal(false);
	let progressPersistTimer: ReturnType<typeof setTimeout> | undefined;
	const [notesLoaded, setNotesLoaded] = createSignal(false);
	const [editingNote, setEditingNote] = createSignal(false);
	// Focus the note <input> one tick AFTER it opens, so the `n` keypress that
	// opened it isn't also delivered to the freshly-focused input (it would leak
	// in as a leading "n").
	const [noteFocused, setNoteFocused] = createSignal(false);
	let noteFocusTimer: ReturnType<typeof setTimeout> | undefined;
	// The fullscreen diagram box is an empty flexGrow box; its measured size can
	// oscillate, and writing setDiagramTick SYNCHRONOUSLY inside onSizeChange
	// re-enters OpenTUI's layout pass → an infinite onResize→updateLayout→render
	// loop. Defer + throttle the tick so the signal write lands OUTSIDE layout.
	let diagramSizeTimer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => {
		if (diagramSizeTimer) clearTimeout(diagramSizeTimer);
		if (navScrollTimer) clearTimeout(navScrollTimer);
	});
	const onDiagramBoxResize = (): void => {
		if (diagramSizeTimer) return;
		diagramSizeTimer = setTimeout(() => {
			diagramSizeTimer = undefined;
			setDiagramTick((v) => v + 1);
		}, 60);
	};
	createEffect(() => {
		if (noteFocusTimer) clearTimeout(noteFocusTimer);
		if (editingNote()) noteFocusTimer = setTimeout(() => setNoteFocused(true), 0);
		else setNoteFocused(false);
	});
	const [noteDraft, setNoteDraft] = createSignal("");
	// The last PERSISTED text (loaded at open, refreshed after each save). The
	// editor is clean when the draft equals the baseline — a dirty note refuses
	// :q, and :q! discards back to the baseline.
	const [noteBaseline, setNoteBaseline] = createSignal("");
	// Responsive editor height: grows with the terminal, but at least 3 rows
	// and capped at 8 so a long note never swallows the reading pane.
	const noteMaxRows = (): number => Math.max(3, Math.min(8, Math.floor(renderer.height / 8)));
	// neovim-style "yank flash": flashes the copied code block for a moment.
	const [flashCopy, setFlashCopy] = createSignal(false);
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	let navScrollTimer: ReturnType<typeof setTimeout> | undefined;

	const entry = createMemo(() => FLAT[Math.max(0, Math.min(FLAT.length - 1, cursor()))]);
	const currentNote = createMemo(() => getNote(notes(), entry().module.id, entry().section.id));
	// Load saved notes once, the first time the reader opens. The `:learn <module>`
	// jump is handled on EVERY open (not just the first — progressLoaded stays true
	// after the first visit, so a second `:learn x` would otherwise be ignored and
	// the stale jump would fire on some later first-open).
	createEffect(() => {
		if (!state.learnOpen) return;
		const hadJump = state.learnInitialModule != null;
		if (hadJump) {
			const idx = FLAT.findIndex((e) => e.module.id === state.learnInitialModule);
			if (idx >= 0) setCursor(idx);
			consumeLearnJump(); // consume the one-shot jump
		}
		if (!progressLoaded()) {
			setProgressLoaded(true);
			void loadProgress().then((p) => {
				setProgress(p);
				// Resume where the reader last was (cross-session) — but never over
				// the jump this open requested (hadJump is captured per open).
				if (!hadJump && p.lastModuleId && p.lastSectionId) {
					const idx = FLAT.findIndex(
						(e) => e.module.id === p.lastModuleId && e.section.id === p.lastSectionId,
					);
					if (idx >= 0) setCursor(idx);
				}
			});
		}
		if (!notesLoaded()) {
			setNotesLoaded(true);
			void loadNotes().then(setNotes);
		}
	});
	// Where a new note anchors: the cursor's block when reading (content focus),
	// else the section as a whole.
	const noteAnchor = createMemo<number | undefined>(() =>
		diagramOpen() ? activeViewable()?.blockIndex : contentFocus() ? blockCursor() : undefined,
	);
	// The editor session's save target, captured ONCE at open time — every save
	// in the session writes to that module/section/block even if the live
	// navigation state changes, so a note can never drift to a new anchor.
	let noteTarget: { moduleId: string; sectionId: string; blockIndex?: number } | null = null;
	// Saves serialize through this chain: overlapping Ctrl+S / :w / :wq runs
	// persist in call order, each completing before the next starts, so a slow
	// earlier save can never overwrite a later save's disk state or baseline.
	// Each call awaits ITS OWN completion; a failure rejects only that call and
	// the chain swallows it so later saves still run.
	let noteSaveChain: Promise<void> = Promise.resolve();
	// Open the note editor loaded with the saved text for the anchor ("" when
	// none) and prime the dirty baseline from that same saved text.
	const openNoteEditor = (blockIndex?: number): void => {
		const e = entry();
		noteTarget = { moduleId: e.module.id, sectionId: e.section.id, blockIndex };
		const existing = getNote(notes(), e.module.id, e.section.id, blockIndex)?.text ?? "";
		setNoteDraft(existing);
		setNoteBaseline(existing);
		setEditingNote(true);
	};
	// Persist the current draft WITHOUT closing the editor (Ctrl+S, :w). The
	// draft and the save target are captured at call time, the baseline is
	// refreshed only after the disk write settles and from the text that was
	// actually saved — typing during the async write must not clear the dirty
	// flag for text that never reached the disk. Resolves with the success
	// message ("Note saved" / "Note cleared") so the shared save path can
	// publish the correct status.
	const saveNote = async (): Promise<string> => {
		const saved = noteDraft();
		const target = noteTarget ?? {
			moduleId: entry().module.id,
			sectionId: entry().section.id,
			blockIndex: undefined,
		};
		const run = noteSaveChain.then(async () => {
			const next = setNote(notes(), target.moduleId, target.sectionId, saved, Date.now(), target.blockIndex);
			setNotes(next);
			await persistNotesImpl(next);
			setNoteBaseline(saved);
			return saved.trim() ? "Note saved" : "Note cleared";
		});
		noteSaveChain = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	};
	// Close the editor. A discard (:q!) restores the draft to the baseline so
	// nothing unsaved lingers; a clean close (:q, :wq) keeps the saved text.
	const closeNoteEditor = (options?: { discard?: boolean }): void => {
		if (options?.discard) setNoteDraft(noteBaseline());
		setEditingNote(false);
	};
	const codeBlocks = createMemo(() => entry().section.blocks.filter((b) => b.kind === "code"));
	const hasProblems = createMemo(() => entry().section.blocks.some((b) => b.kind === "problem"));
	// Hide answers again whenever the section changes.
	createEffect(() => {
		void cursor();
		setRevealAnswers(false);
	});
	// Every visited section counts as read; persist (debounced) so the resume
	// point and read-marks survive across sessions.
	createEffect(() => {
		const e = entry();
		if (!state.learnOpen || !progressLoaded()) return;
		setProgress((p) => markRead(p, e.module.id, e.section.id, Date.now()));
		if (progressPersistTimer) clearTimeout(progressPersistTimer);
		progressPersistTimer = setTimeout(() => void persistProgress(progress()), 400);
	});
	// Keep the selected section centered in the nav (the list follows the cursor).
	createEffect(() => {
		void cursor();
		void dimensions();
		void diagramOpen();
		if (!state.learnOpen || searching()) return;
		if (navScrollTimer) clearTimeout(navScrollTimer);
		navScrollTimer = setTimeout(() => {
			const sb = renderer.root.findDescendantById("learn-nav-scroll") as unknown as
				| { y: number; height: number; scrollTop: number }
				| null;
			const row = renderer.root.findDescendantById("learn-nav-cursor") as unknown as
				| { y: number }
				| null;
			if (!sb || !row) return;
			// Row's offset within the scroll content, then center it in the viewport.
			const contentY = row.y - sb.y + sb.scrollTop;
			sb.scrollTop = Math.max(0, Math.round(contentY - sb.height / 2)); // setter clamps to content
		}, 0);
	});
	// Figures viewable in the fullscreen `d` viewer: procedural diagrams (ascii
	// blocks with a diagramId) and bundled images (image blocks).
	type Viewable =
		| { kind: "diagram"; diagramId: string; caption?: string; fallback: string; blockIndex: number }
		| { kind: "image"; asset: string; caption?: string; fallback: string; credit?: string; blockIndex: number };
	const viewables = createMemo<Viewable[]>(() => {
		const out: Viewable[] = [];
		entry().section.blocks.forEach((b, i) => {
			if (b.kind === "ascii" && b.diagramId && b.diagramId in DIAGRAMS)
				out.push({ kind: "diagram", diagramId: b.diagramId, caption: b.caption, fallback: b.art, blockIndex: i });
			else if (b.kind === "image")
				out.push({ kind: "image", asset: b.asset, caption: b.caption, fallback: b.alt, credit: b.credit, blockIndex: i });
			else if (b.kind === "math" && EQ_IMAGES[b.latex])
				out.push({ kind: "image", asset: EQ_IMAGES[b.latex], caption: b.caption ?? b.unicode, fallback: b.unicode, blockIndex: i });
		});
		return out;
	});
	const graphicsOK = (): boolean =>
		displayState.mode === "graphics" && (getProtocol() === "kitty" || getProtocol() === "sixel");
	const activeViewable = createMemo(() => {
		const ds = viewables();
		return ds.length ? ds[Math.min(diagramSel(), ds.length - 1)] : null;
	});
	createEffect(() => {
		void activeViewable();
		const timer = setTimeout(() => {
			const sb = renderer.root.findDescendantById("learn-figure-text-scroll") as ScrollBoxRenderable | undefined;
			if (sb) sb.scrollTop = 0;
		}, 0);
		onCleanup(() => clearTimeout(timer));
	});
	const [decodedImg, setDecodedImg] = createSignal<DecodedImage | null>(null);
	// Decode the active image asset (async) when the viewer shows one.
	createEffect(() => {
		const v = activeViewable();
		let current = true;
		onCleanup(() => { current = false; });
		setDecodedImg(null);
		if (state.learnOpen && diagramOpen() && v?.kind === "image") {
			void (props.decodeImage ?? decodeAsset)(v.asset).then((img) => {
				// A decode can finish after cycling, closing or reopening the viewer.
				if (current) setDecodedImg(img);
			});
		}
	});
	const cited = createMemo(() => {
		const ids = new Set<string>();
		for (const b of entry().section.blocks) if (b.kind === "citation") for (const s of b.sources) ids.add(s);
		return [...ids].map((id) => COURSE.sources[id]).filter(Boolean) as Source[];
	});
	const hits = createMemo<SearchHit[]>(() => (query().trim() ? searchCourse(COURSE, query()) : []));
	// A scrolling window so hits past the viewport (~15 rows) stay reachable and the
	// selected hit is always visible — the flat list rendered everything with no scroll.
	const HITS_VISIBLE = 15;
	const hitWindowStart = createMemo(() => {
		const n = hits().length;
		if (n <= HITS_VISIBLE) return 0;
		return Math.max(
			0,
			Math.min(n - HITS_VISIBLE, hitSel() - Math.floor(HITS_VISIBLE / 2)),
		);
	});
	// "See also" cross-references in this section, flattened + numbered for the
	// digit-key jump (the course links to itself).
	const xrefTargets = createMemo<{ label: string; moduleId: string; sectionId: string }[]>(() => {
		const out: { label: string; moduleId: string; sectionId: string }[] = [];
		for (const b of entry().section.blocks) if (b.kind === "xref") out.push(...b.items);
		return out;
	});

	const goTo = (moduleId: string, sectionId: string): void => {
		const idx = FLAT.findIndex((e) => e.module.id === moduleId && e.section.id === sectionId);
		if (idx >= 0) {
			setCursor(idx);
			setCodeIdx(0);
			// Reset like move() — jumping to a shorter section while in content focus left
			// blockCursor pointing past the end, so `n` saved a note keyed to a nonexistent
			// block (phantom 📝 marker, "(on block N)" in the export).
			setBlockCursor(0);
			setContentFocus(false);
		}
	};

	const move = (delta: number): void => {
		setCursor((c) => Math.max(0, Math.min(FLAT.length - 1, c + delta)));
		setCodeIdx(0);
		setBlockCursor(0);
		setContentFocus(false); // changing section drops back to nav focus
	};

	const blockCount = (): number => entry().section.blocks.length;

	// Adjust the content scrollbox's scrollTop directly (px ~ rows). Used for the
	// Tab-focused code block and the block cursor scroll-into-view, and page keys.
	const contentScrollBox = (): { y: number; height: number; scrollTop: number } | null =>
		renderer.root.findDescendantById("learn-content-scroll") as unknown as {
			y: number;
			height: number;
			scrollTop: number;
		} | null;

	// All section changes (keys, module/search jumps and cross-references) start
	// at the new heading. Wait for the replacement content to finish its layout.
	createEffect(() => {
		void entry();
		const timer = setTimeout(() => {
			const sb = contentScrollBox();
			if (sb) sb.scrollTop = 0;
		}, 0);
		onCleanup(() => clearTimeout(timer));
	});

	const scrollIdIntoView = (id: string): void => {
		setTimeout(() => {
			const sb = contentScrollBox();
			const row = renderer.root.findDescendantById(id) as unknown as { y: number; height: number } | null;
			if (!sb || !row) return;
			const contentY = row.y - sb.y + sb.scrollTop;
			const rowH = row.height || 3;
			if (contentY < sb.scrollTop || contentY + rowH > sb.scrollTop + sb.height)
				sb.scrollTop = Math.max(0, Math.round(contentY - sb.height / 2)); // setter clamps to content
		}, 0);
	};

	// Move the reading cursor over blocks (content focus); keep it visible and, if
	// it lands on a code block, sync the copy target so `y` copies that block.
	const moveBlock = (delta: number): void => {
		setBlockCursor((c) => Math.max(0, Math.min(blockCount() - 1, c + delta)));
		const b = entry().section.blocks[blockCursor()];
		if (b?.kind === "code") {
			const i = codeBlocks().indexOf(b);
			if (i >= 0) setCodeIdx(i);
		}
		scrollIdIntoView("learn-block-focused");
	};

	const scrollContentPage = (dir: 1 | -1): void => {
		setTimeout(() => {
			const sb = contentScrollBox();
			if (!sb) return;
			sb.scrollTop = Math.max(0, sb.scrollTop + dir * Math.max(1, sb.height - 2));
		}, 0);
	};

	const jumpModule = (dir: 1 | -1): void => {
		const m = entry().moduleIndex + dir;
		const target = FLAT.findIndex((e) => e.moduleIndex === m && e.moduleStart);
		if (target >= 0) {
			setCursor(target);
			setCodeIdx(0);
			// Same reset as move()/goTo — otherwise a stale blockCursor/contentFocus carries
			// into the new (possibly shorter) section.
			setBlockCursor(0);
			setContentFocus(false);
		}
	};

	// Copy a code/command block: the Tab-focused one by default, or an explicit
	// block (e.g. clicked via its copy button — which also becomes the focus).
	const copyCode = async (block?: Block): Promise<void> => {
		const blocks = codeBlocks();
		if (blocks.length === 0) {
			setStatusMessage("No code/command block in this section to copy");
			return;
		}
		const target = block && block.kind === "code" ? block : blocks[Math.min(codeIdx(), blocks.length - 1)];
		if (target.kind !== "code") return;
		const idx = blocks.indexOf(target);
		if (idx >= 0) setCodeIdx(idx);
		const how = await copyToClipboard(target.code, (d) => writeTerminalRaw(renderer, d));
		setStatusMessage(`Copied to clipboard (${how}): ${target.code.split("\n")[0].slice(0, 60)}`);
		// neovim-style yank flash: briefly highlight the block that was copied.
		setFlashCopy(true);
		if (flashTimer) clearTimeout(flashTimer);
		flashTimer = setTimeout(() => setFlashCopy(false), 450);
		scrollIdIntoView("learn-code-focused");
	};

	useGuardedKeyboard("learn", (key) => {

		// Fullscreen diagram viewer captures keys while open.
		if (diagramOpen()) {
			if (key.name === "escape" || key.name === "d" || key.name === "q") return setDiagramOpen(false);
			if (key.name === "pagedown" || key.name === "pageup") {
				const sb = renderer.root.findDescendantById("learn-figure-text-scroll") as ScrollBoxRenderable | undefined;
				if (sb) sb.scrollTop = Math.max(0, sb.scrollTop + (key.name === "pagedown" ? 1 : -1) * Math.max(1, sb.height - 2));
				return;
			}
			const n = viewables().length;
			if (key.name === "right" || key.name === "l" || key.name === "down" || key.name === "j")
				return setDiagramSel((i) => (n ? (i + 1) % n : 0));
			if (key.name === "left" || key.name === "h" || key.name === "up" || key.name === "k")
				return setDiagramSel((i) => (n ? (i - 1 + n) % n : 0));
			// n: annotate THIS diagram — drop back to the reader with the note editor
			// open on its block, so the note pins to the figure.
			if (key.name === "n") {
				const v = activeViewable();
				if (v) {
					setDiagramOpen(false);
					setContentFocus(true);
					setBlockCursor(v.blockIndex);
					openNoteEditor(v.blockIndex);
				}
				return;
			}
			return;
		}

		// While the note editor is open, the shared VimInput owns the keystrokes
		// (typing, motions, Ctrl+S, the editor-local Ex line). Nothing else is
		// handled here so reader nav keys can't also fire.
		// Escape ownership: with vim ON every Esc must reach VimInput (insert/
		// visual -> normal, cancel the Ex line) — closing is :q/:q!/:wq, so Esc
		// must NOT close the editor. With vim OFF (plain insert editing) Esc
		// cancels the editor without saving, like the old native input.
		if (editingNote()) {
			if (!state.editorVimMode && key.name === "escape") return closeNoteEditor({ discard: true });
			return;
		}

		if (searching()) {
			if (key.name === "escape") return setSearching(false);
			if (key.name === "return") {
				const h = hits()[hitSel()];
				if (h) {
					goTo(h.moduleId, h.sectionId);
					setSearching(false);
				}
				return;
			}
			if (key.name === "up") return setHitSel((i) => Math.max(0, i - 1));
			// Clamp ≥ 0 — with no hits, hits().length−1 = −1 drove hitSel negative.
			if (key.name === "down")
				return setHitSel((i) => Math.max(0, Math.min(hits().length - 1, i + 1)));
			if (key.name === "backspace") {
				setQuery((q) => q.slice(0, -1));
				setHitSel(0);
				return;
			}
			if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
				setQuery((q) => q + key.sequence);
				setHitSel(0);
			}
			return;
		}

		// Enter / Esc drive the nav ↔ content focus lock (three-state, like the app's
		// panels): Enter locks the keyboard into the reading pane; Esc backs out.
		if (key.name === "return") {
			if (contentFocus()) return setContentFocus(false);
			setContentFocus(true);
			setBlockCursor(0);
			scrollIdIntoView("learn-block-focused");
			return;
		}
		if (key.name === "escape") {
			if (contentFocus()) return setContentFocus(false);
			return closeLearn();
		}
		if (key.name === "q") return closeLearn();

		// j/k (+ arrows): sections in nav focus; the block cursor + material scroll
		// in content focus.
		if (key.name === "j" || key.name === "down") return void (contentFocus() ? moveBlock(1) : move(1));
		if (key.name === "k" || key.name === "up") return void (contentFocus() ? moveBlock(-1) : move(-1));
		if (key.name === "g") {
			if (contentFocus()) {
				setBlockCursor(key.shift ? Math.max(0, blockCount() - 1) : 0);
				scrollIdIntoView("learn-block-focused");
				return;
			}
			return void (key.shift ? setCursor(FLAT.length - 1) : setCursor(0));
		}
		// Page through the material while reading.
		if (contentFocus() && (key.name === "space" || key.name === "pagedown")) return scrollContentPage(1);
		if (contentFocus() && (key.name === "pageup" || key.name === "b")) return scrollContentPage(-1);

		switch (key.name) {
			case "tab":
				setCodeIdx((i) => (codeBlocks().length ? (i + 1) % codeBlocks().length : 0));
				scrollIdIntoView("learn-code-focused");
				return;
			case "y":
				void copyCode();
				return;
			case "d":
				if (viewables().length) {
					setDiagramSel(0);
					setDiagramOpen(true);
				} else {
					setStatusMessage("No diagram in this section");
				}
				return;
			case "a":
				if (hasProblems()) setRevealAnswers((v) => !v);
				else setStatusMessage("No problems in this section");
				return;
			case "n":
				openNoteEditor(noteAnchor());
				return;
		}
		// Digit keys 1–9 follow the Nth "see also" cross-reference in this section.
		if (/^[1-9]$/.test(key.name ?? "")) {
			const t = xrefTargets()[Number(key.name) - 1];
			if (t) {
				goTo(t.moduleId, t.sectionId);
				return;
			}
		}
		// Symbol keys arrive primarily via key.name in OpenTUI (key.sequence is a
		// less reliable fallback) — check both.
		if (key.name === "[" || key.sequence === "[") return jumpModule(-1);
		if (key.name === "]" || key.sequence === "]") return jumpModule(1);
		if (key.name === "/" || key.sequence === "/") {
			setSearching(true);
			setQuery("");
			setHitSel(0);
		}
	});

	if (!state.learnOpen) return null;

	return (
		<box
			position="absolute"
			top={1}
			left={1}
			right={1}
			bottom={1}
			zIndex={300}
			border
			borderColor="#00d0ff"
			backgroundColor="#070710"
			flexDirection="column"
		>
			{/* Keep navigation and actions on their own lines at every terminal size. */}
			<box flexShrink={0} flexDirection="column" paddingLeft={1} paddingRight={1}>
				<text fg="#00d0ff" attributes={TextAttributes.BOLD} flexShrink={0}>
					Learn — {COURSE.title}
				</text>
				<text fg="#aab2c0" flexShrink={0}>
					{contentFocus()
						? "j/k block · PgUp/PgDn scroll · Enter/Esc sections · q close"
						: "j/k section · Enter read · [ ] module · / search · Esc close"}
				</text>
				<text fg="#7a8290" flexShrink={0}>
					{viewables().length ? "d figures · " : ""}n note · Tab code · y copy · 1-9 see-also
				</text>
			</box>

			<Show when={!diagramOpen()}>
			<box flexGrow={1} minHeight={0} flexDirection="row" borderColor="#222a3a" border={["top"]}>
				{/* Left: nav OR search results */}
				<box width={navWidth()} flexShrink={0} minHeight={0} flexDirection="column" paddingLeft={1} paddingRight={1} borderColor="#222a3a" border={["right"]}>
					<Show
						when={!searching()}
						fallback={
							<box flexDirection="column">
								<text fg="#00d0ff" attributes={TextAttributes.BOLD}>/{query()}▌</text>
								<text fg="#555">
									{hits().length} hits · ↑↓ Enter
									{hitWindowStart() > 0 ? "  ▲ more" : ""}
									{hitWindowStart() + HITS_VISIBLE < hits().length ? "  ▼ more" : ""}
								</text>
								<box height={1} />
								<For each={hits().slice(hitWindowStart(), hitWindowStart() + HITS_VISIBLE)}>
									{(h, i) => {
										const idx = () => i() + hitWindowStart();
										return (
											<box flexDirection="column" marginTop={i() === 0 ? 0 : 1}>
												<text
													fg={idx() === hitSel() ? "#0a0a1a" : "#cccccc"}
													bg={idx() === hitSel() ? "#00d0ff" : undefined}
												>
													{h.sectionTitle}
												</text>
												<text fg="#667">{h.moduleTitle}</text>
											</box>
										);
									}}
								</For>
							</box>
						}
					>
						<scrollbox id="learn-nav-scroll" flexGrow={1}>
							<box flexDirection="column">
								<For each={FLAT}>
									{(e, i) => (
										<box flexDirection="column" id={i() === cursor() ? "learn-nav-cursor" : undefined}>
											<Show when={e.moduleStart}>
												<box marginTop={i() === 0 ? 0 : 1}>
													<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
														{e.module.title}
													</text>
												</box>
												<Show when={e.module.minutes}>
													<text fg="#556">
														{e.module.level} · {e.module.minutes} min · {moduleReadCount(progress(), e.module.id, e.module.sections.map((x) => x.id))}/{e.module.sections.length} read
													</text>
												</Show>
											</Show>
											<text
												fg={i() === cursor() ? "#0a0a1a" : "#aab2c0"}
												bg={i() === cursor() ? "#00d0ff" : undefined}
											>
												{i() === cursor() ? "› " : "  "}
												{isRead(progress(), e.module.id, e.section.id) && i() !== cursor() ? "✓ " : ""}
												{sectionHasNote(notes(), e.module.id, e.section.id) ? "📝 " : ""}
												{e.section.title}
											</text>
										</box>
									)}
								</For>
							</box>
						</scrollbox>
					</Show>
				</box>

				{/* Center: content */}
				<box flexGrow={1} minWidth={0} minHeight={0} flexDirection="column" paddingLeft={1} paddingRight={1}>
					<scrollbox id="learn-content-scroll" flexGrow={1} minHeight={0}>
						<box flexDirection="column" maxWidth={88} paddingBottom={1}>
						<box flexShrink={0}>
							<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
								{entry().section.title}
							</text>
						</box>
						<Show when={entry().section.summary}>
							<text fg="#7a8290" flexShrink={0}>{entry().section.summary}</text>
						</Show>
						<Show when={currentNote() && !editingNote()}>
							<box marginTop={1} border={["left"]} borderColor="#e0b000" paddingLeft={1}>
								<text fg="#f0c850">📝 {currentNote()?.text}</text>
							</box>
						</Show>
							<For each={entry().section.blocks}>
									{(block, i) => {
										const idx = i();
										// Kept as functions so the JSX stays reactive to codeIdx / blockCursor /
										// notes changing WITHOUT the section changing (the old code computed this
										// once, so Tab never moved the visible focus — the reported bug).
										const isFocusedCode = (): boolean =>
											block.kind === "code" &&
											codeBlocks()[Math.min(codeIdx(), Math.max(0, codeBlocks().length - 1))] === block;
										const isBlockCursor = (): boolean => contentFocus() && idx === blockCursor();
										const blockNote = () => getNote(notes(), entry().module.id, entry().section.id, idx);
										return (
											<box
												flexDirection="column"
												id={isBlockCursor() ? "learn-block-focused" : undefined}
												border={isBlockCursor() ? ["left"] : false}
												borderColor="#00d0ff"
												paddingLeft={isBlockCursor() ? 1 : 0}
											>
												<Show
													when={block.kind === "xref"}
													fallback={
														<BlockView
															block={block}
															focused={isFocusedCode()}
															reveal={revealAnswers()}
															flash={isFocusedCode() && flashCopy()}
															onCopy={block.kind === "code" ? () => void copyCode(block) : undefined}
															codeId={isFocusedCode() ? "learn-code-focused" : undefined}
														/>
													}
												>
													<box flexDirection="column" marginTop={1} border={["left"]} borderColor="#5aa0ff" paddingLeft={1}>
														<text fg="#8ab4ff" attributes={TextAttributes.BOLD}>↪ SEE ALSO (press the number to jump)</text>
														<For each={block.kind === "xref" ? block.items : []}>
															{(it) => (
																<text fg="#8ab4ff">
																	{" "}
																	{xrefTargets().indexOf(it) + 1}. {it.label}
																</text>
															)}
														</For>
													</box>
												</Show>
												<Show when={blockNote()}>
													<box marginTop={1} border={["left"]} borderColor="#e0b000" paddingLeft={1}>
														<text fg="#f0c850">📝 {blockNote()?.text}</text>
													</box>
												</Show>
											</box>
										);
									}}
								</For>
							{/* Sources remain reachable with the same page keys as the text. */}
							<box flexDirection="column" flexShrink={0} marginTop={1} borderColor="#222a3a" border={["top"]}>
								<text fg="#888888" attributes={TextAttributes.BOLD}>
									SOURCES
								</text>
								<box height={1} />
								<Show
									when={cited().length > 0}
									fallback={<text fg="#556">(no citations in this section)</text>}
								>
									<For each={cited()}>
										{(s) => (
											<box flexDirection="column" marginTop={1}>
												<text fg="#9ab">{s.authors}{s.year ? ` (${s.year})` : ""}</text>
												<text fg="#778">{s.title}</text>
												<text fg="#556">{s.publisher}</text>
												<Show when={s.url}>
													<text fg="#46607a">{s.url}</text>
												</Show>
											</box>
										)}
									</For>
								</Show>
							</box>
						</box>
					</scrollbox>
					{/* Note editor — the shared VimInput (note profile): full Vim
					    editing (motions, text objects, Ctrl+V paste, local :w/:q/:q!/
					    :wq), Enter inserts newlines, Ctrl+S/:w save while staying
					    open, and the global editorVimMode flag drives the mode.
					    Clearing the text then saving deletes the note. */}
					<Show when={editingNote()}>
						<box flexDirection="column" flexShrink={0} border borderColor="#e0b000" paddingLeft={1} paddingRight={1}>
							<box flexDirection="row">
								<text fg="#f0c850" attributes={TextAttributes.BOLD}>📝 note</text>
								<box flexGrow={1} />
								<text fg="#7a8290">Ctrl+S/:w save · :q close · :q! discard · Alt+V Vim</text>
							</box>
							<VimInput
								value={noteDraft()}
								onInput={setNoteDraft}
								onSubmit={() => {}}
								enabled={editingNote()}
								focused={noteFocused()}
								vimMode={state.editorVimMode}
								profile="note"
								placeholder="Type your note…"
								maxRows={noteMaxRows()}
								dirty={noteDraft() !== noteBaseline()}
								onSave={() => saveNote()}
								onClose={(options) => closeNoteEditor(options)}
								allowInOverlay
							/>
						</box>
					</Show>
				</box>
			</box>
			</Show>

			{/* Fullscreen diagram viewer — real kitty/sixel line drawing, ASCII fallback. */}
			<Show when={diagramOpen()}>
				<box
					position="absolute"
					top={1}
					left={1}
					right={1}
					bottom={1}
					zIndex={400}
					border
					borderColor="#00ff88"
					backgroundColor="#060610"
					flexDirection="column"
					padding={1}
				>
					<box flexShrink={0} flexDirection="column">
						<text flexShrink={0} fg="#00ff88" attributes={TextAttributes.BOLD}>
							◆ {activeViewable()?.caption ?? "Diagram"}
						</text>
						<text flexShrink={0} fg="#aab2c0">
							{diagramSel() + 1}/{viewables().length} · ←/→ cycle · n: note · Esc/d close
						</text>
						<Show when={!graphicsOK()}>
							<text flexShrink={0} fg="#aab2c0">PgUp/PgDn scroll figure</text>
						</Show>
					</box>
					{/* Your note pinned to THIS figure (if any) — added with `n` here. */}
					<Show when={getNote(notes(), entry().module.id, entry().section.id, activeViewable()?.blockIndex)}>
						<box flexShrink={0} border={["left"]} borderColor="#e0b000" paddingLeft={1}>
							<text fg="#f0c850">
								📝 {getNote(notes(), entry().module.id, entry().section.id, activeViewable()?.blockIndex)?.text}
							</text>
						</box>
					</Show>
					<Show
						when={graphicsOK()}
						fallback={
							<scrollbox id="learn-figure-text-scroll" flexGrow={1} minHeight={0}>
								<For each={(activeViewable()?.fallback ?? "").split("\n")}>
									{(line) => <text fg="#9fd0ff">{line || " "}</text>}
								</For>
								<box height={1} />
								<text fg="#777777">(text fallback — graphics disabled or unavailable)</text>
							</scrollbox>
						}
					>
						<box
							id="learn-diagram-box"
							flexGrow={1}
							onSizeChange={onDiagramBoxResize}
						/>
					</Show>
				</box>
			</Show>

			<KittyPlotImage
				spec={() => null}
				renderBuffer={(w, h) => {
					// Read both dependencies even for the painter's 1×1 tracking probe.
					// Actual paints may be throttled outside Solid's tracking scope.
					const v = activeViewable();
					const img = decodedImg();
					const blank = { data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h };
					// Guard tiny sizes: KittyPlotImage probes renderBuffer(1,1) to track
					// deps, and a procedural diagram at 1×1 can throw (degenerate arrays).
					if (w < 8 || h < 8) return blank;
					if (!v) return blank;
					if (v.kind === "diagram") {
						try {
							// Letterbox: render dense + centred at a capped size instead of
							// stretched across the whole (ultra-wide) viewport.
							return fitCentered(w, h, 1.7, (dw, dh) => DIAGRAMS[v.diagramId](dw, dh));
						} catch {
							return blank; // never let a bad diagram crash the reader
						}
					}
					if (!img) return blank;
					// Preserve the image's own aspect ratio, centred (never stretch it).
					return fitCentered(w, h, Math.max(0.2, img.width / img.height), (dw, dh) => scaleImage(img, dw, dh));
				}}
				boxId="learn-diagram-box"
				imageId={4380}
				active={() => state.learnOpen && diagramOpen() && graphicsOK()}
				paintOverOverlay
				layoutTick={diagramTick}
			/>
		</box>
	);
}
