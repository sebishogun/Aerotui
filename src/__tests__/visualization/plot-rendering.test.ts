/**
 * Plot rendering tests — the generic graph-paper plotter, the kitty bridge, and
 * the domain->PlotSeries adapters. (Pixel-level visual correctness is checked
 * separately via scripts/dev/*-preview.ts PNG dumps; these guard the contracts.)
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import {
	getSavedPlotsDir,
	savePlotToProject,
} from "../../visualization/plot-window";
import {
	renderCpVectorsKittyPositioned,
	renderCpVectorsToBuffer,
	renderPlotKittyPositioned,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import {
	blSpecs,
	cdBreakdownSpec,
	cfSpec,
	clAlphaSpec,
	dragPolarSpec,
	edgeVelocitySpec,
	geometrySpec,
	inverseCpSpec,
	nFactorSpec,
	polarSpecs,
	reLabel,
	vspPolarSpecs,
} from "../../visualization/plot-adapters";
import type { VSPAeroResult } from "../../integrations/openvsp/types";
import type {
	AirfoilCoordinates,
	BoundaryLayerData,
	CpDistribution,
	InverseDesignResult,
	Polar,
} from "../../core/types";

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

	test("narrow drag polar keeps rightmost x-tick label inside buffer bounds", () => {
		const buf = renderPlotToBuffer(
			[{ x: [0.005, 0.05, 0.15, 0.3], y: [-0.2, 0.6, 1.2, 1.0], color: "#00d0ff", label: "CD" }],
			{ width: 320, height: 420, xRange: [0, 0.3], xTitle: "CD", yTitle: "CL" },
		);
		// Rightmost 1px column must remain pure background (no clipped tick glyph)
		for (let y = 0; y < buf.height; y++) {
			const idx = (y * buf.width + (buf.width - 1)) * 4;
			expect(buf.data[idx]).toBe(10);
			expect(buf.data[idx + 1]).toBe(10);
			expect(buf.data[idx + 2]).toBe(26);
		}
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

	test("polarSpecs returns all five views with legend when >1 polar", () => {
		const specs = polarSpecs([polar(1e6), polar(3e6)]);
		expect(specs.map((s) => s.id)).toEqual([
			"cl-alpha",
			"drag-polar",
			"cm-alpha",
			"ld-alpha",
			"xtr-alpha",
		]);
		expect(specs[0].series).toHaveLength(2);
		expect(specs[0].opts.legend).toBe(true);
	});

	test("cdBreakdownSpec splits CD into CDp + CDf; polarSpecs adds it only with CDp", () => {
		const withCDp = {
			...polar(1e6),
			points: [
				{ alpha: 0, CL: 0.2, CD: 0.01, CDp: 0.004, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 0.5, source: "neuralfoil" },
				{ alpha: 5, CL: 0.8, CD: 0.02, CDp: 0.009, CM: -0.06, Top_Xtr: 0.4, Bot_Xtr: 0.6, source: "neuralfoil" },
			],
		} as Polar;
		const s = cdBreakdownSpec([withCDp]);
		expect(s.series.map((x) => x.label)).toEqual(["CD", "CDp", "CDf"]);
		expect(s.series[0].y).toEqual([0.01, 0.02]); // CD total
		expect(s.series[1].y).toEqual([0.004, 0.009]); // CDp pressure
		expect(s.series[2].y[0]).toBeCloseTo(0.006); // CDf = CD - CDp
		expect(polarSpecs([withCDp]).map((v) => v.id)).toContain("cd-breakdown");
		expect(polarSpecs([polar(1e6)]).map((v) => v.id)).not.toContain("cd-breakdown");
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

describe("CPV pressure-vector view", () => {
	const coords = generateNACA4("2412").coordinates as AirfoilCoordinates;
	const cp: CpDistribution = {
		x: [0, 0.25, 0.5, 0.75, 1],
		cpUpper: [-2, -1, -0.5, -0.2, 0],
		cpLower: [0.5, 0.2, 0, -0.1, 0],
		alpha: 5,
		Re: 1e6,
	};

	test("renderCpVectorsToBuffer draws the section + vectors into the buffer", () => {
		const buf = renderCpVectorsToBuffer(coords, cp, { width: 240, height: 180 });
		expect(buf.width).toBe(240);
		expect(buf.height).toBe(180);
		let drawn = 0;
		for (let i = 0; i < buf.data.length; i += 4)
			if (buf.data[i] > 20 || buf.data[i + 1] > 20 || buf.data[i + 2] > 30) drawn++;
		expect(drawn).toBeGreaterThan(30);
	});

	test("renderCpVectorsKittyPositioned positions the image in cells", () => {
		const esc = renderCpVectorsKittyPositioned(coords, cp, {
			row: 4,
			col: 7,
			cols: 30,
			rows: 16,
			width: 240,
			height: 180,
			imageId: 99,
		});
		expect(esc).toContain("\x1b_G");
		expect(esc).toContain("s=240,v=180"); // pixel dimensions
		expect(esc).toContain("c=30,r=16"); // cell placement — fills the box
		expect(esc).toContain("\x1b[4;7H"); // cursor move to row;col
		expect(esc).toContain("i=99");
	});
});

describe("inverse + extended BL adapters", () => {
	test("inverseCpSpec overlays grey target + cyan/orange achieved (-Cp)", () => {
		const result = {
			achievedCp: { x: [0, 1], cpUpper: [-1, 0.3], cpLower: [0.2, 0.1], alpha: 5, Re: 1e6 },
			targetCp: { xUpper: [0, 1], cpUpper: [-1.1, 0.3], xLower: [0, 1], cpLower: [0.25, 0.1], alpha: 5 },
		} as InverseDesignResult;
		const s = inverseCpSpec(result);
		expect(s.series).toHaveLength(4);
		expect(s.series[0].color).toBe("#888888"); // target grey
		expect(s.series[0].label).toBe("target");
		expect(s.series[2].label).toBe("UP"); // achieved upper
		expect(s.series[2].y[0]).toBeCloseTo(1); // -achievedCp.cpUpper[0]
	});

	test("edge velocity + N-factor map the right field", () => {
		const bl = {
			upper: [{ x: 0, Ue: 1.3, N: 2 }, { x: 1, Ue: 0.9, N: 9 }],
			lower: [{ x: 0, Ue: 1.2, N: 1 }, { x: 1, Ue: 0.8, N: 8 }],
		} as unknown as BoundaryLayerData;
		expect(edgeVelocitySpec(bl).series[0].y).toEqual([1.3, 0.9]);
		expect(nFactorSpec(bl).series[0].y).toEqual([2, 9]);
	});

	test("blSpecs adds optional views only when XFOIL populated them", () => {
		const base = { x: 0, Cf: 0.005, H: 2.5, Ue: 1.2, deltaStar: 0.001, theta: 0.0005 };
		const minimal = { upper: [base], lower: [base] } as unknown as BoundaryLayerData;
		expect(blSpecs(minimal).map((s) => s.id)).toEqual([
			"bl-cf",
			"bl-h",
			"bl-ue",
			"bl-thickness",
		]);
		const rich = { ...base, N: 3, ReTheta: 200, Hstar: 1.7, Ctau: 0.01 };
		const full = { upper: [rich], lower: [rich] } as unknown as BoundaryLayerData;
		const ids = blSpecs(full).map((s) => s.id);
		expect(ids).toContain("bl-n");
		expect(ids).toContain("bl-retheta");
		expect(ids).toContain("bl-hstar");
		expect(ids).toContain("bl-ctau");
	});

	test("geometrySpec builds thickness + camber series", () => {
		const s = geometrySpec(generateNACA4("4412").coordinates as AirfoilCoordinates);
		expect(s.series).toHaveLength(2);
		expect(s.series[0].label).toBe("t/c");
		expect(s.series[1].label).toBe("camber");
		expect(Math.max(...s.series[0].y)).toBeGreaterThan(0.03); // ~6% half-thickness
	});
});

describe("vspPolarSpecs", () => {
	const mk = (alpha: number, CL: number, CDi: number, CDtot: number, CMy: number, E: number): VSPAeroResult =>
		({ alpha, beta: 0, mach: 0, CL, CDi, CDtot, CY: 0, CMx: 0, CMy, CMz: 0, CFx: 0, CFy: 0, CFz: 0, E, converged: true });
	const results = [mk(0, 0.1, 0.005, 0.012, -0.02, 8), mk(5, 0.6, 0.02, 0.03, -0.05, 20)];

	test("maps a VSPAERO sweep to CL-α / drag / CM-α / L/D", () => {
		const specs = vspPolarSpecs(results);
		expect(specs.map((s) => s.id)).toEqual(["vsp-cl-alpha", "vsp-drag", "vsp-cm-alpha", "vsp-ld"]);
		expect(specs[0].series[0].x).toEqual([0, 5]); // alpha
		expect(specs[0].series[0].y).toEqual([0.1, 0.6]); // CL
		expect(specs[1].series[0].x).toEqual([0.012, 0.03]); // CDtot drives the drag polar
		expect(specs[2].series[0].y).toEqual([-0.02, -0.05]); // CMy pitching moment
		// L/D = CL/CDtot (NOT the span-efficiency E): 0.1/0.012 ≈ 8.33, 0.6/0.03 = 20
		expect(specs[3].series[0].y[0]).toBeCloseTo(0.1 / 0.012, 4);
		expect(specs[3].series[0].y[1]).toBeCloseTo(0.6 / 0.03, 4);
	});

	test("empty results → no specs", () => {
		expect(vspPolarSpecs([])).toEqual([]);
	});

	test("a VSPAERO polar spec renders to a non-empty buffer (Analyze-tab plot)", () => {
		const buf = renderPlotToBuffer(vspPolarSpecs(results)[0].series, {
			width: 200,
			height: 160,
		});
		let drawn = 0;
		for (let i = 0; i < buf.data.length; i += 4)
			if (buf.data[i] > 20 || buf.data[i + 1] > 20 || buf.data[i + 2] > 30) drawn++;
		expect(drawn).toBeGreaterThan(30);
	});
});

describe("savePlotToProject", () => {
	test("writes a timestamped PNG under the project vault and returns its path", async () => {
		const prev = process.env.AEROTUI_VAULT;
		process.env.AEROTUI_VAULT = join(tmpdir(), `aerotui-test-vault-${process.pid}`);
		try {
			const buf = renderPlotToBuffer(SERIES, { width: 80, height: 60 });
			const p = await savePlotToProject(buf, "NACA 2412 / cl-alpha");
			expect(p.startsWith(getSavedPlotsDir())).toBe(true);
			expect(p).toMatch(/naca-2412-cl-alpha-\d{4}-\d{2}-\d{2}T[\d-]+\.png$/);
			expect(existsSync(p)).toBe(true);
			// PNG magic bytes — it really is an image, not an empty file.
			const magic = Array.from(readFileSync(p).subarray(0, 4));
			expect(magic).toEqual([0x89, 0x50, 0x4e, 0x47]);
		} finally {
			if (prev === undefined) delete process.env.AEROTUI_VAULT;
			else process.env.AEROTUI_VAULT = prev;
		}
	});
});
