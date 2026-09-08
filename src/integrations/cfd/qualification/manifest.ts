import { createHash } from "node:crypto";
import { RUNTIME_ASSET_TEXT } from "../../../generated/runtime-assets";
import type { CfdDistributionFamily } from "../backend";
import type { CfdBackendId, CfdPresetId, CfdSupportState } from "../types";
import { evaluateQualificationEvidence } from "./evaluate";
import {
	SUPPORT_MANIFEST_SCHEMA_VERSION,
	isSafeQualificationRelativePath,
	qualificationEvidenceSchema,
	supportManifestSchema,
	type QualificationEvidence,
	type SupportManifest,
	type SupportManifestEntry,
} from "./schema";

import { cfdRuntimeIdentitySchema, sameCfdRuntimeIdentity, type CfdRuntimeIdentity } from "./runtime-identity";

const MAXIMUM_EVIDENCE_BYTES = 16 * 1024 * 1024;
const DISABLED_PRESETS = Object.freeze(["scale-resolving-3d"] as const);
const bundledManifest: unknown = JSON.parse(RUNTIME_ASSET_TEXT["src/integrations/cfd/qualification/support-manifest.json"]);

export interface QualificationEvidenceCandidate {
	readonly path: string;
	readonly bytes: Uint8Array;
	readonly artifactDigests: Readonly<Record<string, string>>;
}

export interface GenerateSupportManifestOptions {
	readonly now?: string | Date;
	readonly generatedAt?: string;
}

export interface CfdManifestQuery {
	readonly backend: CfdBackendId;
	readonly distributionFamily: CfdDistributionFamily;
	readonly backendVersion: string;
	readonly platform: NodeJS.Platform;
	readonly architecture: string;
	readonly preset: CfdPresetId;
	readonly runtimeIdentity?: CfdRuntimeIdentity;
}

export interface LoadedQualificationEvidence {
	readonly bytes: Uint8Array;
	readonly artifactDigests: Readonly<Record<string, string>>;
}

export interface ResolveCfdManifestSupportOptions {
	readonly now?: string | Date;
	readonly loadEvidence?: (path: string) => Promise<LoadedQualificationEvidence>;
}

export interface ResolvedCfdManifestSupport {
	readonly support: CfdSupportState;
	readonly testedVersionRange: string | null;
	readonly manifestRevision: string;
	readonly reasons: readonly string[];
}

interface ParsedEvidenceCandidate {
	readonly candidate: QualificationEvidenceCandidate;
	readonly evidence: QualificationEvidence;
	readonly tupleId: string;
	readonly generatedAt: number;
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

function timestamp(value: string | Date | undefined): string {
	const date = value instanceof Date ? value : new Date(value ?? Date.now());
	if (!Number.isFinite(date.getTime())) throw new TypeError("support manifest time must be valid");
	return date.toISOString();
}

function decodeEvidence(bytes: Uint8Array): QualificationEvidence {
	if (bytes.byteLength === 0 || bytes.byteLength > MAXIMUM_EVIDENCE_BYTES) {
		throw new TypeError("qualification evidence is outside its byte limit");
	}
	const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	return qualificationEvidenceSchema.parse(JSON.parse(text));
}

export function qualificationTupleId(
	value: Pick<
		QualificationEvidence,
		| "backend"
		| "distributionFamily"
		| "backendVersion"
		| "platform"
		| "architecture"
		| "preset"
		| "runtimeIdentity"
	>,
): string {
	return [
		value.backend,
		value.distributionFamily,
		value.backendVersion,
		value.platform,
		value.architecture,
		value.preset,
		value.runtimeIdentity?.sha256 ?? "unverified",
	].join(":");
}

function revisionPayload(
	manifest: Omit<SupportManifest, "revision">,
): string {
	return JSON.stringify(supportManifestSchema.omit({ revision: true }).parse(manifest));
}

export function computeSupportManifestRevision(
	manifest: Omit<SupportManifest, "revision">,
): string {
	return createHash("sha256").update(revisionPayload(manifest), "utf8").digest("hex");
}

export function parseSupportManifest(input: unknown): SupportManifest {
	const manifest = supportManifestSchema.parse(input);
	const ids = manifest.entries.map((entry) => entry.id);
	const sorted = [...ids].sort();
	if (new Set(ids).size !== ids.length || ids.some((id, index) => id !== sorted[index])) {
		throw new TypeError("support manifest tuple IDs must be unique and sorted");
	}
	for (const entry of manifest.entries) {
		if (entry.id !== qualificationTupleId(entry)) {
			throw new TypeError(`support manifest tuple ID does not match its fields: ${entry.id}`);
		}
	}
	const { revision, ...payload } = manifest;
	if (revision !== computeSupportManifestRevision(payload)) {
		throw new TypeError("support manifest revision does not match its content");
	}
	return manifest;
}

export function generateSupportManifest(
	candidates: readonly QualificationEvidenceCandidate[],
	options: GenerateSupportManifestOptions = {},
): SupportManifest {
	const now = timestamp(options.now);
	const entries: SupportManifestEntry[] = [];
	const latestByTuple = new Map<string, ParsedEvidenceCandidate>();
	const legacyBarriers = new Map<string, number>();
	for (const candidate of candidates) {
		if (!isSafeQualificationRelativePath(candidate.path)) {
			throw new TypeError(`qualification evidence path must be relative and contained: ${candidate.path}`);
		}
		const evidence = decodeEvidence(candidate.bytes);
		if (!evidence.backendVersion || !evidence.platform || !evidence.architecture) continue;
		const tupleId = qualificationTupleId(evidence);
		const generatedAt = Date.parse(evidence.generatedAt);
		if (!evidence.runtimeIdentity) {
			// A later legacy failure/revocation cannot silently restore an older
			// qualified build merely because its runtime was not recorded.
			const previous = legacyBarriers.get(tupleId);
			if (previous === undefined || previous < generatedAt) legacyBarriers.set(tupleId, generatedAt);
		}
		const parsed = { candidate, evidence, tupleId, generatedAt };
		const current = latestByTuple.get(tupleId);
		if (!current || generatedAt > current.generatedAt) {
			latestByTuple.set(tupleId, parsed);
			continue;
		}
		if (generatedAt < current.generatedAt) continue;
		const evidenceRevoked = evidence.status === "revoked" || evidence.review?.revoked;
		const currentRevoked =
			current.evidence.status === "revoked" || current.evidence.review?.revoked;
		if (evidenceRevoked !== currentRevoked) {
			if (evidenceRevoked) latestByTuple.set(tupleId, parsed);
			continue;
		}
		const evidenceFailed = evidence.status === "failed";
		const currentFailed = current.evidence.status === "failed";
		if (evidenceFailed !== currentFailed) {
			if (evidenceFailed) latestByTuple.set(tupleId, parsed);
			continue;
		}
		throw new TypeError(`duplicate qualification evidence revision for CFD tuple: ${tupleId}`);
	}
	const latest = [...latestByTuple.values()].sort((left, right) =>
		compareText(left.tupleId, right.tupleId),
	);
	for (const { candidate, evidence, tupleId: id, generatedAt } of latest) {
		if (!evidence.runtimeIdentity) continue;
		const legacyBarrier = legacyBarriers.get(qualificationTupleId({ ...evidence, runtimeIdentity: undefined }));
		if (legacyBarrier !== undefined && legacyBarrier >= generatedAt) continue;
		const evaluation = evaluateQualificationEvidence(evidence, {
			now,
			artifactDigests: candidate.artifactDigests,
		});
		if (!evaluation.qualified) continue;
		entries.push({
			id,
			backend: evidence.backend,
			distributionFamily: evidence.distributionFamily,
			backendVersion: evidence.backendVersion!,
			platform: evidence.platform!,
			architecture: evidence.architecture!,
			runtimeIdentity: evidence.runtimeIdentity,
			preset: evidence.preset,
			support: "qualified",
			testedVersionRange: evidence.backendVersion!,
			evidence: {
				path: candidate.path,
				sha256: createHash("sha256").update(candidate.bytes).digest("hex"),
			},
			reasons: [],
		});
	}
	entries.sort((left, right) => compareText(left.id, right.id));
	const payload: Omit<SupportManifest, "revision"> = {
		schemaVersion: SUPPORT_MANIFEST_SCHEMA_VERSION,
		generatedAt: options.generatedAt ? timestamp(options.generatedAt) : now,
		disabledPresets: [...DISABLED_PRESETS],
		entries,
	};
	return parseSupportManifest({
		...payload,
		revision: computeSupportManifestRevision(payload),
	});
}

export function serializeSupportManifest(manifest: SupportManifest): string {
	return `${JSON.stringify(parseSupportManifest(manifest), null, 2)}\n`;
}

export function loadBundledSupportManifest(): SupportManifest {
	return parseSupportManifest(bundledManifest);
}

function resolved(
	support: CfdSupportState,
	manifestRevision: string,
	reasons: readonly string[],
	testedVersionRange: string | null = null,
): ResolvedCfdManifestSupport {
	return Object.freeze({
		support,
		testedVersionRange,
		manifestRevision,
		reasons: Object.freeze([...reasons]),
	});
}

function evidenceMatchesQuery(
	evidence: QualificationEvidence,
	query: CfdManifestQuery,
): boolean {
	return (
		evidence.backend === query.backend
		&& evidence.distributionFamily === query.distributionFamily
		&& evidence.backendVersion === query.backendVersion
		&& evidence.platform === query.platform
		&& evidence.architecture === query.architecture
		&& evidence.preset === query.preset
		&& sameCfdRuntimeIdentity(evidence.runtimeIdentity, query.runtimeIdentity)
	);
}

export async function resolveCfdManifestSupport(
	manifestInput: unknown,
	query: CfdManifestQuery,
	options: ResolveCfdManifestSupportOptions = {},
): Promise<ResolvedCfdManifestSupport> {
	let manifest: SupportManifest;
	try {
		manifest = parseSupportManifest(manifestInput);
	} catch {
		return resolved("unsupported", "invalid", ["Support manifest is malformed"]);
	}
	if (manifest.disabledPresets.includes(query.preset as "scale-resolving-3d")) {
		return resolved("unsupported", manifest.revision, [`${query.preset} is disabled`]);
	}
	const installation = cfdRuntimeIdentitySchema.safeParse(query.runtimeIdentity);
	if (!installation.success) {
		return resolved("diagnostic-only", manifest.revision, ["The current solver runtime identity has not been verified"]);
	}
	// Snapshot the validated query across asynchronous evidence loading.
	const selectedQuery = { ...query, runtimeIdentity: installation.data };
	const id = qualificationTupleId(selectedQuery);
	const entry = manifest.entries.find((candidate) => candidate.id === id);
	if (!entry) {
		return resolved("diagnostic-only", manifest.revision, [
			"No qualified support-manifest entry exists for this installation",
		]);
	}
	if (entry.support !== "qualified") {
		return resolved(entry.support, manifest.revision, entry.reasons, entry.testedVersionRange);
	}
	if (!entry.evidence || !isSafeQualificationRelativePath(entry.evidence.path)) {
		return resolved("unsupported", manifest.revision, ["Qualified tuple has no safe evidence link"]);
	}
	if (!options.loadEvidence) {
		return resolved("unsupported", manifest.revision, ["Qualified tuple evidence is unavailable"]);
	}

	try {
		const loaded = await options.loadEvidence(entry.evidence.path);
		const digest = createHash("sha256").update(loaded.bytes).digest("hex");
		if (digest !== entry.evidence.sha256) {
			return resolved("unsupported", manifest.revision, ["Qualification evidence checksum mismatch"]);
		}
		const evidence = decodeEvidence(loaded.bytes);
		if (!evidenceMatchesQuery(evidence, selectedQuery)) {
			return resolved("unsupported", manifest.revision, ["Qualification evidence names another tuple"]);
		}
		const evaluation = evaluateQualificationEvidence(evidence, {
			now: options.now,
			artifactDigests: loaded.artifactDigests,
		});
		if (!evaluation.qualified) {
			return resolved(
				"unsupported",
				manifest.revision,
				evaluation.failures.map((failure) => failure.message),
			);
		}
		if (!evidenceMatchesQuery(evidence, query)) {
			return resolved("diagnostic-only", manifest.revision, ["The selected solver runtime changed while checking qualification"]);
		}
		return resolved("qualified", manifest.revision, [], entry.testedVersionRange);
	} catch {
		return resolved("unsupported", manifest.revision, ["Qualification evidence could not be loaded"]);
	}
}

export function resolveBundledCfdManifestSupport(
	query: CfdManifestQuery,
	options: ResolveCfdManifestSupportOptions = {},
): Promise<ResolvedCfdManifestSupport> {
	return resolveCfdManifestSupport(bundledManifest, query, options);
}
