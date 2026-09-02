import type { CfdGeometrySnapshot, CfdMeshMetadata, CfdMeshPresetId } from "../types";
import type {
	RunCommandTreeArgvOptions,
	RunCommandTreeResult,
} from "../../process-runner";

export const CFD_MESH_PHYSICAL_MARKERS = [
	"farfield",
	"airfoil-wall",
	"front",
	"back",
] as const;

export type CfdMeshPhysicalMarker = (typeof CFD_MESH_PHYSICAL_MARKERS)[number];
export type CfdMeshTopology =
	| "triangle"
	| "quadrilateral"
	| "tetrahedron"
	| "hexahedron"
	| "prism"
	| "pyramid"
	| "mixed"
	| "unknown";

export interface CfdMeshQualityLimits {
	readonly minimumQuality: number;
	readonly maximumSkewness: number;
	readonly maximumNonOrthogonality: number;
}

export interface CfdMeshParameters {
	readonly surfaceSize: number;
	readonly farfieldSize: number;
	readonly firstCellHeight: number;
	readonly boundaryLayerThickness: number;
	readonly boundaryLayerGrowth: number;
	readonly upstreamExtent: number;
	readonly downstreamExtent: number;
	readonly verticalExtent: number;
	readonly span: number;
	readonly spanwiseCells: 1;
	readonly qualityLimits: CfdMeshQualityLimits;
}

function meshParameters(
	values: Omit<CfdMeshParameters, "qualityLimits" | "spanwiseCells">,
): CfdMeshParameters {
	return Object.freeze({
		...values,
		spanwiseCells: 1 as const,
		qualityLimits: Object.freeze({
			minimumQuality: 1e-4,
			maximumSkewness: 0.98,
			maximumNonOrthogonality: 70,
		}),
	});
}

export const CFD_MESH_PARAMETERS: Readonly<Record<CfdMeshPresetId, CfdMeshParameters>> =
	Object.freeze({
		coarse: meshParameters({
			surfaceSize: 0.025,
			farfieldSize: 1,
			firstCellHeight: 5e-4,
			boundaryLayerThickness: 0.03,
			boundaryLayerGrowth: 1.25,
			upstreamExtent: 10,
			downstreamExtent: 20,
			verticalExtent: 10,
			span: 0.1,
		}),
		medium: meshParameters({
			surfaceSize: 0.0125,
			farfieldSize: 0.5,
			firstCellHeight: 2.5e-4,
			boundaryLayerThickness: 0.04,
			boundaryLayerGrowth: 1.2,
			upstreamExtent: 10,
			downstreamExtent: 20,
			verticalExtent: 10,
			span: 0.1,
		}),
		fine: meshParameters({
			surfaceSize: 0.00625,
			farfieldSize: 0.25,
			firstCellHeight: 1.25e-4,
			boundaryLayerThickness: 0.05,
			boundaryLayerGrowth: 1.15,
			upstreamExtent: 10,
			downstreamExtent: 20,
			verticalExtent: 10,
			span: 0.1,
		}),
	});

export const OPENFOAM_MESH_QUALITY_LIMITS: CfdMeshQualityLimits = Object.freeze({
	minimumQuality: 1e-4,
	maximumSkewness: 4,
	maximumNonOrthogonality: 70,
});

export type CfdArgvRunner = (
	options: RunCommandTreeArgvOptions,
) => Promise<RunCommandTreeResult>;

export interface GmshRenderResult {
	readonly text: string;
	readonly digest: string;
	readonly parameters: CfdMeshParameters;
}

export interface GmshMeshInspection extends CfdMeshMetadata {
	readonly topology: CfdMeshTopology;
	readonly markerCounts: Readonly<Record<CfdMeshPhysicalMarker, number>>;
	readonly minimumVolume: number;
	readonly spanwiseCells: 1;
}

export interface GeneratedGmshMeshMetadata extends GmshMeshInspection {
	readonly generatorVersion: string;
	readonly firstCellHeight: number;
	readonly parameters: CfdMeshParameters;
	readonly scriptDigest: string;
}

export interface GenerateGmshAirfoilMeshOptions {
	readonly caseDir: string;
	readonly geometry: CfdGeometrySnapshot;
	readonly preset: CfdMeshPresetId;
	readonly executable?: string;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	readonly maximumOutputBytes?: number;
	readonly maximumMeshBytes?: number;
	readonly run?: CfdArgvRunner;
}

export interface GeneratedGmshMesh {
	readonly geoPath: string;
	readonly meshPath: string;
	readonly gmshVersion: string;
	readonly scriptDigest: string;
	readonly metadata: GeneratedGmshMeshMetadata;
}

export interface MeshConversionMetadata {
	readonly targetFormat: "su2" | "openfoam";
	readonly path: string;
	readonly meshIdentity: string;
	readonly sourceMeshDigest: string;
	readonly convertedMeshDigest: string;
	readonly cellCount: number;
	/** `null` means the converter did not provide proof either way. */
	readonly topologyChanged: boolean | null;
	readonly maximumSkewness?: number;
	readonly maximumNonOrthogonality?: number;
}

export interface MeshConversionOutput {
	readonly targetFormat: MeshConversionMetadata["targetFormat"];
	readonly path: string;
	readonly digest: string;
	readonly cellCount: number;
	readonly topologyChanged: boolean | null;
	readonly maximumSkewness?: number;
	readonly maximumNonOrthogonality?: number;
}
