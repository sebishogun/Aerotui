import { createHash } from "node:crypto";
import { CfdError } from "../errors";
import {
	CFD_MESH_PARAMETERS,
	CFD_MESH_PHYSICAL_MARKERS,
	type CfdMeshPhysicalMarker,
	type CfdMeshQualityLimits,
	type CfdMeshTopology,
	type GmshMeshInspection,
} from "./types";

const DEFAULT_MAXIMUM_MESH_BYTES = 256 * 1024 * 1024;
// Shared by solver inspection and previews: declarations must not turn a tiny
// malformed file into a large allocation. This matches the preview ceiling.
const MAXIMUM_MESH_NODES = 2_000_000;
// Generated MSH 2.2 records are short. Bound each record before splitting
// metadata or growing a numeric array, even when the whole file fits its cap.
const MAXIMUM_LINE_CHARACTERS = 16 * 1024;

export interface InspectGmshMeshOptions {
	readonly maximumBytes?: number;
	readonly qualityLimits?: CfdMeshQualityLimits;
}

/** Internal single-pass reader hooks. Buffers are borrowed and must not be mutated. */
export interface GmshMeshVisitor {
	/** Optional interruption checkpoint for background readers. */
	checkpoint?(): void;
	startNodes?(count: number): void;
	nodes?(coordinates: Float64Array): void;
	element?(
		physical: string,
		type: number,
		fields: readonly number[],
		nodeOffset: number,
		volume?: number,
	): void;
}

interface PhysicalName {
	readonly dimension: number;
	readonly name: string;
}

function invalidMesh(message: string, details?: unknown): never {
	throw new CfdError("invalid-mesh", message, {
		retryable: false,
		details,
	});
}

class LineCursor {
	private offset = 0;

	constructor(private readonly text: string) {}

	get remainingCharacters(): number {
		return Math.max(0, this.text.length - this.offset);
	}

	private lineEnd(): number {
		let end = this.text.indexOf("\n", this.offset);
		if (end < 0) end = this.text.length;
		const contentEnd = end > this.offset && this.text.charCodeAt(end - 1) === 13 ? end - 1 : end;
		if (contentEnd - this.offset > MAXIMUM_LINE_CHARACTERS) {
			invalidMesh(`mesh line exceeds ${MAXIMUM_LINE_CHARACTERS} characters`);
		}
		return end;
	}

	next(): string | undefined {
		if (this.offset >= this.text.length) return undefined;
		const end = this.lineEnd();
		let contentEnd = end;
		if (contentEnd > this.offset && this.text.charCodeAt(contentEnd - 1) === 13) contentEnd--;
		const line = this.text.slice(this.offset, contentEnd);
		this.offset = end + 1;
		return line;
	}

	nextNumbers(output: number[]): boolean {
		if (this.offset >= this.text.length) return false;
		const end = this.lineEnd();
		let contentEnd = end;
		if (contentEnd > this.offset && this.text.charCodeAt(contentEnd - 1) === 13) contentEnd--;
		parseNumbers(this.text, this.offset, contentEnd, output);
		this.offset = end + 1;
		return true;
	}
}

function parseCount(line: string | undefined, section: string): number {
	if (line === undefined || !/^\d+$/.test(line.trim())) {
		invalidMesh(`${section} has an invalid declared count`);
	}
	const count = Number(line);
	if (!Number.isSafeInteger(count) || count < 0) invalidMesh(`${section} count is out of range`);
	return count;
}

function requireEnd(cursor: LineCursor, section: string): void {
	if (cursor.next() !== `$End${section}`) invalidMesh(`${section} is not terminated correctly`);
}

function parsePhysicalName(line: string | undefined): [number, PhysicalName] {
	const match = line?.match(/^(\d+)\s+(\d+)\s+"([^"]+)"$/);
	if (!match) invalidMesh("PhysicalNames contains a malformed entry");
	const dimension = Number(match[1]);
	const id = Number(match[2]);
	if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(dimension)) {
		invalidMesh("PhysicalNames contains an invalid identifier");
	}
	return [id, { dimension, name: match[3] }];
}

function parseNumbers(text: string, start: number, end: number, output: number[]): void {
	output.length = 0;
	let index = start;
	while (index < end) {
		while (index < end && text.charCodeAt(index) <= 32) index++;
		if (index >= end) break;
		let sign = 1;
		if (text.charCodeAt(index) === 45) {
			sign = -1;
			index++;
		} else if (text.charCodeAt(index) === 43) {
			index++;
		}
		let integer = 0;
		let digitCount = 0;
		while (index < end) {
			const code = text.charCodeAt(index) - 48;
			if (code < 0 || code > 9) break;
			integer = integer * 10 + code;
			digitCount++;
			index++;
		}
		let fraction = 0;
		let divisor = 1;
		if (text.charCodeAt(index) === 46) {
			index++;
			while (index < end) {
				const code = text.charCodeAt(index) - 48;
				if (code < 0 || code > 9) break;
				fraction = fraction * 10 + code;
				divisor *= 10;
				digitCount++;
				index++;
			}
		}
		if (digitCount === 0) invalidMesh("mesh contains a malformed numeric field");
		let exponent = 0;
		let exponentSign = 1;
		const exponentCode = text.charCodeAt(index) | 32;
		if (exponentCode === 101) {
			index++;
			if (text.charCodeAt(index) === 45) {
				exponentSign = -1;
				index++;
			} else if (text.charCodeAt(index) === 43) {
				index++;
			}
			let exponentDigits = 0;
			while (index < end) {
				const code = text.charCodeAt(index) - 48;
				if (code < 0 || code > 9) break;
				exponent = exponent * 10 + code;
				exponentDigits++;
				index++;
			}
			if (exponentDigits === 0) invalidMesh("mesh contains a malformed exponent");
		}
		if (index < end && text.charCodeAt(index) > 32) {
			invalidMesh("mesh contains a malformed numeric delimiter");
		}
		const value = sign * (integer + fraction / divisor) * 10 ** (exponentSign * exponent);
		if (!Number.isFinite(value)) invalidMesh("mesh contains a non-finite numeric field");
		output.push(value);
	}
}

function requireInteger(value: number, name: string): number {
	if (!Number.isSafeInteger(value)) invalidMesh(`${name} must be a safe integer`);
	return value;
}

function nodeCountForElement(type: number): number {
	switch (type) {
		case 2:
			return 3;
		case 3:
			return 4;
		case 4:
			return 4;
		case 5:
			return 8;
		case 6:
			return 6;
		case 7:
			return 5;
		case 9:
			return 6;
		case 10:
			return 9;
		case 11:
			return 10;
		case 12:
			return 27;
		case 13:
			return 18;
		case 14:
			return 14;
		case 16:
			return 8;
		case 17:
			return 20;
		case 18:
			return 15;
		case 19:
			return 13;
		default:
			return 0;
	}
}

function tetrahedronVolume(
	coordinates: Float64Array,
	a: number,
	b: number,
	c: number,
	d: number,
): number {
	const aOffset = a * 3;
	const bOffset = b * 3;
	const cOffset = c * 3;
	const dOffset = d * 3;
	const bax = coordinates[bOffset] - coordinates[aOffset];
	const bay = coordinates[bOffset + 1] - coordinates[aOffset + 1];
	const baz = coordinates[bOffset + 2] - coordinates[aOffset + 2];
	const cax = coordinates[cOffset] - coordinates[aOffset];
	const cay = coordinates[cOffset + 1] - coordinates[aOffset + 1];
	const caz = coordinates[cOffset + 2] - coordinates[aOffset + 2];
	const dax = coordinates[dOffset] - coordinates[aOffset];
	const day = coordinates[dOffset + 1] - coordinates[aOffset + 1];
	const daz = coordinates[dOffset + 2] - coordinates[aOffset + 2];
	return Math.abs(
		bax * (cay * daz - caz * day)
			- bay * (cax * daz - caz * dax)
			+ baz * (cax * day - cay * dax),
	) / 6;
}

function elementTetrahedronVolume(
	coordinates: Float64Array,
	fields: number[],
	nodeOffset: number,
	a: number,
	b: number,
	c: number,
	d: number,
): number {
	return tetrahedronVolume(
		coordinates,
		fields[nodeOffset + a],
		fields[nodeOffset + b],
		fields[nodeOffset + c],
		fields[nodeOffset + d],
	);
}

function cellVolume(
	type: number,
	fields: number[],
	nodeOffset: number,
	coordinates: Float64Array,
): number {
	switch (type) {
		case 4:
		case 11:
			return elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 1, 2, 3);
		case 5:
		case 12:
		case 17:
			return (
				elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 1, 2, 6)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 2, 3, 6)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 3, 7, 6)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 7, 4, 6)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 4, 5, 6)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 5, 1, 6)
			);
		case 6:
		case 13:
		case 18:
			return (
				elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 1, 2, 3)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 1, 2, 4, 3)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 2, 4, 5, 3)
			);
		case 7:
		case 14:
		case 19:
			return (
				elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 1, 2, 4)
				+ elementTetrahedronVolume(coordinates, fields, nodeOffset, 0, 2, 3, 4)
			);
		default:
			return 0;
	}
}

function samePlane(a: number, b: number): boolean {
	return Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b));
}

function topologyForElement(type: number): CfdMeshTopology {
	switch (type) {
		case 2:
		case 9:
			return "triangle";
		case 3:
		case 10:
		case 16:
			return "quadrilateral";
		case 4:
		case 11:
			return "tetrahedron";
		case 5:
		case 12:
		case 17:
			return "hexahedron";
		case 6:
		case 13:
		case 18:
			return "prism";
		case 7:
		case 14:
		case 19:
			return "pyramid";
		default:
			return "unknown";
	}
}

function qualityMetric(line: string | undefined): [string, number] {
	const match = line?.match(/^(minimumQuality|maximumSkewness|maximumNonOrthogonality)\s+(\S+)$/);
	if (!match) invalidMesh("AeroTUIQuality contains a malformed metric");
	const value = Number(match[2]);
	if (!Number.isFinite(value)) invalidMesh(`AeroTUIQuality ${match[1]} must be finite`);
	return [match[1], value];
}

export function validateMeshQuality(
	metrics: Pick<
		GmshMeshInspection,
		"minimumQuality" | "maximumSkewness" | "maximumNonOrthogonality"
	>,
	limits: CfdMeshQualityLimits,
): void {
	if (metrics.minimumQuality !== undefined && metrics.minimumQuality < limits.minimumQuality) {
		invalidMesh(
			`mesh minimum quality ${metrics.minimumQuality} is below ${limits.minimumQuality}`,
		);
	}
	if (metrics.maximumSkewness !== undefined && metrics.maximumSkewness > limits.maximumSkewness) {
		invalidMesh(`mesh skewness ${metrics.maximumSkewness} exceeds ${limits.maximumSkewness}`);
	}
	if (
		metrics.maximumNonOrthogonality !== undefined
		&& metrics.maximumNonOrthogonality > limits.maximumNonOrthogonality
	) {
		invalidMesh(
			`mesh non-orthogonality ${metrics.maximumNonOrthogonality} exceeds ${limits.maximumNonOrthogonality}`,
		);
	}
}

export function inspectGmshMesh(
	bytes: Uint8Array,
	options: InspectGmshMeshOptions = {},
): GmshMeshInspection {
	const inspection = visitGmshMesh(bytes, {}, options);
	validateMeshQuality(inspection, options.qualityLimits ?? CFD_MESH_PARAMETERS.medium.qualityLimits);
	return inspection;
}

/** Read structural evidence without treating a failed quality limit as unreadable data. */
export function visitGmshMesh(
	bytes: Uint8Array,
	visitor: GmshMeshVisitor,
	options: Pick<InspectGmshMeshOptions, "maximumBytes"> = {},
): GmshMeshInspection {
	const maximumBytes = options.maximumBytes ?? DEFAULT_MAXIMUM_MESH_BYTES;
	if (!Number.isSafeInteger(maximumBytes) || maximumBytes <= 0) {
		throw new TypeError("maximumBytes must be a positive safe integer");
	}
	if (bytes.byteLength === 0 || bytes.byteLength > maximumBytes) {
		invalidMesh(`Gmsh mesh size ${bytes.byteLength} is outside the allowed range`);
	}

	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch (cause) {
		throw new CfdError("invalid-mesh", "Gmsh mesh is not valid UTF-8 ASCII input", {
			retryable: false,
			cause,
		});
	}
	const cursor = new LineCursor(text);
	const physicalById = new Map<number, PhysicalName>();
	const physicalNameCounts = new Map<string, number>();
	const markerCounts: Record<CfdMeshPhysicalMarker, number> = {
		farfield: 0,
		"airfoil-wall": 0,
		front: 0,
		back: 0,
	};
	const fluidTopologies = new Set<CfdMeshTopology>();
	let fluidDimension: number | undefined;
	let cellCount = 0;
	let sawMeshFormat = false;
	let sawPhysicalNames = false;
	let sawNodes = false;
	let sawElements = false;
	let nodeCoordinates: Float64Array | undefined;
	let nodePresent: Uint8Array | undefined;
	let firstSpanwiseY: number | undefined;
	let secondSpanwiseY: number | undefined;
	let minimumVolume = Number.POSITIVE_INFINITY;
	let minimumQuality: number | undefined;
	let maximumSkewness: number | undefined;
	let maximumNonOrthogonality: number | undefined;

	for (let line = cursor.next(); line !== undefined; line = cursor.next()) {
		visitor.checkpoint?.();
		if (line.length === 0) continue;
		switch (line) {
			case "$MeshFormat": {
				if (sawMeshFormat) invalidMesh("Gmsh mesh has duplicate MeshFormat sections");
				const format = cursor.next()?.trim().split(/\s+/);
				if (!format || format[0] !== "2.2" || format[1] !== "0") {
					invalidMesh("Gmsh mesh must be ASCII MSH 2.2");
				}
				requireEnd(cursor, "MeshFormat");
				sawMeshFormat = true;
				break;
			}
			case "$PhysicalNames": {
				if (sawPhysicalNames) invalidMesh("Gmsh mesh has duplicate PhysicalNames sections");
				const count = parseCount(cursor.next(), "PhysicalNames");
				for (let i = 0; i < count; i++) {
					if (i % 1024 === 0) visitor.checkpoint?.();
					const [id, physical] = parsePhysicalName(cursor.next());
					if (physicalById.has(id)) invalidMesh(`duplicate physical identifier ${id}`);
					physicalById.set(id, physical);
					physicalNameCounts.set(
						physical.name,
						(physicalNameCounts.get(physical.name) ?? 0) + 1,
					);
					if (
						(CFD_MESH_PHYSICAL_MARKERS as readonly string[]).includes(physical.name)
						&& physical.dimension !== 2
					) {
						invalidMesh(`physical marker ${physical.name} must be a surface`);
					}
					if (physical.name === "fluid") {
						if (physical.dimension !== 3) invalidMesh("physical region fluid must be a volume");
						fluidDimension = physical.dimension;
					}
				}
				requireEnd(cursor, "PhysicalNames");
				sawPhysicalNames = true;
				break;
			}
			case "$Nodes": {
				if (sawNodes) invalidMesh("Gmsh mesh has duplicate Nodes sections");
				const count = parseCount(cursor.next(), "Nodes");
				if (count <= 0) invalidMesh("Gmsh mesh must contain nodes");
				// Even the shortest node record ("1 0 0 0\n") needs eight
				// characters. Check actual remaining input before any allocation
				// or caller hook; a byte-size cap alone cannot constrain a count.
				if (count > MAXIMUM_MESH_NODES) {
					invalidMesh(`declared node count ${count} exceeds ${MAXIMUM_MESH_NODES}`);
				}
				if (count > Math.floor(cursor.remainingCharacters / 8)) {
					invalidMesh(`declared node count ${count} exceeds the available mesh data`);
				}
				visitor.startNodes?.(count);
				nodeCoordinates = new Float64Array((count + 1) * 3);
				nodePresent = new Uint8Array(count + 1);
				const fields: number[] = [];
				for (let i = 0; i < count; i++) {
					if (i % 1024 === 0) visitor.checkpoint?.();
					if (!cursor.nextNumbers(fields)) invalidMesh("Nodes ends before its declared count");
					if (fields.length !== 4) invalidMesh("Nodes contains a malformed entry");
					const id = requireInteger(fields[0], "node identifier");
					if (id <= 0 || id > count || nodePresent[id] !== 0) {
						invalidMesh(`node identifier ${id} is duplicate or outside 1..${count}`);
					}
					nodePresent[id] = 1;
					const offset = id * 3;
					nodeCoordinates[offset] = fields[1];
					nodeCoordinates[offset + 1] = fields[2];
					nodeCoordinates[offset + 2] = fields[3];
					if (firstSpanwiseY === undefined) firstSpanwiseY = fields[2];
					else if (!samePlane(fields[2], firstSpanwiseY)) {
						if (secondSpanwiseY === undefined) secondSpanwiseY = fields[2];
						else if (!samePlane(fields[2], secondSpanwiseY)) {
							invalidMesh("mesh must contain exactly one spanwise cell between two planes");
						}
					}
				}
				requireEnd(cursor, "Nodes");
				sawNodes = true;
				visitor.nodes?.(nodeCoordinates);
				break;
			}
			case "$Elements": {
				if (sawElements) invalidMesh("Gmsh mesh has duplicate Elements sections");
				if (!sawPhysicalNames || !sawNodes || !nodeCoordinates || !nodePresent) {
					invalidMesh("PhysicalNames and Nodes must precede Elements");
				}
				const count = parseCount(cursor.next(), "Elements");
				const fields: number[] = [];
				for (let i = 0; i < count; i++) {
					if (i % 1024 === 0) visitor.checkpoint?.();
					if (!cursor.nextNumbers(fields)) {
						invalidMesh("Elements ends before its declared count");
					}
					if (fields.length < 3) invalidMesh("Elements contains a short entry");
					const type = requireInteger(fields[1], "element type");
					const tagCount = requireInteger(fields[2], "element tag count");
					if (tagCount < 0) invalidMesh("element tag count must not be negative");
					const nodeOffset = 3 + tagCount;
					const expectedNodes = nodeCountForElement(type);
					if (expectedNodes > 0 && fields.length !== nodeOffset + expectedNodes) {
						invalidMesh(`element type ${type} has an invalid node count`);
					}
					const physicalId = tagCount > 0 ? requireInteger(fields[3], "physical identifier") : undefined;
					const physical = physicalId === undefined ? undefined : physicalById.get(physicalId);
					if (!physical) continue;
					if ((CFD_MESH_PHYSICAL_MARKERS as readonly string[]).includes(physical.name)) {
						markerCounts[physical.name as CfdMeshPhysicalMarker]++;
						visitor.element?.(physical.name, type, fields, nodeOffset);
					} else if (physical.name === "fluid") {
						if (expectedNodes === 0) invalidMesh(`unsupported fluid element type ${type}`);
						for (let nodeIndex = 0; nodeIndex < expectedNodes; nodeIndex++) {
							const nodeId = requireInteger(fields[nodeOffset + nodeIndex], "element node");
							if (nodeId <= 0 || nodeId >= nodePresent.length || nodePresent[nodeId] === 0) {
								invalidMesh(`element references missing node ${nodeId}`);
							}
						}
						const volume = cellVolume(type, fields, nodeOffset, nodeCoordinates);
						if (!Number.isFinite(volume) || volume <= 0) {
							invalidMesh("every fluid cell must have positive volume");
						}
						if (volume < minimumVolume) minimumVolume = volume;
						cellCount++;
						fluidTopologies.add(topologyForElement(type));
						visitor.element?.(physical.name, type, fields, nodeOffset, volume);
					}
				}
				requireEnd(cursor, "Elements");
				sawElements = true;
				break;
			}
			case "$AeroTUIQuality": {
				const count = parseCount(cursor.next(), "AeroTUIQuality");
				const seen = new Set<string>();
				for (let i = 0; i < count; i++) {
					const [name, value] = qualityMetric(cursor.next());
					if (seen.has(name)) invalidMesh(`duplicate quality metric ${name}`);
					seen.add(name);
					if (name === "minimumQuality") minimumQuality = value;
					else if (name === "maximumSkewness") maximumSkewness = value;
					else maximumNonOrthogonality = value;
				}
				requireEnd(cursor, "AeroTUIQuality");
				break;
			}
		}
	}

	if (!sawMeshFormat || !sawPhysicalNames || !sawNodes || !sawElements) {
		invalidMesh("Gmsh mesh is missing a required section");
	}
	for (const marker of CFD_MESH_PHYSICAL_MARKERS) {
		const declarationCount = physicalNameCounts.get(marker) ?? 0;
		if (declarationCount !== 1) {
			invalidMesh(`physical marker ${marker} must be declared exactly once`);
		}
		if (markerCounts[marker] <= 0) invalidMesh(`physical marker ${marker} has no elements`);
	}
	if ((physicalNameCounts.get("fluid") ?? 0) !== 1 || fluidDimension === undefined) {
		invalidMesh("physical region fluid must be declared exactly once");
	}
	if (cellCount <= 0) invalidMesh("mesh must contain a positive fluid cell count");
	if (secondSpanwiseY === undefined) invalidMesh("mesh must contain one positive spanwise extrusion");
	if (!Number.isFinite(minimumVolume) || minimumVolume <= 0) {
		invalidMesh("every fluid cell must have positive volume");
	}

	let topology: CfdMeshTopology = "unknown";
	if (fluidTopologies.size === 1) topology = fluidTopologies.values().next().value ?? "unknown";
	else if (fluidTopologies.size > 1) topology = "mixed";
	return Object.freeze({
		cellCount,
		dimensionality: fluidDimension === 3 ? "3d" : "2d",
		generator: "gmsh",
		digest: createHash("sha256").update(bytes).digest("hex"),
		topology,
		markerCounts: Object.freeze(markerCounts),
		minimumVolume,
		spanwiseCells: 1,
		span: Math.abs(secondSpanwiseY - firstSpanwiseY!),
		...(minimumQuality === undefined ? {} : { minimumQuality }),
		...(maximumSkewness === undefined ? {} : { maximumSkewness }),
		...(maximumNonOrthogonality === undefined ? {} : { maximumNonOrthogonality }),
	});
}
