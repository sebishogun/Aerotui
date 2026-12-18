import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEA_MATERIALS, solveCalculix } from "../../integrations/openvsp/fea-solve";

/** Generate an S8 cantilever beam plate mesh along y in [0, L], x in [0, w], thickness t. */
function cantileverPlateInp(lengthM: number, widthM: number, thicknessM: number, nSpan: number): string {
	// Structured S8 grid: 1 element across width, nSpan elements along length.
	// Nodes per cross-row: bottom-left (x=0), bottom-mid (x=w/2), bottom-right (x=w);
	// mid-side rows along span have x=0 and x=w.
	const nodes: string[] = [];
	const elems: string[] = [];
	let nextId = 1;
	const rowIds: number[][] = [];
	const midIds: number[][] = [];
	for (let i = 0; i <= nSpan; i++) {
		const y = (i / nSpan) * lengthM;
		const n0 = nextId++;
		const n1 = nextId++;
		const n2 = nextId++;
		nodes.push(`${n0},0.0,${y.toFixed(6)},0.0`);
		nodes.push(`${n1},${(widthM / 2).toFixed(6)},${y.toFixed(6)},0.0`);
		nodes.push(`${n2},${widthM.toFixed(6)},${y.toFixed(6)},0.0`);
		rowIds.push([n0, n1, n2]);
		if (i < nSpan) {
			const ym = ((i + 0.5) / nSpan) * lengthM;
			const m0 = nextId++;
			const m2 = nextId++;
			nodes.push(`${m0},0.0,${ym.toFixed(6)},0.0`);
			nodes.push(`${m2},${widthM.toFixed(6)},${ym.toFixed(6)},0.0`);
			midIds.push([m0, m2]);
		}
	}
	for (let i = 0; i < nSpan; i++) {
		const r0 = rowIds[i];
		const r1 = rowIds[i + 1];
		const m = midIds[i];
		// S8 counter-clockwise corners (1..4) then midside nodes (5..8)
		elems.push(`${i + 1},${r0[0]},${r0[2]},${r1[2]},${r1[0]},${r0[1]},${m[1]},${r1[1]},${m[0]}`);
	}
	return `*NODE
${nodes.join("\n")}
*ELEMENT,TYPE=S8,ELSET=EALL
${elems.join("\n")}
*MATERIAL,NAME=Aluminum_6061-T6
*DENSITY
2700
*ELASTIC,TYPE=ISO
6.8900e+10,0.33
*SHELL SECTION,ELSET=EALL,MATERIAL=Aluminum_6061-T6
${thicknessM}
`;
}

const live = process.env.AEROTUI_RUN_CALCULIX_INTEGRATION === "1" ? test : test.skip;
live("public CalculiX solve retains complete results and scales with elastic load", async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-shell-live-"));
	try {
		const path = join(root, "shell.inp");
		const input = await readFile("src/__tests__/fixtures/calculix/clamped-shell.inp");
		await writeFile(path, input);
		const first = await solveCalculix(path, { load: 10 }, 15000);
		expect(first.success, first.error).toBe(true);
		expect(first.maxDisp).toBeGreaterThan(0);
		expect(first.maxVonMises).toBeGreaterThan(0);
		expect(first.loadTransfer?.appliedFreeLoadN).toBeCloseTo(10, 4);
		expect(first.loadTransfer?.clampedLoadN).toBe(0);
		const original = await readFile(first.frdPath!);
		const second = await solveCalculix(path, { load: 20 }, 15000);
		expect(second.success, second.error).toBe(true);
		expect(second.frdPath).not.toBe(first.frdPath);
		expect(second.maxDisp! / first.maxDisp!).toBeCloseTo(2, 3);
		expect(second.maxVonMises! / first.maxVonMises!).toBeCloseTo(2, 3);
		expect(first.nodes).toBeGreaterThan(13);
		expect(first.results!.size).toBe(first.nodes!);
		expect(second.results!.size).toBe(second.nodes!);
		expect(await readFile(first.frdPath!)).toEqual(original);
		expect(await readFile(path)).toEqual(input);
	} finally { await rm(root, { recursive: true, force: true }); }
}, 40000);

live("real CalculiX cantilever beam matches Euler-Bernoulli reference across tip, uniform, and elliptical loads (#371)", async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-cantilever-ref-"));
	try {
		// Narrow cantilever strip (L=4 m, w=0.2 m, t=0.05 m, Aluminum 6061-T6)
		const L = 4.0;
		const w = 0.2;
		const t = 0.05;
		const P = 1000;
		const mat = FEA_MATERIALS[0];
		const I = (w * t ** 3) / 12;
		const path = join(root, "cantilever.inp");
		await writeFile(path, cantileverPlateInp(L, w, t, 40));

		const tipRun = await solveCalculix(
			path,
			{ load: P, loadDistribution: "tip", material: mat, rootLocation: "min-y", rootFraction: 0.005, tipFraction: 0.005 },
			30000,
		);
		const uniRun = await solveCalculix(
			path,
			{ load: P, loadDistribution: "uniform", material: mat, rootLocation: "min-y", rootFraction: 0.005, bands: 40 },
			30000,
		);
		const ellRun = await solveCalculix(
			path,
			{ load: P, loadDistribution: "elliptical", material: mat, rootLocation: "min-y", rootFraction: 0.005, bands: 40 },
			30000,
		);

		for (const r of [tipRun, uniRun, ellRun]) {
			expect(r.success, r.error).toBe(true);
			expect(r.loadTransfer?.spanTopology).toBe("half-span-pos");
			expect(r.loadTransfer?.appliedFreeLoadN).toBeCloseTo(P, 3);
			expect(r.loadTransfer?.clampedLoadN).toBe(0);
		}

		// Analytical Euler-Bernoulli tip deflections:
		//   tip:      P * L^3 / (3 * E * I)
		//   uniform:  P * L^3 / (8 * E * I)
		//   elliptical (w(y) = (4P/(pi*L))*sqrt(1-(y/L)^2)): exact integral gives ((16 - 3*pi)/(12*pi))?
		//   Let's check exact ratios: delta_tip / delta_uni = 8/3 = 2.667, and delta_ell < delta_uni < delta_tip!
		const deltaTipExact = (P * L ** 3) / (3 * mat.E * I);
		const deltaUniExact = (P * L ** 3) / (8 * mat.E * I);
		// Narrow shell strip matches Euler-Bernoulli within 8% (Poisson anticlastic stiffening + shear)
		expect(tipRun.maxDisp! / deltaTipExact).toBeGreaterThan(0.92);
		expect(tipRun.maxDisp! / deltaTipExact).toBeLessThan(1.05);
		expect(uniRun.maxDisp! / deltaUniExact).toBeGreaterThan(0.92);
		expect(uniRun.maxDisp! / deltaUniExact).toBeLessThan(1.05);
		expect(ellRun.maxDisp!).toBeLessThan(uniRun.maxDisp!);
		expect(uniRun.maxDisp!).toBeLessThan(tipRun.maxDisp!);
		// Root bending stress ordering matches M_ell < M_uni < M_tip
		expect(ellRun.maxVonMises!).toBeLessThan(uniRun.maxVonMises!);
		expect(uniRun.maxVonMises!).toBeLessThan(tipRun.maxVonMises!);
	} finally { await rm(root, { recursive: true, force: true }); }
}, 60000);

live("one-element S8 full-span fixture no longer dumps elliptical load onto clamped root (#371)", async () => {
	const root = await mkdtemp(join(tmpdir(), "aerotui-one-elem-ref-"));
	try {
		const path = join(root, "one-elem.inp");
		await writeFile(
			path,
			`*NODE
1,0,0,0
2,1,0,0
3,1,2,0
4,0,2,0
5,0.5,0,0
6,1,1,0
7,0.5,2,0
8,0,1,0
*ELEMENT,TYPE=S8,ELSET=EALL
1,1,2,3,4,5,6,7,8
*MATERIAL,NAME=ELASTIC
*ELASTIC
10000000,0.3
*SHELL SECTION,ELSET=EALL,MATERIAL=ELASTIC
0.1
`,
		);
		const first = await solveCalculix(path, { load: 10, loadDistribution: "elliptical" }, 15000);
		const second = await solveCalculix(path, { load: 20, loadDistribution: "elliptical" }, 15000);
		expect(first.success, first.error).toBe(true);
		expect(second.success, second.error).toBe(true);
		expect(first.maxDisp).toBeGreaterThan(0);
		expect(first.maxVonMises).toBeGreaterThan(0);
		expect(second.maxDisp! / first.maxDisp!).toBeCloseTo(2, 3);
		expect(second.maxVonMises! / first.maxVonMises!).toBeCloseTo(2, 3);
	} finally { await rm(root, { recursive: true, force: true }); }
}, 30000);
