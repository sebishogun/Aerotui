/**
 * Analysis Cache Tests
 *
 * Tests for result caching, key generation, and invalidation
 */

import { describe, test, expect, beforeEach } from "bun:test";
import { getAnalysisCache, AnalysisCache, clearAnalysisCache, type AnalysisCacheKey } from "../../analysis/cache";
import { generateMockAeroResult } from "../utils/test-helpers";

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
