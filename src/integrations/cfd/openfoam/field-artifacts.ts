import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { CfdError } from "../errors";
import type { CfdArtifactDescriptor, CfdRequest } from "../types";
import type { SupportedOpenFOAMDistribution } from "./presets";

const MAXIMUM_FIELD_BYTES = 512 * 1024 * 1024;
const MAXIMUM_PROBE_FIELD_BYTES = 32 * 1024 * 1024;

const DEFAULT_FINAL_FIELDS = Object.freeze(["p", "U", "nuTilda", "nut", "phi", "yPlus"] as const);

/** Both production and setup export exactly the requested final snapshot. */
export function openFOAMFieldArguments(
	executable: string,
	family: SupportedOpenFOAMDistribution,
	iteration: number | string,
	fields: readonly string[],
): string[] {
	const numeric = typeof iteration === "number" ? iteration : Number(iteration);
	if (
		!Number.isFinite(numeric) ||
		numeric <= 0 ||
		(typeof iteration === "number" && !Number.isSafeInteger(iteration)) ||
		fields.some((field) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(field))
	)
		throw new CfdError("field-conversion-failure", "Invalid requested field snapshot");
	const label = String(iteration);
	const args = [
		executable,
		"-ascii",
		family === "opencfd" ? "-legacy" : "-useTimeName",
		"-time",
		`${label}:${label}`,
	];
	if (fields.length) args.push("-fields", `(${fields.join(" ")})`);
	return args;
}

export async function requireFinalFieldSnapshot(
	caseDir: string,
	iteration: number | string,
	requiredFields: readonly string[] = DEFAULT_FINAL_FIELDS,
): Promise<string> {
	try {
		const requested = String(iteration);
		let timeDirName = requested;
		let directory = join(caseDir, timeDirName);
		try {
			if (!(await lstat(directory)).isDirectory()) throw new Error("not dir");
		} catch {
			// For floating-point physical endTime (unsteady runs), OpenFOAM formats
			// the directory name according to timePrecision; match numerically.
			const target = Number(iteration);
			if (!Number.isFinite(target) || target <= 0) throw new Error("invalid target time");
			const entries = await readdir(caseDir, { withFileTypes: true });
			let bestName: string | undefined;
			let bestDiff = Number.POSITIVE_INFINITY;
			const tol = Math.max(1e-7, Math.abs(target) * 1e-4);
			for (const entry of entries) {
				if (!entry.isDirectory()) continue;
				const parsed = Number(entry.name);
				if (!Number.isFinite(parsed) || parsed <= 0) continue;
				const diff = Math.abs(parsed - target);
				if (diff <= tol && diff < bestDiff) {
					bestDiff = diff;
					bestName = entry.name;
				}
			}
			if (!bestName) throw new Error("final time directory missing");
			timeDirName = bestName;
			directory = join(caseDir, timeDirName);
		}
		for (const field of requiredFields) {
			const entry = await lstat(join(directory, field));
			if (!entry.isFile() || entry.size <= 0 || entry.size > MAXIMUM_FIELD_BYTES) {
				throw new Error(`final field ${field} is not a nonempty bounded regular file`);
			}
		}
		return timeDirName;
	} catch (cause) {
		throw new CfdError("field-conversion-failure", `OpenFOAM final snapshot ${iteration} is missing or incomplete`, {
			backend: "openfoam",
			retryable: false,
			cause,
		});
	}
}

async function readVtkArtifact(
	directory: string,
	kind: "surface" | "volume",
	iteration: number | string,
	family: SupportedOpenFOAMDistribution,
): Promise<CfdArtifactDescriptor> {
	let filenames: string[];
	try {
		if (!(await lstat(directory)).isDirectory()) throw new Error("Field directory is not an owned directory");
		// OpenCFD numbers the selected time list from zero, even for a single final time.
		const suffix = `_${family === "opencfd" ? 0 : iteration}.vtk`;
		filenames = (await readdir(directory, { withFileTypes: true }))
			.filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
			.map((entry) => entry.name)
			.sort();
	} catch (cause) {
		throw new CfdError("field-conversion-failure", `OpenFOAM ${kind} field directory is missing`, {
			backend: "openfoam",
			retryable: false,
			cause,
		});
	}
	const filename = filenames.length === 1 ? filenames[0] : undefined;
	if (!filename) {
		throw new CfdError("field-conversion-failure", `OpenFOAM ${kind} field output is missing`, {
			backend: "openfoam",
			retryable: false,
		});
	}
	const path = join(directory, filename);
	const info = await lstat(path);
	if (!info.isFile()) throw new CfdError("field-conversion-failure", "Field artifact is not a regular file");
	const bytes = info.size;
	if (bytes <= 0 || bytes > MAXIMUM_FIELD_BYTES) {
		throw new CfdError("field-conversion-failure", `OpenFOAM ${kind} field output size ${bytes} is invalid`, {
			backend: "openfoam",
			retryable: false,
		});
	}
	return Object.freeze({ kind, path, format: "vtk", bytes });
}

export async function discoverOwnedFieldArtifacts(
	caseDir: string,
	request: CfdRequest,
	family: SupportedOpenFOAMDistribution,
	timeLabel: number | string = request.iterations!,
): Promise<readonly CfdArtifactDescriptor[]> {
	const artifacts: CfdArtifactDescriptor[] = [];
	const vtkDirectory = join(caseDir, "VTK");
	try {
		if (!(await lstat(vtkDirectory)).isDirectory()) throw new Error("Not a directory");
	} catch (cause) {
		throw new CfdError("field-conversion-failure", "VTK output is not an owned directory", { cause });
	}
	if (request.fieldExport.surface) {
		artifacts.push(await readVtkArtifact(join(vtkDirectory, "airfoil-wall"), "surface", timeLabel, family));
	}
	if (request.fieldExport.volume) {
		artifacts.push(await readVtkArtifact(vtkDirectory, "volume", timeLabel, family));
	}
	return Object.freeze(artifacts);
}

export interface OpenFOAMFieldEvidence {
	readonly iteration: number;
	readonly surfacePoints: number;
	readonly surfaceElements: number;
	readonly volumePoints: number;
	readonly volumeElements: number;
	readonly fields: readonly ["p", "U"];
}

/** Strict bounded reader for the legacy ASCII layout emitted by this operation.
 * Validates sizes before loops/allocations and visits every declared numeric value.
 * https://docs.vtk.org/en/latest/vtk_file_formats/vtk_legacy_file_format.html */
export function inspectOpenFOAMVtk(
	text: string,
	kind: "surface" | "volume",
	expectedTime?: number,
): { points: number; elements: number } {
	const fail = (): never => {
		throw new CfdError("field-conversion-failure", `Invalid ${kind} pressure/velocity VTK output`);
	};
	if (Buffer.byteLength(text) > MAXIMUM_PROBE_FIELD_BYTES) fail();
	const header = text.match(/^# vtk DataFile Version [23]\.0\r?\n[^\r\n]*\r?\nASCII\r?\n/);
	if (!header) fail();
	const tokens = /\S+/g;
	tokens.lastIndex = header![0].length;
	const word = (): string => tokens.exec(text)?.[0] ?? fail();
	const expect = (value: string): void => {
		if (word() !== value) fail();
	};
	const number = (): number => {
		const token = word();
		if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) fail();
		const value = Number(token);
		if (!Number.isFinite(value)) fail();
		return value;
	};
	const integer = (maximum = 1_000_000, minimum = 0): number => {
		const value = number();
		if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail();
		return value;
	};
	const numericType = (): void => {
		if (!["float", "double", "int", "unsigned_int"].includes(word())) fail();
	};
	expect("DATASET");
	expect(kind === "surface" ? "POLYDATA" : "UNSTRUCTURED_GRID");
	let next = word();
	if (next === "FIELD") {
		// OpenCFD emits TimeValue before geometry; its filename is only an output index.
		word();
		integer(1, 1);
		expect("TimeValue");
		integer(1, 1);
		integer(1, 1);
		numericType();
		const time = number();
		if (expectedTime !== undefined && time !== expectedTime) fail();
		next = word();
	} else if (expectedTime !== undefined) fail();
	if (next !== "POINTS") fail();
	const points = integer(1_000_000, 1);
	numericType();
	for (let index = 0; index < points * 3; index++) number();
	expect(kind === "surface" ? "POLYGONS" : "CELLS");
	const elements = integer(1_000_000, 1),
		connectivity = integer(16_000_000, 1);
	let read = 0;
	const cellSizes = new Uint8Array(elements);
	for (let element = 0; element < elements; element++) {
		const count = integer(64, kind === "surface" ? 3 : 4);
		cellSizes[element] = count;
		read += count + 1;
		if (read > connectivity) fail();
		const indices = new Set<number>();
		for (let index = 0; index < count; index++) indices.add(integer(points - 1));
		if (indices.size !== count) fail();
	}
	if (read !== connectivity) fail();
	if (kind === "volume") {
		expect("CELL_TYPES");
		if (integer() !== elements) fail();
		const sizes = new Map([
			[10, 4],
			[11, 8],
			[12, 8],
			[13, 6],
			[14, 5],
		]);
		for (let element = 0; element < elements; element++) if (sizes.get(integer(42, 1)) !== cellSizes[element]) fail();
	}
	const sections = new Set<string>();
	let verified = false;
	const end = text.trimEnd().length;
	while (tokens.lastIndex < end) {
		const section = word();
		if (!["CELL_DATA", "POINT_DATA"].includes(section) || sections.has(section)) fail();
		sections.add(section);
		const tuples = integer(1_000_000, 1);
		if (tuples !== (section === "POINT_DATA" ? points : elements)) fail();
		expect("FIELD");
		word();
		const count = integer(64, 1),
			fields = new Map<string, number>();
		for (let field = 0; field < count; field++) {
			const name = word();
			if (fields.has(name)) fail();
			const components = integer(9, 1),
				length = integer(1_000_000, 1);
			numericType();
			if (length !== tuples) fail();
			fields.set(name, components);
			for (let index = 0; index < components * length; index++) number();
		}
		if (section === "POINT_DATA") {
			if (fields.get("p") !== 1 || fields.get("U") !== 3) fail();
			verified = true;
		}
	}
	if (!verified) fail();
	return Object.freeze({ points, elements });
}

async function inspectArtifact(
	artifact: CfdArtifactDescriptor,
	expectedTime?: number,
): Promise<{ points: number; elements: number }> {
	const handle = await open(artifact.path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
	try {
		const before = await handle.stat({ bigint: true });
		if (!before.isFile() || before.size <= 0 || before.size > MAXIMUM_PROBE_FIELD_BYTES)
			throw new CfdError("field-conversion-failure", "Owned field output exceeds its size limit");
		const bytes = Buffer.alloc(Number(before.size) + 1),
			{ bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
		const after = await handle.stat({ bigint: true });
		if (
			BigInt(bytesRead) !== before.size ||
			before.size !== after.size ||
			before.mtimeNs !== after.mtimeNs ||
			before.ctimeNs !== after.ctimeNs
		)
			throw new CfdError("field-conversion-failure", "Owned field changed during inspection");
		return inspectOpenFOAMVtk(
			bytes.subarray(0, bytesRead).toString("utf8"),
			artifact.kind as "surface" | "volume",
			expectedTime,
		);
	} finally {
		await handle.close();
	}
}

export async function inspectOpenFOAMFieldArtifacts(
	artifacts: readonly CfdArtifactDescriptor[],
	iteration: number,
	signal?: AbortSignal,
	family: SupportedOpenFOAMDistribution = "foundation",
): Promise<OpenFOAMFieldEvidence> {
	signal?.throwIfAborted();
	const surface = artifacts.find((artifact) => artifact.kind === "surface"),
		volume = artifacts.find((artifact) => artifact.kind === "volume");
	if (artifacts.length !== 2 || !surface || !volume)
		throw new CfdError("field-conversion-failure", "Both private surface and volume fields are required");
	const expectedTime = family === "opencfd" ? iteration : undefined;
	const surfaceData = await inspectArtifact(surface, expectedTime);
	signal?.throwIfAborted();
	const volumeData = await inspectArtifact(volume, expectedTime);
	signal?.throwIfAborted();
	return Object.freeze({
		iteration,
		surfacePoints: surfaceData.points,
		surfaceElements: surfaceData.elements,
		volumePoints: volumeData.points,
		volumeElements: volumeData.elements,
		fields: Object.freeze(["p", "U"] as const),
	});
}
