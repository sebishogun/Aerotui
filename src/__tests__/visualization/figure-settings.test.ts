/**
 * Figure settings — merge/resolution + application to the matplotlib script
 * and PlotSpecs (the Figure Studio's engine).
 */

import { describe, expect, test } from "bun:test";
import {
	DEFAULT_FIGURE_SETTINGS,
	applyPanelStyle,
	formatSuptitle,
	mergeFigureSettings,
	panelScriptLines,
} from "../../visualization/figure-settings";
import { polarToMatplotlibScript } from "../../visualization/dataset-export";
import { clAlphaSpec } from "../../visualization/plot-adapters";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";

const polar = (): Polar => ({
	airfoil: generateNACA4("2412"),
	Re: 1e6,
	Mach: 0,
	Ncrit: 9,
	source: "xfoil",
	timestamp: new Date(0),
	points: [0, 2, 4].map((alpha) => ({
		alpha,
		CL: 0.11 * alpha,
		CD: 0.008,
		CM: -0.05,
		Top_Xtr: 0.5,
		Bot_Xtr: 1,
		source: "xfoil",
	})),
});

describe("figure settings core", () => {
	test("merge: overrides win, panels deep-merge per key", () => {
		const m1 = mergeFigureSettings(DEFAULT_FIGURE_SETTINGS, {
			color: "#ff0000",
			panels: { "cl-alpha": { title: "Lift" } },
		});
		const m2 = mergeFigureSettings(m1, { panels: { "cl-alpha": { ylim: [0, 2] } } });
		expect(m2.color).toBe("#ff0000");
		expect(m2.panels["cl-alpha"]).toEqual({ title: "Lift", ylim: [0, 2] });
		expect(m2.dpi).toBe(DEFAULT_FIGURE_SETTINGS.dpi);
	});

	test("suptitle template fills placeholders", () => {
		expect(
			formatSuptitle("{name} @ Re {re} via {source} ({points} pts)", {
				name: "X",
				re: 1e6,
				source: "xfoil",
				points: 41,
			}),
		).toBe("X @ Re 1.0e+6 via xfoil (41 pts)");
	});

	test("applyPanelStyle overrides spec title/labels/ranges", () => {
		const s = mergeFigureSettings(DEFAULT_FIGURE_SETTINGS, {
			panels: { "cl-alpha": { title: "T", xlabel: "AoA", ylim: [0, 1.5] } },
		});
		const spec = applyPanelStyle(clAlphaSpec([polar()]), s);
		expect(spec.title).toBe("T");
		expect(spec.opts.xTitle).toBe("AoA");
		expect(spec.opts.yRange).toEqual([0, 1.5]);
	});

	test("panelScriptLines emit matplotlib for every override incl. log scale", () => {
		const s = mergeFigureSettings(DEFAULT_FIGURE_SETTINGS, {
			panels: { "drag-polar": { logx: true, xlim: [0.005, 0.05], ylabel: "CL" } },
		});
		const lines = panelScriptLines("ax", "drag-polar", s);
		expect(lines).toContain('ax.set_xscale("log")');
		expect(lines).toContain("ax.set_xlim(0.005, 0.05)");
		expect(lines).toContain('ax.set_ylabel("CL")');
	});
});

describe("matplotlib script honors settings", () => {
	test("color, markers off, dpi, size, custom labels all land in the script", () => {
		const s = mergeFigureSettings(DEFAULT_FIGURE_SETTINGS, {
			color: "#22dd77",
			markers: false,
			dpi: 300,
			width: 14,
			height: 10,
			suptitle: "MY {name}",
			panels: { "cl-alpha": { ylabel: "Lift coefficient" } },
		});
		const py = polarToMatplotlibScript(polar(), s);
		expect(py).toContain('"-", color="#22dd77"'); // markers off
		expect(py).toContain("figsize=(14, 10)");
		expect(py).toContain("dpi=300");
		expect(py).toContain('fig.suptitle("MY NACA 2412")');
		expect(py).toContain('set_ylabel("Lift coefficient")');
	});
});
