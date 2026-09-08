import { CfdError } from "./errors";
import type { CfdProvenance, CfdYPlusMetadata } from "./types";

export interface CfdWallResolutionPolicy {
	readonly maximumYPlus: number;
}

export interface CfdWallResolutionEvidence {
	readonly state: "passed" | "failed" | "not-applicable";
	readonly maximumYPlus?: number;
	readonly measuredMaximumYPlus?: number;
	readonly reasons: readonly string[];
}

/** Predeclared acceptance for AeroTUI's matched, wall-resolved SA models. */
export const LOW_SPEED_SA_WALL_RESOLUTION: CfdWallResolutionPolicy = Object.freeze({ maximumYPlus: 1 });

export function evaluateCfdWallResolution(
	provenance: CfdProvenance,
	yPlus: CfdYPlusMetadata | undefined,
): CfdWallResolutionEvidence {
	if (yPlus && (!Number.isFinite(yPlus.minimum) || !Number.isFinite(yPlus.maximum)
		|| !Number.isFinite(yPlus.average) || yPlus.minimum < 0
		|| yPlus.minimum > yPlus.average || yPlus.average > yPlus.maximum)) {
		throw new CfdError("malformed-output", "wall y-plus measurements must be finite, nonnegative and ordered min <= average <= max", {
			backend: provenance.backend, retryable: false,
		});
	}
	const model = provenance.model;
	const policy = model?.wallResolution;
	if (policy && (!Number.isFinite(policy.maximumYPlus) || policy.maximumYPlus <= 0)) {
		throw new CfdError("malformed-output", "wall-resolution maximum y-plus limit must be finite and positive", {
			backend: provenance.backend, retryable: false,
		});
	}
	// These versioned contracts cannot bypass acceptance by dropping or changing
	// their model metadata when a result is reconstructed at a public boundary.
	const ownedSa = provenance.physicalContract === "openfoam-inc-rans-sa-low-speed-steady-v2"
		|| provenance.physicalContract === "su2-inc-rans-sa-low-speed-steady-v2";
	if (!ownedSa && model?.wallTreatment !== "wall-resolved-first-cell" && !policy) {
		return Object.freeze({ state: "not-applicable", reasons: Object.freeze([]) });
	}
	const reasons: string[] = [];
	if (ownedSa && model?.wallTreatment !== "wall-resolved-first-cell") {
		reasons.push("owned SA contract requires wall-resolved-first-cell model provenance");
	}
	if (!policy) reasons.push("wall-resolved result is missing its declared maximum y-plus limit");
	else if (ownedSa && policy.maximumYPlus > LOW_SPEED_SA_WALL_RESOLUTION.maximumYPlus) {
		reasons.push(`wall-resolution limit exceeds the owned SA contract maximum of ${LOW_SPEED_SA_WALL_RESOLUTION.maximumYPlus}`);
	}
	if (!yPlus) reasons.push("wall-resolved result is missing final wall y-plus measurements");
	else if (policy && yPlus.maximum > policy.maximumYPlus) {
		reasons.push(`maximum wall y+ ${yPlus.maximum} exceeds the declared limit of ${policy.maximumYPlus}`);
	}
	return Object.freeze({
		state: reasons.length === 0 ? "passed" : "failed",
		...(policy ? { maximumYPlus: policy.maximumYPlus } : {}),
		...(yPlus ? { measuredMaximumYPlus: yPlus.maximum } : {}),
		reasons: Object.freeze(reasons),
	});
}
