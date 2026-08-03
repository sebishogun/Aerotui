/**
 * Polar dataset exporters beyond csv/json: real .xlsx workbooks (SheetJS —
 * opens in Excel/LibreOffice with a data sheet + a conditions sheet) and a
 * self-contained matplotlib script that reproduces the four headline figures
 * exactly as the app draws them (same specs as figure-export/plot-adapters),
 * with the data embedded — publication graphs one `python script.py` away.
 *
 * Pure: both builders take a Polar and return bytes/text. Unit-tested.
 */

import * as XLSX from "xlsx";
import type { Polar } from "../core/types";
import {
	type FigureSettings,
	DEFAULT_FIGURE_SETTINGS,
	formatSuptitle,
	panelScriptLines,
} from "./figure-settings";

/** The polar as a two-sheet .xlsx workbook (bytes ready for Bun.write). */
export function polarToXlsx(polar: Polar): Uint8Array {
	const rows = polar.points.map((p) => ({
		alpha_deg: p.alpha,
		// Per-point Re/Mach so a Re/Mach sweep keeps its swept variable (the
		// point-level value varies; it falls back to the polar's for alpha sweeps).
		Re: p.Re ?? polar.Re,
		Mach: p.Mach ?? polar.Mach,
		CL: p.CL,
		CD: p.CD,
		CM: p.CM,
		"L/D": p.CD !== 0 ? p.CL / p.CD : null,
		Top_Xtr: p.Top_Xtr ?? null,
		Bot_Xtr: p.Bot_Xtr ?? null,
		source: p.source,
	}));
	const conditions = [
		{ property: "airfoil", value: polar.airfoil.name },
		{ property: "Re", value: polar.Re },
		{ property: "Mach", value: polar.Mach },
		{ property: "Ncrit", value: polar.Ncrit },
		{ property: "engine/source", value: polar.source },
		{ property: "points", value: polar.points.length },
	];
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "polar");
	XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(conditions), "conditions");
	return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

// Emit a Python list literal. Bare NaN/Infinity are NameErrors in Python, so map
// non-finite values (e.g. a non-converged polar point) to valid float() calls —
// matplotlib renders NaN as a gap, which is the right behaviour.
const fmt = (xs: number[]): string =>
	`[${xs
		.map((v) => {
			if (Number.isNaN(v)) return "float('nan')";
			if (v === Number.POSITIVE_INFINITY) return "float('inf')";
			if (v === Number.NEGATIVE_INFINITY) return "float('-inf')";
			return String(+v.toPrecision(6));
		})
		.join(", ")}]`;

/**
 * A self-contained matplotlib script reproducing the app's four headline
 * polar figures (CL–α, drag polar, CM–α, L/D–α) with the data embedded.
 */
export function polarToMatplotlibScript(
	polar: Polar,
	settings: FigureSettings = DEFAULT_FIGURE_SETTINGS,
): string {
	const sv = polar.sweepVar;
	const isParam = sv === "re" || sv === "mach";
	const svLabel = sv === "re" ? "Re" : "Mach";
	// x-axis: the swept variable (Re in millions / Mach) for a parametric sweep with
	// alpha held fixed, else alpha. Plotting a sweep against alpha gave vertical lines.
	const xv = isParam
		? polar.points.map((p) =>
				sv === "re" ? (p.Re ?? polar.Re) / 1e6 : (p.Mach ?? polar.Mach),
			)
		: polar.points.map((p) => p.alpha);
	const xlabel = isParam ? (sv === "re" ? "Re [millions]" : "Mach") : "alpha [deg]";
	const cl = polar.points.map((p) => p.CL);
	const cd = polar.points.map((p) => p.CD);
	const cm = polar.points.map((p) => p.CM);
	const name = polar.airfoil.name.replace(/"/g, "'");
	const sup = formatSuptitle(settings.suptitle, {
		name,
		re: polar.Re,
		source: polar.source,
		points: polar.points.length,
	}).replace(/"/g, "'");
	const style = `"${settings.markers ? "o-" : "-"}", color="${settings.color}"`;
	const extra = (id: string, ax: string) =>
		panelScriptLines(ax, id, settings)
			.map((l) => `${l}\n`)
			.join("");
	// For a parametric sweep, mirror the in-app board: CL / CD / CM / L-D all vs the
	// swept variable. For an alpha sweep, keep the classic CL–α / drag-polar / CM–α / L-D–α.
	const plotBlock = isParam
		? `axs[0, 0].plot(x, CL, ${style})
axs[0, 0].set(xlabel="${xlabel}", ylabel="$C_L$", title="$C_L$ vs ${svLabel}")

axs[0, 1].plot(x, CD, ${style})
axs[0, 1].set(xlabel="${xlabel}", ylabel="$C_D$", title="$C_D$ vs ${svLabel}")

axs[1, 0].plot(x, CM, ${style})
axs[1, 0].set(xlabel="${xlabel}", ylabel="$C_M$", title="$C_M$ vs ${svLabel}")

axs[1, 1].plot(x, LD, ${style})
axs[1, 1].set(xlabel="${xlabel}", ylabel="L/D", title="L/D vs ${svLabel}")

${extra("sweep-cl", "axs[0, 0]")}${extra("sweep-cd", "axs[0, 1]")}${extra("sweep-cm", "axs[1, 0]")}${extra("sweep-ld", "axs[1, 1]")}`
		: `axs[0, 0].plot(x, CL, ${style})
axs[0, 0].set(xlabel="${xlabel}", ylabel="$C_L$", title="Lift curve")

axs[0, 1].plot(CD, CL, ${style})
axs[0, 1].set(xlabel="$C_D$", ylabel="$C_L$", title="Drag polar")

axs[1, 0].plot(x, CM, ${style})
axs[1, 0].set(xlabel="${xlabel}", ylabel="$C_M$", title="Pitching moment")

axs[1, 1].plot(x, LD, ${style})
axs[1, 1].set(xlabel="${xlabel}", ylabel="L/D", title="Efficiency")

${extra("cl-alpha", "axs[0, 0]")}${extra("drag-polar", "axs[0, 1]")}${extra("cm-alpha", "axs[1, 0]")}${extra("ld-alpha", "axs[1, 1]")}`;
	return `#!/usr/bin/env python3
"""AeroTUI polar figures — generated; edit freely.

Reproduces the app's four headline plots for ${name}
(Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit},
engine: ${polar.source}${isParam ? `, ${svLabel} sweep at alpha = ${polar.points[0]?.alpha ?? 0}°` : ""}).
Run:  python3 this_file.py  →  saves a PNG + shows.
"""
import matplotlib.pyplot as plt

x = ${fmt(xv)}  # ${xlabel}
CL = ${fmt(cl)}
CD = ${fmt(cd)}
CM = ${fmt(cm)}
LD = [c / d if d else 0.0 for c, d in zip(CL, CD)]

plt.rcParams.update({"lines.linewidth": 1.8, "lines.markersize": 3.5, "axes.titleweight": "bold"})
fig, axs = plt.subplots(2, 2, figsize=(${settings.width}, ${settings.height}), constrained_layout=True)
fig.suptitle("${sup}")

${plotBlock}
for ax in axs.flat:
    ax.grid(${settings.grid ? "True" : "False"}, which="major", alpha=0.35)
    ax.grid(${settings.grid ? "True" : "False"}, which="minor", alpha=0.12)
    ax.minorticks_on()
    ax.axhline(0, color="k", lw=0.5)

fig.savefig("polar_figures.png", dpi=${settings.dpi})
plt.show()
`;
}
