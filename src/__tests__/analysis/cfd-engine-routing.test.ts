import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyze, generatePolar } from "../../analysis/router";
import { AnalysisService } from "../../analysis";
import { generateNACA4 } from "../../core/airfoil";
import type { AnalysisConfig, EngineType } from "../../core/types";
import type { CfdBackend, CfdCapabilityReport } from "../../integrations/cfd/backend";
import { CfdError } from "../../integrations/cfd/errors";
import { clearCfdBackendsForTests, registerCfdBackend } from "../../integrations/cfd/registry";
import { createCfdResultStore } from "../../integrations/cfd/result-store";
import { createCfdResult, type CfdBackendId, type CfdRequest, type CfdResult, type CfdSupportState } from "../../integrations/cfd/types";

const airfoil = generateNACA4("0012");
const previousHome = process.env.AEROTUI_HOME;
let home: string;
let requests: CfdRequest[];
let probes: number;
let support: CfdSupportState;
let rejectedAlpha: number | undefined;
let execute: ((request: CfdRequest) => CfdResult | Promise<CfdResult>) | undefined;

function capability(id: CfdBackendId): CfdCapabilityReport {
	return { backend: id, detected: true, available: true, distributionFamily: id === "su2" ? "su2" : "foundation",
		version: "test", executablePaths: {}, solverFamilies: [], turbulenceModels: [], transitionModels: [], meshUtilities: [], fieldConverters: [],
		platform: "linux", architecture: "x64", support, testedVersionRange: "test", supportManifestRevision: "test",
		unsupportedReasons: support === "qualified" ? [] : ["This runtime tuple has no qualification evidence"] };
}
function result(request: CfdRequest, id: CfdBackendId): CfdResult {
	return createCfdResult({ requestId: request.id, backend: id, status: "completed", support, CL: 0.5, CD: 0.01, CM: -0.02,
		convergence: { state: "converged", residuals: { p: 1e-7, U: 1e-7 }, forceWindowSamples: 100, windowSpan: { CL: 1e-4, CD: 1e-5, CM: 1e-4 }, reasons: [] },
		coefficientHistory: { sample: new Float64Array([1, 2]), CL: new Float64Array([0.4, 0.5]), CD: new Float64Array([0.02, 0.01]), CM: new Float64Array([-0.01, -0.02]) },
		provenance: { aerotuiVersion: "test", aerotuiCommit: "test", backend: id, backendFamily: id === "su2" ? "su2" : "foundation", backendVersion: "test", executable: `/test/${id}`,
			preset: request.preset, schemaVersion: 1, physicalContract: "test-coefficient-contract", configDigest: "test", geometryDigest: request.geometry.digest, meshDigest: "test", meshGenerator: "test",
			conditions: { alpha: request.alpha, reynolds: request.reynolds, mach: request.mach }, reference: request.reference, platform: "linux-x64",
			startedAt: "2026-09-07T00:00:00.000Z", finishedAt: "2026-09-07T00:00:01.000Z", command: [id], exitCode: 0, exitSignal: null, supportManifestRevision: "test" } });
}
function backend(id: CfdBackendId): CfdBackend {
	return { id, displayName: id,
		async probe() { probes++; return capability(id); },
		validate(request) { return request.alpha === rejectedAlpha ? { supported: false, reasons: ["Requested alpha is outside the qualified envelope"] } : { supported: true, reasons: [] }; },
		async prepare(request) { return { backend: id, request, caseDir: join(home, "fake-case"), preparedAt: "2026-09-07T00:00:00.000Z" }; },
		async execute(prepared) { requests.push(prepared.request); return execute ? execute(prepared.request) : result(prepared.request, id); } };
}
beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "aerotui-cfd-routing-")); process.env.AEROTUI_HOME = home;
	requests = []; probes = 0; support = "qualified"; execute = undefined; rejectedAlpha = undefined;
	clearCfdBackendsForTests(); registerCfdBackend(backend("su2")); registerCfdBackend(backend("openfoam"));
});
afterEach(async () => {
	clearCfdBackendsForTests();
	if (previousHome === undefined) delete process.env.AEROTUI_HOME; else process.env.AEROTUI_HOME = previousHome;
	await rm(home, { recursive: true, force: true });
});

describe("generic CFD routing", () => {
	test("explicit SU2 uses the qualified steady contract and retains separate evidence", async () => {
		const value = await analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15 }, { engine: "su2" as EngineType, maxIterations: 4000 });
		expect(value.source).toBe("su2"); expect(value.converged).toBe(true);
		expect(requests).toHaveLength(1); expect(requests[0].preset).toBe("low-speed-steady"); expect(requests[0].mesh).toBe("medium");
		expect(requests[0].iterations).toBe(4000); expect(requests[0].mach).toBe(0.15);
		expect(Number.isNaN(value.Top_Xtr)).toBe(true); expect(Number.isNaN(value.Bot_Xtr)).toBe(true);
		expect(value.cfd?.support).toBe("qualified"); expect(value.cfd?.resultId).toMatch(/^[a-f0-9]{32}$/);
		const saved = await createCfdResultStore().read(value.cfd!.resultId);
		expect(saved.history.coefficient.rows).toHaveLength(2); expect("coefficientHistory" in value).toBe(false);
	});
	test("unsupported SU2 returns its support reason before any solve, while diagnostic-only runs honestly", async () => {
		support = "unsupported";
		await expect(analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15 }, { engine: "su2" as EngineType })).rejects.toThrow("This runtime tuple has no qualification evidence");
		expect(requests).toHaveLength(0);
		support = "diagnostic-only";
		const value = await analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15 }, { engine: "su2" as EngineType });
		expect(value.source).toBe("su2"); expect(value.cfd?.support).toBe("diagnostic-only");
	});
	test("OpenFOAM retains its explicit tutorial contract and diagnostic label", async () => {
		support = "diagnostic-only";
		const value = await analyze(airfoil, { alpha: 5, Re: 1e6 }, { engine: "openfoam" });
		expect(value.source).toBe("openfoam"); expect(value.cfd?.support).toBe("diagnostic-only");
		expect(requests[0].reference.area).toBe(1); expect(requests[0].mach).toBe(0);
	});
	test("an explicit polar validates every requested tuple before the first solve", async () => {
		rejectedAlpha = 3;
		await expect(generatePolar(airfoil, { start: 0, end: 3, step: 1 }, 1e6, { engine: "su2" as EngineType, Mach: 0.15 })).rejects.toThrow("outside the qualified envelope");
		expect(requests).toHaveLength(0);
	});
	test("generic result caching cannot bypass current CFD support", async () => {
		const service = new AnalysisService(), config: AnalysisConfig = { engine: "su2" as EngineType, Mach: 0.15 };
		expect((await service.analyze(airfoil, 5, 1e6, config)).source).toBe("su2");
		support = "unsupported";
		await expect(service.analyze(airfoil, 5, 1e6, config)).rejects.toThrow("no qualification evidence");
		expect(probes).toBeGreaterThanOrEqual(2); expect(requests).toHaveLength(1);
	});
});


describe("CFD coefficient lifecycle and physical inputs", () => {
	test.each(["openfoam", "su2"] as const)("%s preserves failed convergence separately from completion", async engine => {
		execute = request => createCfdResult({ ...result(request, engine), convergence: { ...result(request, engine).convergence, state: "unconverged", reasons: ["pressure did not settle"] } });
		const value = await analyze(airfoil, { alpha: 5, Re: 1e6, Mach: engine === "su2" ? 0.15 : 0 }, { engine });
		expect(value.converged).toBe(false);
		expect(value.cfd).toMatchObject({ status: "completed", convergence: "unconverged", reasons: ["pressure did not settle"] });
	});
	test.each(["openfoam", "su2"] as const)("%s rejects late output after cancellation", async engine => {
		const controller = new AbortController();
		execute = request => { expect(request.signal).toBe(controller.signal); controller.abort(); return result(request, engine); };
		await expect(analyze(airfoil, { alpha: 5, Re: 1e6, Mach: engine === "su2" ? 0.15 : 0 }, { engine, signal: controller.signal })).rejects.toThrow("cancelled");
		expect(await Bun.file(join(home, "cfd", "results")).exists()).toBe(false);
	});
	test.each(["openfoam", "su2"] as const)("%s cancels the active polar point and retains earlier completed evidence", async engine => {
		const controller = new AbortController();
		execute = request => { if (request.alpha === 2) controller.abort(); return result(request, engine); };
		const polar = await generatePolar(airfoil, { start: 0, end: 0, step: 1 }, 1e6, { engine, Mach: engine === "su2" ? 0.15 : 0, alphas: [3, 1, 2, 4], signal: controller.signal });
		expect(polar.cancelled).toBe(true); expect(polar.points.map(point => point.alpha)).toEqual([3, 1]);
		expect(polar.cfd?.remainingAlphas).toEqual([2, 4]); expect(polar.convergenceStats?.convergedPoints).toBe(2);
		expect(requests.map(request => request.alpha)).toEqual([3, 1, 2]);
		for (const point of polar.points) expect((await createCfdResultStore().read(point.cfd!.resultId)).summary.backend).toBe(engine);
	});
	test("a failed point and unattempted points cannot be reported as a complete polar", async () => {
		execute = request => { if (request.alpha === 2) throw new CfdError("missing-dependency", "Selected SU2 setup was removed"); return result(request, "su2"); };
		const polar = await generatePolar(airfoil, { start: 1, end: 3, step: 1 }, 1e6, { engine: "su2", Mach: 0.15 });
		expect(polar.cfd).toEqual({ requestedPoints: 3, completedPoints: 1, failures: [{ alpha: 2, error: "Selected SU2 setup was removed" }], remainingAlphas: [3] });
		expect(polar.points).toHaveLength(1); expect(requests).toHaveLength(2);
	});
	test("unconverged completed points retain their diagnostic evidence", async () => {
		execute = request => createCfdResult({ ...result(request, "su2"), convergence: { ...result(request, "su2").convergence, state: "unconverged", reasons: ["pressure did not settle"] } });
		const polar = await generatePolar(airfoil, { start: 0, end: 1, step: 1 }, 1e6, { engine: "su2", Mach: 0.15 });
		expect(polar.points).toHaveLength(2); expect(polar.convergenceStats).toEqual({ totalPoints: 2, convergedPoints: 0, failedAlphas: [0, 1] });
		expect(polar.cfd?.completedPoints).toBe(2); expect(polar.cfd?.remainingAlphas).toEqual([]);
	});
	test.each([{ Mach: 0 }, { Mach: 0.4 }, { Mach: NaN }, { Ncrit: 7 }, { xtrTop: 0.5 }, { xtrBot: 0.5 }])("rejects unsupported SU2 conditions before a probe: %j", async change => {
		await expect(analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15, ...change }, { engine: "su2" })).rejects.toThrow();
		expect(probes).toBe(0); expect(requests).toHaveLength(0);
	});
	test("keeps placeholder transition defaults unapplied and rejects inviscid CFD", async () => {
		await analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15, Ncrit: 9, xtrTop: 1, xtrBot: 1 }, { engine: "su2" });
		expect(requests[0].transition).toEqual({});
		await expect(analyze(airfoil, { alpha: 5, Re: 1e6, Mach: 0.15 }, { engine: "su2", viscous: false })).rejects.toThrow("viscous steady RANS");
	});
});


describe("generic CFD from the live TUI store", () => {
	test("Ctrl-C waits for solver cleanup and never publishes the cancelled point", async () => {
		const store = await import("../../tui/stores/appStore");
		const { handleGlobalCtrlCKey } = await import("../../tui/global-interrupt-keys");
		store.selectAirfoil(airfoil); store.setEngine("su2"); store.setMach(0.15); store.setViscousMode(true);
		let started!: () => void, finish!: () => void, requestSignal: AbortSignal | undefined;
		const pending = new Promise<void>(resolve => { started = resolve; });
		const cleanup = new Promise<void>(resolve => { finish = resolve; });
		execute = async request => { requestSignal = request.signal; started(); await cleanup; return result(request, "su2"); };
		const running = store.runQuickAnalysis();
		await pending;
		let exits = 0;
		const key = { name: "c", ctrl: true, stopPropagation() {} };
		expect(handleGlobalCtrlCKey(key, () => { exits++; })).toBe(true);
		expect(requestSignal?.aborted).toBe(true);
		handleGlobalCtrlCKey(key, () => { exits++; });
		expect(exits).toBe(0); expect(store.state.loading).toBe(true);
		finish(); await running;
		expect(store.state.currentResult).toBeNull(); expect(store.state.loading).toBe(false);
		handleGlobalCtrlCKey(key, () => { exits++; }); expect(exits).toBe(1);
		store.setEngine("auto"); store.setMach(0);
	});
	test("changing flow conditions cancels the obsolete solve without publishing its result", async () => {
		const store = await import("../../tui/stores/appStore");
		store.selectAirfoil(airfoil); store.setEngine("su2"); store.setMach(0.15); store.setViscousMode(true);
		let started!: () => void, requestSignal: AbortSignal | undefined;
		const pending = new Promise<void>(resolve => { started = resolve; });
		execute = async request => {
			requestSignal = request.signal; started();
			await new Promise<void>(resolve => request.signal.addEventListener("abort", () => resolve(), { once: true }));
			return result(request, "su2");
		};
		const running = store.runQuickAnalysis(); await pending;
		store.setMach(0.2); await running;
		expect(requestSignal?.aborted).toBe(true); expect(store.state.currentResult).toBeNull(); expect(store.state.loading).toBe(false);
		store.setEngine("auto"); store.setMach(0);
	});
});

describe("CFD sweep consumers", () => {
	test("finite unconverged evidence cannot supply characteristics or a stall verdict", async () => {
		const { tryAnalyzePolar } = await import("../../core/polar");
		const { detectStall, getStallAnalysisSummary } = await import("../../analysis/stall-detection");
		const { cfdPolarFailure } = await import("../../core/cfd-status");
		execute = request => createCfdResult({ ...result(request, "su2"), CL: request.alpha === 1 ? 10 : 0.5,
			convergence: { ...result(request, "su2").convergence, state: "unconverged", reasons: ["forces not settled"] } });
		const polar = await generatePolar(airfoil, { start: 0, end: 2, step: 1 }, 1e6, { engine: "su2", Mach: 0.15 });
		expect(polar.points).toHaveLength(3); expect(polar.points[1].CL).toBe(10);
		expect(tryAnalyzePolar(polar)).toBeNull();
		expect(() => new AnalysisService().analyzePolar(polar)).toThrow("Not enough valid points");
		expect(detectStall(polar)).toBeNull();
		expect(getStallAnalysisSummary(polar)).toContain("Stall analysis unavailable");
		expect(cfdPolarFailure(polar)).toContain("forces not settled");
	});
	test("Mach sweeps reject an unsupported later condition before solving any point", async () => {
		await expect(new AnalysisService().generateMachSweep(airfoil, 5, 1e6, { min: 0.1, max: 0.4, step: 0.1 }, { engine: "su2" })).rejects.toThrow("Mach must");
		expect(probes).toBe(0); expect(requests).toHaveLength(0);
	});
	test("Re sweeps retain exact unfinished conditions after cancellation", async () => {
		const controller = new AbortController();
		execute = request => { if (request.reynolds > 1e6) controller.abort(); return result(request, "su2"); };
		const polar = await new AnalysisService().generateReSweep(airfoil, 5, { min: 1e6, max: 4e6, points: 3 }, 0.15, { engine: "su2", signal: controller.signal });
		expect(polar.cancelled).toBe(true); expect(polar.source).toBe("su2"); expect(polar.sweepVar).toBe("re");
		expect(polar.points).toHaveLength(1); expect(polar.points[0].Re).toBeCloseTo(1e6);
		expect(polar.cfd?.remainingConditions).toHaveLength(2);
		expect(polar.cfd?.remainingConditions?.[0].Re).toBeCloseTo(2e6);
		expect(polar.cfd?.remainingConditions?.[1].Re).toBeCloseTo(4e6);
		expect(Number.isNaN(polar.Ncrit)).toBe(true);
	});
	test("TUI batch cancellation stops later airfoils and waits for active cleanup", async () => {
		const store = await import("../../tui/stores/appStore");
		store.setEngine("su2"); store.setMach(0.15); store.setViscousMode(true);
		let started!: () => void, finish!: () => void, aborted = false;
		const pending = new Promise<void>(resolve => { started = resolve; });
		const cleanup = new Promise<void>(resolve => { finish = resolve; });
		execute = async request => {
			request.signal.addEventListener("abort", () => { aborted = true; }, { once: true });
			started(); await cleanup; return result(request, "su2");
		};
		const running = store.runBatchPolarAnalysis([airfoil, generateNACA4("2412")]);
		await pending;
		expect(store.cancelCfdAnalysis()).toBe(true); expect(aborted).toBe(true); expect(store.state.loading).toBe(true);
		expect(store.cancelCfdAnalysis()).toBe(true);
		finish(); await running;
		expect(requests).toHaveLength(1); expect(store.state.currentPolar).toBeNull();
		expect(store.state.loading).toBe(false); expect(store.batchState.batchProgress).toBeNull();
		expect(store.cancelCfdAnalysis()).toBe(false);
		store.setEngine("auto"); store.setMach(0);
	});
});
