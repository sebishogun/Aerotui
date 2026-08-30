/**
 * Deterministic simulation tests for the XFOIL retry strategy and the
 * parallel process pool.
 *
 * No real xfoil anywhere: the retry tests script `execute()`'s outcome per
 * attempt (the exact seam the wrapper uses to talk to the binary), and the
 * pool tests spawn fixtures/xfoil/fake-xfoil.sh — a deterministic simulated
 * binary whose behavior is keyed off the ALFA value in its stdin (ok /
 * garbage / die / non-converged). Every failure mode is reproducible.
 */

import { describe, expect, test } from "bun:test";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { XfoilProcessPool } from "../../analysis/xfoil/pool";
import { generateNACA4 } from "../../core/airfoil";

const FAKE = "src/__tests__/fixtures/xfoil/fake-xfoil.sh";

const CONVERGED = [
	"       a =  5.000      CL =  0.8094",
	"      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278",
].join("\n");
const FAILED = " VISCAL:  Convergence failed";

/** Wrapper whose execute() plays a script of outcomes and records commands. */
function scriptedWrapper(script: Array<"ok" | "fail" | "throw">) {
	const w = new XfoilWrapper({ binary: "/bin/true" });
	const sent: string[][] = [];
	let call = 0;
	(w as unknown as { execute(c: string[]): Promise<string> }).execute = (c: string[]) => {
		sent.push(c);
		const mode = script[Math.min(call++, script.length - 1)];
		if (mode === "throw") return Promise.reject(new Error("simulated spawn failure"));
		return Promise.resolve(mode === "ok" ? CONVERGED : FAILED);
	};
	return { w, sent };
}

describe("analyzeWithRetry — scripted simulation", () => {
	test("converges first try → exactly one attempt", async () => {
		const { w, sent } = scriptedWrapper(["ok"]);
		const r = await w.analyzeWithRetry("NACA 2412", { alpha: 5, Re: 1e6 });
		expect(r.converged).toBe(true);
		expect(sent).toHaveLength(1);
	});

	test("fail, fail, converge → three attempts with growing ITER; default strategy never INITs", async () => {
		const { w, sent } = scriptedWrapper(["fail", "fail", "ok"]);
		const r = await w.analyzeWithRetry("NACA 2412", { alpha: 8, Re: 1e6 });
		expect(r.converged).toBe(true);
		expect(sent).toHaveLength(3);
		const iters = sent.map(
			(c) => Number((c.find((l) => l.startsWith("ITER ")) ?? "ITER 0").split(" ")[1]),
		);
		expect(iters[1]).toBeGreaterThan(iters[0]); // iterationMultiplier applied
		expect(iters[2]).toBeGreaterThan(iters[1]);
		// DEFAULT_RETRY_STRATEGY.useAlphaSequence is false — no BLINI by default
		for (const c of sent) expect(c.join("\n")).not.toContain("INIT");
	});

	test("useAlphaSequence strategy adds the BLINI warm-up ALFA + INIT from attempt 3", async () => {
		const { w, sent } = scriptedWrapper(["fail", "fail", "ok"]);
		await w.analyzeWithRetry("NACA 2412", {
			alpha: 8,
			Re: 1e6,
			retryStrategy: {
				maxRetries: 3,
				iterationMultiplier: 1.5,
				alphaInitPerturbation: 2,
				useAlphaSequence: true,
			},
		});
		expect(sent).toHaveLength(3);
		expect(sent[0].join("\n")).not.toContain("INIT"); // first two attempts plain
		expect(sent[1].join("\n")).not.toContain("INIT");
		const third = sent[2].join("\n");
		expect(third).toContain("ALFA 6"); // warm-up at α − perturbation
		expect(third).toContain("INIT");
		expect(third).toContain("ALFA 8"); // then the target alpha
	});

	test("spawn errors are survived like non-convergence", async () => {
		const { w, sent } = scriptedWrapper(["throw", "ok"]);
		const r = await w.analyzeWithRetry("NACA 0012", { alpha: 4, Re: 1e6 });
		expect(r.converged).toBe(true);
		expect(sent).toHaveLength(2);
	});

	test("never converges → returns the last (non-converged) result, attempts capped", async () => {
		const { w, sent } = scriptedWrapper(["fail"]);
		const r = await w.analyzeWithRetry("NACA 0012", {
			alpha: 12,
			Re: 1e6,
			retryStrategy: {
				maxRetries: 2,
				iterationMultiplier: 2,
				useAlphaSequence: true,
				alphaInitPerturbation: 2,
			},
		});
		expect(r.converged).toBe(false);
		expect(sent).toHaveLength(3); // initial + 2 retries, no runaway
	});
});

describe("XfoilProcessPool — deterministic fake binary", () => {
	const af = generateNACA4("0012");

	test("mixed convergence batch: order preserved, non-convergence and garbage don't reject", async () => {
		const pool = new XfoilProcessPool({ workers: 3, xfoilPath: FAKE });
		// alphas pick fake-xfoil behaviors: ok, non-converged, ok, garbage, ok
		const alphas = [1, 88, 2, 66, 3];
		const results = await pool.analyzeMultiple(
			alphas.map((alpha) => ({ airfoil: af, options: { alpha, Re: 1e6 } })),
		);
		await pool.shutdown();
		expect(results).toHaveLength(alphas.length);
		// converged jobs carry the canned coefficients
		expect(results[0].CL).toBeCloseTo(0.8094, 4);
		expect(results[2].CL).toBeCloseTo(0.8094, 4);
		expect(results[4].CL).toBeCloseTo(0.8094, 4);
		// the VISCAL failure must not report converged; garbage yields NaN
		expect(results[1].converged ?? false).toBe(false);
		expect(Number.isNaN(results[3].CL) || results[3].converged === false).toBe(true);
	}, 30000);

	test("a job whose process DIES rejects the batch (pinned semantic: death ≠ non-convergence)", async () => {
		const pool = new XfoilProcessPool({ workers: 2, xfoilPath: FAKE });
		await expect(
			pool.analyzeMultiple([
				{ airfoil: af, options: { alpha: 1, Re: 1e6 } },
				{ airfoil: af, options: { alpha: 77, Re: 1e6 } }, // die mid-run
			]),
		).rejects.toThrow(/exited with code/);
		await pool.shutdown();
	}, 30000);

	test("per-point polar fallback: poison alphas skipped, rest survive sorted", async () => {
		const { XfoilWrapper } = await import("../../analysis/xfoil/wrapper");
		const w = new XfoilWrapper({ binary: FAKE, timeout: 10_000 });
		const r = await (w as any).generatePolarPerPoint(af, [1, 2, 3], 1e6, {}, undefined);
		expect(r.points.map((p: { alpha: number }) => p.alpha)).toEqual([1, 2, 3]);
		expect(r.converged).toBe(true);
		expect(r.convergenceStats.failedAlphas).toEqual([]);

		// 88 = fake VISCAL failure mid-range → recorded failed, neighbours survive
		const r2 = await (w as any).generatePolarPerPoint(af, [87, 88, 89], 1e6, {}, undefined);
		expect(r2.points.map((p: { alpha: number }) => p.alpha)).toEqual([87, 89]);
		expect(r2.converged).toBe(false);
		expect(r2.convergenceStats.failedAlphas).toEqual([88]);
	}, 30000);

	test("a burst larger than the worker count drains without deadlock", async () => {
		const pool = new XfoilProcessPool({ workers: 2, xfoilPath: FAKE });
		const results = await pool.analyzeMultiple(
			Array.from({ length: 12 }, (_, i) => ({
				airfoil: af,
				options: { alpha: (i % 5) + 1, Re: 1e6 },
			})),
		);
		const stats = pool.getStats();
		await pool.shutdown();
		expect(results).toHaveLength(12);
		for (const r of results) expect(r.CL).toBeCloseTo(0.8094, 4);
		// invariant: after draining, every worker is back exactly once — the old
		// double-release bug DUPLICATED workers in the free list (active < 0)
		expect(stats.activeWorkers).toBe(0);
		expect(stats.queuedJobs).toBe(0);
	}, 30000);

	test("in-flight release after shutdown must not repopulate the free list", async () => {
		const pool = new XfoilProcessPool({ workers: 2, xfoilPath: FAKE });
		// ALFA 55 makes the fake sleep 0.5s — the job stays in-flight while we
		// shut the pool down underneath it.
		const slow = pool.analyze(af, { alpha: 55, Re: 1e6 });
		await Bun.sleep(150); // slow job is now running on one worker
		expect(pool.getStats().activeWorkers).toBe(1); // one busy, one idle
		await pool.shutdown();
		const r = await slow; // completes AFTER shutdown → finally → release
		expect(r.CL).toBeCloseTo(0.8094, 4);
		// The shut-down pool must stay empty — the old code pushed the finished
		// worker back into availableWorkers, so a dead pool reported a busy
		// worker (activeWorkers = 1) and the NEXT initialize resurrected it
		// (activeWorkers went negative).
		expect(pool.getStats().activeWorkers).toBe(0);
		// Re-init after a post-shutdown release must not carry the dead worker.
		const again = await pool.analyze(af, { alpha: 1, Re: 1e6 });
		expect(again.CL).toBeCloseTo(0.8094, 4);
		expect(pool.getStats().activeWorkers).toBe(0);
		await pool.shutdown();
	}, 30000);
});
