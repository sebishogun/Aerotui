import { z } from "zod";
import { cfdRuntimeIdentitySchema, cfdRuntimeCaptureProvenanceSchema } from "./runtime-identity";

export const QUALIFICATION_SCHEMA_VERSION = 1 as const;
export const SUPPORT_MANIFEST_SCHEMA_VERSION = 2 as const;
export const QUALIFICATION_PERTURBATION_AXES = ["geometry", "alpha", "reynolds", "mach"] as const;
export const QUALIFICATION_NEGATIVE_PATHS = [
	"cancellation",
	"timeout",
	"malformed-output",
	"divergence",
	"invalid-mesh",
	"missing-dependency",
	"field-conversion-failure",
] as const;

export function isSafeQualificationRelativePath(path: string): boolean {
	if (path.length === 0 || path.includes("\0")) return false;
	if (path[0] === "/" || path[0] === "\\") return false;
	const first = path.charCodeAt(0) | 32;
	if (path.length >= 2 && first >= 97 && first <= 122 && path.charCodeAt(1) === 58) {
		return false;
	}
	let segmentStart = 0;
	for (let index = 0; index <= path.length; index++) {
		const separator = index === path.length || path[index] === "/" || path[index] === "\\";
		if (!separator) continue;
		if (
			index - segmentStart === 2
			&& path.charCodeAt(segmentStart) === 46
			&& path.charCodeAt(segmentStart + 1) === 46
		) {
			return false;
		}
		segmentStart = index + 1;
	}
	return true;
}

const nonEmptyString = z.string().trim().min(1);
const finiteNumber = z.number().finite();
const nonNegativeNumber = finiteNumber.nonnegative();
const positiveNumber = finiteNumber.positive();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.string().datetime();
// Evidence links use repository-relative paths so canonical fixtures can be shared across tuples.
const qualificationRelativePath = z
	.string()
	.min(1)
	.refine((path) => path === path.trim())
	.refine(isSafeQualificationRelativePath);

export const qualificationArtifactSchema = z
	.object({
		path: qualificationRelativePath,
		sha256,
	})
	.strict();

const coefficientTriplet = z
	.object({
		CL: nonNegativeNumber,
		CD: nonNegativeNumber,
		CM: nonNegativeNumber,
	})
	.strict();

// Null means no defensible bound is available; it must never become zero.
const referenceUncertainty = z.object({
	CL: nonNegativeNumber.nullable(),
	CD: nonNegativeNumber.nullable(),
	CM: nonNegativeNumber.nullable(),
}).strict();

const referenceSchema = z
	.object({
		sourceUrl: z.string().url(),
		citation: nonEmptyString,
		retrievedAt: timestamp,
		redistribution: z
			.object({
				licenseId: nonEmptyString.optional(),
				termsUrl: z.string().url(),
				allowsRedistribution: z.boolean(),
			})
			.strict(),
		geometry: z
			.object({
				name: nonEmptyString,
				digest: sha256,
				definition: nonEmptyString,
			})
			.strict(),
		uncertainty: referenceUncertainty,
		uncertaintyRationale: nonEmptyString.optional(),
		observedForceHalfRange: z.object({
			CL: nonNegativeNumber.optional(),
			CD: nonNegativeNumber.optional(),
			CM: nonNegativeNumber.optional(),
		}).strict().optional(),
		artifact: qualificationArtifactSchema,
	})
	.strict();

const meshLevelSchema = qualificationArtifactSchema.extend({
	level: z.enum(["coarse", "medium", "fine"]),
	cellCount: z.number().int().positive(),
});

const meshFamilySchema = z
	.object({
		geometryDigest: sha256,
		refinementRatio: positiveNumber.gt(1),
		levels: z.array(meshLevelSchema),
		asymptotic: z
			.object({
				passed: z.boolean(),
				observedOrder: positiveNumber.nullable(),
				/** Relative fine-grid GCI is undefined for a zero coefficient. */
				gci: nonNegativeNumber.nullable(),
				gridError: z.object({
					method: z.literal("equal-ratio-richardson"),
					factorOfSafety: z.literal(1.25),
					coefficientTolerance: coefficientTriplet,
					estimates: z.object({
						coarse: coefficientTriplet,
						medium: coefficientTriplet,
						fine: coefficientTriplet,
					}).strict(),
				}).strict().optional(),
			})
			.strict(),
	})
	.strict();

const repeatSchema = z
	.object({
		clean: z.boolean(),
		configDigest: sha256,
		meshDigest: sha256,
		CL: finiteNumber,
		CD: finiteNumber,
		CM: finiteNumber,
	})
	.strict();

const optionalPresetEvidenceSchema = z
	.object({
		transition: z
			.object({
				passed: z.boolean(),
				sensitivityPassed: z.boolean(),
				topLocation: nonNegativeNumber.max(1),
				bottomLocation: nonNegativeNumber.max(1),
				artifact: qualificationArtifactSchema,
			})
			.strict()
			.optional(),
		compressible: z
			.object({
				cpPassed: z.boolean(),
				shockLocationPassed: z.boolean(),
				artifact: qualificationArtifactSchema,
			})
			.strict()
			.optional(),
		unsteady: z
			.object({
				timesteps: z.array(positiveNumber),
				startupDiscardPassed: z.boolean(),
				statisticsPassed: z.boolean(),
				frequencyEvidencePassed: z.boolean(),
				artifact: qualificationArtifactSchema,
			})
			.strict()
			.optional(),
	})
	.strict();

const runtimeObservationEvidenceSchema = z.object({
	runId: nonEmptyString,
	runtimeSha256: sha256,
	capture: cfdRuntimeCaptureProvenanceSchema,
	artifact: qualificationArtifactSchema,
}).strict();

export const qualificationEvidenceSchema = z
	.object({
		schemaVersion: z.literal(QUALIFICATION_SCHEMA_VERSION),
		id: nonEmptyString,
		status: z.enum(["passed", "failed", "revoked"]),
		backend: z.enum(["openfoam", "su2"]),
		distributionFamily: z.enum(["foundation", "opencfd", "su2", "unknown"]),
		backendVersion: nonEmptyString.optional(),
		platform: nonEmptyString.optional(),
		architecture: nonEmptyString.optional(),
		// Legacy records remain readable; the evaluator never qualifies missing identity.
		runtimeIdentity: cfdRuntimeIdentitySchema.optional(),
		runtimeObservations: z.array(runtimeObservationEvidenceSchema).max(64).optional(),
		preset: z.enum([
			"low-speed-steady",
			"low-re-transition",
			"compressible-steady",
			"unsteady-separated",
			"scale-resolving-3d",
		]),
		generatedAt: timestamp,
		validUntil: timestamp.optional(),
		reference: referenceSchema.optional(),
		operatingConditions: z
			.object({
				alpha: finiteNumber,
				reynolds: positiveNumber,
				mach: nonNegativeNumber,
			})
			.strict()
			.optional(),
		meshFamily: meshFamilySchema.optional(),
		model: z
			.object({
				physicalModel: nonEmptyString,
				numericalModel: nonEmptyString,
				turbulenceModel: nonEmptyString,
				transitionModel: nonEmptyString.optional(),
			})
			.strict()
			.optional(),
		convergence: z
			.object({
				residualPassed: z.boolean(),
				forceWindowPassed: z.boolean(),
				policyDigest: sha256,
			})
			.strict()
			.optional(),
		repeats: z.array(repeatSchema).optional(),
		repeatability: z
			.object({
				passed: z.boolean(),
				maximumSpan: coefficientTriplet,
				limits: coefficientTriplet,
			})
			.strict()
			.optional(),
		coefficients: z
			.object({
				passed: z.boolean(),
				error: coefficientTriplet,
				tolerance: coefficientTriplet,
			})
			.strict()
			.optional(),
		surfaceEvidence: z
			.object({
				kind: z.enum(["cp", "shock-location"]),
				passed: z.boolean(),
				artifact: qualificationArtifactSchema,
			})
			.strict()
			.optional(),
		nearWallEvidence: z
			.object({
				passed: z.boolean(),
				firstCellHeight: positiveNumber,
				maximumYPlus: nonNegativeNumber,
				artifact: qualificationArtifactSchema,
			})
			.strict()
			.optional(),
		perturbations: z
			.array(
				z
					.object({
						axis: z.enum(QUALIFICATION_PERTURBATION_AXES),
						lower: finiteNumber,
						upper: finiteNumber,
						passed: z.boolean(),
					})
					.strict(),
			)
			.optional(),
		negativePaths: z
			.array(
				z
					.object({
						kind: z.enum(QUALIFICATION_NEGATIVE_PATHS),
						passed: z.boolean(),
					})
					.strict(),
			)
			.optional(),
		presetEvidence: optionalPresetEvidenceSchema.optional(),
		review: z
			.object({
				approved: z.boolean(),
				reviewer: nonEmptyString,
				reviewedAt: timestamp,
				revision: nonEmptyString,
				revoked: z.boolean(),
				referenceUncertainty: z.object({
					approved: z.boolean(),
					basis: z.enum(["published-bounds", "acceptance-rationale"]),
					rationale: nonEmptyString,
					artifact: qualificationArtifactSchema,
					bounds: referenceUncertainty,
					coefficientTolerance: coefficientTriplet,
				}).strict().optional(),
			})
			.strict()
			.optional(),
	})
	.strict();

export type QualificationEvidence = z.infer<typeof qualificationEvidenceSchema>;
export type QualificationArtifact = z.infer<typeof qualificationArtifactSchema>;

export const supportManifestEntrySchema = z
	.object({
		id: nonEmptyString,
		backend: z.enum(["openfoam", "su2"]),
		distributionFamily: z.enum(["foundation", "opencfd", "su2", "unknown"]),
		backendVersion: nonEmptyString,
		platform: nonEmptyString,
		architecture: nonEmptyString,
		runtimeIdentity: cfdRuntimeIdentitySchema,
		preset: z.enum([
			"low-speed-steady",
			"low-re-transition",
			"compressible-steady",
			"unsteady-separated",
			"scale-resolving-3d",
		]),
		support: z.enum(["qualified", "diagnostic-only", "unsupported"]),
		testedVersionRange: nonEmptyString.nullable(),
		evidence: qualificationArtifactSchema.optional(),
		reasons: z.array(nonEmptyString),
	})
	.strict();

export const supportManifestSchema = z
	.object({
		schemaVersion: z.literal(SUPPORT_MANIFEST_SCHEMA_VERSION),
		revision: sha256,
		generatedAt: timestamp,
		disabledPresets: z.array(z.literal("scale-resolving-3d")),
		entries: z.array(supportManifestEntrySchema),
	})
	.strict();

export type SupportManifest = z.infer<typeof supportManifestSchema>;
export type SupportManifestEntry = z.infer<typeof supportManifestEntrySchema>;
