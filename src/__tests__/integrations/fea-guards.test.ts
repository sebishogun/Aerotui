/**
 * FEA mesher-robustness guards — spar chordwise location is capped short of the
 * thin trailing edge so an aft spar clamps instead of crashing the mesher.
 */

import { describe, expect, test } from "bun:test";
import {
	MAX_SPAR_CHORD,
	isChordwisePart,
	safePartLocation,
} from "../../integrations/openvsp/fea";

describe("isChordwisePart", () => {
	test("spars and poly-spars are chordwise", () => {
		expect(isChordwisePart("spar")).toBe(true);
		expect(isChordwisePart("polyspar")).toBe(true);
	});

	test("ribs and other parts are not", () => {
		expect(isChordwisePart("rib")).toBe(false);
		expect(isChordwisePart("ribarray")).toBe(false);
		expect(isChordwisePart("slice")).toBe(false);
	});
});

describe("safePartLocation", () => {
	test("caps a spar at MAX_SPAR_CHORD to avoid the thin-TE crash", () => {
		expect(safePartLocation("spar", 0.8)).toBe(MAX_SPAR_CHORD);
		expect(safePartLocation("spar", 0.99)).toBe(MAX_SPAR_CHORD);
		expect(safePartLocation("polyspar", 0.7)).toBe(MAX_SPAR_CHORD);
	});

	test("leaves a forward spar untouched", () => {
		expect(safePartLocation("spar", 0.3)).toBe(0.3);
		expect(safePartLocation("spar", MAX_SPAR_CHORD)).toBe(MAX_SPAR_CHORD);
	});

	test("ribs may sit anywhere along the span [0,1]", () => {
		expect(safePartLocation("rib", 0.8)).toBe(0.8);
		expect(safePartLocation("rib", 1.0)).toBe(1.0);
	});

	test("clamps below zero for every part type", () => {
		expect(safePartLocation("spar", -0.2)).toBe(0);
		expect(safePartLocation("rib", -1)).toBe(0);
	});

	test("clamps a rib above one back to one", () => {
		expect(safePartLocation("rib", 1.5)).toBe(1);
	});

	test("MAX_SPAR_CHORD stays forward of mid-chord", () => {
		expect(MAX_SPAR_CHORD).toBeGreaterThan(0);
		expect(MAX_SPAR_CHORD).toBeLessThan(0.5);
	});
});
