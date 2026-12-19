/** Dedicated CFD controls, shared solver ownership, and retained field viewing. */
import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js";
import { createAirfoil } from "../../core/airfoil";
import { distributeAlphas } from "../../core/alpha-distribution";
import type { Polar } from "../../core/types";
import { CFD_PRODUCT_PRESETS } from "../../integrations/cfd/catalog";
import { CFD_PRESETS, type CfdPreset, verifyAgainstPreset } from "../../integrations/openfoam/cfd-presets";
import { openInParaView } from "../../integrations/openfoam/service";
import { CfdControls, type CfdControl } from "../components/cfd/CfdControls";
import { CfdComparison } from "../components/cfd/CfdComparison";
import { CfdResultSummary } from "../components/cfd/CfdResultSummary";
import { createCfdFieldViewer } from "../components/cfd/CfdFieldViewer";
import { createCfdMeshViewer } from "../components/cfd/CfdMeshViewer";
import { themedScrollbarOptions } from "../components/ui";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { cfdControls, cfdPolarPoint, type CfdControlsStore, type CfdUiResult } from "../stores/cfdControlsStore";
import { type LoadedFoamCase, cfdPolarPoints, setCfdPolarPoints, loadedFoamCase, setLoadedFoamCase } from "../stores/cfdViewerStore";
import { addPolarToComparison, focusAndEngagePanel, isAnyOverlayOpen, isPanelEngaged, openAlphaDist, openSetup, saveOpenfoamPolarToVault,
	selectAirfoil, setReynolds, setStatusMessage, state } from "../stores/appStore";

const defaultAirfoil = createAirfoil("NACA 0012");
const shortFidelity = { "low-speed-steady": "Low-speed steady", "low-re-transition": "Low-Re transition", "compressible-steady": "Compressible steady", "unsteady-separated": "Unsteady separated", "scale-resolving-3d": "Scale-resolving 3D" };
const meshChoices = ["coarse", "medium", "fine"] as const;
const round = (value: number, digits = 2): number => Number(value.toFixed(digits));

export function CfdTab(store: CfdControlsStore = cfdControls) {
	const settings = store.settings;
	const [meshOpen, setMeshOpen] = createSignal(false);
	let mounted = true;
	onCleanup(() => { mounted = false; });
	createEffect(() => { if (!store.meshPreview()) setMeshOpen(false); });
	const [selected, setSelected] = createSignal(0), [reference, setReference] = createSignal<CfdPreset | null>(null);
	let details: ScrollBoxRenderable | undefined, actions: ScrollBoxRenderable | undefined;
	const [detailsColumns, setDetailsColumns] = createSignal(40);
	createEffect(() => {
		const airfoil = state.selectedAirfoil ?? defaultAirfoil, reynolds = state.analysisSettings.Re;
		// Solid merges a new selection into the existing proxy. Track the actual
		// geometry here before the store snapshots it in the untracked update.
		JSON.stringify([airfoil.id, airfoil.name, airfoil.coordinates, airfoil.kulfan]);
		untrack(() => { store.setAirfoil(airfoil); store.update({ reynolds }); });
	});
	onMount(() => { void store.refresh(); });
	let setupWasOpen = false;
	createEffect(() => {
		const open = state.setupOpen;
		if (setupWasOpen && !open) untrack(() => { store.invalidateMesh(); void store.refresh(); });
		setupWasOpen = open;
	});
	const backendLabel = () => settings().tutorial ? "OpenFOAM" : settings().backend === "auto" ? "Auto" : settings().backend === "su2" ? "SU2" : "OpenFOAM";
	const selectedCatalog = createMemo(() => store.catalog().find(entry => entry.id === settings().preset));
	const cycleReference = (direction: number): void => {
		const index = reference() ? CFD_PRESETS.indexOf(reference()!) : -1;
		const next = CFD_PRESETS[index < 0 ? 0 : (index + direction + CFD_PRESETS.length) % CFD_PRESETS.length];
		selectAirfoil(createAirfoil(next.airfoil)); setReynolds(next.re); store.update({ alpha: next.alpha }); setReference(next);
		setStatusMessage(`Loaded ${next.name}; reference ranges are diagnostic checks`);
	};
	const controls: CfdControl[] = [
		{ label: "workflow", value: () => settings().tutorial ? "Tutorial diagnostic" : "Fidelity preset", adjust: () => store.update({ tutorial: !settings().tutorial }) },
		{ label: "fidelity", value: () => settings().tutorial ? "Fixed tutorial contract" : CFD_PRODUCT_PRESETS[settings().preset].name, adjust: d => { if (!settings().tutorial) store.cyclePreset(d); } },
		{ label: "backend", value: backendLabel, adjust: d => { store.cycleBackend(d); } },
		{ label: "alpha", value: () => `${settings().alpha}°`, adjust: d => store.update({ alpha: round(Math.max(-30, Math.min(30, settings().alpha + d * 0.5))) }) },
		{ label: "Re (shared with Analysis)", value: () => settings().reynolds.toExponential(2), adjust: d => setReynolds(Math.max(1e4, Math.round(settings().reynolds * (d > 0 ? 1.25 : 0.8)))) },
		{ label: "Mach", value: () => settings().tutorial ? "Derived from fixed 50 m/s" : String(settings().mach), adjust: d => { if (!settings().tutorial) store.update({ mach: round(Math.max(0.01, Math.min(0.3, settings().mach + d * 0.01))) }); } },
		{ label: "chord", value: () => `${settings().tutorial ? 1 : settings().chord} m`, adjust: d => { if (!settings().tutorial) store.update({ chord: round(Math.max(0.1, settings().chord + d * 0.1)) }); } },
		{ label: "mesh", value: () => settings().tutorial ? "Bundled tutorial mesh" : settings().mesh, adjust: d => { if (!settings().tutorial) store.update({ mesh: meshChoices[(meshChoices.indexOf(settings().mesh) + d + 3) % 3] }); } },
		{ label: "iterations per point", value: () => String(settings().iterations), adjust: d => store.update({ iterations: Math.max(100, Math.min(100000, settings().iterations + d * 500)) }) },
		{ label: "polar point budget", value: () => `${cfdPolarPoints()} (uniform sweep)`, adjust: d => { const value = cfdPolarPoints(); setCfdPolarPoints(Math.max(2, Math.min(999, value + d * (value < 20 ? 1 : value < 100 ? 10 : 25)))); } },
		{ label: "reference case", value: () => reference()?.name ?? "Choose a published case", adjust: cycleReference },
	];
	const [comparisonIndex, setComparisonIndex] = createSignal(0);
	const viewedResult = createMemo<CfdUiResult | null>(() => {
		if (store.result()) return store.result();
		const compared = store.comparison(), airfoil = store.airfoil(); if (!compared || !airfoil) return null;
		const index = comparisonIndex() % compared.comparison.runs.length, run = compared.comparison.runs[index];
		return run ? { result: run.result, resultId: compared.resultIds[index], request: compared.comparison.request, airfoil } : null;
	});
	const viewCase = () => loadedFoamCase()?.dir ?? (viewedResult()?.result.backend === "openfoam" ? viewedResult()?.result.artifacts.find(item => item.kind === "case")?.path : undefined) ?? null;
	const viewFields = createMemo(() => loadedFoamCase()?.fields ?? ["p", "U", "Ma"]);
	const viewer = createCfdFieldViewer({ caseDir: viewCase, fields: viewFields, external: () => !!loadedFoamCase(),
		active: () => state.activeTab === "cfd" && !isAnyOverlayOpen() && !meshOpen(), message: setStatusMessage });
	const meshViewer = createCfdMeshViewer({ preview: store.meshPreview,
		active: () => state.activeTab === "cfd" && !isAnyOverlayOpen() && meshOpen() });
	const previewMesh = async (regenerate: boolean): Promise<void> => {
		if (store.running()) return;
		if (meshOpen() && !regenerate) { setMeshOpen(false); return; }
		const accepted = await store.prepareMesh(regenerate);
		if (!mounted || state.activeTab !== "cfd" || isAnyOverlayOpen()) return;
		if (accepted) { setMeshOpen(true); focusAndEngagePanel("main"); setStatusMessage("Mesh ready · arrows pan · +/- zoom · Home fits model"); }
		else setStatusMessage(store.error() ?? store.progress()?.message ?? "Mesh preview did not start");
	};
	const sweepAngles = (): number[] => {
		const cfg = state.analysisSettings;
		if (cfg.alphaSegments.length) return distributeAlphas(cfg.alphaSegments);
		const span = cfg.alphaMax - cfg.alphaMin;
		if (!Number.isFinite(span) || span < 0 || !Number.isFinite(cfg.alphaStep) || cfg.alphaStep <= 0) throw new Error("The alpha range needs a positive step and maximum ≥ minimum");
		const count = Math.min(cfdPolarPoints(), Math.floor(span / cfg.alphaStep + 1e-9) + 1);
		if (count <= 1) return [cfg.alphaMin];
		const step = span / cfg.alphaStep + 1 > cfdPolarPoints() ? span / (count - 1) : cfg.alphaStep;
		return Array.from({ length: count }, (_, index) => round(cfg.alphaMin + index * step, 6));
	};
	const run = async (kind: "point" | "polar" | "comparison"): Promise<void> => {
		if (store.running()) return;
		setMeshOpen(false);
		try {
			const angles = kind === "polar" ? sweepAngles() : undefined;
			setLoadedFoamCase(null);
			const accepted = await store.start(kind, angles);
			const polar = kind === "polar" ? store.polar() : null;
			if (polar?.points.length) addPolarToComparison(polar);
			setStatusMessage(store.error() ?? (accepted ? "CFD results recorded; inspect support and convergence" : store.progress()?.message ?? "CFD did not start"));
		} catch (error) { setStatusMessage(error instanceof Error ? error.message : String(error)); }
	};
	const save = (): void => {
		const entry = viewedResult(); let polar = store.polar();
		if (!polar && entry) {
			const point = cfdPolarPoint(entry.result, entry.resultId, entry.request.alpha);
			polar = { airfoil: entry.airfoil, Re: entry.request.reynolds, Mach: entry.request.mach, Ncrit: Number.NaN,
				points: entry.result.status === "completed" ? [point] : [], source: entry.result.backend, timestamp: new Date(),
				cfd: { requestedPoints: 1, completedPoints: entry.result.status === "completed" ? 1 : 0, remainingAlphas: [],
					failures: entry.result.status === "completed" ? [] : [{ alpha: entry.request.alpha, error: `CFD ${entry.result.status}; result ${entry.resultId}` }] } };
		}
		if (!polar) { setStatusMessage("Run a point or polar before saving to the Vault"); return; }
		void saveOpenfoamPolarToVault(polar, "CFD evidence; inspect recorded support and convergence before use");
	};
	useGuardedKeyboard("base", key => {
		if (state.activeTab !== "cfd" || state.inputMode || key.ctrl || key.meta || key.option) return;
		const name = key.name.toLowerCase(), shifted = key.shift || key.name !== name;
		const consume = (): void => { key.stopPropagation(); };
		if (name === "escape" && store.cancel()) { consume(); return; }
		if (store.running() && ["b", "r", "p", "d", "u", "i", "m"].includes(name)) { consume(); return; }
		if (name === "m") { consume(); void previewMesh(shifted); return; }
		if (name === "b") { consume(); if (shifted) void run("comparison"); else store.cycleBackend(1, { editing: state.inputMode, modalOpen: isAnyOverlayOpen() }); return; }
		if (name === "r" || name === "p") { consume(); void run(name === "p" ? "polar" : "point"); return; }
		if (name === "d" && shifted) { consume(); openAlphaDist(); return; }
		if (name === "u") { consume(); store.invalidateMesh(); void store.refresh(); return; }
		if (name === "i") { consume(); openSetup(settings().backend === "su2" ? "su2" : "openfoam"); return; }
		if (name === "s" && shifted) { consume(); save(); return; }
		if (name === "x") { consume(); setLoadedFoamCase(null); return; }
		if ((name === "[" || name === "]") && store.comparison()) { consume(); const count = store.comparison()!.comparison.runs.length; setComparisonIndex(index => (index + (name === "]" ? 1 : count - 1)) % count); return; }
		if (name === "v") {
			consume(); const artifacts = viewedResult()?.result.artifacts ?? []; const artifact = artifacts.find(item => item.kind === "volume") ?? artifacts.find(item => item.kind === "surface" && item.format !== "csv");
			const path = viewCase() ?? artifact?.path;
			if (!path) { setStatusMessage("Run CFD or load a case before opening ParaView"); return; }
			void openInParaView(path, viewCase() ? undefined : "artifact").then(result => setStatusMessage(result.ok ? "Opening ParaView…" : result.error ?? "ParaView could not open the result")); return;
		}
		if (meshOpen() ? meshViewer.handleKey(key, isPanelEngaged("main")) : viewer.handleKey(key, isPanelEngaged("main"))) { consume(); return; }
		const scroll = isPanelEngaged("results") ? actions : !meshOpen() && isPanelEngaged("main") ? details : undefined;
		if (scroll && ["j", "k", "up", "down", "pageup", "pagedown"].includes(name)) {
			consume(); const distance = name.startsWith("page") ? Math.max(1, scroll.viewport.height - 1) : 1;
			scroll.scrollBy(["k", "up", "pageup"].includes(name) ? -distance : distance); return;
		}
		if (!isPanelEngaged("browser") || store.running()) return;
		if (["j", "down", "k", "up"].includes(name)) { consume(); setSelected(index => (index + (["j", "down"].includes(name) ? 1 : controls.length - 1)) % controls.length); }
		else if (["h", "left", "l", "right"].includes(name)) { consume(); controls[selected()].adjust(["l", "right"].includes(name) ? 1 : -1); }
	});
	const referenceMatches = () => { const entry = store.result(), selected = reference(); return entry && selected && entry.airfoil.name === createAirfoil(selected.airfoil).name && entry.request.alpha === selected.alpha && entry.request.reynolds === selected.re ? selected : null; };
	return {
		browser: <CfdControls controls={controls} selected={selected()} backend={backendLabel()} fidelity={settings().tutorial ? "Tutorial diagnostic" : shortFidelity[settings().preset]} running={store.running()} />,
		main: <box flexDirection="column" height="100%" paddingX={1}>
			<box flexDirection="column" flexShrink={0}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>{store.airfoil()?.name ?? "Select an airfoil"} · CFD</text>
			<Show when={!meshOpen() && store.comparison()}><text fg="#aaaaaa">Field source: {viewedResult()?.result.backend} · [ / ] choose · v ParaView</text></Show>
			<Show when={!meshOpen() && loadedFoamCase()}>{(value: () => LoadedFoamCase) => <text fg="#ffaa44">Viewing {value().label} · x returns to your run</text>}</Show>
			<Show when={store.running()}><text fg="#ffaa44">{store.progress()?.message ?? "Starting CFD…"} · Esc cancels</text></Show>
			</box>
			<Show when={meshOpen()} fallback={<Show when={viewer.mode() !== "none"} fallback={
				<scrollbox ref={node => { details = node; }} onSizeChange={() => setDetailsColumns(details?.viewport.width ?? 40)} flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<box flexDirection="column" flexShrink={0}>
						<text fg="#aaaaaa">{settings().tutorial ? "Tutorial diagnostic · fixed kOmegaSST setup" : CFD_PRODUCT_PRESETS[settings().preset].name}</text>
						<Show when={store.detecting()}><text fg="#ffaa44">Checking CFD tools…</text></Show>
						<For each={selectedCatalog()?.backends ?? []}>{backend => <text fg={backend.support === "qualified" ? "#00ff88" : backend.selectable ? "#55d5df" : "#ffaa44"}>{backend.backend} {backend.version ?? "not detected"}: {backend.installation} · {backend.support}{backend.selectable && backend.support === "diagnostic-only" ? " (experimental)" : ""}</text>}</For>
						<Show when={store.result() || store.comparison() ? null : store.error() ?? (store.detecting() ? null : store.disabledReason())}>{(reason: () => string) => <text fg="#ffaa44">{reason()}</text>}</Show>
						<Show when={!store.result() && !store.comparison() && !store.error() && !store.detecting() && !store.disabledReason() && !settings().tutorial && (selectedCatalog()?.backends.some(item => item.selectable && item.support === "diagnostic-only" && (settings().backend === "auto" || settings().backend === item.backend)) ?? false)}>
							<text fg="#ffaa44">Experimental: runnable in diagnostic-only mode (not yet manifest-qualified).</text>
						</Show>
						<Show when={!store.result() && !store.comparison()}>
							<text fg="#aaaaaa">i setup · u recheck · b backend · Shift+B compare</text>
							<text fg="#55d5df">m: preview the selected airfoil mesh before solving</text>
							<text fg="#aaaaaa">Convergence: sustained force and model residual windows.</text>
							<text fg="#aaaaaa">Cost: minutes to hours per point; larger meshes take longer.</text>
							<text fg="#777777">Preset controls the model, mesh rules and solver numerics. Tutorial mode uses a fixed diagnostic setup.</text>
						</Show>
						<Show when={store.polar()}>{(polar: () => Polar) => <text fg="#ffaa44">Polar: {polar().cfd?.completedPoints}/{polar().cfd?.requestedPoints} completed · {polar().convergenceStats?.convergedPoints ?? 0} converged{polar().cancelled ? " · cancelled" : ""}</text>}</Show>
						<Show when={store.result()}>{(entry: () => CfdUiResult) => <CfdResultSummary entry={entry()} columns={detailsColumns()} />}</Show>
						<Show when={referenceMatches()}>{(preset: () => CfdPreset) => <box flexDirection="column" flexShrink={0}>
							<text fg="#aaaaaa">Reference ranges (diagnostic): {preset().source}</text>
							<text fg="#aaaaaa">{verifyAgainstPreset(preset(), { cl: store.result()!.result.CL, cd: store.result()!.result.CD, cm: store.result()!.result.CM }).pass ? "Within broad reference ranges" : "Outside broad reference ranges"}</text>
						</box>}</Show>
						<Show when={store.comparison()}>{(comparison: () => NonNullable<ReturnType<CfdControlsStore["comparison"]>>) => <CfdComparison entry={comparison()} />}</Show>
					</box>
				</scrollbox>
			}>{viewer.view()}</Show>}>{meshViewer.view()}</Show>
		</box>,
		results: <scrollbox ref={node => { actions = node; }} height="100%" scrollX={false} focusable={false} contentOptions={{ paddingLeft: 1, paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
			<Show when={meshOpen()} fallback={<box flexDirection="column" flexShrink={0}>
			<text fg="#00aaff">CFD actions</text><text>r: run point</text><text>p: polar sweep</text><text>b: backend</text><text>Shift+B: compare both</text>
			<text>m: mesh preview / return</text><text>Shift+M: regenerate mesh</text>
			<text>Esc: cancel active run</text><text>i: setup · u: recheck</text><text>Shift+D: polar angles</text><text>Shift+S: save to Vault</text>
			<text>f: OpenFOAM field view</text><text>Shift+F: field variable</text><text>g: glyphs · s: streams</text><text>v: open in ParaView</text>
			<text fg="#777777">:foam &lt;path&gt; loads a case</text><text fg="#777777">Engage main: j/k scroll</text>
			</box>}>{meshViewer.details()}</Show>
		</scrollbox>,
	};
}
