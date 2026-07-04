/**
 * Figure styling settings — one source of truth for how exported/displayed
 * figures look (matplotlib script, png/svg figures, the Shift+F board).
 *
 * Resolution order: DEFAULT_FIGURE_SETTINGS < config.toml [figures] <
 * session (live edits from the Ctrl+s Figures section / :figset). Pure
 * merge + application logic, unit-tested.
 */

import type { PlotSpec } from "./plot-adapters";

export interface PanelStyle {
	/** Panel heading override. */
	title?: string;
	xlabel?: string;
	ylabel?: string;
	/** Axis limits; omit for auto. */
	xlim?: [number, number];
	ylim?: [number, number];
	/** Log-scale flags (matplotlib script only — the raster renderer is linear). */
	logx?: boolean;
	logy?: boolean;
}

export interface FigureSettings {
	/** PNG dpi for the matplotlib script. */
	dpi: number;
	/** Figure size in inches (matplotlib) — also scales the raster export. */
	width: number;
	height: number;
	/** Series color (hex) used by script + raster figures. */
	color: string;
	/** Draw point markers. */
	markers: boolean;
	/** Major/minor grid. */
	grid: boolean;
	/** Suptitle template: {name} {re} {source} {points} placeholders. */
	suptitle: string;
	/** Per-panel overrides keyed by figure id (lift, drag-polar, cm, ld). */
	panels: Record<string, PanelStyle>;
}

export const DEFAULT_FIGURE_SETTINGS: FigureSettings = {
	dpi: 200,
	width: 11,
	height: 8,
	color: "#1f77b4",
	markers: true,
	grid: true,
	suptitle: "{name} — Re {re} ({source})",
	panels: {},
};

export const FIGURE_COLORS = [
	"#1f77b4",
	"#00d0ff",
	"#22dd77",
	"#ff8800",
	"#cc66ff",
	"#e45756",
] as const;

export const FIGURE_DPIS = [100, 150, 200, 300] as const;
export const FIGURE_SIZES: ReadonlyArray<[number, number]> = [
	[9, 6.5],
	[11, 8],
	[12, 8.5],
	[14, 10],
];

/** Deep-merge partial settings over a base (panels merge per-key). Pure. */
export function mergeFigureSettings(
	base: FigureSettings,
	over?: Partial<FigureSettings>,
): FigureSettings {
	if (!over) return { ...base, panels: { ...base.panels } };
	const panels: Record<string, PanelStyle> = { ...base.panels };
	for (const [k, v] of Object.entries(over.panels ?? {})) panels[k] = { ...panels[k], ...v };
	return { ...base, ...over, panels };
}

/** Fill the suptitle template. Pure. */
export function formatSuptitle(
	template: string,
	info: { name: string; re: number; source: string; points: number },
): string {
	return template
		.replaceAll("{name}", info.name)
		.replaceAll("{re}", info.re.toExponential(1))
		.replaceAll("{source}", info.source)
		.replaceAll("{points}", String(info.points));
}

/** Apply per-panel overrides to a PlotSpec (raster/svg figure path). */
export function applyPanelStyle(spec: PlotSpec, settings: FigureSettings): PlotSpec {
	const p = settings.panels[spec.id];
	if (!p) return spec;
	return {
		...spec,
		title: p.title ?? spec.title,
		opts: {
			...spec.opts,
			xTitle: p.xlabel ?? spec.opts.xTitle,
			yTitle: p.ylabel ?? spec.opts.yTitle,
			...(p.xlim ? { xRange: p.xlim } : {}),
			...(p.ylim ? { yRange: p.ylim } : {}),
		},
	};
}

/** The matplotlib fragments for one panel's style. Pure. */
export function panelScriptLines(axVar: string, id: string, settings: FigureSettings): string[] {
	const p = settings.panels[id];
	const out: string[] = [];
	if (!p) return out;
	if (p.title) out.push(`${axVar}.set_title(${JSON.stringify(p.title)})`);
	if (p.xlabel) out.push(`${axVar}.set_xlabel(${JSON.stringify(p.xlabel)})`);
	if (p.ylabel) out.push(`${axVar}.set_ylabel(${JSON.stringify(p.ylabel)})`);
	if (p.xlim) out.push(`${axVar}.set_xlim(${p.xlim[0]}, ${p.xlim[1]})`);
	if (p.ylim) out.push(`${axVar}.set_ylim(${p.ylim[0]}, ${p.ylim[1]})`);
	if (p.logx) out.push(`${axVar}.set_xscale("log")`);
	if (p.logy) out.push(`${axVar}.set_yscale("log")`);
	return out;
}
