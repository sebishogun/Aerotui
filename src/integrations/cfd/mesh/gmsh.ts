import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../../process-runner";
import { CfdError } from "../errors";
import { renderGmshAirfoilGeo } from "./gmsh-template";
import { inspectGmshMesh } from "./inspect";
import { copyRetainedMesh, validateRetainedMesh } from "./reuse";
import type {
	CfdArgvRunner,
	GenerateGmshAirfoilMeshOptions,
	GeneratedGmshMesh,
	GeneratedGmshMeshFiles,
} from "./types";

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAXIMUM_OUTPUT_BYTES = 1024 * 1024;
const DEFAULT_MAXIMUM_MESH_BYTES = 256 * 1024 * 1024;

function processFailure(result: RunCommandTreeResult, operation: string): never {
	if (result.cancelled) {
		throw new CfdError("cancellation", `${operation} was cancelled`, { retryable: true });
	}
	if (result.timedOut) {
		throw new CfdError("timeout", `${operation} timed out`, { retryable: true });
	}
	if (result.outputLimitExceeded) {
		throw new CfdError("malformed-output", `${operation} output exceeded its safe limit`, {
			retryable: false,
		});
	}
	if (result.spawnFailed && result.spawnErrorCode === "ENOENT") {
		throw new CfdError("missing-dependency", "Gmsh executable was not found", {
			retryable: false,
		});
	}
	throw new CfdError("launch-failure", `${operation} failed with exit code ${result.code}`, {
		retryable: true,
		details: Object.freeze({ stderr: result.stderr }),
	});
}

function requireBound(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new TypeError(`${name} must be a positive safe integer`);
	}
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

async function runChecked(
	run: CfdArgvRunner,
	options: Parameters<CfdArgvRunner>[0],
	operation: string,
): Promise<RunCommandTreeResult> {
	const result = await run(options);
	if (!result.success) processFailure(result, operation);
	return result;
}

/** Produce native files; callers must inspect them before using them. */
export async function generateGmshAirfoilMeshFiles(
	options: GenerateGmshAirfoilMeshOptions,
): Promise<GeneratedGmshMeshFiles> {
	const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maximumOutputBytes = options.maximumOutputBytes ?? DEFAULT_MAXIMUM_OUTPUT_BYTES;
	const maximumMeshBytes = options.maximumMeshBytes ?? DEFAULT_MAXIMUM_MESH_BYTES;
	requireBound(timeout, "timeoutMs");
	requireBound(maximumOutputBytes, "maximumOutputBytes");
	requireBound(maximumMeshBytes, "maximumMeshBytes");
	if (options.signal?.aborted) {
		throw new CfdError("cancellation", "Gmsh mesh generation was cancelled", {
			retryable: true,
		});
	}

	const caseDir = resolve(options.caseDir);
	const executable = options.executable ?? "gmsh";
	const run = options.run ?? runCommandTreeArgv;
	const rendered = renderGmshAirfoilGeo(options.geometry, options.preset, options.chord);
	const geoPath = join(caseDir, "airfoil.geo");
	const meshPath = join(caseDir, "airfoil.msh");
	const retained = options.retainedMesh ? Object.freeze({ ...options.retainedMesh }) : undefined;
	if (retained) validateRetainedMesh(retained, options, rendered, meshPath);
	await mkdir(caseDir, { recursive: true });
	await atomicWrite(geoPath, rendered.text);
	if (!retained) await rm(meshPath, { force: true });

	const common = {
		cwd: caseDir,
		timeout,
		maxOutputBytes: maximumOutputBytes,
		signal: options.signal,
		stdio: "pipe" as const,
		stdin: "ignore" as const,
	};
	const versionResult = await runChecked(
		run,
		{ ...common, args: [executable, "--version"] },
		"Gmsh version probe",
	);
	const gmshVersion = versionResult.stdout.trim().split(/\s+/)[0] ?? "";
	if (!/^\d+\.\d+(?:\.\d+)?$/.test(gmshVersion)) {
		throw new CfdError("malformed-output", "Gmsh returned a malformed version", {
			retryable: false,
			details: Object.freeze({ stdout: versionResult.stdout }),
		});
	}
	if (retained) {
		if (gmshVersion !== retained.gmshVersion) throw new CfdError("invalid-mesh", "Gmsh version changed; regenerate the mesh preview", { retryable: false });
		await copyRetainedMesh(retained, meshPath, maximumMeshBytes, options.signal);
	} else await runChecked(
		run,
		{
			...common,
			args: [
				executable,
				geoPath,
				"-3",
				"-format",
				"msh2",
				"-o",
				meshPath,
				"-v",
				"2",
			],
		},
		"Gmsh mesh generation",
	);

	let meshSize: number;
	try {
		meshSize = (await stat(meshPath)).size;
	} catch (cause) {
		throw new CfdError("malformed-output", "Gmsh did not create its declared mesh output", {
			retryable: false,
			cause,
		});
	}
	if (meshSize <= 0 || meshSize > maximumMeshBytes) {
		throw new CfdError(
			"invalid-mesh",
			`Gmsh mesh size ${meshSize} is outside the allowed range`,
			{ retryable: false },
		);
	}
	return Object.freeze({ geoPath, meshPath, gmshVersion, scriptDigest: rendered.digest, parameters: rendered.parameters });
}

export async function generateGmshAirfoilMesh(options: GenerateGmshAirfoilMeshOptions): Promise<GeneratedGmshMesh> {
	const retainedMesh = options.retainedMesh ? Object.freeze({ ...options.retainedMesh }) : undefined;
	const files = await generateGmshAirfoilMeshFiles({ ...options, retainedMesh });
	const { geoPath, meshPath, gmshVersion, scriptDigest, parameters } = files;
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
		generatorVersion: gmshVersion,
		physicalChord: options.chord ?? 1,
		firstCellHeight: parameters.firstCellHeight,
		parameters,
		scriptDigest,
	});
	return Object.freeze({
		geoPath,
		meshPath,
		gmshVersion,
		scriptDigest,
		metadata,
	});
}
