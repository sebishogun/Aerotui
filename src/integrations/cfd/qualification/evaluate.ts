import { cfdRuntimeIdentitySchema, cfdRuntimeCaptureProvenanceSchema, qualificationRuntimeRunIds } from "./runtime-identity";
import {
	QUALIFICATION_NEGATIVE_PATHS,
	QUALIFICATION_PERTURBATION_AXES,
	type QualificationArtifact,
	type QualificationEvidence,
} from "./schema";

export const QUALIFICATION_FAILURE_CODES = [
	"evidence-status-failed",
	"evidence-revoked",
	"evidence-expiry-missing",
	"evidence-stale",
	"platform-version-missing",
	"runtime-identity-missing",
	"runtime-identity-invalid",
	"runtime-observations-invalid",
	"distribution-family-unknown",
	"backend-distribution-mismatch",
	"reference-missing",
	"reference-license-missing",
	"reference-uncertainty-unreviewed",
	"operating-conditions-missing",
	"model-definition-missing",
	"artifact-missing",
	"artifact-checksum-mismatch",
	"mesh-family-missing",
	"mesh-coarse-missing",
	"mesh-medium-missing",
	"mesh-fine-missing",
	"mesh-level-duplicate",
	"mesh-geometry-mismatch",
	"mesh-refinement-invalid",
	"mesh-asymptotic-failed",
	"mesh-discretization-error-failed",
	"residual-convergence-failed",
	"force-window-failed",
	"steady-repeats-insufficient",
	"repeat-identity-mismatch",
	"repeat-mesh-undeclared",
	"repeatability-failed",
	"coefficient-validation-failed",
	"surface-evidence-missing",
	"surface-evidence-failed",
	"near-wall-evidence-missing",
	"near-wall-evidence-failed",
	"perturbation-geometry-missing",
	"perturbation-alpha-missing",
	"perturbation-reynolds-missing",
	"perturbation-mach-missing",
	"negative-path-cancellation-missing",
	"negative-path-timeout-missing",
	"negative-path-malformed-output-missing",
	"negative-path-divergence-missing",
	"negative-path-invalid-mesh-missing",
	"negative-path-missing-dependency-missing",
	"negative-path-field-conversion-failure-missing",
	"transition-location-evidence-missing",
	"compressible-cp-evidence-missing",
	"compressible-shock-evidence-missing",
	"unsteady-timesteps-insufficient",
	"unsteady-startup-discard-missing",
	"unsteady-statistics-failed",
	"unsteady-frequency-evidence-missing",
	"preset-disabled",
	"independent-review-failed",
] as const;

export type QualificationFailureCode = (typeof QUALIFICATION_FAILURE_CODES)[number];

export interface QualificationFailure {
	readonly code: QualificationFailureCode;
	readonly message: string;
}

export interface QualificationEvaluation {
	readonly qualified: boolean;
	readonly failures: readonly QualificationFailure[];
}

export interface QualificationEvaluationOptions {
	readonly now?: string | Date;
	readonly artifactDigests?: Readonly<Record<string, string>>;
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

export function listQualificationArtifacts(
	evidence: QualificationEvidence,
): readonly QualificationArtifact[] {
	const artifacts: QualificationArtifact[] = [];
	for (const observation of evidence.runtimeObservations ?? []) artifacts.push(observation.artifact);
	if (evidence.reference) artifacts.push(evidence.reference.artifact);
	if (evidence.review?.referenceUncertainty) artifacts.push(evidence.review.referenceUncertainty.artifact);
	if (evidence.meshFamily) {
		for (const level of evidence.meshFamily.levels) {
			artifacts.push({ path: level.path, sha256: level.sha256 });
		}
	}
	if (evidence.surfaceEvidence) artifacts.push(evidence.surfaceEvidence.artifact);
	if (evidence.nearWallEvidence) artifacts.push(evidence.nearWallEvidence.artifact);
	if (evidence.presetEvidence?.transition) {
		artifacts.push(evidence.presetEvidence.transition.artifact);
	}
	if (evidence.presetEvidence?.compressible) {
		artifacts.push(evidence.presetEvidence.compressible.artifact);
	}
	if (evidence.presetEvidence?.unsteady) {
		artifacts.push(evidence.presetEvidence.unsteady.artifact);
	}
	artifacts.sort((left, right) =>
		left.path === right.path ? compareText(left.sha256, right.sha256) : compareText(left.path, right.path),
	);
	return Object.freeze(artifacts);
}

function coefficientsInsideLimits(
	values: Readonly<{ CL: number; CD: number; CM: number }>,
	limits: Readonly<{ CL: number; CD: number; CM: number }>,
): boolean {
	return values.CL <= limits.CL && values.CD <= limits.CD && values.CM <= limits.CM;
}

export function evaluateQualificationEvidence(
	evidence: QualificationEvidence,
	options: QualificationEvaluationOptions = {},
): QualificationEvaluation {
	const failures: QualificationFailure[] = [];
	const add = (code: QualificationFailureCode, message: string): void => {
		failures.push(Object.freeze({ code, message }));
	};

	if (evidence.status === "failed") {
		add("evidence-status-failed", "qualification evidence records a failed run");
	}
	if (evidence.status === "revoked" || evidence.review?.revoked) {
		add("evidence-revoked", "qualification evidence has been revoked");
	}
	if (!evidence.validUntil) {
		add("evidence-expiry-missing", "qualification evidence has no validity deadline");
	} else {
		const now = options.now instanceof Date ? options.now.getTime() : Date.parse(options.now ?? new Date().toISOString());
		if (!Number.isFinite(now) || now > Date.parse(evidence.validUntil)) {
			add("evidence-stale", "qualification evidence is stale");
		}
	}
	if (!evidence.backendVersion || !evidence.platform || !evidence.architecture) {
		add("platform-version-missing", "backend version, platform, and architecture are mandatory");
	}
	if (!evidence.runtimeIdentity) {
		add("runtime-identity-missing", "qualification must identify the tested solver and runtime contents");
	} else if (!cfdRuntimeIdentitySchema.safeParse(evidence.runtimeIdentity).success) {
		add("runtime-identity-invalid", "solver runtime identity is malformed or its checksum differs");
	}
	const runtimeObservations = evidence.runtimeObservations ?? [];
	const requiredRunIds = qualificationRuntimeRunIds();
	const observedRunIds = new Set(runtimeObservations.map(({ runId }) => runId));
	const tracePaths = new Set(runtimeObservations.map(({ artifact }) => artifact.path));
	if (
		evidence.platform !== "linux"
		|| runtimeObservations.length !== requiredRunIds.length
		|| observedRunIds.size !== requiredRunIds.length
		|| tracePaths.size !== requiredRunIds.length
		|| requiredRunIds.some((id) => !observedRunIds.has(id))
		|| runtimeObservations.some(({ runtimeSha256, capture }) => runtimeSha256 !== evidence.runtimeIdentity?.sha256
			|| !cfdRuntimeCaptureProvenanceSchema.safeParse(capture).success)
		|| !evidence.runtimeIdentity?.artifacts.some(({ role }) => role === "loader")
		|| !evidence.runtimeIdentity?.artifacts.some(({ role }) => role === "library")
	) {
		add("runtime-observations-invalid", "every positive qualification run must retain matching supported runtime capture evidence");
	}
	if (evidence.distributionFamily === "unknown") {
		add("distribution-family-unknown", "qualification must name an exact solver distribution");
	}
	if (
		evidence.distributionFamily !== "unknown"
		&& ((evidence.backend === "su2" && evidence.distributionFamily !== "su2")
			|| (evidence.backend === "openfoam" && evidence.distributionFamily === "su2"))
	) {
		add("backend-distribution-mismatch", "backend and solver distribution do not match");
	}

	if (!evidence.reference) {
		add("reference-missing", "an independently documented reference is mandatory");
		add("reference-license-missing", "reference redistribution terms are mandatory");
	} else {
		if (!evidence.reference.redistribution.licenseId) {
			add("reference-license-missing", "reference license identifier is missing");
		}
		const assessment = evidence.review?.referenceUncertainty;
		const bounds = evidence.reference.uncertainty;
		const tolerance = evidence.coefficients?.tolerance;
		const coefficients = ["CL", "CD", "CM"] as const;
		if (
			!assessment?.approved
			|| !tolerance
			|| coefficients.some(coefficient => assessment.bounds[coefficient] !== bounds[coefficient]
				|| assessment.coefficientTolerance[coefficient] !== tolerance[coefficient])
			|| (assessment.basis === "published-bounds" && coefficients.some(coefficient => bounds[coefficient] === null))
		) {
			add("reference-uncertainty-unreviewed", "reference uncertainty needs an approved, linked assessment of the exact bounds and coefficient tolerances");
		}
	}
	if (!evidence.operatingConditions) {
		add("operating-conditions-missing", "reference operating conditions are mandatory");
	}
	if (!evidence.model) add("model-definition-missing", "physical and numerical models are mandatory");

	const artifactDigests = options.artifactDigests ?? {};
	for (const artifact of listQualificationArtifacts(evidence)) {
		const observed = artifactDigests[artifact.path];
		if (!observed) add("artifact-missing", `linked artifact is missing: ${artifact.path}`);
		else if (observed !== artifact.sha256) {
			add("artifact-checksum-mismatch", `linked artifact checksum differs: ${artifact.path}`);
		}
	}

	if (!evidence.meshFamily) {
		add("mesh-family-missing", "coarse, medium, and fine meshes are mandatory");
		for (const level of ["coarse", "medium", "fine"] as const) {
			add(`mesh-${level}-missing`, `${level} mesh is missing`);
		}
	} else {
		for (const level of ["coarse", "medium", "fine"] as const) {
			const count = evidence.meshFamily.levels.reduce(
				(total, candidate) => total + Number(candidate.level === level),
				0,
			);
			if (count === 0) add(`mesh-${level}-missing`, `${level} mesh is missing`);
			else if (count > 1) add("mesh-level-duplicate", `${level} mesh is declared more than once`);
		}
		if (
			evidence.reference
			&& evidence.meshFamily.geometryDigest !== evidence.reference.geometry.digest
		) {
			add("mesh-geometry-mismatch", "mesh family and reference use different geometry digests");
		}
		const coarse = evidence.meshFamily.levels.find((level) => level.level === "coarse");
		const medium = evidence.meshFamily.levels.find((level) => level.level === "medium");
		const fine = evidence.meshFamily.levels.find((level) => level.level === "fine");
		if (
			evidence.meshFamily.refinementRatio <= 1
			|| (coarse
				&& medium
				&& fine
				&& !(coarse.cellCount < medium.cellCount && medium.cellCount < fine.cellCount))
		) {
			add("mesh-refinement-invalid", "mesh levels do not form a valid coarse-to-fine family");
		}
		if (!evidence.meshFamily.asymptotic.passed || evidence.meshFamily.asymptotic.observedOrder === null) {
			add("mesh-asymptotic-failed", "mesh family lacks an asymptotic or GCI trend");
		}
		const gridError = evidence.meshFamily.asymptotic.gridError;
		const tolerance = evidence.coefficients?.tolerance;
		if (
			!gridError
			|| !tolerance
			|| (["CL", "CD", "CM"] as const).some(coefficient =>
				gridError.coefficientTolerance[coefficient] !== tolerance[coefficient])
			|| (["coarse", "medium", "fine"] as const).some(level =>
				!coefficientsInsideLimits(gridError.estimates[level], tolerance))
		) {
			add("mesh-discretization-error-failed", "every selectable mesh needs a grid-error estimate within the exact coefficient tolerances");
		}
	}

	if (!evidence.convergence?.residualPassed) {
		add("residual-convergence-failed", "residual convergence criteria did not pass");
	}
	if (!evidence.convergence?.forceWindowPassed) {
		add("force-window-failed", "rolling force and moment stability did not pass");
	}
	const cleanRepeats = evidence.repeats?.filter((repeat) => repeat.clean) ?? [];
	if (cleanRepeats.length < 3) {
		add("steady-repeats-insufficient", "at least three clean repeat runs are mandatory");
	}
	if (cleanRepeats.length > 0) {
		const first = cleanRepeats[0];
		if (
			cleanRepeats.some(
				(repeat) =>
					repeat.configDigest !== first.configDigest || repeat.meshDigest !== first.meshDigest,
			)
		) {
			add("repeat-identity-mismatch", "repeat runs did not use one config and mesh identity");
		}
		if (
			evidence.meshFamily
			&& cleanRepeats.some(
				(repeat) =>
					!evidence.meshFamily!.levels.some((level) => level.sha256 === repeat.meshDigest),
			)
		) {
			add("repeat-mesh-undeclared", "repeat runs used a mesh outside the declared family");
		}
	}
	if (
		!evidence.repeatability?.passed
		|| !coefficientsInsideLimits(
			evidence.repeatability.maximumSpan,
			evidence.repeatability.limits,
		)
	) {
		add("repeatability-failed", "repeatability exceeded its declared limits");
	}
	if (
		!evidence.coefficients?.passed
		|| !coefficientsInsideLimits(evidence.coefficients.error, evidence.coefficients.tolerance)
	) {
		add("coefficient-validation-failed", "coefficient errors exceeded declared tolerances");
	}
	if (!evidence.surfaceEvidence) {
		add("surface-evidence-missing", "surface pressure evidence is mandatory");
	} else if (!evidence.surfaceEvidence.passed) {
		add("surface-evidence-failed", "surface pressure evidence did not pass");
	}
	if (!evidence.nearWallEvidence) {
		add("near-wall-evidence-missing", "near-wall and y-plus evidence is mandatory");
	} else if (!evidence.nearWallEvidence.passed) {
		add("near-wall-evidence-failed", "near-wall evidence did not pass");
	}

	for (const axis of QUALIFICATION_PERTURBATION_AXES) {
		const passed = evidence.perturbations?.some(
			(perturbation) =>
				perturbation.axis === axis
				&& perturbation.passed
				&& perturbation.lower < perturbation.upper,
		);
		if (!passed) add(`perturbation-${axis}-missing`, `${axis} perturbation evidence is missing`);
	}
	for (const kind of QUALIFICATION_NEGATIVE_PATHS) {
		const passed = evidence.negativePaths?.some((result) => result.kind === kind && result.passed);
		if (!passed) add(`negative-path-${kind}-missing`, `${kind} negative-path evidence is missing`);
	}

	if (evidence.preset === "low-re-transition") {
		const transition = evidence.presetEvidence?.transition;
		if (!transition?.passed || !transition.sensitivityPassed) {
			add(
				"transition-location-evidence-missing",
				"transition location and sensitivity evidence are mandatory",
			);
		}
	}
	if (evidence.preset === "compressible-steady") {
		const compressible = evidence.presetEvidence?.compressible;
		if (!compressible?.cpPassed) {
			add("compressible-cp-evidence-missing", "compressible Cp evidence is mandatory");
		}
		if (!compressible?.shockLocationPassed) {
			add(
				"compressible-shock-evidence-missing",
				"compressible shock-location evidence is mandatory",
			);
		}
	}
	if (evidence.preset === "unsteady-separated") {
		const unsteady = evidence.presetEvidence?.unsteady;
		if (!unsteady || new Set(unsteady.timesteps).size < 3) {
			add("unsteady-timesteps-insufficient", "at least three unsteady timesteps are mandatory");
		}
		if (!unsteady?.startupDiscardPassed) {
			add("unsteady-startup-discard-missing", "unsteady startup discard evidence is mandatory");
		}
		if (!unsteady?.statisticsPassed) {
			add("unsteady-statistics-failed", "unsteady statistical consistency did not pass");
		}
		if (!unsteady?.frequencyEvidencePassed) {
			add("unsteady-frequency-evidence-missing", "frequency evidence is mandatory");
		}
	}
	if (evidence.preset === "scale-resolving-3d") {
		add("preset-disabled", "scale-resolving-3d is disabled");
	}
	if (!evidence.review?.approved || evidence.review.revoked) {
		add("independent-review-failed", "independent evidence review is missing or revoked");
	}

	return Object.freeze({ qualified: failures.length === 0, failures: Object.freeze(failures) });
}
