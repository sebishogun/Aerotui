/**
 * Parametric sweep value helpers (Re log-spaced, Mach linear)
 */

import { describe, test, expect } from "bun:test";
import { logspace, linspaceStep, MAX_SWEEP_POINTS } from "../../core/sweep";
import * as sweeps from "../../core/sweep";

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

describe("polar work budget", () => {
	const range = { start: 0, end: 2, step: 1 };
	test("accepts exactly 1000 points, rejecting rather than truncating the next", () => {
		expect(sweeps.polarAlphas({ start: 0, end: 999, step: 1 })).toHaveLength(1000);
		expect(() => sweeps.polarAlphas({ start: 0, end: 1000, step: 1 })).toThrow(/1000/);
	});
	test("validates the Cartesian product before copying explicit angles", () => {
		expect(sweeps.polarAlphas(range, Array(500).fill(0), 2)).toHaveLength(500);
		expect(() => sweeps.polarAlphas(range, Array(501).fill(0), 2)).toThrow(/1000/);
		const oversized = new Proxy(Array(1001).fill(0), {
			get(target, key, receiver) {
				if (key === "0") throw new Error("scanned rejected list");
				return Reflect.get(target, key, receiver);
			},
		});
		expect(() => sweeps.polarAlphas(range, oversized)).toThrow(/1000/);
	});
	test("explicit precedence, duplicates and owned snapshot are preserved", () => {
		const input = [2, 0, 0];
		const output = sweeps.polarAlphas({ start: 99, end: -99, step: 0 }, input);
		expect(output).toEqual(input);
		expect(output).not.toBe(input);
		input[0] = 88;
		expect(output).toEqual([2, 0, 0]);
	});
	test("finite legacy zero/negative steps, descending ranges and empty lists survive", () => {
		expect(sweeps.polarAlphas({ ...range, step: 0 })).toEqual([0]);
		expect(sweeps.polarAlphas({ ...range, step: -1 })).toEqual([0]);
		expect(sweeps.polarAlphas({ start: 2, end: 0, step: 1 })).toEqual([]);
		expect(sweeps.polarAlphas(range, [])).toEqual([0, 1, 2]);
		expect(sweeps.polarAlphas(range, undefined, 0)).toEqual([]);
	});
	test("empty polars do not bypass row bounds", () => {
		expect(() => sweeps.polarAlphas({ start: 2, end: 0, step: 1 }, undefined, 1001)).toThrow(/1000/);
	});
	test("non-finite and non-progressing ranges cannot enter dispatch", () => {
		for (const value of [Number.NaN, Infinity, -Infinity]) {
			expect(() => sweeps.polarAlphas({ ...range, end: value })).toThrow(/finite/);
			expect(() => sweeps.polarAlphas(range, [0, value])).toThrow(/finite/);
		}
		expect(() => sweeps.polarAlphas({ start: 1e20, end: 1e20 + 1e10, step: 1 })).toThrow(/progress/);
		// Subtraction would overflow, but bounded stepping can still represent both endpoints.
		expect(sweeps.polarAlphas({ start: -1e308, end: 1e308, step: 1e308 })).toEqual([-1e308, 0, 1e308]);
	});
	test("fractional endpoints retain repeated-addition semantics", () => {
		expect(sweeps.polarAlphas({ start: 0, end: 0.3, step: 0.1 })).toEqual([0, 0.1, 0.2]);
		expect(sweeps.polarAlphas({ start: 1e20, end: 1e20, step: 1 })).toEqual([1e20]);
		expect(sweeps.polarAlphas({ start: 1e308, end: 1.7e308, step: 1e308 })).toEqual([1e308]);
	});
});
