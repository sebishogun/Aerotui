/**
 * Analysis Cache Tests
 *
 * Tests for result caching, key generation, and invalidation
 */

import { describe, test, expect, beforeEach } from "bun:test";
import { getAnalysisCache, AnalysisCache, clearAnalysisCache, type AnalysisCacheKey } from "../../analysis/cache";
import { generateMockAeroResult } from "../utils/test-helpers";
import { DEFAULT_PANEL_PARAMETERS } from "../../core/types";

// =============================================================================
// Cache Operations Tests
// =============================================================================

describe("Cache Operations", () => {
	let cache: AnalysisCache;

	beforeEach(() => {
		cache = new AnalysisCache(100, 60000);
	});

	test("set and get basic operation", () => {
		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};
		const result = generateMockAeroResult(5);

		cache.set(key, result);
		const retrieved = cache.get(key);

		expect(retrieved).toBeDefined();
		expect(retrieved?.CL).toBe(result.CL);
	});

	test("returns undefined for cache miss", () => {
		const key: AnalysisCacheKey = {
			airfoilId: "nonexistent",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const result = cache.get(key);

		expect(result).toBeUndefined();
	});

	test("overwrites existing entry", () => {
		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};
		const result1 = generateMockAeroResult(5);
		const result2 = generateMockAeroResult(5);
		result2.CL = 999; // Different value

		cache.set(key, result1);
		cache.set(key, result2);

		const retrieved = cache.get(key);

		expect(retrieved?.CL).toBe(999);
	});

	test("respects max size limit", () => {
		const smallCache = new AnalysisCache(3, 60000);

		for (let i = 0; i < 5; i++) {
			const key: AnalysisCacheKey = {
				airfoilId: `airfoil-${i}`,
				alpha: 5,
				Re: 1000000,
				Mach: 0,
				engine: "neuralfoil",
			};
			smallCache.set(key, generateMockAeroResult(5));
		}

		expect(smallCache.stats().size).toBeLessThanOrEqual(3);
	});

	test("maxSize=0 does not infinite-loop on set() (was a hang)", () => {
		const zeroCache = new AnalysisCache(0, 60000);
		const key: AnalysisCacheKey = {
			airfoilId: "x",
			alpha: 5,
			Re: 1e6,
			Mach: 0,
			engine: "neuralfoil",
		};
		// Would spin forever before the fix; must return.
		zeroCache.set(key, generateMockAeroResult(5));
		expect(zeroCache.stats().size).toBeLessThanOrEqual(1);
	});

	test("clear removes all entries", () => {
		for (let i = 0; i < 5; i++) {
			const key: AnalysisCacheKey = {
				airfoilId: `airfoil-${i}`,
				alpha: 5,
				Re: 1000000,
				Mach: 0,
				engine: "neuralfoil",
			};
			cache.set(key, generateMockAeroResult(5));
		}

		cache.clear();

		expect(cache.stats().size).toBe(0);
	});

	test("has returns correct boolean", () => {
		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		expect(cache.has(key)).toBe(false);

		cache.set(key, generateMockAeroResult(5));

		expect(cache.has(key)).toBe(true);
	});

	test("delete removes specific entry", () => {
		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		cache.set(key, generateMockAeroResult(5));
		expect(cache.has(key)).toBe(true);

		cache.delete(key);
		expect(cache.has(key)).toBe(false);
	});
});

// =============================================================================
// Cache Key Uniqueness Tests
// =============================================================================

describe("Cache Key Uniqueness", () => {
	let cache: AnalysisCache;

	beforeEach(() => {
		cache = new AnalysisCache(100, 60000);
	});

	test("different airfoils have different cache entries", () => {
		const key1: AnalysisCacheKey = {
			airfoilId: "airfoil-1",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const key2: AnalysisCacheKey = {
			airfoilId: "airfoil-2",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const result1 = generateMockAeroResult(5);
		result1.CL = 1.0;

		const result2 = generateMockAeroResult(5);
		result2.CL = 2.0;

		cache.set(key1, result1);
		cache.set(key2, result2);

		expect(cache.get(key1)?.CL).toBe(1.0);
		expect(cache.get(key2)?.CL).toBe(2.0);
	});

	test("different alpha values have different cache entries", () => {
		const key1: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const key2: AnalysisCacheKey = {
			...key1,
			alpha: 10,
		};

		const result1 = generateMockAeroResult(5);
		const result2 = generateMockAeroResult(10);

		cache.set(key1, result1);
		cache.set(key2, result2);

		expect(cache.get(key1)?.alpha).toBe(5);
		expect(cache.get(key2)?.alpha).toBe(10);
	});

	test("different Re values have different cache entries", () => {
		const key1: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const key2: AnalysisCacheKey = {
			...key1,
			Re: 500000,
		};

		const result1 = generateMockAeroResult(5);
		result1.CL = 1.0;

		const result2 = generateMockAeroResult(5);
		result2.CL = 2.0;

		cache.set(key1, result1);
		cache.set(key2, result2);

		expect(cache.get(key1)?.CL).toBe(1.0);
		expect(cache.get(key2)?.CL).toBe(2.0);
	});

	test("same key returns same entry", () => {
		const key1: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		const key2: AnalysisCacheKey = { ...key1 };

		const result = generateMockAeroResult(5);

		cache.set(key1, result);

		expect(cache.get(key2)?.CL).toBe(result.CL);
	});
});

// =============================================================================
// TTL (Time-To-Live) Tests
// =============================================================================

describe("Cache TTL", () => {
	test("entries expire after TTL", async () => {
		const shortTTLCache = new AnalysisCache(100, 50); // 50ms TTL

		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		shortTTLCache.set(key, generateMockAeroResult(5));

		// Should exist immediately
		expect(shortTTLCache.get(key)).toBeDefined();

		// Wait for expiration
		await new Promise((r) => setTimeout(r, 100));

		// Should be expired
		expect(shortTTLCache.get(key)).toBeUndefined();
	});

	test("entries don't expire before TTL", async () => {
		const longTTLCache = new AnalysisCache(100, 10000); // 10s TTL

		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		longTTLCache.set(key, generateMockAeroResult(5));

		await new Promise((r) => setTimeout(r, 50));

		// Should still exist
		expect(longTTLCache.get(key)).toBeDefined();
	});
});

// =============================================================================
// Singleton Instance Tests
// =============================================================================

describe("Singleton Cache Instance", () => {
	test("getAnalysisCache returns same instance", () => {
		const cache1 = getAnalysisCache();
		const cache2 = getAnalysisCache();

		expect(cache1).toBe(cache2);
	});

	test("clearAnalysisCache clears the singleton", () => {
		const cache = getAnalysisCache();

		const key: AnalysisCacheKey = {
			airfoilId: "singleton-test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		cache.set(key, generateMockAeroResult(5));
		expect(cache.has(key)).toBe(true);

		clearAnalysisCache();

		expect(cache.has(key)).toBe(false);
	});
});

// =============================================================================
// LRU Eviction Tests
// =============================================================================

describe("LRU Eviction", () => {
	test("evicts oldest entries when full", () => {
		const cache = new AnalysisCache(3, 60000);

		const keys = [1, 2, 3].map(
			(i): AnalysisCacheKey => ({
				airfoilId: `airfoil-${i}`,
				alpha: 5,
				Re: 1000000,
				Mach: 0,
				engine: "neuralfoil",
			})
		);

		// Add 3 entries
		for (const key of keys) {
			cache.set(key, generateMockAeroResult(5));
		}

		// Add new entry (should evict oldest - key 1)
		const newKey: AnalysisCacheKey = {
			airfoilId: "airfoil-4",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};
		cache.set(newKey, generateMockAeroResult(5));

		// New entry should exist
		expect(cache.has(newKey)).toBe(true);

		// First entry should be evicted
		expect(cache.has(keys[0])).toBe(false);
	});
});

// =============================================================================
// Airfoil Invalidation Tests
// =============================================================================

describe("Airfoil Invalidation", () => {
	test("invalidateAirfoil removes all entries for airfoil", () => {
		const cache = new AnalysisCache(100, 60000);

		// Add entries for airfoil-1 at different alphas
		for (let alpha = 0; alpha <= 10; alpha++) {
			const key: AnalysisCacheKey = {
				airfoilId: "airfoil-1",
				alpha,
				Re: 1000000,
				Mach: 0,
				engine: "neuralfoil",
			};
			cache.set(key, generateMockAeroResult(alpha));
		}

		// Add entry for different airfoil
		const otherKey: AnalysisCacheKey = {
			airfoilId: "airfoil-2",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};
		cache.set(otherKey, generateMockAeroResult(5));

		// Invalidate airfoil-1
		const count = cache.invalidateAirfoil("airfoil-1");

		expect(count).toBe(11);
		expect(cache.has(otherKey)).toBe(true);
	});
});

// =============================================================================
// Prune Tests
// =============================================================================

describe("Cache Pruning", () => {
	test("prune removes expired entries", async () => {
		const cache = new AnalysisCache(100, 50); // 50ms TTL

		const key: AnalysisCacheKey = {
			airfoilId: "test",
			alpha: 5,
			Re: 1000000,
			Mach: 0,
			engine: "neuralfoil",
		};

		cache.set(key, generateMockAeroResult(5));

		// Wait for expiration
		await new Promise((r) => setTimeout(r, 100));

		const prunedCount = cache.prune();

		expect(prunedCount).toBe(1);
	});
});

// =============================================================================
// Key differentiation (P6-5): "auto" must key on the resolved autoEngine, and
// paneling (PPAR) must key the cache — else a config switch returns a stale hit.
// =============================================================================

describe("Cache key differentiation", () => {
	let cache: AnalysisCache;
	beforeEach(() => {
		cache = new AnalysisCache(100, 60000);
	});

	const base: AnalysisCacheKey = {
		airfoilId: "naca2412",
		alpha: 5,
		Re: 1_000_000,
		Mach: 0,
		engine: "auto",
	};

	for (const [field, first, second] of [
		["alpha", 5.0001, 5.0002],
		["Re", 1000000.1, 1000000.2],
		["Mach", 0.1001, 0.1002],
	] as const) {
		test(`distinct exact ${field} values never reuse another condition`, () => {
			const key = { ...base, [field]: first };
			cache.set(key, generateMockAeroResult(1));
			expect(cache.get({ ...base, [field]: second })).toBeUndefined();
			expect(cache.get(key)?.CL).toBe(generateMockAeroResult(1).CL);
		});
	}

	test("different model sizes do not share coefficients", () => {
		const small = { ...base, modelSize: "small" as const };
		const large = { ...base, modelSize: "large" as const };
		cache.set(small, generateMockAeroResult(1));
		expect(cache.get(large)).toBeUndefined();
	});

	test("fallback-enabled results cannot satisfy a no-fallback request", () => {
		const enabled = { ...base, engine: "xfoil" as const, fallbackToNeuralFoil: true };
		cache.set(enabled, generateMockAeroResult(1));
		expect(cache.get({ ...enabled, fallbackToNeuralFoil: false })).toBeUndefined();
		expect(cache.get({ ...base, engine: "xfoil" })).toBeUndefined();
	});

	test("omitted model and fallback policy normalize to the actual defaults", () => {
		cache.set(base, generateMockAeroResult(1));
		const explicit = { ...base, modelSize: "large" as const, fallbackToNeuralFoil: false };
		expect(cache.get(explicit)?.CL).toBe(generateMockAeroResult(1).CL);
	});

	for (const engine of ["xfoil", "auto"] as const) {
		const xfoil = { ...base, engine, autoEngine: "xfoil" as const };
		test(`${engine} XFOIL fallback retains the requested model identity`, () => {
			const key = { ...xfoil, fallbackToNeuralFoil: true, modelSize: "small" as const };
			cache.set(key, generateMockAeroResult(1));
			expect(cache.get({ ...key, modelSize: "large" })).toBeUndefined();
			expect(cache.get({ ...key, fallbackToNeuralFoil: false })).toBeUndefined();
		});
		test(`${engine} XFOIL without fallback ignores model size`, () => {
			const key = { ...xfoil, fallbackToNeuralFoil: false, modelSize: "small" as const };
			cache.set(key, generateMockAeroResult(1));
			expect(cache.get({ ...key, modelSize: "large" })?.CL).toBe(generateMockAeroResult(1).CL);
			expect(cache.get({ ...key, fallbackToNeuralFoil: true })).toBeUndefined();
		});
	}

	test("NeuralFoil ignores the XFOIL fallback flag", () => {
		const key = { ...base, engine: "neuralfoil" as const, fallbackToNeuralFoil: false };
		cache.set(key, generateMockAeroResult(1));
		expect(cache.get({ ...key, fallbackToNeuralFoil: true })?.CL).toBe(generateMockAeroResult(1).CL);
	});

	test("auto→neuralfoil and auto→xfoil do NOT collide", () => {
		cache.set({ ...base, autoEngine: "neuralfoil" }, generateMockAeroResult(1));
		cache.set({ ...base, autoEngine: "xfoil" }, generateMockAeroResult(2));
		expect(cache.get({ ...base, autoEngine: "neuralfoil" })?.CL).toBe(
			generateMockAeroResult(1).CL,
		);
		// The xfoil entry must be its own, not the neuralfoil one.
		expect(cache.get({ ...base, autoEngine: "xfoil" })?.CL).toBe(
			generateMockAeroResult(2).CL,
		);
		expect(cache.get({ ...base, autoEngine: "xfoil" })?.CL).not.toBe(
			cache.get({ ...base, autoEngine: "neuralfoil" })?.CL,
		);
	});

	test("different panelParams do NOT collide", () => {
		const k: AnalysisCacheKey = { ...base, engine: "xfoil" };
		const pp = (numPanels: number) => ({ ...DEFAULT_PANEL_PARAMETERS, numPanels });
		cache.set({ ...k, panelParams: pp(160) }, generateMockAeroResult(1));
		cache.set({ ...k, panelParams: pp(280) }, generateMockAeroResult(2));
		expect(cache.get({ ...k, panelParams: pp(160) })?.CL).not.toBe(
			cache.get({ ...k, panelParams: pp(280) })?.CL,
		);
	});

	test("LRU: get() refreshes recency so the touched entry survives eviction", () => {
		const small = new AnalysisCache(2, 60000);
		const k = (id: string): AnalysisCacheKey => ({
			airfoilId: id,
			alpha: 0,
			Re: 1e6,
			Mach: 0,
			engine: "xfoil",
		});
		small.set(k("a"), generateMockAeroResult(1));
		small.set(k("b"), generateMockAeroResult(2));
		// Touch "a" so it becomes most-recently-used, then insert "c" (evicts LRU = "b").
		expect(small.get(k("a"))).toBeDefined();
		small.set(k("c"), generateMockAeroResult(3));
		expect(small.get(k("a"))).toBeDefined(); // survived (was refreshed)
		expect(small.get(k("b"))).toBeUndefined(); // evicted as least-recently-used
	});
});
