/**
 * Alpha point distribution — ENGINE-AGNOSTIC (XFOIL, NeuralFoil, CFD).
 *
 * A polar sweep's alphas don't have to be uniform. This models a piecewise
 * distribution: a list of alpha SEGMENTS, each with its own point count,
 * equally spaced WITHIN the segment. Concentrate points where the physics is
 * interesting (a stall bucket, a laminar-separation region) and go coarse in
 * the linear range. It matters most for CFD (each point is a full RANS solve)
 * but the same control drives every engine's polar for parity.
 *
 * Pure + unit-tested; the editor overlay only renders what these return.
 */

export interface AlphaSegment {
	/** Segment bounds (degrees); order-independent. */
	start: number;
	end: number;
	/** How many points to place in this segment (≥1). 1 → just `start`. */
	count: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** Points for ONE segment: `count` values equally spaced from start to end. */
export function segmentAlphas(seg: AlphaSegment, decimals = 2): number[] {
	const n = Math.max(1, Math.round(seg.count));
	const lo = Math.min(seg.start, seg.end);
	const hi = Math.max(seg.start, seg.end);
	// Degrees are happy at 2 decimals; chord x/c needs more so a dense band's
	// stations don't collapse onto the 0.01 grid (40 asked → only ~20 distinct).
	const f = 10 ** decimals;
	const r = (v: number): number => Math.round(v * f) / f;
	if (n === 1) return [r(lo)];
	const out: number[] = [];
	for (let i = 0; i < n; i++) out.push(r(lo + ((hi - lo) * i) / (n - 1)));
	return out;
}

/**
 * The full sorted, de-duplicated alpha list for a set of segments. Overlapping
 * segments merge (their points union); values closer than `dedupeTol` collapse
 * to one so a shared boundary or overlap doesn't double-solve the same angle.
 */
export function distributeAlphas(
	segments: AlphaSegment[],
	// 4 decimals = XFOIL's alpha resolution. The old default was 2, which collapsed a
	// user's finely-placed points in a narrow band (40 asked → ~11) below what XFOIL
	// actually solves, so the count under-reported AND the solve dropped points.
	decimals = 4,
	// dedupeTol matches: only genuine duplicates (a shared segment boundary / overlap)
	// collapse, not intentionally-close stations.
	dedupeTol = 10 ** -decimals,
): number[] {
	// NB: call segmentAlphas explicitly — a bare `flatMap(segmentAlphas)` would leak the
	// array INDEX as its `decimals` arg (segment 0 → decimals 0 → integer rounding).
	const all = segments
		.flatMap((s) => segmentAlphas(s, decimals))
		.sort((a, b) => a - b);
	const out: number[] = [];
	for (const p of all) {
		if (out.length === 0 || p - out[out.length - 1] > dedupeTol) out.push(p);
	}
	return out;
}

/** Total points a distribution will actually solve (after de-duplication). */
export function totalPoints(segments: AlphaSegment[]): number {
	return distributeAlphas(segments).length;
}

/** A single uniform segment over a range — the default/back-compat distribution. */
export function uniformSegment(
	min: number,
	max: number,
	count: number,
): AlphaSegment {
	return { start: min, end: max, count: Math.max(2, Math.round(count)) };
}
