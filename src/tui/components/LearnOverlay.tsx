/**
 * Learn / Theory reader — a full-screen, navigable, searchable reference for the
 * aerospace curriculum + tool manuals (content in src/learn/).
 *
 * Layout: nav tree (modules → sections) · content · sources. Keys: j/k move
 * section · [ / ] previous/next module · g/G ends · Tab cycles code blocks ·
 * y copies the focused code block to the system clipboard (OSC-52) · / search ·
 * Esc closes (or leaves search). Equations render as their Unicode fallback for
 * now; a kitty/sixel image render lands in a follow-up.
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { useRenderer } from "@opentui/solid";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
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
import { closeLearn, displayState, setStatusMessage, state } from "../stores/appStore";
import { KittyPlotImage } from "./KittyPlotImage";

// Flat, addressable list of sections for linear j/k navigation.
interface FlatEntry {
	module: Module;
	section: Section;
	moduleIndex: number;
	sectionIndex: number;
	/** True on the first section of a module (renders a module header in nav). */
	moduleStart: boolean;
}

const FLAT: FlatEntry[] = COURSE.modules.flatMap((module, moduleIndex) =>
	module.sections.map((section, sectionIndex) => ({
		module,
		section,
		moduleIndex,
		sectionIndex,
		moduleStart: sectionIndex === 0,
	})),
);

const TONE_STYLE: Record<Tone, { color: string; icon: string }> = {
	note: { color: "#4a90d9", icon: "ℹ" },
	tip: { color: "#22dd77", icon: "➜" },
	warning: { color: "#ff9030", icon: "⚠" },
	insight: { color: "#cc88ff", icon: "✦" },
	history: { color: "#9a8c98", icon: "❧" },
};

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

/**
 * Render a diagram/image centred at a sane, capped size inside the (possibly
 * huge, ultra-wide) fullscreen box, on a matching dark background. Without this,
 * diagrams get stretched across the whole viewport and their fixed-size fonts and
 * 2 px strokes look tiny and sparse — the "why is this so empty" problem. `ar` is
 * the desired width/height; `draw` paints at the chosen inner size.
 */
const DIAG_BG: readonly [number, number, number] = [10, 10, 26];
function fitCentered(
	w: number,
	h: number,
	ar: number,
	draw: (dw: number, dh: number) => { data: Uint8ClampedArray; width: number; height: number },
): { data: Uint8ClampedArray; width: number; height: number } {
	const MAXW = 1200;
	const MAXH = 720;
	let dw = Math.min(Math.floor(w * 0.96), MAXW);
	let dh = Math.floor(dw / ar);
	const hcap = Math.min(Math.floor(h * 0.96), MAXH);
	if (dh > hcap) {
		dh = hcap;
		dw = Math.min(Math.floor(dh * ar), Math.floor(w * 0.96), MAXW);
	}
	dw = Math.max(8, dw);
	dh = Math.max(8, dh);
	const inner = draw(dw, dh);
	const out = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		out[i * 4] = DIAG_BG[0];
		out[i * 4 + 1] = DIAG_BG[1];
		out[i * 4 + 2] = DIAG_BG[2];
		out[i * 4 + 3] = 255;
	}
	const ox = Math.floor((w - dw) / 2);
	const oy = Math.floor((h - dh) / 2);
	for (let y = 0; y < dh; y++) {
		const drow = ((y + oy) * w + ox) * 4;
		const srow = y * dw * 4;
		for (let x = 0; x < dw * 4; x++) out[drow + x] = inner.data[srow + x];
	}
	return { data: out, width: w, height: h };
}

function formatSource(s: Source): string {
	const bits = [s.authors, `“${s.title}”`, s.publisher];
	if (s.year) bits.push(String(s.year));
	let out = bits.join(", ");
	if (s.locator) out += ` (${s.locator})`;
	return out;
}

/** Render one content block. `focused` highlights the active code block;
 * `reveal` un-hides problem answers. */
function BlockView(props: {
	block: Block;
	focused: boolean;
	reveal?: boolean;
	flash?: boolean;
	onCopy?: () => void;
	codeId?: string;
}) {
	const b = props.block;
	switch (b.kind) {
		case "heading":
			return (
				<box marginTop={1}>
					<text fg={b.level === 3 ? "#66ccff" : "#00d0ff"} attributes={TextAttributes.BOLD}>
						{b.level === 3 ? "" : "▌ "}
						{b.text}
					</text>
				</box>
			);
		case "prose":
			return (
				<box marginTop={1}>
					<text fg="#cfd4dc">{b.text}</text>
				</box>
			);
		case "list":
			return (
				<box flexDirection="column" marginTop={1}>
					<For each={b.items}>
						{(item, i) => (
							<box flexDirection="row">
								<text fg="#00ff88">{b.ordered ? ` ${i() + 1}. ` : " · "}</text>
								<text fg="#cfd4dc">{item}</text>
							</box>
						)}
					</For>
				</box>
			);
		case "math":
			// Every equation gets its own centred, boxed "card": bold + bright, padded,
			// with a blank line above and below so consecutive equations are clearly
			// separated and easy to read (terminal cells are one size, so this is the
			// prominence lever we have — not a literally larger font).
			return (
				<box flexDirection="column" marginTop={1} marginBottom={1}>
					<box
						flexDirection="column"
						alignItems="center"
						border
						borderColor="#3a5578"
						backgroundColor="#0c1526"
						paddingLeft={2}
						paddingRight={2}
					>
						<text> </text>
						<text fg="#a8e4ff" attributes={TextAttributes.BOLD}>
							{b.unicode}
						</text>
						<text> </text>
					</box>
					<Show when={b.caption}>
						<box paddingLeft={2} marginTop={1}>
							<text fg="#8a94a4" attributes={TextAttributes.ITALIC}>
								{b.caption}
							</text>
						</box>
					</Show>
				</box>
			);
		case "code":
			return (
				<box
					id={props.codeId}
					flexDirection="column"
					marginTop={1}
					border
					borderColor={props.flash ? "#22dd77" : props.focused ? "#00d0ff" : "#334"}
					backgroundColor={props.flash ? "#16301f" : undefined}
					paddingLeft={1}
					paddingRight={1}
				>
					<box flexDirection="row">
						<text fg="#ffaa00">{b.lang}</text>
						<box flexGrow={1} />
						{/* Clickable copy button — click to copy this block (or Tab-focus it + y). */}
						<box
							onMouseDown={() => props.onCopy?.()}
							backgroundColor={props.flash ? "#15803d" : props.focused ? "#0b3a54" : "#243349"}
							paddingLeft={1}
							paddingRight={1}
						>
							<text fg={props.flash ? "#d6ffe4" : "#cfe8ff"} attributes={TextAttributes.BOLD}>
								{props.flash ? "✓ copied" : "⧉ copy"}
							</text>
						</box>
					</box>
					<text fg="#d4d4d4">{b.code}</text>
					<Show when={b.caption}>
						<text fg="#7a8290">{b.caption}</text>
					</Show>
				</box>
			);
		case "ascii":
			return (
				<box
					flexDirection="column"
					marginTop={1}
					border
					borderColor="#2a3550"
					paddingLeft={1}
					paddingRight={1}
				>
					<For each={b.art.split("\n")}>{(line) => <text fg="#9fd0ff">{line || " "}</text>}</For>
					<Show when={b.caption}>
						<text fg="#7a8290">{b.caption}</text>
					</Show>
				</box>
			);
		case "image":
			return (
				<box flexDirection="column" marginTop={1} border borderColor="#2a3550" paddingLeft={1} paddingRight={1}>
					<box flexDirection="row">
						<text fg="#00ff88" attributes={TextAttributes.BOLD}>🖼  figure</text>
						<box flexGrow={1} />
						<text fg="#00ff88">press d to view</text>
					</box>
					<text fg="#cfd4dc">{b.caption ?? b.alt}</text>
					<Show when={b.credit}>
						<text fg="#5a6b8a">{b.credit}</text>
					</Show>
				</box>
			);
		case "callout": {
			const t = TONE_STYLE[b.tone];
			return (
				<box marginTop={1} border={["left"]} borderColor={t.color} paddingLeft={1}>
					<text fg={t.color}>
						{t.icon} {b.text}
					</text>
				</box>
			);
		}
		case "quote":
			return (
				<box flexDirection="column" marginTop={1} border={["left"]} borderColor="#5a6b8a" paddingLeft={2}>
					<text fg="#c8d2e0" attributes={TextAttributes.ITALIC}>
						“{b.text}”
					</text>
					<text fg="#7799bb">— {b.attribution}</text>
					<Show when={b.url}>
						<text fg="#46607a">{b.url}</text>
					</Show>
				</box>
			);
		case "problem":
			return (
				<box flexDirection="column" marginTop={1} border borderColor="#3a4a2a" paddingLeft={1} paddingRight={1}>
					<box flexDirection="row">
						<text fg="#9fd66a" attributes={TextAttributes.BOLD}>✎ PROBLEM</text>
						<box flexGrow={1} />
						<text fg={props.reveal ? "#9fd66a" : "#667"}>{props.reveal ? "answer shown" : "press a to reveal"}</text>
					</box>
					<text fg="#cfd4dc">{b.prompt}</text>
					<Show when={b.given && b.given.length}>
						<box flexDirection="column" marginTop={1}>
							<text fg="#888">Given:</text>
							<For each={b.given}>{(g) => <text fg="#aab2c0"> · {g}</text>}</For>
						</box>
					</Show>
					<Show when={b.hint}>
						<text fg="#8a8">💡 hint: {b.hint}</text>
					</Show>
					<Show when={props.reveal}>
						<box flexDirection="column" marginTop={1} border={["top"]} borderColor="#3a4a2a" paddingTop={1}>
							<Show when={b.working && b.working.length}>
								<For each={b.working}>{(line) => <text fg="#aab2c0">{line}</text>}</For>
							</Show>
							<text fg="#9fd66a" attributes={TextAttributes.BOLD}>✓ {b.answer}</text>
						</box>
					</Show>
				</box>
			);
		case "links":
			return (
				<box flexDirection="column" marginTop={1}>
					<text fg="#888888" attributes={TextAttributes.BOLD}>
						LEARN MORE ↗
					</text>
					<For each={b.items}>
						{(l) => (
							<box flexDirection="column">
								<text fg="#66ccff">· {l.label}{l.note ? ` — ${l.note}` : ""}</text>
								<text fg="#46607a">  {l.url}</text>
							</box>
						)}
					</For>
				</box>
			);
		case "citation":
			return (
				<box flexDirection="column" marginTop={1}>
					<Show when={b.note}>
						<text fg="#8a93a0">{b.note}</text>
					</Show>
					<For each={b.sources}>
						{(id) => (
							<Show when={COURSE.sources[id]}>
								<text fg="#7799bb">— {formatSource(COURSE.sources[id])}</text>
							</Show>
						)}
					</For>
				</box>
			);
		case "xref":
			// Rendered by the content loop (it needs the section-wide numbering for
			// the digit-key jump); nothing to draw here.
			return null;
	}
}

export function LearnOverlay() {
	const renderer = useRenderer();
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
	// neovim-style "yank flash": flashes the copied code block for a moment.
	const [flashCopy, setFlashCopy] = createSignal(false);
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	let navScrollTimer: ReturnType<typeof setTimeout> | undefined;

	const entry = createMemo(() => FLAT[Math.max(0, Math.min(FLAT.length - 1, cursor()))]);
	const currentNote = createMemo(() => getNote(notes(), entry().module.id, entry().section.id));
	// Load saved notes once, the first time the reader opens.
	createEffect(() => {
		if (state.learnOpen && !progressLoaded()) {
			setProgressLoaded(true);
			void loadProgress().then((p) => {
				setProgress(p);
				// Resume where the reader last was (cross-session).
				if (p.lastModuleId && p.lastSectionId) {
					const idx = FLAT.findIndex(
						(e) => e.module.id === p.lastModuleId && e.section.id === p.lastSectionId,
					);
					if (idx >= 0) setCursor(idx);
				}
			});
		}
		if (state.learnOpen && !notesLoaded()) {
			setNotesLoaded(true);
			void loadNotes().then(setNotes);
		}
	});
	// Where a new note anchors: the cursor's block when reading (content focus),
	// else the section as a whole.
	const noteAnchor = createMemo<number | undefined>(() =>
		diagramOpen() ? activeViewable()?.blockIndex : contentFocus() ? blockCursor() : undefined,
	);
	const saveNote = (): void => {
		const e = entry();
		const next = setNote(notes(), e.module.id, e.section.id, noteDraft(), Date.now(), noteAnchor());
		setNotes(next);
		setEditingNote(false);
		void persistNotes(next);
		setStatusMessage(noteDraft().trim() ? "Note saved" : "Note cleared");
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
		});
		return out;
	});
	const graphicsOK = (): boolean =>
		displayState.mode === "graphics" && (getProtocol() === "kitty" || getProtocol() === "sixel");
	const activeViewable = createMemo(() => {
		const ds = viewables();
		return ds.length ? ds[Math.min(diagramSel(), ds.length - 1)] : null;
	});
	const [decodedImg, setDecodedImg] = createSignal<DecodedImage | null>(null);
	// Decode the active image asset (async) when the viewer shows one.
	createEffect(() => {
		const v = activeViewable();
		if (diagramOpen() && v?.kind === "image") {
			setDecodedImg(null);
			void decodeAsset(v.asset).then((img) => {
				if (activeViewable()?.kind === "image") setDecodedImg(img);
			});
		}
	});
	const cited = createMemo(() => {
		const ids = new Set<string>();
		for (const b of entry().section.blocks) if (b.kind === "citation") for (const s of b.sources) ids.add(s);
		return [...ids].map((id) => COURSE.sources[id]).filter(Boolean) as Source[];
	});
	const hits = createMemo<SearchHit[]>(() => (query().trim() ? searchCourse(COURSE, query()) : []));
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
					setNoteDraft(getNote(notes(), entry().module.id, entry().section.id, v.blockIndex)?.text ?? "");
					setEditingNote(true);
				}
				return;
			}
			return;
		}

		// While the note editor is open, a focused <input> owns the keystrokes
		// (cursor, editing, horizontal scroll). We only intercept Esc to cancel;
		// everything else is swallowed here so reader nav keys don't also fire.
		// (Enter saves via the input's onSubmit.)
		if (editingNote()) {
			if (key.name === "escape") return setEditingNote(false);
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
			if (key.name === "down") return setHitSel((i) => Math.min(hits().length - 1, i + 1));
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
				setNoteDraft(getNote(notes(), entry().module.id, entry().section.id, noteAnchor())?.text ?? "");
				setEditingNote(true);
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
			{/* Header */}
			<box height={1} flexDirection="row" paddingLeft={2} paddingRight={2}>
				<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
					📚 Learn — {COURSE.title}
				</text>
				<Show when={viewables().length > 0}>
					<text fg="#00ff88">  ◆ d: diagram</text>
				</Show>
				<box flexGrow={1} />
				<text fg="#666666">
					j/k section · [ ] module · Tab code · y copy · n note · 1-9 see-also · / search · Esc
				</text>
			</box>

			<Show when={!diagramOpen()}>
			<box flexGrow={1} flexDirection="row" borderColor="#222a3a" border={["top"]}>
				{/* Left: nav OR search results */}
				<box width={32} flexDirection="column" paddingLeft={1} paddingRight={1} borderColor="#222a3a" border={["right"]}>
					<Show
						when={!searching()}
						fallback={
							<box flexDirection="column">
								<text fg="#00d0ff" attributes={TextAttributes.BOLD}>/{query()}▌</text>
								<text fg="#555">{hits().length} hits · ↑↓ Enter</text>
								<box height={1} />
								<For each={hits()}>
									{(h, i) => (
										<box flexDirection="column" marginTop={i() === 0 ? 0 : 1}>
											<text
												fg={i() === hitSel() ? "#0a0a1a" : "#cccccc"}
												bg={i() === hitSel() ? "#00d0ff" : undefined}
											>
												{h.sectionTitle}
											</text>
											<text fg="#667">{h.moduleTitle}</text>
										</box>
									)}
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
				<box flexGrow={1} flexDirection="column" paddingLeft={2} paddingRight={2}>
					<box height={1}>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
							{entry().section.title}
						</text>
					</box>
					<Show when={entry().section.summary}>
						<text fg="#7a8290">{entry().section.summary}</text>
					</Show>
					<Show when={currentNote() && !editingNote()}>
						<box marginTop={1} border={["left"]} borderColor="#e0b000" paddingLeft={1}>
							<text fg="#f0c850">📝 {currentNote()?.text}</text>
						</box>
					</Show>
					<scrollbox id="learn-content-scroll" flexGrow={1}>
						<box flexDirection="column" paddingBottom={1}>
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
												border={isBlockCursor() ? ["left"] : undefined}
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
						</box>
					</scrollbox>
					{/* Note editor — a managed <input> (proper cursor + horizontal scroll;
					    no more typing-on-top-of-itself). Enter saves, Esc cancels,
					    clearing the text then saving deletes the note. */}
					<Show when={editingNote()}>
						<box flexDirection="column" flexShrink={0} border borderColor="#e0b000" paddingLeft={1} paddingRight={1}>
							<box flexDirection="row">
								<text fg="#f0c850" attributes={TextAttributes.BOLD}>📝 note</text>
								<box flexGrow={1} />
								<text fg="#7a8290">Enter save · Esc cancel · clear to delete</text>
							</box>
							<input
								focused={noteFocused()}
								value={noteDraft()}
								placeholder="Type your note…"
								onInput={setNoteDraft}
								onSubmit={() => saveNote()}
								cursorColor="#f0c850"
							/>
						</box>
					</Show>
				</box>

				{/* Right: sources for this section */}
				<box width={34} flexDirection="column" paddingLeft={1} paddingRight={1} borderColor="#222a3a" border={["left"]}>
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
					<box height={1} flexDirection="row">
						<text fg="#00ff88" attributes={TextAttributes.BOLD}>
							◆ {activeViewable()?.caption ?? "Diagram"}
						</text>
						<box flexGrow={1} />
						<text fg="#666666">
							{diagramSel() + 1}/{viewables().length} · ←/→ cycle · n: note · Esc/d close
						</text>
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
							<box flexDirection="column" flexGrow={1}>
								<For each={(activeViewable()?.fallback ?? "").split("\n")}>
									{(line) => <text fg="#9fd0ff">{line || " "}</text>}
								</For>
								<box height={1} />
								<text fg="#777777">(text fallback — terminal has no kitty/sixel graphics)</text>
							</box>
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
					const blank = { data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h };
					// Guard tiny sizes: KittyPlotImage probes renderBuffer(1,1) to track
					// deps, and a procedural diagram at 1×1 can throw (degenerate arrays).
					if (w < 8 || h < 8) return blank;
					const v = activeViewable();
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
					const img = decodedImg();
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
