import { CfdError } from "./errors";
import type { CfdReferenceConvention } from "./types";

/** Bound periodic input before trigonometry and solver configuration. */
export function normalizeCfdAlpha(alphaDegrees: number): number {
	if (!Number.isFinite(alphaDegrees)) {
		throw new CfdError("unsupported-request", "alpha must be finite", { retryable: false });
	}
	return (alphaDegrees % 360) || 0;
}

/** Wind axes for the owned x-chordwise, y-spanwise, z-up section mesh. */
export function cfdWindReferenceConvention(alphaDegrees: number): CfdReferenceConvention {
	const radians = normalizeCfdAlpha(alphaDegrees) * (Math.PI / 180);
	const cosine = Math.cos(radians);
	const sine = Math.sin(radians);
	return Object.freeze({
		coordinates: "x-streamwise-y-spanwise-z-up",
		dragDirection: Object.freeze([cosine, 0, sine || 0] as const),
		liftDirection: Object.freeze([-sine || 0, 0, cosine] as const),
		// Preserve the solvers' pitch sign convention: drag x lift would give -y.
		pitchAxis: Object.freeze([0, 1, 0] as const),
		coefficientSigns: Object.freeze({ CL: 1, CD: 1, CM: 1 }),
	});
}
