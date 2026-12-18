/**
 * Independent Exact 2D Wall-Distance Calculator & Auditor (#431)
 *
 * Computes exact Euclidean distance from every mesh cell centre to the nearest
 * wall surface segment (including sharp trailing-edge endpoints/vertices) using
 * contiguous Float64Arrays, and audits solver-computed wallDist fields (such as
 * OpenFOAM's meshWave yWall) against predeclared sharp-edge error criteria.
 *
 * Reference: NASA Turbulence Modeling Resource (TMR) explicitly requires wall
 * distance to the nearest wall surface/edge, not nearest face centre.
 */

import type { CGridTopology } from "./cgrid-mesh";

export interface WallDistanceCriterion {
	/** Maximum allowed relative error for near-wall cells (exact distance <= nearWallBandChord). */
	readonly nearWallBandChord: number;
	readonly maxNearWallRelativeError: number;
	/** Maximum allowed 99th-percentile global relative error across all cells. */
	readonly maxGlobalP99RelativeError: number;
}

/** Predeclared sharp-edge acceptance criterion for #431 wall-distance regressions. */
export const SHARP_EDGE_WALL_DISTANCE_CRITERION: WallDistanceCriterion = Object.freeze({
	nearWallBandChord: 0.01,
	maxNearWallRelativeError: 1e-4,
	maxGlobalP99RelativeError: 0.01,
});

export interface WallDistanceAuditResult {
	readonly passed: boolean;
	readonly cellCount: number;
	readonly nearWallCellCount: number;
	readonly maxGlobalRelativeError: number;
	readonly globalP99RelativeError: number;
	readonly maxNearWallRelativeError: number;
	readonly worstCellIndex: number;
	readonly worstCellExactDistance: number;
	readonly worstCellNativeDistance: number;
	readonly worstNearWallCellIndex: number;
	readonly worstNearWallExactDistance: number;
	readonly worstNearWallNativeDistance: number;
	readonly reasons: readonly string[];
}

/**
 * Exact Euclidean distance from point (px, pz) to closed 2D segment [(ax, az), (bx, bz)].
 * Properly projects onto interior OR clamps to endpoints (critical at sharp trailing edges).
 */
export function exactPointToSegmentDistance2D(
	px: number,
	pz: number,
	ax: number,
	az: number,
	bx: number,
	bz: number,
): number {
	const abx = bx - ax;
	const abz = bz - az;
	const len2 = abx * abx + abz * abz;
	if (len2 <= 1e-30) return Math.hypot(px - ax, pz - az);
	let t = ((px - ax) * abx + (pz - az) * abz) / len2;
	if (t < 0) t = 0;
	else if (t > 1) t = 1;
	return Math.hypot(px - (ax + t * abx), pz - (az + t * abz));
}

/**
 * Compute area-weighted centroids and exact point-to-wall-segment distances for
 * every cell in a CGridTopology (zero per-cell object allocations).
 */
export function computeExactCGridWallDistances(
	topology: CGridTopology,
	chord = 1.0,
): {
	readonly cellCenterX: Float64Array;
	readonly cellCenterZ: Float64Array;
	readonly exactDistance: Float64Array;
} {
	const { nodeX: x, nodeZ: z, cells, cellCount, wallEdges } = topology;
	const cellCenterX = new Float64Array(cellCount);
	const cellCenterZ = new Float64Array(cellCount);
	const exactDistance = new Float64Array(cellCount);

	const segCount = wallEdges.length >> 1;
	const wxA = new Float64Array(segCount);
	const wzA = new Float64Array(segCount);
	const wxB = new Float64Array(segCount);
	const wzB = new Float64Array(segCount);
	for (let s = 0; s < segCount; s++) {
		const a = wallEdges[2 * s];
		const b = wallEdges[2 * s + 1];
		wxA[s] = x[a] * chord;
		wzA[s] = z[a] * chord;
		wxB[s] = x[b] * chord;
		wzB[s] = z[b] * chord;
	}

	for (let c = 0; c < cellCount; c++) {
		const a = cells[4 * c];
		const b = cells[4 * c + 1];
		const cc = cells[4 * c + 2];
		const d = cells[4 * c + 3];
		const ax = x[a] * chord;
		const az = z[a] * chord;
		const bx = x[b] * chord - ax;
		const bz = z[b] * chord - az;
		const qx = x[cc] * chord - ax;
		const qz = z[cc] * chord - az;
		const dx = x[d] * chord - ax;
		const dz = z[d] * chord - az;
		const a1 = 0.5 * (bx * qz - qx * bz);
		const a2 = 0.5 * (qx * dz - dx * qz);
		const denom = 3 * (a1 + a2);
		const cx = Math.abs(denom) > 1e-30 ? ax + (a1 * (bx + qx) + a2 * (qx + dx)) / denom : ax;
		const cz = Math.abs(denom) > 1e-30 ? az + (a1 * (bz + qz) + a2 * (qz + dz)) / denom : az;
		cellCenterX[c] = cx;
		cellCenterZ[c] = cz;

		let minDist = Number.POSITIVE_INFINITY;
		for (let s = 0; s < segCount; s++) {
			const dist = exactPointToSegmentDistance2D(cx, cz, wxA[s], wzA[s], wxB[s], wzB[s]);
			if (dist < minDist) minDist = dist;
		}
		exactDistance[c] = minDist;
	}

	return { cellCenterX, cellCenterZ, exactDistance };
}

/**
 * Audit a native solver wall-distance field against the independent exact
 * wall-surface distance field under the declared sharp-edge error criterion.
 */
export function auditWallDistanceField(
	exactDistance: Float64Array,
	nativeDistance: Float64Array,
	chord = 1.0,
	criterion: WallDistanceCriterion = SHARP_EDGE_WALL_DISTANCE_CRITERION,
): WallDistanceAuditResult {
	const n = exactDistance.length;
	if (n === 0 || nativeDistance.length !== n) {
		throw new Error(
			`Wall-distance length mismatch: exact=${n}, native=${nativeDistance.length}`,
		);
	}
	if (!Number.isFinite(chord) || chord <= 0) {
		throw new Error("chord must be finite and positive");
	}

	const bandMeters = criterion.nearWallBandChord * chord;
	const relErrors = new Float64Array(n);
	let nearWallCellCount = 0;
	let maxGlobalRelativeError = 0;
	let worstCellIndex = 0;
	let maxNearWallRelativeError = 0;
	let worstNearWallCellIndex = -1;
	const reasons: string[] = [];

	for (let i = 0; i < n; i++) {
		const exact = exactDistance[i];
		const native = nativeDistance[i];
		if (!Number.isFinite(exact) || exact <= 0 || !Number.isFinite(native) || native < 0) {
			reasons.push(`non-finite or non-positive wall distance at cell ${i}`);
			relErrors[i] = Number.POSITIVE_INFINITY;
			continue;
		}
		const rel = Math.abs(native - exact) / exact;
		relErrors[i] = rel;
		if (rel > maxGlobalRelativeError) {
			maxGlobalRelativeError = rel;
			worstCellIndex = i;
		}
		if (exact <= bandMeters) {
			nearWallCellCount++;
			if (rel > maxNearWallRelativeError) {
				maxNearWallRelativeError = rel;
				worstNearWallCellIndex = i;
			}
		}
	}

	relErrors.sort();
	const p99Idx = Math.min(n - 1, Math.floor(n * 0.99));
	const globalP99RelativeError = relErrors[p99Idx];

	if (maxNearWallRelativeError > criterion.maxNearWallRelativeError) {
		reasons.push(
			`near-wall (<=${criterion.nearWallBandChord}c) max relative wall-distance error ${(maxNearWallRelativeError * 100).toFixed(4)}% exceeds limit ${(criterion.maxNearWallRelativeError * 100).toFixed(4)}% at cell ${worstNearWallCellIndex}`,
		);
	}
	if (globalP99RelativeError > criterion.maxGlobalP99RelativeError) {
		reasons.push(
			`global p99 relative wall-distance error ${(globalP99RelativeError * 100).toFixed(4)}% exceeds limit ${(criterion.maxGlobalP99RelativeError * 100).toFixed(4)}%`,
		);
	}

	return Object.freeze({
		passed: reasons.length === 0,
		cellCount: n,
		nearWallCellCount,
		maxGlobalRelativeError,
		globalP99RelativeError,
		maxNearWallRelativeError,
		worstCellIndex,
		worstCellExactDistance: exactDistance[worstCellIndex] ?? 0,
		worstCellNativeDistance: nativeDistance[worstCellIndex] ?? 0,
		worstNearWallCellIndex,
		worstNearWallExactDistance:
			worstNearWallCellIndex >= 0 ? exactDistance[worstNearWallCellIndex] : 0,
		worstNearWallNativeDistance:
			worstNearWallCellIndex >= 0 ? nativeDistance[worstNearWallCellIndex] : 0,
		reasons: Object.freeze(reasons),
	});
}
