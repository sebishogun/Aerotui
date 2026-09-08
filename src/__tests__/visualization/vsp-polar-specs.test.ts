import { describe, expect, it } from "bun:test";
import type { VSPAeroResult } from "../../integrations/openvsp/types";
import { vspPolarSpecs } from "../../visualization/plot-adapters";

/** A full VSPAeroResult with sane defaults, overridable per case. */
function result(o: Partial<VSPAeroResult>): VSPAeroResult {
	return {
		alpha: 0,
		beta: 0,
		mach: 0.2,
		CL: 0,
		CDi: 0,
		CDtot: 0.007,
		CY: 0,
		CMx: 0,
		CMy: 0,
		CMz: 0,
		CFx: 0,
		CFy: 0,
		CFz: 0,
		E: 1.04, // span-efficiency factor — must NOT be plotted as L/D
		converged: true,
		...o,
	};
}

// Numbers from a real VSPAERO run on a demo wing (verified live).
const RESULTS: VSPAeroResult[] = [
	result({ alpha: 0, CL: 0.0, CDi: 0.0, CDtot: 0.007, CMy: -0.01 }),
	result({ alpha: 4, CL: 0.3318, CDi: 0.00504, CDtot: 0.01272, CMy: -0.02 }),
	result({ alpha: 8, CL: 0.6613, CDi: 0.02009, CDtot: 0.02976, CMy: -0.03 }),
];

const spec = (id: string) => vspPolarSpecs(RESULTS).find((s) => s.id === id)!;

describe("vspPolarSpecs", () => {
	it("produces the four polar views", () => {
		const ids = vspPolarSpecs(RESULTS).map((s) => s.id);
		expect(ids).toEqual(["vsp-cl-alpha", "vsp-drag", "vsp-cm-alpha", "vsp-ld"]);
	});

	it("L/D is CL/CDtot (~26), NOT the span-efficiency E (~1)", () => {
		const ld = spec("vsp-ld").series[0].y;
		// α=4: 0.3318 / 0.01272 ≈ 26.1  (E would be 1.04)
		expect(ld[1]).toBeCloseTo(0.3318 / 0.01272, 1);
		expect(ld[2]).toBeCloseTo(0.6613 / 0.02976, 1);
		// The regression guard: a real wing's L/D is well above the ~1 that E gives.
		expect(ld[1]).toBeGreaterThan(10);
		expect(ld[2]).toBeGreaterThan(10);
	});

	it("CL-alpha plots CL vs alpha with the right slope", () => {
		const s = spec("vsp-cl-alpha");
		expect(s.series[0].x).toEqual([0, 4, 8]);
		expect(s.series[0].y).toEqual([0.0, 0.3318, 0.6613]);
		const slope = (0.6613 - 0) / (8 - 0);
		expect(slope).toBeGreaterThan(0.05);
		expect(slope).toBeLessThan(0.12);
	});

	it("drag polar uses CDtot on x, CL on y", () => {
		const s = spec("vsp-drag");
		expect(s.series[0].x).toEqual([0.007, 0.01272, 0.02976]);
		expect(s.series[0].y).toEqual([0.0, 0.3318, 0.6613]);
	});

	it("falls back to CDi for L/D when CDtot is absent", () => {
		const noTot = [result({ alpha: 4, CL: 0.33, CDi: 0.005, CDtot: undefined })];
		const ld = vspPolarSpecs(noTot).find((s) => s.id === "vsp-ld")!.series[0].y;
		expect(ld[0]).toBeCloseTo(0.33 / 0.005, 1);
	});

	it("returns nothing for an empty result set", () => {
		expect(vspPolarSpecs([])).toEqual([]);
	});

	it("omits undefined L/D points instead of plotting fabricated zero", () => {
		const rows = [result({ alpha: 0, CL: 0, CDtot: 0 }), RESULTS[1]];
		const plotted = vspPolarSpecs(rows).find(s => s.id === "vsp-ld")!.series[0];
		expect(plotted.x).toEqual([4]);
		expect(plotted.y[0]).toBeCloseTo(0.3318 / 0.01272, 1);
	});
});
