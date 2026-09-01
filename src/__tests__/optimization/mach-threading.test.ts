/**
 * Finding: optimizer ignored OptimizationTarget.Mach — every candidate was
 * evaluated at Mach 0 (analyzeAirfoil/generateAirfoilPolar have no Mach
 * parameter), even for presets that advertise Mach 0.3 (min-drag).
 *
 * Regression: with a fixed seed the GA population is identical across runs,
 * so the ONLY difference between a Mach-0.3 run and a Mach-0 run is the
 * conditions each candidate is analyzed at. The analytical engine applies
 * Prandtl-Glauert for Mach > 0.1 (CD_0.3 = CD_0 / sqrt(1-0.3²) < CD_0), so a
 * minimize_drag run MUST produce different per-candidate drags → different
 * fitness history and best result. Old code: both runs identical (RED).
 */

import { describe, expect, test } from "bun:test";
import { runOptimization } from "../../optimization/optimizer";
import {
	createDefaultDesignSpace,
	type OptimizationCandidate,
	type OptimizationTarget,
} from "../../optimization/types";
import { generateNACA4 } from "../../core/airfoil";
import { analyzeAirfoil } from "../../analysis";
import { withSeededRandom } from "../utils/sim";

interface MachRun {
	history: number[];
	best: OptimizationCandidate | null;
}

async function runAtMach(mach: number, seed: number): Promise<MachRun> {
	const base = generateNACA4("2412");
	const target: OptimizationTarget = {
		objective: "minimize_drag",
		targetCL: 0.3,
		Re: 1e6,
		Mach: mach,
	};
	const space = createDefaultDesignSpace();

	const trace: MachRun = { history: [], best: null };
	await withSeededRandom(seed, async () => {
		await new Promise<void>((resolve, reject) => {
			void runOptimization(
				base,
				target,
				{ minThickness: 0.08, maxThickness: 0.15 },
				space,
				{
					onProgress: (s) => {
						trace.history = s.history;
						trace.best = s.best;
					},
					onComplete: (b) => {
						trace.best = b;
						resolve();
					},
					onError: reject,
				},
				{ populationSize: 6, maxGenerations: 3, eliteCount: 1 },
			);
		});
	});
	return trace;
}

describe("optimizer Mach threading", () => {
	test("candidate evaluation uses target.Mach: Mach 0.3 vs Mach 0 runs differ", async () => {
		const high = await runAtMach(0.3, 7);
		const zero = await runAtMach(0.0, 7);

		expect(high.history.length).toBeGreaterThan(0);
		// Same seed → same population; the ONLY difference is the Mach each
		// candidate is evaluated at. Identical histories = Mach silently dropped.
		expect(high.history).not.toEqual(zero.history);
	}, 60000);

	test("the analysis chain (wrapper → service → router → engine) honors Mach", async () => {
		// Prandtl-Glauert at Mach 0.3 scales CL and CD up by 1/β vs Mach 0 for
		// the SAME airfoil — proving the Mach parameter survives every hop the
		// optimizer's evaluation travels.
		const af = generateNACA4("2412");
		const at0 = await analyzeAirfoil(af, 0.727, 1e6, 0);
		const at03 = await analyzeAirfoil(af, 0.727, 1e6, 0.3);

		expect(at03.CL).toBeGreaterThan(at0.CL);
		expect(at03.CD).toBeGreaterThan(at0.CD);
	}, 60000);
});