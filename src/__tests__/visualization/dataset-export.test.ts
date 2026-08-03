/**
 * Dataset exporters (xlsx + matplotlib script) and targeted graph-correctness
 * regressions the audit pinned: −Cp plotting (suction up), sweep x-axis
 * mapping (Re in millions / Mach direct), sparkline min→max mapping.
 */

import { describe, expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { polarToMatplotlibScript, polarToXlsx } from "../../visualization/dataset-export";
import { renderCpChart, renderSparkline } from "../../visualization/ascii-charts";
import { sweepSpecs } from "../../visualization/plot-adapters";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";

function polar(): Polar {
	return {
		airfoil: generateNACA4("2412"),
		Re: 1e6,
		Mach: 0.1,
		Ncrit: 9,
		source: "xfoil",
		timestamp: new Date(0),
		points: [0, 2, 4].map((alpha) => ({
			alpha,
			CL: 0.11 * alpha + 0.25,
			CD: 0.008 + 0.0001 * alpha * alpha,
			CM: -0.05,
			Top_Xtr: 0.5,
			Bot_Xtr: 1,
			source: "xfoil",
		})),
	};
}

describe("polarToXlsx", () => {
	test("produces a workbook Excel can read back with the right numbers", () => {
		const bytes = polarToXlsx(polar());
		const wb = XLSX.read(bytes, { type: "array" });
		expect(wb.SheetNames).toEqual(["polar", "conditions"]);
		const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.polar);
		expect(rows).toHaveLength(3);
		expect(rows[2].alpha_deg).toBe(4);
		expect(rows[2].CL).toBeCloseTo(0.69, 6);
		const conds = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.conditions);
		expect(conds.find((r) => r.property === "Re")?.value).toBe(1e6);
	});
});

describe("polarToMatplotlibScript", () => {
	test("embeds the data and the four figures, runnable shape", () => {
		const py = polarToMatplotlibScript(polar());
		// alpha sweep: x IS alpha (labelled), classic drag-polar layout.
		expect(py).toContain("x = [0, 2, 4]  # alpha [deg]");
		expect(py).toContain("CL = [0.25, 0.47, 0.69]");
		expect(py).toContain("Drag polar");
		expect(py).toContain("Pitching moment");
		expect(py).toContain("plt.subplots(2, 2");
		expect(py).toContain('savefig("polar_figures.png"');
	});

	test("a Re sweep plots against Re (millions), not alpha", () => {
		const reSweep: Polar = {
			...polar(),
			sweepVar: "re",
			points: [2e5, 1e6, 3e6].map((Re, i) => ({
				alpha: 5,
				CL: 0.6 + i * 0.02,
				CD: 0.012,
				CM: -0.05,
				Top_Xtr: 0.4,
				Bot_Xtr: 0.6,
				source: "xfoil",
				Re,
				Mach: 0,
			})),
		};
		const py = polarToMatplotlibScript(reSweep);
		expect(py).toContain("x = [0.2, 1, 3]  # Re [millions]");
		expect(py).toContain('title="$C_L$ vs Re"');
		expect(py).not.toContain("Drag polar"); // CD-vs-Re replaces the drag polar
		expect(py).not.toContain("alpha [deg]");
	});
});

describe("graph correctness regressions", () => {
	test("Cp chart plots −Cp: the suction peak renders ABOVE the pressure side", () => {
		// strong suction (−2) on upper, mild positive on lower
		const lines = renderCpChart(
			{
				x: [0, 0.25, 0.5, 0.75, 1],
				cpUpper: [1, -2, -1, -0.4, 0.1],
				cpLower: [1, 0.4, 0.3, 0.2, 0.1],
			},
			{ width: 30, height: 10 },
		);
		// data: −Cp spans [−1.3 … +2.3] with padding. The TOP row label must be
		// the suction peak (≈2.3) and the BOTTOM ≈ −1.3 — the pre-fix labels were
		// swapped and negated (top read 1.30).
		const labeled = lines.filter((l) => l.includes("┤"));
		const top = Number(labeled[0].match(/-?\d+\.\d+/)?.[0]);
		const bottom = Number(labeled[labeled.length - 1].match(/-?\d+\.\d+/)?.[0]);
		expect(top).toBeCloseTo(2.3, 1);
		expect(bottom).toBeCloseTo(-1.3, 1);
	});

	test("sweep specs map Re to millions on x and Mach directly", () => {
		const p = polar();
		p.points = p.points.map((pt, i) => ({ ...pt, Re: (i + 1) * 1e6, Mach: 0.1 * i }));
		const re = sweepSpecs([p], "re");
		expect(re[0].opts.xTitle).toBe("Re [M]");
		expect(re[0].series[0].x).toEqual([1, 2, 3]);
		const mach = sweepSpecs([p], "mach");
		expect(mach[0].series[0].x).toEqual([0, 0.1, 0.2]);
	});

	test("sparkline maps min→lowest glyph and max→highest", () => {
		const s = renderSparkline([0, 1, 2, 3, 4, 5, 6, 7], 8);
		expect(s[0] <= s[s.length - 1]).toBe(true);
		expect(s[0]).toBe("▁");
		expect(s[s.length - 1]).toBe("█");
	});
});
