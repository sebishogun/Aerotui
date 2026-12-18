import { describe, expect, test } from "bun:test";
import { canonicalizeCfdGeometry } from "../../../integrations/cfd/geometry";
import { generateCGrid } from "../../../integrations/cfd/mesh/cgrid";
import { cgridTopology } from "../../../integrations/cfd/mesh/cgrid-mesh";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";
import {
	auditWallDistanceField,
	computeExactCGridWallDistances,
	exactPointToSegmentDistance2D,
	SHARP_EDGE_WALL_DISTANCE_CRITERION,
} from "../../../integrations/cfd/mesh/wall-distance";

function buildSharpTmrNaca0012(pointsPerSide = 128) {
	const x: number[] = [];
	const y: number[] = [];
	for (let i = 0; i <= pointsPerSide; i++) {
		const beta = (i / pointsPerSide) * Math.PI;
		const xc = 0.5 * (1 + Math.cos(beta));
		const yt =
			0.6 *
			(0.2969 * Math.sqrt(xc) -
				0.126 * xc -
				0.3516 * xc * xc +
				0.2843 * xc ** 3 -
				0.1036 * xc ** 4);
		x.push(xc);
		y.push(i === 0 || i === pointsPerSide ? 0 : yt);
	}
	for (let i = 1; i <= pointsPerSide; i++) {
		const beta = (i / pointsPerSide) * Math.PI;
		const xc = 0.5 * (1 - Math.cos(beta));
		const yt =
			0.6 *
			(0.2969 * Math.sqrt(xc) -
				0.126 * xc -
				0.3516 * xc * xc +
				0.2843 * xc ** 3 -
				0.1036 * xc ** 4);
		x.push(xc);
		y.push(i === pointsPerSide ? 0 : -yt);
	}
	return canonicalizeCfdGeometry({ name: "NACA 0012 TMR", x, y });
}

describe("Sharp-TE Exact Wall-Distance Auditor (#431)", () => {
	test("exactPointToSegmentDistance2D matches 4 analytic distance controls", () => {
		// 1. Perpendicular projection onto interior of horizontal segment [(0,0)-(1,0)]
		expect(exactPointToSegmentDistance2D(0.4, 0.25, 0, 0, 1, 0)).toBeCloseTo(0.25, 12);

		// 2. Sharp trailing-edge endpoint projection (point strictly downstream of x=1)
		// Exact distance is to vertex (1, 0), NOT face centre (0.998, 0)
		const teDist = exactPointToSegmentDistance2D(1.000001, -6.7e-8, 0.996, 0.0005, 1.0, 0.0);
		expect(teDist).toBeCloseTo(Math.hypot(1e-6, -6.7e-8), 12);

		// 3. Diagonal segment perpendicular control
		expect(exactPointToSegmentDistance2D(0, 1, 0, 0, 1, 1)).toBeCloseTo(Math.SQRT1_2, 12);

		// 4. Degenerate zero-length segment (point-to-point)
		expect(exactPointToSegmentDistance2D(3, 4, 0, 0, 0, 0)).toBeCloseTo(5, 12);
	});

	test("passes exact wall-distance field and rejects >100% sharp-TE face-centre overestimate on C-grid", () => {
		const geom = buildSharpTmrNaca0012(128);
		const grid = generateCGrid(geom, CFD_MESH_PARAMETERS.coarse);
		const topo = cgridTopology(grid);
		expect(grid.gapCells).toBe(0); // Sharp closed TE

		const { cellCenterX, cellCenterZ, exactDistance } = computeExactCGridWallDistances(topo, 1.0);
		expect(exactDistance.length).toBe(topo.cellCount);

		// Exact field passes sharp-edge criterion with 0% error
		const exactAudit = auditWallDistanceField(
			exactDistance,
			exactDistance,
			1.0,
			SHARP_EDGE_WALL_DISTANCE_CRITERION,
		);
		expect(exactAudit.passed).toBe(true);
		expect(exactAudit.maxNearWallRelativeError).toBe(0);
		expect(exactAudit.nearWallCellCount).toBeGreaterThan(200);

		// Locate first wake cell immediately downstream of sharp TE (x > 1, |z| < 1e-4)
		let teWakeCell = -1;
		let minTeDist = Number.POSITIVE_INFINITY;
		for (let c = 0; c < topo.cellCount; c++) {
			if (cellCenterX[c] > 1.0 && Math.abs(cellCenterZ[c]) < 1e-3) {
				const d = exactDistance[c];
				if (d < minTeDist) {
					minTeDist = d;
					teWakeCell = c;
				}
			}
		}
		expect(teWakeCell).toBeGreaterThanOrEqual(0);

		// Simulate default 2-layer meshWave face-centre overestimate (+105% at sharp TE wake cell)
		const defectiveNative = new Float64Array(exactDistance);
		defectiveNative[teWakeCell] = exactDistance[teWakeCell] * 2.0511;
		const failedAudit = auditWallDistanceField(
			exactDistance,
			defectiveNative,
			1.0,
			SHARP_EDGE_WALL_DISTANCE_CRITERION,
		);
		expect(failedAudit.passed).toBe(false);
		expect(failedAudit.worstNearWallCellIndex).toBe(teWakeCell);
		expect(failedAudit.maxNearWallRelativeError).toBeCloseTo(1.0511, 3);
		expect(failedAudit.reasons[0]).toContain("near-wall");
	});
});
