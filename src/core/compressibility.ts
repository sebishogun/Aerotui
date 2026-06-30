/**
 * Compressibility & critical-Mach utilities.
 *
 * XFOIL reports the minimum pressure coefficient (CPmin, the suction-peak Cp)
 * at every operating point but never exposes it in a parseable way, and it does
 * not report the critical Mach number at all. Both are derived purely from the
 * Cp distribution we already extract:
 *
 *  - **CPmin**  — the most-negative Cp over the surface (suction peak). XFOIL's
 *    own CPmin is exactly this, including its Karman-Tsien compressibility
 *    correction when the run Mach > 0.
 *  - **Mcrit** — the free-stream Mach at which the local flow first reaches
 *    sonic (Mlocal = 1) at the suction peak. Found by equating the
 *    Karman-Tsien-corrected peak Cp to the sonic (critical) Cp and solving for
 *    Mach.
 *
 * All functions here are pure and unit-tested.
 */

import type { CpDistribution } from "./types";

/** Ratio of specific heats for air. */
const GAMMA = 1.4;

/**
 * Minimum (most-negative) pressure coefficient over the whole surface — the
 * suction peak. Returns NaN for an empty distribution.
 */
export function cpMinFromDistribution(cp: CpDistribution): number {
	let min = Number.POSITIVE_INFINITY;
	for (const v of cp.cpUpper) if (v < min) min = v;
	for (const v of cp.cpLower) if (v < min) min = v;
	return Number.isFinite(min) ? min : Number.NaN;
}

/**
 * Sonic (critical) pressure coefficient: the Cp at which the local flow reaches
 * Mach 1 for a given free-stream Mach. Standard isentropic relation.
 *
 * Cp* = (2 / (γ·M²)) · [ ((1 + ½(γ−1)M²) / (½(γ+1)))^(γ/(γ−1)) − 1 ]
 */
export function criticalCp(mach: number): number {
	if (mach <= 0) return Number.NEGATIVE_INFINITY;
	const m2 = mach * mach;
	const exp = GAMMA / (GAMMA - 1);
	const base = (1 + 0.5 * (GAMMA - 1) * m2) / (0.5 * (GAMMA + 1));
	return (2 / (GAMMA * m2)) * (base ** exp - 1);
}

/**
 * Karman-Tsien compressibility correction: maps an incompressible Cp (Cp0) to
 * its compressible value at free-stream Mach M.
 *
 * Cp = Cp0 / [ √(1−M²) + (M² / (1 + √(1−M²)))·(Cp0/2) ]
 */
export function karmanTsien(cp0: number, mach: number): number {
	if (mach <= 0) return cp0;
	if (mach >= 1) return Number.NEGATIVE_INFINITY;
	const beta = Math.sqrt(1 - mach * mach);
	const k = (mach * mach) / (1 + beta);
	return cp0 / (beta + k * (cp0 / 2));
}

/**
 * Inverse Karman-Tsien: recover the incompressible Cp0 from a Cp measured at
 * free-stream Mach M (used to de-correct an XFOIL CPmin run at Mach > 0 back to
 * the baseline needed for a critical-Mach solve).
 *
 * Cp0 = Cp·√(1−M²) / (1 − Cp·k/2),  k = M²/(1+√(1−M²))
 */
export function inverseKarmanTsien(cpM: number, mach: number): number {
	if (mach <= 0) return cpM;
	if (mach >= 1) return cpM;
	const beta = Math.sqrt(1 - mach * mach);
	const k = (mach * mach) / (1 + beta);
	return (cpM * beta) / (1 - (cpM * k) / 2);
}

/**
 * Critical Mach number for a given incompressible suction-peak Cp (Cp0, the
 * most-negative incompressible CPmin). Solves
 *   karmanTsien(Cp0, M) = criticalCp(M)
 * for M ∈ (0, 1) by bisection.
 *
 * Returns 1.0 when Cp0 ≥ 0 (no suction peak → no transonic concern in range).
 */
export function criticalMach(cp0: number): number {
	if (!Number.isFinite(cp0) || cp0 >= 0) return 1.0;

	// f(M) = corrected peak Cp − sonic Cp. At low M the sonic Cp is hugely
	// negative so f > 0; as M rises the sonic Cp climbs toward 0 while the
	// Karman-Tsien peak deepens, so f falls through 0 at Mcrit. The KT correction
	// has a denominator singularity at high M for a strong peak (it flips sign and
	// becomes non-physical), so we scan FORWARD for the FIRST sign change and stop
	// before that singularity rather than bracketing the whole [0,1] range.
	const ktDenom = (m: number): number => {
		const beta = Math.sqrt(1 - m * m);
		const k = (m * m) / (1 + beta);
		return beta + k * (cp0 / 2);
	};
	const f = (m: number): number => karmanTsien(cp0, m) - criticalCp(m);

	const step = 0.005;
	let prev = 0.05;
	let prevF = f(prev);
	if (prevF <= 0) return prev; // already supercritical at very low Mach (extreme peak)

	for (let m = prev + step; m < 1; m += step) {
		if (ktDenom(m) <= 1e-4) break; // KT correction breaks down past here
		const cur = f(m);
		if (cur <= 0) {
			// Bracketed [prev, m] — bisect.
			let lo = prev;
			let hi = m;
			for (let i = 0; i < 50; i++) {
				const mid = (lo + hi) / 2;
				if (f(mid) > 0) lo = mid;
				else hi = mid;
			}
			return Math.round(((lo + hi) / 2) * 1000) / 1000;
		}
		prev = m;
		prevF = cur;
	}
	return 1.0; // never reaches sonic below the KT breakdown
}

export interface CompressibilityInfo {
	/** Most-negative surface Cp (suction peak), at the run Mach. */
	CPmin: number;
	/** Critical free-stream Mach (local flow first reaches sonic). */
	Mcrit: number;
}

/**
 * Compute CPmin and the critical Mach from a Cp distribution. The distribution's
 * Cp already carries XFOIL's compressibility correction at `runMach`, so we
 * de-correct CPmin back to its incompressible value before the Mcrit solve.
 */
export function compressibilityInfo(
	cp: CpDistribution,
	runMach = 0,
): CompressibilityInfo {
	const cpMin = cpMinFromDistribution(cp);
	if (!Number.isFinite(cpMin)) return { CPmin: Number.NaN, Mcrit: Number.NaN };
	const cp0 = runMach > 0 ? inverseKarmanTsien(cpMin, runMach) : cpMin;
	return { CPmin: cpMin, Mcrit: criticalMach(cp0) };
}
