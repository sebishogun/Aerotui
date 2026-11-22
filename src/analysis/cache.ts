/**
 * LRU Cache for Analysis Results
 * Reduces redundant computations for frequently analyzed conditions
 */

import type { AeroResult, EngineType, NeuralFoilModelSize, PanelParameters } from "../core/types";
import { resolveAutoEngine } from "../core/engines";

// =============================================================================
// Cache Key Types
// =============================================================================

export interface AnalysisCacheKey {
	/** Airfoil identifier */
	airfoilId: string;
	/** Angle of attack */
	alpha: number;
	/** Reynolds number */
	Re: number;
	/** Mach number */
	Mach: number;
	/** Analysis engine */
	engine: EngineType;
	/** Transition N-factor — materially changes XFOIL results, so it MUST key the
	 * cache or two runs at the same alpha/Re/Mach but different Ncrit collide. */
	Ncrit?: number;
	/** Forced transition locations — also change the result, so they key the cache
	 * too (else a free-transition run and a tripped run at the same α/Re collide). */
	xtrTop?: number;
	xtrBot?: number;
	/** When engine is "auto", the configured target it resolves to (autoEngine) also
	 * determines the result — without it, switching autoEngine returned a stale hit. */
	autoEngine?: EngineType;
	/** XFOIL paneling (PPAR) — changing panels/bunching/refinement changes the result,
	 * so it must key the cache (else a re-paneled run collides with the default one). */
	panelParams?: PanelParameters;
	/** NeuralFoil model used directly or through an XFOIL fallback. */
	modelSize?: NeuralFoilModelSize;
	/** A cached fallback must not satisfy a request that prohibits fallback. */
	fallbackToNeuralFoil?: boolean;
}

interface CacheEntry {
	result: AeroResult;
	timestamp: number;
}

// =============================================================================
// LRU Cache Implementation
// =============================================================================

export class AnalysisCache {
	private cache: Map<string, CacheEntry>;
	private readonly maxSize: number;
	private readonly maxAge: number; // milliseconds

	/**
	 * Create a new analysis cache
	 * @param maxSize Maximum number of entries (default: 1000)
	 * @param maxAgeMs Maximum age in milliseconds (default: 1 hour)
	 */
	constructor(maxSize = 1000, maxAgeMs = 60 * 60 * 1000) {
		this.cache = new Map();
		this.maxSize = maxSize;
		this.maxAge = maxAgeMs;
	}

	/**
	 * Generate a unique key string from cache key object
	 */
	private keyToString(key: AnalysisCacheKey): string {
		// Key the exact conditions that reach the engine. Rounding only the key
		// reuses another condition's coefficients in fine alpha/Re/Mach sweeps.
		// Ncrit defaults to 9 (XFOIL's default) when unset, so old callers key the same.
		const Ncrit = key.Ncrit ?? 9;
		// Forced transition defaults to 1 (free) — keeps old free-transition keys stable.
		const xt = key.xtrTop ?? 1;
		const xb = key.xtrBot ?? 1;
		// When engine is "auto", the resolved target (autoEngine) determines the result.
		const ae = key.engine === "auto" && key.autoEngine ? `>${key.autoEngine}` : "";
		// Paneling changes XFOIL output — fold a compact signature into the key.
		const p = key.panelParams;
		const pp = p
			? `:P${p.numPanels ?? ""}_${p.bunching ?? ""}_${p.teLeDensityRatio ?? ""}_${p.refineRatio ?? ""}_${p.refineStart ?? ""}_${p.refineEnd ?? ""}`
			: "";
		const target = key.engine === "auto" ? resolveAutoEngine(key.autoEngine) : key.engine;
		const fallback = target === "xfoil" && (key.fallbackToNeuralFoil ?? false);
		const modelSize = target === "neuralfoil" || fallback ? key.modelSize ?? "large" : "";

		return `${key.airfoilId}:${key.alpha}:${key.Re}:${key.Mach}:${key.engine}${ae}:n${Ncrit}:xt${xt}:xb${xb}${pp}:model${modelSize}:fallback${fallback}`;
	}

	/**
	 * Get a cached result
	 * @returns The cached result or undefined if not found/expired
	 */
	get(key: AnalysisCacheKey): AeroResult | undefined {
		const keyStr = this.keyToString(key);
		const entry = this.cache.get(keyStr);

		if (!entry) {
			return undefined;
		}

		// Check if entry has expired
		const age = Date.now() - entry.timestamp;
		if (age > this.maxAge) {
			this.cache.delete(keyStr);
			return undefined;
		}

		// Move to end for LRU (delete and re-add)
		this.cache.delete(keyStr);
		this.cache.set(keyStr, entry);

		return entry.result;
	}

	/**
	 * Store a result in the cache
	 */
	set(key: AnalysisCacheKey, result: AeroResult): void {
		const keyStr = this.keyToString(key);

		// If key exists, delete it first (to update position)
		if (this.cache.has(keyStr)) {
			this.cache.delete(keyStr);
		}

		// Evict oldest entries if at capacity. The `size > 0` guard is essential:
		// with maxSize ≤ 0 an empty cache still satisfies `size >= maxSize`, and
		// with nothing left to delete the loop would spin forever.
		while (this.cache.size >= this.maxSize && this.cache.size > 0) {
			// Map iterator gives oldest first
			const oldestKey = this.cache.keys().next().value;
			if (oldestKey === undefined) break;
			this.cache.delete(oldestKey);
		}

		// Add new entry
		this.cache.set(keyStr, {
			result,
			timestamp: Date.now(),
		});
	}

	/**
	 * Check if a key exists and is not expired
	 */
	has(key: AnalysisCacheKey): boolean {
		return this.get(key) !== undefined;
	}

	/**
	 * Remove a specific entry
	 */
	delete(key: AnalysisCacheKey): boolean {
		return this.cache.delete(this.keyToString(key));
	}

	/**
	 * Clear all cached entries
	 */
	clear(): void {
		this.cache.clear();
	}

	/**
	 * Remove all expired entries
	 */
	prune(): number {
		const now = Date.now();
		let pruned = 0;

		for (const [keyStr, entry] of this.cache) {
			if (now - entry.timestamp > this.maxAge) {
				this.cache.delete(keyStr);
				pruned++;
			}
		}

		return pruned;
	}

	/**
	 * Get cache statistics
	 */
	stats(): { size: number; maxSize: number; maxAgeMs: number } {
		return {
			size: this.cache.size,
			maxSize: this.maxSize,
			maxAgeMs: this.maxAge,
		};
	}

	/**
	 * Invalidate all entries for a specific airfoil
	 */
	invalidateAirfoil(airfoilId: string): number {
		let invalidated = 0;
		const prefix = `${airfoilId}:`;

		for (const keyStr of this.cache.keys()) {
			if (keyStr.startsWith(prefix)) {
				this.cache.delete(keyStr);
				invalidated++;
			}
		}

		return invalidated;
	}
}

// =============================================================================
// Singleton Instance
// =============================================================================

let _cache: AnalysisCache | null = null;

/**
 * Get the global analysis cache instance
 */
export function getAnalysisCache(): AnalysisCache {
	if (!_cache) {
		_cache = new AnalysisCache();
	}
	return _cache;
}

/**
 * Clear the global cache
 */
export function clearAnalysisCache(): void {
	if (_cache) {
		_cache.clear();
	}
}
