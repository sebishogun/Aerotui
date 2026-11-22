/**
 * Owned airfoil mesh files in Gmsh MSH 2.2 format.
 *
 * The mesh is AeroTUI's structured C-grid (./cgrid.ts), generated in-process;
 * Gmsh is only the file format here (SU2 conversion still runs the Gmsh
 * executable on it). Downstream inspection and OpenFOAM/SU2 conversion are
 * format-level and unchanged.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { CfdError } from "../errors";
import { generateCGrid } from "./cgrid";
import { cgridTopology, writeCGridMsh } from "./cgrid-mesh";
import { inspectGmshMesh } from "./inspect";
import { copyRetainedMesh, validateRetainedMesh } from "./reuse";
import { CGRID_GENERATOR_LABEL, renderAirfoilMeshSpec } from "./spec";
import {
	CFD_MESH_PARAMETERS,
	type GenerateGmshAirfoilMeshOptions,
	type GeneratedGmshMesh,
	type GeneratedGmshMeshFiles,
} from "./types";

const DEFAULT_MAXIMUM_MESH_BYTES = 256 * 1024 * 1024;

function requireBound(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new TypeError(`${name} must be a positive safe integer`);
	}
}

function cancelled(): never {
	throw new CfdError("cancellation", "Airfoil mesh generation was cancelled", { retryable: true });
}

async function atomicWrite(path: string, contents: string): Promise<void> {
	const temporaryPath = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temporaryPath, path);
	} catch (cause) {
		await rm(temporaryPath, { force: true });
		throw cause;
	}
}

/** Produce native files; callers must inspect them before using them. */
export async function generateGmshAirfoilMeshFiles(
	options: GenerateGmshAirfoilMeshOptions,
): Promise<GeneratedGmshMeshFiles> {
	const maximumMeshBytes = options.maximumMeshBytes ?? DEFAULT_MAXIMUM_MESH_BYTES;
	requireBound(maximumMeshBytes, "maximumMeshBytes");
	if (options.signal?.aborted) cancelled();
	const caseDir = resolve(options.caseDir);
	const rendered = renderAirfoilMeshSpec(options.geometry, options.preset, options.chord);
	const specPath = join(caseDir, "airfoil.mesh.json");
	const meshPath = join(caseDir, "airfoil.msh");
	const retained = options.retainedMesh ? Object.freeze({ ...options.retainedMesh }) : undefined;
	if (retained) validateRetainedMesh(retained, options, rendered, meshPath);
	await mkdir(caseDir, { recursive: true });
	await atomicWrite(specPath, rendered.text);
	if (retained) {
		if (retained.generatorVersion !== CGRID_GENERATOR_LABEL) {
			throw new CfdError("invalid-mesh", "Mesh generator changed; regenerate the mesh preview", { retryable: false });
		}
		await copyRetainedMesh(retained, meshPath, maximumMeshBytes, options.signal);
	} else {
		await rm(meshPath, { force: true });
		const grid = generateCGrid(options.geometry, CFD_MESH_PARAMETERS[options.preset]);
		if (options.signal?.aborted) cancelled();
		const text = writeCGridMsh(cgridTopology(grid), options.chord ?? 1, rendered.parameters.span);
		if (text.length > maximumMeshBytes) {
			throw new CfdError("invalid-mesh", `Airfoil mesh size ${text.length} is outside the allowed range`, { retryable: false });
		}
		if (options.signal?.aborted) cancelled();
		await atomicWrite(meshPath, text);
	}

	let meshSize: number;
	try {
		meshSize = (await stat(meshPath)).size;
	} catch (cause) {
		throw new CfdError("malformed-output", "Airfoil mesh output was not created", { retryable: false, cause });
	}
	if (meshSize <= 0 || meshSize > maximumMeshBytes) {
		throw new CfdError("invalid-mesh", `Airfoil mesh size ${meshSize} is outside the allowed range`, { retryable: false });
	}
	return Object.freeze({
		specPath, meshPath, generatorVersion: CGRID_GENERATOR_LABEL, scriptDigest: rendered.digest, parameters: rendered.parameters,
	});
}

export async function generateGmshAirfoilMesh(options: GenerateGmshAirfoilMeshOptions): Promise<GeneratedGmshMesh> {
	const retainedMesh = options.retainedMesh ? Object.freeze({ ...options.retainedMesh }) : undefined;
	const files = await generateGmshAirfoilMeshFiles({ ...options, retainedMesh });
	const { specPath, meshPath, generatorVersion, scriptDigest, parameters } = files;
	const inspection = inspectGmshMesh(await readFile(meshPath), {
		maximumBytes: options.maximumMeshBytes ?? DEFAULT_MAXIMUM_MESH_BYTES,
		qualityLimits: parameters.qualityLimits,
	});
	if (retainedMesh && inspection.digest !== retainedMesh.meshDigest) {
		throw new CfdError("invalid-mesh", "Solver case mesh no longer matches the inspected preview", { retryable: false });
	}
	if (Math.abs(inspection.span / parameters.span - 1) > 1e-10) {
		throw new CfdError("invalid-mesh", "Generated mesh span disagrees with the requested physical chord", {
			retryable: false,
			details: Object.freeze({ measuredSpan: inspection.span, expectedSpan: parameters.span }),
		});
	}
	const metadata = Object.freeze({
		...inspection,
		generatorVersion,
		physicalChord: options.chord ?? 1,
		firstCellHeight: parameters.firstCellHeight,
		parameters,
		scriptDigest,
	});
	return Object.freeze({
		specPath,
		meshPath,
		generatorVersion,
		scriptDigest,
		metadata,
	});
}
