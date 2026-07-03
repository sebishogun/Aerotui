/**
 * Kulfan convention translation — the bridge boundary bug that fed the real
 * NeuralFoil shapes with both surfaces above the chord (CL ~1.07 at 0.0001
 * analysis confidence for a NACA 2412; healthy is ~0.82 at ~0.97).
 *
 * AeroTUI stores lower-surface weights as positive magnitudes (its renderer
 * negates when drawing); NeuralFoil expects standard CST with the lower
 * surface negative. toCstConvention translates at the bridge boundary.
 */

import { describe, expect, test } from "bun:test";
import { toCstConvention } from "../../analysis/neuralfoil/python-bridge";
import { generateNACA4, ensureKulfan } from "../../core/airfoil";

describe("toCstConvention", () => {
	test("negates lower weights, preserves everything else, does not mutate", () => {
		const k = { upper_weights: [0.2, 0.21], lower_weights: [0.13, 0.12], leading_edge_weight: 0.16, TE_thickness: 0.0025 };
		const out = toCstConvention(k);
		expect(out.lower_weights).toEqual([-0.13, -0.12]);
		expect(out.upper_weights).toEqual([0.2, 0.21]);
		expect(out.leading_edge_weight).toBe(0.16);
		expect(k.lower_weights).toEqual([0.13, 0.12]); // input untouched
	});

	test("a cambered airfoil's app-convention weights are positive on BOTH surfaces (the trap)", () => {
		const k = ensureKulfan(generateNACA4("2412")).kulfan!;
		// this is exactly why raw pass-through was wrong: lower is positive here
		for (const w of k.lower_weights) expect(w).toBeGreaterThan(0);
		const cst = toCstConvention(k);
		for (const w of cst.lower_weights) expect(w).toBeLessThan(0);
	});

	test("generated NACA kulfan is now the least-squares fit of its own coordinates", () => {
		const af = generateNACA4("2412");
		// the old hand-tuned table had leading_edge_weight hardcoded to 0.15 and
		// upper_weights[0] = 0.172 exactly; the fit lands elsewhere
		expect(af.kulfan?.leading_edge_weight).not.toBe(0.15);
		expect(af.kulfan?.upper_weights[0]).toBeGreaterThan(0.18);
	});
});
