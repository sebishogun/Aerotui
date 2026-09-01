/**
 * Optimization — preset/design-space integrity plus a tiny end-to-end GA run.
 *
 * Under the test runner the analysis routes to the pure-TS analytical engine
 * (no Python, no subprocess), so a small population/generation run is fast and
 * safe to exercise here.
 */

import { describe, expect, test } from "bun:test";
import {
	OPTIMIZATION_PRESETS,
	createDefaultDesignSpace,
	type DesignSpace,
} from "../../optimization/types";
import { runOptimization } from "../../optimization/optimizer";
import { DEFAULT_ACTIVE_VARIABLES } from "../../optimization/headless";
import { generateNACA4 } from "../../core/airfoil";

const DESIGN_KEYS: (keyof DesignSpace)[] = [
	"thicknessScale",
	"camberScale",
	"thicknessLocation",
	"camberLocation",
	"leRadius",
	"teThickness",
];

describe("OPTIMIZATION_PRESETS", () => {
	test("are non-empty with unique ids", () => {
		expect(OPTIMIZATION_PRESETS.length).toBeGreaterThan(0);
		const ids = OPTIMIZATION_PRESETS.map((p) => p.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("each preset has a sane target and references real design variables", () => {
		for (const p of OPTIMIZATION_PRESETS) {
			expect(p.name.length).toBeGreaterThan(0);
			expect(typeof p.target.objective).toBe("string");
			expect(p.target.objective.length).toBeGreaterThan(0);
			expect(p.target.Re).toBeGreaterThan(0);
			expect(Array.isArray(p.activeVariables)).toBe(true);
			expect(p.activeVariables.length).toBeGreaterThan(0);
			for (const v of p.activeVariables) {
				expect(DESIGN_KEYS).toContain(v as keyof DesignSpace);
			}
		}
	});
});

describe("createDefaultDesignSpace", () => {
	test("defines every design variable with consistent bounds", () => {
		const space = createDefaultDesignSpace();
		for (const key of DESIGN_KEYS) {
			const v = space[key];
			expect(v).toBeDefined();
			expect(v.name.length).toBeGreaterThan(0);
			expect(v.min).toBeLessThan(v.max);
			expect(v.value).toBeGreaterThanOrEqual(v.min);
			expect(v.value).toBeLessThanOrEqual(v.max);
			expect(v.step).toBeGreaterThan(0);
			expect(typeof v.enabled).toBe("boolean");
		}
	});

	test("defaults only enable variables with implemented geometry transforms", () => {
		const space = createDefaultDesignSpace();
		expect(DEFAULT_ACTIVE_VARIABLES).toEqual(["thicknessScale", "camberScale"]);
		expect(space.camberLocation.enabled).toBe(false);
		expect(space.thicknessLocation.enabled).toBe(false);
	});
});

describe("runOptimization (tiny GA smoke run)", () => {
	test("evolves a population and reports a best candidate", async () => {
		const base = generateNACA4("2412");
		const preset = OPTIMIZATION_PRESETS[0];
		const designSpace = createDefaultDesignSpace();

		let best: { fitness: number; airfoil: { name: string } } | null = null;
		let progressCalls = 0;
		let error: Error | null = null;

		await runOptimization(
			base,
			preset.target,
			preset.constraints,
			designSpace,
			{
				onProgress: () => {
					progressCalls++;
				},
				onComplete: (b) => {
					best = b;
				},
				onError: (e) => {
					error = e;
				},
			},
			{ populationSize: 4, maxGenerations: 2, eliteCount: 1 },
		);

		expect(error).toBeNull();
		expect(progressCalls).toBeGreaterThan(0);
		expect(best).not.toBeNull();
		expect(typeof best!.fitness).toBe("number");
		expect(Number.isFinite(best!.fitness)).toBe(true);
		expect(best!.airfoil.name.length).toBeGreaterThan(0);
	});
});
