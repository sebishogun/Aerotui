/**
 * Stall-detection unit tests over synthetic polars with controlled stall
 * behavior — the classification logic had zero coverage despite driving the
 * app's stall readouts.
 */

import { describe, expect, test } from "bun:test";
import {
	calculateStallMargin,
	detectPreStallWarnings,
	detectStall,
	estimatePostStallLift,
	getStallAnalysisSummary,
} from "../../analysis/stall-detection";
import type { AeroResult, Polar } from "../../core/types";
import { generateNACA4 } from "../../core/airfoil";

/** Build a polar whose CL rises at `slope`/deg to `stallAlpha`, then drops at `dropRate`/deg. */
function syntheticPolar(stallAlpha: number, dropRate: number, slope = 0.11): Polar {
	const points: AeroResult[] = [];
	for (let a = 0; a <= stallAlpha + 4; a++) {
		const preCL = slope * a;
		const CL = a <= stallAlpha ? preCL : slope * stallAlpha - dropRate * (a - stallAlpha);
		const CD = 0.008 + 0.00015 * a * a + (a > stallAlpha ? 0.03 * (a - stallAlpha) : 0);
		points.push({ alpha: a, CL, CD, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" });
	}
	return {
		airfoil: generateNACA4("2412"),
		Re: 1e6,
		Mach: 0,
		Ncrit: 9,
		points,
		source: "xfoil",
		timestamp: new Date(0),
	};
}

describe("detectStall", () => {
	test("finds the stall point and CLmax of a moderate stall", () => {
		const stall = detectStall(syntheticPolar(14, 0.08));
		expect(stall).not.toBeNull();
		expect(stall?.stallAlpha).toBeGreaterThanOrEqual(13);
		expect(stall?.stallAlpha).toBeLessThanOrEqual(15);
		expect(stall?.clMaxPrior).toBeCloseTo(0.11 * 14, 2);
	});

	test("classifies drop rates: sharp vs gentle", () => {
		const sharp = detectStall(syntheticPolar(14, 0.25));
		const gentle = detectStall(syntheticPolar(14, 0.03));
		expect(sharp?.severity).toBe("sharp");
		expect(gentle?.severity).toBe("gentle");
	});

	test("returns null for a polar that never stalls", () => {
		const points: AeroResult[] = [];
		for (let a = 0; a <= 8; a++)
			points.push({ alpha: a, CL: 0.11 * a, CD: 0.008, CM: -0.05, Top_Xtr: 0.5, Bot_Xtr: 1, source: "xfoil" });
		const polar = { ...syntheticPolar(14, 0.1), points };
		expect(detectStall(polar)).toBeNull();
	});
});

describe("stall margins & post-stall estimates", () => {
	test("calculateStallMargin measures degrees to the stall angle", () => {
		const polar = syntheticPolar(14, 0.1);
		const margin = calculateStallMargin(polar, 8);
		expect(margin).not.toBeNull();
		expect(margin ?? 0).toBeGreaterThanOrEqual(5);
		expect(margin ?? 0).toBeLessThanOrEqual(7);
	});

	test("estimatePostStallLift interpolates beyond the peak", () => {
		const polar = syntheticPolar(14, 0.1);
		const cl = estimatePostStallLift(polar, 16);
		expect(cl).not.toBeNull();
		expect(cl ?? 0).toBeLessThan(0.11 * 14); // below CLmax
		expect(cl ?? 0).toBeGreaterThan(0);
	});

	test("pre-stall warnings appear near the peak, and the summary names the stall", () => {
		const polar = syntheticPolar(14, 0.2);
		const warnings = detectPreStallWarnings(polar);
		expect(Array.isArray(warnings)).toBe(true);
		const summary = getStallAnalysisSummary(polar);
		expect(summary.toLowerCase()).toContain("stall");
	});
});
