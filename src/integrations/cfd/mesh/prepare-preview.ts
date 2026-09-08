import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CfdError } from "../errors";
import type { CfdEventSink } from "../backend";
import type { CfdGeometrySnapshot, CfdMeshPresetId, CfdRequest } from "../types";
import type { DependencyProbe } from "../../deps/collector";
import { createCfdDependencyProbe } from "../../deps/cfd-probe";
import { generateGmshAirfoilMeshFiles } from "./gmsh";
import { MeshPreviewLoader } from "./preview-loader";
import type { CfdPlanarMesh } from "./planar";
import type { CfdArgvRunner, GeneratedGmshMeshFiles, RetainedGmshMesh } from "./types";

const probeGmsh = createCfdDependencyProbe();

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
	readonly executable?: string;
	readonly run?: CfdArgvRunner;
	readonly probe?: DependencyProbe;
	readonly timeoutMs?: number;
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
	if (request.preset !== "low-speed-steady") {
		throw new CfdError("unsupported-request", "A mesh generator is not defined for this fidelity yet", { retryable: false });
	}
	options.emit?.({ phase: "preparing-geometry", message: "Checking the selected Gmsh installation" });
	let executable = options.executable;
	if (!executable) {
		const features = request.backend === "auto" ? ["openfoam", "su2"] : [request.backend];
		const tool = await (options.probe ?? probeGmsh)("gmsh", { signal, mode: "detect", features });
		checkCancelled();
		if (!["detected", "operational"].includes(tool.state) || !tool.path) {
			throw new CfdError("missing-dependency", tool.reason ?? "Select a Gmsh installation in CFD setup", { retryable: false });
		}
		executable = tool.path;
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
				preset: request.mesh, chord: request.chord, executable, signal, run: options.run, timeoutMs: options.timeoutMs });
			checkCancelled();
			const contextKey = JSON.stringify([request.geometry.digest, request.mesh, request.chord,
				request.backend, executable, files.gmshVersion, files.scriptDigest]);
			options.emit?.({ phase: "meshing", message: "Reading the real cell edges and wall layers" });
			const preview = await loader.load({ path: files.meshPath, contextKey, signal });
			checkCancelled();
			if (Math.abs(preview.mesh.inspection.span / files.parameters.span - 1) > 1e-10) {
				throw new CfdError("invalid-mesh", "Generated mesh span disagrees with the selected physical chord", { retryable: false });
			}
			const source: RetainedGmshMesh = Object.freeze({ meshPath: files.meshPath, meshDigest: preview.mesh.inspection.digest,
				geometryDigest: request.geometry.digest, preset: request.mesh, chord: request.chord,
				scriptDigest: files.scriptDigest, gmshVersion: files.gmshVersion, executable });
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
