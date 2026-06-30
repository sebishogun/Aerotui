/**
 * XFOIL PPAR Panel-Control Overlay
 *
 * Fine, per-parameter control of XFOIL's paneling (the `PPAR` menu): panel count
 * N, bunching P, TE/LE density ratio T, and refinement location R — beyond the 7
 * fixed presets. A live, approximate panel-density preview shows where panels
 * concentrate along the chord as the parameters change. Applying sets a custom
 * `analysisSettings.panelParams` override that the XFOIL polar/Cp/BL runs use.
 */

import { useKeyboard } from "@opentui/solid";
import { For, createMemo, createSignal } from "solid-js";
import {
	DEFAULT_PANEL_PARAMETERS,
	PANEL_PRESETS,
	type PanelParameters,
	type PanelPreset,
} from "../../core/types";
import {
	closePpar,
	effectivePanelParams,
	setPanelParams,
	setPanelPreset,
	setStatusMessage,
	state,
} from "../stores/appStore";

type Field = "numPanels" | "bunching" | "teLeDensityRatio" | "refinedAreaLocation";

const FIELDS: {
	key: Field;
	label: string;
	xfoil: string;
	min: number;
	max: number;
	step: number;
	hint: string;
}[] = [
	{ key: "numPanels", label: "Panels (N)", xfoil: "N", min: 40, max: 400, step: 10, hint: "more panels = finer surface (slower)" },
	{ key: "bunching", label: "Bunching (P)", xfoil: "P", min: 0.5, max: 3.0, step: 0.1, hint: ">1 concentrates panels at LE & TE" },
	{ key: "teLeDensityRatio", label: "TE/LE ratio (T)", xfoil: "T", min: 0.2, max: 3.0, step: 0.1, hint: ">1 = denser toward the trailing edge" },
	{ key: "refinedAreaLocation", label: "Refine x/c (R)", xfoil: "R", min: 0.0, max: 1.0, step: 0.05, hint: "extra density near this chord station" },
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

const BLOCKS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

/**
 * Approximate the chordwise panel-density profile for a given PPAR set — purely
 * for the preview (XFOIL's exact LCALC paneling isn't reproduced here). Cosine
 * nodes give the LE/TE concentration; bunching sharpens it, the TE/LE ratio skews
 * it aft, and the refinement location adds a local bump.
 */
function densityProfile(p: PanelParameters, bins = 50): number[] {
	const n = Math.max(20, Math.round(p.numPanels));
	const counts = new Array(bins).fill(0);
	for (let i = 0; i < n; i++) {
		const t = (Math.PI * i) / (n - 1);
		let x = 0.5 * (1 - Math.cos(t)); // dense at both ends
		// Bunching: push samples toward the ends (P>1) or flatten (P<1).
		const e = (x - 0.5) * 2; // -1..1
		x = 0.5 + (Math.sign(e) * Math.abs(e) ** (1 / Math.max(0.1, p.bunching))) / 2;
		counts[Math.min(bins - 1, Math.max(0, Math.floor(x * bins)))]++;
	}
	// TE/LE density ratio: weight bins linearly from LE→TE.
	for (let b = 0; b < bins; b++) {
		const f = b / (bins - 1);
		counts[b] *= 1 + (p.teLeDensityRatio - 1) * f;
	}
	// Refinement bump around R.
	if (p.refinedAreaLocation > 0 && p.refinedAreaLocation < 1) {
		for (let b = 0; b < bins; b++) {
			const d = Math.abs(b / (bins - 1) - p.refinedAreaLocation);
			counts[b] *= 1 + 0.6 * Math.exp(-((d / 0.08) ** 2));
		}
	}
	return counts;
}

function sparkline(values: number[]): string {
	const max = Math.max(...values, 1e-9);
	return values
		.map((v) => BLOCKS[Math.min(BLOCKS.length - 1, Math.round((v / max) * (BLOCKS.length - 1)))])
		.join("");
}

export function PparOverlay() {
	// Local working copy seeded from the current effective params.
	const seed = effectivePanelParams();
	const [params, setParams] = createSignal<PanelParameters>({ ...seed });
	const [fieldIdx, setFieldIdx] = createSignal(0);

	const profile = createMemo(() => densityProfile(params()));
	const isCustom = () => state.analysisSettings.panelParams != null;

	const adjust = (dir: number): void => {
		const f = FIELDS[fieldIdx()];
		setParams((p) => {
			const raw = (p[f.key] as number) + dir * f.step;
			const clamped = Math.max(f.min, Math.min(f.max, raw));
			const val = f.key === "numPanels" ? Math.round(clamped) : Math.round(clamped * 100) / 100;
			return { ...p, [f.key]: val };
		});
	};

	const apply = (): void => {
		setPanelParams({ ...params() });
		setStatusMessage(
			`Custom paneling applied: N=${params().numPanels} P=${params().bunching} T=${params().teLeDensityRatio} R=${params().refinedAreaLocation} — used by XFOIL runs`,
		);
		closePpar();
	};

	const resetToPreset = (): void => {
		setPanelParams(null);
		setParams({ ...PANEL_PRESETS[state.analysisSettings.panelPreset] });
		setStatusMessage(`Paneling reset to preset '${state.analysisSettings.panelPreset}'`);
	};

	const pickPreset = (name: PanelPreset): void => {
		setPanelPreset(name);
		setParams({ ...PANEL_PRESETS[name] });
		setStatusMessage(`Panel preset '${name}' selected`);
	};

	useKeyboard((key) => {
		if (!state.pparOpen) return;
		switch (key.name) {
			case "escape":
				closePpar();
				return;
			case "return":
				apply();
				return;
			case "j":
			case "down":
				setFieldIdx((i) => (i + 1) % FIELDS.length);
				return;
			case "k":
			case "up":
				setFieldIdx((i) => (i - 1 + FIELDS.length) % FIELDS.length);
				return;
			case "h":
			case "left":
				adjust(-1);
				return;
			case "l":
			case "right":
				adjust(1);
				return;
			case "r":
				resetToPreset();
				return;
		}
		// Number keys 1-7 pick a preset.
		if (key.sequence && /^[1-7]$/.test(key.sequence)) {
			pickPreset(PRESET_NAMES[Number(key.sequence) - 1]);
		}
	});

	if (!state.pparOpen) return null;

	return (
		<box
			position="absolute"
			top={2}
			left={4}
			right={4}
			bottom={2}
			border
			borderColor="#00d0ff"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			padding={1}
			zIndex={1000}
			title=" XFOIL Panel Control — PPAR "
		>
			<text fg="#888888">
				Granular paneling for the XFOIL engine. j/k pick a field · h/l adjust · 1-7 preset · r
				reset · Enter apply · Esc cancel
			</text>
			<box height={1} />

			{/* Parameter fields */}
			<For each={FIELDS}>
				{(f, i) => {
					const sel = () => i() === fieldIdx();
					const val = () => params()[f.key] as number;
					return (
						<box flexDirection="row" gap={1}>
							<text fg={sel() ? "#0a0a1a" : "#cccccc"} bg={sel() ? "#00d0ff" : undefined}>
								{` ${sel() ? "›" : " "} ${f.label.padEnd(16)} `}
							</text>
							<text fg="#ffffff">
								{(f.key === "numPanels" ? val().toFixed(0) : val().toFixed(2)).padStart(7)}
							</text>
							<text fg="#555555">{`[XFOIL ${f.xfoil}]  ${f.hint}`}</text>
						</box>
					);
				}}
			</For>

			<box height={1} />
			<text fg="#00d0ff">Approx. panel density   LE ◀──────── chord ────────▶ TE</text>
			<text fg="#22dd77">{sparkline(profile())}</text>
			<text fg="#555555">
				{`${params().numPanels} panels total · denser bars = more panels there`}
			</text>

			<box height={1} />
			<text fg="#888888">
				Presets (1-7): {PRESET_NAMES.map((n, i) => `${i + 1}:${n}`).join("  ")}
			</text>
			<text fg={isCustom() ? "#ff9030" : "#555555"}>
				{isCustom()
					? "● CUSTOM override active — XFOIL uses these N/P/T/R"
					: `○ using preset '${state.analysisSettings.panelPreset}' (defaults shown; edit to override)`}
			</text>
			<box flexGrow={1} />
			<text fg="#444444">
				{`default N=${DEFAULT_PANEL_PARAMETERS.numPanels} · Enter writes a custom override · r restores the preset`}
			</text>
		</box>
	);
}
