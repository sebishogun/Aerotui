import { CfdError } from "../errors";
import { visitGmshMesh, validateMeshQuality } from "./inspect";
import { CFD_MESH_PARAMETERS, type CfdMeshQualityLimits, type GmshMeshInspection } from "./types";

export interface PlanarMeshOptions {
	/** May throw to interrupt a background parse; never invoked by default. */
	readonly checkpoint?: () => void;
	readonly maximumBytes?: number;
	readonly maximumNodes?: number;
	readonly maximumCells?: number;
	readonly qualityLimits?: CfdMeshQualityLimits;
}

/** Owned arrays of actual computational topology, in physical x-z coordinates. */
export interface CfdPlanarMesh {
	readonly inspection: GmshMeshInspection;
	/** First failed attached metric; null does not certify unmeasured quality. */
	readonly qualityFailure: string | null;
	readonly positions: Float64Array;
	readonly cellOffsets: Uint32Array;
	readonly cellVertices: Uint32Array;
	readonly cellCentres: Float64Array;
	readonly cellVolumes: Float64Array;
	readonly edges: Uint32Array;
	readonly edgeOwners: Uint32Array;
	/** -1 at a physical boundary. */
	readonly edgeNeighbours: Int32Array;
	/** 0 interior, 1 farfield, 2 airfoil wall. */
	readonly edgeMarkers: Uint8Array;
	readonly adjacentVolumeRatios: Float64Array;
	readonly maximumAdjacentVolumeRatio: number;
}

function invalid(message: string): never {
	throw new CfdError("invalid-mesh", `Mesh preview: ${message}`, { retryable: false });
}

function bound(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value <= 0 || value > 2_000_000) {
		throw new TypeError(`${name} must be an integer between 1 and 2000000`);
	}
	return value;
}

/**
 * Read a linear, single-span prism/hex mesh once. A poor quality metric remains
 * visible; broken topology or unsupported cells fail explicitly. No solver,
 * triangulation, coordinate simplification or graphical renderer is involved.
 */
export function readGmshPlanarMesh(bytes: Uint8Array, options: PlanarMeshOptions = {}): CfdPlanarMesh {
	options.checkpoint?.();
	const maximumNodes = bound(options.maximumNodes ?? 2_000_000, "maximumNodes");
	const maximumCells = bound(options.maximumCells ?? 1_000_000, "maximumCells");
	let coordinates: Float64Array = new Float64Array(0);
	let nodeMap = new Int32Array(0), nodeCount = 0;
	const positions: number[] = [], cellVertices: number[] = [], cellOffsets = [0];
	const volumes: number[] = [], centres: number[] = [];
	const edges: number[] = [], owners: number[] = [], neighbours: number[] = [];
	const edgeMap = new Map<number, number>(), boundaries = new Map<number, number>();
	let lowerY: number | undefined, upperY: number | undefined;
	const node = (id: number): number => {
		if (!Number.isSafeInteger(id) || id <= 0 || id > nodeCount) invalid("invalid boundary node reference");
		return id * 3;
	};
	// With at most two million nodes this pair key is an exact safe integer.
	const key = (a: number, b: number): number => Math.min(a, b) * (nodeCount + 1) + Math.max(a, b);
	const vertex = (id: number): number => {
		if (nodeMap[id] < 0) {
			nodeMap[id] = positions.length / 2;
			positions.push(coordinates[id * 3], coordinates[id * 3 + 2]);
		}
		return nodeMap[id];
	};
	const inspection = visitGmshMesh(bytes, {
		checkpoint: options.checkpoint,
		startNodes(count) {
			if (count > maximumNodes) invalid(`node count ${count} exceeds ${maximumNodes}`);
			nodeCount = count;
		},
		nodes(values) {
			coordinates = values;
			nodeMap = new Int32Array(nodeCount + 1).fill(-1);
		},
		element(physical, type, fields, offset, volume) {
			if (physical !== "fluid") {
				if (type !== 2 && type !== 3) invalid("only linear boundary faces are supported");
				const count = type === 2 ? 3 : 4;
				const ids = fields.slice(offset, offset + count);
				for (const id of ids) node(id);
				if (physical === "front" || physical === "back") {
					const y = coordinates[ids[0] * 3 + 1];
					if (ids.some(id => coordinates[id * 3 + 1] !== y)) invalid("front/back face crosses the span");
					return;
				}
				if (type !== 3) invalid("side boundaries must be extruded quadrilaterals");
				const y = Math.min(...ids.map(id => coordinates[id * 3 + 1]));
				const side = ids.filter(id => coordinates[id * 3 + 1] === y);
				if (side.length !== 2 || new Set(ids).size !== 4) invalid("degenerate side boundary");
				const top = ids.filter(id => coordinates[id * 3 + 1] !== y);
				for (const id of side) {
					if (!top.some(other => coordinates[id * 3] === coordinates[other * 3]
						&& coordinates[id * 3 + 2] === coordinates[other * 3 + 2])) {
						invalid("side boundary is not a straight extrusion");
					}
				}
				const edge = key(side[0], side[1]);
				if (boundaries.has(edge)) invalid("duplicate side boundary");
				boundaries.set(edge, physical === "farfield" ? 1 : 2);
				return;
			}
			if (type !== 5 && type !== 6) invalid("only linear prism and hexahedron cells are supported");
			if (volumes.length >= maximumCells) invalid(`cell count exceeds ${maximumCells}`);
			const count = type === 6 ? 3 : 4;
			const aY = coordinates[fields[offset] * 3 + 1];
			const bY = coordinates[fields[offset + count] * 3 + 1];
			if (aY === bY) invalid("cell must span two distinct planes");
			const low = Math.min(aY, bY), high = Math.max(aY, bY);
			lowerY ??= low; upperY ??= high;
			if (low !== lowerY || high !== upperY) invalid("inconsistent extrusion planes");
			for (let i = 0; i < count; i++) {
				const a = fields[offset + i] * 3, b = fields[offset + count + i] * 3;
				if (coordinates[a + 1] !== aY || coordinates[b + 1] !== bY
					|| coordinates[a] !== coordinates[b] || coordinates[a + 2] !== coordinates[b + 2]) {
					invalid("cell is not a straight x-z extrusion");
				}
			}
			const ids = fields.slice(offset + (aY < bY ? 0 : count), offset + (aY < bY ? count : 2 * count));
			if (new Set(ids).size !== count) invalid("cell repeats a vertex");
			const ox = coordinates[ids[0] * 3], oz = coordinates[ids[0] * 3 + 2];
			let twiceArea = 0, weightedX = 0, weightedZ = 0;
			for (let i = 0; i < count; i++) {
				const a = ids[i] * 3, b = ids[(i + 1) % count] * 3;
				const ax = coordinates[a] - ox, az = coordinates[a + 2] - oz;
				const bx = coordinates[b] - ox, bz = coordinates[b + 2] - oz;
				const cross = ax * bz - bx * az;
				twiceArea += cross; weightedX += (ax + bx) * cross; weightedZ += (az + bz) * cross;
			}
			const expectedVolume = Math.abs(twiceArea) * (high - low) / 2;
			if (!volume || !Number.isFinite(expectedVolume) || expectedVolume <= 0
				|| Math.abs(expectedVolume - volume) > volume * 1e-9) invalid("polygon and cell volumes disagree");
			const centreX = ox + weightedX / (3 * twiceArea), centreZ = oz + weightedZ / (3 * twiceArea);
			if (!Number.isFinite(centreX) || !Number.isFinite(centreZ)) invalid("non-finite cell centre");
			const cell = volumes.length;
			volumes.push(volume);
			centres.push(centreX, centreZ);
			for (let i = 0; i < count; i++) {
				const a = ids[i], b = ids[(i + 1) % count];
				cellVertices.push(vertex(a));
				const edge = key(a, b), existing = edgeMap.get(edge);
				if (existing === undefined) {
					edgeMap.set(edge, owners.length); edges.push(vertex(a), vertex(b));
					owners.push(cell); neighbours.push(-1);
				} else {
					if (neighbours[existing] >= 0) invalid("more than two cells share an edge");
					neighbours[existing] = cell;
				}
			}
			cellOffsets.push(cellVertices.length);
		},
	}, { maximumBytes: options.maximumBytes });
	if (inspection.markerCounts.front !== volumes.length || inspection.markerCounts.back !== volumes.length) {
		invalid("front/back face counts do not match the computational cells");
	}
	const markers = new Uint8Array(owners.length), ratios = new Float64Array(volumes.length).fill(1);
	let maximumRatio = 1;
	for (const [edge, index] of edgeMap) {
		if (index % 1024 === 0) options.checkpoint?.();
		const boundary = boundaries.get(edge), neighbour = neighbours[index];
		if (neighbour < 0) {
			if (!boundary) invalid("exterior cell edge has no physical boundary");
			markers[index] = boundary;
		} else {
			if (boundary) invalid("internal cell edge is also a physical boundary");
			const owner = owners[index];
			const ratio = Math.max(volumes[owner] / volumes[neighbour], volumes[neighbour] / volumes[owner]);
			if (!Number.isFinite(ratio)) invalid("non-finite neighbouring volume ratio");
			ratios[owner] = Math.max(ratios[owner], ratio); ratios[neighbour] = Math.max(ratios[neighbour], ratio);
			maximumRatio = Math.max(maximumRatio, ratio);
		}
	}
	for (const edge of boundaries.keys()) {
		options.checkpoint?.();
		if (!edgeMap.has(edge)) invalid("boundary does not belong to a cell");
	}
	options.checkpoint?.();
	let qualityFailure: string | null = null;
	try { validateMeshQuality(inspection, options.qualityLimits ?? CFD_MESH_PARAMETERS.medium.qualityLimits); }
	catch (error) {
		if (!(error instanceof CfdError) || error.code !== "invalid-mesh") throw error;
		qualityFailure = error.message;
	}
	return Object.freeze({ inspection, qualityFailure, positions: new Float64Array(positions),
		cellOffsets: new Uint32Array(cellOffsets), cellVertices: new Uint32Array(cellVertices),
		cellCentres: new Float64Array(centres), cellVolumes: new Float64Array(volumes),
		edges: new Uint32Array(edges), edgeOwners: new Uint32Array(owners), edgeNeighbours: new Int32Array(neighbours),
		edgeMarkers: markers, adjacentVolumeRatios: ratios, maximumAdjacentVolumeRatio: maximumRatio });
}
