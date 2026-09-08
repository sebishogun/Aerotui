import type {
	CfdBackendId,
	CfdDistributionFamily,
	CfdPresetId,
	CfdRequest,
	CfdResult,
	CfdSupportState,
} from "./types";
import type { RetainedGmshMesh } from "./mesh/types";

export type { CfdDistributionFamily } from "./types";

export interface CfdCapabilityReport {
	readonly backend: CfdBackendId;
	readonly detected: boolean;
	readonly available: boolean;
	readonly distributionFamily: CfdDistributionFamily;
	readonly version: string | null;
	readonly executablePaths: Readonly<Record<string, string>>;
	readonly solverFamilies: readonly string[];
	readonly turbulenceModels: readonly string[];
	readonly transitionModels: readonly string[];
	readonly meshUtilities: readonly string[];
	readonly fieldConverters: readonly string[];
	readonly platform: NodeJS.Platform;
	readonly architecture: string;
	readonly support: CfdSupportState;
	readonly testedVersionRange: string | null;
	readonly supportManifestRevision: string;
	readonly unsupportedReasons: readonly string[];
	readonly activationScript?: string;
	readonly tutorialsDir?: string;
	/** Current app-owned tool-selection revision, not runtime qualification identity. */
	readonly setupRevision?: string;
}

export interface CfdValidation {
	readonly supported: boolean;
	readonly reasons: readonly string[];
}

export interface CfdPreparedCase {
	readonly backend: CfdBackendId;
	readonly request: CfdRequest;
	readonly caseDir: string;
	readonly preparedAt: string;
	readonly metadata?: Readonly<Record<string, unknown>>;
}

export const CFD_EVENT_PHASES = [
	"validating",
	"preparing-geometry",
	"meshing",
	"launching",
	"iterating",
	"postprocessing",
	"validating-result",
] as const;

export type CfdEventPhase = (typeof CFD_EVENT_PHASES)[number];

export interface CfdProgressEvent {
	readonly phase: CfdEventPhase;
	readonly message: string;
	readonly progress?: number;
	readonly backend?: CfdBackendId;
}

export type CfdEventSink = (event: CfdProgressEvent) => void;

export interface CfdBackend {
	readonly id: CfdBackendId;
	readonly displayName: string;
	probe(signal?: AbortSignal): Promise<CfdCapabilityReport>;
	validate(request: CfdRequest, capability: CfdCapabilityReport): CfdValidation;
	prepare(
		request: CfdRequest,
		capability: CfdCapabilityReport,
		emit?: CfdEventSink,
		retainedMesh?: RetainedGmshMesh,
	): Promise<CfdPreparedCase>;
	execute(prepared: CfdPreparedCase, emit?: CfdEventSink): Promise<CfdResult>;
}

export type CfdBackendPreferenceTable = Readonly<
	Record<CfdPresetId, readonly CfdBackendId[]>
>;
