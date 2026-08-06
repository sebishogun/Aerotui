/**
 * Headless optimizer driver — the shared path the CLI `optimize` command and the
 * MCP `optimize_airfoil` tool both call (so they behave like the TUI panel). Small
 * GA (2 gens × 4 pop) to keep it fast; the analytical engine is the fallback.
 */
import { describe, expect, test } from "bun:test";
import { createAirfoil } from "../../core/airfoil";
import { runOptimizationHeadless } from "../../optimization/headless";

describe("runOptimizationHeadless", () => {
	test("runs a preset and returns a best candidate with geometry + fitness", async () => {
		const base = createAirfoil("NACA 2412");
		const res = await runOptimizationHeadless(base, {
			preset: "cruise-efficiency",
			maxGenerations: 2,
			populationSize: 4,
		});
		expect(res.activeVariables.length).toBeGreaterThan(0);
		expect(Number.isFinite(res.best.fitness)).toBe(true);
		expect(res.bestAirfoil.coordinates?.x.length ?? 0).toBeGreaterThan(10);
		expect(res.history.length).toBeGreaterThanOrEqual(1);
		expect(res.improvementRatio).toBeGreaterThan(0);
		expect(res.target.objective).toBe("maximize_ld");
	}, 30000);

	test("explicit objective overrides the default; only requested variables are active", async () => {
		const base = createAirfoil("NACA 0012");
		const res = await runOptimizationHeadless(base, {
			objective: "minimize_drag",
			targetCL: 0.3,
			Re: 2e6,
			activeVariables: ["thicknessScale"],
			maxGenerations: 2,
			populationSize: 4,
		});
		expect(res.target.objective).toBe("minimize_drag");
		expect(res.activeVariables).toEqual(["thicknessScale"]);
	}, 30000);

	test("rejects an unknown preset", async () => {
		const base = createAirfoil("NACA 2412");
		await expect(runOptimizationHeadless(base, { preset: "nope" })).rejects.toThrow(/preset/i);
	});
});
