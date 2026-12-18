import { createHash, randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { runCommandTreeArgv, type RunCommandTreeResult } from "../../process-runner";
import { CfdError } from "../errors";
import { validateMeshQuality } from "./inspect";
import { auditSu2Mesh } from "./su2-mesh-audit";
import {
	OPENFOAM_MESH_QUALITY_LIMITS,
	type CfdArgvRunner,
	type GmshMeshInspection,
	type MeshConversionMetadata,
	type MeshConversionOutput,
} from "./types";

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAXIMUM_OUTPUT_BYTES = 1024 * 1024;
const DEFAULT_MAXIMUM_CONVERTED_BYTES = 256 * 1024 * 1024;
const REQUIRED_POLY_MESH_FILES = ["boundary", "faces", "neighbour", "owner", "points"] as const;

interface ConversionCommandOptions {
	readonly source: GmshMeshInspection;
	readonly run?: CfdArgvRunner;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	readonly maximumOutputBytes?: number;
	readonly maximumConvertedBytes?: number;
}

export interface ConvertGmshToSu2Options extends ConversionCommandOptions {
	readonly sourceMeshPath: string;
	readonly targetPath: string;
	readonly executable?: string;
}

export interface ConvertGmshToOpenFoamOptions extends ConversionCommandOptions {
	readonly sourceMeshPath: string;
	readonly caseDir: string;
	readonly gmshToFoamExecutable?: string;
	readonly checkMeshExecutable?: string;
	readonly patchTypes?: Readonly<Record<"farfield" | "airfoil-wall" | "front" | "back", string>>;
}

function requireBound(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new TypeError(`${name} must be a positive safe integer`);
	}
}

function processFailure(
	result: RunCommandTreeResult,
	operation: string,
	backend: "openfoam" | "su2",
): never {
	if (result.cancelled) {
		throw new CfdError("cancellation", `${operation} was cancelled`, { backend, retryable: true });
	}
	if (result.timedOut) {
		throw new CfdError("timeout", `${operation} timed out`, { backend, retryable: true });
	}
	if (result.outputLimitExceeded) {
		throw new CfdError("malformed-output", `${operation} output exceeded its safe limit`, {
			backend,
			retryable: false,
		});
	}
	if (result.spawnFailed && result.spawnErrorCode === "ENOENT") {
		throw new CfdError("missing-dependency", `${operation} executable was not found`, {
			backend,
			retryable: false,
		});
	}
	throw new CfdError("field-conversion-failure", `${operation} failed with exit code ${result.code}`, {
		backend,
		retryable: false,
		details: Object.freeze({ stderr: result.stderr }),
	});
}

async function runChecked(
	run: CfdArgvRunner,
	options: Parameters<CfdArgvRunner>[0],
	operation: string,
	backend: "openfoam" | "su2",
): Promise<RunCommandTreeResult> {
	const result = await run(options);
	if (!result.success) processFailure(result, operation, backend);
	return result;
}

function commandBounds(options: ConversionCommandOptions): {
	timeout: number;
	maximumOutputBytes: number;
	maximumConvertedBytes: number;
} {
	const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maximumOutputBytes = options.maximumOutputBytes ?? DEFAULT_MAXIMUM_OUTPUT_BYTES;
	const maximumConvertedBytes = options.maximumConvertedBytes ?? DEFAULT_MAXIMUM_CONVERTED_BYTES;
	requireBound(timeout, "timeoutMs");
	requireBound(maximumOutputBytes, "maximumOutputBytes");
	requireBound(maximumConvertedBytes, "maximumConvertedBytes");
	return { timeout, maximumOutputBytes, maximumConvertedBytes };
}

async function readBoundedFile(
	path: string,
	maximumBytes: number,
	backend: "openfoam" | "su2",
): Promise<Uint8Array> {
	let size: number;
	try {
		size = (await stat(path)).size;
	} catch (cause) {
		throw new CfdError("field-conversion-failure", `converted mesh is missing: ${path}`, {
			backend,
			retryable: false,
			cause,
		});
	}
	if (size <= 0 || size > maximumBytes) {
		throw new CfdError(
			"invalid-mesh",
			`converted mesh size ${size} is outside the allowed range`,
			{ backend, retryable: false },
		);
	}
	const bytes = await readFile(path);
	if (bytes.byteLength === 0 || bytes.byteLength > maximumBytes) {
		throw new CfdError("invalid-mesh", "converted mesh changed outside its size limit", {
			backend,
			retryable: false,
		});
	}
	return bytes;
}

export function createMeshConversionMetadata(
	source: Pick<GmshMeshInspection, "digest">,
	output: MeshConversionOutput,
): MeshConversionMetadata {
	return Object.freeze({
		targetFormat: output.targetFormat,
		path: output.path,
		meshIdentity: source.digest,
		sourceMeshDigest: source.digest,
		convertedMeshDigest: output.digest,
		cellCount: output.cellCount,
		topologyChanged: output.topologyChanged,
		...(output.maximumSkewness === undefined
			? {}
			: { maximumSkewness: output.maximumSkewness }),
		...(output.maximumNonOrthogonality === undefined
			? {}
			: { maximumNonOrthogonality: output.maximumNonOrthogonality }),
		...(output.maximumAspectRatio === undefined ? {} : { maximumAspectRatio: output.maximumAspectRatio }),
	});
}

export async function convertGmshToSu2(
	options: ConvertGmshToSu2Options,
): Promise<MeshConversionMetadata> {
	const bounds = commandBounds(options);
	if (options.signal?.aborted) {
		throw new CfdError("cancellation", "Gmsh SU2 conversion was cancelled", {
			backend: "su2",
			retryable: true,
		});
	}
	const sourceMeshPath = resolve(options.sourceMeshPath);
	const targetPath = resolve(options.targetPath);
	if (sourceMeshPath === targetPath) {
		throw new CfdError("unsupported-request", "SU2 output must not overwrite the shared Gmsh mesh", {
			backend: "su2",
			retryable: false,
		});
	}
	const targetDirectory = dirname(targetPath);
	const executable = options.executable ?? "gmsh";
	const run = options.run ?? runCommandTreeArgv;
	await mkdir(targetDirectory, { recursive: true });
	await rm(targetPath, { force: true });
	await runChecked(
		run,
		{
			args: [
				executable,
				sourceMeshPath,
				"-save",
				"-format",
				"su2",
				"-o",
				targetPath,
				"-v",
				"2",
			],
			cwd: targetDirectory,
			timeout: bounds.timeout,
			maxOutputBytes: bounds.maximumOutputBytes,
			signal: options.signal,
			stdio: "pipe",
			stdin: "ignore",
		},
		"Gmsh SU2 conversion",
		"su2",
	);
	const bytes = await readBoundedFile(targetPath, bounds.maximumConvertedBytes, "su2");
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch (cause) {
		throw new CfdError("invalid-mesh", "SU2 mesh is not valid UTF-8 ASCII input", {
			backend: "su2",
			retryable: false,
			cause,
		});
	}
	const countMatch = text.match(/^NELEM\s*=\s*(\d+)\s*$/m);
	const cellCount = countMatch ? Number(countMatch[1]) : 0;
	if (!Number.isSafeInteger(cellCount) || cellCount <= 0) {
		throw new CfdError("invalid-mesh", "SU2 mesh must contain a positive cell count", {
			backend: "su2",
			retryable: false,
		});
	}
	let maximumNonOrthogonality: number | undefined;
	if (/^NPOIN\s*=\s*\d+[^\n]*\n\s*[+-]?(?:\d|\.)/m.test(text)) {
		const audit = auditSu2Mesh(text);
		maximumNonOrthogonality = audit.maximumNonOrthogonalityDeg;
	}
	return createMeshConversionMetadata(options.source, {
		targetFormat: "su2",
		path: targetPath,
		digest: createHash("sha256").update(bytes).digest("hex"),
		cellCount,
		topologyChanged: cellCount === options.source.cellCount ? null : true,
		...(maximumNonOrthogonality === undefined ? {} : { maximumNonOrthogonality }),
	});
}

function parseCheckMesh(output: string): {
	cellCount: number;
	maximumSkewness: number;
	maximumNonOrthogonality: number;
	maximumAspectRatio?: number;
} {
	const cellCount = Number(output.match(/^\s*cells:\s*(\d+)\s*$/im)?.[1]);
	const maximumSkewness = Number(output.match(/Max skewness\s*=\s*([\d.eE+-]+)/i)?.[1]);
	const maximumNonOrthogonality = Number(
		output.match(/Mesh non-orthogonality Max:\s*([\d.eE+-]+)/i)?.[1],
	);
	const failedChecks: string[] = [];
	if (!/\bMesh OK\./.test(output)) {
		for (const match of Bun.stripANSI(output).matchAll(/^[\t ]*\*{3}([^\r\n]*)/gm)) {
			// biome-ignore lint/suspicious/noControlCharactersInRegex: Strip untrusted terminal control bytes from displayed diagnostics.
			const text = match[1].replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim();
			if (text) failedChecks.push(text.length > 240 ? `${text.slice(0, 237)}...` : text);
			if (failedChecks.length === 8) break;
		}
	}
	// A wall-resolved mesh (first cell y+ ≤ 1, required by the SA wall-resolution
	// contract) has wall and wake-cut cells far beyond checkMesh's fixed 1000:1
	// aspect-ratio threshold. That alone is not a defect: accept it only when it
	// is the single reported failure; every other failed check stays fatal.
	const failedCount = Number(output.match(/Failed\s+(\d+)\s+mesh checks/i)?.[1]);
	const aspectRatioOnly = failedChecks.length === 1 && failedCount === 1
		&& /^High aspect ratio cells found\b/.test(failedChecks[0]);
	const maximumAspectRatio = Number(output.match(/Max aspect ratio\s*[:=]\s*([\d.eE+-]+)/i)?.[1]);
	if (!/\bMesh OK\./.test(output) && !aspectRatioOnly) {
		// Lead with the actual failed criteria. Healthy skewness/non-orthogonality
		// values alone cannot explain an aspect-ratio or other geometry failure.
		const metrics: string[] = [...failedChecks];
		if (Number.isFinite(maximumNonOrthogonality)) {
			metrics.push(`maximum non-orthogonality ${maximumNonOrthogonality} degrees`);
		}
		if (Number.isFinite(maximumSkewness)) metrics.push(`maximum skewness ${maximumSkewness}`);
		throw new CfdError("invalid-mesh", `checkMesh did not report Mesh OK${metrics.length ? `: ${metrics.join(", ")}` : ""}`, {
			backend: "openfoam",
			retryable: false,
			details: Object.freeze({ failedChecks: Object.freeze(failedChecks) }),
		});
	}
	if (
		!Number.isSafeInteger(cellCount)
		|| cellCount <= 0
		|| !Number.isFinite(maximumSkewness)
		|| !Number.isFinite(maximumNonOrthogonality)
	) {
		throw new CfdError("malformed-output", "checkMesh omitted required mesh metrics", {
			backend: "openfoam",
			retryable: false,
		});
	}
	validateMeshQuality(
		{ maximumSkewness, maximumNonOrthogonality },
		OPENFOAM_MESH_QUALITY_LIMITS,
	);
	return {
		cellCount, maximumSkewness, maximumNonOrthogonality,
		...(Number.isFinite(maximumAspectRatio) ? { maximumAspectRatio } : {}),
	};
}

async function digestPolyMesh(polyMeshPath: string, maximumBytes: number): Promise<string> {
	const hash = createHash("sha256");
	let totalBytes = 0;
	let entries: Dirent<string>[];
	try {
		entries = await readdir(polyMeshPath, { withFileTypes: true });
	} catch (cause) {
		throw new CfdError("field-conversion-failure", "OpenFOAM polyMesh directory is missing", {
			backend: "openfoam",
			retryable: false,
			cause,
		});
	}
	const filenames = entries
		.filter((entry) => entry.isFile())
		.map((entry) => entry.name)
		.sort();
	for (const required of REQUIRED_POLY_MESH_FILES) {
		if (!filenames.includes(required)) {
			throw new CfdError("field-conversion-failure", `OpenFOAM polyMesh omits ${required}`, {
				backend: "openfoam",
				retryable: false,
			});
		}
	}
	for (const filename of filenames) {
		const bytes = await readBoundedFile(
			join(polyMeshPath, filename),
			maximumBytes,
			"openfoam",
		);
		totalBytes += bytes.byteLength;
		if (totalBytes > maximumBytes) {
			throw new CfdError("invalid-mesh", "converted OpenFOAM mesh exceeds its size limit", {
				backend: "openfoam",
				retryable: false,
			});
		}
		hash.update(filename, "utf8").update("\0").update(bytes);
	}
	return hash.digest("hex");
}

function replacePatchType(text: string, patch: string, type: string): string {
	const patchPattern = new RegExp(`(^|\\n)\\s*${patch.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\s*\\n?\\s*\\{`, "g");
	const matches = [...text.matchAll(patchPattern)];
	if (matches.length !== 1 || matches[0].index === undefined) {
		throw new CfdError("invalid-mesh", `OpenFOAM boundary must contain exactly one ${patch} patch`, {
			backend: "openfoam",
			retryable: false,
		});
	}
	const openBrace = text.indexOf("{", matches[0].index);
	let depth = 0;
	let closeBrace = -1;
	for (let index = openBrace; index < text.length; index++) {
		if (text[index] === "{") depth++;
		else if (text[index] === "}" && --depth === 0) {
			closeBrace = index;
			break;
		}
	}
	if (closeBrace < 0) {
		throw new CfdError("invalid-mesh", `OpenFOAM boundary patch ${patch} is malformed`, {
			backend: "openfoam",
			retryable: false,
		});
	}
	const body = text.slice(openBrace + 1, closeBrace);
	const typeMatches = body.match(/\btype\s+[^;]+;/g);
	if (!typeMatches || typeMatches.length !== 1) {
		throw new CfdError("invalid-mesh", `OpenFOAM boundary patch ${patch} has no unique type`, {
			backend: "openfoam",
			retryable: false,
		});
	}
	const updatedBody = body.replace(typeMatches[0], `type ${type};`);
	return `${text.slice(0, openBrace + 1)}${updatedBody}${text.slice(closeBrace)}`;
}

async function setOpenFOAMPatchTypes(
	boundaryPath: string,
	patchTypes: NonNullable<ConvertGmshToOpenFoamOptions["patchTypes"]>,
): Promise<void> {
	let text = await readFile(boundaryPath, "utf8");
	for (const patch of ["farfield", "airfoil-wall", "front", "back"] as const) {
		text = replacePatchType(text, patch, patchTypes[patch]);
	}
	const temporaryPath = `${boundaryPath}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temporaryPath, boundaryPath);
	} catch (error) {
		await rm(temporaryPath, { force: true });
		throw error;
	}
}

export async function convertGmshToOpenFoam(
	options: ConvertGmshToOpenFoamOptions,
): Promise<MeshConversionMetadata> {
	const bounds = commandBounds(options);
	if (options.signal?.aborted) {
		throw new CfdError("cancellation", "OpenFOAM mesh conversion was cancelled", {
			backend: "openfoam",
			retryable: true,
		});
	}
	const sourceMeshPath = resolve(options.sourceMeshPath);
	const caseDir = resolve(options.caseDir);
	const polyMeshPath = join(caseDir, "constant", "polyMesh");
	const sourceInsideOutput = relative(polyMeshPath, sourceMeshPath);
	if (
		sourceInsideOutput === ""
		|| (
			sourceInsideOutput !== ".."
			&& !sourceInsideOutput.startsWith(`..${sep}`)
			&& !isAbsolute(sourceInsideOutput)
		)
	) {
		throw new CfdError(
			"unsupported-request",
			"shared Gmsh mesh must be outside the owned OpenFOAM polyMesh directory",
			{ backend: "openfoam", retryable: false },
		);
	}
	const run = options.run ?? runCommandTreeArgv;
	const common = {
		cwd: caseDir,
		timeout: bounds.timeout,
		maxOutputBytes: bounds.maximumOutputBytes,
		signal: options.signal,
		stdio: "pipe" as const,
		stdin: "ignore" as const,
	};
	await rm(polyMeshPath, { recursive: true, force: true });
	await runChecked(
		run,
		{
			...common,
			args: [
				options.gmshToFoamExecutable ?? "gmshToFoam",
				"-case",
				caseDir,
				sourceMeshPath,
			],
		},
		"gmshToFoam conversion",
		"openfoam",
	);
	if (options.patchTypes) {
		await setOpenFOAMPatchTypes(join(polyMeshPath, "boundary"), options.patchTypes);
	}
	const checkResult = await runChecked(
		run,
		{
			...common,
			args: [options.checkMeshExecutable ?? "checkMesh", "-case", caseDir, "-constant"],
		},
		"OpenFOAM checkMesh",
		"openfoam",
	);
	const quality = parseCheckMesh(`${checkResult.stdout}\n${checkResult.stderr}`);
	const convertedDigest = await digestPolyMesh(polyMeshPath, bounds.maximumConvertedBytes);
	return createMeshConversionMetadata(options.source, {
		targetFormat: "openfoam",
		path: polyMeshPath,
		digest: convertedDigest,
		cellCount: quality.cellCount,
		topologyChanged: quality.cellCount === options.source.cellCount ? null : true,
		maximumSkewness: quality.maximumSkewness,
		maximumNonOrthogonality: quality.maximumNonOrthogonality,
		...(quality.maximumAspectRatio === undefined ? {} : { maximumAspectRatio: quality.maximumAspectRatio }),
	});
}
