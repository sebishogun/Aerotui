/**
 * Physics calculators and post-processing diagnostics for AeroTUI's v2.0 CFD
 * regimes: compressible steady RANS, low-Re transition (Langtry-Menter
 * gamma-Re_thetat), and unsteady separated URANS.
 *
 * Hot loops operate directly on contiguous typed arrays with zero per-sample
 * object allocations.
 */

export const ISA_SEA_LEVEL_TEMPERATURE_K = 288.15;
export const ISA_SEA_LEVEL_PRESSURE_PA = 101_325;
export const ISA_SEA_LEVEL_DENSITY_KG_M3 = 1.225;
export const STANDARD_AIR_GAMMA = 1.4;
export const STANDARD_AIR_GAS_CONSTANT = 287.058;
export const STANDARD_AIR_CP = 1004.703;
export const STANDARD_AIR_MOL_WEIGHT = 28.9647;
export const STANDARD_AIR_PRANDTL = 0.71;
export const STANDARD_AIR_SPEED_OF_SOUND = Math.sqrt(
	STANDARD_AIR_GAMMA * STANDARD_AIR_GAS_CONSTANT * ISA_SEA_LEVEL_TEMPERATURE_K,
);

export const DEFAULT_TRANSITION_NCRIT = 9;
export const MINIMUM_TRANSITION_TU = 2e-4;
export const MAXIMUM_TRANSITION_TU = 0.15;
export const DEFAULT_UNSTEADY_CONVECTIVE_TIMES = 10;
export const DEFAULT_UNSTEADY_DISCARD_FRACTION = 0.3;

export interface IsentropicFlowState {
	readonly mach: number;
	readonly reynolds: number;
	readonly chord: number;
	readonly gamma: number;
	readonly gasConstant: number;
	readonly temperature: number;
	readonly pressure: number;
	readonly density: number;
	readonly speedOfSound: number;
	readonly speed: number;
	readonly dynamicPressure: number;
	readonly dynamicViscosity: number;
	readonly kinematicViscosity: number;
	readonly totalTemperature: number;
	readonly totalPressure: number;
	readonly cpStar: number;
}

export interface LangtryMenterFreestream {
	readonly ncrit: number;
	readonly turbulenceIntensity: number;
	readonly viscosityRatio: number;
	readonly k: number;
	readonly omega: number;
	readonly gammaInt: number;
	readonly reThetat: number;
}

export interface UnsteadyTimeControls {
	readonly physicalTimeSeconds: number;
	readonly timeSteps: number;
	readonly deltaT: number;
	readonly convectiveTimeUnits: number;
}

export interface SurfaceShockSummary {
	readonly sampleCount: number;
	readonly minimumCp: number;
	readonly minimumCpXc: number;
	readonly hasSupersonicPocket: boolean;
	readonly supersonicStartXc: number | null;
	readonly supersonicEndXc: number | null;
	readonly hasShock: boolean;
	readonly shockXc: number | null;
	readonly shockCpJump: number;
	readonly maxAdverseGradient: number;
}

export interface CompressibleShockAnalysis {
	readonly mach: number;
	readonly cpStar: number;
	readonly upper: SurfaceShockSummary;
	readonly lower: SurfaceShockSummary;
	readonly hasShock: boolean;
	readonly primaryShockXc: number | null;
	readonly primarySurface: "upper" | "lower" | null;
}

export interface SurfaceTransitionSummary {
	readonly sampleCount: number;
	readonly locationXc: number;
	readonly detected: boolean;
	readonly method: "intermittency" | "skin-friction" | "laminar-to-te";
	readonly minimumCf: number;
	readonly peakTurbulentCf: number;
}

export interface TransitionLocationAnalysis {
	readonly upper: SurfaceTransitionSummary;
	readonly lower: SurfaceTransitionSummary;
	readonly topTransition: number;
	readonly bottomTransition: number;
}

export interface UnsteadyChannelStats {
	readonly mean: number;
	readonly rms: number;
	readonly minimum: number;
	readonly maximum: number;
	readonly span: number;
	readonly halfWindowDrift: number;
}

export interface UnsteadyForceAnalysis {
	readonly totalSamples: number;
	readonly discardedSamples: number;
	readonly analyzedSamples: number;
	readonly discardFraction: number;
	readonly windowDurationSeconds: number;
	readonly meanDeltaT: number;
	readonly CL: UnsteadyChannelStats;
	readonly CD: UnsteadyChannelStats;
	readonly CM: UnsteadyChannelStats;
	readonly dominantFrequencyHz: number | null;
	readonly strouhalNumber: number | null;
	readonly spectralConcentration: number;
	readonly estimatedCycles: number;
	readonly classification: "periodic" | "converged" | "unconverged" | "indeterminate";
	readonly reasons: readonly string[];
}

function requireFinitePositive(value: number, name: string): void {
	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError(`${name} must be finite and > 0`);
	}
}

/**
 * Exact isentropic sonic pressure coefficient Cp* where local Mach = 1.
 * Any surface region with Cp < Cp* is locally supersonic.
 */
export function criticalPressureCoefficient(
	mach: number,
	gamma = STANDARD_AIR_GAMMA,
): number {
	requireFinitePositive(mach, "mach");
	if (!Number.isFinite(gamma) || gamma <= 1) {
		throw new RangeError("gamma must be finite and > 1");
	}
	const m2 = mach * mach;
	const ratio = (2 + (gamma - 1) * m2) / (gamma + 1);
	const pressureRatio = ratio ** (gamma / (gamma - 1));
	return (2 / (gamma * m2)) * (pressureRatio - 1);
}

/**
 * Compute consistent ideal-gas freestream thermodynamic and transport state
 * matching exact Mach and Reynolds numbers.
 */
export function computeIsentropicFlowState(
	mach: number,
	reynolds: number,
	chord: number,
	options: {
		readonly temperature?: number;
		readonly pressure?: number;
		readonly gamma?: number;
		readonly gasConstant?: number;
	} = {},
): IsentropicFlowState {
	requireFinitePositive(mach, "mach");
	requireFinitePositive(reynolds, "reynolds");
	requireFinitePositive(chord, "chord");
	const temperature = options.temperature ?? ISA_SEA_LEVEL_TEMPERATURE_K;
	const pressure = options.pressure ?? ISA_SEA_LEVEL_PRESSURE_PA;
	const gamma = options.gamma ?? STANDARD_AIR_GAMMA;
	const gasConstant = options.gasConstant ?? STANDARD_AIR_GAS_CONSTANT;
	requireFinitePositive(temperature, "temperature");
	requireFinitePositive(pressure, "pressure");
	requireFinitePositive(gasConstant, "gasConstant");
	if (!Number.isFinite(gamma) || gamma <= 1) {
		throw new RangeError("gamma must be finite and > 1");
	}

	const density = pressure / (gasConstant * temperature);
	const speedOfSound = Math.sqrt(gamma * gasConstant * temperature);
	const speed = mach * speedOfSound;
	const dynamicPressure = 0.5 * density * speed * speed;
	const dynamicViscosity = (density * speed * chord) / reynolds;
	const kinematicViscosity = dynamicViscosity / density;
	const isentropicFactor = 1 + 0.5 * (gamma - 1) * mach * mach;
	const totalTemperature = temperature * isentropicFactor;
	const totalPressure = pressure * isentropicFactor ** (gamma / (gamma - 1));
	const cpStar = criticalPressureCoefficient(mach, gamma);

	return Object.freeze({
		mach,
		reynolds,
		chord,
		gamma,
		gasConstant,
		temperature,
		pressure,
		density,
		speedOfSound,
		speed,
		dynamicPressure,
		dynamicViscosity,
		kinematicViscosity,
		totalTemperature,
		totalPressure,
		cpStar,
	});
}

/**
 * Mack's empirical e^N correlation mapping amplification factor N_crit to
 * freestream turbulence intensity fraction Tu = exp(-(N_crit + 8.43) / 2.4).
 */
export function mackTurbulenceIntensityFromNcrit(ncrit = DEFAULT_TRANSITION_NCRIT): number {
	requireFinitePositive(ncrit, "ncrit");
	const raw = Math.exp(-(ncrit + 8.43) / 2.4);
	return Math.min(MAXIMUM_TRANSITION_TU, Math.max(MINIMUM_TRANSITION_TU, raw));
}

/**
 * Langtry & Menter (2009) empirical freestream momentum-thickness transition
 * Reynolds number correlation Re_theta_t(Tu%).
 */
export function langtryMenterFreestreamReThetat(turbulenceIntensityFraction: number): number {
	requireFinitePositive(turbulenceIntensityFraction, "turbulenceIntensityFraction");
	const tuPercent = Math.max(0.027, turbulenceIntensityFraction * 100);
	if (tuPercent <= 1.3) {
		return 1173.51 - 589.428 * tuPercent + 0.2196 / (tuPercent * tuPercent);
	}
	return 331.5 * (tuPercent - 0.5658) ** -0.671;
}

/**
 * Compute consistent freestream boundary conditions (k, omega, gammaInt,
 * ReThetat) for Langtry-Menter gamma-Re_theta_t transition models.
 */
export function computeLangtryMenterFreestream(
	speed: number,
	kinematicViscosity: number,
	ncrit = DEFAULT_TRANSITION_NCRIT,
	viscosityRatio = 1.0,
): LangtryMenterFreestream {
	requireFinitePositive(speed, "speed");
	requireFinitePositive(kinematicViscosity, "kinematicViscosity");
	requireFinitePositive(viscosityRatio, "viscosityRatio");
	const turbulenceIntensity = mackTurbulenceIntensityFromNcrit(ncrit);
	const k = 1.5 * (speed * turbulenceIntensity) ** 2;
	const omega = k / (kinematicViscosity * viscosityRatio);
	const reThetat = langtryMenterFreestreamReThetat(turbulenceIntensity);
	return Object.freeze({
		ncrit,
		turbulenceIntensity,
		viscosityRatio,
		k,
		omega,
		gammaInt: 1.0,
		reThetat,
	});
}

/**
 * Derive physical time duration and fixed timestep from flow speed, chord,
 * step count, and optional caller-supplied physicalTimeSeconds.
 */
export function computeUnsteadyTimeControls(
	speed: number,
	chord: number,
	timeSteps: number,
	physicalTimeSeconds?: number,
): UnsteadyTimeControls {
	requireFinitePositive(speed, "speed");
	requireFinitePositive(chord, "chord");
	if (!Number.isSafeInteger(timeSteps) || timeSteps <= 0) {
		throw new RangeError("timeSteps must be a positive safe integer");
	}
	const duration =
		physicalTimeSeconds ?? (DEFAULT_UNSTEADY_CONVECTIVE_TIMES * chord) / speed;
	requireFinitePositive(duration, "physicalTimeSeconds");
	const deltaT = duration / timeSteps;
	const convectiveTimeUnits = (duration * speed) / chord;
	return Object.freeze({
		physicalTimeSeconds: duration,
		timeSteps,
		deltaT,
		convectiveTimeUnits,
	});
}

/**
 * Insertion-sort small/medium index buffers or quicksort large ones by x[idx]
 * in-place without allocating per-element tuples.
 */
function sortIndicesByX(indices: Int32Array, length: number, x: ArrayLike<number>): void {
	if (length <= 1) return;
	// Iterative introspective quicksort + insertion sort tail (zero recursion overflow, zero alloc).
	const stack = new Int32Array(128);
	let top = 0;
	stack[top++] = 0;
	stack[top++] = length - 1;
	while (top > 0) {
		const right = stack[--top];
		const left = stack[--top];
		if (right - left <= 16) {
			for (let i = left + 1; i <= right; i++) {
				const key = indices[i];
				const keyX = x[key];
				let j = i - 1;
				while (j >= left && x[indices[j]] > keyX) {
					indices[j + 1] = indices[j];
					j--;
				}
				indices[j + 1] = key;
			}
			continue;
		}
		const mid = (left + right) >> 1;
		const pivotX = x[indices[mid]];
		let i = left;
		let j = right;
		while (i <= j) {
			while (x[indices[i]] < pivotX) i++;
			while (x[indices[j]] > pivotX) j--;
			if (i <= j) {
				const tmp = indices[i];
				indices[i] = indices[j];
				indices[j] = tmp;
				i++;
				j--;
			}
		}
		if (left < j) {
			stack[top++] = left;
			stack[top++] = j;
		}
		if (i < right) {
			stack[top++] = i;
			stack[top++] = right;
		}
	}
}

/**
 * Split airfoil surface samples into sorted upper (y >= 0) and lower (y < 0)
 * index buffers using a single pass over coordinates.
 */
function splitAndSortSurfaceIndices(
	x: ArrayLike<number>,
	y: ArrayLike<number>,
): {
	readonly upper: Int32Array;
	readonly upperCount: number;
	readonly lower: Int32Array;
	readonly lowerCount: number;
} {
	const count = x.length;
	let upperCount = 0;
	let lowerCount = 0;
	for (let i = 0; i < count; i++) {
		if (y[i] >= 0) upperCount++;
		else lowerCount++;
	}
	const upper = new Int32Array(upperCount);
	const lower = new Int32Array(lowerCount);
	let u = 0;
	let l = 0;
	for (let i = 0; i < count; i++) {
		if (y[i] >= 0) upper[u++] = i;
		else lower[l++] = i;
	}
	sortIndicesByX(upper, upperCount, x);
	sortIndicesByX(lower, lowerCount, x);
	return { upper, upperCount, lower, lowerCount };
}

function analyzeSurfaceShock(
	indices: Int32Array,
	count: number,
	x: ArrayLike<number>,
	cp: ArrayLike<number>,
	invChord: number,
	cpStar: number,
): SurfaceShockSummary {
	if (count < 4) {
		return Object.freeze({
			sampleCount: count,
			minimumCp: Number.NaN,
			minimumCpXc: Number.NaN,
			hasSupersonicPocket: false,
			supersonicStartXc: null,
			supersonicEndXc: null,
			hasShock: false,
			shockXc: null,
			shockCpJump: 0,
			maxAdverseGradient: 0,
		});
	}

	let minimumCp = Number.POSITIVE_INFINITY;
	let minimumCpPos = 0;
	let supersonicStartXc: number | null = null;
	let supersonicEndXc: number | null = null;

	for (let i = 0; i < count; i++) {
		const idx = indices[i];
		const valCp = cp[idx];
		const xc = x[idx] * invChord;
		if (valCp < minimumCp) {
			minimumCp = valCp;
			minimumCpPos = i;
		}
		if (valCp < cpStar) {
			if (supersonicStartXc === null) supersonicStartXc = xc;
			supersonicEndXc = xc;
		}
	}

	const hasSupersonicPocket = supersonicStartXc !== null;
	const minimumCpXc = x[indices[minimumCpPos]] * invChord;

	let maxAdverseGradient = 0;
	let bestShockXc: number | null = null;
	let bestShockJump = 0;

	// Scan downstream of the suction peak (skipping the final 2% TE singularity).
	const scanStart = Math.max(1, minimumCpPos + 1);
	for (let i = scanStart; i < count; i++) {
		const idxPrev = indices[i - 1];
		const idxCurr = indices[i];
		const xPrev = x[idxPrev] * invChord;
		const xCurr = x[idxCurr] * invChord;
		const dx = xCurr - xPrev;
		if (dx < 1e-5 || xCurr > 0.98) continue;
		const cpPrev = cp[idxPrev];
		const cpCurr = cp[idxCurr];
		const dCp = cpCurr - cpPrev;
		if (dCp <= 0) continue;
		const grad = dCp / dx;

		// Measure local pressure rise across a +/- 0.04c stencil around the steepest step.
		const windowLeftX = xPrev - 0.03;
		const windowRightX = xCurr + 0.03;
		let preCp = cpPrev;
		for (let k = i - 1; k >= minimumCpPos; k--) {
			const kx = x[indices[k]] * invChord;
			if (kx < windowLeftX) break;
			if (cp[indices[k]] < preCp) preCp = cp[indices[k]];
		}
		let postCp = cpCurr;
		for (let k = i; k < count; k++) {
			const kx = x[indices[k]] * invChord;
			if (kx > windowRightX) break;
			if (cp[indices[k]] > postCp) postCp = cp[indices[k]];
		}
		const localJump = postCp - preCp;
		const crossesSonic = preCp < cpStar && postCp > cpStar - 0.05;

		if (grad > maxAdverseGradient && (crossesSonic || !hasSupersonicPocket)) {
			maxAdverseGradient = grad;
			if (hasSupersonicPocket && crossesSonic && localJump >= 0.2 && grad >= 3.5) {
				bestShockXc = 0.5 * (xPrev + xCurr);
				bestShockJump = localJump;
			}
		}
	}

	return Object.freeze({
		sampleCount: count,
		minimumCp,
		minimumCpXc,
		hasSupersonicPocket,
		supersonicStartXc,
		supersonicEndXc,
		hasShock: bestShockXc !== null,
		shockXc: bestShockXc,
		shockCpJump: bestShockJump,
		maxAdverseGradient,
	});
}

/**
 * Detect transonic shocks and supersonic pockets from surface Cp(x, y)
 * distributions on upper and lower airfoil surfaces.
 */
export function detectCompressibleShock(
	x: ArrayLike<number>,
	y: ArrayLike<number>,
	cp: ArrayLike<number>,
	mach: number,
	chord = 1,
	gamma = STANDARD_AIR_GAMMA,
): CompressibleShockAnalysis {
	requireFinitePositive(mach, "mach");
	requireFinitePositive(chord, "chord");
	if (x.length !== y.length || x.length !== cp.length) {
		throw new RangeError("x, y, and cp must have equal lengths");
	}
	for (let i = 0; i < x.length; i++) {
		if (!Number.isFinite(x[i]) || !Number.isFinite(y[i]) || !Number.isFinite(cp[i])) {
			throw new RangeError(`Non-finite surface pressure sample at index ${i}`);
		}
	}
	const cpStar = criticalPressureCoefficient(mach, gamma);
	const invChord = 1 / chord;
	const { upper, upperCount, lower, lowerCount } = splitAndSortSurfaceIndices(x, y);
	const upperSummary = analyzeSurfaceShock(upper, upperCount, x, cp, invChord, cpStar);
	const lowerSummary = analyzeSurfaceShock(lower, lowerCount, x, cp, invChord, cpStar);

	let primaryShockXc: number | null = null;
	let primarySurface: "upper" | "lower" | null = null;
	if (upperSummary.hasShock && lowerSummary.hasShock) {
		if (upperSummary.shockCpJump >= lowerSummary.shockCpJump) {
			primaryShockXc = upperSummary.shockXc;
			primarySurface = "upper";
		} else {
			primaryShockXc = lowerSummary.shockXc;
			primarySurface = "lower";
		}
	} else if (upperSummary.hasShock) {
		primaryShockXc = upperSummary.shockXc;
		primarySurface = "upper";
	} else if (lowerSummary.hasShock) {
		primaryShockXc = lowerSummary.shockXc;
		primarySurface = "lower";
	}

	return Object.freeze({
		mach,
		cpStar,
		upper: upperSummary,
		lower: lowerSummary,
		hasShock: primaryShockXc !== null,
		primaryShockXc,
		primarySurface,
	});
}

function analyzeSurfaceTransition(
	indices: Int32Array,
	count: number,
	x: ArrayLike<number>,
	cf: ArrayLike<number>,
	intermittency: ArrayLike<number> | undefined,
	invChord: number,
): SurfaceTransitionSummary {
	if (count < 4) {
		return Object.freeze({
			sampleCount: count,
			locationXc: Number.NaN,
			detected: false,
			method: "laminar-to-te",
			minimumCf: Number.NaN,
			peakTurbulentCf: Number.NaN,
		});
	}

	// Priority 1: direct boundary-layer intermittency crossing gamma_int >= 0.5
	// (when sampled inside the BL / near-wall cell, avoiding freestream gamma = 1).
	if (intermittency) {
		let sawLaminar = false;
		for (let i = 0; i < count; i++) {
			const idx = indices[i];
			const xc = x[idx] * invChord;
			if (xc < 0.01 || xc > 0.99) continue;
			const gamma = intermittency[idx];
			if (gamma < 0.2) sawLaminar = true;
			else if (sawLaminar && gamma >= 0.5) {
				const prevIdx = indices[Math.max(0, i - 1)];
				const prevXc = x[prevIdx] * invChord;
				const prevGamma = intermittency[prevIdx];
				const frac = gamma > prevGamma ? (0.5 - prevGamma) / (gamma - prevGamma) : 0.5;
				const locationXc = Math.min(1, Math.max(0, prevXc + frac * (xc - prevXc)));
				return Object.freeze({
					sampleCount: count,
					locationXc,
					detected: true,
					method: "intermittency",
					minimumCf: cf[prevIdx],
					peakTurbulentCf: cf[idx],
				});
			}
		}
	}

	// Priority 2: universal Cf(x) laminar-drop -> turbulent-rise detector.
	// Skip the leading-edge stagnation/acceleration peak (x/c < 0.03) and TE (x/c > 0.97).
	let minCf = Number.POSITIVE_INFINITY;
	let minPos = -1;
	let bestTransitionXc = 1.0;
	let detected = false;
	let bestMinCf = Number.POSITIVE_INFINITY;
	let bestPeakCf = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < count; i++) {
		const idx = indices[i];
		const xc = x[idx] * invChord;
		if (xc < 0.03 || xc > 0.97) continue;
		const valCf = cf[idx];
		if (valCf < minCf) {
			minCf = valCf;
			minPos = i;
		}
		if (minPos >= 0 && i > minPos) {
			const rise = valCf - minCf;
			const threshold = Math.max(1.2e-3, Math.max(minCf, 0) * 0.8);
			if (rise >= threshold && valCf >= 1.8e-3) {
				// Find the midpoint between the laminar minimum and this turbulent recovery point.
				const midCf = minCf + 0.5 * rise;
				let transXc = 0.5 * (x[indices[minPos]] + x[idx]) * invChord;
				for (let k = minPos + 1; k <= i; k++) {
					const cfPrev = cf[indices[k - 1]];
					const cfCurr = cf[indices[k]];
					if (cfCurr >= midCf && cfCurr > cfPrev) {
						const frac = (midCf - cfPrev) / (cfCurr - cfPrev);
						const x0 = x[indices[k - 1]] * invChord;
						const x1 = x[indices[k]] * invChord;
						transXc = x0 + frac * (x1 - x0);
						break;
					}
				}
				// Find local turbulent peak just downstream of onset.
				let peakCf = valCf;
				const searchEndXc = Math.min(0.98, xc + 0.15);
				for (let k = i; k < count; k++) {
					if (x[indices[k]] * invChord > searchEndXc) break;
					if (cf[indices[k]] > peakCf) peakCf = cf[indices[k]];
				}
				bestTransitionXc = Math.min(1, Math.max(0, transXc));
				bestMinCf = minCf;
				bestPeakCf = peakCf;
				detected = true;
				break;
			}
		}
	}

	if (!detected) {
		bestMinCf = Number.isFinite(minCf) ? minCf : cf[indices[count - 1]];
		bestPeakCf = bestMinCf;
	}

	return Object.freeze({
		sampleCount: count,
		locationXc: bestTransitionXc,
		detected,
		method: detected ? "skin-friction" : "laminar-to-te",
		minimumCf: bestMinCf,
		peakTurbulentCf: bestPeakCf,
	});
}

/**
 * Detect upper and lower boundary-layer transition locations x_tr / c from
 * streamwise skin-friction Cf(x) (and optional near-wall intermittency).
 */
export function detectTransitionLocations(
	x: ArrayLike<number>,
	y: ArrayLike<number>,
	cf: ArrayLike<number>,
	options: { readonly chord?: number; readonly intermittency?: ArrayLike<number> } = {},
): TransitionLocationAnalysis {
	const chord = options.chord ?? 1;
	requireFinitePositive(chord, "chord");
	if (x.length !== y.length || x.length !== cf.length) {
		throw new RangeError("x, y, and cf must have equal lengths");
	}
	if (options.intermittency && options.intermittency.length !== x.length) {
		throw new RangeError("intermittency must match coordinate length");
	}
	for (let i = 0; i < x.length; i++) {
		if (!Number.isFinite(x[i]) || !Number.isFinite(y[i]) || !Number.isFinite(cf[i])) {
			throw new RangeError(`Non-finite skin-friction sample at index ${i}`);
		}
	}
	const invChord = 1 / chord;
	const { upper, upperCount, lower, lowerCount } = splitAndSortSurfaceIndices(x, y);
	const upperSummary = analyzeSurfaceTransition(
		upper,
		upperCount,
		x,
		cf,
		options.intermittency,
		invChord,
	);
	const lowerSummary = analyzeSurfaceTransition(
		lower,
		lowerCount,
		x,
		cf,
		options.intermittency,
		invChord,
	);
	return Object.freeze({
		upper: upperSummary,
		lower: lowerSummary,
		topTransition: upperSummary.locationXc,
		bottomTransition: lowerSummary.locationXc,
	});
}

function channelStats(
	values: ArrayLike<number>,
	start: number,
	end: number,
): UnsteadyChannelStats {
	const count = end - start;
	if (count <= 0) {
		return Object.freeze({
			mean: Number.NaN,
			rms: Number.NaN,
			minimum: Number.NaN,
			maximum: Number.NaN,
			span: Number.NaN,
			halfWindowDrift: Number.NaN,
		});
	}
	const half = start + (count >> 1);
	let mean = 0;
	let m2 = 0;
	let minimum = Number.POSITIVE_INFINITY;
	let maximum = Number.NEGATIVE_INFINITY;
	let sumFirst = 0;
	let sumSecond = 0;
	for (let i = start; i < end; i++) {
		const v = values[i];
		const k = i - start + 1;
		const delta = v - mean;
		mean += delta / k;
		m2 += delta * (v - mean);
		if (v < minimum) minimum = v;
		if (v > maximum) maximum = v;
		if (i < half) sumFirst += v;
		else sumSecond += v;
	}
	const firstCount = Math.max(1, half - start);
	const secondCount = Math.max(1, end - half);
	const rms = Math.sqrt(m2 / count);
	const halfWindowDrift = Math.abs(sumSecond / secondCount - sumFirst / firstCount);
	return Object.freeze({
		mean,
		rms,
		minimum,
		maximum,
		span: maximum - minimum,
		halfWindowDrift,
	});
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT on contiguous real/imag buffers
 * of power-of-two length (zero per-element allocations).
 */
function fftRadix2(re: Float64Array, im: Float64Array): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		while ((j & bit) !== 0) {
			j ^= bit;
			bit >>= 1;
		}
		j ^= bit;
		if (i < j) {
			const tr = re[i];
			re[i] = re[j];
			re[j] = tr;
			const ti = im[i];
			im[i] = im[j];
			im[j] = ti;
		}
	}
	for (let len = 2; len <= n; len <<= 1) {
		const half = len >> 1;
		const ang = (-2 * Math.PI) / len;
		const wStepRe = Math.cos(ang);
		const wStepIm = Math.sin(ang);
		for (let i = 0; i < n; i += len) {
			let wRe = 1;
			let wIm = 0;
			for (let j = 0; j < half; j++) {
				const uRe = re[i + j];
				const uIm = im[i + j];
				const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
				const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
				re[i + j] = uRe + vRe;
				im[i + j] = uIm + vIm;
				re[i + j + half] = uRe - vRe;
				im[i + j + half] = uIm - vIm;
				const nextRe = wRe * wStepRe - wIm * wStepIm;
				wIm = wRe * wStepIm + wIm * wStepRe;
				wRe = nextRe;
			}
		}
	}
}

/**
 * Analyze an unsteady force-coefficient time series: discard the startup
 * transient, compute time-averaged mean/RMS statistics and stationarity drift,
 * and extract dominant vortex-shedding frequency & Strouhal number via direct
 * zero-allocation DFT over physically valid Strouhal bands.
 */
export function analyzeUnsteadyForceSeries(
	time: ArrayLike<number>,
	CL: ArrayLike<number>,
	CD: ArrayLike<number>,
	CM: ArrayLike<number>,
	options: {
		readonly chord: number;
		readonly speed: number;
		readonly completed: boolean;
		readonly discardFraction?: number;
		readonly minimumSamples?: number;
	},
): UnsteadyForceAnalysis {
	requireFinitePositive(options.chord, "chord");
	requireFinitePositive(options.speed, "speed");
	const totalSamples = time.length;
	if (CL.length !== totalSamples || CD.length !== totalSamples || CM.length !== totalSamples) {
		throw new RangeError("Unsteady time and coefficient series must have equal lengths");
	}
	for (let i = 0; i < totalSamples; i++) {
		if (
			!Number.isFinite(time[i])
			|| !Number.isFinite(CL[i])
			|| !Number.isFinite(CD[i])
			|| !Number.isFinite(CM[i])
		) {
			throw new RangeError(`Non-finite unsteady sample at index ${i}`);
		}
		if (i > 0 && time[i] <= time[i - 1]) {
			throw new RangeError(`Unsteady time series must be strictly increasing at index ${i}`);
		}
	}

	const discardFraction = options.discardFraction ?? DEFAULT_UNSTEADY_DISCARD_FRACTION;
	if (!Number.isFinite(discardFraction) || discardFraction < 0 || discardFraction >= 0.9) {
		throw new RangeError("discardFraction must be in [0, 0.9)");
	}
	const minimumSamples = options.minimumSamples ?? 32;
	const discardedSamples = Math.floor(totalSamples * discardFraction);
	const analyzedSamples = totalSamples - discardedSamples;
	const reasons: string[] = [];

	if (!options.completed) reasons.push("process did not complete");
	if (analyzedSamples < minimumSamples) {
		reasons.push(
			`insufficient post-discard samples: need ${minimumSamples}, got ${analyzedSamples}`,
		);
	}

	const clStats = channelStats(CL, discardedSamples, totalSamples);
	const cdStats = channelStats(CD, discardedSamples, totalSamples);
	const cmStats = channelStats(CM, discardedSamples, totalSamples);
	const windowDurationSeconds =
		analyzedSamples >= 2 ? time[totalSamples - 1] - time[discardedSamples] : 0;
	const meanDeltaT = analyzedSamples >= 2 ? windowDurationSeconds / (analyzedSamples - 1) : 0;

	// O(N log N) spectrum of detrended CL(t) over bins k = 1..floor(M/2).
	let dominantFrequencyHz: number | null = null;
	let strouhalNumber: number | null = null;
	let spectralConcentration = 0;
	let estimatedCycles = 0;

	if (analyzedSamples >= 16 && windowDurationSeconds > 0 && clStats.rms > 1e-9) {
		const meanCL = clStats.mean;
		const stScale = options.chord / options.speed;
		let halfBins: number;
		let df: number;
		let powers: Float64Array;

		if (analyzedSamples <= 1024) {
			// Exact Hann-windowed DFT via Goertzel's recurrence (no inner cos/sin).
			const n = analyzedSamples;
			halfBins = n >> 1;
			df = 1 / (n * meanDeltaT);
			powers = new Float64Array(halfBins + 1);
			const windowed = new Float64Array(n);
			const hannScale = n > 1 ? (2 * Math.PI) / (n - 1) : 0;
			for (let j = 0; j < n; j++) {
				const w = 0.5 * (1 - Math.cos(hannScale * j));
				windowed[j] = (CL[discardedSamples + j] - meanCL) * w;
			}
			const twoPiInvN = (2 * Math.PI) / n;
			for (let k = 1; k <= halfBins; k++) {
				const omega = twoPiInvN * k;
				const coeff = 2 * Math.cos(omega);
				let s0 = 0;
				let s1 = 0;
				let s2 = 0;
				for (let j = 0; j < n; j++) {
					s0 = windowed[j] + coeff * s1 - s2;
					s2 = s1;
					s1 = s0;
				}
				powers[k] = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
			}
		} else {
			// Trailing largest power-of-two block -> Hann-windowed radix-2 FFT.
			let fftSize = 1;
			while ((fftSize << 1) <= analyzedSamples) fftSize <<= 1;
			halfBins = fftSize >> 1;
			df = 1 / (fftSize * meanDeltaT);
			const startOffset = totalSamples - fftSize;
			const re = new Float64Array(fftSize);
			const im = new Float64Array(fftSize);
			const hannScale = (2 * Math.PI) / (fftSize - 1);
			for (let j = 0; j < fftSize; j++) {
				const w = 0.5 * (1 - Math.cos(hannScale * j));
				re[j] = (CL[startOffset + j] - meanCL) * w;
			}
			fftRadix2(re, im);
			powers = new Float64Array(halfBins + 1);
			for (let k = 1; k <= halfBins; k++) {
				powers[k] = re[k] * re[k] + im[k] * im[k];
			}
		}

		let totalPower = 0;
		let peakPower = 0;
		let peakBin = 0;
		for (let k = 1; k <= halfBins; k++) {
			const power = powers[k];
			totalPower += power;
			if (power > peakPower) {
				peakPower = power;
				peakBin = k;
			}
		}

		if (peakBin > 0 && totalPower > 0) {
			// Hann mainlobe spans peakBin +/- 2 bins.
			let bandPower = powers[peakBin];
			for (let d = 1; d <= 2; d++) {
				if (peakBin - d >= 1) bandPower += powers[peakBin - d];
				if (peakBin + d <= halfBins) bandPower += powers[peakBin + d];
			}
			spectralConcentration = Math.min(1, bandPower / totalPower);

			// Quadratic log-power interpolation on Hann mainlobe for sub-bin accuracy (< 0.2%).
			let refinedBin = peakBin;
			if (peakBin > 1 && peakBin < halfBins && powers[peakBin - 1] > 0 && powers[peakBin + 1] > 0) {
				const a = Math.log(powers[peakBin - 1]);
				const b = Math.log(powers[peakBin]);
				const c = Math.log(powers[peakBin + 1]);
				const denom = a - 2 * b + c;
				if (Math.abs(denom) > 1e-12) {
					const delta = 0.5 * (a - c) / denom;
					if (Number.isFinite(delta) && Math.abs(delta) <= 0.5) {
						refinedBin = peakBin + delta;
					}
				}
			}
			dominantFrequencyHz = refinedBin * df;
			strouhalNumber = dominantFrequencyHz * stScale;
			estimatedCycles = dominantFrequencyHz * windowDurationSeconds;
		}
	}

	let classification: UnsteadyForceAnalysis["classification"];
	if (!options.completed) {
		classification = "unconverged";
	} else if (analyzedSamples < minimumSamples || windowDurationSeconds <= 0) {
		classification = "indeterminate";
	} else if (clStats.span <= 1e-3 && cdStats.span <= 1e-4 && cmStats.span <= 1e-3) {
		classification = "converged";
	} else {
		const clDriftLimit = Math.max(0.05, 0.25 * clStats.rms);
		const cdDriftLimit = Math.max(0.005, 0.25 * cdStats.rms);
		const stationary = clStats.halfWindowDrift <= clDriftLimit && cdStats.halfWindowDrift <= cdDriftLimit;
		const coherent = spectralConcentration >= 0.25 && estimatedCycles >= 1.5;
		if (stationary && coherent) {
			classification = "periodic";
		} else {
			if (!stationary) {
				reasons.push(
					`unsteady mean has not reached statistical stationarity (CL drift ${clStats.halfWindowDrift.toFixed(4)}, CD drift ${cdStats.halfWindowDrift.toFixed(5)})`,
				);
			}
			if (!coherent) {
				reasons.push(
					`insufficient periodic shedding cycles or spectral coherence (cycles ${estimatedCycles.toFixed(2)}, concentration ${spectralConcentration.toFixed(2)})`,
				);
			}
			classification = "unconverged";
		}
	}

	return Object.freeze({
		totalSamples,
		discardedSamples,
		analyzedSamples,
		discardFraction,
		windowDurationSeconds,
		meanDeltaT,
		CL: clStats,
		CD: cdStats,
		CM: cmStats,
		dominantFrequencyHz,
		strouhalNumber,
		spectralConcentration,
		estimatedCycles,
		classification,
		reasons: Object.freeze(reasons),
	});
}
