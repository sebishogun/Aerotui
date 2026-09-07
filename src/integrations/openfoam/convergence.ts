import {
	evaluateSteadyConvergence,
	OPENFOAM_TUTORIAL_CONVERGENCE_POLICY,
	type CfdConvergenceEvidence,
	type SteadyConvergenceInput,
	type SteadyConvergencePolicy,
} from "../cfd/convergence";
import { CfdError } from "../cfd/errors";
import type { OpenFoamResidualSample } from "./parser";

/** Diagnostic acceptance for the tutorial's sensible-enthalpy contract.
 * These limits do not certify a turbulence model, mesh or installation.
 */
export function getOpenFOAMTutorialConvergencePolicy(turbulenceModel: string): SteadyConvergencePolicy {
	const residualLimits: Record<string, number> = { p: 1e-5, U: 1e-5, h: 1e-5 };
	switch (turbulenceModel) {
		case "kOmegaSST":
		case "kOmega":
			residualLimits.k = 1e-5;
			residualLimits.omega = 1e-5;
			break;
		case "SpalartAllmaras":
			residualLimits.nuTilda = 1e-5;
			break;
		case "laminar":
			break;
		default:
			throw new CfdError("unsupported-request", "No tutorial convergence policy for the selected turbulence model", { backend: "openfoam", retryable: false });
	}
	return Object.freeze({ ...OPENFOAM_TUTORIAL_CONVERGENCE_POLICY, residualLimits: Object.freeze(residualLimits) });
}

interface TutorialConvergenceInput {
	readonly completed: boolean;
	readonly forceHistory: SteadyConvergenceInput["forceHistory"];
	readonly residualHistory: readonly OpenFoamResidualSample[];
	readonly finalIteration: number;
	readonly turbulenceModel: string;
}

/** A final dip is insufficient: every required equation must pass throughout
 * the contiguous final window. Gaps and absent model equations remain unknown.
 */
export function evaluateOpenFOAMTutorialConvergence(input: TutorialConvergenceInput): CfdConvergenceEvidence {
	const policy = getOpenFOAMTutorialConvergencePolicy(input.turbulenceModel);
	const requiredSamples = policy.windowSamples;
	const tail = input.residualHistory.slice(-requiredSamples);
	const last = tail.at(-1);
	const base = evaluateSteadyConvergence({
		completed: input.completed,
		forceHistory: input.forceHistory,
		residuals: last?.iteration === input.finalIteration ? last.residuals : {},
	}, policy);
	const reasons = [...base.reasons];
	let missing = false, failed = false;
	if (tail.length < requiredSamples) {
		reasons.push(`insufficient residual samples: need ${requiredSamples}, got ${tail.length}`);
		missing = true;
	}
	if (!Number.isSafeInteger(input.finalIteration) || input.finalIteration < requiredSamples
		|| tail.some((row, i) => row.iteration !== input.finalIteration - tail.length + 1 + i)) {
		reasons.push(`residual history is not contiguous through final force iteration ${input.finalIteration}`);
		missing = true;
	}
	const maxima: Record<string, number> = {};
	for (const [field, limit] of Object.entries(policy.residualLimits)) {
		let absent = false;
		for (const row of tail) {
			const value = row.residuals[field];
			if (value === undefined) { absent = true; continue; }
			if (!Number.isFinite(value) || value < 0) throw new Error(`residual history ${field} must be finite and non-negative`);
			maxima[field] = Math.max(maxima[field] ?? 0, value);
		}
		if (absent) {
			reasons.push(`missing ${field} residual in final ${requiredSamples}-iteration window`);
			missing = true;
		}
		if (maxima[field] > limit) {
			reasons.push(`${field} residual exceeded ${limit} in final ${requiredSamples}-iteration window`);
			failed = true;
		}
	}
	return Object.freeze({
		...base,
		state: failed || base.state === "unconverged" ? "unconverged" : missing || base.state === "indeterminate" ? "indeterminate" : "converged",
		reasons: Object.freeze(reasons),
		residualWindow: Object.freeze({
			samples: tail.length, requiredSamples,
			...(tail.length ? { firstIteration: tail[0].iteration, lastIteration: last!.iteration } : {}),
			maxima: Object.freeze(maxima), limits: policy.residualLimits,
		}),
	});
}
