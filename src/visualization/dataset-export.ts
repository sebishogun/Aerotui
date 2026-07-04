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

/** The polar as a two-sheet .xlsx workbook (bytes ready for Bun.write). */
export function polarToXlsx(polar: Polar): Uint8Array {
	const rows = polar.points.map((p) => ({
		alpha_deg: p.alpha,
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

const fmt = (xs: number[]): string => `[${xs.map((v) => +v.toPrecision(6)).join(", ")}]`;

/**
 * A self-contained matplotlib script reproducing the app's four headline
 * polar figures (CL–α, drag polar, CM–α, L/D–α) with the data embedded.
 */
export function polarToMatplotlibScript(polar: Polar): string {
	const a = polar.points.map((p) => p.alpha);
	const cl = polar.points.map((p) => p.CL);
	const cd = polar.points.map((p) => p.CD);
	const cm = polar.points.map((p) => p.CM);
	const name = polar.airfoil.name.replace(/"/g, "'");
	return `#!/usr/bin/env python3
"""AeroTUI polar figures — generated; edit freely.

Reproduces the app's four headline plots for ${name}
(Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit},
engine: ${polar.source}). Run:  python3 this_file.py  →  saves a PNG + shows.
"""
import matplotlib.pyplot as plt

alpha = ${fmt(a)}
CL = ${fmt(cl)}
CD = ${fmt(cd)}
CM = ${fmt(cm)}
LD = [c / d if d else 0.0 for c, d in zip(CL, CD)]

plt.rcParams.update({"lines.linewidth": 1.8, "lines.markersize": 3.5, "axes.titleweight": "bold"})
fig, axs = plt.subplots(2, 2, figsize=(11, 8), constrained_layout=True)
fig.suptitle("${name} — Re ${polar.Re.toExponential(1)} (${polar.source})")

axs[0, 0].plot(alpha, CL, "o-")
axs[0, 0].set(xlabel="alpha [deg]", ylabel="$C_L$", title="Lift curve")

axs[0, 1].plot(CD, CL, "o-")
axs[0, 1].set(xlabel="$C_D$", ylabel="$C_L$", title="Drag polar")

axs[1, 0].plot(alpha, CM, "o-")
axs[1, 0].set(xlabel="alpha [deg]", ylabel="$C_M$", title="Pitching moment")

axs[1, 1].plot(alpha, LD, "o-")
axs[1, 1].set(xlabel="alpha [deg]", ylabel="L/D", title="Efficiency")

for ax in axs.flat:
    ax.grid(True, which="major", alpha=0.35)
    ax.grid(True, which="minor", alpha=0.12)
    ax.minorticks_on()
    ax.axhline(0, color="k", lw=0.5)

fig.savefig("polar_figures.png", dpi=200)
plt.show()
`;
}
