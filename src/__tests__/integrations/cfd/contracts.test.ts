import { describe, expect, test } from "bun:test";
import {
	CFD_BACKEND_IDS,
	CFD_BACKEND_PREFERENCES,
	CFD_PRESET_IDS,
	createCfdRequest,
	createCfdResult,
	toCfdJsonResult,
} from "../../../integrations/cfd/types";
import { CFD_FAILURE_CODES, CfdError } from "../../../integrations/cfd/errors";
import { cfdWindReferenceConvention } from "../../../integrations/cfd/reference";
import { OPENFOAM_LOW_SPEED_STEADY_PRESET } from "../../../integrations/cfd/openfoam/presets";
import type { CfdResultInput } from "../../../integrations/cfd/types";

const convergence = {
	state: "converged" as const,
	residuals: { p: 1e-7, U: 1e-7 },
	forceWindowSamples: 3,
	windowSpan: { CL: 1e-4, CD: 1e-5, CM: 1e-4 },
	reasons: [],
};

const geometryX = [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1];
const geometryY = [0.01, 0.06, 0.09, 0.07, 0, -0.06, -0.07, -0.04, -0.01];

function resultInput() {
	return {
		requestId: "request-1",
		backend: "openfoam" as const,
		status: "completed" as const,
		convergence,
		support: "diagnostic-only" as const,
		CL: 0.5,
		CD: 0.01,
		CM: -0.03,
		provenance: {
			aerotuiVersion: "0.7.2",
			aerotuiCommit: "test",
			backend: "openfoam" as const,
			backendFamily: "foundation" as const,
			backendVersion: "13",
			executable: "/opt/openfoam/bin/foamRun",
			preset: "low-speed-steady" as const,
			schemaVersion: 1,
			physicalContract: "openfoam-foundation-aerofoil-tutorial-v1",
			configDigest: "config",
			geometryDigest: "geometry",
			meshDigest: "mesh",
			meshGenerator: "gmsh 4.13",
			conditions: { alpha: 5, reynolds: 1e6, mach: 0 },
			reference: { chord: 1, area: 1, momentCenter: [0.25, 0, 0] as const },
			platform: "linux-x64",
			startedAt: "2026-09-02T00:00:00.000Z",
			finishedAt: "2026-09-02T00:01:00.000Z",
			command: ["foamRun"],
			exitCode: 0,
			exitSignal: null,
			supportManifestRevision: "none",
		},
	};
}

describe("neutral CFD request contract", () => {
	test("copies coordinate buffers exactly once into an immutable snapshot", () => {
		const x = new Float64Array(geometryX);
		const y = new Float64Array(geometryY);
		const request = createCfdRequest({
			geometry: { name: "test", x, y },
			alpha: 0,
			reynolds: 1e6,
			mach: 0,
			preset: "low-speed-steady",
			mesh: "medium",
			backend: "auto",
		});

		x[0] = 9;
		y[0] = 9;
		expect(request.geometry.x[0]).toBe(1);
		expect(request.geometry.y[0]).toBe(0.01);
		expect(request.geometry.x).not.toBe(x);
		expect(Object.isFrozen(request)).toBe(true);
		expect(Object.isFrozen(request.geometry)).toBe(true);
	});

	test("uses one stable digest for equivalent canonical coordinates", () => {
		const base = {
			alpha: 0,
			reynolds: 1e6,
			mach: 0,
			preset: "low-speed-steady" as const,
			mesh: "medium" as const,
			backend: "auto" as const,
		};
		const a = createCfdRequest({
			...base,
			geometry: { name: "first", x: geometryX, y: geometryY },
		});
		const b = createCfdRequest({
			...base,
			geometry: {
				name: "second",
				x: new Float64Array(geometryX),
				y: new Float64Array(geometryY),
			},
		});
		expect(a.geometry.digest).toBe(b.geometry.digest);
		expect(a.geometry.id).toBe(`sha256:${a.geometry.digest}`);
	});

	test("rejects non-finite and unbounded inputs at construction", () => {
		const valid = {
			geometry: { name: "test", x: geometryX, y: geometryY },
			alpha: 0,
			reynolds: 1e6,
			mach: 0,
			preset: "low-speed-steady" as const,
			mesh: "medium" as const,
			backend: "auto" as const,
		};
		for (const input of [
			{ ...valid, alpha: Number.NaN },
			{ ...valid, reynolds: Number.POSITIVE_INFINITY },
			{ ...valid, mach: Number.NaN },
			{
				...valid,
				geometry: {
					...valid.geometry,
					y: [0.01, Number.NEGATIVE_INFINITY, 0.09, 0.07, 0, -0.06, -0.07, -0.04, -0.01],
				},
			},
			{ ...valid, iterations: 0 },
		]) {
			expect(() => createCfdRequest(input)).toThrow(CfdError);
		}
	});

	test("exports the exact stable backend and preset IDs", () => {
		expect(CFD_BACKEND_IDS).toEqual(["openfoam", "su2"]);
		expect(CFD_BACKEND_PREFERENCES).toEqual(["auto", "openfoam", "su2"]);
		expect(CFD_PRESET_IDS).toEqual([
			"low-speed-steady",
			"low-re-transition",
			"compressible-steady",
			"unsteady-separated",
			"scale-resolving-3d",
		]);
	});
});

describe("neutral CFD result contract", () => {
	function wallResolvedInput(): CfdResultInput {
		const base = resultInput();
		const preset = OPENFOAM_LOW_SPEED_STEADY_PRESET;
		return {
			...base, support: "qualified", yPlus: { minimum: 0.1, maximum: 1, average: 0.5 },
			provenance: { ...base.provenance, physicalContract: preset.physicalContract, model: {
				physicalModel: preset.physicalModel, numericalModel: preset.numericalModel,
				turbulenceModel: preset.turbulenceModel, wallTreatment: preset.wallTreatment,
				wallResolution: { maximumYPlus: 1 }, solverFamily: "incompressibleFluid", spatialOrder: 2,
				referenceConvention: cfdWindReferenceConvention(0), convergence: preset.convergence,
			} },
		};
	}

	test.each([0, 1, 1.000001, 174.5])("checks measured maximum wall y+ %s independently of convergence", (maximum) => {
		const result = createCfdResult({ ...wallResolvedInput(), yPlus: { minimum: 0, maximum, average: maximum / 2 } });
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe(maximum <= 1 ? "qualified" : "diagnostic-only");
		expect(result.wallResolution).toMatchObject({
			state: maximum <= 1 ? "passed" : "failed", maximumYPlus: 1, measuredMaximumYPlus: maximum,
		});
		if (maximum > 1) expect(result.wallResolution.reasons.join(" ")).toContain("exceeds");
		expect(toCfdJsonResult(result).wallResolution).toEqual(result.wallResolution);
	});

	test.each(["measurement", "policy", "model", "wall treatment", "looser policy"])("fails closed when wall-resolved evidence has %s missing or inconsistent", (missing) => {
		const base = wallResolvedInput();
		const model = base.provenance.model!;
		const result = createCfdResult({
			...base,
			yPlus: missing === "measurement" ? undefined : base.yPlus,
			provenance: { ...base.provenance, model: missing === "model" ? undefined : {
				...model, wallTreatment: missing === "wall treatment" ? "wall-functions" : model.wallTreatment,
				wallResolution: missing === "policy" ? undefined : { maximumYPlus: missing === "looser policy" ? 100 : 1 },
			} },
		});
		expect(result.support).toBe("diagnostic-only");
		expect(result.wallResolution.state).toBe("failed");
		expect(result.wallResolution.reasons.length).toBeGreaterThan(0);
	});

	test.each([
		{ minimum: -1, maximum: 1, average: 0 },
		{ minimum: 0, maximum: Number.NaN, average: 0 },
		{ minimum: 0, maximum: Number.POSITIVE_INFINITY, average: 0 },
		{ minimum: 1, maximum: 0.5, average: 0.7 },
		{ minimum: 0, maximum: 1, average: 2 },
	])("rejects invalid measured y-plus %j", (yPlus) => {
		expect(() => createCfdResult({ ...wallResolvedInput(), yPlus })).toThrow(expect.objectContaining({ code: "malformed-output" }));
	});

	test("copies and freezes wall evidence, without upgrading diagnostic capability support", () => {
		const base = wallResolvedInput();
		const result = createCfdResult({ ...base, support: "diagnostic-only" });
		expect(result.support).toBe("diagnostic-only");
		expect(result.wallResolution.state).toBe("passed");
		expect(result.yPlus).not.toBe(base.yPlus);
		expect(Object.isFrozen(result.yPlus)).toBe(true);
		expect(Object.isFrozen(result.provenance.model?.wallResolution)).toBe(true);
		expect(Object.isFrozen(result.wallResolution.reasons)).toBe(true);
	});

	test("recomputes wall acceptance when serializing a result with a forged pass", () => {
		const passed = createCfdResult(wallResolvedInput());
		const json = toCfdJsonResult({ ...passed, yPlus: { minimum: 2, maximum: 100, average: 50 } });
		expect(json.support).toBe("diagnostic-only");
		expect(json.wallResolution.state).toBe("failed");
	});

	test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("rejects an invalid wall limit %s", (maximumYPlus) => {
		const base = wallResolvedInput();
		expect(() => createCfdResult({ ...base, provenance: {
			...base.provenance, model: { ...base.provenance.model!, wallResolution: { maximumYPlus } },
		} })).toThrow(expect.objectContaining({ code: "malformed-output" }));
	});

	test("stores unknown transitions as NaN and projects only those unknowns to null", () => {
		const result = createCfdResult(resultInput());
		expect(Number.isNaN(result.topTransition)).toBe(true);
		expect(Number.isNaN(result.bottomTransition)).toBe(true);
		expect(result.coefficientHistory.CL).toBeInstanceOf(Float64Array);
		expect(result.residualHistory.sample).toBeInstanceOf(Float64Array);

		const json = toCfdJsonResult(result);
		expect(json.topTransition).toBeNull();
		expect(json.bottomTransition).toBeNull();
		expect(json.CL).toBe(0.5);
	});

	test("does not hide non-finite mandatory coefficients in JSON", () => {
		expect(() => createCfdResult({ ...resultInput(), CL: Number.NaN })).toThrow(
			expect.objectContaining({ code: "malformed-output" }),
		);
		const result = createCfdResult(resultInput());
		expect(() => toCfdJsonResult({ ...result, CD: Number.POSITIVE_INFINITY })).toThrow(
			expect.objectContaining({ code: "malformed-output" }),
		);
	});
});

describe("stable CFD failures", () => {
	test("exports the exact failure IDs", () => {
		expect(CFD_FAILURE_CODES).toEqual([
			"missing-dependency",
			"unsupported-request",
			"invalid-geometry",
			"invalid-mesh",
			"launch-failure",
			"timeout",
			"cancellation",
			"divergence",
			"unconverged-completion",
			"malformed-output",
			"field-conversion-failure",
		]);
	});

	test("carries backend, cause, and retryability without changing its public code", () => {
		const cause = new Error("ENOENT");
		const error = new CfdError("missing-dependency", "SU2_CFD was not found", {
			backend: "su2",
			cause,
			retryable: false,
		});
		expect(error.name).toBe("CfdError");
		expect(error.code).toBe("missing-dependency");
		expect(error.backend).toBe("su2");
		expect(error.cause).toBe(cause);
		expect(error.retryable).toBe(false);
	});
});
