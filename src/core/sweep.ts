/**
 * Sweep-value helpers for parametric polars (Reynolds / Mach sweeps).
 *
 * A Reynolds sweep holds alpha fixed and varies Re; since Re spans decades it is
 * geometrically (log) spaced. A Mach sweep is linear. Both are capped so a TUI
 * sweep can't spawn an unbounded number of (slow) XFOIL points.
 */

/** Hard cap on points in any parametric sweep. */
export const MAX_SWEEP_POINTS = 12;

/** Total alpha/Re evaluations admitted by one ordinary analysis request. */
export const MAX_ANALYSIS_POINTS = 1000;
const ANALYSIS_LIMIT_MESSAGE = `Analysis allows at most ${MAX_ANALYSIS_POINTS} total alpha/Re points; split the request`;

/**
 * Resolve a polar's angles before fitting or dispatch. Explicit duplicates
 * count as work. Use bounded stepping (not span/step arithmetic, which can
 * overflow or change endpoint inclusion) and reject excess, never truncate it.
 */
export function polarAlphas(
	range: { start: number; end: number; step: number },
	explicit?: number[],
	sweeps = 1,
): number[] {
	if (!Number.isSafeInteger(sweeps) || sweeps < 0 || sweeps > MAX_ANALYSIS_POINTS) {
		throw new Error(`Analysis allows at most ${MAX_ANALYSIS_POINTS} Reynolds rows per request`);
	}
	if (sweeps === 0) return [];
	const limit = Math.floor(MAX_ANALYSIS_POINTS / sweeps);
	if (explicit && explicit.length > 0) {
		if (explicit.length > limit) throw new Error(ANALYSIS_LIMIT_MESSAGE);
		const out = new Array<number>(explicit.length);
		for (let i = 0; i < explicit.length; i++) {
			const alpha = explicit[i];
			if (!Number.isFinite(alpha)) throw new Error("Explicit alpha values must be finite");
			out[i] = alpha;
		}
		return out;
	}
	const { start, end, step } = range;
	if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step)) {
		throw new Error("Alpha range values must be finite");
	}
	// Preserve the finite legacy single-point and descending-range behavior.
	if (step <= 0) return [start];
	const out: number[] = [];
	for (let alpha = start; alpha <= end;) {
		if (out.length === limit) throw new Error(ANALYSIS_LIMIT_MESSAGE);
		out.push(alpha);
		if (alpha === end) break;
		const next = alpha + step;
		if (next === alpha) throw new Error("Alpha step does not make floating-point progress");
		alpha = next;
	}
	return out;
}

/**
 * `n` geometrically (log) spaced values from `min` to `max`, inclusive. Falls
 * back to a single value when the range is degenerate. Clamped to
 * [1, MAX_SWEEP_POINTS] points.
 */
export function logspace(min: number, max: number, n: number): number[] {
	const lo = Math.min(min, max);
	const hi = Math.max(min, max);
	const count = Math.max(1, Math.min(MAX_SWEEP_POINTS, Math.floor(n)));
	if (count === 1 || lo <= 0 || lo === hi) return [lo > 0 ? lo : hi];
	const lgLo = Math.log10(lo);
	const lgHi = Math.log10(hi);
	const out: number[] = [];
	for (let i = 0; i < count; i++) {
		const t = i / (count - 1);
		out.push(10 ** (lgLo + t * (lgHi - lgLo)));
	}
	return out;
}

/**
 * Linear values from `min` to `max` (inclusive) in increments of `step`, capped
 * at MAX_SWEEP_POINTS. `step` is coerced positive; a non-positive or NaN step
 * yields the single endpoint.
 */
export function linspaceStep(min: number, max: number, step: number): number[] {
	const lo = Math.min(min, max);
	const hi = Math.max(min, max);
	const s = Math.abs(step);
	if (!Number.isFinite(s) || s <= 0 || lo === hi) return [lo];
	const out: number[] = [];
	for (let v = lo; v <= hi + 1e-9 && out.length < MAX_SWEEP_POINTS; v += s) {
		out.push(Math.round(v * 1e6) / 1e6);
	}
	return out;
}
