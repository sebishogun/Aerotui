/**
 * e^N transition amplification — the Drela envelope method.
 *
 * XFOIL plots the amplification factor ñ(x) (the e^N envelope) and the
 * momentum-thickness Reynolds number Re_θ, but its `DUMP` command writes only
 * the 8 base BL columns (s, x, y, Ue/V, δ*, θ, Cf, H) — ñ and Re_θ never reach
 * us. We reconstruct both from the dumped BL:
 *
 *   Re_θ = Re_c · |Ue/V| · (θ/c)
 *   dñ/dRe_θ = envelope amplification slope (Drela & Giles, AIAA 1987 — the same
 *              correlation XFOIL integrates), accumulated downstream from the
 *              point where Re_θ first exceeds the critical (instability-onset)
 *              value Re_θ0(H).
 *
 * Transition is predicted where ñ reaches Ncrit. Pure + unit-tested.
 */

import type { BoundaryLayerPoint } from "../core/types";

/**
 * Critical momentum-thickness Reynolds number (linear-instability onset) as a
 * function of the kinematic shape factor H. Drela's correlation.
 */
export function criticalReTheta(H: number): number {
	const hm1 = Math.max(H - 1, 0.05);
	const log10Re =
		(1.415 / hm1 - 0.489) * Math.tanh(20 / hm1 - 12.9) + 3.295 / hm1 + 0.44;
	return 10 ** log10Re;
}

/**
 * Envelope amplification slope dñ/dRe_θ as a function of shape factor H
 * (Drela & Giles). Always positive.
 */
export function amplificationRate(H: number): number {
	const inner = 2.4 * H - 3.7 + 2.5 * Math.tanh(1.5 * H - 4.65);
	return 0.01 * Math.sqrt(inner * inner + 0.25);
}

/**
 * Fill `ReTheta` and `N` (amplification envelope) on one surface's BL points,
 * in place. Integrates downstream (LE→TE, i.e. ascending x) regardless of the
 * order the points arrive in, then writes results back to the original objects.
 */
export function computeSurfaceAmplification(
	points: BoundaryLayerPoint[],
	Re: number,
): void {
	if (points.length === 0) return;

	// Flow runs LE→TE on both surfaces; integrate in ascending-x order.
	const order = points
		.map((_, i) => i)
		.sort((a, b) => points[a].x - points[b].x);

	let n = 0;
	let prevReTheta = 0;
	let started = false;

	for (const idx of order) {
		const p = points[idx];
		const reTheta = Re * Math.abs(p.Ue) * Math.max(p.theta, 0);
		p.ReTheta = reTheta;

		const re0 = criticalReTheta(p.H);
		if (reTheta > re0 && Number.isFinite(reTheta)) {
			if (!started) {
				started = true;
				prevReTheta = re0; // amplification begins at the onset Re_θ0
			}
			const dRe = reTheta - prevReTheta;
			if (dRe > 0) n += amplificationRate(p.H) * dRe;
			prevReTheta = reTheta;
		}
		p.N = n;
	}
}

export interface TransitionPrediction {
	/** Predicted transition x/c (ñ reaches Ncrit), or null if fully laminar. */
	xTransition: number | null;
	/** Peak amplification reached on the surface. */
	nMax: number;
}

/**
 * Predict transition on one surface from the computed envelope: the first x/c
 * (LE→TE) where ñ ≥ Ncrit. Assumes `computeSurfaceAmplification` has run.
 */
export function predictTransition(
	points: BoundaryLayerPoint[],
	Ncrit: number,
): TransitionPrediction {
	const order = points
		.map((_, i) => i)
		.sort((a, b) => points[a].x - points[b].x);

	let nMax = 0;
	let xTransition: number | null = null;
	for (const idx of order) {
		const n = points[idx].N ?? 0;
		if (n > nMax) nMax = n;
		if (xTransition === null && n >= Ncrit) xTransition = points[idx].x;
	}
	return { xTransition, nMax };
}
