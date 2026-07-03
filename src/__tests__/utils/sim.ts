/**
 * Deterministic-simulation utilities for the test suite.
 *
 * mulberry32 is the standard tiny seeded PRNG: same seed → identical stream,
 * so simulation tests are perfectly reproducible and a failing seed can be
 * pasted into a repro. `withSeededRandom` swaps globalThis Math.random for a
 * seeded stream for the duration of a callback (restoring it even on throw) —
 * the seam for making Math.random-based code (the GA optimizer) deterministic
 * without touching source.
 */

export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export async function withSeededRandom<T>(seed: number, fn: () => Promise<T> | T): Promise<T> {
	const original = Math.random;
	Math.random = mulberry32(seed);
	try {
		return await fn();
	} finally {
		Math.random = original;
	}
}

/** Seeded integer in [lo, hi] from a PRNG stream. */
export function seededInt(rng: () => number, lo: number, hi: number): number {
	return lo + Math.floor(rng() * (hi - lo + 1));
}
