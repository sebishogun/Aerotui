// Figure export: turn the Analysis-tab polar plots into files on disk. PNG goes
// through the same renderPlotToBuffer → encodePng path the "save plot" feature
// already uses (pure TS, no external `magick` dependency), and SVG is rendered
// here as a self-contained vector chart from the very same PlotSeries. The
// spec-selection, filename and SVG helpers are pure so they can be unit-tested
// without touching the disk.
import { join } from "node:path";
import type { Polar } from "../core/types";
import {
	type KittyPlotOptions,
	type PlotSeries,
	renderPlotToBuffer,
} from "./kitty-airfoil-renderer";
import { encodePng } from "./png-encoder";
import { type PlotSpec, polarSpecs, reLabel } from "./plot-adapters";
import {
	type FigureSettings,
	DEFAULT_FIGURE_SETTINGS,
	applyPanelStyle,
} from "./figure-settings";

/** Figure file format the overlay can write. */
export type FigureFormat = "png" | "svg";

/**
 * The four headline polar figures, in display order — the same set the Analysis
 * tab shows first (CL-α, drag polar, CM-α, L/D). `polarSpecs` also yields Xtr and
 * (for XFOIL) a drag breakdown; we deliberately export only these four.
 */
export const POLAR_FIGURE_IDS = [
	"cl-alpha",
	"drag-polar",
	"cm-alpha",
	"ld-alpha",
	// Re/Mach-sweep polars use these ids (plotted vs the swept variable). Without
	// them the Figure board + `:export` produced NOTHING for a sweep (empty specs).
	"sweep-cl",
	"sweep-cd",
	"sweep-ld",
	"sweep-cm",
] as const;

/** Pick the four headline polar plot specs for a polar, in a stable order. */
export function polarFigureSpecs(polar: Polar): PlotSpec[] {
	const byId = new Map(polarSpecs([polar]).map((s) => [s.id, s]));
	return POLAR_FIGURE_IDS.map((id) => byId.get(id)).filter(
		(s): s is PlotSpec => s !== undefined,
	);
}

// ---------------------------------------------------------------------------
// Filenames
// ---------------------------------------------------------------------------

/** Make a string safe to use as a filename stem on every OS. */
export function sanitizeFilename(name: string): string {
	return (
		name
			.trim()
			.replace(/[^a-zA-Z0-9._-]+/g, "_")
			.replace(/_+/g, "_")
			.replace(/^[_.]+|[_.]+$/g, "") || "export"
	);
}

/** Default export base name: sanitized "<airfoil>_Re<re>" (e.g. NACA_2412_Re1M). */
export function defaultExportBaseName(airfoilName: string, re: number): string {
	return sanitizeFilename(`${airfoilName}_Re${reLabel(re)}`);
}

// ---------------------------------------------------------------------------
// SVG renderer — a minimal but real vector chart from the shared PlotSeries.
// ---------------------------------------------------------------------------

function esc(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** Drop the kitty renderer's subscript markers so "C_L" reads as "CL" in SVG. */
function labelText(s: string): string {
	return esc(s.replace(/_/g, ""));
}

/** "Nice" axis ticks (~5) covering [lo, hi] at a round step. */
function axisTicks(lo: number, hi: number, maxTicks = 5): number[] {
	if (!(hi > lo)) return [lo];
	const nice = (range: number, round: boolean): number => {
		const exp = Math.floor(Math.log10(range));
		const f = range / 10 ** exp;
		const nf = round
			? f < 1.5
				? 1
				: f < 3
					? 2
					: f < 7
						? 5
						: 10
			: f <= 1
				? 1
				: f <= 2
					? 2
					: f <= 5
						? 5
						: 10;
		return nf * 10 ** exp;
	};
	const step = nice(nice(hi - lo, false) / (maxTicks - 1), true);
	const ticks: number[] = [];
	for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) {
		ticks.push(Math.abs(v) < step * 1e-6 ? 0 : v);
	}
	return ticks.length ? ticks : [lo];
}

/** Format a tick to the precision implied by the span. */
function fmtTick(v: number, span: number): string {
	const prec = span >= 10 ? 0 : span >= 1 ? 1 : span >= 0.1 ? 2 : 3;
	return v.toFixed(prec);
}

/**
 * Render plot series to a standalone SVG string — axes, gridlines, optional
 * zero lines, one polyline per series (broken at non-finite points), a legend
 * and axis titles. Pure: same inputs always give the same markup.
 */
export function renderPlotToSvg(
	series: PlotSeries[],
	opts: KittyPlotOptions = {},
): string {
	const width = opts.width ?? 900;
	const height = opts.height ?? 680;
	const bg = opts.backgroundColor ?? "#0a0a1a";
	const ml = opts.yTitle ? 70 : 52;
	const mr = 28;
	const mt = 34;
	const mb = opts.xTitle ? 60 : 42;
	const plotW = width - ml - mr;
	const plotH = height - mt - mb;

	// Data bounds (finite points only), then honour explicit ranges + pad.
	let xMin = Number.POSITIVE_INFINITY;
	let xMax = Number.NEGATIVE_INFINITY;
	let yMin = Number.POSITIVE_INFINITY;
	let yMax = Number.NEGATIVE_INFINITY;
	for (const s of series) {
		for (let i = 0; i < s.x.length; i++) {
			const x = s.x[i];
			const y = s.y[i];
			if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
			if (x < xMin) xMin = x;
			if (x > xMax) xMax = x;
			if (y < yMin) yMin = y;
			if (y > yMax) yMax = y;
		}
	}
	if (opts.xRange) [xMin, xMax] = opts.xRange;
	if (opts.yRange) [yMin, yMax] = opts.yRange;
	if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
		xMin = 0;
		xMax = 1;
	}
	if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
		yMin = 0;
		yMax = 1;
	}
	if (xMax <= xMin) {
		xMin -= 0.5;
		xMax += 0.5;
	}
	if (yMax <= yMin) {
		yMin -= 0.5;
		yMax += 0.5;
	}
	if (!opts.yRange) {
		const pad = (yMax - yMin) * 0.08;
		yMin -= pad;
		yMax += pad;
	}

	const px = (x: number): number => ml + ((x - xMin) / (xMax - xMin)) * plotW;
	const py = (y: number): number =>
		mt + (1 - (y - yMin) / (yMax - yMin)) * plotH;

	const parts: string[] = [];
	parts.push(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="monospace">`,
	);
	parts.push(`<rect width="${width}" height="${height}" fill="${esc(bg)}"/>`);

	// Gridlines + tick labels.
	const xSpan = xMax - xMin;
	const ySpan = yMax - yMin;
	for (const tx of axisTicks(xMin, xMax)) {
		if (tx < xMin || tx > xMax) continue;
		const x = px(tx);
		parts.push(
			`<line x1="${x.toFixed(1)}" y1="${mt}" x2="${x.toFixed(1)}" y2="${mt + plotH}" stroke="#222633" stroke-width="1"/>`,
		);
		parts.push(
			`<text x="${x.toFixed(1)}" y="${mt + plotH + 16}" fill="#9aa0b4" font-size="11" text-anchor="middle">${fmtTick(tx, xSpan)}</text>`,
		);
	}
	for (const ty of axisTicks(yMin, yMax)) {
		if (ty < yMin || ty > yMax) continue;
		const y = py(ty);
		parts.push(
			`<line x1="${ml}" y1="${y.toFixed(1)}" x2="${ml + plotW}" y2="${y.toFixed(1)}" stroke="#222633" stroke-width="1"/>`,
		);
		parts.push(
			`<text x="${ml - 6}" y="${(y + 4).toFixed(1)}" fill="#9aa0b4" font-size="11" text-anchor="end">${fmtTick(ty, ySpan)}</text>`,
		);
	}

	// Emphasised zero lines.
	if (opts.zeroLineX && xMin <= 0 && xMax >= 0) {
		const x = px(0);
		parts.push(
			`<line x1="${x.toFixed(1)}" y1="${mt}" x2="${x.toFixed(1)}" y2="${mt + plotH}" stroke="#5a6178" stroke-width="1"/>`,
		);
	}
	if (opts.zeroLineY && yMin <= 0 && yMax >= 0) {
		const y = py(0);
		parts.push(
			`<line x1="${ml}" y1="${y.toFixed(1)}" x2="${ml + plotW}" y2="${y.toFixed(1)}" stroke="#5a6178" stroke-width="1"/>`,
		);
	}

	// Plot border.
	parts.push(
		`<rect x="${ml}" y="${mt}" width="${plotW}" height="${plotH}" fill="none" stroke="#3a3f55" stroke-width="1"/>`,
	);

	// One polyline per series, split into segments at non-finite points.
	for (const s of series) {
		let seg: string[] = [];
		const flush = (): void => {
			if (seg.length > 1) {
				parts.push(
					`<polyline fill="none" stroke="${esc(s.color)}" stroke-width="2" points="${seg.join(" ")}"/>`,
				);
			}
			seg = [];
		};
		for (let i = 0; i < s.x.length; i++) {
			const x = s.x[i];
			const y = s.y[i];
			if (!Number.isFinite(x) || !Number.isFinite(y)) {
				flush();
				continue;
			}
			seg.push(`${px(x).toFixed(1)},${py(y).toFixed(1)}`);
		}
		flush();
	}

	// Legend (top-right inside the plot) for labelled series.
	if (opts.legend) {
		let ly = mt + 14;
		for (const s of series) {
			if (!s.label) continue;
			const lx = ml + plotW - 96;
			parts.push(
				`<rect x="${lx}" y="${ly - 8}" width="10" height="10" fill="${esc(s.color)}"/>`,
			);
			parts.push(
				`<text x="${lx + 16}" y="${ly + 1}" fill="#c8cee0" font-size="11">${labelText(s.label)}</text>`,
			);
			ly += 16;
		}
	}

	// Axis titles.
	if (opts.xTitle) {
		parts.push(
			`<text x="${ml + plotW / 2}" y="${height - 14}" fill="#c8cee0" font-size="13" text-anchor="middle">${labelText(opts.xTitle)}</text>`,
		);
	}
	if (opts.yTitle) {
		parts.push(
			`<text x="${ml - 4}" y="${mt - 14}" fill="#c8cee0" font-size="13" text-anchor="start">${labelText(opts.yTitle)}</text>`,
		);
	}

	parts.push("</svg>");
	return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Rendering + writing
// ---------------------------------------------------------------------------

/** A rendered figure ready to write: its extension and bytes (PNG) or text (SVG). */
export interface RenderedFigure {
	ext: FigureFormat;
	data: Uint8Array | string;
}

/** Render a single plot spec to PNG bytes or an SVG string. */
export function renderFigure(
	spec: PlotSpec,
	format: FigureFormat,
): RenderedFigure {
	if (format === "svg") {
		return {
			ext: "svg",
			data: renderPlotToSvg(spec.series, {
				width: 900,
				height: 680,
				...spec.opts,
			}),
		};
	}
	const buf = renderPlotToBuffer(spec.series, {
		width: 960,
		height: 720,
		backgroundColor: "#0a0a1a",
		...spec.opts,
	});
	return { ext: "png", data: encodePng(buf.data, buf.width, buf.height) };
}

// ---------------------------------------------------------------------------
// Export session — serialization + stale-completion guard for the Figure Studio
// ---------------------------------------------------------------------------

/** Disk/IO seam for the export session: render + write figures and the script. */
export interface PolarFigureExportIO {
	exportAll(
		polar: Polar,
		settings: FigureSettings,
	): Promise<{ pngCount: number; scriptPath: string }>;
}

/**
 * A figure-export session: at most one export in flight at a time (a second
 * start is refused), every failure is caught and surfaced as a concise status
 * (never an unhandled rejection), and a completion only publishes when its run
 * is still current — closing the session makes any in-flight run stale, so a
 * late completion can never overwrite the status of a newer retry or publish
 * into a closed overlay.
 */
export interface FigureExportSession {
	/** True while an export is in flight. */
	readonly active: boolean;
	/**
	 * Start an export. Returns false when one is already in flight (no
	 * duplicate). Completion/failure status goes through `onStatus` only if
	 * this run is still current.
	 */
	start(
		polar: Polar,
		settings: FigureSettings,
		io: PolarFigureExportIO,
		onStatus: (message: string) => void,
	): boolean;
	/** Mark any in-flight run stale (the overlay closed). */
	close(): void;
}

export function createFigureExportSession(): FigureExportSession {
	let runSeq = 0;
	let activeRun = 0;
	return {
		get active() {
			return activeRun !== 0;
		},
		start(polar, settings, io, onStatus) {
			if (activeRun !== 0) return false;
			const run = ++runSeq;
			activeRun = run;
			void (async () => {
				try {
					const { pngCount, scriptPath } = await io.exportAll(polar, settings);
					if (activeRun === run) {
						onStatus(`Exported styled figures: ${pngCount} png + ${scriptPath}`);
					}
				} catch (err) {
					if (activeRun === run) {
						onStatus(`Export failed: ${exportErrorMessage(err)}`);
					}
				} finally {
					if (activeRun === run) activeRun = 0;
				}
			})();
			return true;
		},
		close() {
			activeRun = 0;
		},
	};
}

/** A human-readable one-line message for an unknown rejection. */
function exportErrorMessage(err: unknown): string {
	if (err instanceof Error && err.message) return err.message;
	return String(err);
}

/** The app-wide session the Figure Studio overlay wires up. */
export const figureExportSession = createFigureExportSession();

/**
 * Render and write the four headline polar figures into `dir` as
 * `<baseName>_<plot-id>.<ext>`. Returns the absolute paths written, in order.
 */
export async function writePolarFigures(
	polar: Polar,
	baseName: string,
	dir: string,
	format: FigureFormat,
	settings: FigureSettings = DEFAULT_FIGURE_SETTINGS,
): Promise<string[]> {
	const paths: string[] = [];
	for (const raw of polarFigureSpecs(polar)) {
		const spec = {
			...applyPanelStyle(raw, settings),
			series: raw.series.map((se) => ({ ...se, color: settings.color })),
		};
		const fig = renderFigure(spec, format);
		const path = join(dir, `${baseName}_${spec.id}.${fig.ext}`);
		await Bun.write(path, fig.data);
		paths.push(path);
	}
	return paths;
}
