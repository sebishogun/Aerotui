import { CfdError } from "./errors";
import type { CfdBackendId } from "./types";

export type CfdConvergenceState =
	| "converged"
	| "unconverged"
	| "periodic"
	| "indeterminate";

export interface CfdConvergenceEvidence {
	readonly state: CfdConvergenceState;
	readonly residuals: Readonly<Record<string, number>>;
	readonly forceWindowSamples: number;
	readonly windowSpan: Readonly<{ CL: number; CD: number; CM: number }>;
	readonly reasons: readonly string[];
	/** Residual-window assessment, including incomplete or failing windows. */
	readonly residualWindow?: Readonly<{
		samples: number;
		requiredSamples: number;
		firstIteration?: number;
		lastIteration?: number;
		maxima: Readonly<Record<string, number>>;
		limits: Readonly<Record<string, number>>;
	}>;
}

export interface SteadyConvergencePolicy {
	readonly minimumSamples: number;
	readonly windowSamples: number;
	readonly residualLimits: Readonly<Record<string, number>>;
	readonly maximumWindowSpan: Readonly<{ CL: number; CD: number; CM: number }>;
}

/** A request may tighten the model minimum, but cannot omit or weaken it. */
export function resolveSteadyConvergencePolicy(
	requested: SteadyConvergencePolicy,
	minimum: SteadyConvergencePolicy,
	backend: CfdBackendId,
): SteadyConvergencePolicy {
	const unsupported = (message: string): never => {
		throw new CfdError("unsupported-request", message, { backend, retryable: false });
	};
	const positive = (value: number, name: string): void => {
		if (!Number.isFinite(value) || value <= 0) unsupported(`${name} must be finite and > 0`);
	};
	for (const name of ["minimumSamples", "windowSamples"] as const) {
		if (!Number.isSafeInteger(requested[name]) || requested[name] <= 0) {
			unsupported(`convergence.${name} must be a positive safe integer`);
		}
	}
	for (const [field, value] of Object.entries(requested.residualLimits)) {
		if (!Object.hasOwn(minimum.residualLimits, field)) unsupported(`unsupported ${backend} residual field: ${field}`);
		positive(value, `convergence.residualLimits.${field}`);
	}
	const residualLimits: Record<string, number> = {};
	for (const [field, limit] of Object.entries(minimum.residualLimits)) {
		residualLimits[field] = Math.min(limit, requested.residualLimits[field] ?? limit);
	}
	const maximumWindowSpan = { CL: 0, CD: 0, CM: 0 };
	for (const coefficient of ["CL", "CD", "CM"] as const) {
		positive(requested.maximumWindowSpan[coefficient], `convergence.maximumWindowSpan.${coefficient}`);
		maximumWindowSpan[coefficient] = Math.min(minimum.maximumWindowSpan[coefficient], requested.maximumWindowSpan[coefficient]);
	}
	return Object.freeze({
		minimumSamples: Math.max(minimum.minimumSamples, requested.minimumSamples),
		windowSamples: Math.max(minimum.windowSamples, requested.windowSamples),
		residualLimits: Object.freeze(residualLimits),
		maximumWindowSpan: Object.freeze(maximumWindowSpan),
	});
}

interface ForceSample {
	readonly Cl: number;
	readonly Cd: number;
	readonly Cm: number;
}

export interface SteadyConvergenceInput {
	readonly completed: boolean;
	readonly residuals: Readonly<Record<string, number>>;
	readonly CL?: ArrayLike<number>;
	readonly CD?: ArrayLike<number>;
	readonly CM?: ArrayLike<number>;
	readonly forceHistory?: readonly ForceSample[];
}

export const OPENFOAM_TUTORIAL_CONVERGENCE_POLICY: SteadyConvergencePolicy = Object.freeze({
	minimumSamples: 100,
	windowSamples: 100,
	// Foundation's tutorial residualControl already requires h/k/omega at 1e-5.
	// Preserve AeroTUI's existing p/U limits; solver stopping controls are separate.
	residualLimits: Object.freeze({ p: 1e-5, U: 1e-5, h: 1e-5, k: 1e-5, omega: 1e-5 }),
	maximumWindowSpan: Object.freeze({ CL: 1e-3, CD: 1e-4, CM: 1e-3 }),
});

function requireFiniteNonnegative(value: number, name: string): void {
	if (!Number.isFinite(value) || value < 0) {
		throw new Error(`${name} must be a finite non-negative number`);
	}
}

function requirePositiveInteger(value: number, name: string): void {
	if (!Number.isInteger(value) || value <= 0) {
		throw new Error(`${name} must be a finite positive integer`);
	}
}

/** Evaluate declared steady criteria without interpreting process exit as convergence. */
export function evaluateSteadyConvergence(
	input: SteadyConvergenceInput,
	policy: SteadyConvergencePolicy,
): CfdConvergenceEvidence {
	requirePositiveInteger(policy.minimumSamples, "minimumSamples");
	requirePositiveInteger(policy.windowSamples, "windowSamples");
	requireFiniteNonnegative(policy.maximumWindowSpan.CL, "maximumWindowSpan.CL");
	requireFiniteNonnegative(policy.maximumWindowSpan.CD, "maximumWindowSpan.CD");
	requireFiniteNonnegative(policy.maximumWindowSpan.CM, "maximumWindowSpan.CM");

	for (const field in policy.residualLimits) {
		requireFiniteNonnegative(policy.residualLimits[field], `residualLimits.${field}`);
	}

	const residuals: Record<string, number> = {};
	for (const field in input.residuals) {
		const value = input.residuals[field];
		requireFiniteNonnegative(value, `residuals.${field}`);
		residuals[field] = value;
	}

	const reasons: string[] = [];
	let failed = false;
	let missing = false;
	if (!input.completed) {
		reasons.push("process did not complete");
		failed = true;
	}

	for (const field in policy.residualLimits) {
		const value = input.residuals[field];
		if (value === undefined) {
			reasons.push(`missing ${field} residual`);
			missing = true;
		} else if (value > policy.residualLimits[field]) {
			reasons.push(`${field} residual exceeded ${policy.residualLimits[field]}`);
			failed = true;
		}
	}

	let sampleCount = 0;
	if (input.forceHistory) {
		sampleCount = input.forceHistory.length;
		for (let i = 0; i < sampleCount; i++) {
			const sample = input.forceHistory[i];
			requireFiniteNonnegative(Math.abs(sample.Cl), `forceHistory[${i}].Cl`);
			requireFiniteNonnegative(Math.abs(sample.Cd), `forceHistory[${i}].Cd`);
			requireFiniteNonnegative(Math.abs(sample.Cm), `forceHistory[${i}].Cm`);
		}
	} else if (input.CL && input.CD && input.CM) {
		if (input.CL.length !== input.CD.length || input.CL.length !== input.CM.length) {
			throw new Error("force histories must have equal lengths");
		}
		sampleCount = input.CL.length;
		for (let i = 0; i < sampleCount; i++) {
			requireFiniteNonnegative(Math.abs(input.CL[i]), `CL[${i}]`);
			requireFiniteNonnegative(Math.abs(input.CD[i]), `CD[${i}]`);
			requireFiniteNonnegative(Math.abs(input.CM[i]), `CM[${i}]`);
		}
	}

	const requiredSamples = Math.max(policy.minimumSamples, policy.windowSamples);
	if (sampleCount < requiredSamples) {
		reasons.push(`insufficient force samples: need ${requiredSamples}, got ${sampleCount}`);
		missing = true;
	}

	const forceWindowSamples = Math.min(sampleCount, policy.windowSamples);
	let minimumCL = Number.POSITIVE_INFINITY;
	let maximumCL = Number.NEGATIVE_INFINITY;
	let minimumCD = Number.POSITIVE_INFINITY;
	let maximumCD = Number.NEGATIVE_INFINITY;
	let minimumCM = Number.POSITIVE_INFINITY;
	let maximumCM = Number.NEGATIVE_INFINITY;
	const start = sampleCount - forceWindowSamples;
	for (let i = start; i < sampleCount; i++) {
		const CL = input.forceHistory ? input.forceHistory[i].Cl : (input.CL as ArrayLike<number>)[i];
		const CD = input.forceHistory ? input.forceHistory[i].Cd : (input.CD as ArrayLike<number>)[i];
		const CM = input.forceHistory ? input.forceHistory[i].Cm : (input.CM as ArrayLike<number>)[i];
		if (CL < minimumCL) minimumCL = CL;
		if (CL > maximumCL) maximumCL = CL;
		if (CD < minimumCD) minimumCD = CD;
		if (CD > maximumCD) maximumCD = CD;
		if (CM < minimumCM) minimumCM = CM;
		if (CM > maximumCM) maximumCM = CM;
	}

	const windowSpan = {
		CL: forceWindowSamples === 0 ? 0 : maximumCL - minimumCL,
		CD: forceWindowSamples === 0 ? 0 : maximumCD - minimumCD,
		CM: forceWindowSamples === 0 ? 0 : maximumCM - minimumCM,
	};
	if (forceWindowSamples === policy.windowSamples) {
		for (const coefficient of ["CL", "CD", "CM"] as const) {
			if (windowSpan[coefficient] > policy.maximumWindowSpan[coefficient]) {
				reasons.push(
					`${coefficient} rolling-window span exceeded ${policy.maximumWindowSpan[coefficient]}`,
				);
				failed = true;
			}
		}
	}

	return {
		state: failed ? "unconverged" : missing ? "indeterminate" : "converged",
		residuals: Object.freeze(residuals),
		forceWindowSamples,
		windowSpan: Object.freeze(windowSpan),
		reasons: Object.freeze(reasons),
	};
}
