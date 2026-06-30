/**
 * Parametric sweep value helpers (Re log-spaced, Mach linear)
 */

import { describe, test, expect } from "bun:test";
import { logspace, linspaceStep, MAX_SWEEP_POINTS } from "../../core/sweep";

describe("logspace", () => {
	test("endpoints inclusive, geometric spacing", () => {
		const v = logspace(1e5, 1e7, 3);
		expect(v).toHaveLength(3);
		expect(v[0]).toBeCloseTo(1e5, 0);
		expect(v[2]).toBeCloseTo(1e7, 0);
		expect(v[1]).toBeCloseTo(1e6, 0); // geometric midpoint of 1e5..1e7
	});

	test("ratios between consecutive points are constant (log spacing)", () => {
		const v = logspace(2e5, 3e6, 6);
		const r1 = v[1] / v[0];
		const r2 = v[2] / v[1];
		expect(r2).toBeCloseTo(r1, 6);
	});

	test("caps at MAX_SWEEP_POINTS", () => {
		expect(logspace(1e5, 1e7, 999)).toHaveLength(MAX_SWEEP_POINTS);
	});

	test("degenerate range → single value", () => {
		expect(logspace(1e6, 1e6, 5)).toEqual([1e6]);
		expect(logspace(5e5, 5e5, 1)).toEqual([5e5]);
	});

	test("orders ascending even if min/max swapped", () => {
		const v = logspace(3e6, 2e5, 4);
		expect(v[0]).toBeLessThan(v[v.length - 1]);
	});
});

describe("linspaceStep", () => {
	test("inclusive linear steps", () => {
		expect(linspaceStep(0, 0.5, 0.1)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
	});

	test("caps at MAX_SWEEP_POINTS", () => {
		expect(linspaceStep(0, 100, 0.01).length).toBe(MAX_SWEEP_POINTS);
	});

	test("non-positive step → single endpoint", () => {
		expect(linspaceStep(0, 0.5, 0)).toEqual([0]);
		expect(linspaceStep(0, 0.5, Number.NaN)).toEqual([0]);
	});

	test("swapped min/max handled", () => {
		expect(linspaceStep(0.4, 0.0, 0.2)).toEqual([0, 0.2, 0.4]);
	});
});
