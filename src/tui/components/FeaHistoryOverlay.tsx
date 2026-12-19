/**
 * FEA run-history overlay — browse the meshes / solves / wizard runs you've made
 * in the Structures workbench, re-view each one's render, recreate its structure,
 * and export it. Opens with H in the Structures view; registered in
 * BLOCKING_OVERLAYS (store rule) so it blocks the keys/painters underneath.
 *
 *  · left  — a scrollable list of runs (newest first): time, kind, material,
 *            peak σ / safety factor / verdict, and a parts summary.
 *  · right — the selected run's saved render (kitty/sixel; the stored thumbnail
 *            PNG) plus its full stats.
 *
 * Enter / r recreate the structure (rebuild its parts so you can re-mesh/solve),
 * e exports the render + a JSON summary to <data>/fea-exports, d deletes
 * (two-press), j/k navigate, g/G jump to ends, Esc closes.
 */

import { TextAttributes } from "@opentui/core";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { getDataDir } from "../../core/paths";
import {
	type FeaRun,
	deleteFeaRun,
	feaThumbPath,
	listFeaRuns,
} from "../../core/fea-history";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import { decodePNG } from "../../visualization/png-decoder";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	closeFeaHistory,
	requestFeaRecreate,
	setStatusMessage,
	state,
} from "../stores/appStore";
import { KittyPlotImage } from "./KittyPlotImage";

/** "3 ribs · 1 spar · skin" from a run's parts. */
function partsSummary(run: FeaRun): string {
	const counts = new Map<string, number>();
	let skin = false;
	for (const p of run.parts) {
		if (p.isSkin) skin = true;
		else counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
	}
	const bits: string[] = [];
	for (const [type, n] of counts) bits.push(`${n} ${type}${n === 1 ? "" : "s"}`);
	if (skin) bits.push("skin");
	return bits.length ? bits.join(" · ") : "(no parts)";
}

const KIND_LABEL: Record<FeaRun["kind"], string> = {
	mesh: "mesh",
	solve: "solve",
	wizard: "wizard",
};

export function FeaHistoryOverlay() {
	const [runs, setRuns] = createSignal<FeaRun[]>([]);
	const [sel, setSel] = createSignal(0);
	const [offset, setOffset] = createSignal(0);
	const [confirmDelete, setConfirmDelete] = createSignal(false);
	const [layoutTick, setLayoutTick] = createSignal(0);

	const selectedRun = createMemo<FeaRun | undefined>(() => runs()[sel()]);

	// Decode each run's stored thumbnail once (cached by id).
	const thumbCache = new Map<string, ReturnType<typeof decodePNG> | null>();
	const thumbOf = (run: FeaRun | undefined): ReturnType<typeof decodePNG> | null => {
		if (!run) return null;
		if (!thumbCache.has(run.id)) {
			let img: ReturnType<typeof decodePNG> | null = null;
			const path = feaThumbPath(run);
			if (path && existsSync(path)) {
				try {
					img = decodePNG(readFileSync(path));
				} catch {
					img = null;
				}
			}
			thumbCache.set(run.id, img);
		}
		return thumbCache.get(run.id) ?? null;
	};

	// Reload whenever the overlay opens.
	createEffect(() => {
		if (state.feaHistoryOpen) {
			setRuns(listFeaRuns());
			setSel(0);
			setOffset(0);
			setConfirmDelete(false);
			thumbCache.clear();
		}
	});

	const VISIBLE = 14;
	const move = (d: number): void => {
		setConfirmDelete(false);
		const n = runs().length;
		if (n === 0) return;
		const next = Math.max(0, Math.min(n - 1, sel() + d));
		setSel(next);
		if (next < offset()) setOffset(next);
		if (next >= offset() + VISIBLE) setOffset(next - VISIBLE + 1);
	};

	const exportRun = (run: FeaRun): void => {
		const dir = join(getDataDir(), "fea-exports");
		mkdirSync(dir, { recursive: true });
		const base = join(dir, `fea-hist-${run.id}`);
		let wrote = "";
		const thumb = feaThumbPath(run);
		if (thumb && existsSync(thumb)) {
			copyFileSync(thumb, `${base}.png`);
			wrote = `${base}.png`;
		}
		const { thumb: _t, ...summary } = run;
		writeFileSync(`${base}.json`, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
		setStatusMessage(wrote ? `Exported: ${wrote} + .json` : `Exported: ${base}.json`);
	};

	useGuardedKeyboard("fea-history", (key) => {
		if (key.name === "escape" || key.name === "q") return closeFeaHistory();
		if (key.name === "j" || key.name === "down") return move(1);
		if (key.name === "k" || key.name === "up") return move(-1);
		if (key.name === "g") return void (key.shift ? move(runs().length) : move(-runs().length));
		const run = selectedRun();
		if (!run) return;
		if (key.name === "return" || key.name === "r") {
			requestFeaRecreate(run); // → VSPTab rebuilds the parts, closes the overlay
			setStatusMessage(`Recreating ${run.structName ?? "structure"} — ${partsSummary(run)}`);
			return;
		}
		if (key.name === "e") return exportRun(run);
		if (key.name === "d") {
			if (!confirmDelete()) {
				setConfirmDelete(true);
				setStatusMessage("Press d again to delete this run");
				return;
			}
			deleteFeaRun(run.id);
			thumbCache.delete(run.id);
			setRuns(listFeaRuns());
			setSel((i) => Math.max(0, Math.min(i, runs().length - 1)));
			setConfirmDelete(false);
			setStatusMessage("Run deleted");
		}
	});

	const graphicsOk = (): boolean => isInlineGraphicsProtocol(getProtocol());

	const stamp = (ms: number): string =>
		new Date(ms).toLocaleString(undefined, {
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});

	const visible = createMemo(() => runs().slice(offset(), offset() + VISIBLE));

	const verdictColor = (run: FeaRun): string =>
		run.pass === undefined ? "#8a94a4" : run.pass ? "#00ff88" : "#ff6666";

	return (
		<Show when={state.feaHistoryOpen}>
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
						FEA Run History
					</text>
					<box flexGrow={1} />
					<text fg="#556" truncate>
						{runs().length === 0 ? "" : `${sel() + 1}/${runs().length} · `}
						j/k move · Enter/r recreate · e export · d delete · Esc
					</text>
				</box>
				<box height={1} />
				<Show
					when={runs().length > 0}
					fallback={
						<box padding={2} flexDirection="column">
							<text fg="#888888">No FEA runs yet.</text>
							<text fg="#666666">
								In the Structures view: m (mesh), s (solve) or w (wizard) each record a
								run here — with its render, parts, material, load and results.
							</text>
						</box>
					}
				>
					<box flexDirection="row" gap={2} flexGrow={1}>
						{/* ---- LIST ---- */}
						<box flexDirection="column" flexGrow={1} flexBasis={0}>
							<Show when={offset() > 0}>
								<text fg="#556">↑ more</text>
							</Show>
							<For each={visible()}>
								{(run, i) => {
									const idx = () => offset() + i();
									const isSel = () => idx() === sel();
									return (
										<box flexDirection="row" flexShrink={0}>
											<text
												fg={isSel() ? "#00d0ff" : "#aab2c0"}
												attributes={isSel() ? TextAttributes.BOLD : undefined}
												truncate
											>
												{isSel() ? "▸ " : "  "}
												{stamp(run.savedAt)} · {KIND_LABEL[run.kind]}
												{run.maxVonMisesMPa != null
													? ` · σ ${run.maxVonMisesMPa.toFixed(1)}MPa`
													: ""}
												{run.safetyFactor != null ? ` · SF ${run.safetyFactor.toFixed(1)}` : ""}
											</text>
											<Show when={run.pass !== undefined}>
												<text fg={verdictColor(run)} attributes={TextAttributes.BOLD}>
													{" "}
													{run.pass ? "PASS" : "FAIL"}
												</text>
											</Show>
											<Show when={isSel() && confirmDelete()}>
												<text fg="#ff6666"> [d again]</text>
											</Show>
										</box>
									);
								}}
							</For>
							<Show when={offset() + VISIBLE < runs().length}>
								<text fg="#556">↓ more</text>
							</Show>
						</box>

						{/* ---- SELECTED: render + stats ---- */}
						<box flexDirection="column" width={48} flexShrink={0}>
							<Show when={selectedRun()}>
								{(run: () => FeaRun) => (
									<>
										<box
											id="fea-history-preview"
											height={12}
											flexShrink={0}
											onSizeChange={() => setLayoutTick((v) => v + 1)}
										>
											<Show when={!graphicsOk() || !thumbOf(run())}>
												<text fg="#556">(no saved render)</text>
											</Show>
											<KittyPlotImage
												spec={() => null}
												boxId="fea-history-preview"
												imageId={87}
												active={() => state.feaHistoryOpen && graphicsOk()}
												layoutTick={layoutTick}
												paintOverOverlay
												renderBuffer={() => {
													const img = thumbOf(run());
													if (!img) return { data: new Uint8ClampedArray(4), width: 1, height: 1 };
													return { data: img.data, width: img.width, height: img.height };
												}}
											/>
										</box>
										<box height={1} />
										<text fg="#ffffff" attributes={TextAttributes.BOLD} truncate>
											{run().structName ?? "structure"}
											{run().geomName ? ` · ${run().geomName}` : ""}
										</text>
										<text fg="#8a94a4">
											{KIND_LABEL[run().kind]} · {stamp(run().savedAt)}
										</text>
										<text fg="#c8d0dc" truncate>
											{partsSummary(run())}
										</text>
										<Show when={run().material}>
											<text fg="#c8d0dc" truncate>
												{run().material}
												{run().weightKg != null
													? ` · ${run().weightKg} kg × ${run().loadFactor ?? "?"} g`
													: ""}
												{run().distribution ? ` · ${run().distribution}` : ""}
											</text>
										</Show>
										<Show when={run().nodes != null}>
											<text fg="#8a94a4">
												{run().nodes} nodes · {run().elements} elems
											</text>
										</Show>
										<Show when={run().maxVonMisesMPa != null}>
											<text fg="#00ff88">
												σ_vm {run().maxVonMisesMPa?.toFixed(1)} MPa
												{run().maxDispMm != null ? ` · δ ${run().maxDispMm?.toFixed(1)} mm` : ""}
											</text>
										</Show>
										<Show when={run().safetyFactor != null}>
											<text fg={verdictColor(run())}>
												SF {run().safetyFactor?.toFixed(1)}
												{run().pass !== undefined ? (run().pass ? " · PASS" : " · FAIL") : ""}
											</text>
										</Show>
										<box height={1} />
										<text fg="#00d0ff" truncate>
											Enter — recreate this structure to re-mesh / re-solve
										</text>
									</>
								)}
							</Show>
						</box>
					</box>
				</Show>
			</box>
		</Show>
	);
}
