/**
 * Unstructured view of a structured C-grid: merged nodes, quadrilateral
 * cells and boundary edges, plus measured 2D quality and the MSH 2.2 writer.
 *
 * Struct-of-arrays throughout: node coordinates in two Float64Arrays, cells as
 * four Int32 node ids each, boundary edges as two ids each.
 */
import type { CGrid } from "./cgrid";

export interface CGridTopology {
	readonly nodeCount: number;
	readonly nodeX: Float64Array;
	readonly nodeZ: Float64Array;
	readonly cellCount: number;
	/** 4 node ids per cell, counter-clockwise in the x-z plane. */
	readonly cells: Int32Array;
	/** 2 node ids per wall edge (airfoil surface and blunt base). */
	readonly wallEdges: Int32Array;
	/** 2 node ids per farfield edge (outer boundary and both outflow ends). */
	readonly farfieldEdges: Int32Array;
}

export function cgridTopology(grid: CGrid): CGridTopology {
	const { ni, nj, x, z, bodyStart, bodyEnd, gapCells: G, wakeCells: W } = grid;
	const id = new Int32Array(ni * nj).fill(-1);
	let count = 0;
	// Sharp trailing edge: the lower wake-cut row (and the lower TE node) is
	// the same physical line as the upper one; give both one set of ids.
	const mergeCut = G === 0;
	for (let j = 0; j < nj; j++) {
		for (let i = 0; i < ni; i++) {
			if (mergeCut && j === 0 && i <= bodyStart) continue;
			id[j * ni + i] = count++;
		}
	}
	if (mergeCut) for (let i = 0; i <= bodyStart; i++) id[i] = id[ni - 1 - i];
	const gapId = new Int32Array(G > 0 ? (W + 1) * (G + 1) : 0);
	if (G > 0) {
		for (let k = 0; k <= W; k++) {
			for (let m = 0; m <= G; m++) {
				const g = k * (G + 1) + m;
				if (m === 0) gapId[g] = id[bodyStart - k];
				else if (m === G) gapId[g] = id[bodyEnd + k];
				else gapId[g] = count++;
			}
		}
	}
	const nodeX = new Float64Array(count), nodeZ = new Float64Array(count);
	for (let n = 0; n < ni * nj; n++) {
		const k = id[n];
		nodeX[k] = x[n];
		nodeZ[k] = z[n];
	}
	for (let g = 0; g < gapId.length; g++) {
		nodeX[gapId[g]] = grid.gapX[g];
		nodeZ[gapId[g]] = grid.gapZ[g];
	}

	const cellCount = (ni - 1) * (nj - 1) + W * G;
	const cells = new Int32Array(cellCount * 4);
	let c = 0;
	const push = (a: number, b: number, cc: number, d: number) => {
		const area = signedArea(nodeX, nodeZ, a, b, cc, d);
		if (area > 0) { cells[c++] = a; cells[c++] = b; cells[c++] = cc; cells[c++] = d; }
		else { cells[c++] = a; cells[c++] = d; cells[c++] = cc; cells[c++] = b; }
	};
	for (let j = 0; j < nj - 1; j++) {
		for (let i = 0; i < ni - 1; i++) {
			push(id[j * ni + i], id[j * ni + i + 1], id[(j + 1) * ni + i + 1], id[(j + 1) * ni + i]);
		}
	}
	for (let k = 0; k < W; k++) {
		for (let m = 0; m < G; m++) {
			const a = k * (G + 1) + m;
			push(gapId[a], gapId[a + G + 1], gapId[a + G + 2], gapId[a + 1]);
		}
	}

	const wallEdges = new Int32Array(2 * (bodyEnd - bodyStart + G));
	let w = 0;
	for (let i = bodyStart; i < bodyEnd; i++) { wallEdges[w++] = id[i]; wallEdges[w++] = id[i + 1]; }
	for (let m = 0; m < G; m++) { wallEdges[w++] = gapId[m]; wallEdges[w++] = gapId[m + 1]; }

	const farfieldEdges = new Int32Array(2 * ((ni - 1) + 2 * (nj - 1) + G));
	let f = 0;
	const top = (nj - 1) * ni;
	for (let i = 0; i < ni - 1; i++) { farfieldEdges[f++] = id[top + i]; farfieldEdges[f++] = id[top + i + 1]; }
	for (let j = 0; j < nj - 1; j++) {
		farfieldEdges[f++] = id[j * ni]; farfieldEdges[f++] = id[(j + 1) * ni];
		farfieldEdges[f++] = id[j * ni + ni - 1]; farfieldEdges[f++] = id[(j + 1) * ni + ni - 1];
	}
	for (let m = 0; m < G; m++) {
		farfieldEdges[f++] = gapId[W * (G + 1) + m]; farfieldEdges[f++] = gapId[W * (G + 1) + m + 1];
	}
	return Object.freeze({ nodeCount: count, nodeX, nodeZ, cellCount, cells, wallEdges, farfieldEdges });
}

function signedArea(x: Float64Array, z: Float64Array, a: number, b: number, c: number, d: number): number {
	return 0.5 * ((x[a] * z[b] - x[b] * z[a]) + (x[b] * z[c] - x[c] * z[b])
		+ (x[c] * z[d] - x[d] * z[c]) + (x[d] * z[a] - x[a] * z[d]));
}

export interface CGridQuality {
	readonly cellCount: number;
	readonly minimumArea: number;
	/** Largest angle between a shared edge's normal and the line joining the two cell centres, degrees. */
	readonly maximumNonOrthogonality: number;
	/** Largest ratio between the areas of two cells sharing an edge. */
	readonly maximumAdjacentAreaRatio: number;
	/** Edges shared by exactly two cells, and edges on exactly one cell. */
	readonly interiorEdges: number;
	readonly boundaryEdges: number;
	/** Midpoints of the edges with the worst non-orthogonality and area ratio. */
	readonly worstNonOrthogonalityAt: readonly [number, number];
	readonly worstAreaRatioAt: readonly [number, number];
}

/** Measure the 2D cell quality that the solver's face metrics derive from. */
export function cgridQuality(topology: CGridTopology): CGridQuality {
	const { nodeX: x, nodeZ: z, cells, cellCount, nodeCount } = topology;
	const area = new Float64Array(cellCount), cx = new Float64Array(cellCount), cz = new Float64Array(cellCount);
	let minimumArea = Number.POSITIVE_INFINITY;
	for (let c = 0; c < cellCount; c++) {
		const a = cells[4 * c], b = cells[4 * c + 1], cc = cells[4 * c + 2], d = cells[4 * c + 3];
		const A = signedArea(x, z, a, b, cc, d);
		area[c] = A;
		if (A < minimumArea) minimumArea = A;
		// Area centroid (as OpenFOAM uses), relative to corner a for precision:
		// a vertex average misplaces thin trapezoids along their long side.
		const bx = x[b] - x[a], bz = z[b] - z[a], qx = x[cc] - x[a], qz = z[cc] - z[a];
		const dx = x[d] - x[a], dz = z[d] - z[a];
		const a1 = 0.5 * (bx * qz - qx * bz), a2 = 0.5 * (qx * dz - dx * qz);
		cx[c] = x[a] + (a1 * (bx + qx) + a2 * (qx + dx)) / (3 * (a1 + a2));
		cz[c] = z[a] + (a1 * (bz + qz) + a2 * (qz + dz)) / (3 * (a1 + a2));
	}
	// edge → first owning cell; a second visit makes it interior
	const owner = new Map<number, number>();
	let maxNonOrth = 0, maxRatio = 1, interior = 0;
	let nonOrthX = 0, nonOrthZ = 0, ratioX = 0, ratioZ = 0;
	for (let c = 0; c < cellCount; c++) {
		for (let e = 0; e < 4; e++) {
			const p = cells[4 * c + e], q = cells[4 * c + ((e + 1) & 3)];
			const key = p < q ? p * nodeCount + q : q * nodeCount + p;
			const other = owner.get(key);
			if (other === undefined) { owner.set(key, c); continue; }
			owner.delete(key);
			interior++;
			const ex = x[q] - x[p], ez = z[q] - z[p];
			const dx = cx[c] - cx[other], dz = cz[c] - cz[other];
			const cos = Math.abs(ez * dx - ex * dz) / (Math.hypot(ex, ez) * Math.hypot(dx, dz));
			const angle = Math.acos(Math.min(1, cos)) * 180 / Math.PI;
			if (angle > maxNonOrth) {
				maxNonOrth = angle;
				nonOrthX = 0.5 * (x[p] + x[q]); nonOrthZ = 0.5 * (z[p] + z[q]);
			}
			const ratio = area[c] > area[other] ? area[c] / area[other] : area[other] / area[c];
			if (ratio > maxRatio) {
				maxRatio = ratio;
				ratioX = 0.5 * (x[p] + x[q]); ratioZ = 0.5 * (z[p] + z[q]);
			}
		}
	}
	return Object.freeze({
		cellCount, minimumArea, maximumNonOrthogonality: maxNonOrth, maximumAdjacentAreaRatio: maxRatio,
		interiorEdges: interior, boundaryEdges: owner.size,
		worstNonOrthogonalityAt: [nonOrthX, nonOrthZ] as const, worstAreaRatioAt: [ratioX, ratioZ] as const,
	});
}

/**
 * One-cell-thick hexahedral mesh in Gmsh MSH 2.2 ASCII with AeroTUI's physical
 * markers (farfield, airfoil-wall, front, back; volume fluid). Coordinates are
 * scaled by `chord`; the two node planes sit at y = 0 and y = span.
 */
export function writeCGridMsh(topology: CGridTopology, chord: number, span: number): string {
	const { nodeCount: N, nodeX, nodeZ, cellCount: C, cells, wallEdges, farfieldEdges } = topology;
	const out: string[] = [];
	let chunk = "";
	const line = (s: string) => {
		chunk += s;
		chunk += "\n";
		if (chunk.length > 1 << 20) { out.push(chunk); chunk = ""; }
	};
	line("$MeshFormat");
	line("2.2 0 8");
	line("$EndMeshFormat");
	line("$PhysicalNames");
	line("5");
	line('2 1 "farfield"');
	line('2 2 "airfoil-wall"');
	line('2 3 "front"');
	line('2 4 "back"');
	line('3 5 "fluid"');
	line("$EndPhysicalNames");
	line("$Nodes");
	line(String(2 * N));
	for (let n = 0; n < N; n++) line(`${n + 1} ${nodeX[n] * chord} 0 ${nodeZ[n] * chord}`);
	for (let n = 0; n < N; n++) line(`${N + n + 1} ${nodeX[n] * chord} ${span} ${nodeZ[n] * chord}`);
	line("$EndNodes");
	const wallCount = wallEdges.length >> 1, farCount = farfieldEdges.length >> 1;
	line("$Elements");
	line(String(farCount + wallCount + 3 * C));
	let e = 0;
	for (let k = 0; k < farCount; k++) {
		const a = farfieldEdges[2 * k] + 1, b = farfieldEdges[2 * k + 1] + 1;
		line(`${++e} 3 2 1 1 ${a} ${b} ${b + N} ${a + N}`);
	}
	for (let k = 0; k < wallCount; k++) {
		const a = wallEdges[2 * k] + 1, b = wallEdges[2 * k + 1] + 1;
		line(`${++e} 3 2 2 2 ${a} ${b} ${b + N} ${a + N}`);
	}
	for (let c = 0; c < C; c++) {
		const a = cells[4 * c] + 1, b = cells[4 * c + 1] + 1, cc = cells[4 * c + 2] + 1, d = cells[4 * c + 3] + 1;
		line(`${++e} 3 2 3 3 ${a} ${b} ${cc} ${d}`);
	}
	for (let c = 0; c < C; c++) {
		const a = cells[4 * c] + 1, b = cells[4 * c + 1] + 1, cc = cells[4 * c + 2] + 1, d = cells[4 * c + 3] + 1;
		line(`${++e} 3 2 4 4 ${a + N} ${b + N} ${cc + N} ${d + N}`);
	}
	// Counter-clockwise in x-z means (b - a) x (d - a) points to -y, so the
	// face listed first must be the y = span plane for a positive hexahedron.
	for (let c = 0; c < C; c++) {
		const a = cells[4 * c] + 1, b = cells[4 * c + 1] + 1, cc = cells[4 * c + 2] + 1, d = cells[4 * c + 3] + 1;
		line(`${++e} 5 2 5 5 ${a + N} ${b + N} ${cc + N} ${d + N} ${a} ${b} ${cc} ${d}`);
	}
	line("$EndElements");
	out.push(chunk);
	return out.join("");
}
