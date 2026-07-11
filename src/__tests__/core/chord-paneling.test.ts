import { describe, expect, it } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import {
	chordDistPanelNodes,
	chordSegmentsToXDistribution,
} from "../../core/paneling";
import { DEFAULT_PANEL_PARAMETERS } from "../../core/types";

const base = DEFAULT_PANEL_PARAMETERS;

describe("chordSegmentsToXDistribution", () => {
	it("pins endpoints and stays sorted + strictly increasing", () => {
		const xs = chordSegmentsToXDistribution(base, [{ start: 0.2, end: 0.6, count: 10 }]);
		expect(xs[0]).toBe(0);
		expect(xs[xs.length - 1]).toBe(1);
		for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
	});

	it("densifies where a band asks (LE cluster) vs the same range in the baseline", () => {
		const inBand = (xs: number[]) => xs.filter((x) => x <= 0.15).length;
		const baseline = chordSegmentsToXDistribution(base, []);
		const clustered = chordSegmentsToXDistribution(base, [{ start: 0, end: 0.15, count: 24 }]);
		expect(inBand(clustered)).toBeGreaterThan(inBand(baseline));
	});

	it("keeps two bands' densities (multi-band, not collapsed)", () => {
		const xs = chordSegmentsToXDistribution(base, [
			{ start: 0, end: 0.1, count: 15 },
			{ start: 0.55, end: 0.65, count: 15 },
		]);
		const near = (lo: number, hi: number) => xs.filter((x) => x >= lo && x <= hi).length;
		// both requested regions are dense
		expect(near(0, 0.1)).toBeGreaterThan(10);
		expect(near(0.55, 0.65)).toBeGreaterThan(10);
	});

	it("resolves fine bands past the 0.01 grid (40 asked ⇒ ~40 distinct, not ~20)", () => {
		const xs = chordSegmentsToXDistribution(base, [{ start: 0.4, end: 0.6, count: 40 }]);
		// The band alone should contribute close to 40 distinct stations in [0.4,0.6]
		// (2-decimal rounding would cap it near 21).
		expect(xs.filter((v) => v >= 0.4 && v <= 0.6).length).toBeGreaterThanOrEqual(38);
	});

	it("caps the node count so XFOIL can't overrun its limit", () => {
		const xs = chordSegmentsToXDistribution(base, [{ start: 0, end: 1, count: 2000 }]);
		expect(xs.length).toBeLessThanOrEqual(230);
		expect(xs.length * 2).toBeLessThan(600); // both surfaces < IBX
	});

	it("never places two stations closer than the min gap", () => {
		const xs = chordSegmentsToXDistribution(base, [{ start: 0.3, end: 0.31, count: 40 }]);
		for (let i = 1; i < xs.length - 1; i++) {
			expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(0.0015 - 1e-9);
		}
	});
});

describe("chordDistPanelNodes", () => {
	const coords = generateNACA4("2412").coordinates!;

	it("returns a closed contour with a node on each surface per station", () => {
		const xs = chordSegmentsToXDistribution(base, [{ start: 0, end: 0.15, count: 20 }]);
		const nodes = chordDistPanelNodes(coords, base, [{ start: 0, end: 0.15, count: 20 }]);
		expect(nodes.x.length).toBe(xs.length * 2);
		// starts and ends at the trailing edge (x ≈ 1), passes through the LE (x ≈ 0)
		expect(nodes.x[0]).toBeCloseTo(1, 6);
		expect(nodes.x[nodes.x.length - 1]).toBeCloseTo(1, 6);
		expect(Math.min(...nodes.x)).toBeCloseTo(0, 6);
	});
});
