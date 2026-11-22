import { describe, expect, test } from "bun:test";
import { createAirfoil } from "../../../core/airfoil";
import { canonicalizeCfdGeometry } from "../../../integrations/cfd/geometry";
import { generateCGrid, geometricRatio, vinokurDistribution } from "../../../integrations/cfd/mesh/cgrid";
import { cgridQuality, cgridTopology } from "../../../integrations/cfd/mesh/cgrid-mesh";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";
import type { CfdGeometrySnapshot } from "../../../integrations/cfd/types";

const coarse = CFD_MESH_PARAMETERS.coarse;

/** NASA TMR corrected NACA 0012 (sharp trailing edge), cosine spacing. */
const tmrThickness = (x: number) => 0.594689181 * (0.298222773 * Math.sqrt(x) - 0.127125232 * x
	- 0.357907906 * x ** 2 + 0.291984971 * x ** 3 - 0.105174606 * x ** 4);
function tmrNaca0012(): CfdGeometrySnapshot {
	const n = 129, x: number[] = [], y: number[] = [];
	for (let k = 0; k < n; k++) { const s = 0.5 * (1 + Math.cos(Math.PI * k / (n - 1))); x.push(s); y.push(tmrThickness(s)); }
	for (let k = n - 2; k >= 0; k--) { const s = 0.5 * (1 + Math.cos(Math.PI * k / (n - 1))); x.push(s); y.push(-tmrThickness(s)); }
	return canonicalizeCfdGeometry({ name: "NACA 0012 TMR", x, y });
}
function library(name: string): CfdGeometrySnapshot {
	const airfoil = createAirfoil(name);
	return canonicalizeCfdGeometry({ name, x: airfoil.coordinates!.x, y: airfoil.coordinates!.y });
}

describe("structured C-grid generator", () => {
	const cases: [string, () => CfdGeometrySnapshot, number][] = [
		["sharp NACA 0012", tmrNaca0012, 40],
		["blunt NACA 2412", () => library("NACA 2412"), 40],
		["blunt NACA 4412", () => library("NACA 4412"), 40],
		["sparse Clark Y", () => library("clark-y"), 40],
		["sharp, strongly cambered S1223", () => library("s1223"), 65],
	];
	for (const [label, geometry, nonOrthLimit] of cases) {
		test(`${label}: valid cells, bounded non-orthogonality and smooth sizes`, () => {
			const grid = generateCGrid(geometry(), coarse);
			const quality = cgridQuality(cgridTopology(grid));
			expect(quality.minimumArea).toBeGreaterThan(0);
			expect(quality.maximumNonOrthogonality).toBeLessThan(nonOrthLimit);
			// The Gmsh mesh this replaces had 321x and 1127x jumps behind the TE (#432).
			expect(quality.maximumAdjacentAreaRatio).toBeLessThan(2);
			expect(quality.cellCount).toBe((grid.ni - 1) * (grid.nj - 1) + grid.wakeCells * grid.gapCells);
		});
	}

	test("first wall cell is exactly the requested height and wall-normal away from the TE", () => {
		const grid = generateCGrid(tmrNaca0012(), coarse);
		const { ni, x, z, bodyStart, bodyEnd } = grid;
		for (let i = bodyStart; i <= bodyEnd; i++) {
			const h = Math.hypot(x[ni + i] - x[i], z[ni + i] - z[i]);
			expect(Math.abs(h / coarse.firstCellHeight - 1)).toBeLessThan(1e-6);
			if (x[i] > 0.7 || i === bodyStart || i === bodyEnd) continue;
			const tx = x[i + 1] - x[i - 1], tz = z[i + 1] - z[i - 1];
			const cos = Math.abs(tx * (x[ni + i] - x[i]) + tz * (z[ni + i] - z[i])) / (Math.hypot(tx, tz) * h);
			expect(Math.asin(Math.min(1, cos)) * 180 / Math.PI).toBeLessThan(1);
		}
	});

	test("wake lines are vertical, so far-wake cells are exact rectangles", () => {
		const grid = generateCGrid(library("NACA 2412"), coarse);
		const { ni, nj, x, bodyStart, bodyEnd } = grid;
		for (const i of [0, 1, bodyStart - 1, bodyEnd + 1, ni - 1]) {
			for (let j = 1; j < nj; j++) expect(Math.abs(x[j * ni + i] - x[i])).toBeLessThan(1e-12);
		}
	});

	test("a blunt trailing edge gets a gap block graded to the wall spacing; a sharp one merges the cut", () => {
		const blunt = generateCGrid(library("NACA 2412"), coarse);
		expect(blunt.gapCells).toBeGreaterThan(0);
		const G = blunt.gapCells;
		for (const k of [0, blunt.wakeCells]) {
			const bottom = Math.abs(blunt.gapZ[k * (G + 1) + 1] - blunt.gapZ[k * (G + 1)]);
			const top = Math.abs(blunt.gapZ[k * (G + 1) + G] - blunt.gapZ[k * (G + 1) + G - 1]);
			// Vinokur end spacing is approximate; within 25% of the C-grid cell across the wake line.
			for (const edge of [bottom, top]) {
				expect(edge / coarse.firstCellHeight).toBeGreaterThan(0.8);
				expect(edge / coarse.firstCellHeight).toBeLessThan(1.25);
			}
		}
		const sharp = generateCGrid(tmrNaca0012(), coarse);
		expect(sharp.gapCells).toBe(0);
		expect(cgridQuality(cgridTopology(sharp)).boundaryEdges)
			.toBe(2 * coarse.surfaceCellsPerSide + (sharp.ni - 1) + 2 * (sharp.nj - 1));
	});

	test("closes a trailing-edge gap the wall spacing cannot resolve", () => {
		const n = 65, x: number[] = [], y: number[] = [];
		for (let k = 0; k < n; k++) { const s = 0.5 * (1 + Math.cos(Math.PI * k / (n - 1))); x.push(s); y.push(tmrThickness(s) + 1e-7 * s); }
		for (let k = n - 1; k >= 0; k--) { const s = 0.5 * (1 + Math.cos(Math.PI * k / (n - 1))); x.push(s); y.push(-tmrThickness(s) - 1e-7 * s); }
		const grid = generateCGrid(canonicalizeCfdGeometry({ name: "tiny gap", x, y }), coarse);
		expect(grid.gapCells).toBe(0);
		expect(grid.trailingEdgeClosure).toBeGreaterThan(0);
		expect(grid.trailingEdgeClosure).toBeLessThan(2e-7);
	});

	test("surface nodes stay on the input shape", () => {
		const grid = generateCGrid(tmrNaca0012(), coarse);
		for (let i = grid.bodyStart; i <= grid.bodyEnd; i++) {
			const xi = grid.x[i];
			if (xi < 1e-4) continue;
			expect(Math.abs(Math.abs(grid.z[i]) - tmrThickness(xi))).toBeLessThan(2e-5);
		}
	});

	test("is deterministic", () => {
		const a = generateCGrid(library("NACA 4412"), coarse), b = generateCGrid(library("NACA 4412"), coarse);
		expect(Buffer.from(a.x.buffer).equals(Buffer.from(b.x.buffer))).toBe(true);
		expect(Buffer.from(a.z.buffer).equals(Buffer.from(b.z.buffer))).toBe(true);
	});

	test("distributions hit their end spacings and totals", () => {
		const out = new Float64Array(65);
		vinokurDistribution(64, 0.002, 0.004, out);
		expect(out[0]).toBe(0);
		expect(out[64]).toBe(1);
		expect(Math.abs(out[1] / 0.002 - 1)).toBeLessThan(0.1);
		expect(Math.abs((1 - out[63]) / 0.004 - 1)).toBeLessThan(0.1);
		for (let k = 1; k <= 64; k++) expect(out[k]).toBeGreaterThan(out[k - 1]);
		const r = geometricRatio(1e-6, 64, 10.5);
		expect(1e-6 * (r ** 64 - 1) / (r - 1)).toBeCloseTo(10.5, 6);
	});
});
