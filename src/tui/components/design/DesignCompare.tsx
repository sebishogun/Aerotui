/**
 * Design Compare — side-by-side diff of two states from the design history.
 *
 * Pick A and B on the snapshot timeline, see both outlines OVERLAID in one
 * kitty/sixel render (A cyan, B green — braille fallback lists both), a
 * geometry-parameter diff measured from the stored coordinates, and the
 * analysis deltas colored by whether B improves on A. Enter restores B.
 *
 * Keys: h/l move the active marker along the timeline · tab flips which
 * marker (A/B) is active · s swaps A↔B · Enter restore B · Esc close.
 */

import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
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

export function DesignCompare() {
	const [reloadTick, setReloadTick] = createSignal(0);
	const snaps = createMemo<DesignSnapshot[]>(() => {
		// reloadTick: a successful note save re-lists immediately, in the same
		// newest-first order (savedAt never changes), so A/B indices stay put.
		void reloadTick();
		return state.designCompareOpen ? listSnapshots() : [];
	});
	// Timeline is newest-first; default: B = newest, A = the one before it.
	// A gallery/detail "c" seeds B on the selected snapshot (A = its parent).
	const [aIdx, setAIdx] = createSignal(1);
	const [bIdx, setBIdx] = createSignal(0);
	const [active, setActive] = createSignal<"a" | "b">("b");
	const [layoutTick, setLayoutTick] = createSignal(0);
	// Snapshot note editor (shared with the Gallery) — `n` targets whichever
	// marker (A or B) is active.
	const [editingNote, setEditingNote] = createSignal(false);

	createEffect(() => {
		if (!state.designCompareOpen) return;
		const seed = consumeDesignCompareSeed();
		const list = snaps();
		if (!seed || list.length < 2) return;
		const bi = list.findIndex((s) => s.id === seed);
		if (bi < 0) return;
		const parentId = list[bi].parentId;
		const ai = parentId ? list.findIndex((s) => s.id === parentId) : -1;
		setBIdx(bi);
		setAIdx(ai >= 0 ? ai : Math.min(bi + 1, list.length - 1));
	});

	const clamp = (i: number) => Math.max(0, Math.min(i, snaps().length - 1));

	const coordsFor = (idx: number): AirfoilCoordinates | null => {
		const snap = snaps()[idx];
		if (!snap) return null;
		try {
			return restoreSnapshot(snap.id)?.coordinates ?? null;
		} catch {
			return null;
		}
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
			if (active() === "a") setAIdx((i) => clamp(i + d));
			else setBIdx((i) => clamp(i + d));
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
				const a = aIdx();
				setAIdx(bIdx());
				setBIdx(a);
				return;
			}
			case "return": {
				const snap = snaps()[bIdx()];
				if (!snap) return;
				const af = restoreSnapshot(snap.id);
				if (af) {
					setDesignLineageHead(snap.name, snap.id);
					// Route through the SAME channel the SnapshotGallery uses so the Design
					// tab makes the restored geometry the working (modified) airfoil and
					// clears its analysis. `selectAirfoil` only swapped the base, leaving a
					// STALE modifiedAirfoil/sliders that a later `s`/analyze then used.
					requestDesignRestore(af);
					closeDesignCompare();
					setActiveTab("design");
					setStatusMessage(`Restored ${snap.name} (${snap.id})`);
				}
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
