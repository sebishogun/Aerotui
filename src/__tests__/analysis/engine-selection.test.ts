/**
 * Engine-selection tests — pins WHICH engine answers an analysis request.
 *
 * The default-engine policy (selectEngine in core/polar.ts): an explicit
 * non-auto engine always wins; inverse design requires XFOIL; otherwise the
 * "auto" default routes to NeuralFoil, which under NODE_ENV=test (bridge
 * disabled) transparently degrades to the pure-TS analytical estimate with an
 * honest `source` tag. A regression here silently changes every number the
 * app shows, so the routing table is pinned explicitly.
 */

import { describe, expect, spyOn, test } from "bun:test";
import { analyze, generatePolar, generatePolarSweep, selectEngine } from "../../analysis/router";
import { AnalysisService } from "../../analysis";
import { generateNACA4 } from "../../core/airfoil";
import type { AnalysisConfig } from "../../core/types";
import { getAnalysisCache } from "../../analysis/cache";
import { NeuralFoilEngine } from "../../analysis/neuralfoil/engine";
import * as router from "../../analysis/router";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";
import * as airfoils from "../../core/airfoil";

describe("selectEngine routing table", () => {
	test("auto (the default) routes to NeuralFoil", () => {
		expect(selectEngine({}, 1)).toBe("neuralfoil");
		expect(selectEngine({ engine: "auto" }, 1)).toBe("neuralfoil");
	});

	test("an explicit engine always wins", () => {
		expect(selectEngine({ engine: "xfoil" }, 1)).toBe("xfoil");
		expect(selectEngine({ engine: "neuralfoil" }, 1)).toBe("neuralfoil");
		expect(selectEngine({ engine: "analytical" }, 1)).toBe("analytical");
	});

	test("inverse design requires XFOIL under auto", () => {
		expect(selectEngine({}, 1, true)).toBe("xfoil");
	});

	test("explicit engine outranks even the inverse-design requirement", () => {
		// Pinned actual behavior: inverse callers must not pass an engine.
		expect(selectEngine({ engine: "neuralfoil" }, 1, true)).toBe("neuralfoil");
	});

	test("large batches route to NeuralFoil for speed", () => {
		expect(selectEngine({}, 50)).toBe("neuralfoil");
	});
});

describe("AnalysisService end-to-end routing (test env: bridge disabled)", () => {
	const service = new AnalysisService();
	const af = generateNACA4("2412");

	test("auto default degrades to the analytical engine and tags it honestly", async () => {
		const r = await service.analyze(af, 5, 1e6);
		expect(r.source).toBe("analytical");
		expect(r.CL).toBeGreaterThan(0); // cambered section lifts at α = 5°
		expect(Number.isFinite(r.CD)).toBe(true);
	});

	test("repeat requests hit the cache (same key → same result)", async () => {
		const a = await service.analyze(af, 3, 1e6);
		const b = await service.analyze(af, 3, 1e6);
		expect(b).toEqual(a);
	});

	test("a close two-point Mach sweep computes each labelled condition", async () => {
		const cache = getAnalysisCache();
		cache.clear();
		const dispatch = spyOn(NeuralFoilEngine.prototype, "analyzeAirfoil").mockImplementation(
			(_airfoil, alpha, _Re, Mach = 0) => ({
				alpha, CL: Mach, CD: 0.01, CM: 0, Top_Xtr: 1, Bot_Xtr: 1,
				source: "analytical", analysis_confidence: 1,
			}),
		);
		try {
			const polar = await service.generateMachSweep(
				af, 5, 1e6, { min: 0.1001, max: 0.1002, step: 0.0001 }, { engine: "analytical" },
			);
			expect(polar.points.map(p => p.Mach)).toEqual([0.1001, 0.1002]);
			expect(polar.points.map(p => p.CL)).toEqual([0.1001, 0.1002]);
			expect(dispatch).toHaveBeenCalledTimes(2);
			await service.analyze(af, 5, 1e6, { engine: "analytical", Mach: 0.1002 });
			expect(dispatch).toHaveBeenCalledTimes(2);
		} finally {
			dispatch.mockRestore();
			cache.clear();
		}
	});

	test("model-size changes reach dispatch rather than an earlier model's cache", async () => {
		const cache = getAnalysisCache();
		cache.clear();
		const dispatch = spyOn(router, "analyze").mockImplementation(async (_airfoil, conditions, config) => ({
			alpha: Number(conditions.alpha),
			CL: config?.modelSize === "small" ? 0.1 : 0.2,
			CD: 0.01, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, source: "neuralfoil",
		}));
		try {
			const small = await service.analyze(af, 5, 1e6, { engine: "neuralfoil", modelSize: "small" });
			const large = await service.analyze(af, 5, 1e6, { engine: "neuralfoil", modelSize: "large" });
			expect(small.CL).toBe(0.1);
			expect(large.CL).toBe(0.2);
			expect(dispatch).toHaveBeenCalledTimes(2);
			expect((await service.analyze(af, 5, 1e6, { engine: "neuralfoil" })).CL).toBe(0.2);
			expect(dispatch).toHaveBeenCalledTimes(2);
		} finally {
			dispatch.mockRestore();
			cache.clear();
		}
	});

	test("analytical requests still share hits when only ignored model/fallback settings change", async () => {
		const cache = getAnalysisCache();
		cache.clear();
		const dispatch = spyOn(NeuralFoilEngine.prototype, "analyzeAirfoil").mockReturnValue({
			alpha: 5, CL: 0.5, CD: 0.01, CM: 0, Top_Xtr: 1, Bot_Xtr: 1,
			source: "analytical", analysis_confidence: 1,
		});
		try {
			await service.analyze(af, 5, 1e6, { engine: "analytical", modelSize: "small", fallbackToNeuralFoil: true });
			await service.analyze(af, 5, 1e6, { engine: "analytical", modelSize: "large", fallbackToNeuralFoil: false });
			await service.analyze(af, 5, 1e6, { engine: "auto", autoEngine: "analytical", modelSize: "small" });
			await service.analyze(af, 5, 1e6, { engine: "auto", autoEngine: "analytical", modelSize: "large", fallbackToNeuralFoil: true });
			expect(dispatch).toHaveBeenCalledTimes(2); // one explicit + one automatic identity
		} finally {
			dispatch.mockRestore();
			cache.clear();
		}
	});

	test("disabling fallback retries XFOIL instead of reusing cached fallback", async () => {
		const cache = getAnalysisCache();
		cache.clear();
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 5, CL: 0, CD: 0.01, CDp: 0, CM: 0,
			Top_Xtr: 1, Bot_Xtr: 1, converged: false,
		});
		const warning = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const fallback = await service.analyze(af, 5, 1e6, { engine: "xfoil", fallbackToNeuralFoil: true });
			const strict = await service.analyze(af, 5, 1e6, { engine: "xfoil", fallbackToNeuralFoil: false });
			expect(fallback.source).toBe("analytical");
			expect(strict.source).toBe("xfoil");
			expect(strict.converged).toBe(false);
			expect(dispatch).toHaveBeenCalledTimes(2);
			await service.analyze(af, 5, 1e6, { engine: "xfoil" });
			expect(dispatch).toHaveBeenCalledTimes(2);
		} finally {
			dispatch.mockRestore();
			warning.mockRestore();
			cache.clear();
		}
	});

	test("generatePolar routes every point through the same default chain", async () => {
		const polar = await service.generatePolar(af, { start: 0, end: 4, step: 1 }, 1e6);
		expect(polar.points).toHaveLength(5);
		for (const p of polar.points) expect(p.source).toBe("analytical");
		expect(polar.points.map((p) => p.alpha)).toEqual([0, 1, 2, 3, 4]);
	});
});

describe("generatePolar threads Mach/Ncrit into per-point conditions (audit #194)", () => {
	test("polar carries config Mach + Ncrit honestly", async () => {
		const { generatePolar } = await import("../../analysis/router");
		const { generateNACA4 } = await import("../../core/airfoil");
		const polar = await generatePolar(
			generateNACA4("2412"),
			{ start: 0, end: 2, step: 1 },
			1e6,
			{ engine: "analytical", Mach: 0.3, Ncrit: 7 },
		);
		expect(polar.Mach).toBe(0.3); // was hardcoded 0
		expect(polar.Ncrit).toBe(7);
		expect(polar.points.length).toBe(3);
	});

	test("step=0 does not hang (was an infinite loop) — returns a single point", async () => {
		const { generatePolar } = await import("../../analysis/router");
		const { generateNACA4 } = await import("../../core/airfoil");
		const polar = await generatePolar(generateNACA4("0012"), { start: 0, end: 10, step: 0 }, 1e6, {
			engine: "analytical",
		});
		expect(polar.points.length).toBe(1);
	});

	test("a tiny step rejects excess work rather than silently truncating the polar", async () => {
		const { generatePolar } = await import("../../analysis/router");
		const { generateNACA4 } = await import("../../core/airfoil");
		await expect(generatePolar(generateNACA4("0012"), { start: 0, end: 10, step: 1e-4 }, 1e6, {
			engine: "analytical",
		})).rejects.toThrow(/1000/);
	});
});

describe("analysis work admission before fitting or dispatch", () => {
	const af = generateNACA4("0012");
	const range = { start: 0, end: 2, step: 1 };

	test("1,001 explicit angles reject before fitting or XFOIL dispatch", async () => {
		const fit = spyOn(airfoils, "ensureKulfan");
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const error = await generatePolar(af, range, 1e6, {
				engine: "xfoil", alphas: Array(1001).fill(0),
			}).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(fit).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("1000");
		} finally { fit.mockRestore(); dispatch.mockRestore(); }
	});

	test("aggregate alpha/Re work rejects before the first polar dispatch", async () => {
		const fit = spyOn(airfoils, "ensureKulfan");
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const error = await generatePolarSweep(af, { start: 0, end: 500, step: 1 }, [1e6, 2e6], {
				engine: "xfoil",
			}).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(fit).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("1000");
		} finally { fit.mockRestore(); dispatch.mockRestore(); }
	});

	test("all Reynolds values are checked before the first polar", async () => {
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const error = await generatePolarSweep(af, range, [1e6, -1], {
				engine: "xfoil",
			}).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("Reynolds");
		} finally { dispatch.mockRestore(); }
	});

	test("non-finite explicit angles reject before XFOIL dispatch", async () => {
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const error = await generatePolar(af, range, 1e6, {
				engine: "xfoil", alphas: [0, Number.POSITIVE_INFINITY],
			}).then(() => null, (cause: unknown) => cause);
			expect(dispatch).toHaveBeenCalledTimes(0);
			expect(String(error)).toContain("finite");
		} finally { dispatch.mockRestore(); }
	});

	test("the exact aggregate ceiling is accepted without deduplicating angles", async () => {
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const polars = await generatePolarSweep(af, range, [1e6, 2e6], {
				engine: "xfoil", alphas: Array(500).fill(0),
			});
			expect(polars.map(polar => polar.points.length)).toEqual([500, 500]);
			expect(dispatch).toHaveBeenCalledTimes(1000);
		} finally { dispatch.mockRestore(); }
	});

	for (const mutation of ["append", "replace"] as const) test(`sweeps retain the admitted Reynolds snapshot across ${mutation}`, async () => {
		const rows = [1e6, 2e6];
		let entered!: () => void;
		let release!: () => void;
		const started = new Promise<void>(resolve => { entered = resolve; });
		const gate = new Promise<void>(resolve => { release = resolve; });
		let first = true;
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockImplementation(async () => {
			if (first) { first = false; entered(); await gate; }
			return { alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true };
		});
		const running = generatePolarSweep(af, range, rows, {
			engine: "xfoil", alphas: Array(500).fill(0),
		});
		const settled = running.then(value => ({ value }), (error: unknown) => ({ error }));
		try {
			await Promise.race([started, settled.then(() => { throw new Error("sweep settled before fixture gate"); })]);
			if (mutation === "append") rows.push(3e6);
			else rows[1] = -1;
			release();
			const result = await settled;
			expect("error" in result ? String(result.error) : null).toBeNull();
			expect(dispatch).toHaveBeenCalledTimes(1000);
			if ("value" in result) expect(result.value.map(polar => polar.Re)).toEqual([1e6, 2e6]);
		} finally { release(); await settled; dispatch.mockRestore(); }
	});

	test("resolved empty sweeps do not reread a range mutated across awaits", async () => {
		const mutableRange = { start: 2, end: 0, step: 1 };
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockResolvedValue({
			alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true,
		});
		try {
			const running = generatePolarSweep(af, mutableRange, [1e6, 2e6, 3e6], { engine: "xfoil" });
			mutableRange.start = 0;
			mutableRange.end = 999;
			const polars = await running;
			expect(polars.map(polar => polar.points.length)).toEqual([0, 0, 0]);
			expect(dispatch).toHaveBeenCalledTimes(0);
		} finally { dispatch.mockRestore(); }
	});

	test("batch abort between Reynolds rows prevents the next polar", async () => {
		const controller = new AbortController();
		let entered!: () => void;
		let release!: () => void;
		const started = new Promise<void>(resolve => { entered = resolve; });
		const gate = new Promise<void>(resolve => { release = resolve; });
		const dispatch = spyOn(XfoilWrapper.prototype, "analyzeWithRetry").mockImplementation(async () => {
			entered();
			await gate;
			return { alpha: 0, CL: 0, CD: 0.01, CDp: 0, CM: 0, Top_Xtr: 1, Bot_Xtr: 1, converged: true };
		});
		const settled = generatePolarSweep(af, { start: 0, end: 0, step: 1 }, [1e6, 2e6], {
			engine: "xfoil", signal: controller.signal,
		}).then(value => ({ value }), (error: unknown) => ({ error }));
		try {
			await Promise.race([started, settled.then(() => { throw new Error("batch settled before fixture gate"); })]);
			controller.abort(new Error("cancel between Reynolds rows"));
			release();
			const result = await settled;
			expect(dispatch).toHaveBeenCalledTimes(1);
			expect("error" in result ? result.error : null).toBe(controller.signal.reason);
		} finally { release(); await settled; dispatch.mockRestore(); }
	});

	test("service rejects oversized work before fitting coordinates", async () => {
		const fit = spyOn(airfoils, "ensureKulfan");
		try {
			await expect(new AnalysisService().generatePolar(
				af, range, 1e6, 0, { engine: "analytical", alphas: Array(1001).fill(0) },
			)).rejects.toThrow(/1000/);
			expect(fit).toHaveBeenCalledTimes(0);
		} finally { fit.mockRestore(); }
	});

	test("router retains finite nonpositive-step and descending-range compatibility", async () => {
		for (const step of [0, -1]) {
			expect((await generatePolar(af, { ...range, step }, 1e6, { engine: "analytical" })).points).toHaveLength(1);
		}
		expect((await generatePolar(af, { start: 2, end: 0, step: 1 }, 1e6, { engine: "analytical" })).points).toEqual([]);
	});
});

describe("configurable auto + CFD engine (registry overhaul)", () => {
	test("auto resolves to the configured autoEngine, not hardcoded neuralfoil", async () => {
		const { selectEngine } = await import("../../analysis/router");
		expect(selectEngine({ engine: "auto", autoEngine: "xfoil" }, 1)).toBe("xfoil");
		expect(selectEngine({ engine: "auto", autoEngine: "analytical" }, 1)).toBe("analytical");
		expect(selectEngine({ engine: "auto" }, 1)).toBe("neuralfoil"); // default
	});
	test("legacy or malformed auto targets never select CFD, at any batch size", () => {
		for (const autoEngine of ["openfoam", "su2", "auto", "unknown", null]) {
			const config = { engine: "auto", autoEngine } as unknown as AnalysisConfig;
			for (const size of [0, 1, 10, 11, 40, 1000]) {
				expect(selectEngine(config, size)).toBe("neuralfoil");
				expect(selectEngine(config, size, true)).toBe("xfoil");
			}
		}
	});
	test("an explicit CFD request still selects OpenFOAM", () => {
		expect(selectEngine({ engine: "openfoam" }, 1)).toBe("openfoam");
	});
	test("legacy auto CFD cache entries cannot answer an automatic request", async () => {
		const af = generateNACA4("0012");
		const key = { airfoilId: af.id, alpha: 2, Re: 1e6, Mach: 0, engine: "auto" as const, autoEngine: "openfoam" as const };
		const cache = getAnalysisCache();
		cache.set(key, { alpha: 2, CL: 999, CD: 99, CM: 9, Top_Xtr: 0, Bot_Xtr: 0, source: "openfoam", converged: true });
		try {
			const result = await new AnalysisService().analyze(af, 2, 1e6, { engine: "auto", autoEngine: "openfoam" } as unknown as AnalysisConfig);
			expect(result.source).toBe("analytical");
			expect(result.CL).not.toBe(999);
		} finally { cache.clear(); }
	});
	test("explicit engine still wins over autoEngine", async () => {
		const { selectEngine } = await import("../../analysis/router");
		expect(selectEngine({ engine: "xfoil", autoEngine: "analytical" }, 1)).toBe("xfoil");
	});
});


test("legacy CFD auto targets perform point and polar analysis without subprocesses", async () => {
	const spawn = spyOn(Bun, "spawn").mockImplementation(() => { throw new Error("Unexpected subprocess from automatic analysis"); });
	const spawnSync = spyOn(Bun, "spawnSync").mockImplementation(() => { throw new Error("Unexpected synchronous subprocess from automatic analysis"); });
	try {
		const airfoil = generateNACA4("0012");
		for (const autoEngine of ["openfoam", "su2"]) {
			const config = { engine: "auto", autoEngine } as unknown as AnalysisConfig;
			expect((await analyze(airfoil, { alpha: 2, Re: 1e6 }, config)).source).toBe("analytical");
			for (const end of [0, 20]) {
				const polar = await generatePolar(airfoil, { start: 0, end, step: 1 }, 1e6, config);
				expect(polar.points).toHaveLength(end + 1);
				expect(polar.source).toBe("analytical");
			}
		}
		expect(spawn).not.toHaveBeenCalled();
		expect(spawnSync).not.toHaveBeenCalled();
	} finally { spawn.mockRestore(); spawnSync.mockRestore(); }
});
