/**
 * Tests for NeuralFoil vs. XFOIL Side-by-Side Validation (`src/analysis/engine-validation.ts`).
 */

import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import type { Polar } from "../../core/types";
import {
	comparePolars,
	runEngineValidation,
} from "../../analysis/engine-validation";

function makePolar(
	source: "neuralfoil" | "xfoil" | "analytical",
	points: Array<{
		alpha: number;
		CL: number;
		CD: number;
		CM: number;
		confidence?: number;
		converged?: boolean;
	}>,
): Polar {
	return {
		airfoil: generateNACA4("2412"),
		Re: 1_000_000,
		Mach: 0,
		Ncrit: 9,
		source,
		timestamp: new Date("2026-12-19T10:00:00Z"),
		points: points.map((p) => ({
			alpha: p.alpha,
			CL: p.CL,
			CD: p.CD,
			CM: p.CM,
			Top_Xtr: 0.4,
			Bot_Xtr: 0.9,
			source,
			converged: p.converged ?? true,
			analysis_confidence: p.confidence,
		})),
	};
}

describe("comparePolars", () => {
	test("computes exact ΔCL, drag counts, RMSE, confidence, and EXCELLENT verdict on tight match", () => {
		const nf = makePolar("neuralfoil", [
			{ alpha: 0, CL: 0.21, CD: 0.0055, CM: -0.05, confidence: 0.96 },
			{ alpha: 4, CL: 0.65, CD: 0.0068, CM: -0.048, confidence: 0.94 },
			{ alpha: 8, CL: 1.07, CD: 0.0102, CM: -0.042, confidence: 0.9 },
		]);
		const xf = makePolar("xfoil", [
			{ alpha: 0, CL: 0.2, CD: 0.0052, CM: -0.05 },
			{ alpha: 4, CL: 0.64, CD: 0.0065, CM: -0.049 },
			{ alpha: 8, CL: 1.05, CD: 0.0098, CM: -0.041 },
		]);

		const report = comparePolars(nf, xf);
		expect(report.matchedPoints).toBe(3);
		expect(report.xfoilCoveragePct).toBeCloseTo(100, 1);
		expect(report.verdict).toBe("excellent");
		expect(report.rmseCL).toBeLessThan(0.02);
		expect(report.meanAbsDragCounts).toBeCloseTo((3 + 3 + 4) / 3, 1);
		expect(report.meanConfidence).toBeCloseTo((0.96 + 0.94 + 0.9) / 3, 3);
		expect(report.minConfidence).toBeCloseTo(0.9, 3);
		expect(report.deltaCLmax).toBeCloseTo(0.02, 4);
	});

	test("classifies large disagreement as divergent and skips unconverged XFOIL points", () => {
		const nf = makePolar("neuralfoil", [
			{ alpha: 0, CL: 0.4, CD: 0.015, CM: -0.08, confidence: 0.45 },
			{ alpha: 4, CL: 0.9, CD: 0.022, CM: -0.09, confidence: 0.4 },
		]);
		const xf = makePolar("xfoil", [
			{ alpha: 0, CL: 0.1, CD: 0.006, CM: -0.05, converged: true },
			{ alpha: 4, CL: 0.6, CD: 0.007, CM: -0.05, converged: false },
		]);

		const report = comparePolars(nf, xf);
		expect(report.matchedPoints).toBe(1);
		expect(report.verdict).toBe("divergent");
		expect(report.maxAbsDeltaCL).toBeCloseTo(0.3, 4);
		expect(report.meanAbsDragCounts).toBeCloseTo(90, 1);
	});
});

describe("runEngineValidation", () => {
	const airfoil = generateNACA4("2412");
	const cond = {
		Re: 1_000_000,
		Mach: 0,
		Ncrit: 9,
		alphaMin: 0,
		alphaMax: 8,
		alphaStep: 4,
	};

	test("reports XFOIL unavailable honestly while returning NeuralFoil baseline", async () => {
		const nf = makePolar("neuralfoil", [
			{ alpha: 0, CL: 0.21, CD: 0.0055, CM: -0.05, confidence: 0.95 },
		]);
		const outcome = await runEngineValidation(airfoil, cond, {
			isXfoilAvailable: async () => false,
			runPolar: async (_af, _range, _re, cfg) => {
				expect(cfg.engine).toBe("neuralfoil");
				return nf;
			},
		});

		expect(outcome.ok).toBe(false);
		expect(outcome.xfoilAvailable).toBe(false);
		expect(outcome.nfPolar).toBe(nf);
		expect(outcome.xfPolar).toBeNull();
		expect(outcome.reason).toContain("XFOIL");
	});

	test("runs both NeuralFoil and XFOIL (no silent fallback) and returns full report", async () => {
		const nf = makePolar("neuralfoil", [
			{ alpha: 0, CL: 0.21, CD: 0.0055, CM: -0.05, confidence: 0.95 },
			{ alpha: 4, CL: 0.65, CD: 0.0068, CM: -0.048, confidence: 0.92 },
		]);
		const xf = makePolar("xfoil", [
			{ alpha: 0, CL: 0.2, CD: 0.0053, CM: -0.05 },
			{ alpha: 4, CL: 0.64, CD: 0.0066, CM: -0.049 },
		]);

		const calls: Array<{ engine?: string; fallback?: boolean }> = [];
		const outcome = await runEngineValidation(airfoil, cond, {
			isXfoilAvailable: async () => true,
			runPolar: async (_af, _range, _re, cfg) => {
				calls.push({ engine: cfg.engine, fallback: cfg.fallbackToNeuralFoil });
				return cfg.engine === "xfoil" ? xf : nf;
			},
		});

		expect(outcome.ok).toBe(true);
		expect(outcome.xfoilAvailable).toBe(true);
		expect(outcome.report?.verdict).toBe("excellent");
		expect(calls).toEqual([
			{ engine: "neuralfoil", fallback: undefined },
			{ engine: "xfoil", fallback: false },
		]);
	});
});
