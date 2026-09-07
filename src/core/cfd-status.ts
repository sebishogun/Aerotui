/** Shared interpretation of CFD evidence by coefficient-analysis consumers. */
import { isCfdEngine } from "./engines";
import type { AeroResult, Polar } from "./types";

/** A null issue permits use of the coefficients, with their support label. */
export function cfdPointFailure(point: AeroResult): string | null {
	if (!isCfdEngine(point.source)) return null;
	const evidence = point.cfd;
	if (!evidence) return "CFD result has no convergence and support evidence";
	if (evidence.status !== "completed") return `CFD process ${evidence.status}; result ${evidence.resultId}`;
	if (!point.converged || evidence.convergence !== "converged") {
		return `CFD ${evidence.convergence}: ${evidence.reasons.join("; ") || "convergence not established"}; result ${evidence.resultId}`;
	}
	if (![point.CL, point.CD, point.CM].every(Number.isFinite)) return `CFD coefficients unavailable; result ${evidence.resultId}`;
	if (evidence.support === "unsupported" || (point.source === "su2" && evidence.support !== "qualified")) {
		return `CFD ${evidence.support}; result ${evidence.resultId}`;
	}
	return null;
}

/** Completion of a sweep requires every requested point, plus convergence. */
export function cfdPolarFailure(polar: Polar): string | null {
	if (!isCfdEngine(polar.source)) return null;
	if (polar.cancelled) return "CFD sweep cancelled";
	const accounting = polar.cfd;
	if (!accounting) return "CFD sweep has no completion accounting";
	if (!polar.points.length || polar.points.length !== accounting.completedPoints || accounting.completedPoints !== accounting.requestedPoints ||
		accounting.failures.length || accounting.remainingAlphas.length) {
		return `CFD sweep incomplete: ${accounting.completedPoints}/${accounting.requestedPoints} points completed`;
	}
	for (const point of polar.points) {
		const failure = cfdPointFailure(point);
		if (failure) return failure;
	}
	return null;
}
