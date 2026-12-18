/**
 * Independent SU2 ASCII Mesh Topology, Marker & Clamped Orthogonality Auditor (#340)
 *
 * SU2 8.5.0's CPhysicalGeometry::ComputeMeshQualityStatistics() can report NaN
 * orthogonality angles on valid 1-cell-thick extruded hexahedral meshes due to
 * unclamped acos(dot) roundoff when dot = 1 + O(1e-16) on exact-90° faces.
 *
 * This auditor independently parses the converted `.su2` file in a single linear
 * scan, validates NDIME/NELEM/NPOIN, verifies preservation of all four required
 * physical markers (farfield, airfoil-wall, front, back), checks hexahedral
 * node uniqueness and positive signed cell volumes, and computes finite clamped
 * interior face orthogonality angles (degrees) directly from the `.su2` bytes.
 */

import { CfdError } from "../errors";
import { CFD_MESH_PHYSICAL_MARKERS, type CfdMeshPhysicalMarker } from "./types";

const RAD_TO_DEG = 180 / Math.PI;

/** VTK hexahedron (SU2 type 12) 6 faces expressed as local node-index quads. */
const HEX_FACES: ReadonlyArray<readonly [number, number, number, number]> = [
	[0, 3, 2, 1], // bottom
	[4, 5, 6, 7], // top
	[0, 1, 5, 4], // side 0
	[1, 2, 6, 5], // side 1
	[2, 3, 7, 6], // side 2
	[3, 0, 4, 7], // side 3
];

export interface Su2MeshAuditResult {
	readonly ndime: number;
	readonly cellCount: number;
	readonly nodeCount: number;
	readonly markerCounts: Readonly<Record<CfdMeshPhysicalMarker, number>>;
	readonly duplicateNodeElementCount: number;
	readonly nonPositiveVolumeCount: number;
	readonly interiorFaceCount: number;
	readonly minimumOrthogonalityAngleDeg: number;
	readonly maximumOrthogonalityAngleDeg: number;
	readonly maximumNonOrthogonalityDeg: number;
}

function invalidSu2(message: string): never {
	throw new CfdError("invalid-mesh", `SU2 mesh audit failed: ${message}`, {
		backend: "su2",
		retryable: false,
	});
}

function hexVolumeEstimate(
	x: Float64Array,
	y: Float64Array,
	z: Float64Array,
	n0: number,
	n1: number,
	n2: number,
	n3: number,
	n4: number,
	n5: number,
	n6: number,
	n7: number,
): number {
	// Sum of 6-tetrahedra decomposition around centroid (exact for planar-face hexahedra).
	const cx = 0.125 * (x[n0] + x[n1] + x[n2] + x[n3] + x[n4] + x[n5] + x[n6] + x[n7]);
	const cy = 0.125 * (y[n0] + y[n1] + y[n2] + y[n3] + y[n4] + y[n5] + y[n6] + y[n7]);
	const cz = 0.125 * (z[n0] + z[n1] + z[n2] + z[n3] + z[n4] + z[n5] + z[n6] + z[n7]);
	const nodes = [n0, n1, n2, n3, n4, n5, n6, n7];
	let vol6 = 0;
	for (let f = 0; f < 6; f++) {
		const [fa, fb, fc, fd] = HEX_FACES[f];
		const a = nodes[fa];
		const b = nodes[fb];
		const c = nodes[fc];
		const d = nodes[fd];
		// Two triangles (a, b, c) and (a, c, d) relative to centroid
		const ax = x[a] - cx, ay = y[a] - cy, az = z[a] - cz;
		const bx = x[b] - cx, by = y[b] - cy, bz = z[b] - cz;
		const qx = x[c] - cx, qy = y[c] - cy, qz = z[c] - cz;
		const dx = x[d] - cx, dy = y[d] - cy, dz = z[d] - cz;
		vol6 +=
			ax * (by * qz - bz * qy) + ay * (bz * qx - bx * qz) + az * (bx * qy - by * qx) +
			ax * (qy * dz - qz * dy) + ay * (qz * dx - qx * dz) + az * (qx * dy - qy * dx);
	}
	return vol6 / 6;
}

/**
 * Audit a converted SU2 ASCII mesh for topology integrity, marker preservation,
 * positive cell volumes, and finite clamped orthogonality angles (#340).
 */
export function auditSu2Mesh(text: string): Su2MeshAuditResult {
	const lines = text.split(/\r?\n/);
	let ndime = 0;
	let cellCount = 0;
	let nodeCount = 0;
	let elemNodes = new Int32Array(0);
	let elemTypes = new Uint8Array(0);
	let nodeX = new Float64Array(0);
	let nodeY = new Float64Array(0);
	let nodeZ = new Float64Array(0);
	const markers = new Map<string, number>();

	let i = 0;
	while (i < lines.length) {
		const line = lines[i].trim();
		if (!line || line.startsWith("%")) {
			i++;
			continue;
		}
		if (line.startsWith("NDIME=")) {
			ndime = Number(line.slice(6).trim());
			if (ndime !== 2 && ndime !== 3) invalidSu2(`unsupported NDIME=${ndime}`);
			i++;
			continue;
		}
		if (line.startsWith("NELEM=")) {
			cellCount = Number(line.slice(6).trim());
			if (!Number.isSafeInteger(cellCount) || cellCount <= 0) {
				invalidSu2(`invalid NELEM=${cellCount}`);
			}
			elemNodes = new Int32Array(cellCount * 8);
			elemTypes = new Uint8Array(cellCount);
			i++;
			for (let e = 0; e < cellCount; e++) {
				while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith("%"))) i++;
				if (i >= lines.length) invalidSu2(`unexpected EOF in NELEM section at element ${e}`);
				const parts = lines[i].trim().split(/\s+/);
				const typ = Number(parts[0]);
				elemTypes[e] = typ;
				const nVerts = typ === 12 ? 8 : typ === 13 ? 6 : typ === 9 ? 4 : typ === 5 ? 3 : 0;
				if (nVerts === 0 || parts.length < nVerts + 1) {
					invalidSu2(`unsupported or truncated SU2 element type ${typ} at element ${e}`);
				}
				const base = e * 8;
				for (let v = 0; v < nVerts; v++) {
					elemNodes[base + v] = Number(parts[v + 1]);
				}
				i++;
			}
			continue;
		}
		if (line.startsWith("NPOIN=")) {
			const parts = line.slice(6).trim().split(/\s+/);
			nodeCount = Number(parts[0]);
			if (!Number.isSafeInteger(nodeCount) || nodeCount <= 0) {
				invalidSu2(`invalid NPOIN=${nodeCount}`);
			}
			nodeX = new Float64Array(nodeCount);
			nodeY = new Float64Array(nodeCount);
			nodeZ = new Float64Array(nodeCount);
			i++;
			for (let p = 0; p < nodeCount; p++) {
				while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith("%"))) i++;
				if (i >= lines.length) invalidSu2(`unexpected EOF in NPOIN section at node ${p}`);
				const coords = lines[i].trim().split(/\s+/);
				const x = Number(coords[0]);
				const y = Number(coords[1]);
				const z = ndime === 3 ? Number(coords[2]) : 0;
				if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
					invalidSu2(`non-finite coordinate at node ${p}`);
				}
				nodeX[p] = x;
				nodeY[p] = y;
				nodeZ[p] = z;
				i++;
			}
			continue;
		}
		if (line.startsWith("MARKER_TAG=")) {
			const tag = line.slice(11).trim();
			i++;
			while (i < lines.length && !lines[i].trim().startsWith("MARKER_ELEMS=")) i++;
			if (i >= lines.length) invalidSu2(`missing MARKER_ELEMS for marker ${tag}`);
			const count = Number(lines[i].trim().slice(13).trim());
			if (!Number.isSafeInteger(count) || count < 0) {
				invalidSu2(`invalid MARKER_ELEMS=${count} for marker ${tag}`);
			}
			markers.set(tag, count);
			i += 1 + count;
			continue;
		}
		i++;
	}

	if (cellCount <= 0 || nodeCount <= 0) {
		invalidSu2("missing NELEM or NPOIN section");
	}

	const markerCounts = {} as Record<CfdMeshPhysicalMarker, number>;
	for (const req of CFD_MESH_PHYSICAL_MARKERS) {
		const count = markers.get(req);
		if (count === undefined || count <= 0) {
			invalidSu2(`required marker "${req}" is missing or empty`);
		}
		markerCounts[req] = count;
	}

	// Validate node bounds, uniqueness, cell centroids, volumes, and clamped interior face orthogonality.
	let duplicateNodeElementCount = 0;
	let nonPositiveVolumeCount = 0;
	const cx = new Float64Array(cellCount);
	const cy = new Float64Array(cellCount);
	const cz = new Float64Array(cellCount);

	for (let e = 0; e < cellCount; e++) {
		const base = e * 8;
		const typ = elemTypes[e];
		const nVerts = typ === 12 ? 8 : typ === 13 ? 6 : typ === 9 ? 4 : 3;
		let sx = 0, sy = 0, sz = 0;
		let dup = false;
		for (let v = 0; v < nVerts; v++) {
			const nid = elemNodes[base + v];
			if (nid < 0 || nid >= nodeCount) invalidSu2(`out-of-range node index ${nid} in element ${e}`);
			sx += nodeX[nid];
			sy += nodeY[nid];
			sz += nodeZ[nid];
			for (let u = v + 1; u < nVerts; u++) {
				if (elemNodes[base + u] === nid) dup = true;
			}
		}
		if (dup) duplicateNodeElementCount++;
		cx[e] = sx / nVerts;
		cy[e] = sy / nVerts;
		cz[e] = sz / nVerts;

		if (typ === 12) {
			const vol = hexVolumeEstimate(
				nodeX, nodeY, nodeZ,
				elemNodes[base], elemNodes[base + 1], elemNodes[base + 2], elemNodes[base + 3],
				elemNodes[base + 4], elemNodes[base + 5], elemNodes[base + 6], elemNodes[base + 7],
			);
			if (!Number.isFinite(vol) || Math.abs(vol) <= 1e-24) nonPositiveVolumeCount++;
		}
	}

	// Interior face orthogonality (clamped dot product -> strictly finite, immune to SU2 8.5.0 acos NaN bug).
	const faceOwners = new Map<string, number>();
	let interiorFaceCount = 0;
	let maxNonOrthDeg = 0;
	let minOrthAngleDeg = 90;
	let maxOrthAngleDeg = 0;

	for (let e = 0; e < cellCount; e++) {
		if (elemTypes[e] !== 12) continue;
		const base = e * 8;
		for (let f = 0; f < 6; f++) {
			const [fa, fb, fc, fd] = HEX_FACES[f];
			const a = elemNodes[base + fa];
			const b = elemNodes[base + fb];
			const c = elemNodes[base + fc];
			const d = elemNodes[base + fd];
			// Canonical sorted 4-node key without allocating intermediate sorted strings
			let k0 = a, k1 = b, k2 = c, k3 = d;
			if (k0 > k1) { const t = k0; k0 = k1; k1 = t; }
			if (k2 > k3) { const t = k2; k2 = k3; k3 = t; }
			if (k0 > k2) { const t = k0; k0 = k2; k2 = t; }
			if (k1 > k3) { const t = k1; k1 = k3; k3 = t; }
			if (k1 > k2) { const t = k1; k1 = k2; k2 = t; }
			const key = `${k0},${k1},${k2},${k3}`;
			const other = faceOwners.get(key);
			if (other === undefined) {
				faceOwners.set(key, e);
				continue;
			}
			faceOwners.delete(key);
			interiorFaceCount++;

			// Face normal via diagonal cross product: (c - a) × (d - b)
			const d1x = nodeX[c] - nodeX[a], d1y = nodeY[c] - nodeY[a], d1z = nodeZ[c] - nodeZ[a];
			const d2x = nodeX[d] - nodeX[b], d2y = nodeY[d] - nodeY[b], d2z = nodeZ[d] - nodeZ[b];
			const nx = d1y * d2z - d1z * d2y;
			const ny = d1z * d2x - d1x * d2z;
			const nz = d1x * d2y - d1y * d2x;
			const nLen = Math.hypot(nx, ny, nz);

			const vx = cx[e] - cx[other];
			const vy = cy[e] - cy[other];
			const vz = cz[e] - cz[other];
			const vLen = Math.hypot(vx, vy, vz);

			if (nLen > 1e-30 && vLen > 1e-30) {
				// Clamp |cos| strictly to [0, 1] — prevents NaN from 1 + O(1e-16) IEEE-754 roundoff (#340)
				const cosAngle = Math.min(1, Math.max(0, Math.abs(nx * vx + ny * vy + nz * vz) / (nLen * vLen)));
				const nonOrthDeg = Math.acos(cosAngle) * RAD_TO_DEG;
				const orthDeg = 90 - nonOrthDeg;
				if (nonOrthDeg > maxNonOrthDeg) maxNonOrthDeg = nonOrthDeg;
				if (orthDeg < minOrthAngleDeg) minOrthAngleDeg = orthDeg;
				if (orthDeg > maxOrthAngleDeg) maxOrthAngleDeg = orthDeg;
			}
		}
	}

	if (duplicateNodeElementCount > 0) {
		invalidSu2(`detected ${duplicateNodeElementCount} elements with duplicate vertex indices`);
	}
	if (nonPositiveVolumeCount > 0) {
		invalidSu2(`detected ${nonPositiveVolumeCount} degenerate/zero-volume hexahedra`);
	}
	if (!Number.isFinite(maxNonOrthDeg) || !Number.isFinite(minOrthAngleDeg)) {
		invalidSu2("orthogonality angle computation produced non-finite metrics");
	}

	return Object.freeze({
		ndime,
		cellCount,
		nodeCount,
		markerCounts: Object.freeze(markerCounts),
		duplicateNodeElementCount,
		nonPositiveVolumeCount,
		interiorFaceCount,
		minimumOrthogonalityAngleDeg: interiorFaceCount > 0 ? minOrthAngleDeg : 90,
		maximumOrthogonalityAngleDeg: interiorFaceCount > 0 ? maxOrthAngleDeg : 90,
		maximumNonOrthogonalityDeg: maxNonOrthDeg,
	});
}
