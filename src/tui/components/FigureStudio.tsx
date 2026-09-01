/**
 * Figure Studio — style the polar figures with the keyboard and WATCH the
 * board update live in the terminal, then export exactly what you see.
 *
 * Open with Shift+F on the Analysis tab (or :figures). Left: a j/k · h/l
 * settings menu (color, markers, grid, dpi, size, per-panel labels/limits —
 * text fields open an inline input on Enter). Right: the 2×2 figure board
 * rendered through KittyPlotImage with the full responsive contract
 * (layoutTick + measured box + paintOverOverlay). e exports png + py with
 * the current styling; r resets; Esc closes.
 */

import { TextAttributes } from "@opentui/core";
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	closeFigureStudio,
	setFigureSettings,
	setPanelStyle,
	setStatusMessage,
	state,
} from "../stores/appStore";
import {
	DEFAULT_FIGURE_SETTINGS,
	FIGURE_COLORS,
	FIGURE_DPIS,
	FIGURE_SIZES,
	mergeFigureSettings,
} from "../../visualization/figure-settings";
import { figureExportSession, type PolarFigureExportIO } from "../../visualization/figure-export";
import { renderFigureBoard } from "../../visualization/figure-board";
import { KittyPlotImage } from "./KittyPlotImage";
import { bumpLayoutEpoch } from "../stores/appStore";

// Alpha polars and Re/Mach sweeps use DIFFERENT panel ids (the sweep board plots vs the
// swept variable) — the studio must edit whichever set the export will read, or its
// styling silently no-ops on sweep figures.
const ALPHA_PANEL_IDS = ["cl-alpha", "drag-polar", "cm-alpha", "ld-alpha"] as const;
// Order MUST match the 2×2 board (sweepSpecs in plot-adapters: cl, cd, L/D, CM) —
// the cycle labels the panel you're styling, and cm/ld were swapped here, so
// selecting the 3rd panel said "CM" while the board's 3rd cell is L/D.
const SWEEP_PANEL_IDS = ["sweep-cl", "sweep-cd", "sweep-ld", "sweep-cm"] as const;
const PANEL_LABELS: Record<string, string> = {
	"cl-alpha": "Lift curve",
	"drag-polar": "Drag polar",
	"cm-alpha": "Pitching moment",
	"ld-alpha": "L/D",
	"sweep-cl": "CL vs sweep",
	"sweep-cd": "CD vs sweep",
	"sweep-cm": "CM vs sweep",
	"sweep-ld": "L/D vs sweep",
};

type FieldKind = "cycle" | "toggle" | "text" | "range" | "action";
interface Field {
	id: string;
	label: string;
	kind: FieldKind;
	value: () => string;
	adjust?: (dir: 1 | -1) => void;
	/** For text fields: current raw value + setter. */
	text?: { get: () => string; set: (v: string) => void };
}

export function FigureStudio() {
	const [sel, setSel] = createSignal(0);
	const [panelIdx, setPanelIdx] = createSignal(0);
	const [editing, setEditing] = createSignal(false);
	const [editValue, setEditValue] = createSignal("");
	const [layoutTick, setLayoutTick] = createSignal(0);

	const fs = () => state.figureSettings;
	const isSweep = () => {
		const sv = state.currentPolar?.sweepVar;
		return sv === "re" || sv === "mach";
	};
	const panelIds = () => (isSweep() ? SWEEP_PANEL_IDS : ALPHA_PANEL_IDS);
	const panelId = () => panelIds()[panelIdx()] ?? panelIds()[0];
	const panel = () => fs().panels[panelId()] ?? {};

	// Data extents for sensible xlim/ylim stepping when a limit starts as auto.
	const extents = createMemo(() => {
		const p = state.currentPolar;
		if (!p || p.points.length === 0) return null;
		const cl = p.points.map((q) => q.CL);
		const cd = p.points.map((q) => q.CD);
		const cm = p.points.map((q) => q.CM);
		const ld = p.points.map((q) => (q.CD !== 0 ? q.CL / q.CD : 0));
		const mm = (xs: number[]): [number, number] => [Math.min(...xs), Math.max(...xs)];
		if (isSweep()) {
			const xv = p.points.map((q) =>
				p.sweepVar === "re" ? (q.Re ?? p.Re) / 1e6 : (q.Mach ?? p.Mach),
			);
			return {
				"sweep-cl": { x: mm(xv), y: mm(cl) },
				"sweep-cd": { x: mm(xv), y: mm(cd) },
				"sweep-cm": { x: mm(xv), y: mm(cm) },
				"sweep-ld": { x: mm(xv), y: mm(ld) },
			} as Record<string, { x: [number, number]; y: [number, number] }>;
		}
		const a = p.points.map((q) => q.alpha);
		return {
			"cl-alpha": { x: mm(a), y: mm(cl) },
			"drag-polar": { x: mm(cd), y: mm(cl) },
			"cm-alpha": { x: mm(a), y: mm(cm) },
			"ld-alpha": { x: mm(a), y: mm(ld) },
		} as Record<string, { x: [number, number]; y: [number, number] }>;
	});

	const adjustLim = (axis: "xlim" | "ylim", which: 0 | 1, dir: 1 | -1) => {
		const ext = extents()?.[panelId()];
		if (!ext) return;
		const base = panel()[axis] ?? (axis === "xlim" ? ext.x : ext.y);
		const span = Math.max(1e-6, base[1] - base[0]);
		const next: [number, number] = [...base] as [number, number];
		next[which] += dir * span * 0.05;
		if (next[0] < next[1]) setPanelStyle(panelId(), { [axis]: next });
	};

	const fmtLim = (axis: "xlim" | "ylim") => {
		const v = panel()[axis];
		return v ? `${v[0].toPrecision(3)} … ${v[1].toPrecision(3)}` : "auto";
	};

	const fields = (): Field[] => [
		{
			id: "color",
			label: "line color",
			kind: "cycle",
			value: () => fs().color,
			adjust: (d) => {
				const i = FIGURE_COLORS.indexOf(fs().color as (typeof FIGURE_COLORS)[number]);
				const n = FIGURE_COLORS.length;
				setFigureSettings({ color: FIGURE_COLORS[(i + d + n) % n] });
			},
		},
		{
			id: "markers",
			label: "markers",
			kind: "toggle",
			value: () => (fs().markers ? "on" : "off"),
			adjust: () => setFigureSettings({ markers: !fs().markers }),
		},
		{
			id: "grid",
			label: "grid",
			kind: "toggle",
			value: () => (fs().grid ? "on" : "off"),
			adjust: () => setFigureSettings({ grid: !fs().grid }),
		},
		{
			id: "dpi",
			label: "export dpi",
			kind: "cycle",
			value: () => String(fs().dpi),
			adjust: (d) => {
				const i = FIGURE_DPIS.indexOf(fs().dpi as (typeof FIGURE_DPIS)[number]);
				const n = FIGURE_DPIS.length;
				setFigureSettings({ dpi: FIGURE_DPIS[(Math.max(0, i) + d + n) % n] });
			},
		},
		{
			id: "size",
			label: "figure size",
			kind: "cycle",
			value: () => `${fs().width}×${fs().height} in`,
			adjust: (d) => {
				const i = FIGURE_SIZES.findIndex(([w, h]) => w === fs().width && h === fs().height);
				const n = FIGURE_SIZES.length;
				const [w, h] = FIGURE_SIZES[(Math.max(0, i) + d + n) % n];
				setFigureSettings({ width: w, height: h });
			},
		},
		{
			id: "suptitle",
			label: "suptitle",
			kind: "text",
			value: () => fs().suptitle,
			text: { get: () => fs().suptitle, set: (v) => setFigureSettings({ suptitle: v }) },
		},
		{
			id: "panel",
			label: "─ style panel",
			kind: "cycle",
			value: () => PANEL_LABELS[panelId()],
			adjust: (d) => setPanelIdx((i) => (i + d + panelIds().length) % panelIds().length),
		},
		{
			id: "title",
			label: "  title",
			kind: "text",
			value: () => panel().title ?? "(default)",
			text: {
				get: () => panel().title ?? "",
				set: (v) => setPanelStyle(panelId(), { title: v || undefined }),
			},
		},
		{
			id: "xlabel",
			label: "  x label",
			kind: "text",
			value: () => panel().xlabel ?? "(default)",
			text: {
				get: () => panel().xlabel ?? "",
				set: (v) => setPanelStyle(panelId(), { xlabel: v || undefined }),
			},
		},
		{
			id: "ylabel",
			label: "  y label",
			kind: "text",
			value: () => panel().ylabel ?? "(default)",
			text: {
				get: () => panel().ylabel ?? "",
				set: (v) => setPanelStyle(panelId(), { ylabel: v || undefined }),
			},
		},
		{
			id: "xmin",
			label: "  x min",
			kind: "range",
			value: () => fmtLim("xlim"),
			adjust: (d) => adjustLim("xlim", 0, d),
		},
		{
			id: "xmax",
			label: "  x max",
			kind: "range",
			value: () => fmtLim("xlim"),
			adjust: (d) => adjustLim("xlim", 1, d),
		},
		{
			id: "ymin",
			label: "  y min",
			kind: "range",
			value: () => fmtLim("ylim"),
			adjust: (d) => adjustLim("ylim", 0, d),
		},
		{
			id: "ymax",
			label: "  y max",
			kind: "range",
			value: () => fmtLim("ylim"),
			adjust: (d) => adjustLim("ylim", 1, d),
		},
		{
			id: "auto",
			label: "  limits → auto",
			kind: "action",
			value: () => "",
			adjust: () => setPanelStyle(panelId(), { xlim: undefined, ylim: undefined }),
		},
	];

	const doExport = () => {
		const p = state.currentPolar;
		if (!p) return;
		const io: PolarFigureExportIO = {
			async exportAll(polar, settings) {
				const { getExportDir, ensureDir } = await import("../../core/paths");
				const { defaultExportBaseName, writePolarFigures } = await import(
					"../../visualization/figure-export"
				);
				const { polarToMatplotlibScript } = await import("../../visualization/dataset-export");
				const { join } = await import("node:path");
				const dir = getExportDir();
				ensureDir(dir);
				const base = defaultExportBaseName(polar.airfoil.name, polar.Re);
				const written = await writePolarFigures(polar, base, dir, "png", settings);
				const py = join(dir, `${base}_figures.py`);
				await Bun.write(py, polarToMatplotlibScript(polar, settings));
				return { pngCount: written.length, scriptPath: py };
			},
		};
		if (!figureExportSession.start(p, fs(), io, setStatusMessage)) {
			setStatusMessage("Export already in progress");
		}
	};

	useGuardedKeyboard("figure-studio", (key) => {
		if (editing()) {
			if (key.name === "escape") setEditing(false);
			if (key.name === "return") {
				fields()[sel()].text?.set(editValue().trim());
				setEditing(false);
			}
			return; // the <input> handles typing
		}
		if (key.name === "escape" || key.name === "q") {
			closeFigureStudio();
			bumpLayoutEpoch();
			return;
		}
		if (key.name === "j" || key.name === "down") setSel((i) => Math.min(fields().length - 1, i + 1));
		else if (key.name === "k" || key.name === "up") setSel((i) => Math.max(0, i - 1));
		else if (key.name === "h" || key.name === "left") fields()[sel()].adjust?.(-1);
		else if (key.name === "l" || key.name === "right") fields()[sel()].adjust?.(1);
		else if (key.name === "return") {
			const f = fields()[sel()];
			if (f.kind === "text" && f.text) {
				setEditValue(f.text.get());
				setEditing(true);
			} else f.adjust?.(1);
		} else if (key.name === "e") doExport();
		else if (key.name === "r") {
			setFigureSettings(mergeFigureSettings(DEFAULT_FIGURE_SETTINGS));
			setStatusMessage("Figure styling reset to defaults");
		}
	});

	// Closing the overlay marks any in-flight export stale: its late completion
	// must not publish into the next session (or clobber a newer retry's status).
	onCleanup(() => figureExportSession.close());

	return (
		<Show when={state.figureStudioOpen}>
			<box
				position="absolute"
				top={1}
				left={1}
				right={1}
				bottom={1}
				zIndex={210}
				border
				borderColor="#00aaff"
				backgroundColor="#0a0a1a"
				flexDirection="row"
			>
				{/* settings menu */}
				<box width={34} flexDirection="column" padding={1} flexShrink={0}>
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
						Figure Studio
					</text>
					<text fg="#556">j/k pick · h/l adjust · Enter edit</text>
					<text fg="#556">e export png+py · r reset · Esc</text>
					<box height={1} />
					<For each={fields()}>
						{(f, i) => (
							<box flexDirection="row">
								<text fg={i() === sel() ? "#00ff88" : "#8a94a4"} truncate>
									{i() === sel() ? "› " : "  "}
									{f.label.padEnd(14)}
								</text>
								<text fg={i() === sel() ? "#ffffff" : "#667"} truncate>
									{f.value()}
								</text>
							</box>
						)}
					</For>
					<Show when={editing()}>
						<box height={1} />
						<box border borderColor="#00ff88" height={3}>
							<input
								focused
								value={editValue()}
								onInput={setEditValue}
								cursorColor="#00ff88"
							/>
						</box>
						<text fg="#556">Enter apply · Esc cancel</text>
					</Show>
					<box flexGrow={1} />
					<Show when={!state.currentPolar}>
						<text fg="#ffaa00">No polar yet — press p first.</text>
					</Show>
				</box>

				{/* live board preview — full responsive contract */}
				<box
					id="figure-studio-preview"
					flexGrow={1}
					border={["left"]}
					borderColor="#223"
					onSizeChange={() => setLayoutTick((v) => v + 1)}
				>
					<KittyPlotImage
						spec={() => null}
						boxId="figure-studio-preview"
						imageId={78}
						active={() => state.figureStudioOpen && !!state.currentPolar}
						layoutTick={layoutTick}
						paintOverOverlay
						renderBuffer={(w, h) => {
							const p = state.currentPolar;
							if (!p) return { data: new Uint8ClampedArray(4), width: 1, height: 1 };
							return renderFigureBoard(p, w, h, fs());
						}}
					/>
				</box>
			</box>
		</Show>
	);
}
