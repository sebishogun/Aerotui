/**
 * Design Compare core — geometry measured from coordinates + diff-table
 * building with good/bad delta direction per metric.
 */

import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import {
	type CompareResult,
	compareRows,
	geometrySummary,
} from "../../tui/design-compare-core";

describe("geometrySummary", () => {
	test("NACA 2412 measures ≈12% thick, ≈2% camber", () => {
		const g = geometrySummary(generateNACA4("2412").coordinates!);
		expect(g.thicknessPct).toBeGreaterThan(11);
		expect(g.thicknessPct).toBeLessThan(13);
		expect(g.camberPct).toBeGreaterThan(1.5);
		expect(g.camberPct).toBeLessThan(2.5);
		expect(g.teGapPct).toBeGreaterThanOrEqual(0);
	});

	test("thicker section measures thicker (0018 vs 0012)", () => {
		const g12 = geometrySummary(generateNACA4("0012").coordinates!);
		const g18 = geometrySummary(generateNACA4("0018").coordinates!);
		expect(g18.thicknessPct).toBeGreaterThan(g12.thicknessPct + 4);
		expect(Math.abs(g12.camberPct)).toBeLessThan(0.2); // symmetric
	});
});

describe("compareRows", () => {
	const res = (CL: number, CD: number): CompareResult => ({
		alpha: 5,
		CL,
		CD,
		CM: -0.05,
		source: "xfoil",
	});
	const gA = geometrySummary(generateNACA4("2412").coordinates!);
	const gB = geometrySummary(generateNACA4("2415").coordinates!);

	test("geometry deltas signed; CL up = good, CD up = bad, L/D up = good", () => {
		const rows = compareRows(gA, gB, res(0.8, 0.008), res(0.9, 0.009));
		const by = (label: string) => rows.find((r) => r.label === label);
		expect(by("t/c max")?.delta.startsWith("+")).toBe(true);
		expect(by("CL")?.tone).toBe("good");
		expect(by("CD")?.tone).toBe("bad");
		// L/D: 100 → 100 → equal-ish; compute real: 0.8/0.008=100, 0.9/0.009=100
		expect(by("L/D")?.tone).toBe("neutral");
		expect(by("CM")?.tone).toBe("neutral");
	});

	test("percent change rendered for CL/CD", () => {
		const rows = compareRows(gA, gB, res(0.8, 0.008), res(0.88, 0.008));
		expect(rows.find((r) => r.label === "CL")?.delta).toContain("%");
		expect(rows.find((r) => r.label === "L/D")?.tone).toBe("good");
	});

	test("missing results degrade to guidance, geometry still compares", () => {
		const rows = compareRows(gA, gB, undefined, res(0.9, 0.009));
		expect(rows.some((r) => r.label === "t/c max")).toBe(true);
		expect(rows.some((r) => r.delta.includes("analyze both"))).toBe(true);
	});

	test("differing conditions are labelled honestly", () => {
		const a = { ...res(0.8, 0.008), alpha: 2 };
		const rows = compareRows(gA, gB, a, res(0.9, 0.009));
		const head = rows.find((r) => r.heading && r.label.startsWith("Analysis"));
		expect(head?.label).toContain("A: α=2°");
		expect(head?.label).toContain("B: α=5°");
	});
});

describe("applyModification refits kulfan (stale-kulfan bug)", () => {
	test("modified geometry carries kulfan of the NEW shape, not the base", async () => {
		const { applyModification } = await import("../../core/geometry");
		const base = generateNACA4("2412");
		const mod = applyModification(base, "camber_scale", { camberFactor: 2 }).airfoil;
		// stale kulfan made NeuralFoil analyze the baseline for ANY modification
		expect(mod.kulfan).toBeDefined();
		expect(mod.kulfan?.lower_weights.join(",")).not.toBe(
			base.kulfan?.lower_weights.join(","),
		);
	});
});
