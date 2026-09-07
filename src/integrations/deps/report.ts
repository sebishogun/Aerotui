import type { CfdPresetId, CfdSupportState } from "../cfd/types";
import {
	DEPENDENCY_CATALOG, FEATURE_CATALOG, isDependencyId, isFeatureId,
	type DependencyId, type FeatureId,
} from "./catalog";

export type DependencyState = "not-checked" | "missing" | "detected" | "activation-required" | "incompatible" | "broken" | "operational";

export interface DependencyCheck {
	readonly name: string;
	readonly level: "detection" | "activation" | "compatibility" | "operation";
	readonly outcome: "passed" | "failed" | "inconclusive";
	readonly detail: string;
}

export interface DependencyObservation {
	readonly id: DependencyId;
	readonly state: DependencyState;
	/** Checks required for this observation; optional diagnostics belong in reason. */
	readonly checks: readonly DependencyCheck[];
	readonly checkedAt?: string;
	readonly path?: string;
	readonly version?: string;
	readonly reason?: string;
	/** Restrict evidence from a setup-specific tool to the features it actually checked. */
	readonly applicableFeatures?: readonly FeatureId[];
	/** Supplied by scientific support evaluation, never inferred from operation. */
	readonly qualification?: Readonly<{
		/** Fidelity actually evaluated; older unscoped observations cannot enable a preset. */
		preset?: CfdPresetId;
		status: CfdSupportState;
		manifestRevision: string;
		reasons: readonly string[];
	}>;
}

export interface DependencyPlatform {
	readonly os: string;
	readonly architecture: string;
	readonly distro?: string;
}

export interface FeatureReadiness {
	readonly ready: boolean;
	readonly unmetRequirements: readonly (readonly DependencyId[])[];
}

export interface UnifiedDependencyReport {
	readonly schemaVersion: 1;
	readonly platform: DependencyPlatform;
	readonly dependencies: Readonly<Record<DependencyId, DependencyObservation>>;
	readonly features: Readonly<Record<FeatureId, FeatureReadiness>>;
	readonly selectedFeatures: readonly FeatureId[];
	/** Operational readiness of the selected features, independent of qualification. */
	readonly ready: boolean;
}

export interface DependencyReportInput {
	readonly platform: DependencyPlatform;
	readonly observations: readonly DependencyObservation[];
	readonly features?: readonly string[];
}

export function createDependencyObservation(observation: DependencyObservation): DependencyObservation {
	if (!isDependencyId(observation.id)) throw new TypeError(`Unknown dependency: ${observation.id}`);
	if (observation.applicableFeatures && (!observation.applicableFeatures.length || observation.applicableFeatures.some(id => !isFeatureId(id)))) throw new TypeError("Invalid dependency evidence feature scope");
	if (observation.state === "operational" && (
		!observation.checks.some((check) => check.level === "operation" && check.outcome === "passed")
		|| observation.checks.some((check) => check.outcome !== "passed")
	)) {
		throw new TypeError(`Operational dependency ${observation.id} requires consistent passing operational evidence`);
	}
	return Object.freeze({
		id: observation.id,
		state: observation.state,
		checks: Object.freeze(observation.checks.map((check) => Object.freeze({
			name: check.name, level: check.level, outcome: check.outcome, detail: check.detail,
		}))),
		...(observation.checkedAt === undefined ? {} : { checkedAt: observation.checkedAt }),
		...(observation.path === undefined ? {} : { path: observation.path }),
		...(observation.version === undefined ? {} : { version: observation.version }),
		...(observation.reason === undefined ? {} : { reason: observation.reason }),
		...(observation.applicableFeatures === undefined ? {} : { applicableFeatures: Object.freeze([...new Set(observation.applicableFeatures)]) }),
		...(observation.qualification === undefined ? {} : { qualification: Object.freeze({
			...(observation.qualification.preset === undefined ? {} : { preset: observation.qualification.preset }),
			status: observation.qualification.status,
			manifestRevision: observation.qualification.manifestRevision,
			reasons: Object.freeze([...observation.qualification.reasons]),
		}) }),
	});
}

/** Build one complete immutable report from explicit observations; no I/O or probing. */
export function createDependencyReport(input: DependencyReportInput): UnifiedDependencyReport {
	const selectedFeatures: FeatureId[] = [];
	for (const id of input.features ?? ["core"]) {
		if (!isFeatureId(id)) throw new TypeError(`Unknown feature: ${id}`);
		if (!selectedFeatures.includes(id)) selectedFeatures.push(id);
	}
	if (selectedFeatures.length === 0) selectedFeatures.push("core");
	// Every key comes from the static catalog; absent evidence remains unchecked.
	const dependencies = Object.fromEntries<DependencyObservation>((Object.keys(DEPENDENCY_CATALOG) as DependencyId[]).map((id) => [id, Object.freeze({
		id, state: "not-checked", checks: Object.freeze([]), reason: "Not checked",
	})])) as Record<DependencyId, DependencyObservation>;
	const seen = new Set<DependencyId>();
	for (const observation of input.observations) {
		if (!isDependencyId(observation.id)) throw new TypeError(`Unknown dependency: ${observation.id}`);
		if (seen.has(observation.id)) throw new TypeError(`Duplicate dependency observation: ${observation.id}`);
		seen.add(observation.id);
		dependencies[observation.id] = createDependencyObservation(observation);
	}
	const features = Object.fromEntries(Object.entries(FEATURE_CATALOG).map(([id, descriptor]) => {
		const unmetRequirements = descriptor.requirements.filter((alternatives) =>
			!alternatives.some((dependency) => dependencies[dependency].state === "operational"
				&& (!dependencies[dependency].applicableFeatures || dependencies[dependency].applicableFeatures!.includes(id as FeatureId))));
		return [id, Object.freeze({ ready: unmetRequirements.length === 0, unmetRequirements: Object.freeze(unmetRequirements) })];
	})) as Record<FeatureId, FeatureReadiness>;
	return Object.freeze({
		schemaVersion: 1,
		platform: Object.freeze({
			os: input.platform.os,
			architecture: input.platform.architecture,
			...(input.platform.distro === undefined ? {} : { distro: input.platform.distro }),
		}),
		dependencies: Object.freeze(dependencies),
		features: Object.freeze(features),
		selectedFeatures: Object.freeze(selectedFeatures),
		ready: selectedFeatures.every((feature) => features[feature].ready),
	});
}
