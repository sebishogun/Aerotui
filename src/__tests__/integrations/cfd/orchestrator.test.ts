import { afterEach, describe, expect, test } from "bun:test";
import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdPreparedCase,
	CfdValidation,
} from "../../../integrations/cfd/backend";
import { CfdError } from "../../../integrations/cfd/errors";
import type { RetainedGmshMesh } from "../../../integrations/cfd/mesh/types";
import { createCfdRequest } from "../../../integrations/cfd/types";
import {
	compareCfd,
	inspectCfdSupport,
	runCfd,
	runCfdSweep,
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
		executablePaths: { [backend === "openfoam" ? "foamRun" : "SU2_CFD"]: `/bin/${backend}`, gmsh: "/selected/gmsh" },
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
	readonly retainedMeshes?: (RetainedGmshMesh | undefined)[];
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
		async prepare(request, _capability, emit, retainedMesh): Promise<CfdPreparedCase> {
			options.retainedMeshes?.push(retainedMesh);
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
	test.each(["point", "sweep", "comparison"] as const)("%s snapshots and forwards one retained mesh identity to every preparation", async kind => {
		const retainedMeshes: (RetainedGmshMesh | undefined)[] = [];
		registerCfdBackend(fakeBackend("openfoam", { retainedMeshes })); registerCfdBackend(fakeBackend("su2", { retainedMeshes }));
		const source = { meshPath: "/owned/preview.msh", meshDigest: "a".repeat(64), geometryDigest: createCfdRequest(input).geometry.digest,
			preset: "medium" as const, chord: 1, scriptDigest: "b".repeat(64), generatorVersion: "AeroTUI C-grid 1" };
		const original = { ...source }, options = { retainedMesh: source, onRequest: () => { source.meshPath = "/changed"; source.meshDigest = "c".repeat(64); } };
		if (kind === "point") await runCfd(input, options);
		else if (kind === "sweep") await runCfdSweep(input, [2, 7], options);
		else await compareCfd(input, options);
		expect(retainedMeshes).toHaveLength(kind === "point" ? 1 : 2);
		for (const retained of retainedMeshes) { expect(retained).toEqual(original); expect(Object.isFrozen(retained)).toBe(true); }
	});

	test("a preview neither bypasses unsupported backends nor replaces the fixed tutorial mesh", async () => {
		const events: string[] = [];
		registerCfdBackend(fakeBackend("openfoam", { support: "unsupported", events }));
		registerCfdBackend(fakeBackend("su2", { support: "unsupported", events }));
		const retainedMesh: RetainedGmshMesh = { meshPath: "/owned/preview.msh", meshDigest: "a".repeat(64), geometryDigest: createCfdRequest(input).geometry.digest,
			preset: "medium", chord: 1, scriptDigest: "b".repeat(64), generatorVersion: "AeroTUI C-grid 1" };
		await expect(runCfd(input, { retainedMesh })).rejects.toMatchObject({ code: "unsupported-request" });
		await expect(runOpenFoamTutorialCfd(input, { retainedMesh })).rejects.toThrow("fixed tutorial");
		await expect(runCfdSweep(input, [2, 7], { retainedMesh, tutorial: true })).rejects.toThrow("fixed tutorial");
		expect(events.some(event => event.endsWith(":prepare") || event.endsWith(":execute"))).toBe(false);
	});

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

	test("explicit diagnostic-only selections run honestly while unsupported selections return their exact reasons", async () => {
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
		const experimental = await runCfd({ ...input, backend: "openfoam" });
		expect(experimental.backend).toBe("openfoam");
		expect(experimental.support).toBe("diagnostic-only");
		await expect(runCfd({ ...input, backend: "su2" })).rejects.toMatchObject({
			code: "unsupported-request",
			message: "SU2 execution probe failed",
		});
	});

	test("a diagnostic-only capability can never publish a qualified result", async () => {
		const base = fakeBackend("openfoam", { support: "diagnostic-only" });
		registerCfdBackend({
			...base,
			async execute(prepared, emit) {
				const raw = await base.execute(prepared, emit);
				return createCfdResult({ ...raw, support: "qualified" });
			},
		});
		await expect(runCfd({ ...input, backend: "openfoam" })).rejects.toMatchObject({
			code: "malformed-output",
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

	test.each(["openfoam", "su2"] as const)("comparison rejects unsupported %s before preparing either backend", async (unsupportedId) => {
		const events: string[] = [];
		for (const id of ["openfoam", "su2"] as const) registerCfdBackend(fakeBackend(id, {
			events, support: id === unsupportedId ? "unsupported" : "qualified",
			reasons: id === unsupportedId ? ["Selected runtime is unavailable"] : [],
		}));
		await expect(compareCfd(input)).rejects.toMatchObject({
			code: "unsupported-request", message: "Selected runtime is unavailable",
		});
		expect(events).toEqual(["openfoam:validate", "su2:validate"]);
	});

	test("comparison allows two diagnostic-only backends in experimental mode without claiming qualification", async () => {
		registerCfdBackend(fakeBackend("openfoam", { support: "diagnostic-only" }));
		registerCfdBackend(fakeBackend("su2", { support: "diagnostic-only" }));
		const compared = await compareCfd(input);
		expect(compared.runs.map((run) => [run.backend, run.support])).toEqual([
			["openfoam", "diagnostic-only"],
			["su2", "diagnostic-only"],
		]);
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

	test("comparison awaits the first result observer before preparing the second backend", async () => {
		const events: string[] = [], requests: CfdRequest[] = [];
		registerCfdBackend(fakeBackend("openfoam", { events, requests }));
		registerCfdBackend(fakeBackend("su2", { events, requests }));
		const observed: CfdResult[] = [];
		await compareCfd(input, { onRun: async (run, request, index) => {
			expect(run.result.requestId).toBe(request.id);
			expect(index).toBe(observed.length);
			if (index === 0) expect(events).not.toContain("su2:prepare");
			await Promise.resolve(); events.push(`${run.backend}:saved`); observed.push(run.result);
		} });
		expect(observed.map(run => run.backend)).toEqual(["openfoam", "su2"]);
		expect(events.indexOf("openfoam:saved")).toBeLessThan(events.indexOf("su2:prepare"));
		expect(requests[0]).toBe(requests[1]);
	});

	test.each(["failure", "cancel", "save-failure"] as const)("comparison preserves the first observation on %s and does not retry", async mode => {
		const events: string[] = [], observed: CfdResult[] = [], controller = new AbortController();
		registerCfdBackend(fakeBackend("openfoam", { events }));
		registerCfdBackend(fakeBackend("su2", { events, ...(mode === "failure" ? { failExecute: new CfdError("launch-failure", "second backend failed") } : {}) }));
		await expect(compareCfd({ ...input, signal: controller.signal }, { onRun: async run => {
			observed.push(run.result);
			if (mode === "cancel") controller.abort();
			if (mode === "save-failure") throw new Error("storage failed");
		} })).rejects.toThrow(mode === "failure" ? "second backend failed" : mode === "cancel" ? "cancelled" : "storage failed");
		expect(observed.map(run => run.backend)).toEqual(["openfoam"]);
		if (mode !== "failure") expect(events).not.toContain("su2:prepare");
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


describe("neutral sequential CFD polar", () => {
	test("validates the whole sweep before preparing, then selects one backend for every point", async () => {
		const events: string[] = [], observed: CfdRequest[] = [], saved: string[] = [];
		const foam = fakeBackend("openfoam", { events });
		registerCfdBackend({ ...foam, validate: request => { events.push(`openfoam:validate:${request.alpha}`); return { supported: request.alpha < 6, reasons: ["angle outside evidence"] }; } });
		registerCfdBackend(fakeBackend("su2", { events }));
		const output = await runCfdSweep(input, [2, 7], { onRequest: request => observed.push(request), onPoint: async (solved, request) => {
			expect(events.filter(event => event === "su2:validate")).toHaveLength(2);
			expect(solved.backend).toBe("su2"); expect(solved.requestId).toBe(request.id); saved.push(solved.requestId);
		} });
		expect(events).not.toContain("openfoam:prepare"); expect(events.indexOf("su2:prepare")).toBeGreaterThan(events.lastIndexOf("su2:validate"));
		expect(output).toMatchObject({ backend: "su2", requestedPoints: 2, completedPoints: 2, cancelled: false, failures: [], remainingAlphas: [] });
		expect(observed.map(request => request.alpha)).toEqual([2, 7]); expect(new Set(saved).size).toBe(2);
	});
	test("an unsupported later angle prevents all execution for an explicit backend", async () => {
		const events: string[] = []; const backend = fakeBackend("su2", { events });
		registerCfdBackend({ ...backend, validate: request => ({ supported: request.alpha < 6, reasons: ["angle outside evidence"] }) });
		await expect(runCfdSweep({ ...input, backend: "su2" }, [2, 7])).rejects.toThrow("angle outside evidence");
		expect(events).toEqual([]);
	});
	test("cancellation between points retains completed accounting and never starts the next point", async () => {
		const events: string[] = [], controller = new AbortController(); registerCfdBackend(fakeBackend("su2", { events }));
		const output = await runCfdSweep({ ...input, backend: "su2", signal: controller.signal }, [1, 2, 3], { onPoint: () => { controller.abort(); } });
		expect(output).toMatchObject({ completedPoints: 1, cancelled: true, remainingAlphas: [2, 3], failures: [] });
		expect(events.filter(event => event === "su2:execute")).toHaveLength(1);
	});
	test("a solver failure stops the sequence without retry or backend fallback", async () => {
		const events: string[] = []; const backend = fakeBackend("su2", { events });
		registerCfdBackend({ ...backend, execute: async (prepared, emit) => {
			if (prepared.request.alpha === 2) throw new CfdError("timeout", "declared solver deadline expired");
			return backend.execute(prepared, emit);
		} });
		const output = await runCfdSweep({ ...input, backend: "su2" }, [1, 2, 3]);
		expect(output).toMatchObject({ completedPoints: 1, cancelled: false, remainingAlphas: [3], failures: [{ alpha: 2, error: "declared solver deadline expired" }] });
		expect(events.filter(event => event === "su2:prepare")).toHaveLength(2);
	});
	test("tutorial sweep is explicit and preserves the fixed unit-area contract", async () => {
		const events: string[] = []; registerCfdBackend(fakeBackend("openfoam", { events, support: "diagnostic-only" }));
		const requests: CfdRequest[] = [];
		const output = await runCfdSweep(input, [1, 2], { tutorial: true, onRequest: request => requests.push(request) });
		expect(output.completedPoints).toBe(2); expect(requests.every(request => request.backend === "openfoam" && request.reference.area === 1)).toBe(true);
		expect(events.indexOf("openfoam:prepare")).toBeGreaterThan(events.lastIndexOf("openfoam:validate"));
	});
	test("rejects invalid point budgets before probing", async () => {
		let probes = 0; const backend = fakeBackend("su2"); registerCfdBackend({ ...backend, probe: async signal => { probes++; return backend.probe(signal); } });
		for (const alphas of [[], Array(1001).fill(1), [1, Number.NaN]]) await expect(runCfdSweep({ ...input, backend: "su2" }, alphas)).rejects.toThrow();
		expect(probes).toBe(0);
	});
});

describe("CFD sweep evidence continuity", () => {
	test.each(["version", "setupRevision", "supportManifestRevision", "executablePaths"] as const)("a changed %s stops before preparing another point", async field => {
		const events: string[] = []; let changed = false; const backend = fakeBackend("su2", { events });
		registerCfdBackend({ ...backend, probe: async signal => {
			const report = await backend.probe(signal);
			return changed ? { ...report, [field]: field === "executablePaths" ? { SU2_CFD: "/other/SU2_CFD" } : "changed" } : report;
		} });
		const output = await runCfdSweep({ ...input, backend: "su2" }, [1, 2, 3], { onPoint: () => { changed = true; } });
		expect(output.completedPoints).toBe(1); expect(output.failures[0]).toMatchObject({ alpha: 2 }); expect(output.failures[0].error).toContain("changed during the polar");
		expect(output.remainingAlphas).toEqual([3]); expect(events.filter(event => event === "su2:prepare")).toHaveLength(1);
	});
	test("immutable queued geometry and angles survive mutations after the first point", async () => {
		const mutable = { ...input, geometry: { ...input.geometry, x: Array.from(input.geometry.x), y: Array.from(input.geometry.y) }, backend: "su2" as const };
		const angles = [1, 2], requests: CfdRequest[] = []; registerCfdBackend(fakeBackend("su2"));
		const output = await runCfdSweep(mutable, angles, { onRequest: request => requests.push(request), onPoint: () => { angles[1] = 99; mutable.geometry.y.fill(9); mutable.reynolds = 99; } });
		expect(output.completedPoints).toBe(2); expect(requests.map(request => request.alpha)).toEqual([1, 2]);
		expect(requests[0].geometry.digest).toBe(requests[1].geometry.digest); expect(requests[1].reynolds).toBe(1e6);
	});
	test("awaits result persistence before starting another native point", async () => {
		let saved = false; const backend = fakeBackend("su2");
		registerCfdBackend({ ...backend, prepare: async (request, capability, emit) => {
			if (request.alpha === 2) expect(saved).toBe(true);
			return backend.prepare(request, capability, emit);
		} });
		const output = await runCfdSweep({ ...input, backend: "su2" }, [1, 2], { onPoint: async () => { await Promise.resolve(); saved = true; } });
		expect(output.completedPoints).toBe(2);
	});
});
