import { describe, expect, it } from "bun:test";
import { buildFeaGrid } from "../../visualization/scene-grid";

describe("buildFeaGrid", () => {
	const g = buildFeaGrid({ cx: 0, cy: 0, cz: 0, radius: 5 }, 10);

	it("cell size = 2·radius / divisions", () => {
		expect(g.cellSize).toBeCloseTo(1, 6); // 10 / 10
	});

	it("emits (divisions+1)·2 grid segments (6 floats each)", () => {
		expect(g.grid.length).toBe((10 + 1) * 2 * 6);
	});

	it("each axis is one segment from the grid origin", () => {
		expect(g.axisX.length).toBe(6);
		expect(g.axisY.length).toBe(6);
		expect(g.axisZ.length).toBe(6);
		// axes start at the same point (grid origin, a bit below centre)
		const floorY = -5 * 0.25;
		expect([g.axisX[0], g.axisX[1], g.axisX[2]]).toEqual([0, floorY, 0]);
		expect([g.axisY[0], g.axisY[1], g.axisY[2]]).toEqual([0, floorY, 0]);
		// each extends along its own axis by radius/2
		expect(g.axisX[3]).toBeCloseTo(2.5, 6); // +X
		expect(g.axisY[4]).toBeCloseTo(floorY + 2.5, 6); // +Y
		expect(g.axisZ[5]).toBeCloseTo(2.5, 6); // +Z
	});

	it("the grid lies in a single horizontal plane (constant Y)", () => {
		for (let i = 1; i < g.grid.length; i += 3) {
			expect(g.grid[i]).toBeCloseTo(g.grid[1], 6);
		}
	});
});
