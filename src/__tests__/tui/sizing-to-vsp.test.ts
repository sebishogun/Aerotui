/**
 * Tests for Closed-Loop Conceptual Sizing → OpenVSP 3D Wing Handoff (`src/tui/sizing-to-vsp.ts`).
 */

import { afterEach, describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import {
	buildWingGeomParams,
	pushConceptualWingToVsp,
} from "../../tui/sizing-to-vsp";
import {
	setVspGeoms,
	setVspModel,
	setVspModelTris,
	setVspView,
	vspGeoms,
	vspModel,
	vspModelTris,
	vspView,
} from "../../tui/stores/vspStore";
import { setActiveTab, setStatusMessage, state } from "../../tui/stores/appStore";

afterEach(() => {
	setVspModel(null);
	setVspGeoms([]);
	setVspModelTris([]);
	setVspView("status");
	setActiveTab("airfoils");
	setStatusMessage(null);
});

describe("buildWingGeomParams", () => {
	test("derives exact root and tip chords from span, AR, and taper ratio", () => {
		// b = 12 m, AR = 8 => MAC/mean chord = 1.5 m, lambda = 0.5 => c_r = 2.0 m, c_t = 1.0 m
		const params = buildWingGeomParams({
			name: "Glider Wing",
			span: 12,
			aspectRatio: 8,
			taperRatio: 0.5,
			twistDeg: -2.5,
			sourceLabel: "3D Wing LLT",
		});
		expect(params.span).toBe(12);
		expect(params.rootChord).toBeCloseTo(2.0, 3);
		expect(params.tipChord).toBeCloseTo(1.0, 3);
		expect(params.twist).toBe(-2.5);
	});
});

describe("pushConceptualWingToVsp", () => {
	const airfoil = generateNACA4("2412");

	test("uses OpenVSP Python API when available, populates vspStore, and switches to VSP tab", async () => {
		const res = await pushConceptualWingToVsp(
			{
				name: "GA Trainer Wing",
				span: 10.5,
				aspectRatio: 7.5,
				taperRatio: 0.6,
				twistDeg: -3,
				airfoil,
				sourceLabel: "3D Wing LLT",
			},
			{
				writeAirfoilDat: () => "/tmp/mock_naca2412.dat",
				checkAvailability: async () => ({
					available: true,
					pythonApiAvailable: true,
					vspaeroAvailable: false,
				}),
				createModelPython: async (name, params) => {
					expect(params.airfoilFile).toBe("/tmp/mock_naca2412.dat");
					const geom = { id: "WING_1", name: params.name, type: "WING" as const, children: [] };
					return {
						model: { name, filePath: "/tmp/session.vsp3", geometries: [geom], modified: true },
						geoms: [geom],
					};
				},
			},
		);

		expect(res.ok).toBe(true);
		expect(res.mode).toBe("python-api");
		expect(state.activeTab).toBe("vsp");
		expect(vspView()).toBe("wireframe");
		expect(vspModel()?.name).toBe("GA Trainer Wing");
		expect(vspGeoms().length).toBe(1);
		expect(vspModelTris().length).toBeGreaterThan(0);
	});

	test("loads honest 3D wireframe preview without fabricating a .vsp3 when OpenVSP is unavailable", async () => {
		const res = await pushConceptualWingToVsp(
			{
				name: "UAV Wing",
				span: 3.4,
				aspectRatio: 11,
				taperRatio: 0.55,
				twistDeg: -2,
				airfoil,
				sourceLabel: "Mission (electric)",
			},
			{
				writeAirfoilDat: () => undefined,
				checkAvailability: async () => ({
					available: false,
					pythonApiAvailable: false,
					vspaeroAvailable: false,
				}),
				checkVspscriptAvailable: async () => false,
			},
		);

		expect(res.ok).toBe(true);
		expect(res.mode).toBe("wireframe-preview");
		expect(state.activeTab).toBe("vsp");
		expect(vspView()).toBe("wireframe");
		expect(vspModel()).toBeNull();
		expect(vspModelTris().length).toBeGreaterThan(0);
		expect(res.message).toContain(":setup openvsp");
	});
});
