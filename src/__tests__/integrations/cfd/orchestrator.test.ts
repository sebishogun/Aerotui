import { afterEach, describe, expect, test } from "bun:test";
import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdPreparedCase,
	CfdValidation,
} from "../../../integrations/cfd/backend";
import { CfdError } from "../../../integrations/cfd/errors";
import {
	compareCfd,
	inspectCfdSupport,
	runCfd,
	runOpenFoamTutorialCfd,
} from "../../../integrations/cfd/orchestrator";
import {
	clearCfdBackendsForTests,
	registerCfdBackend,
} from "../../../integrations/cfd/registry";
import {
	createCfdResult,
	type CfdBackendId,
	type CfdRequest,
	type CfdRequestInput,
	type CfdResult,
	type CfdSupportState,
} from "../../../integrations/cfd/types";

const input: CfdRequestInput = {
	geometry: {
		name: "NACA 0012",
		x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
		y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
	},
	alpha: 5,
	reynolds: 1e6,
	mach: 0,
	preset: "low-speed-steady",
	mesh: "medium",
	backend: "auto",
};

function capability(
	backend: CfdBackendId,
	support: CfdSupportState,
	reasons: readonly string[] = [],
): CfdCapabilityReport {
	return {
		backend,
		detected: true,
		available: true,
		distributionFamily: backend === "openfoam" ? "foundation" : "su2",
		version: backend === "openfoam" ? "13" : "8.5.0",
		executablePaths: { [backend === "openfoam" ? "foamRun" : "SU2_CFD"]: `/bin/${backend}` },
		solverFamilies: [backend],
		turbulenceModels: ["kOmegaSST"],
		transitionModels: [],
		meshUtilities: ["gmsh"],
		fieldConverters: [],
		platform: "linux",
		architecture: "x64",
		support,
		testedVersionRange: support === "qualified" ? "test" : null,
		supportManifestRevision: "test",
		unsupportedReasons: reasons,
	};
}

function result(
	request: CfdRequest,
	backend: CfdBackendId,
	support: CfdSupportState,
): CfdResult {
	const openfoam = backend === "openfoam";
	return createCfdResult({
		requestId: request.id,
		backend,
		status: "completed",
		convergence: {
			state: "converged",
			residuals: { p: 1e-7, U: 1e-7 },
			forceWindowSamples: 100,
			windowSpan: { CL: 1e-4, CD: 1e-5, CM: 1e-4 },
			reasons: [],
		},
		support,
		CL: openfoam ? 0.5 : 0.52,
		CD: openfoam ? 0.01 : 0.011,
		CM: openfoam ? -0.02 : -0.021,
		mesh: {
			cellCount: openfoam ? 10_000 : 12_000,
			dimensionality: "2d",
			generator: openfoam ? "blockMesh" : "gmsh",
			digest: openfoam ? "mesh-openfoam" : "mesh-su2",
		},
		provenance: {
			aerotuiVersion: "test",
			aerotuiCommit: "test",
			backend,
			backendFamily: openfoam ? "foundation" : "su2",
			backendVersion: openfoam ? "13" : "8.5.0",
			executable: `/bin/${backend}`,
			preset: request.preset,
			schemaVersion: 1,
			physicalContract: openfoam ? "openfoam-tutorial" : "su2-rans",
			configDigest: `config-${backend}`,
			geometryDigest: request.geometry.digest,
			meshDigest: openfoam ? "mesh-openfoam" : "mesh-su2",
			meshGenerator: openfoam ? "blockMesh" : "gmsh",
			conditions: {
				alpha: request.alpha,
				reynolds: request.reynolds,
				mach: request.mach,
			},
			reference: request.reference,
			platform: "linux-x64",
			startedAt: "2026-09-02T00:00:00.000Z",
			finishedAt: "2026-09-02T00:00:01.000Z",
			command: [backend],
			exitCode: 0,
			exitSignal: null,
			supportManifestRevision: "test",
		},
	});
}

interface FakeOptions {
	readonly support?: CfdSupportState;
	readonly detected?: boolean;
	readonly available?: boolean;
	readonly reasons?: readonly string[];
	readonly validation?: CfdValidation;
	readonly events?: string[];
	readonly requests?: CfdRequest[];
	readonly failPrepare?: CfdError;
	readonly failExecute?: CfdError;
	readonly emitPhases?: boolean;
}

function fakeBackend(id: CfdBackendId, options: FakeOptions = {}): CfdBackend {
	const support = options.support ?? "qualified";
	return {
		id,
		displayName: id,
		async probe() {
			return {
				...capability(id, support, options.reasons),
				detected: options.detected ?? true,
				available: options.available ?? true,
			};
		},
		validate(request) {
			options.events?.push(`${id}:validate`);
			options.requests?.push(request);
			return options.validation ?? { supported: true, reasons: [] };
		},
		async prepare(request, _capability, emit): Promise<CfdPreparedCase> {
			options.events?.push(`${id}:prepare`);
			options.requests?.push(request);
			if (options.failPrepare) throw options.failPrepare;
			if (options.emitPhases) {
				emit?.({ phase: "preparing-geometry", backend: id, message: "geometry" });
				emit?.({ phase: "meshing", backend: id, message: "mesh" });
			}
			return {
				backend: id,
				request,
				caseDir: `/tmp/${id}`,
				preparedAt: "2026-09-02T00:00:00.000Z",
			};
		},
		async execute(prepared, emit) {
			options.events?.push(`${id}:execute`);
			options.requests?.push(prepared.request);
			if (options.failExecute) throw options.failExecute;
			if (options.emitPhases) {
				emit?.({ phase: "launching", backend: id, message: "launch" });
				emit?.({ phase: "iterating", backend: id, message: "iterations" });
				emit?.({ phase: "postprocessing", backend: id, message: "postprocess" });
				emit?.({ phase: "validating-result", backend: id, message: "result" });
			}
			return result(prepared.request, id, support);
		},
	};
}

afterEach(() => clearCfdBackendsForTests());

describe("CFD orchestration", () => {
	test.each(["openfoam", "su2"] as const)("rechecks wall evidence from a raw %s backend result", async (id) => {
		const backend = fakeBackend(id);
		registerCfdBackend({ ...backend, async execute(prepared, emit) {
			const raw = await backend.execute(prepared, emit);
			return { ...raw, provenance: { ...raw.provenance, physicalContract: `${id}-inc-rans-sa-low-speed-steady-v2` } };
		} });
		const result = await runCfd({ ...input, backend: id });
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe("diagnostic-only");
		expect(result.wallResolution.state).toBe("failed");
		expect(result.wallResolution.reasons.join(" ")).toContain("missing final wall y-plus measurements");
	});

	test("auto selects only an installed, capable, qualified backend", async () => {
		const events: string[] = [];
		registerCfdBackend(fakeBackend("openfoam", { support: "diagnostic-only", events }));
		registerCfdBackend(fakeBackend("su2", { support: "qualified", events }));
		const selected = await runCfd(input);
		expect(selected.backend).toBe("su2");
		expect(events).toEqual(["su2:validate", "su2:prepare", "su2:execute"]);
	});

	test("inspects registered backends in stable registry order", async () => {
		registerCfdBackend(fakeBackend("su2"));
		registerCfdBackend(fakeBackend("openfoam", { support: "diagnostic-only" }));
		const reports = await inspectCfdSupport();
		expect(Object.keys(reports)).toEqual(["openfoam", "su2"]);
		expect(Object.isFrozen(reports)).toBe(true);
	});

	test("the explicit tutorial diagnostic entry runs OpenFOAM without implying qualification", async () => {
		const phases: string[] = [];
		registerCfdBackend(
			fakeBackend("openfoam", { support: "diagnostic-only", emitPhases: true }),
		);
		registerCfdBackend(fakeBackend("su2", { support: "qualified" }));
		const diagnostic = await runOpenFoamTutorialCfd(input, {
			emit: (event) => phases.push(event.phase),
		});
		expect(diagnostic.backend).toBe("openfoam");
		expect(diagnostic.support).toBe("diagnostic-only");
		expect(diagnostic.provenance.reference.area).toBe(1);
		expect(phases).toEqual([
			"validating",
			"preparing-geometry",
			"meshing",
			"launching",
			"iterating",
			"postprocessing",
			"validating-result",
		]);
	});

	test("explicit unavailable and unqualified selections return their exact reasons", async () => {
		registerCfdBackend(
			fakeBackend("openfoam", {
				support: "diagnostic-only",
				reasons: ["OpenFOAM tuple is absent from the support manifest"],
			}),
		);
		registerCfdBackend(
			fakeBackend("su2", {
				support: "unsupported",
				available: false,
				reasons: ["SU2 execution probe failed"],
			}),
		);
		await expect(runCfd({ ...input, backend: "openfoam" })).rejects.toMatchObject({
			code: "unsupported-request",
			message: "OpenFOAM tuple is absent from the support manifest",
		});
		await expect(runCfd({ ...input, backend: "su2" })).rejects.toMatchObject({
			code: "unsupported-request",
			message: "SU2 execution probe failed",
		});
	});

	test("validates every comparison participant before sequential execution", async () => {
		const events: string[] = [];
		const requests: CfdRequest[] = [];
		registerCfdBackend(fakeBackend("openfoam", { events, requests }));
		registerCfdBackend(fakeBackend("su2", { events, requests }));
		const comparison = await compareCfd(input, {
			reference: { CL: 0.51, CD: 0.0105, CM: -0.0205 },
		});
		expect(events).toEqual([
			"openfoam:validate",
			"su2:validate",
			"openfoam:prepare",
			"openfoam:execute",
			"su2:prepare",
			"su2:execute",
		]);
		expect(new Set(requests).size).toBe(1);
		expect(comparison.runs.map((run) => run.backend)).toEqual(["openfoam", "su2"]);
		expect(comparison.runs[0].support).toBe("qualified");
		expect(comparison.runs[0].referenceError?.CL).toBeCloseTo(-0.01);
		expect(comparison.deltas[0].coefficients.CL).toBeCloseTo(0.02);
		expect(comparison.deltas[0].models).toEqual({
			baseline: "openfoam-tutorial",
			candidate: "su2-rans",
		});
		expect(comparison.deltas[0].meshes).toEqual({ baseline: "blockMesh", candidate: "gmsh" });
	});

	test.each(["openfoam", "su2"] as const)("comparison rejects unqualified %s before preparing either backend", async (unqualified) => {
		const events: string[] = [];
		for (const id of ["openfoam", "su2"] as const) registerCfdBackend(fakeBackend(id, {
			events, support: id === unqualified ? "diagnostic-only" : "qualified",
			reasons: id === unqualified ? ["Selected runtime has no qualifying evidence"] : [],
		}));
		await expect(compareCfd(input)).rejects.toMatchObject({
			code: "unsupported-request", message: "Selected runtime has no qualifying evidence",
		});
		expect(events).toEqual(["openfoam:validate", "su2:validate"]);
	});

	test("a comparison validation failure starts neither backend", async () => {
		const events: string[] = [];
		registerCfdBackend(fakeBackend("openfoam", { events }));
		registerCfdBackend(
			fakeBackend("su2", {
				events,
				validation: { supported: false, reasons: ["preset is unsupported by SU2"] },
			}),
		);
		await expect(compareCfd(input)).rejects.toMatchObject({
			code: "unsupported-request",
			message: "preset is unsupported by SU2",
		});
		expect(events).toEqual(["openfoam:validate", "su2:validate"]);
	});

	test("a selected-backend failure never invokes another backend", async () => {
		const events: string[] = [];
		registerCfdBackend(
			fakeBackend("openfoam", {
				events,
				failExecute: new CfdError("divergence", "OpenFOAM diverged", { backend: "openfoam" }),
			}),
		);
		registerCfdBackend(fakeBackend("su2", { events }));
		await expect(runCfd(input)).rejects.toMatchObject({ code: "divergence" });
		expect(events).toEqual(["openfoam:validate", "openfoam:prepare", "openfoam:execute"]);
	});

	test("a comparison execution failure does not start the next backend", async () => {
		const events: string[] = [];
		registerCfdBackend(
			fakeBackend("openfoam", {
				events,
				failPrepare: new CfdError("invalid-mesh", "OpenFOAM mesh failed", {
					backend: "openfoam",
				}),
			}),
		);
		registerCfdBackend(fakeBackend("su2", { events }));
		await expect(compareCfd(input)).rejects.toMatchObject({ code: "invalid-mesh" });
		expect(events).toEqual(["openfoam:validate", "su2:validate", "openfoam:prepare"]);
	});

	test("a pre-aborted request performs no preparation", async () => {
		const events: string[] = [];
		const controller = new AbortController();
		controller.abort();
		registerCfdBackend(fakeBackend("openfoam", { events }));
		await expect(runCfd({ ...input, signal: controller.signal })).rejects.toMatchObject({
			code: "cancellation",
		});
		expect(events).toEqual([]);
	});
});


describe("immutable request observation for TUI ownership", () => {
	test.each(["point", "tutorial", "comparison"] as const)("%s exposes the actual request once before execution", async kind => {
		const events: string[] = [], requests: CfdRequest[] = [], observed: CfdRequest[] = [];
		registerCfdBackend(fakeBackend("openfoam", { events, requests }));
		registerCfdBackend(fakeBackend("su2", { events, requests }));
		const options = { onRequest: (request: CfdRequest) => {
			expect(events).toEqual([]); expect(Object.isFrozen(request)).toBe(true);
			const exposed = request.geometry.x, original = exposed[0]; exposed[0] += 1;
			expect(request.geometry.x[0]).toBe(original); observed.push(request);
		} };
		const output = kind === "comparison" ? await compareCfd(input, options)
			: kind === "tutorial" ? await runOpenFoamTutorialCfd(input, options) : await runCfd(input, options);
		expect(observed).toHaveLength(1);
		expect(requests.every(request => request === observed[0])).toBe(true);
		if ("runs" in output) expect(output.runs.every(run => run.result.requestId === observed[0].id)).toBe(true);
		else expect(output.requestId).toBe(observed[0].id);
	});
	test("pre-aborted requests do not publish an active request or execute a backend", async () => {
		const controller = new AbortController(); controller.abort(); let observed = false;
		await expect(runCfd({ ...input, signal: controller.signal }, { onRequest: () => { observed = true; } })).rejects.toThrow("cancelled");
		expect(observed).toBe(false);
	});
});
