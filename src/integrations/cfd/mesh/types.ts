import type { CfdGeometrySnapshot, CfdMeshMetadata, CfdMeshPresetId } from "../types";
import { CfdError } from "../errors";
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

/**
 * Structured C-grid presets (see ./cgrid.ts). Lengths are chord ratios.
 * Levels refine by 2 in every direction (cells per side, normal cells, wall
 * spacing, LE/TE spacing; wake growth by its square root) for grid studies.
 * First cells of 1e-6 / 5e-7 / 2.5e-7 chord keep y+ below 1 up to Re ≈ 9e6.
 */
export interface CfdMeshParameters {
	/** Cells along each surface, trailing edge to leading edge. */
	readonly surfaceCellsPerSide: number;
	/** Cells from the wall (and wake cut) to the farfield. */
	readonly normalCells: number;
	readonly firstCellHeight: number;
	/** Leading edge to upstream boundary; the outer arc radius is this plus half a chord. */
	readonly farfieldDistance: number;
	/** Trailing edge to outflow boundary. */
	readonly wakeLength: number;
	readonly leadingEdgeSpacing: number;
	readonly trailingEdgeSpacing: number;
	readonly wakeGrowth: number;
	readonly span: number;
	readonly spanwiseCells: 1;
	readonly qualityLimits: CfdMeshQualityLimits;
}

function meshParameters(
	values: Omit<CfdMeshParameters, "qualityLimits" | "spanwiseCells" | "farfieldDistance" | "wakeLength" | "span">,
): CfdMeshParameters {
	return Object.freeze({
		...values,
		farfieldDistance: 500,
		wakeLength: 500,
		span: 0.1,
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
			surfaceCellsPerSide: 64,
			normalCells: 80,
			firstCellHeight: 1e-6,
			leadingEdgeSpacing: 2e-3,
			trailingEdgeSpacing: 4e-3,
			wakeGrowth: 1.3,
		}),
		medium: meshParameters({
			surfaceCellsPerSide: 128,
			normalCells: 160,
			firstCellHeight: 5e-7,
			leadingEdgeSpacing: 1e-3,
			trailingEdgeSpacing: 2e-3,
			wakeGrowth: 1.14,
		}),
		fine: meshParameters({
			surfaceCellsPerSide: 256,
			normalCells: 320,
			firstCellHeight: 2.5e-7,
			leadingEdgeSpacing: 5e-4,
			trailingEdgeSpacing: 1e-3,
			wakeGrowth: 1.068,
		}),
	});

export const OPENFOAM_MESH_QUALITY_LIMITS: CfdMeshQualityLimits = Object.freeze({
	minimumQuality: 1e-4,
	maximumSkewness: 4,
	maximumNonOrthogonality: 70,
});

/** Preset lengths are chord ratios; return physical lengths in metres. */
export function getCfdMeshParameters(preset: CfdMeshPresetId, chord = 1): CfdMeshParameters {
	const base = CFD_MESH_PARAMETERS[preset];
	if (!base) throw new CfdError("unsupported-request", `Unknown CFD mesh preset: ${preset}`, { retryable: false });
	if (!Number.isFinite(chord) || chord <= 0) {
		throw new CfdError("unsupported-request", "chord must be finite and > 0", { retryable: false });
	}
	if (chord === 1) return base;
	const scaled = { ...base };
	for (const key of [
		"firstCellHeight", "farfieldDistance", "wakeLength", "leadingEdgeSpacing", "trailingEdgeSpacing", "span",
	] as const) {
		const length = base[key] * chord;
		if (!Number.isFinite(length) || length <= 0) {
			throw new CfdError("unsupported-request", `derived mesh ${key} must be finite and > 0`, { retryable: false });
		}
		scaled[key] = length;
	}
	return Object.freeze(scaled);
}

export type CfdArgvRunner = (
	options: RunCommandTreeArgvOptions,
) => Promise<RunCommandTreeResult>;

/** Canonical generator input: its digest identifies the mesh a case or preview uses. */
export interface MeshSpecRender {
	readonly text: string;
	readonly digest: string;
	readonly parameters: CfdMeshParameters;
}

export interface GmshMeshInspection extends CfdMeshMetadata {
	/** Measured distance between the two spanwise node planes, in metres. */
	readonly span: number;
	readonly topology: CfdMeshTopology;
	readonly markerCounts: Readonly<Record<CfdMeshPhysicalMarker, number>>;
	readonly minimumVolume: number;
	readonly spanwiseCells: 1;
}

export interface GeneratedGmshMeshMetadata extends GmshMeshInspection {
	readonly generatorVersion: string;
	readonly physicalChord: number;
	readonly span: number;
	readonly firstCellHeight: number;
	readonly parameters: CfdMeshParameters;
	readonly scriptDigest: string;
}

export interface GenerateGmshAirfoilMeshOptions {
	readonly caseDir: string;
	readonly geometry: CfdGeometrySnapshot;
	readonly preset: CfdMeshPresetId;
	/** Physical chord in metres; canonical geometry remains normalized. */
	readonly chord?: number;
	readonly signal?: AbortSignal;
	readonly maximumMeshBytes?: number;
	/** Copy these verified preview bytes instead of generating the mesh again. */
	readonly retainedMesh?: RetainedGmshMesh;
}

/** Identity of a session-owned preview; consumers copy into their own case. */
export interface RetainedGmshMesh {
	readonly meshPath: string;
	readonly meshDigest: string;
	readonly geometryDigest: string;
	readonly preset: CfdMeshPresetId;
	readonly chord: number;
	readonly scriptDigest: string;
	readonly generatorVersion: string;
}

/** Native output before structural/quality inspection; never solver acceptance. */
export interface GeneratedGmshMeshFiles {
	/** The canonical generator input written beside the mesh. */
	readonly specPath: string;
	readonly meshPath: string;
	readonly generatorVersion: string;
	readonly scriptDigest: string;
	readonly parameters: CfdMeshParameters;
}

export interface GeneratedGmshMesh extends Omit<GeneratedGmshMeshFiles, "parameters"> {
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
	/** checkMesh's measure; wall-resolved meshes exceed its 1000:1 warning threshold by design. */
	readonly maximumAspectRatio?: number;
}

export interface MeshConversionOutput {
	readonly targetFormat: MeshConversionMetadata["targetFormat"];
	readonly path: string;
	readonly digest: string;
	readonly cellCount: number;
	readonly topologyChanged: boolean | null;
	readonly maximumSkewness?: number;
	readonly maximumNonOrthogonality?: number;
	readonly maximumAspectRatio?: number;
}
