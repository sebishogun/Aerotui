/**
 * XFOIL PPAR Panel-Control Overlay
 *
 * Granular control of XFOIL's paneling (PPAR): panel count N, bunching P, TE/LE
 * ratio T, and a refined AREA — a refinement density ratio R over an x/c band
 * [start, end] (XFOIL's XsRef/XpRef). A live preview draws the ACTUAL panel nodes
 * on the airfoil, so you can see exactly where panels land and concentrate them
 * over a chord interval (or a single point with a narrow band). Applying sets a
 * custom analysisSettings.panelParams the XFOIL runs use; the wrapper emits the
 * matching N/P/T/R + XT/XB commands.
 */

import { For, createMemo, createSignal } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	DEFAULT_PANEL_PARAMETERS,
	PANEL_PRESETS,
	type PanelParameters,
	type PanelPreset,
} from "../../core/types";
import { generateNACA4 } from "../../core/airfoil";
import { panelNodeCount, panelNodes } from "../../core/paneling";
import { renderPanelView } from "../../visualization/kitty-airfoil-renderer";
import { KittyPlotImage } from "./KittyPlotImage";
import {
	closePpar,
	effectivePanelParams,
	setPanelParams,
	setPanelPreset,
	setStatusMessage,
	state,
} from "../stores/appStore";

type Field =
	| "numPanels"
	| "bunching"
	| "teLeDensityRatio"
	| "refineRatio"
	| "refineStart"
	| "refineEnd";

const FIELDS: {
	key: Field;
	label: string;
	xfoil: string;
	min: number;
	max: number;
	step: number;
	hint: string;
}[] = [
	{ key: "numPanels", label: "Panels (N)", xfoil: "N", min: 40, max: 400, step: 10, hint: "more = finer surface (slower)" },
	{ key: "bunching", label: "Bunching (P)", xfoil: "P", min: 0.5, max: 3.0, step: 0.1, hint: ">1 concentrates at LE & TE" },
	{ key: "teLeDensityRatio", label: "TE/LE ratio (T)", xfoil: "T", min: 0.2, max: 3.0, step: 0.1, hint: ">1 denser toward the TE" },
	{ key: "refineRatio", label: "Refine ratio (R)", xfoil: "R", min: 1.0, max: 5.0, step: 0.5, hint: "panel density in the refined band" },
	{ key: "refineStart", label: "Refine x/c start", xfoil: "XT/XB₁", min: 0.0, max: 1.0, step: 0.05, hint: "band start (= end for a single point)" },
	{ key: "refineEnd", label: "Refine x/c end", xfoil: "XT/XB₂", min: 0.0, max: 1.0, step: 0.05, hint: "band end" },
];

const PRESET_NAMES: PanelPreset[] = [
	"quick",
	"default",
	"le_focus",
	"te_focus",
	"transition",
	"separation",
	"high_fidelity",
];

function withRefineDefaults(p: PanelParameters): Required<PanelParameters> {
	return {
		...p,
		refineRatio: p.refineRatio ?? 1,
		refineStart: p.refineStart ?? 0.2,
		refineEnd: p.refineEnd ?? 0.6,
	};
}

export function PparOverlay() {
	const [params, setParams] = createSignal<Required<PanelParameters>>(
		withRefineDefaults(effectivePanelParams()),
	);
	const [fieldIdx, setFieldIdx] = createSignal(0);
	const [layoutTick, setLayoutTick] = createSignal(0);

	// Airfoil to lay panels on: the selection, else a NACA 0012 reference.
	const baseCoords = createMemo(() => {
		const af = state.selectedAirfoil;
		if (af?.coordinates && af.coordinates.x.length > 4) return af.coordinates;
		return generateNACA4("0012").coordinates!;
	});

	// Live panel NODES drawn on the airfoil (points mode), redrawn as params change.
	// Pixel render (kitty/sixel) of the surface + panel nodes + perpendicular
	// normals, sized to the host box so it fills and redraws on resize.
	const renderPanels = (w: number, h: number) =>
		renderPanelView(baseCoords(), panelNodes(baseCoords(), params()), w, h);

	const isCustom = () => state.analysisSettings.panelParams != null;
	const refineActive = () => params().refineRatio > 1 && params().refineEnd > params().refineStart;

	const adjust = (dir: number): void => {
		const f = FIELDS[fieldIdx()];
		setParams((p) => {
			let v = (p[f.key] as number) + dir * f.step;
			v = Math.max(f.min, Math.min(f.max, v));
			v = f.key === "numPanels" ? Math.round(v) : Math.round(v * 100) / 100;
			const next = { ...p, [f.key]: v };
			// Keep the band valid.
			if (next.refineEnd < next.refineStart) {
				if (f.key === "refineStart") next.refineEnd = next.refineStart;
				else next.refineStart = next.refineEnd;
			}
			return next;
		});
	};

	const apply = (): void => {
		const p = params();
		// Drop the override entirely when it's just the bare defaults with no refine —
		// pressing Enter on untouched defaults otherwise stored a permanent "CUSTOM".
		const isBareDefault =
			!refineActive() &&
			p.numPanels === DEFAULT_PANEL_PARAMETERS.numPanels &&
			p.bunching === DEFAULT_PANEL_PARAMETERS.bunching &&
			p.teLeDensityRatio === DEFAULT_PANEL_PARAMETERS.teLeDensityRatio;
		setPanelParams(isBareDefault ? null : { ...p });
		setStatusMessage(
			`Paneling applied: N=${p.numPanels} P=${p.bunching} T=${p.teLeDensityRatio}` +
				(refineActive() ? ` · refine ×${p.refineRatio} over x/c ${p.refineStart}–${p.refineEnd}` : "") +
				" — used by XFOIL runs",
		);
		closePpar();
	};

	const resetToPreset = (): void => {
		setPanelParams(null);
		setParams(withRefineDefaults(PANEL_PRESETS[state.analysisSettings.panelPreset]));
		setStatusMessage(`Paneling reset to preset '${state.analysisSettings.panelPreset}'`);
	};

	const pickPreset = (name: PanelPreset): void => {
		setPanelPreset(name);
		setParams(withRefineDefaults(PANEL_PRESETS[name]));
		setStatusMessage(`Panel preset '${name}' selected`);
	};

	useKeyboard((key) => {
		if (!state.pparOpen) return;
		switch (key.name) {
			case "escape":
				return closePpar();
			case "return":
				return apply();
			case "j":
			case "down":
				return setFieldIdx((i) => (i + 1) % FIELDS.length);
			case "k":
			case "up":
				return setFieldIdx((i) => (i - 1 + FIELDS.length) % FIELDS.length);
			case "h":
			case "left":
				return adjust(-1);
			case "l":
			case "right":
				return adjust(1);
			case "r":
				return resetToPreset();
		}
		if (key.sequence && /^[1-7]$/.test(key.sequence)) {
			pickPreset(PRESET_NAMES[Number(key.sequence) - 1]);
		}
	});

	if (!state.pparOpen) return null;

	return (
		<box
			position="absolute"
			top={1}
			left={2}
			right={2}
			bottom={1}
			border
			borderColor="#00d0ff"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			padding={1}
			zIndex={1000}
			title=" XFOIL Panel Control — PPAR "
		>
			<text fg="#888888">
				j/k field · h/l adjust · 1-7 preset · r reset · Enter apply · Esc cancel
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Parameters */}
				<box flexDirection="column" width={52}>
					<For each={FIELDS}>
						{(f, i) => {
							const sel = () => i() === fieldIdx();
							const val = () => params()[f.key] as number;
							const refineRow = () =>
								f.key === "refineRatio" || f.key === "refineStart" || f.key === "refineEnd";
							const dim = () => refineRow() && !refineActive() && f.key !== "refineRatio";
							return (
								<box flexDirection="column">
									<box flexDirection="row">
										<text fg={sel() ? "#0a0a1a" : dim() ? "#666666" : "#cccccc"} bg={sel() ? "#00d0ff" : undefined}>
											{` ${sel() ? "›" : " "} ${f.label.padEnd(16)} `}
										</text>
										<text fg={dim() ? "#555555" : "#ffffff"}>
											{(f.key === "numPanels" ? val().toFixed(0) : val().toFixed(2)).padStart(7)}
										</text>
										<text fg="#555555">{` [${f.xfoil}]`}</text>
									</box>
									<text fg="#444444">{`        ${f.hint}`}</text>
								</box>
							);
						}}
					</For>

					<box height={1} />
					<text fg={refineActive() ? "#22dd77" : "#555555"}>
						{refineActive()
							? `● refined band x/c ${params().refineStart}–${params().refineEnd}, ×${params().refineRatio} density`
							: "○ no refined band (set Refine ratio > 1)"}
					</text>
					<text fg="#777777">{`≈ ${panelNodeCount(params())} panel nodes`}</text>
					<box height={1} />
					<text fg="#888888">{`Presets (1-7): ${PRESET_NAMES.map((n, i) => `${i + 1}:${n}`).join("  ")}`}</text>
					<text fg={isCustom() ? "#ff9030" : "#555555"}>
						{isCustom()
							? "● CUSTOM override active"
							: `○ preset '${state.analysisSettings.panelPreset}'`}
					</text>
				</box>

				{/* Panel nodes drawn on the airfoil — kitty/sixel pixel render that
				    fills the box and redraws on resize / param change. */}
				<box
					id="ppar-panel-box"
					flexGrow={1}
					marginLeft={2}
					border
					borderColor="#333333"
					title="panels on airfoil"
					onSizeChange={() => setLayoutTick((v) => v + 1)}
				/>
			</box>

			<box height={1} />
			<text fg="#444444">
				Green = panel node · cyan tick = panel normal · raise Refine ratio + set the x/c band to
				concentrate panels there (start = end → a single station)
			</text>

			<KittyPlotImage
				spec={() => null}
				renderBuffer={renderPanels}
				boxId="ppar-panel-box"
				imageId={4360}
				active={() => state.pparOpen}
				paintOverOverlay
				layoutTick={layoutTick}
			/>
		</box>
	);
}
