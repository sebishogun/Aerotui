/**
 * Analysis Tab — 2D aerodynamic settings, polar table/plot/comparison viewport,
 * and aerodynamic characteristics summary.
 *
 * Extracted from `src/tui/App.tsx` to keep the main application shell focused
 * on routing, global interrupts, and session lifecycle.
 */

import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { RE_PRESETS, closestReIdx } from "../../core/types";
import { cfdPolarFailure } from "../../core/cfd-status";
import { SELECTABLE_ENGINES, engineLabel, isCfdEngine } from "../../core/engines";
import { getPalette } from "../../config/theme";
import { renderSparkline } from "../../visualization/ascii-charts";
import { renderPlotToBuffer } from "../../visualization/kitty-airfoil-renderer";
import { type PlotSpec, polarSpecs } from "../../visualization/plot-adapters";
import { spawnImageWindow } from "../../visualization/plot-window";
import { KittyPlotImage } from "../components/KittyPlotImage";
import { themedScrollbarOptions } from "../components/ui";
import { savePlotWithStatus } from "../save-plot";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	POLAR_COLORS,
	addPolarToComparison,
	analysisSourceLabel,
	clearComparisonPolars,
	getDisplayPoints,
	isPanelEngaged,
	openAlphaDist,
	openFigureStudio,
	removePolarFromComparison,
	runEngineValidationComparison,
	setAlphaRange,
	setEngine,
	setInputMode,
	setMach,
	setNcrit,
	setNumericInputActive,
	setReynolds,
	setStatusMessage,
	setViscousMode,
	state,
	toggleShowAllPoints,
	validationNotice,
	validationReport,
	validationRequestTick,
	validationRunning,
} from "../stores/appStore";

// =============================================================================
// Analysis Settings Panel (Left / Browser)
// =============================================================================

type SettingField =
	| "re"
	| "alpha_min"
	| "alpha_max"
	| "alpha_step"
	| "mach"
	| "ncrit";

/** Format Reynolds number for display (e.g., "500k", "1.5M") */
export function formatReynolds(re: number): string {
	if (re >= 1000000) {
		const millions = re / 1000000;
		return millions % 1 === 0 ? `${millions}M` : `${millions.toFixed(1)}M`;
	}
	const thousands = re / 1000;
	return thousands % 1 === 0 ? `${thousands}k` : `${thousands.toFixed(0)}k`;
}

function AnalysisSettingsPanel() {
	const settings = () => state.analysisSettings;
	const dimensions = useTerminalDimensions();
	const palette = () => getPalette();
	const compact = () => dimensions().height < 34;
	const [selectedField, setSelectedField] = createSignal<SettingField>("re");
	const [selectedReIdx, setSelectedReIdx] = createSignal(closestReIdx(settings().Re));
	// Editing mode: when true, h/l adjust values instead of switching panels
	const [editing, setEditing] = createSignal(false);
	// Typing mode: when true, user is typing a numeric value directly
	const [isTyping, setIsTyping] = createSignal(false);
	const [typedValue, setTypedValue] = createSignal("");

	// Keep selectedReIdx in sync when settings.Re changes externally
	createEffect(() => {
		const newIdx = RE_PRESETS.findIndex((p) => p.value === settings().Re);
		if (newIdx !== -1 && newIdx !== selectedReIdx()) {
			setSelectedReIdx(newIdx);
		}
	});

	const fields = (): SettingField[] => [
		"re",
		"alpha_min",
		"alpha_max",
		"alpha_step",
		"mach",
		...(isCfdEngine(settings().engine) ? [] : ["ncrit" as const]),
	];
	createEffect(() => {
		if (isCfdEngine(settings().engine) && selectedField() === "ncrit") setSelectedField("mach");
	});

	const enterEditing = () => {
		setEditing(true);
		setInputMode(true); // Block global h/l panel navigation
		setStatusMessage("Edit: j/k field, h/l adjust, i type, Esc exit");
	};

	const exitEditing = () => {
		setEditing(false);
		setIsTyping(false);
		setNumericInputActive(false);
		setInputMode(false);
		setStatusMessage(null);
	};

	const startTyping = () => {
		const s = settings();
		const field = selectedField();
		let initialValue: string;
		switch (field) {
			case "re":
				initialValue = String(s.Re);
				break;
			case "alpha_min":
				initialValue = String(s.alphaMin);
				break;
			case "alpha_max":
				initialValue = String(s.alphaMax);
				break;
			case "alpha_step":
				initialValue = String(s.alphaStep);
				break;
			case "mach":
				initialValue = String(s.Mach);
				break;
			case "ncrit":
				initialValue = String(s.Ncrit);
				break;
		}
		setTypedValue(initialValue);
		setIsTyping(true);
		setNumericInputActive(true);
		setStatusMessage("Type value, Enter to apply, Esc to cancel");
	};

	const applyTypedValue = () => {
		const value = Number.parseFloat(typedValue());
		if (Number.isNaN(value)) {
			setIsTyping(false);
			setNumericInputActive(false);
			setStatusMessage("Invalid number — cancelled");
			return;
		}

		const field = selectedField();
		const s = settings();
		switch (field) {
			case "re": {
				const clampedRe = Math.max(10000, Math.min(20000000, Math.round(value)));
				setReynolds(clampedRe);
				const closestIdx = RE_PRESETS.reduce((best, preset, idx) => {
					const bestDiff = Math.abs(RE_PRESETS[best]!.value - clampedRe);
					const thisDiff = Math.abs(preset.value - clampedRe);
					return thisDiff < bestDiff ? idx : best;
				}, 0);
				setSelectedReIdx(closestIdx);
				setStatusMessage(`Reynolds set to ${formatReynolds(clampedRe)}`);
				break;
			}
			case "alpha_min": {
				const clamped = Math.max(-20, Math.min(25, value));
				setAlphaRange(clamped, s.alphaMax, s.alphaStep);
				setStatusMessage(`Alpha min set to ${clamped}deg`);
				break;
			}
			case "alpha_max": {
				const clamped = Math.max(-20, Math.min(25, value));
				setAlphaRange(s.alphaMin, clamped, s.alphaStep);
				setStatusMessage(`Alpha max set to ${clamped}deg`);
				break;
			}
			case "alpha_step": {
				const clamped = Math.max(0.25, Math.min(5, value));
				setAlphaRange(s.alphaMin, s.alphaMax, clamped);
				setStatusMessage(`Alpha step set to ${clamped}deg`);
				break;
			}
			case "mach": {
				const clamped = Math.max(0, Math.min(0.9, value));
				setMach(clamped);
				setStatusMessage(`Mach set to ${clamped.toFixed(2)}`);
				break;
			}
			case "ncrit": {
				const clamped = Math.max(1, Math.min(14, Math.round(value)));
				setNcrit(clamped);
				setStatusMessage(`Ncrit set to ${clamped}`);
				break;
			}
		}
		setIsTyping(false);
		setNumericInputActive(false);
	};

	useGuardedKeyboard("base", (key) => {
		if (!isPanelEngaged("browser") || state.activeTab !== "analysis") {
			if (editing()) exitEditing();
			return;
		}

		const field = selectedField();
		const fieldIdx = fields().indexOf(field);

		if (isTyping()) {
			if (key.name === "escape") {
				setIsTyping(false);
				setNumericInputActive(false);
				setStatusMessage("Edit: j/k field, h/l adjust, i type, Esc exit");
				return;
			}
			if (key.name === "return") {
				applyTypedValue();
				return;
			}
			if (key.name === "backspace") {
				setTypedValue((prev) => prev.slice(0, -1));
				return;
			}
			if (key.sequence && /^[\d.eE\-+]$/.test(key.sequence)) {
				setTypedValue((prev) => prev + key.sequence);
				return;
			}
			return;
		}

		if (key.name === "escape") {
			if (editing()) {
				exitEditing();
				return;
			}
		}

		if (key.name === "return") {
			if (!editing()) {
				enterEditing();
				return;
			}
			if (field === "re") {
				setReynolds(RE_PRESETS[selectedReIdx()]!.value);
				setStatusMessage(`Reynolds set to ${RE_PRESETS[selectedReIdx()]!.label}`);
			}
			return;
		}

		switch (key.name) {
			case "v": {
				const viscous = !settings().viscous;
				setViscousMode(viscous);
				setStatusMessage(`Viscous: ${viscous ? "ON" : "OFF"}`);
				return;
			}
			case "n":
				setEngine("neuralfoil");
				setStatusMessage("Engine: NeuralFoil");
				return;
			case "x":
				setEngine("xfoil");
				setStatusMessage("Engine: XFOIL");
				return;
		}

		if (!editing()) {
			return;
		}

		switch (key.name) {
			case "i":
				startTyping();
				break;
			case "j":
			case "down":
				setSelectedField(fields()[Math.min(fieldIdx + 1, fields().length - 1)]!);
				break;
			case "k":
			case "up":
				setSelectedField(fields()[Math.max(fieldIdx - 1, 0)]!);
				break;
			case "h":
			case "left":
				adjustField(field, -1);
				break;
			case "l":
			case "right":
				adjustField(field, 1);
				break;
			case "tab":
				if (key.shift) {
					setSelectedField(
						fields()[(fieldIdx - 1 + fields().length) % fields().length]!,
					);
				} else {
					setSelectedField(fields()[(fieldIdx + 1) % fields().length]!);
				}
				break;
		}
	});

	const adjustField = (field: SettingField, dir: number) => {
		const s = settings();
		switch (field) {
			case "re": {
				const currentRe = s.Re;
				let step: number;
				if (currentRe < 200000) {
					step = 10000;
				} else if (currentRe < 1000000) {
					step = 50000;
				} else {
					step = 500000;
				}
				const newRe = Math.max(10000, Math.min(20000000, currentRe + dir * step));
				setReynolds(newRe);
				const closestIdx = RE_PRESETS.reduce((best, preset, idx) => {
					const bestDiff = Math.abs(RE_PRESETS[best]!.value - newRe);
					const thisDiff = Math.abs(preset.value - newRe);
					return thisDiff < bestDiff ? idx : best;
				}, 0);
				setSelectedReIdx(closestIdx);
				break;
			}
			case "alpha_min":
				setAlphaRange(Math.max(-20, s.alphaMin + dir), s.alphaMax, s.alphaStep);
				break;
			case "alpha_max":
				setAlphaRange(s.alphaMin, Math.min(25, s.alphaMax + dir), s.alphaStep);
				break;
			case "alpha_step":
				setAlphaRange(
					s.alphaMin,
					s.alphaMax,
					Math.max(0.25, Math.min(5, s.alphaStep + dir * 0.25)),
				);
				break;
			case "mach":
				setMach(Math.max(0, Math.min(0.9, s.Mach + dir * 0.01)));
				break;
			case "ncrit":
				setNcrit(Math.max(1, Math.min(14, s.Ncrit + dir)));
				break;
		}
	};

	const isSelected = (f: SettingField) => selectedField() === f;
	const fieldColor = (f: SettingField) =>
		isSelected(f) ? (editing() ? palette().text : palette().secondary) : palette().muted;

	return (
		<box padding={compact() ? 0 : 1} flexDirection="column" height="100%">
			<box flexDirection="row" justifyContent="space-between" flexShrink={0}>
				<text fg={palette().secondary} attributes={TextAttributes.BOLD}>
					Analysis Settings
				</text>
				{editing() && (
					<text fg={palette().warning} attributes={TextAttributes.BOLD}>
						[EDIT]
					</text>
				)}
			</box>
			<box height={1} flexShrink={0} />

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ flexDirection: "column", paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
			<Show
				when={!compact()}
				fallback={
					<box flexDirection="column" flexShrink={0}>
						<text fg={palette().primary} flexShrink={0}>Engine: {engineLabel(settings().engine)}</text>
						<text fg={palette().muted} flexShrink={0}>Ctrl+S: choose engine</text>
					</box>
				}
			>
				<text fg={palette().muted} flexShrink={0}>Engine:</text>
				<For each={SELECTABLE_ENGINES}>
					{(e) => (
						<text
							fg={settings().engine === e.value ? palette().primary : palette().dim}
							flexShrink={0}
							onMouseDown={() => {
								setEngine(e.value);
								setStatusMessage(`Engine: ${e.label}`);
							}}
						>
							{settings().engine === e.value ? ">" : " "} [{e.keyHint}] {e.label}
						</text>
					)}
				</For>
			</Show>
			<box height={1} flexShrink={0} />

			<text flexShrink={0} fg={settings().viscous ? palette().primary : palette().warning}>
				[v] Viscous: {settings().viscous ? "ON" : "OFF"}
			</text>
			<box height={1} flexShrink={0} />

			<text flexShrink={0} fg={fieldColor("re")}>
				{isSelected("re") ? ">" : " "} Reynolds:{" "}
				{isSelected("re") && isTyping() ? `[${typedValue()}_]` : formatReynolds(settings().Re)}{" "}
				{isSelected("re") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			<text flexShrink={0} fg={fieldColor("alpha_min")}>
				{isSelected("alpha_min") ? ">" : " "} alpha min:{" "}
				{isSelected("alpha_min") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaMin}deg`}{" "}
				{isSelected("alpha_min") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>
			<text flexShrink={0} fg={fieldColor("alpha_max")}>
				{isSelected("alpha_max") ? ">" : " "} alpha max:{" "}
				{isSelected("alpha_max") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaMax}deg`}{" "}
				{isSelected("alpha_max") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>
			<text flexShrink={0} fg={fieldColor("alpha_step")}>
				{isSelected("alpha_step") ? ">" : " "} alpha step:{" "}
				{isSelected("alpha_step") && isTyping() ? `[${typedValue()}_]` : `${settings().alphaStep}deg`}{" "}
				{isSelected("alpha_step") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			<text flexShrink={0} fg={fieldColor("mach")}>
				{isSelected("mach") ? ">" : " "} Mach:{" "}
				{isSelected("mach") && isTyping() ? `[${typedValue()}_]` : settings().Mach.toFixed(2)}{" "}
				{isSelected("mach") && editing() && !isTyping() ? "h/l/i" : ""}
			</text>

			<Show
				when={!isCfdEngine(settings().engine)}
				fallback={<text fg={palette().dim} flexShrink={0}>Ncrit: n/a (CFD)</text>}
			>
				<text flexShrink={0} fg={fieldColor("ncrit")}>
					{isSelected("ncrit") ? ">" : " "} Ncrit:{" "}
					{isSelected("ncrit") && isTyping() ? `[${typedValue()}_]` : String(settings().Ncrit)}{" "}
					{isSelected("ncrit") && editing() && !isTyping() ? "h/l/i" : ""}
				</text>
			</Show>
			</scrollbox>

			<box flexShrink={0} paddingTop={compact() ? 0 : 1}>
			<Show
				when={editing()}
				fallback={
					<text fg={palette().dim}>
						{compact() ? "Enter: edit flow settings" : "[Enter] edit | [v]isc [n]f [x]foil"}
					</text>
				}
			>
				<Show
					when={isTyping()}
					fallback={<text fg={palette().muted}>j/k field | h/l adjust | i type | Esc exit</text>}
				>
					<text fg={palette().primary}>Type value | Enter apply | Esc cancel</text>
				</Show>
			</Show>
			</box>
		</box>
	);
}

// =============================================================================
// Analysis Tab Component
// =============================================================================

const ANALYSIS_PLOT_LABELS: Record<string, string> = {
	"cl-alpha": "CL-α",
	"drag-polar": "drag",
	"cm-alpha": "CM-α",
	"ld-alpha": "L/D",
	"xtr-alpha": "Xtr",
	"cd-breakdown": "CDp",
	"sweep-cl": "CL",
	"sweep-cd": "CD",
	"sweep-ld": "L/D",
	"sweep-cm": "CM",
};

const AIRFOIL_VIEW_SPEC: PlotSpec = { id: "airfoil", title: "airfoil", series: [], opts: {} };

export function AnalysisTab() {
	const dimensions = useTerminalDimensions();
	const palette = () => getPalette();
	const compact = () => dimensions().height < 34;
	const polar = () => state.currentPolar;
	const airfoil = () => state.selectedAirfoil;
	const loading = () => state.loading;
	const settings = () => state.analysisSettings;
	const displaySettings = () => state.polarDisplaySettings;
	const comparisonPolars = () => state.comparisonPolars;

	const [viewMode, setViewMode] = createSignal<"table" | "compare" | "validate">("table");
	const [selectedCompareIdx, setSelectedCompareIdx] = createSignal(0);

	// Switch to the validation dashboard automatically when :validate triggers a run
	let lastSeenValidationTick = validationRequestTick();
	createEffect(() => {
		const tick = validationRequestTick();
		if (tick !== lastSeenValidationTick) {
			lastSeenValidationTick = tick;
			setPlotIdx(0);
			setViewMode("validate");
		}
	});

	// Center view: 0 = data (table/compare), 1.. = polar plots drawn as graphics.
	const [plotIdx, setPlotIdx] = createSignal(0);
	const [analysisLayoutTick, setAnalysisLayoutTick] = createSignal(0);
	const plotViews = createMemo<PlotSpec[]>(() => {
		const p = polar();
		const all = p ? [p, ...comparisonPolars()] : comparisonPolars();
		return all.length ? polarSpecs(all) : [];
	});
	const activePlot = createMemo<PlotSpec | null>(() => {
		const specs = plotViews();
		const i = Math.min(plotIdx(), specs.length);
		return i > 0 ? specs[i - 1]! : null;
	});
	const plotTabs = createMemo(() => [
		"data",
		...plotViews().map((s) => ANALYSIS_PLOT_LABELS[s.id] ?? s.title),
	]);
	const activeTabIdx = createMemo(() => Math.min(plotIdx(), plotViews().length));

	const displayPoints = createMemo(() => getDisplayPoints());

	const polarInfo = createMemo(() => {
		const p = polar();
		if (!p || p.points.length === 0 || cfdPolarFailure(p)) return null;

		const pts = p.points;
		const lastIdx = pts.length - 1;
		const CLmax = Math.max(...pts.map((pt) => pt.CL));
		const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
		const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
		const LDmax = Math.max(...LDs.map((d) => d.ld));
		const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
		const CDmin = Math.min(...pts.map((pt) => pt.CD));

		let alpha0 = 0;
		for (let i = 1; i < pts.length; i++) {
			if (
				(pts[i - 1]!.CL <= 0 && pts[i]!.CL >= 0) ||
				(pts[i - 1]!.CL >= 0 && pts[i]!.CL <= 0)
			) {
				const t = -pts[i - 1]!.CL / (pts[i]!.CL - pts[i - 1]!.CL);
				alpha0 = pts[i - 1]!.alpha + t * (pts[i]!.alpha - pts[i - 1]!.alpha);
				break;
			}
		}

		return {
			firstAlpha: pts[0]!.alpha,
			lastAlpha: pts[lastIdx]!.alpha,
			CLmax,
			CLmaxAlpha: CLmaxPt?.alpha ?? 0,
			LDmax,
			LDmaxAlpha: LDmaxPt?.alpha ?? 0,
			LDmaxCL: LDmaxPt?.CL ?? 0,
			CDmin,
			alpha0,
			pointCount: pts.length,
		};
	});

	const allPolarStats = createMemo(() => {
		const all: Array<{
			polar: typeof polar extends () => infer T ? T : never;
			color: string;
			CLmax: number;
			CLmaxAlpha: number;
			LDmax: number;
			LDmaxAlpha: number;
			CDmin: number;
		}> = [];

		const currentP = polar();
		if (currentP && currentP.points.length > 0 && !cfdPolarFailure(currentP)) {
			const pts = currentP.points;
			const CLmax = Math.max(...pts.map((pt) => pt.CL));
			const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
			const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
			const LDmax = Math.max(...LDs.map((d) => d.ld));
			const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
			const CDmin = Math.min(...pts.map((pt) => pt.CD));

			all.push({
				polar: currentP,
				color: POLAR_COLORS[0]!,
				CLmax,
				CLmaxAlpha: CLmaxPt?.alpha ?? 0,
				LDmax,
				LDmaxAlpha: LDmaxPt?.alpha ?? 0,
				CDmin,
			});
		}

		comparisonPolars().forEach((cp, i) => {
			if (cp.points.length > 0 && !cfdPolarFailure(cp)) {
				const pts = cp.points;
				const CLmax = Math.max(...pts.map((pt) => pt.CL));
				const CLmaxPt = pts.find((pt) => pt.CL === CLmax);
				const LDs = pts.map((pt) => ({ ld: pt.CL / pt.CD, pt }));
				const LDmax = Math.max(...LDs.map((d) => d.ld));
				const LDmaxPt = LDs.find((d) => d.ld === LDmax)?.pt;
				const CDmin = Math.min(...pts.map((pt) => pt.CD));

				all.push({
					polar: cp,
					color: POLAR_COLORS[(i + 1) % POLAR_COLORS.length]!,
					CLmax,
					CLmaxAlpha: CLmaxPt?.alpha ?? 0,
					LDmax,
					LDmaxAlpha: LDmaxPt?.alpha ?? 0,
					CDmin,
				});
			}
		});

		return all;
	});

	const formatPolarRow = (p: {
		alpha: number;
		CL: number;
		CD: number;
		CM: number;
	}) =>
		`${p.alpha.toFixed(1).padStart(6)}  ${p.CL.toFixed(4).padStart(8)}  ${p.CD.toFixed(5).padStart(8)}  ${p.CM.toFixed(4).padStart(8)}  ${(p.CD > 0 ? p.CL / p.CD : 0).toFixed(1).padStart(7)}`;

	useGuardedKeyboard("base", (key) => {
		if (state.activeTab !== "analysis") return;
		if (state.inputMode) return;

		if (key.name === "c" && !key.shift) {
			setViewMode(viewMode() === "compare" ? "table" : "compare");
			return;
		}

		// Shift+V — live NeuralFoil vs XFOIL side-by-side validation view
		if ((key.name === "v" && key.shift) || key.name === "V") {
			setPlotIdx(0);
			if (viewMode() === "validate" && validationReport() && !validationRunning()) {
				void runEngineValidationComparison();
			} else {
				setViewMode("validate");
				if (!validationReport() && !validationRunning() && airfoil()) {
					void runEngineValidationComparison();
				}
			}
			return;
		}

		if (key.sequence === "." || key.sequence === ",") {
			const n = plotViews().length + 1;
			if (n > 1) setPlotIdx((plotIdx() + (key.sequence === "." ? 1 : -1) + n) % n);
			return;
		}

		if ((key.name === "f" && key.shift) || key.name === "F") {
			openFigureStudio();
			return;
		}
		if ((key.name === "d" && key.shift) || key.name === "D") {
			openAlphaDist();
			return;
		}
		if (key.name === "w") {
			const spec = activePlot();
			if (spec) {
				setTimeout(() => {
					try {
						const buf = renderPlotToBuffer(spec.series, {
							width: 960,
							height: 720,
							backgroundColor: palette().bg ?? "#0a0a1a",
							...spec.opts,
						});
						void spawnImageWindow(buf, `${airfoil()?.name ?? "airfoil"}-${spec.id}`);
					} catch {
						/* best-effort */
					}
				}, 0);
			}
			return;
		}
		if (key.name === "s" && key.shift) {
			const spec = activePlot();
			if (spec) {
				setTimeout(() => {
					try {
						const buf = renderPlotToBuffer(spec.series, {
							width: 960,
							height: 720,
							backgroundColor: palette().bg ?? "#0a0a1a",
							...spec.opts,
						});
						void savePlotWithStatus(buf, `${airfoil()?.name ?? "airfoil"}-${spec.id}`);
					} catch {
						/* best-effort */
					}
				}, 0);
			}
			return;
		}

		if (!isPanelEngaged("main")) return;

		switch (key.name) {
			case "t":
				toggleShowAllPoints();
				break;
			case "+":
			case "=":
				if (polar()) {
					addPolarToComparison();
				}
				break;
			case "j":
			case "down":
				if (viewMode() === "compare" && comparisonPolars().length > 0) {
					setSelectedCompareIdx(
						Math.min(selectedCompareIdx() + 1, comparisonPolars().length - 1),
					);
				}
				break;
			case "k":
			case "up":
				if (viewMode() === "compare") {
					setSelectedCompareIdx(Math.max(selectedCompareIdx() - 1, 0));
				}
				break;
			case "-":
			case "backspace":
				if (viewMode() === "compare" && comparisonPolars().length > 0) {
					removePolarFromComparison(selectedCompareIdx());
					setSelectedCompareIdx(
						Math.min(selectedCompareIdx(), Math.max(0, comparisonPolars().length - 2)),
					);
				}
				break;
			case "X":
				if (viewMode() === "compare") {
					clearComparisonPolars();
					setSelectedCompareIdx(0);
				}
				break;
		}
	});

	return {
		browser: <AnalysisSettingsPanel />,
		main: (
			<box padding={1} flexDirection="column" flexGrow={1} height="100%" minHeight={0}>
				{/* Header with view toggle */}
				<box flexDirection="row" justifyContent="space-between" flexShrink={0}>
					<box flexDirection="row" gap={1} flexShrink={1}>
						<text fg={palette().secondary} attributes={TextAttributes.BOLD} truncate>
							{viewMode() === "table"
								? compact()
									? "Polar"
									: "Polar Analysis"
								: viewMode() === "compare"
									? "Comparison"
									: "NF vs XFOIL Validation"}
							{polar() && viewMode() === "table" && !compact() ? ` - ${polar()?.airfoil.name}` : ""}
						</text>
						<Show when={comparisonPolars().length > 0}>
							<text flexShrink={0} fg={palette().warning}>({comparisonPolars().length})</text>
						</Show>
					</box>
					<box flexDirection="row" gap={1} flexShrink={0}>
						<text
							flexShrink={0}
							fg={viewMode() === "validate" ? palette().primary : palette().dim}
							onMouseDown={() => {
								setPlotIdx(0);
								setViewMode("validate");
								if (!validationReport() && !validationRunning() && airfoil()) {
									void runEngineValidationComparison();
								}
							}}
						>
							{dimensions().width < 130 ? "[V]al" : "[V]alidate"}
						</text>
						<text flexShrink={0} fg={palette().dim}>
							{compact()
								? "c:cmp"
								: dimensions().width < 130
									? viewMode() === "table"
										? "[c]mp [+] [z]"
										: viewMode() === "compare"
											? "[c]tbl [-] [X]"
											: "[V]run [c]tbl [.]"
									: viewMode() === "table"
										? "[c]ompare [+]add [z]en"
										: viewMode() === "compare"
											? "[c]table [-]rm [X]clr"
											: "[V]re-run [c]table [.]plots"}
						</text>
					</box>
				</box>
				<box height={1} flexShrink={0} />

				{/* Clickable plot-view tab pills */}
				<Show when={plotViews().length > 0}>
					<box flexDirection="row" gap={1} flexWrap="wrap" flexShrink={0} paddingBottom={1}>
						<For each={plotTabs()}>
							{(tab, i) => (
								<text
									fg={i() === activeTabIdx() ? palette().onAccent : palette().muted}
									bg={i() === activeTabIdx() ? palette().secondary : undefined}
									onMouseDown={() => setPlotIdx(i())}
								>
									{` ${tab} `}
								</text>
							)}
						</For>
					</box>
				</Show>

				<Show when={loading()}>
					<text fg={palette().accent}>Generating polar ({settings().engine})...</text>
				</Show>

				{/* TABLE VIEW */}
				<Show when={!loading() && plotIdx() === 0 && viewMode() === "table"}>
					<Show when={polar() && polar()!.points.length > 0}>
						<text flexShrink={0} fg={palette().muted} truncate>
							Re={polar()?.Re.toExponential(0)} M={polar()?.Mach} Ncrit=
							{polar()?.cfd ? "n/a" : polar()?.Ncrit} | α={polar()?.points[0]?.alpha}°..
							{polar()?.points.at(-1)?.alpha}° | {settings().engine}
						</text>
						<box height={1} flexShrink={0} />

						<Show when={polar()?.cfd}>
							<text fg={palette().warning} flexShrink={0}>
								CFD: {polar()?.convergenceStats?.convergedPoints ?? 0}/{polar()?.cfd?.requestedPoints} converged
							</text>
							<text fg={palette().warning} flexShrink={0}>
								{[...new Set(polar()?.points.map((point) => point.cfd?.support))].join(", ")}
							</text>
						</Show>
						<text flexShrink={0} fg={palette().dim} truncate>
							{compact()
								? `${"α".padStart(4)} ${"CL".padStart(5)} ${"CD".padStart(6)} ${"L/D".padStart(4)}`
								: `${"α".padStart(6)}  ${"CL".padStart(8)}  ${"CD".padStart(8)}  ${"CM".padStart(8)}  ${"L/D".padStart(7)}`}
						</text>
						<text flexShrink={0} fg={palette().border} truncate>
							{compact()
								? "──────────────────────"
								: "─────────────────────────────────────────────"}
						</text>

						<scrollbox
							id="analysis-polar-table-scroll"
							flexGrow={1}
							minHeight={0}
							scrollX={false}
							focusable={false}
							contentOptions={{ flexDirection: "column", paddingRight: 1 }}
							verticalScrollbarOptions={themedScrollbarOptions()}
						>
							<For each={displayPoints()}>
								{(p) => (
									<text flexShrink={0} fg={palette().text} truncate>
										{compact()
											? `${p.alpha.toFixed(0).padStart(4)} ${p.CL.toFixed(2).padStart(5)} ${p.CD.toFixed(4).replace(/^0/, "").padStart(6)} ${(p.CD > 0 ? p.CL / p.CD : 0).toFixed(0).padStart(4)}`
											: formatPolarRow(p)}
									</text>
								)}
							</For>
						</scrollbox>

						<Show
							when={
								displaySettings().maxPoints > 0 &&
								polar() &&
								(polar()?.points.length ?? 0) > displaySettings().maxPoints
							}
						>
							<text flexShrink={0} fg={palette().dim}>
								... {(polar()?.points.length ?? 0) - displaySettings().maxPoints}{" "}
								more (press 't' for all)
							</text>
						</Show>
					</Show>

					<Show when={!polar()}>
						<Show
							when={!compact()}
							fallback={
								<box flexDirection="column" flexShrink={0} paddingBottom={1}>
									<text fg={palette().muted} flexShrink={0}>No polar yet.</text>
									<text fg={palette().muted} flexShrink={0}>
										{airfoil() ? "p: generate polar" : "1: select an airfoil"}
									</text>
									<text fg={palette().muted} flexShrink={0}>Ctrl+S: settings</text>
								</box>
							}
						>
							<text flexShrink={0} fg={palette().muted}>No polar data available</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg={palette().secondary}>Quick start:</text>
							<text flexShrink={0} fg={palette().dim}>  [1] Pick an airfoil   [p] Run polar sweep   [a] Single point   [Ctrl+S] Settings</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg={palette().dim}>Current settings:</text>
							<text flexShrink={0} fg={palette().dim}>- Engine: {settings().engine}</text>
							<text flexShrink={0} fg={palette().dim}>- Re: {settings().Re.toExponential(0)}</text>
							<text flexShrink={0} fg={palette().dim}>
								- Viscous: {settings().viscous ? "Yes" : "No"}
							</text>
							<text flexShrink={0} fg={palette().dim}>
								- Alpha: {settings().alphaMin}deg to {settings().alphaMax}deg (step{" "}
								{settings().alphaStep}deg)
							</text>
						</Show>
					</Show>

					<box
						id="analysis-airfoil-box"
						flexGrow={polar() ? 0 : 1}
						height={polar() ? (compact() ? 5 : 8) : undefined}
						flexShrink={0}
						minHeight={polar() ? 5 : 8}
						border
						borderColor={palette().border}
						onSizeChange={() => setAnalysisLayoutTick((value) => value + 1)}
					/>
				</Show>

				{/* COMPARISON VIEW */}
				<Show when={!loading() && plotIdx() === 0 && viewMode() === "compare"}>
					<Show when={allPolarStats().length > 0}>
						<text fg={palette().secondary}>
							{`Comparing ${allPolarStats().length} polar${allPolarStats().length === 1 ? "" : "s"} — one row per polar, each in its colour`}
						</text>
						<box height={1} />
						<text fg={palette().dim}>
							{"   Airfoil           Re     CL_max  L/D    CL-vs-α curve"}
						</text>
						<text fg={palette().border}>
							{"──────────────────────────────────────────────────────"}
						</text>

						<Show when={polar()}>
							<text fg={POLAR_COLORS[0]}>
								{"●  "}
								{(polar()?.airfoil.name ?? "").padEnd(16).slice(0, 16)}{" "}
								{formatReynolds(polar()?.Re ?? 0).padStart(6)}{" "}
								{(allPolarStats()[0]?.CLmax ?? 0).toFixed(2).padStart(6)}{" "}
								{(allPolarStats()[0]?.LDmax ?? 0).toFixed(0).padStart(4)}{"  "}
								{renderSparkline(
									(polar()?.points ?? []).map((pt) => pt.CL),
									20,
								)}
							</text>
						</Show>

						<For each={comparisonPolars()}>
							{(cp, i) => {
								const isSelected = () => i() === selectedCompareIdx();
								const color = POLAR_COLORS[(i() + 1) % POLAR_COLORS.length];
								const stats = () => allPolarStats()[i() + 1];
								return (
									<text fg={isSelected() ? palette().text : color}>
										{isSelected() ? "▶  " : "●  "}
										{cp.airfoil.name.padEnd(16).slice(0, 16)}{" "}
										{formatReynolds(cp.Re).padStart(6)}{" "}
										{(stats()?.CLmax ?? 0).toFixed(2).padStart(6)}{" "}
										{(stats()?.LDmax ?? 0).toFixed(0).padStart(4)}{"  "}
										{renderSparkline(cp.points.map((pt) => pt.CL), 20)}
									</text>
								);
							}}
						</For>

						<box height={1} />
						<text fg={palette().dim}>
							j/k: select · -: remove · Shift+X: clear · c: back to table
						</text>
					</Show>

					<Show when={allPolarStats().length === 0}>
						<text fg={palette().muted}>No polars to compare</text>
						<box height={2} />
						<text fg={palette().secondary}>To compare polars:</text>
						<text fg={palette().dim}>1. Generate a polar with 'p'</text>
						<text fg={palette().dim}>2. Press '+' to add it to comparison</text>
						<text fg={palette().dim}>3. Select another airfoil, generate, add</text>
						<text fg={palette().dim}>4. Press 'c' to view comparison</text>
					</Show>
				</Show>

				{/* VALIDATION VIEW (NeuralFoil vs XFOIL side-by-side) */}
				<Show when={!loading() && plotIdx() === 0 && viewMode() === "validate"}>
					<Show when={validationRunning()}>
						<text fg={palette().accent}>
							Running NeuralFoil + XFOIL sweeps for {airfoil()?.name ?? "airfoil"}…
						</text>
					</Show>

					<Show when={!validationRunning() && validationNotice()}>
						<text fg={palette().warning} attributes={TextAttributes.BOLD}>
							Validation notice:
						</text>
						<text fg={palette().muted}>{validationNotice()}</text>
						<box height={1} />
						<text fg={palette().dim}>
							Press [V] to retry · [:setup xfoil] to check XFOIL · [c] back to polar table
						</text>
					</Show>

					<Show when={!validationRunning() && validationReport()}>
						{(() => {
							const rep = validationReport()!;
							const verdictColor =
								rep.verdict === "excellent" || rep.verdict === "good"
									? palette().success
									: rep.verdict === "caution"
										? palette().warning
										: palette().error;
							return (
								<box flexDirection="column" flexGrow={1}>
									<box flexDirection="row" gap={2}>
										<text fg={verdictColor} attributes={TextAttributes.BOLD}>
											● {rep.verdict.toUpperCase()}
										</text>
										<text fg={palette().muted}>
											{rep.airfoilName} · Re={formatReynolds(rep.Re)} · M={rep.Mach.toFixed(2)} · {rep.matchedPoints}/{rep.nfPoints} α matched
										</text>
									</box>
									<box height={1} />
									<text fg={palette().text}>
										RMSE CL: {rep.rmseCL.toFixed(4)} (max {rep.maxAbsDeltaCL.toFixed(4)}) · Mean |ΔCD|: {rep.meanAbsDragCounts.toFixed(1)} cts (max {rep.maxAbsDragCounts.toFixed(1)} cts)
									</text>
									<text fg={palette().muted}>
										ΔCL_max: {rep.deltaCLmax !== null ? `${rep.deltaCLmax >= 0 ? "+" : ""}${rep.deltaCLmax.toFixed(3)}` : "n/a"} · ΔCD_min: {rep.deltaCDminCounts !== null ? `${rep.deltaCDminCounts >= 0 ? "+" : ""}${rep.deltaCDminCounts.toFixed(1)} cts` : "n/a"} · ΔL/D_max: {rep.deltaLDmax !== null ? `${rep.deltaLDmax >= 0 ? "+" : ""}${rep.deltaLDmax.toFixed(1)}` : "n/a"}
										{rep.meanConfidence !== null ? ` · NF conf: ${(rep.meanConfidence * 100).toFixed(0)}%` : ""}
									</text>
									<box height={1} />
									<text fg={palette().dim}>
										{"    α   CL(NF)   CL(XF)     ΔCL   CD(NF)   CD(XF)   Δcts   Conf"}
									</text>
									<text fg={palette().border}>
										{"────────────────────────────────────────────────────────────────"}
									</text>
									<For each={rep.points.slice(0, compact() ? 10 : 18)}>
										{(pt) => {
											const absCts = Math.abs(pt.deltaDragCounts);
											const rowFg =
												Math.abs(pt.deltaCL) <= 0.04 && absCts <= 15
													? palette().text
													: absCts <= 35
														? palette().warning
														: palette().error;
											const confStr =
												pt.confidence !== undefined
													? `${(pt.confidence * 100).toFixed(0)}%`.padStart(5)
													: "  n/a";
											return (
												<text fg={rowFg}>
													{`${pt.alpha.toFixed(1).padStart(5)}  ${pt.nfCL.toFixed(3).padStart(7)}  ${pt.xfCL.toFixed(3).padStart(7)}  ${(pt.deltaCL >= 0 ? "+" : "") + pt.deltaCL.toFixed(3).padStart(6)}  ${pt.nfCD.toFixed(5).padStart(7)}  ${pt.xfCD.toFixed(5).padStart(7)}  ${((pt.deltaDragCounts >= 0 ? "+" : "") + pt.deltaDragCounts.toFixed(1)).padStart(6)}  ${confStr}`}
												</text>
											);
										}}
									</For>
									<Show when={rep.points.length > (compact() ? 10 : 18)}>
										<text fg={palette().dim}>
											... {rep.points.length - (compact() ? 10 : 18)} more points (press . to inspect overlaid plots or :report to export all)
										</text>
									</Show>
								</box>
							);
						})()}
					</Show>

					<Show when={!validationRunning() && !validationReport() && !validationNotice()}>
						<text fg={palette().muted}>NeuralFoil vs. XFOIL Cross-Validation</text>
						<box height={1} />
						<text fg={palette().dim}>
							Runs both solvers at identical Re, Mach, Ncrit &amp; α range, overlays curves on all polar plots, and reports ΔCL / ΔCD (drag counts) / NF confidence.
						</text>
						<box height={1} />
						<text fg={palette().secondary}>
							Press [V] (Shift+V) or run :validate to start
						</text>
					</Show>
				</Show>

				{/* PLOT VIEW (center) */}
				<Show when={!loading() && plotIdx() > 0}>
					<box
						id="analysis-plot-box"
						flexGrow={1}
						minHeight={10}
						border
						borderColor={palette().border}
						title={activePlot()?.title ?? ""}
						titleAlignment="left"
						onSizeChange={() => setAnalysisLayoutTick((v) => v + 1)}
					/>
				</Show>
				<KittyPlotImage
					spec={activePlot}
					boxId="analysis-plot-box"
					imageId={4343}
					active={() => state.activeTab === "analysis" && plotIdx() > 0}
					layoutTick={analysisLayoutTick}
					airfoil={() => airfoil()?.coordinates}
				/>
				<KittyPlotImage
					spec={() =>
						plotIdx() === 0 && viewMode() === "table" && airfoil()
							? AIRFOIL_VIEW_SPEC
							: null
					}
					boxId="analysis-airfoil-box"
					imageId={4344}
					active={() =>
						state.activeTab === "analysis" &&
						plotIdx() === 0 &&
						viewMode() === "table" &&
						!!airfoil()
					}
					layoutTick={analysisLayoutTick}
					airfoil={() => airfoil()?.coordinates}
				/>
			</box>
		),
		results: (
			<box padding={1} flexDirection="column" height="100%">
				<text flexShrink={0} fg={palette().secondary} attributes={TextAttributes.BOLD}>
					{viewMode() === "table"
						? "Characteristics"
						: viewMode() === "compare"
							? "Legend"
							: "Validation Summary"}
				</text>
				<box height={1} flexShrink={0} />

				<scrollbox
					flexGrow={1}
					minHeight={0}
					scrollX={false}
					focusable={false}
					contentOptions={{ flexDirection: "column", paddingRight: 1 }}
					verticalScrollbarOptions={themedScrollbarOptions()}
				>
				<Show when={viewMode() === "validate"}>
					<Show
						when={validationReport()}
						fallback={
							<box flexDirection="column" flexShrink={0}>
								<text fg={palette().muted}>No validation run yet</text>
								<box height={1} />
								<text fg={palette().dim}>[V] Run NF vs XFOIL</text>
								<text fg={palette().dim}>[:validate] Command</text>
							</box>
						}
					>
						{(() => {
							const rep = validationReport()!;
							return (
								<box flexDirection="column" flexShrink={0}>
									<text fg={palette().primary} attributes={TextAttributes.BOLD}>
										Verdict: {rep.verdict.toUpperCase()}
									</text>
									<box height={1} />
									<text fg={palette().text}>Matched: {rep.matchedPoints}/{rep.nfPoints} pts</text>
									<text fg={palette().muted}>Coverage: {rep.xfoilCoveragePct.toFixed(0)}%</text>
									<box height={1} />
									<text fg={palette().text}>RMSE CL: {rep.rmseCL.toFixed(4)}</text>
									<text fg={palette().text}>Mean |ΔCD|: {rep.meanAbsDragCounts.toFixed(1)} cts</text>
									<text fg={palette().text}>RMSE CM: {rep.rmseCM.toFixed(4)}</text>
									<text fg={palette().muted}>Mean |ΔL/D|: {rep.meanAbsDeltaLD.toFixed(1)}</text>
									<Show when={rep.meanConfidence !== null}>
										<box height={1} />
										<text fg={palette().secondary}>
											NF Conf: {(rep.meanConfidence! * 100).toFixed(0)}% (min {(rep.minConfidence! * 100).toFixed(0)}%)
										</text>
									</Show>
									<box height={1} />
									<text fg={palette().dim}>[.] Overlay plots</text>
									<text fg={palette().dim}>[V] Re-run check</text>
									<text fg={palette().dim}>[:report] Export HTML</text>
								</box>
							);
						})()}
					</Show>
				</Show>

				<Show when={viewMode() === "table"}>
					<Show when={polarInfo()}>
						<text flexShrink={0} fg={palette().text}>CL_max: {polarInfo()?.CLmax.toFixed(3)}</text>
						<text flexShrink={0} fg={palette().muted}>
							{" "}
							at alpha = {polarInfo()?.CLmaxAlpha.toFixed(1)}deg
						</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().text}>L/D_max: {polarInfo()?.LDmax.toFixed(1)}</text>
						<text flexShrink={0} fg={palette().muted}>
							{" "}
							at alpha = {polarInfo()?.LDmaxAlpha.toFixed(1)}deg
						</text>
						<text flexShrink={0} fg={palette().muted}> CL = {polarInfo()?.LDmaxCL.toFixed(3)}</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().text}>CD_min: {polarInfo()?.CDmin.toFixed(5)}</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().text}>alpha_0: {polarInfo()?.alpha0.toFixed(2)}deg</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().dim}>Source: {analysisSourceLabel(polar()?.source)}</text>
						<text flexShrink={0} fg={palette().dim}>Points: {polarInfo()?.pointCount}</text>

						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().dim}>[e] Export polar</text>
						<text flexShrink={0} fg={palette().dim}>[+] Add to comparison</text>
						<text flexShrink={0} fg={palette().dim}>[z] Zen maximize</text>
					</Show>

					<Show when={polar()?.cfd && !polarInfo()}>
						<text fg={palette().warning} flexShrink={0}>CFD diagnostic</text>
						<text fg={palette().muted} flexShrink={0}>Performance unavailable until the sweep converges.</text>
						<text fg={palette().muted} flexShrink={0}>{polar()?.points.length} raw points retained.</text>
					</Show>
					<Show when={!polarInfo() && !polar()?.cfd && airfoil()}>
						<text flexShrink={0} fg={palette().muted}>Press [p] to generate</text>
						<text flexShrink={0} fg={palette().muted}>polar for {airfoil()?.name}</text>
						<box height={1} flexShrink={0} />
						<text flexShrink={0} fg={palette().dim}>[a] quick point  [Ctrl+S] settings</text>
					</Show>

					<Show when={!polarInfo() && !airfoil()}>
						<text flexShrink={0} fg={palette().dim}>Select an airfoil in [1] Airfoils</text>
					</Show>
				</Show>

				<Show when={viewMode() === "compare"}>
					<Show when={polar()}>
						<text flexShrink={0} fg={POLAR_COLORS[0]} attributes={TextAttributes.BOLD}>
							* {polar()?.airfoil.name}
						</text>
						<text flexShrink={0} fg={palette().dim}>  (current)</text>
					</Show>

					<For each={comparisonPolars()}>
						{(cp, i) => (
							<box flexDirection="column" flexShrink={0}>
								<text fg={POLAR_COLORS[(i() + 1) % POLAR_COLORS.length]}>
									* {cp.airfoil.name}
								</text>
								<text fg={palette().dim}>
									{"  "}Re={formatReynolds(cp.Re)}
								</text>
							</box>
						)}
					</For>

					<box height={1} flexShrink={0} />
					<Show when={allPolarStats().length >= 2}>
						<text flexShrink={0} fg={palette().dim}>Δ Best vs Current:</text>
						{(() => {
							const stats = allPolarStats();
							if (stats.length < 2) return null;
							const current = stats[0]!;
							const bestLDmax = Math.max(...stats.map((s) => s.LDmax));
							const bestCLmax = Math.max(...stats.map((s) => s.CLmax));
							const bestCDmin = Math.min(...stats.map((s) => s.CDmin));
							const deltaLD = ((bestLDmax - current.LDmax) / current.LDmax) * 100;
							const deltaCL = ((bestCLmax - current.CLmax) / current.CLmax) * 100;
							const deltaCD = ((bestCDmin - current.CDmin) / current.CDmin) * 100;
							return (
								<>
									<text flexShrink={0} fg={deltaLD > 0 ? palette().success : deltaLD < 0 ? palette().error : palette().muted}>
										L/D: {deltaLD >= 0 ? "+" : ""}{deltaLD.toFixed(1)}%
									</text>
									<text flexShrink={0} fg={deltaCL > 0 ? palette().success : deltaCL < 0 ? palette().error : palette().muted}>
										CL: {deltaCL >= 0 ? "+" : ""}{deltaCL.toFixed(1)}%
									</text>
									<text flexShrink={0} fg={deltaCD < 0 ? palette().success : deltaCD > 0 ? palette().error : palette().muted}>
										CD: {deltaCD >= 0 ? "+" : ""}{deltaCD.toFixed(1)}%
									</text>
								</>
							);
						})()}
					</Show>

					<box height={1} flexShrink={0} />
					<text flexShrink={0} fg={palette().dim}>[Shift+P] XFOIL</text>
					<text flexShrink={0} fg={palette().dim}>polar plots</text>
				</Show>
				</scrollbox>
			</box>
		),
	};
}
