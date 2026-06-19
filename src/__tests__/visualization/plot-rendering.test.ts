/**
 * Plot rendering tests — the generic graph-paper plotter, the kitty bridge, and
 * the domain->PlotSeries adapters. (Pixel-level visual correctness is checked
 * separately via scripts/dev/*-preview.ts PNG dumps; these guard the contracts.)
 */
import { describe, expect, test } from "bun:test";
import {
	renderPlotKittyPositioned,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import {
	cfSpec,
	clAlphaSpec,
	dragPolarSpec,
	polarSpecs,
	reLabel,
} from "../../visualization/plot-adapters";
import type { BoundaryLayerData, Polar } from "../../core/types";

const SERIES = [{ x: [0, 1, 2], y: [0, 1, 0.5], color: "#00d0ff", label: "A" }];

describe("renderPlotToBuffer", () => {
	test("produces a buffer of the requested size with content drawn", () => {
		const buf = renderPlotToBuffer(SERIES, { width: 200, height: 160, xTitle: "x", yTitle: "y" });
		expect(buf.width).toBe(200);
		expect(buf.height).toBe(160);
		let drawn = 0;
		for (let i = 0; i < buf.data.length; i += 4) {
			if (buf.data[i] > 20 || buf.data[i + 1] > 20 || buf.data[i + 2] > 30) drawn++;
		}
		expect(drawn).toBeGreaterThan(50); // axes + grid + curve are visible
	});

	test("empty series renders the background without throwing", () => {
		const buf = renderPlotToBuffer([], { width: 80, height: 60 });
		expect(buf.width).toBe(80);
	});
});

describe("renderPlotKittyPositioned", () => {
	test("emits a positioned kitty RGBA image sized in cells", () => {
		const esc = renderPlotKittyPositioned(SERIES, {
			row: 3,
			col: 5,
			cols: 20,
			rows: 10,
			width: 200,
			height: 160,
			imageId: 42,
		});
		expect(esc).toContain("\x1b_G"); // kitty graphics escape
		expect(esc).toContain("a=T,f=32"); // transmit RGBA
		expect(esc).toContain("s=200,v=160"); // pixel dimensions
		expect(esc).toContain("c=20,r=10"); // cell placement
		expect(esc).toContain("\x1b[3;5H"); // cursor move to row;col
		expect(esc).toContain("i=42");
	});
});

describe("plot adapters", () => {
	const polar = (Re: number): Polar =>
		({
			Re,
			Mach: 0,
			Ncrit: 9,
			source: "neuralfoil",
			timestamp: new Date(0),
			airfoil: {} as Polar["airfoil"],
			points: [
				{ alpha: 0, CL: 0.2, CD: 0.01, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 0.5, source: "neuralfoil" },
				{ alpha: 5, CL: 0.8, CD: 0.02, CM: -0.06, Top_Xtr: 0.4, Bot_Xtr: 0.6, source: "neuralfoil" },
			],
		}) as Polar;

	test("clAlphaSpec maps alpha->x and CL->y", () => {
		const s = clAlphaSpec([polar(1e6)]);
		expect(s.series[0].x).toEqual([0, 5]);
		expect(s.series[0].y).toEqual([0.2, 0.8]);
		expect(s.opts.yTitle).toBe("C_L");
	});

	test("dragPolarSpec maps CD->x and CL->y", () => {
		const s = dragPolarSpec([polar(1e6)]);
		expect(s.series[0].x).toEqual([0.01, 0.02]);
		expect(s.series[0].y).toEqual([0.2, 0.8]);
	});

	test("polarSpecs returns all four views with legend when >1 polar", () => {
		const specs = polarSpecs([polar(1e6), polar(3e6)]);
		expect(specs.map((s) => s.id)).toEqual(["cl-alpha", "drag-polar", "cm-alpha", "ld-alpha"]);
		expect(specs[0].series).toHaveLength(2);
		expect(specs[0].opts.legend).toBe(true);
	});

	test("reLabel formats Reynolds compactly", () => {
		expect(reLabel(1e6)).toBe("1M");
		expect(reLabel(3e6)).toBe("3M");
		expect(reLabel(5e5)).toBe("500K");
	});

	test("cfSpec builds upper+lower BL series", () => {
		const bl = {
			upper: [{ x: 0, Cf: 0.005 }, { x: 1, Cf: 0.002 }],
			lower: [{ x: 0, Cf: 0.004 }, { x: 1, Cf: 0.001 }],
		} as unknown as BoundaryLayerData;
		const s = cfSpec(bl);
		expect(s.series).toHaveLength(2);
		expect(s.series[0].label).toBe("UP");
		expect(s.series[0].y).toEqual([0.005, 0.002]);
	});
});
