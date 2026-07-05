/**
 * Design history overlay — three views over the git-versioned snapshot store:
 *
 *  · CAROUSEL (default): horizontally scrollable cards, each with a braille
 *    mini-render of the geometry, measured parameters, the saved analysis and
 *    a fork badge. h/l browse.
 *  · TREE (`t`): the design genealogy as a git-log-style tree — restore an old
 *    state and keep working and your next save forks under it (parentId).
 *    j/k walk the tree; the right panel live-previews the selected node.
 *  · DETAIL (`Enter` from either): the full card — big preview, geometry
 *    summary, analysis, note, lineage — Enter again restores it as the
 *    working state (your next save becomes its child), c compares it.
 *
 * Esc walks back detail → list → closed. d deletes (two-press confirm,
 * recoverable from git history). Open with V in the Design tab.
 */

import { TextAttributes } from "@opentui/core";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { useGuardedKeyboard } from "../../hooks/useGuardedKeyboard";
import {
	closeDesignSnapshots,
	requestDesignRestore,
	setStatusMessage,
	state,
	openDesignCompare,
	setDesignLineageHead,
} from "../../stores/appStore";
import {
	type DesignSnapshot,
	deleteSnapshot,
	listSnapshots,
	restoreSnapshot,
} from "../../design-snapshots";
import { designTreeLines } from "../../design-tree";
import { geometrySummary } from "../../design-compare-core";
import { renderAirfoilBraille } from "../../tabs/design-helpers";
import type { AirfoilCoordinates } from "../../../core/types";

const CARD_W = 28;

type ViewMode = "carousel" | "tree" | "detail";

export function SnapshotGallery() {
	const [snaps, setSnaps] = createSignal<DesignSnapshot[]>([]);
	const [sel, setSel] = createSignal(0);
	const [offset, setOffset] = createSignal(0);
	const [confirmDelete, setConfirmDelete] = createSignal(false);
	const [mode, setMode] = createSignal<ViewMode>("carousel");
	const [detailFrom, setDetailFrom] = createSignal<Exclude<ViewMode, "detail">>("carousel");

	// Per-open caches: coordinates, braille previews and measured geometry by id.
	const coordCache = new Map<string, AirfoilCoordinates | null>();
	const coordsOf = (id: string): AirfoilCoordinates | null => {
		if (!coordCache.has(id)) {
			try {
				coordCache.set(id, restoreSnapshot(id)?.coordinates ?? null);
			} catch {
				coordCache.set(id, null);
			}
		}
		return coordCache.get(id) ?? null;
	};
	const brailleCache = new Map<string, string[]>();
	const preview = (id: string, w: number, h: number): string[] => {
		const key = `${id}:${w}x${h}`;
		const hit = brailleCache.get(key);
		if (hit) return hit;
		const coords = coordsOf(id);
		const lines = coords ? renderAirfoilBraille(coords, w, h) : [];
		brailleCache.set(key, lines);
		return lines;
	};
	const geomCache = new Map<string, ReturnType<typeof geometrySummary> | null>();
	const geomOf = (id: string) => {
		if (!geomCache.has(id)) {
			const coords = coordsOf(id);
			geomCache.set(id, coords ? geometrySummary(coords) : null);
		}
		return geomCache.get(id) ?? null;
	};

	// Reload every time the overlay opens.
	createEffect(() => {
		if (state.designSnapshotsOpen) {
			setSnaps(listSnapshots());
			setSel(0);
			setOffset(0);
			setConfirmDelete(false);
			setMode("carousel");
			coordCache.clear();
			brailleCache.clear();
			geomCache.clear();
		}
	});

	// Tree lines follow snapshot order for j/k navigation in tree mode.
	const treeLines = createMemo(() => designTreeLines(snaps()));
	const byId = createMemo(() => new Map(snaps().map((s) => [s.id, s])));
	/** The selected snapshot regardless of mode (carousel indexes snaps newest-
	 * first; tree indexes its own DFS order). */
	const selectedSnap = createMemo<DesignSnapshot | undefined>(() =>
		mode() === "tree" || (mode() === "detail" && detailFrom() === "tree")
			? byId().get(treeLines()[sel()]?.id ?? "")
			: snaps()[sel()],
	);
	const childrenOf = (id: string) => snaps().filter((s) => s.parentId === id);

	const visibleCount = () =>
		Math.max(1, Math.floor((process.stdout.columns - 8) / (CARD_W + 2)));
	const visible = createMemo(() => snaps().slice(offset(), offset() + visibleCount()));

	const listLen = () => (mode() === "tree" ? treeLines().length : snaps().length);
	const move = (d: number) => {
		setConfirmDelete(false);
		const n = listLen();
		if (n === 0) return;
		const next = Math.max(0, Math.min(n - 1, sel() + d));
		setSel(next);
		if (mode() === "carousel") {
			if (next < offset()) setOffset(next);
			if (next >= offset() + visibleCount()) setOffset(next - visibleCount() + 1);
		}
	};

	const restoreAndWork = (snap: DesignSnapshot) => {
		const airfoil = restoreSnapshot(snap.id);
		if (!airfoil) {
			setStatusMessage("Snapshot geometry missing — cannot restore");
			return;
		}
		setDesignLineageHead(snap.id);
		requestDesignRestore(airfoil);
		setStatusMessage(
			`Working from ${snap.name} — the next save forks under this state`,
		);
		closeDesignSnapshots();
	};

	useGuardedKeyboard("design-snapshots", (key) => {
		if (key.name === "escape" || key.name === "q") {
			if (mode() === "detail") {
				setMode(detailFrom());
				return;
			}
			closeDesignSnapshots();
			return;
		}
		if (key.name === "t" && mode() !== "detail") {
			// carousel ⇄ tree keeps the same snapshot selected across the switch
			const current = selectedSnap();
			const next = mode() === "carousel" ? "tree" : "carousel";
			setMode(next);
			if (current) {
				const idx =
					next === "tree"
						? treeLines().findIndex((l) => l.id === current.id)
						: snaps().findIndex((s) => s.id === current.id);
				setSel(Math.max(0, idx));
			}
			return;
		}
		if (mode() === "detail") {
			if (key.name === "return") {
				const snap = selectedSnap();
				if (snap) restoreAndWork(snap);
				return;
			}
			if (key.name === "c") {
				closeDesignSnapshots();
				openDesignCompare();
				return;
			}
			return;
		}
		if (key.name === "h" || key.name === "left" || key.name === "k" || key.name === "up")
			return move(-1);
		if (key.name === "l" || key.name === "right" || key.name === "j" || key.name === "down")
			return move(1);
		if (key.name === "g") {
			if (key.shift) return move(listLen());
			return move(-listLen());
		}
		if (key.name === "return") {
			if (!selectedSnap()) return;
			setDetailFrom(mode() as Exclude<ViewMode, "detail">);
			setMode("detail");
			return;
		}
		if (key.name === "c") {
			closeDesignSnapshots();
			openDesignCompare();
			return;
		}
		if (key.name === "d") {
			const snap = selectedSnap();
			if (!snap) return;
			if (!confirmDelete()) {
				setConfirmDelete(true);
				setStatusMessage("Press d again to delete this snapshot");
				return;
			}
			deleteSnapshot(snap.id);
			setSnaps(listSnapshots());
			setSel((i) => Math.max(0, Math.min(i, listLen() - 1)));
			setConfirmDelete(false);
			setStatusMessage("Snapshot deleted (recoverable from git history)");
		}
	});

	const stamp = (ms: number) =>
		new Date(ms).toLocaleString(undefined, {
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});

	const hint = () =>
		mode() === "detail"
			? "Enter work from this state · c compare · Esc back"
			: mode() === "tree"
				? "j/k walk tree · t carousel · Enter details · c compare · d delete · Esc"
				: "h/l flip (auto-commit on analyze) · t tree · Enter details · c compare · d delete · Esc";

	/** Shared stats block for tree side panel + detail view. */
	const StatsBlock = (props: { snap: DesignSnapshot; wide?: boolean }) => {
		const g = () => geomOf(props.snap.id);
		return (
			<box flexDirection="column">
				<Show when={g()}>
					<text fg="#c8d0dc">
						t/c {g()?.thicknessPct.toFixed(2)}% @ {g()?.thicknessAt.toFixed(2)} ·
						camber {g()?.camberPct.toFixed(2)}% @ {g()?.camberAt.toFixed(2)}
					</text>
					<text fg="#8a94a4">TE gap {g()?.teGapPct.toFixed(3)}%</text>
				</Show>
				<Show
					when={props.snap.result}
					fallback={<text fg="#666666">(no analysis saved — press a in Design)</text>}
				>
					<text fg="#00ff88">
						CL {props.snap.result?.CL.toFixed(4)} · CD {props.snap.result?.CD.toFixed(5)} ·
						L/D{" "}
						{props.snap.result && props.snap.result.CD !== 0
							? (props.snap.result.CL / props.snap.result.CD).toFixed(1)
							: "—"}
					</text>
					<text fg="#8a94a4">
						CM {props.snap.result?.CM.toFixed(4)} @ α={props.snap.result?.alpha}° ·{" "}
						{props.snap.result?.source}
					</text>
				</Show>
			</box>
		);
	};

	return (
		<Show when={state.designSnapshotsOpen}>
			<box
				position="absolute"
				top={2}
				left={2}
				right={2}
				bottom={2}
				zIndex={200}
				border
				borderColor="#00aaff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
			>
				<box flexDirection="row" flexShrink={0}>
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
						Design History{" "}
						{mode() === "carousel" ? "· carousel" : mode() === "tree" ? "· tree" : "· detail"}
					</text>
					<box flexGrow={1} />
					<text fg="#556" truncate>
						{snaps().length === 0 ? "" : `${sel() + 1}/${listLen()} · `}
						{hint()}
					</text>
				</box>
				<box height={1} />
				<Show
					when={snaps().length > 0}
					fallback={
						<box padding={2} flexDirection="column">
							<text fg="#888888">No snapshots yet.</text>
							<text fg="#666666">
								In the Design tab: a (analyze) auto-commits the modified state,
								S saves explicitly — both git-versioned.
							</text>
						</box>
					}
				>
					{/* ---- CAROUSEL ---- */}
					<Show when={mode() === "carousel"}>
						<box flexDirection="row" gap={1}>
							<Show when={offset() > 0}>
								<text fg="#556">‹</text>
							</Show>
							<For each={visible()}>
								{(snap, i) => {
									const isSel = () => offset() + i() === sel();
									const kids = () => childrenOf(snap.id).length;
									return (
										<box
											width={CARD_W}
											border
											borderColor={isSel() ? "#00d0ff" : "#333355"}
											backgroundColor={isSel() ? "#0c1526" : undefined}
											flexDirection="column"
											paddingLeft={1}
											paddingRight={1}
										>
											<text
												fg={isSel() ? "#ffffff" : "#aab2c0"}
												attributes={TextAttributes.BOLD}
												truncate
											>
												{snap.name}
												{kids() > 1 ? "  ⑂" : ""}
											</text>
											<text fg="#556">{stamp(snap.savedAt)}</text>
											<For each={preview(snap.id, CARD_W - 4, 3)}>
												{(line) => <text fg="#3a7">{line}</text>}
											</For>
											<Show
												when={snap.result}
												fallback={<text fg="#666666">(no analysis saved)</text>}
											>
												<text fg="#00ff88">
													CL {snap.result?.CL.toFixed(3)} @ α={snap.result?.alpha}°
												</text>
												<text fg="#8a94a4">
													CD {snap.result?.CD.toFixed(4)} · CM {snap.result?.CM.toFixed(3)}
												</text>
											</Show>
											<Show when={snap.note}>
												<text fg="#8a94a4" truncate>
													{snap.note}
												</text>
											</Show>
											<Show when={isSel() && confirmDelete()}>
												<text fg="#ff6666">d again to delete</text>
											</Show>
										</box>
									);
								}}
							</For>
							<Show when={offset() + visibleCount() < snaps().length}>
								<text fg="#556">›</text>
							</Show>
						</box>
					</Show>

					{/* ---- TREE ---- */}
					<Show when={mode() === "tree"}>
						<box flexDirection="row" gap={2} flexGrow={1}>
							<box flexDirection="column" flexGrow={1} flexBasis={0}>
								<For each={treeLines()}>
									{(line, i) => {
										const snap = byId().get(line.id);
										const isSel = () => i() === sel();
										return (
											<text
												fg={isSel() ? "#00d0ff" : line.fork ? "#ffcc66" : "#aab2c0"}
												attributes={isSel() ? TextAttributes.BOLD : undefined}
												truncate
											>
												{line.prefix}
												{line.fork ? "⑂ " : "● "}
												{snap?.name} · {stamp(snap?.savedAt ?? 0)}
												{snap?.result ? ` · CL ${snap.result.CL.toFixed(3)}` : ""}
												{snap?.note ? ` · ${snap.note}` : ""}
												{isSel() && confirmDelete() ? "  [d again deletes]" : ""}
											</text>
										);
									}}
								</For>
							</box>
							<box flexDirection="column" width={44} flexShrink={0}>
								<Show when={selectedSnap()}>
									{(snap: () => DesignSnapshot) => (
										<>
											<text fg="#ffffff" attributes={TextAttributes.BOLD} truncate>
												{snap().name}
											</text>
											<For each={preview(snap().id, 40, 6)}>
												{(line) => <text fg="#3a7">{line}</text>}
											</For>
											<StatsBlock snap={snap()} />
										</>
									)}
								</Show>
							</box>
						</box>
					</Show>

					{/* ---- DETAIL ---- */}
					<Show when={mode() === "detail"}>
						<Show when={selectedSnap()}>
							{(snap: () => DesignSnapshot) => (
								<box flexDirection="column" gap={0}>
									<text fg="#ffffff" attributes={TextAttributes.BOLD}>
										{snap().name} · {stamp(snap().savedAt)}
										{snap().note ? ` · ${snap().note}` : ""}
									</text>
									<box height={1} />
									<For each={preview(snap().id, 64, 10)}>
										{(line) => <text fg="#3a7">{line}</text>}
									</For>
									<box height={1} />
									<StatsBlock snap={snap()} wide />
									<box height={1} />
									<text fg="#556">
										lineage: parent{" "}
										{snap().parentId
											? (byId().get(snap().parentId ?? "")?.name ?? "(deleted)")
											: "(root)"}
										{" · "}
										{childrenOf(snap().id).length} child
										{childrenOf(snap().id).length === 1 ? "" : "ren"}
										{childrenOf(snap().id).length > 1 ? " ⑂ fork point" : ""}
									</text>
									<box height={1} />
									<text fg="#00d0ff">
										Enter — restore this geometry and work from it (your next
										save/analyze commits as its child)
									</text>
								</box>
							)}
						</Show>
					</Show>
				</Show>
			</box>
		</Show>
	);
}
