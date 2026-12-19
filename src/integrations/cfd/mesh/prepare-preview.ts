import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CfdError } from "../errors";
import type { CfdEventSink } from "../backend";
import type { CfdGeometrySnapshot, CfdMeshPresetId, CfdRequest } from "../types";
import { generateGmshAirfoilMeshFiles } from "./gmsh";
import { MeshPreviewLoader } from "./preview-loader";
import type { CfdPlanarMesh } from "./planar";
import type { GeneratedGmshMeshFiles, RetainedGmshMesh } from "./types";

/** Session-owned generated mesh. Releasing it removes only its private directory. */
export interface PreparedCfdMeshPreview {
	readonly geometry: CfdGeometrySnapshot;
	readonly chord: number;
	readonly preset: CfdMeshPresetId;
	readonly contextKey: string;
	readonly files: GeneratedGmshMeshFiles;
	readonly mesh: CfdPlanarMesh;
	readonly source: RetainedGmshMesh;
	release(): Promise<void>;
}

export interface PrepareCfdMeshPreviewOptions {
	readonly emit?: CfdEventSink;
	readonly temporaryRoot?: string;
}

/** Generate the same owned section mesh as the solver, without starting a solve. */
export async function prepareCfdMeshPreview(
	request: CfdRequest,
	options: PrepareCfdMeshPreviewOptions = {},
): Promise<PreparedCfdMeshPreview> {
	const signal = request.signal ?? new AbortController().signal;
	const checkCancelled = (): void => {
		if (signal.aborted) throw new CfdError("cancellation", "Mesh preparation cancelled", { retryable: false });
	};
	checkCancelled();
	if (request.preset === "scale-resolving-3d") {
		throw new CfdError("unsupported-request", "A mesh generator is not defined for this fidelity yet", { retryable: false });
	}
	const directory = await mkdtemp(join(options.temporaryRoot ?? tmpdir(), "aerotui-mesh-preview-"));
	const loader = new MeshPreviewLoader();
	let releaseWork: Promise<void> | undefined;
	const release = (): Promise<void> => releaseWork ??= rm(directory, { recursive: true, force: true });
	try {
		let prepared: PreparedCfdMeshPreview;
		try {
			checkCancelled();
			options.emit?.({ phase: "meshing", message: `Generating the ${request.mesh} mesh for ${request.geometry.name}` });
			const files = await generateGmshAirfoilMeshFiles({ caseDir: directory, geometry: request.geometry,
				preset: request.mesh, chord: request.chord, signal });
			checkCancelled();
			const contextKey = JSON.stringify([request.geometry.digest, request.mesh, request.chord,
				request.backend, files.generatorVersion, files.scriptDigest]);
			options.emit?.({ phase: "meshing", message: "Reading the real cell edges and wall layers" });
			const preview = await loader.load({ path: files.meshPath, contextKey, signal });
			checkCancelled();
			if (Math.abs(preview.mesh.inspection.span / files.parameters.span - 1) > 1e-10) {
				throw new CfdError("invalid-mesh", "Generated mesh span disagrees with the selected physical chord", { retryable: false });
			}
			const source: RetainedGmshMesh = Object.freeze({ meshPath: files.meshPath, meshDigest: preview.mesh.inspection.digest,
				geometryDigest: request.geometry.digest, preset: request.mesh, chord: request.chord,
				scriptDigest: files.scriptDigest, generatorVersion: files.generatorVersion });
			prepared = Object.freeze({ geometry: request.geometry, chord: request.chord, preset: request.mesh,
				contextKey, files, mesh: preview.mesh, source, release });
		} finally { await loader.dispose(); }
		// Transfer ownership only after cleanup settles and cancellation is
		// checked again. Otherwise the caller never receives the release handle.
		checkCancelled();
		return prepared;
	} catch (error) {
		await release();
		throw error;
	}
}
