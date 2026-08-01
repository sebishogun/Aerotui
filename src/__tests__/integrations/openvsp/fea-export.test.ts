import { describe, expect, test } from "bun:test";
import { feaResultsCsv, feaSummary } from "../../../integrations/openvsp/fea-export";
import { FEA_MATERIALS, type InpModel, type NodeResult, type SolveResult } from "../../../integrations/openvsp/fea-solve";

const model: InpModel = {
	nodes: new Map<number, [number, number, number]>([
		[1, [0, 0, 0]],
		[2, [1, 2, 0]],
	]),
	quads: [],
	bounds: { minY: 0, maxY: 2 },
};
const results = new Map<number, NodeResult>([
	[1, { disp: [0, 0, 0], dispMag: 0, vonMises: 0 }],
	[2, { disp: [0, 0, 0.001], dispMag: 0.001, vonMises: 50e6 }],
]);

describe("feaResultsCsv", () => {
	const csv = feaResultsCsv(model, results);
	test("has a header + one row per node", () => {
		const lines = csv.trim().split("\n");
		expect(lines[0]).toBe("node,x_m,y_m,z_m,ux_mm,uy_mm,uz_mm,disp_mm,vonMises_MPa");
		expect(lines.length).toBe(3); // header + 2 nodes
	});
	test("displacement in mm and stress in MPa", () => {
		const row2 = csv.trim().split("\n")[2].split(",");
		// node 2: uz = 0.001 m → 1.00 mm ; vonMises 50e6 Pa → 50 MPa
		expect(Number(row2[6])).toBeCloseTo(1.0, 3); // uz_mm
		expect(Number(row2[7])).toBeCloseTo(1.0, 3); // disp_mm
		expect(Number(row2[8])).toBeCloseTo(50, 3); // vonMises_MPa
	});
});

describe("feaSummary", () => {
	const solve: SolveResult = {
		success: true,
		nodes: 1000,
		elements: 500,
		maxVonMises: 50e6,
		maxDisp: 0.002,
		material: FEA_MATERIALS[0],
	};
	const s = feaSummary(solve, {
		material: "Aluminum 6061-T6",
		weightKg: 120,
		loadFactor: 2.5,
		loadDistribution: "elliptical",
		designLoadN: 2943,
		parts: [{ type: "rib", relLocation: 0.3 }, { type: "slice", isSkin: true }],
	});
	test("carries mesh size, peak stress/deflection (SI-friendly units) + verdict", () => {
		expect(s.nodes).toBe(1000);
		expect(s.max_vonMises_MPa).toBeCloseTo(50, 6);
		expect(s.max_deflection_mm).toBeCloseTo(2, 6);
		expect(s.safety_factor).toBeCloseTo(FEA_MATERIALS[0].yield / 50e6, 4);
		expect(s.load_distribution).toBe("elliptical");
		expect((s.parts as unknown[]).length).toBe(2);
	});
});
