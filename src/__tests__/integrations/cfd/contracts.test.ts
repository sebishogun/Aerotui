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
