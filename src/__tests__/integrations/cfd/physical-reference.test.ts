import { describe, expect, test } from "bun:test";
import { createCfdRequest, type CfdRequestInput } from "../../../integrations/cfd/types";
import { renderAirfoilMeshSpec } from "../../../integrations/cfd/mesh/spec";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";
import {
	createOpenFOAMLowSpeedCaseDefinition,
	renderOpenFOAMLowSpeedCase,
} from "../../../integrations/cfd/openfoam/case";
import { createSu2LowSpeedConfig, renderSu2Config } from "../../../integrations/cfd/su2/config";

const input: CfdRequestInput = {
	geometry: {
		name: "section",
		x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
		y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
	},
	alpha: 10,
	reynolds: 6e6,
	mach: 0.15,
	preset: "low-speed-steady",
	mesh: "medium",
	backend: "auto",
};

function forceDirection(control: string, name: string): number[] {
	const match = control.match(new RegExp(`${name}\\s+\\(([^)]+)\\)`));
	if (!match) throw new Error(`Missing ${name}`);
	return match[1].split(/\s+/).map(Number);
}

describe("physical section reference contract", () => {
	for (const alpha of [450, -450, 1e308]) {
		test(`uses the same bounded SU2 angle and freestream for alpha=${alpha}`, () => {
			const config = createSu2LowSpeedConfig(createCfdRequest({ ...input, alpha }));
			expect(config.flow.angleOfAttack).toBe(alpha % 360);
			const radians = config.flow.angleOfAttack * (Math.PI / 180);
			const speed = Math.hypot(...config.flow.velocity);
			expect(config.flow.velocity[0] / speed).toBeCloseTo(Math.cos(radians), 12);
			expect(config.flow.velocity[2] / speed).toBeCloseTo(Math.sin(radians), 12);
		});
	}
	for (const chord of [0.25, 1, 2]) {
		test(`scales physical dimensions and default area together for ${chord} m chord`, () => {
			const request = createCfdRequest({ ...input, chord });
			const unit = createCfdRequest(input);
			expect(request.reference.chord).toBe(chord);
			expect(request.reference.area).toBeCloseTo(0.1 * chord * chord, 14);
			expect(request.reference.momentCenter).toEqual([chord / 4, 0, 0]);
			expect(request.geometry.digest).toBe(unit.geometry.digest);
			const mesh = renderAirfoilMeshSpec(request.geometry, "medium", chord);
			const parameters = mesh.parameters;
			for (const key of ["firstCellHeight", "farfieldDistance", "wakeLength",
				"leadingEdgeSpacing", "trailingEdgeSpacing", "span"] as const) {
				expect(parameters[key]).toBe(CFD_MESH_PARAMETERS.medium[key] * chord);
			}
			for (const key of ["surfaceCellsPerSide", "normalCells", "wakeGrowth"] as const) {
				expect(parameters[key]).toBe(CFD_MESH_PARAMETERS.medium[key]);
			}
			expect(parameters.qualityLimits).toEqual(CFD_MESH_PARAMETERS.medium.qualityLimits);
			expect(parameters.spanwiseCells).toBe(1);
			expect(JSON.parse(mesh.text)).toMatchObject({ chord, span: parameters.span });
			const foam = createOpenFOAMLowSpeedCaseDefinition(request, "foundation");
			const su2 = createSu2LowSpeedConfig(request);
			expect(foam.reference.area).toBe(parameters.span * chord);
			expect(su2.reference.area).toBe(foam.reference.area);
			expect(foam.flow.speed * chord / foam.flow.kinematicViscosity).toBeCloseTo(input.reynolds, 6);
			const speed = Math.hypot(...su2.flow.velocity);
			expect(su2.flow.density * speed * chord / su2.flow.dynamicViscosity).toBeCloseTo(input.reynolds, 6);
		});
	}

	test("keeps explicit SI area and moment-center overrides literal at non-unit chord", () => {
		const request = createCfdRequest({ ...input, reference: { chord: 2, area: 7, momentCenter: [0.3, 0.2, -0.1] } });
		expect(request.chord).toBe(2);
		expect(request.reference).toEqual({ chord: 2, area: 7, momentCenter: [0.3, 0.2, -0.1] });
		const foam = renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, "foundation"));
		expect(foam.files.find((file) => file.path === "system/controlDict")?.text).toMatch(/Aref\s+7;/);
		expect(renderSu2Config(createSu2LowSpeedConfig(request))).toContain("REF_AREA= 7");
	});

	test("rejects conflicting chord aliases and nonrepresentable derived lengths/areas", () => {
		expect(() => createCfdRequest({ ...input, chord: 2, reference: { chord: 1 } })).toThrow(/chord/);
		expect(createCfdRequest({ ...input, chord: 2, reference: { chord: 2 } }).chord).toBe(2);
		for (const chord of [Number.MAX_VALUE, Number.MIN_VALUE, 1e200, 1e-200]) {
			expect(() => createCfdRequest({ ...input, chord })).toThrow();
		}
		for (const chord of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.MIN_VALUE, Number.MAX_VALUE]) {
			expect(() => renderAirfoilMeshSpec(createCfdRequest(input).geometry, "medium", chord)).toThrow();
		}
	});

	for (const alpha of [0, 30, -30]) {
		for (const family of ["foundation", "opencfd"] as const) {
			test(`${family} projects force into freestream axes at ${alpha} degrees`, () => {
				const request = createCfdRequest({ ...input, alpha });
				const definition = createOpenFOAMLowSpeedCaseDefinition(request, family);
				const control = renderOpenFOAMLowSpeedCase(definition).files.find((file) => file.path === "system/controlDict")!.text;
				const drag = forceDirection(control, "dragDir");
				const lift = forceDirection(control, "liftDir");
				const pitch = forceDirection(control, "pitchAxis");
				const sine = alpha === 0 ? 0 : Math.sign(alpha) * 0.5;
				const cosine = alpha === 0 ? 1 : Math.sqrt(3) / 2;
				expect(drag[0]).toBeCloseTo(cosine, 11);
				expect(drag[2]).toBeCloseTo(sine, 11);
				expect(lift[0]).toBeCloseTo(-sine, 11);
				expect(lift[2]).toBeCloseTo(cosine, 11);
				expect(pitch).toEqual([0, 1, 0]);
				// Independent analytic body force for CD=.02, CL=1.2 at this alpha.
				const fx = 0.02 * cosine - 1.2 * sine;
				const fz = 0.02 * sine + 1.2 * cosine;
				expect(fx * drag[0] + fz * drag[2]).toBeCloseTo(0.02, 11);
				expect(fx * lift[0] + fz * lift[2]).toBeCloseTo(1.2, 11);
				expect(drag.reduce((dot, value, index) => dot + value * lift[index], 0)).toBeCloseTo(0, 11);
				for (let index = 0; index < 3; index++) {
					expect(definition.flow.velocity[index] / definition.flow.speed).toBeCloseTo(drag[index], 11);
				}
			});
		}
	}
});
