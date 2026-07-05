/**
 * Design snapshot gallery — a horizontally scrollable overlay of saved
 * (geometry + analysis) snapshots, git-versioned under the hood
 * (src/tui/design-snapshots.ts). Open with V in the Design tab; h/l browse,
 * Enter restores the selected geometry into the Design tab as the modified
 * airfoil, d deletes (two-press confirm), Esc closes.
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
} from "../../stores/appStore";
import {
	type DesignSnapshot,
	deleteSnapshot,
	listSnapshots,
	restoreSnapshot,
} from "../../design-snapshots";

const CARD_W = 26;

export function SnapshotGallery() {
	const [snaps, setSnaps] = createSignal<DesignSnapshot[]>([]);
	const [sel, setSel] = createSignal(0);
	const [offset, setOffset] = createSignal(0);
	const [confirmDelete, setConfirmDelete] = createSignal(false);

	// Reload the list every time the overlay opens.
	createEffect(() => {
		if (state.designSnapshotsOpen) {
			setSnaps(listSnapshots());
			setSel(0);
			setOffset(0);
			setConfirmDelete(false);
		}
	});

	const visibleCount = () => Math.max(1, Math.floor((process.stdout.columns - 8) / (CARD_W + 2)));
	const visible = createMemo(() => snaps().slice(offset(), offset() + visibleCount()));

	const move = (d: number) => {
		setConfirmDelete(false);
		const n = snaps().length;
		if (n === 0) return;
		const next = Math.max(0, Math.min(n - 1, sel() + d));
		setSel(next);
		if (next < offset()) setOffset(next);
		if (next >= offset() + visibleCount()) setOffset(next - visibleCount() + 1);
	};

	useGuardedKeyboard("design-snapshots", (key) => {
		if (key.name === "escape" || key.name === "q") {
			closeDesignSnapshots();
			return;
		}
		if (key.name === "h" || key.name === "left") return move(-1);
		if (key.name === "l" || key.name === "right") return move(1);
		if (key.name === "return") {
			const snap = snaps()[sel()];
			if (!snap) return;
			const airfoil = restoreSnapshot(snap.id);
			if (airfoil) {
				requestDesignRestore(airfoil);
				setStatusMessage(`Restored snapshot: ${snap.name}`);
			} else {
				setStatusMessage("Snapshot geometry missing — cannot restore");
			}
			return;
		}
		if (key.name === "c") {
			// Jump to the side-by-side compare view (A/B diff of two states).
			closeDesignSnapshots();
			openDesignCompare();
			return;
		}
		if (key.name === "d") {
			const snap = snaps()[sel()];
			if (!snap) return;
			if (!confirmDelete()) {
				setConfirmDelete(true);
				setStatusMessage("Press d again to delete this snapshot");
				return;
			}
			deleteSnapshot(snap.id);
			setSnaps(listSnapshots());
			setSel((i) => Math.max(0, Math.min(i, snaps().length - 1)));
			setConfirmDelete(false);
			setStatusMessage("Snapshot deleted (recoverable from git history)");
		}
	});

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
				<box flexDirection="row">
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
						Design Snapshots
					</text>
					<box flexGrow={1} />
					<text fg="#556">
						{snaps().length === 0 ? "" : `${sel() + 1}/${snaps().length} · `}h/l flip history
						(auto-commit on analyze) · Enter restore · d delete · Esc
					</text>
				</box>
				<box height={1} />
				<Show
					when={snaps().length > 0}
					fallback={
						<box padding={2} flexDirection="column">
							<text fg="#888888">No snapshots yet.</text>
							<text fg="#666666">
								In the Design tab press V→ later, S saves the current modified airfoil (with
								its analysis) as a git-versioned snapshot.
							</text>
						</box>
					}
				>
					<box flexDirection="row" gap={1}>
						<Show when={offset() > 0}>
							<text fg="#556">‹</text>
						</Show>
						<For each={visible()}>
							{(snap, i) => {
								const isSel = () => offset() + i() === sel();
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
										</text>
										<text fg="#556">{new Date(snap.savedAt).toLocaleString()}</text>
										<box height={1} />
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
											<text fg="#556">{snap.result?.source}</text>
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
			</box>
		</Show>
	);
}
