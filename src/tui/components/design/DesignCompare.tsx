/**
 * Design Compare — side-by-side diff of two states from the design history.
 *
 * Pick A and B on the snapshot timeline, see both outlines OVERLAID in one
 * kitty/sixel render (A cyan, B green — braille fallback lists both), a
 * geometry-parameter diff measured from the stored coordinates, and the
 * analysis deltas colored by whether B improves on A. Enter restores B.
 *
 * A/B are tracked by snapshot ID and survive every list refresh (note saves,
 * deletions, reorders); only a genuine close→reopen resets to the defaults
 * (or the seed from a gallery "c").
 *
 * Keys: h/l move the active marker along the timeline · tab flips which
 * marker (A/B) is active · s swaps A↔B · Enter restore B · Esc close.
 */

import { For, Show, createEffect, createMemo, createSignal, untrack } from "solid-js";
import { TextAttributes } from "@opentui/core";
import type { AirfoilCoordinates } from "../../../core/types";
import {
	type PlotSeries,
	renderPlotToBuffer,
} from "../../../visualization/kitty-airfoil-renderer";
import {
	type DesignSnapshot,
	listSnapshots,
	restoreSnapshot,
} from "../../design-snapshots";
import { compareRows, geometrySummary } from "../../design-compare-core";
import { useGuardedKeyboard } from "../../hooks/useGuardedKeyboard";
import { SnapshotNoteEditor } from "./SnapshotNoteEditor";
import {
	closeDesignCompare,
	requestDesignRestore,
	setActiveTab,
	setStatusMessage,
	state,
	setDesignLineageHead,
	consumeDesignCompareSeed,
} from "../../stores/appStore";
import { KittyPlotImage } from "../KittyPlotImage";

const A_COLOR = "#00d0ff";
const B_COLOR = "#22dd77";

/** One-line whitespace-normalized note for single <text> rows — a multiline
 * note must never be embedded raw (embedded newlines corrupt the layout). */
function oneLine(note?: string): string {
	return (note ?? "").replace(/\s+/g, " ").trim();
}

export interface DesignCompareProps {
	loadSnapshots?: () => Promise<DesignSnapshot[]>;
}

export function DesignCompare(props: DesignCompareProps = {}) {
	const loadSnapshots = props.loadSnapshots ?? listSnapshots;
	const [reloadTick, setReloadTick] = createSignal(0);
	const [allSnaps, setAllSnaps] = createSignal<DesignSnapshot[]>([]);
	const snaps = createMemo<DesignSnapshot[]>(() =>
		state.designCompareOpen ? allSnaps() : [],
	);
	// Selection is tracked by SNAPSHOT ID, not index: a list refresh (note
	// save, deletion, reorder) re-resolves the SAME snapshots instead of
	// drifting to whatever now sits at an index. Indices are derived for
	// rendering; -1 means "not in the current list" (loading/deleted).
	const [aId, setAId] = createSignal<string | null>(null);
	const [bId, setBId] = createSignal<string | null>(null);
	const [active, setActive] = createSignal<"a" | "b">("b");
	const [layoutTick, setLayoutTick] = createSignal(0);
	// Snapshot note editor (shared with the Gallery) — `n` targets whichever
	// marker (A or B) is active.
	const [editingNote, setEditingNote] = createSignal(false);
	// Monotonic session counter: a list load that resolves after the overlay
	// was closed and reopened belongs to a dead session and is discarded.
	const [session, setSession] = createSignal(0);
	// One-shot seed ("c" from the gallery), captured on the closed→open
	// transition and applied exactly once.
	let pendingSeed: string | null = null;

	const aIdx = createMemo(() => {
		const id = aId();
		if (id === null) return -1;
		return snaps().findIndex((s) => s.id === id);
	});
	const bIdx = createMemo(() => {
		const id = bId();
		if (id === null) return -1;
		return snaps().findIndex((s) => s.id === id);
	});

	// Genuine closed→open transition: new session, capture the seed, clear
	// the selection and the list so nothing from the previous session leaks
	// into the fresh one.
	createEffect(() => {
		if (!state.designCompareOpen) return;
		pendingSeed = consumeDesignCompareSeed();
		setSession((s) => s + 1);
		setAId(null);
		setBId(null);
		setAllSnaps([]);
	});

	// Load on open and on every note save (reloadTick). The resolution
	// PRESERVES the current A/B by id when they still exist (a note save must
	// never reset the markers), applies the seed once, and falls back
	// deterministically when snapshots were deleted or reordered.
	createEffect(() => {
		void reloadTick();
		if (!state.designCompareOpen) return;
		const sess = untrack(() => session());
		void loadSnapshots().then((list) => {
			if (untrack(() => session()) !== sess) return; // stale session
			setAllSnaps(list);
			resolveSelection(list);
		});
	});

	/**
	 * Re-resolve A/B against a fresh list, preserving by id:
	 *  B: seed → current B → newest.
	 *  A: current A (valid + distinct) → seed's parent → older neighbour →
	 *     newer neighbour → B itself only when distinctness is impossible.
	 */
	function resolveSelection(list: DesignSnapshot[]): void {
		if (list.length === 0) {
			setAId(null);
			setBId(null);
			return;
		}
		const seed = pendingSeed;
		pendingSeed = null; // the seed applies exactly once
		const curA = aId();
		const curB = bId();
		const b =
			seed !== null && list.some((s) => s.id === seed)
				? seed
				: curB !== null && list.some((s) => s.id === curB)
					? curB
					: list[0].id;
		const bi = list.findIndex((s) => s.id === b);
		let a: string | null =
			curA !== null && curA !== b && list.some((s) => s.id === curA) ? curA : null;
		if (a === null && seed !== null) {
			const parent = list[bi].parentId;
			if (parent !== undefined && parent !== b && list.some((s) => s.id === parent)) {
				a = parent;
			}
		}
		if (a === null) a = list[bi + 1]?.id ?? null;
		if (a === null || a === b) a = list[bi - 1]?.id ?? null;
		if (a === null) a = b; // single snapshot — distinctness impossible
		setAId(a);
		setBId(b);
	}

	const clamp = (i: number) => Math.max(0, Math.min(i, snaps().length - 1));

	// Coords load async (restoreSnapshot); a tick re-renders once they land.
	const [coordsTick, setCoordsTick] = createSignal(0);
	const coordCache = new Map<string, AirfoilCoordinates | null>();
	const coordsFor = (idx: number): AirfoilCoordinates | null => {
		void coordsTick();
		const snap = snaps()[idx];
		if (!snap) return null;
		if (!coordCache.has(snap.id)) {
			coordCache.set(snap.id, null);
			void restoreSnapshot(snap.id).then((a) => {
				coordCache.set(snap.id, a?.coordinates ?? null);
				setCoordsTick((v) => v + 1);
			});
		}
		return coordCache.get(snap.id) ?? null;
	};
	const aCoords = createMemo(() => coordsFor(aIdx()));
	const bCoords = createMemo(() => coordsFor(bIdx()));

	const rows = createMemo(() => {
		const a = aCoords();
		const b = bCoords();
		if (!a || !b) return [];
		return compareRows(
			geometrySummary(a),
			geometrySummary(b),
			snaps()[aIdx()]?.result,
			snaps()[bIdx()]?.result,
		);
	});

	useGuardedKeyboard("design-compare", (key) => {
		// While the note editor is open the shared VimInput owns the keystrokes
		// (typing, motions, Ctrl+S, the editor-local Ex line) — marker moves,
		// swap, restore and overlay close are all blocked. With vim OFF the
		// editor itself discards on Esc.
		if (editingNote()) return;
		const move = (d: number) => {
			const list = snaps();
			if (list.length === 0) return;
			const cur = active() === "a" ? aIdx() : bIdx();
			const id = list[clamp(cur + d)]?.id ?? null;
			if (active() === "a") setAId(id);
			else setBId(id);
		};
		switch (key.name) {
			case "escape":
				closeDesignCompare();
				return;
			// The list is newest-first, so h/right step toward OLDER (higher index) and
			// l/left toward NEWER — deliberate (see header), even though it reads inverted
			// next to a forward-is-right convention.
			case "h":
			case "right":
				move(1);
				return;
			case "l":
			case "left":
				move(-1);
				return;
			case "tab":
				setActive((m) => (m === "a" ? "b" : "a"));
				return;
			case "n": {
				// Edit the note of whichever marker is ACTIVE — the editor title
				// names the target (A/B).
				const snap = snaps()[active() === "a" ? aIdx() : bIdx()];
				if (!snap) return;
				setEditingNote(true);
				return;
			}
			case "s": {
				const a = aId();
				setAId(bId());
				setBId(a);
				return;
			}
			case "return": {
				const snap = snaps()[bIdx()];
				if (!snap) return;
				void (async () => {
					const af = await restoreSnapshot(snap.id);
					if (!af) {
						setStatusMessage(`Snapshot ${snap.id} geometry missing — cannot restore`);
						return;
					}
					setDesignLineageHead(snap.name, snap.id);
					// Route through the SAME channel the SnapshotGallery uses so the Design
					// tab makes the restored geometry the working (modified) airfoil and
					// clears its analysis. `selectAirfoil` only swapped the base, leaving a
					// STALE modifiedAirfoil/sliders that a later `s`/analyze then used.
					requestDesignRestore(af);
					closeDesignCompare();
					setActiveTab("design");
					setStatusMessage(`Restored ${snap.name} (${snap.id})`);
				})();
				return;
			}
		}
	});

	const stamp = (ms: number) =>
		new Date(ms).toLocaleString(undefined, {
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});

	const toneColor = (t: "good" | "bad" | "neutral") =>
		t === "good" ? "#00ff88" : t === "bad" ? "#ff8866" : "#8a94a4";

	const renderOverlay = (w: number, h: number) => {
		const a = aCoords();
		const b = bCoords();
		const series: PlotSeries[] = [];
		if (a) series.push({ x: a.x, y: a.y, color: A_COLOR, label: `A ${snaps()[aIdx()]?.name ?? ""}` });
		if (b) series.push({ x: b.x, y: b.y, color: B_COLOR, label: `B ${snaps()[bIdx()]?.name ?? ""}` });
		return renderPlotToBuffer(series, {
			width: w,
			height: h,
			yRange: [-0.25, 0.25],
			xRange: [-0.02, 1.02],
		});
	};

	return (
		<Show when={state.designCompareOpen}>
			<box
				position="absolute"
				left={2}
				top={1}
				right={2}
				bottom={1}
				zIndex={90}
				border
				borderColor="#00d0ff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
				title="Design Compare"
				titleAlignment="center"
			>
				<Show
					when={snaps().length >= 2}
					fallback={
						<text fg="#8a94a4">
							Need at least two snapshots to compare — press S (save) or a
							(analyze, auto-commits) in the Design tab first. Esc closes.
						</text>
					}
				>
					{/* Timeline: newest → oldest, A/B markers */}
					<box flexDirection="row" flexShrink={0}>
						<text fg="#556">history </text>
						<For each={snaps()}>
							{(snap, i) => (
								<text
									fg={
										i() === aIdx() && i() === bIdx()
											? "#ffff00"
											: i() === aIdx()
												? A_COLOR
												: i() === bIdx()
													? B_COLOR
													: "#3a4454"
									}
									attributes={
										i() === (active() === "a" ? aIdx() : bIdx())
											? TextAttributes.BOLD
											: undefined
									}
								>
									{i() === aIdx() && i() === bIdx()
										? " AB"
										: i() === aIdx()
											? " A"
											: i() === bIdx()
												? " B"
												: " ●"}
								</text>
							)}
						</For>
						<box flexGrow={1} />
						<text fg="#556">newest ← → oldest</text>
					</box>

					{/* Header cards */}
					<box flexDirection="row" gap={2} flexShrink={0} marginTop={1}>
						<box flexGrow={1} flexBasis={0}>
							<text fg={A_COLOR} attributes={TextAttributes.BOLD} truncate>
								A · {snaps()[aIdx()]?.name} · {stamp(snaps()[aIdx()]?.savedAt ?? 0)}
								{snaps()[aIdx()]?.note ? ` · ${oneLine(snaps()[aIdx()]?.note)}` : ""}
							</text>
						</box>
						<box flexGrow={1} flexBasis={0}>
							<text fg={B_COLOR} attributes={TextAttributes.BOLD} truncate>
								B · {snaps()[bIdx()]?.name} · {stamp(snaps()[bIdx()]?.savedAt ?? 0)}
								{snaps()[bIdx()]?.note ? ` · ${oneLine(snaps()[bIdx()]?.note)}` : ""}
							</text>
						</box>
					</box>

					{/* Overlaid geometry (kitty/sixel), sized from the host box */}
					<box
						id="design-compare-plot"
						flexGrow={1}
						minHeight={8}
						marginTop={1}
						onSizeChange={() => setLayoutTick((v) => v + 1)}
					>
						<text fg="#556">
							A: {snaps()[aIdx()]?.name} ({A_COLOR ? "cyan" : ""}) overlaid with
							B: {snaps()[bIdx()]?.name} (green)
						</text>
						<KittyPlotImage
							spec={() => null}
							boxId="design-compare-plot"
							imageId={81}
							active={() => state.designCompareOpen}
							layoutTick={layoutTick}
							paintOverOverlay
							renderBuffer={(w, h) => renderOverlay(w, h)}
						/>
					</box>

					{/* Diff table */}
					<box flexDirection="column" flexShrink={0} marginTop={1}>
						<box flexDirection="row">
							<text fg="#556">{"parameter".padEnd(26)}</text>
							<text fg={A_COLOR}>{"A".padEnd(16)}</text>
							<text fg={B_COLOR}>{"B".padEnd(16)}</text>
							<text fg="#556">Δ (B − A)</text>
						</box>
						<For each={rows()}>
							{(row) => (
								<Show
									when={!row.heading}
									fallback={
										<text fg="#00aaff" attributes={TextAttributes.BOLD}>
											{row.label}
										</text>
									}
								>
									<box flexDirection="row">
										<text fg="#c8d0dc">{row.label.padEnd(26)}</text>
										<text fg="#c8d0dc">{row.a.padEnd(16)}</text>
										<text fg="#c8d0dc">{row.b.padEnd(16)}</text>
										<text fg={toneColor(row.tone)}>{row.delta}</text>
									</box>
								</Show>
							)}
						</For>
					</box>

					<box flexShrink={0} marginTop={1}>
						<text fg="#556">
							h/l move {active() === "a" ? "A" : "B"} · Tab switch marker · s
							swap · n edit {active() === "a" ? "A" : "B"} note · Enter restore B
							· Esc close
						</text>
					</box>

					{/* Shared snapshot-note editor (VimInput note profile) — `n` opens
					    it for the ACTIVE marker; the title names the target. A save
					    reloads the list immediately (same order, same indices). */}
					<SnapshotNoteEditor
						open={editingNote()}
						snapshot={
							active() === "a" ? (snaps()[aIdx()] ?? null) : (snaps()[bIdx()] ?? null)
						}
						overlayScope="design-compare"
						targetLabel={active().toUpperCase()}
						onSaved={() => setReloadTick((t) => t + 1)}
						onClose={() => setEditingNote(false)}
					/>
				</Show>
			</box>
		</Show>
	);
}
