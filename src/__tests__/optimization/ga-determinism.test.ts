/**
 * GA optimizer determinism + invariants (deterministic simulation).
 *
 * The optimizer draws all its randomness from Math.random; swapping in a
 * seeded PRNG (sim.ts) makes an entire optimization run reproducible: same
 * seed → identical best genome and fitness history, bit for bit. Under
 * NODE_ENV=test the fitness evaluations use the analytical engine, which is
 * pure — so the whole run is a closed deterministic simulation.
 *
 * Invariants pinned: elitism makes best-fitness monotonically non-decreasing;
 * candidates respect the design-space bounds; different seeds explore
 * differently.
 */

import { describe, expect, test } from "bun:test";
import { runOptimization } from "../../optimization/optimizer";
import {
	OPTIMIZATION_PRESETS,
	createDefaultDesignSpace,
	type OptimizationCandidate,
	type OptimizationState,
} from "../../optimization/types";
import { generateNACA4 } from "../../core/airfoil";
import { withSeededRandom } from "../utils/sim";

const PRESET = OPTIMIZATION_PRESETS.find((p) => p.name === "Glider Optimization");
if (!PRESET) throw new Error("Glider Optimization preset missing");

interface RunTrace {
	history: number[];
	best: OptimizationCandidate | null;
	states: OptimizationState[];
}

async function run(seed: number): Promise<RunTrace> {
	return withSeededRandom(seed, async () => {
		const trace: RunTrace = { history: [], best: null, states: [] };
		await new Promise<void>((resolve, reject) => {
			void runOptimization(
				generateNACA4("2412"),
				PRESET!.target,
				PRESET!.constraints,
				createDefaultDesignSpace(),
				{
					onProgress: (s) => {
						trace.states.push(s);
						trace.history = s.history;
						trace.best = s.best;
					},
					onComplete: (best) => {
						trace.best = best;
						resolve();
					},
					onError: reject,
				},
				{ populationSize: 8, maxGenerations: 4, eliteCount: 2, mutationRate: 0.3 },
			);
		});
		return trace;
	});
}

describe("GA determinism (seeded simulation)", () => {
	test("same seed → identical history and best genome", async () => {
		const a = await run(42);
		const b = await run(42);
		expect(a.history).toEqual(b.history);
		expect(a.best?.fitness).toBe(b.best?.fitness);
		expect(a.best?.variables).toEqual(b.best?.variables);
	}, 60000);

	test("elitism: best fitness never decreases across generations", async () => {
		const { history } = await run(7);
		expect(history.length).toBeGreaterThan(1);
		for (let i = 1; i < history.length; i++)
			expect(history[i]).toBeGreaterThanOrEqual(history[i - 1]);
	}, 60000);

	test("candidates stay inside the design-space bounds", async () => {
		const { states } = await run(1234);
		const space = createDefaultDesignSpace();
		const final = states[states.length - 1];
		for (const cand of final.population) {
			for (const [key, v] of Object.entries(cand.variables)) {
				const dv = space[key as keyof typeof space];
				if (!dv || typeof v !== "number") continue;
				expect(v).toBeGreaterThanOrEqual(dv.min - 1e-9);
				expect(v).toBeLessThanOrEqual(dv.max + 1e-9);
			}
		}
	}, 60000);

	test("fitness varies with the genome (guards the GA-is-a-no-op cache collapse)", async () => {
		// The headline bug (pass-9 #1): applyDesignVariables kept the baseline's id +
		// Kulfan, so the analysis cache (keyed on id) returned the baseline result for
		// EVERY candidate and the engines analyzed the baseline Kulfan — one distinct
		// fitness, 1.0000× "improvement". A genome that mutates the geometry MUST move
		// the fitness, so the final population cannot be a single fitness value.
		const { states } = await run(99);
		const final = states[states.length - 1];
		const fits = final.population
			.map((c) => c.fitness)
			.filter((f): f is number => f != null && Number.isFinite(f));
		expect(fits.length).toBeGreaterThan(2);
		const distinct = new Set(fits.map((f) => f.toFixed(4)));
		expect(distinct.size).toBeGreaterThan(1);
	}, 60000);

	test("different seeds explore different populations", async () => {
		const a = await run(1);
		const b = await run(2);
		// The best-fitness HISTORY can tie across seeds (the base airfoil often
		// dominates this small preset), so compare the explored populations:
		// identical variable sets from different seeds would mean the seeded
		// PRNG isn't reaching the GA's randomness at all.
		const vars = (t: RunTrace) =>
			t.states[t.states.length - 1].population.map((c) => c.variables);
		expect(vars(a)).not.toEqual(vars(b));
	}, 60000);
});
