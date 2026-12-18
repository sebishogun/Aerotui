/**
 * CalculiX FEA solve — pure-logic unit tests (no ccx / OpenVSP needed).
 * Covers the .inp + .frd parsers, the cantilever deck builder, the von Mises
 * computation, and the result→mesh transform.
 */

import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	applyMaterial,
	buildResultMesh,
	buildSolveDeck,
	designLoadN,
	distributeSpanLoad,
	FEA_MATERIALS,
	type InpModel,
	parseFrd,
	parseFrdMesh,
	parseInp,
	planSolveDeck,
	safetyFactor,
	selectRootConstraints,
	validateLoadTransfer,
} from "../../../integrations/openvsp/fea-solve";

/** A model with nodes spread evenly along the span (Y: 0..10, mid=5). */
function spanModel(n = 41): InpModel {
	const nodes = new Map<number, [number, number, number]>();
	for (let i = 0; i < n; i++) nodes.set(i + 1, [0, (i / (n - 1)) * 10, 0]);
	return { nodes, quads: [], bounds: { minY: 0, maxY: 10 } };
}
const bandTotal = (b: { nodeIds: number[]; forcePerNode: number }) =>
	b.nodeIds.length * b.forcePerNode;

// --- helpers to build column-exact CalculiX FRD records ----------------------
const pad10 = (n: number): string => String(n).padStart(10);
/** 12-wide field: a space + an 11-char scientific number. */
const e12 = (v: number): string => ` ${v.toExponential(5).padStart(11)}`;
const frdRec = (id: number, vals: number[]): string =>
	` -1${pad10(id)}${vals.map(e12).join("")}`;

const INP = `** Calculix structure data file generated from OpenVSP
** Main
*NODE, NSET=N1
1,0.0,0.0,0.0
2,1.0,0.0,0.0
3,1.0,2.0,0.0
4,0.0,2.0,0.0
5,0.5,0.0,0.0
6,1.0,1.0,0.0
7,0.5,2.0,0.0
8,0.0,1.0,0.0
*ELEMENT, TYPE=S8, ELSET=E1
1,1,2,3,4,5,6,7,8
*MATERIAL, NAME=Aluminum_6061-T6
*ELASTIC
6.89E+10,0.33
`;

(process.platform === "win32" ? test.skip : test)("solve selects CalculiX from the current PATH when standard locations are absent", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-ccx-selection-"));
	try {
		await writeFile(join(directory, "mesh.inp"), INP);
		await writeFile(join(directory, "ccx"), "#!/bin/sh\nprintf selected > \"$0.marker\"\n", { mode: 0o700 });
		// Isolate module mocks in a child. Emulate a host without the two optional
		// system installations while keeping the real asynchronous PATH lookup
		// and solver invocation. Change PATH after Bun starts to catch Bun.which's
		// startup-environment behavior.
		const script = `
import { mock } from "bun:test";
const fs = await import("node:fs");
const asyncFs = await import("node:fs/promises");
const originalExists = fs.existsSync;
const originalStat = asyncFs.stat;
const standard = path => ["/usr/bin/ccx", "/usr/local/bin/ccx"].includes(String(path));
mock.module("node:fs", () => ({ ...fs, existsSync: path => !standard(path) && originalExists(path) }));
mock.module("node:fs/promises", () => ({ ...asyncFs, stat: async (...args) => {
  if (standard(args[0])) throw Object.assign(new Error("absent fixture installation"), { code: "ENOENT" });
  return originalStat(...args);
} }));
process.env.PATH = ${JSON.stringify(directory)} + ":" + process.env.PATH;
const { solveCalculix } = await import(${JSON.stringify(resolve("src/integrations/openvsp/fea-solve.ts"))});
const result = await solveCalculix(${JSON.stringify(join(directory, "mesh.inp"))}, {}, 2000);
if (result.success) throw new Error("fixture has no numerical results");
`;
		const child = Bun.spawn([process.execPath, "-e", script], { stdout: "ignore", stderr: "pipe", timeout: 3000 });
		const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(await readFile(join(directory, "ccx.marker"), "utf8")).toBe("selected");
	} finally { await rm(directory, { recursive: true, force: true }); }
});

describe("parseInp", () => {
	const m = parseInp(INP);
	test("reads every node with coordinates", () => {
		expect(m.nodes.size).toBe(8);
		expect(m.nodes.get(3)).toEqual([1, 2, 0]);
	});
	test("takes the first four nodes of an S8 element as the shell quad", () => {
		expect(m.quads).toEqual([[1, 2, 3, 4]]);
	});
	test("tracks the spanwise (y) bounds", () => {
		expect(m.bounds).toEqual({ minY: 0, maxY: 2 });
	});
	test("ignores comment lines", () => {
		expect([...m.nodes.keys()]).not.toContain(Number.NaN);
	});
});

describe("applyMaterial", () => {
	const INP_MAT = `*MATERIAL, NAME=Aluminum_6061-T6
*DENSITY
5.26338
*ELASTIC, TYPE=ISO
1.4256e+09, 0.33
*EXPANSION, TYPE=ISO
1.3e-05
`;
	test("overrides the density and elastic data lines with SI values", () => {
		const mat = FEA_MATERIALS[1];
		const out = applyMaterial(INP_MAT, mat);
		expect(out).toContain(`${mat.rho}`);
		expect(out).toContain(`${mat.nu}`);
		expect(out).not.toContain("1.4256e+09");
		expect(out).not.toContain("5.26338");
		// expansion line is untouched
		expect(out).toContain("1.3e-05");
	});

	test("library materials have physically plausible properties", () => {
		for (const m of FEA_MATERIALS) {
			// E spans wood (balsa ≈3 GPa) to steel (≈205 GPa).
			expect(m.E).toBeGreaterThan(1e9);
			expect(m.E).toBeLessThan(3e11);
			expect(m.nu).toBeGreaterThan(0);
			expect(m.nu).toBeLessThan(0.5);
			expect(m.rho).toBeGreaterThan(0);
			expect(m.yield).toBeGreaterThan(0);
		}
	});

	test("material names are unique", () => {
		const names = FEA_MATERIALS.map((m) => m.name);
		expect(new Set(names).size).toBe(names.length);
	});
});

describe("designLoadN (aero-structural sizing)", () => {
	test("is n · W from weight in Newtons", () => {
		expect(designLoadN({ weightN: 1000, loadFactor: 3 })).toBeCloseTo(3000, 6);
	});
	test("converts kg to Newtons (×g) before applying n", () => {
		expect(designLoadN({ weightKg: 100, loadFactor: 2 })).toBeCloseTo(100 * 9.81 * 2, 4);
	});
	test("defaults to a 2.5 g limit load factor", () => {
		expect(designLoadN({ weightN: 1000 })).toBeCloseTo(2500, 6);
	});
});

describe("safetyFactor", () => {
	test("is yield / max von Mises", () => {
		const r = { success: true, maxVonMises: 100e6, material: FEA_MATERIALS[0] };
		expect(safetyFactor(r)).toBeCloseTo(FEA_MATERIALS[0].yield / 100e6, 6);
	});
	test("is null without a material or stress", () => {
		expect(safetyFactor({ success: true, maxVonMises: 100e6 })).toBeNull();
		expect(safetyFactor({ success: true, material: FEA_MATERIALS[0], maxVonMises: 0 })).toBeNull();
	});
});

describe("buildSolveDeck", () => {
	const m = parseInp(INP);
	const deck = buildSolveDeck(INP, m, { load: 1000 });
	test("appends a static step with root constraint + tip load + output", () => {
		expect(deck).toContain("*STEP");
		expect(deck).toContain("*STATIC");
		expect(deck).toContain("*BOUNDARY");
		expect(deck).toContain("AT_ROOT,1,6");
		expect(deck).toContain("*CLOAD");
		expect(deck).toContain("*NODE FILE");
		expect(deck).toContain("*EL FILE");
		expect(deck).toContain("*END STEP");
	});
	test("preserves the original mesh content", () => {
		expect(deck).toContain("*ELEMENT, TYPE=S8");
		expect(deck).toContain("Aluminum_6061-T6");
	});
	test("clamps the centreline (y≈1), not a tip", () => {
		// nodes 6 and 8 sit at y=1 (mid-span) → the root set.
		const rootBlock = deck.split("*NSET,NSET=AT_ROOT")[1].split("*NSET")[0];
		expect(rootBlock).toMatch(/\b6\b/);
		expect(rootBlock).toMatch(/\b8\b/);
	});
});

describe("distributeSpanLoad", () => {
	const model = spanModel();
	const sum = (bands: { nodeIds: number[]; forcePerNode: number }[]) =>
		bands.reduce((a, b) => a + bandTotal(b), 0);

	test("every distribution's forces sum to the total load", () => {
		for (const d of ["elliptical", "uniform", "tip"] as const) {
			expect(sum(distributeSpanLoad(model, 1000, d))).toBeCloseTo(1000, 3);
		}
	});

	test("elliptical peaks at mid-span and vanishes toward the tip", () => {
		const bands = distributeSpanLoad(model, 1000, "elliptical", { bands: 10 });
		// bands are ordered root→tip; the innermost carries more than the outermost.
		const inner = bandTotal(bands[Math.floor(bands.length / 2)]);
		const outer = bandTotal(bands[bands.length - 1]);
		expect(inner).toBeGreaterThan(outer);
	});

	test("uniform gives each span band a share ∝ its node count", () => {
		const bands = distributeSpanLoad(model, 1000, "uniform", { bands: 8 });
		// equal node counts per band ⇒ near-equal band totals.
		const totals = bands.map(bandTotal);
		const spread = Math.max(...totals) - Math.min(...totals);
		expect(spread).toBeLessThan(1000 * 0.25);
	});

	test('"tip" loads only the wingtip nodes', () => {
		const bands = distributeSpanLoad(model, 1000, "tip", { tipFraction: 0.1 });
		expect(bands.length).toBe(1);
		for (const id of bands[0].nodeIds) {
			const y = model.nodes.get(id)![1];
			expect(Math.abs(y - 5)).toBeGreaterThanOrEqual(5 - 0.1 * 10 - 1e-9);
		}
	});

	test("zero load ⇒ no bands", () => {
		expect(distributeSpanLoad(model, 0, "elliptical")).toEqual([]);
	});
});

describe("buildSolveDeck — distributed load", () => {
	const m = spanModel();
	test("emits spanwise LIFT bands + a CLOAD (not a single AT_TIP)", () => {
		const deck = buildSolveDeck("*NODE\n", m, { load: 1000, loadDistribution: "elliptical" });
		expect(deck).toContain("*NSET,NSET=LIFT0");
		expect(deck).toMatch(/\*CLOAD\nLIFT0,3,/);
		expect(deck).not.toContain("AT_TIP");
	});
});

describe("structural load transfer & geometry-aware root constraints (#371)", () => {
	/** Build a 3D tapered wing surface mesh (upper + lower skin points along span). */
	function taperedWingModel(opts: {
		minY: number;
		maxY: number;
		stations: number;
		chordAt: (y: number) => number;
		thickAt: (y: number) => number;
		ribClusterAtY?: number[];
		ribExtraNodes?: number;
	}): InpModel {
		const nodes = new Map<number, [number, number, number]>();
		let id = 1;
		const addStation = (y: number, chordSamples = 4): void => {
			const c = opts.chordAt(y);
			const t = opts.thickAt(y);
			for (let k = 0; k < chordSamples; k++) {
				const x = (k / (chordSamples - 1)) * c;
				nodes.set(id++, [x, y, t / 2]);
				nodes.set(id++, [x, y, -t / 2]);
			}
		};
		for (let i = 0; i < opts.stations; i++) {
			const y = opts.minY + (i / (opts.stations - 1)) * (opts.maxY - opts.minY);
			addStation(y, 4);
		}
		if (opts.ribClusterAtY) {
			for (const y of opts.ribClusterAtY) {
				addStation(y, opts.ribExtraNodes ?? 40);
			}
		}
		return { nodes, quads: [], bounds: { minY: opts.minY, maxY: opts.maxY } };
	}

	test("reproduces all-load-on-constraints failure and explicitly rejects zero free-DOF load", () => {
		const m = parseInp(INP);
		const root = selectRootConstraints(m);
		// Reproducing the historical #371 failure where 100% of elliptical weights landed on AT_ROOT (nodes 6 & 8).
		const allOnRoot = [{ nodeIds: [...root.rootNodeIds], forcePerNode: 500 }];
		expect(() => validateLoadTransfer(m, root, allOnRoot, 1000, "elliptical")).toThrow(
			/zero load on free degrees of freedom/i,
		);
		// Under the fixed planner, even the one-element S8 fixture transfers 100% of load onto free nodes.
		const planned = planSolveDeck(INP, m, { load: 1000, loadDistribution: "elliptical" });
		expect(planned.loadTransfer.appliedFreeLoadN).toBeCloseTo(1000, 6);
		expect(planned.loadTransfer.clampedLoadN).toBe(0);
		expect(planned.loadTransfer.loadedFreeNodeCount).toBe(6);
	});

	test("refuses to silently clamp an arbitrary node #1 when the root band is empty", () => {
		// Two isolated tips at y=0 and y=10 with zero nodes near the centreline (y=5).
		const sparse: InpModel = {
			nodes: new Map<number, [number, number, number]>([
				[1, [0, 0, 0]],
				[2, [1, 0, 0]],
				[3, [0, 10, 0]],
				[4, [1, 10, 0]],
			]),
			quads: [[1, 2, 4, 3]],
			bounds: { minY: 0, maxY: 10 },
		};
		expect(() => selectRootConstraints(sparse, { rootLocation: "center", rootFraction: 0.03 })).toThrow(
			/refusing to substitute an arbitrary fixed node/i,
		);
	});

	test("refuses zero-span or fully-clamped meshes before invoking CalculiX", () => {
		const flat: InpModel = {
			nodes: new Map<number, [number, number, number]>([
				[1, [0, 2, 0]],
				[2, [1, 2, 0]],
			]),
			quads: [],
			bounds: { minY: 2, maxY: 2 },
		};
		expect(() => selectRootConstraints(flat)).toThrow(/zero span/i);
		const m = parseInp(INP);
		expect(() => selectRootConstraints(m, { rootFraction: 0.5 })).toThrow(/no free degrees of freedom/i);
	});

	test("detects full-span symmetric wing and tapered right/left half-span wings automatically", () => {
		const fullSpan = taperedWingModel({
			minY: -4,
			maxY: 4,
			stations: 41,
			chordAt: (y) => 1.2 - 0.1 * Math.abs(y),
			thickAt: (y) => 0.14 - 0.01 * Math.abs(y),
		});
		const fullRoot = selectRootConstraints(fullSpan);
		expect(fullRoot.topology).toBe("full-span");
		expect(fullRoot.rootLocation).toBe("center");
		expect(fullRoot.rootY).toBeCloseTo(0, 6);
		expect(fullRoot.semiSpan).toBeCloseTo(4, 6);

		const rightHalf = taperedWingModel({
			minY: 0,
			maxY: 4,
			stations: 41,
			chordAt: (y) => 1.2 - 0.1 * y,
			thickAt: (y) => 0.14 - 0.01 * y,
		});
		const rightRoot = selectRootConstraints(rightHalf);
		expect(rightRoot.topology).toBe("half-span-pos");
		expect(rightRoot.rootLocation).toBe("min-y");
		expect(rightRoot.rootY).toBeCloseTo(0, 6);
		expect(rightRoot.semiSpan).toBeCloseTo(4, 6);

		const leftHalf = taperedWingModel({
			minY: -4,
			maxY: 0,
			stations: 41,
			chordAt: (y) => 1.2 - 0.1 * Math.abs(y),
			thickAt: (y) => 0.14 - 0.01 * Math.abs(y),
		});
		const leftRoot = selectRootConstraints(leftHalf);
		expect(leftRoot.topology).toBe("half-span-neg");
		expect(leftRoot.rootLocation).toBe("max-y");
		expect(leftRoot.rootY).toBeCloseTo(0, 6);
		expect(leftRoot.semiSpan).toBeCloseTo(4, 6);
	});

	test("load transfer and root bending moment are invariant to local rib node clustering", () => {
		const uniformMesh = taperedWingModel({
			minY: -4,
			maxY: 4,
			stations: 81,
			chordAt: (y) => 1.2 - 0.1 * Math.abs(y),
			thickAt: (y) => 0.14 - 0.01 * Math.abs(y),
		});
		const ribClusteredMesh = taperedWingModel({
			minY: -4,
			maxY: 4,
			stations: 81,
			chordAt: (y) => 1.2 - 0.1 * Math.abs(y),
			thickAt: (y) => 0.14 - 0.01 * Math.abs(y),
			// Add 10x extra nodes at inner rib stations — must NOT distort aerodynamic lift!
			ribClusterAtY: [-3, -2, -1, 1, 2, 3],
			ribExtraNodes: 40,
		});

		for (const dist of ["elliptical", "uniform"] as const) {
			const planA = planSolveDeck("*NODE\n", uniformMesh, {
				load: 2400,
				loadDistribution: dist,
				material: FEA_MATERIALS[0],
				rootFraction: 0.015,
			});
			const planB = planSolveDeck("*NODE\n", ribClusteredMesh, {
				load: 2400,
				loadDistribution: dist,
				material: FEA_MATERIALS[0],
				rootFraction: 0.015,
			});

			expect(planA.loadTransfer.appliedFreeLoadN).toBeCloseTo(2400, 4);
			expect(planB.loadTransfer.appliedFreeLoadN).toBeCloseTo(2400, 4);
			expect(planA.loadTransfer.clampedLoadN).toBe(0);
			expect(planB.loadTransfer.clampedLoadN).toBe(0);
			// Analytical semi-wing root moment: elliptical = (L/2)*(4/3pi)*b_semi = 2037.18 N*m, uniform = 2400 N*m
			expect(planA.loadTransfer.momentErrorFraction).toBeLessThan(0.025);
			expect(planB.loadTransfer.momentErrorFraction).toBeLessThan(0.025);
			// 10x rib clustering must change the root bending moment by < 1%.
			const relDrift =
				Math.abs(planA.loadTransfer.rootBendingMomentNm - planB.loadTransfer.rootBendingMomentNm) /
				planA.loadTransfer.theoreticalRootMomentNm;
			expect(relDrift).toBeLessThan(0.01);
		}
	});

	test("half-span elliptical, uniform, and tip distributions match analytical root moments", () => {
		const halfWing = taperedWingModel({
			minY: 0,
			maxY: 5,
			stations: 101,
			chordAt: (y) => 1.2 - 0.08 * y,
			thickAt: (y) => 0.14 - 0.01 * y,
		});
		const ell = planSolveDeck("*NODE\n", halfWing, { load: 1000, loadDistribution: "elliptical", rootFraction: 0.01 });
		const uni = planSolveDeck("*NODE\n", halfWing, { load: 1000, loadDistribution: "uniform", rootFraction: 0.01 });
		const tip = planSolveDeck("*NODE\n", halfWing, { load: 1000, loadDistribution: "tip", rootFraction: 0.01, tipFraction: 0.02 });

		expect(ell.loadTransfer.theoreticalRootMomentNm).toBeCloseTo(1000 * 5 * (4 / (3 * Math.PI)), 4);
		expect(uni.loadTransfer.theoreticalRootMomentNm).toBeCloseTo(2500, 4);
		expect(tip.loadTransfer.theoreticalRootMomentNm).toBeCloseTo(5000, 4);
		expect(ell.loadTransfer.momentErrorFraction).toBeLessThan(0.02);
		expect(uni.loadTransfer.momentErrorFraction).toBeLessThan(0.02);
		expect(tip.loadTransfer.momentErrorFraction).toBeLessThan(0.02);
		// Classic bending-moment ordering: M_elliptical < M_uniform < M_tip
		expect(ell.loadTransfer.rootBendingMomentNm).toBeLessThan(uni.loadTransfer.rootBendingMomentNm);
		expect(uni.loadTransfer.rootBendingMomentNm).toBeLessThan(tip.loadTransfer.rootBendingMomentNm);
	});
});

describe("parseFrd", () => {
	const frd = `    1C
 -4  DISP        4    1
 -5  D1
${frdRec(1, [1e-3, 2e-3, 2e-2])}
 -3
 -4  STRESS      6    1
 -5  SXX
${frdRec(1, [1e6, 0, 0, 0, 0, 0])}
${frdRec(2, [0, 0, 0, 1e6, 0, 0])}
 -3
`;
	const r = parseFrd(frd);
	test("parses displacement and its magnitude", () => {
		const d = r.get(1)!;
		expect(d.disp[2]).toBeCloseTo(0.02, 6);
		expect(d.dispMag).toBeCloseTo(Math.hypot(1e-3, 2e-3, 2e-2), 6);
	});
	test("von Mises from uniaxial SXX equals SXX", () => {
		expect(r.get(1)!.vonMises).toBeCloseTo(1e6, 0);
	});
	test("von Mises from pure shear SXY equals sqrt(3)·SXY", () => {
		expect(r.get(2)!.vonMises).toBeCloseTo(Math.sqrt(3) * 1e6, 0);
	});
	test("a stress-only node does not fabricate zero displacement", () => {
		expect(r.get(2)!.disp.every(Number.isNaN)).toBe(true);
		expect(Number.isNaN(r.get(2)!.dispMag)).toBe(true);
	});
	test("a displacement-only node does not fabricate zero stress", () => {
		const partial = parseFrd(` -4  DISP        4    1\n${frdRec(1, [0, 0, 0])}\n -3\n`);
		expect(Number.isNaN(partial.get(1)!.vonMises)).toBe(true);
	});
});

describe("parseFrdMesh", () => {
	// 2C nodes (4) + 3C one element whose first 4 connectivity ids are 1..4.
	const frd = `    2C                            4
${frdRec(1, [0, 0, 0]).replace(/E[+-]\d+/g, (s) => s)}
${frdRec(2, [1, 0, 0])}
${frdRec(3, [1, 1, 0])}
${frdRec(4, [0, 1, 0])}
 -3
    3C                            1
 -1         1    4    0    1
 -2         1         2         3         4         5         6         7         8         9        10
 -2        11        12        13        14        15        16        17        18        19        20
 -3
`;
	const m = parseFrdMesh(frd);
	test("reads the .frd's own node coordinates", () => {
		expect(m.nodes.size).toBe(4);
		expect(m.nodes.get(2)?.[0]).toBeCloseTo(1, 5);
	});
	test("takes each brick's first four nodes as a face quad", () => {
		expect(m.quads).toEqual([[1, 2, 3, 4]]);
	});
});

describe("buildResultMesh", () => {
	const model = {
		nodes: new Map<number, [number, number, number]>([
			[1, [0, 0, 0]],
			[2, [1, 0, 0]],
			[3, [1, 1, 0]],
			[4, [0, 1, 0]],
		]),
		quads: [[1, 2, 3, 4]],
		bounds: { minY: 0, maxY: 1 },
	};
	const results = new Map([
		[1, { disp: [0, 0, 0] as [number, number, number], dispMag: 0, vonMises: 0 }],
		[2, { disp: [0, 0, 1] as [number, number, number], dispMag: 1, vonMises: 5e6 }],
		[3, { disp: [0, 0, 2] as [number, number, number], dispMag: 2, vonMises: 1e7 }],
		[4, { disp: [0, 0, 0] as [number, number, number], dispMag: 0, vonMises: 0 }],
	]);

	test("emits two triangles per quad with a scalar per vertex", () => {
		const rm = buildResultMesh(model, results, "vonMises");
		expect(rm.mesh.positions.length).toBe(2 * 9);
		expect(rm.mesh.scalars?.length).toBe(2 * 3);
		expect(rm.range).toEqual([0, 1e7]);
	});

	test("displacement field uses dispMag and ranges accordingly", () => {
		const rm = buildResultMesh(model, results, "displacement");
		expect(rm.field).toBe("displacement");
		expect(rm.range).toEqual([0, 2]);
	});

	test("deformScale displaces vertices along their displacement vector", () => {
		const flat = buildResultMesh(model, results, "vonMises", { deformScale: 0 });
		const bent = buildResultMesh(model, results, "vonMises", { deformScale: 10 });
		// node 3 has Uz=2 → with scale 10 its z moves to 20; flat stays 0.
		expect(Math.max(...bent.mesh.positions)).toBeCloseTo(20, 4);
		expect(Math.max(...flat.mesh.positions)).toBeLessThan(2);
	});
});
