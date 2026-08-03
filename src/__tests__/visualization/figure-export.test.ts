/**
 * Figure-export tests — the pure pieces behind the :export overlay's figure side:
 * spec selection (the four headline polar plots), filename sanitising, the
 * standalone SVG renderer, and the PNG/SVG dispatch. (Disk writing is exercised
 * by the overlay; these guard the pure contracts.)
 */
import { describe, expect, test } from "bun:test";
import type { Polar } from "../../core/types";
import {
	POLAR_FIGURE_IDS,
	defaultExportBaseName,
	polarFigureSpecs,
	renderFigure,
	renderPlotToSvg,
	sanitizeFilename,
} from "../../visualization/figure-export";

const mkPolar = (Re = 1e6): Polar =>
	({
		Re,
		Mach: 0,
		Ncrit: 9,
		source: "neuralfoil",
		timestamp: new Date(0),
		airfoil: { name: "NACA 2412" } as Polar["airfoil"],
		points: [
			{ alpha: 0, CL: 0.2, CD: 0.01, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 0.5, source: "neuralfoil" },
			{ alpha: 5, CL: 0.8, CD: 0.02, CM: -0.06, Top_Xtr: 0.4, Bot_Xtr: 0.6, source: "neuralfoil" },
		],
	}) as Polar;

describe("polarFigureSpecs", () => {
	test("returns exactly the four headline plots in order", () => {
		const specs = polarFigureSpecs(mkPolar());
		expect(specs.map((s) => s.id)).toEqual([
			"cl-alpha",
			"drag-polar",
			"cm-alpha",
			"ld-alpha",
		]);
		// Drops the extra views (Xtr) that polarSpecs also yields.
		expect(specs.map((s) => s.id)).not.toContain("xtr-alpha");
	});

	test("POLAR_FIGURE_IDS drives the selection (alpha + sweep figures)", () => {
		expect(POLAR_FIGURE_IDS).toEqual([
			"cl-alpha",
			"drag-polar",
			"cm-alpha",
			"ld-alpha",
			"sweep-cl",
			"sweep-cd",
			"sweep-ld",
			"sweep-cm",
		]);
	});
});

describe("sanitizeFilename", () => {
	test("replaces unsafe chars, collapses + trims, keeps a safe stem", () => {
		expect(sanitizeFilename("NACA 2412")).toBe("NACA_2412");
		expect(sanitizeFilename("foo/bar:baz")).toBe("foo_bar_baz");
		expect(sanitizeFilename("  a   b  ")).toBe("a_b");
		expect(sanitizeFilename("__weird__.")).toBe("weird");
	});

	test("falls back to 'export' for an all-unsafe name", () => {
		expect(sanitizeFilename("///")).toBe("export");
		expect(sanitizeFilename("")).toBe("export");
	});
});

describe("defaultExportBaseName", () => {
	test("combines sanitized airfoil name with a compact Re label", () => {
		expect(defaultExportBaseName("NACA 2412", 1e6)).toBe("NACA_2412_Re1M");
		expect(defaultExportBaseName("e423", 5e5)).toBe("e423_Re500K");
	});
});

describe("renderPlotToSvg", () => {
	const series = [
		{ x: [0, 1, 2], y: [0, 1, 0.5], color: "#00d0ff", label: "1M" },
	];

	test("produces a well-formed SVG with a polyline in the series colour", () => {
		const svg = renderPlotToSvg(series, { xTitle: "alpha", yTitle: "C_L", legend: true });
		expect(svg.startsWith("<svg")).toBe(true);
		expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
		expect(svg).toContain("<polyline");
		expect(svg).toContain("#00d0ff");
		// Subscript markers are stripped for display: "C_L" -> "CL".
		expect(svg).toContain(">CL<");
		expect(svg).toContain(">alpha<");
	});

	test("breaks a series into separate polylines at non-finite points", () => {
		const gapped = [
			{ x: [0, 1, 2, 3, 4], y: [0, 1, Number.NaN, 2, 3], color: "#abcdef" },
		];
		const svg = renderPlotToSvg(gapped, {});
		const polylines = svg.match(/<polyline/g) ?? [];
		expect(polylines).toHaveLength(2);
	});

	test("empty series still renders a valid (drawable) SVG without throwing", () => {
		const svg = renderPlotToSvg([], { width: 120, height: 90 });
		expect(svg).toContain("<svg");
		expect(svg).toContain('width="120"');
		expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
	});
});

describe("renderFigure", () => {
	test("png returns real PNG bytes (magic header)", () => {
		const spec = polarFigureSpecs(mkPolar())[0];
		const fig = renderFigure(spec, "png");
		expect(fig.ext).toBe("png");
		expect(fig.data).toBeInstanceOf(Uint8Array);
		const magic = Array.from((fig.data as Uint8Array).subarray(0, 4));
		expect(magic).toEqual([0x89, 0x50, 0x4e, 0x47]);
	});

	test("svg returns an SVG string for the same spec", () => {
		const spec = polarFigureSpecs(mkPolar())[0];
		const fig = renderFigure(spec, "svg");
		expect(fig.ext).toBe("svg");
		expect(typeof fig.data).toBe("string");
		expect((fig.data as string).startsWith("<svg")).toBe(true);
	});
});
