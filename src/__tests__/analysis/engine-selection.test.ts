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
import { analyze, generatePolar, selectEngine } from "../../analysis/router";
import { AnalysisService } from "../../analysis";
import { generateNACA4 } from "../../core/airfoil";
import type { AnalysisConfig } from "../../core/types";
import { getAnalysisCache } from "../../analysis/cache";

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

	test("a tiny step is capped (no OOM)", async () => {
		const { generatePolar } = await import("../../analysis/router");
		const { generateNACA4 } = await import("../../core/airfoil");
		const polar = await generatePolar(generateNACA4("0012"), { start: 0, end: 10, step: 1e-4 }, 1e6, {
			engine: "analytical",
		});
		expect(polar.points.length).toBeLessThanOrEqual(1000);
		expect(polar.points.length).toBeGreaterThan(1);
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
