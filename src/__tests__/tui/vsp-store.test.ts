import { beforeEach, describe, expect, test } from "bun:test";
import type { FeaMeshResult, FeaStructure } from "../../integrations/openvsp/fea";
import type { SolveResult } from "../../integrations/openvsp/fea-solve";
import type {
	VSPAeroResult,
	VSPGeomInfo,
	VSPModel,
} from "../../integrations/openvsp/types";
import {
	captureVspModelRevision,
	feaMesh,
	feaSolve,
	invalidateFeaMesh,
	publishVspResultsIfCurrent,
	replaceFeaStructures,
	setFeaMesh,
	setFeaMaterialIndex,
	setFeaSolve,
	setFeaWeightKg,
	setVspGeoms,
	setVspModel,
	setVspResults,
	updateFeaStructures,
	vspResults,
} from "../../tui/stores/vspStore";

const model: VSPModel = {
	name: "Test Wing",
	geometries: [],
	modified: false,
};

const geom: VSPGeomInfo = {
	id: "wing-1",
	name: "Main Wing",
	type: "WING",
	children: [],
};

const aeroResult: VSPAeroResult = {
	alpha: 5,
	beta: 0,
	mach: 0.1,
	CL: 0.5,
	CDi: 0.02,
	CY: 0,
	CMx: 0,
	CMy: -0.05,
	CMz: 0,
	CFx: 0,
	CFy: 0,
	CFz: 0,
	E: 25,
	converged: true,
};

const mesh: FeaMeshResult = {
	geomId: "wing-1",
	structIndex: 0,
	nodes: 100,
	elements: 50,
	stlPath: "/tmp/mesh.stl",
	calculixPath: "/tmp/mesh.inp",
	stlBytes: 1024,
};

const solve: SolveResult = {
	success: true,
	maxVonMises: 10e6,
	maxDisp: 0.002,
};

const structure: FeaStructure = {
	index: 0,
	id: "struct-1",
	name: "Wing Structure",
	geomId: "wing-1",
	geomName: "Main Wing",
	parts: [],
};

beforeEach(() => {
	setVspModel(null);
	invalidateFeaMesh();
	setFeaWeightKg(100);
	setFeaMaterialIndex(0);
});

describe("VSPAERO ownership", () => {
	test("replacing the model clears previous aerodynamic output", () => {
		setVspResults([aeroResult]);
		setVspModel(model);

		expect(vspResults()).toEqual([]);
	});

	test("replacing geometry clears previous aerodynamic output", () => {
		setVspResults([aeroResult]);
		setVspGeoms([geom]);

		expect(vspResults()).toEqual([]);
	});

	test("rejects results produced for an old model revision", () => {
		const revision = captureVspModelRevision();
		setVspModel(model);

		expect(publishVspResultsIfCurrent(revision, [aeroResult])).toBe(false);
		expect(vspResults()).toEqual([]);
	});
});

describe("FEA dependency invalidation", () => {
	test("structure changes clear mesh and solve output", () => {
		setFeaMesh(mesh);
		setFeaSolve(solve);
		updateFeaStructures([structure]);

		expect(feaMesh()).toBeNull();
		expect(feaSolve()).toBeNull();
	});

	test("a refreshed structure list invalidates only when its contents changed", () => {
		updateFeaStructures([structure]);
		setFeaMesh(mesh);
		setFeaSolve(solve);

		expect(replaceFeaStructures([{ ...structure }])).toBe(false);
		expect(feaMesh()).toEqual(mesh);
		expect(replaceFeaStructures([{ ...structure, name: "Updated Structure" }])).toBe(true);
		expect(feaMesh()).toBeNull();
		expect(feaSolve()).toBeNull();
	});

	test("load changes clear solve output while retaining the mesh", () => {
		setFeaMesh(mesh);
		setFeaSolve(solve);
		setFeaWeightKg(120);

		expect(feaMesh()).toEqual(mesh);
		expect(feaSolve()).toBeNull();
	});

	test("material changes clear solve output while retaining the mesh", () => {
		setFeaMesh(mesh);
		setFeaSolve(solve);
		setFeaMaterialIndex(1);

		expect(feaMesh()).toEqual(mesh);
		expect(feaSolve()).toBeNull();
	});
});
