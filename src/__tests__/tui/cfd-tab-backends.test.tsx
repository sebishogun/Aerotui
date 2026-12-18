import { afterEach, expect, test, mock, spyOn } from "bun:test";
import { readFile } from "node:fs/promises";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import { createDependencyReport } from "../../integrations/deps/report";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";
import { createCfdRequest, createCfdResult, type CfdResult } from "../../integrations/cfd/types";
import { cfdFixture } from "../mcp/cfd-fixture";
import * as foamService from "../../integrations/openfoam/service";
import { Layout } from "../../tui/components/Layout";
import { CfdTab } from "../../tui/tabs/CfdTab";
import { createCfdControlsStore, type CfdControlsStore, type CfdControlsDependencies } from "../../tui/stores/cfdControlsStore";
import { closeHelp, closeSetup, deselectPanel, focusAndEngagePanel, openHelp, selectAirfoil, setActiveTab, setDisplayMode, setInputMode, setReynolds, state } from "../../tui/stores/appStore";
import { handleAnalysisGraphicsChord } from "../../tui/analysis-graphics-keys";
import { readGmshPlanarMesh } from "../../integrations/cfd/mesh/planar";
import { getCfdMeshParameters } from "../../integrations/cfd/mesh/types";

const meshBytes = await readFile(new URL("../fixtures/cfd/gmsh/valid.msh", import.meta.url));

let setup: TestRendererSetup | undefined, store: CfdControlsStore | undefined;
function report(support: "qualified" | "diagnostic-only" | "unsupported" = "diagnostic-only"): CollectedDependencyReport {
	return { ...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"], observations:
		(["openfoam", "su2", "gmsh", "gmshToFoam", "checkMesh"] as const).map(id => ({ id, state: "detected", path: `/tools/${id}`, version: id === "su2" ? "8.5.0" : "13", checks: [],
			...(["openfoam", "su2"].includes(id) ? { qualification: { preset: "low-speed-steady", status: support, manifestRevision: "test", reasons: support === "qualified" ? [] : ["No qualified evidence for this runtime"] } as const } : {}) })) }),
		collection: { mode: "detect", status: "completed", unsettledDependencies: [] } };
}
function makeStore(overrides: Partial<CfdControlsDependencies> = {}) {
	const calls: string[] = [];
	const run: CfdControlsDependencies["run"] = async (input, options) => {
		calls.push("run"); const request = createCfdRequest(input); options.onRequest?.(request); const base = cfdFixture();
		return createCfdResult({ ...base, requestId: request.id, support: "diagnostic-only", convergence: { ...base.convergence, state: "unconverged", reasons: ["Pressure not settled"] } });
	};
	store = createCfdControlsStore({ detect: async () => report(), run, runTutorial: run, sweep: async () => { throw new Error("Unexpected fixture sweep"); },
		compare: async () => { calls.push("compare"); throw new Error("Unexpected fixture comparison"); }, save: async () => "f".repeat(32), ...overrides });
	return { store, calls, run };
}
async function mount(width = 120, height = 40) {
	setDisplayMode("braille");
	setActiveTab("cfd"); selectAirfoil(generateNACA4("0012")); setReynolds(1e6); deselectPanel();
	setup = await testRender(() => { const tab = CfdTab(store!); return <Layout leftPanel={tab.browser} centerPanel={tab.main} rightPanel={tab.results} tabBar={<text>Tabs</text>} statusBar={<text>Status</text>} />; }, { width, height });
	await settle();
}
async function settle() { await setup!.flush(); await new Promise(resolve => setTimeout(resolve, 10)); await setup!.flush(); }
function press(sequence: string) { const key = parseKeypress(sequence, { useKittyKeyboard: true }); if (!key) throw new Error(`Bad key ${sequence}`); setup!.renderer.keyInput.processParsedKey(key); }
afterEach(async () => { mock.restore(); setup?.renderer.destroy(); setup = undefined; await store?.dispose(); store = undefined; setInputMode(false); closeHelp(); closeSetup(); deselectPanel(); });

for (const [width, height] of [[80, 24], [120, 40]]) test(`${width}x${height}: unsupported controls remain visible and no solve starts`, async () => {
	const h = makeStore({ detect: async () => report("unsupported") }); await mount(width, height);
	const frame = setup!.captureCharFrame(); expect(frame).toContain("Backend: Auto"); expect(frame).toContain("Low-speed steady");
	expect(frame).toContain("openfoam 13"); expect(frame).toContain("su2 8.5.0"); expect(frame).toContain("unsupported");
	// Wrapped action hints must retain separate rows in the narrow right panel.
	const rows = frame.split("\n");
	expect(rows.findIndex(row => row.includes("CFD actions"))).toBeGreaterThan(-1);
	expect(rows.findIndex(row => row.includes("r: run point"))).toBeGreaterThan(rows.findIndex(row => row.includes("CFD actions")));
	expect(rows.findIndex(row => row.includes("p: polar"))).toBeGreaterThan(rows.findIndex(row => row.includes("r: run point")));
	press("r"); await settle(); expect(h.calls).toEqual([]); expect(store!.error()).toContain("No qualified evidence");
	press("b"); await settle(); expect(store!.settings().backend).toBe("openfoam");
});

test("detected diagnostic-only backends display experimental notice and can start an owned run", async () => {
	const h = makeStore({ detect: async () => report("diagnostic-only") }); await mount(120, 40);
	const frame = setup!.captureCharFrame();
	expect(frame).toContain("openfoam 13"); expect(frame).toContain("su2 8.5.0"); expect(frame).toContain("diagnostic-only");
	expect(frame).toContain("Experimental: runnable in diagnostic-only mode");
	press("r"); await settle(); expect(h.calls).toEqual(["run"]);
});

test("compact CFD actions are keyboard reachable only while Results is engaged", async () => {
	makeStore(); await mount(80, 24);
	const first = setup!.captureCharFrame();
	expect(first).toContain("CFD actions");
	expect(first).not.toContain(":foam <path>");
	focusAndEngagePanel("results");
	for (let page = 0; page < 4; page++) press("\u001b[6~");
	await settle();
	expect(setup!.captureCharFrame()).toContain(":foam <path>");

	openHelp();
	const blocked = setup!.captureCharFrame();
	press("\u001b[5~"); await settle();
	expect(setup!.captureCharFrame()).toBe(blocked);
	closeHelp();
	for (let page = 0; page < 4; page++) press("\u001b[5~");
	await settle();
	expect(setup!.captureCharFrame()).toContain("CFD actions");
	expect(store!.running()).toBe(false);
});

// This complete mesh journey spans many frame-settle cycles. Give the journey
// a bounded integration deadline; each OpenTUI flush keeps its own frame budget.
for (const [width, height] of [[80, 24], [120, 40]]) test(`${width}x${height}: mesh controls draw, navigate, reuse and invalidate the selected preview`, async () => {
	let prepared = 0, released = 0;
	const h = makeStore({ prepareMesh: async request => {
		prepared++;
		return { geometry: request.geometry, chord: request.chord, preset: request.mesh, contextKey: request.id,
			source: { geometryDigest: request.geometry.digest, chord: request.chord, preset: request.mesh, scriptDigest: "f".repeat(64),
				meshPath: "/owned/airfoil.msh", meshDigest: readGmshPlanarMesh(meshBytes).inspection.digest, generatorVersion: "AeroTUI C-grid 1" },
			mesh: readGmshPlanarMesh(meshBytes), release: async () => { released++; },
			files: { generatorVersion: "AeroTUI C-grid 1", specPath: "/owned/airfoil.mesh.json", meshPath: "/owned/airfoil.msh", scriptDigest: "f".repeat(64), parameters: getCfdMeshParameters(request.mesh, request.chord) } };
	} });
	await mount(width, height); press("m"); await settle();
	let frame = setup!.captureCharFrame();
	expect(frame).toContain("Mesh · medium"); expect(frame).toContain("2D section"); expect(frame).toContain("Mesh controls");
	expect(frame).toMatch(/[\u2801-\u28ff]/); expect(state.selectedPanel).toBe("main");
	expect(h.calls).toEqual([]); expect(prepared).toBe(1);
	const initial = frame;
	press("+"); press("l"); await settle(); expect(setup!.captureCharFrame()).not.toBe(initial);
	press("\u001b[5~"); await settle(); expect(setup!.captureCharFrame()).toContain("0.08 m");
	press("\u001b[6~"); press("c"); await settle(); expect(setup!.captureCharFrame()).toContain("Ratio 1");
	press("g"); await settle(); expect(setup!.captureCharFrame()).toContain("Ratio 1");
	openHelp(); press("m"); expect(prepared).toBe(1); closeHelp();
	press("m"); await settle(); expect(setup!.captureCharFrame()).toContain("CFD actions");
	press("m"); await settle(); expect(prepared).toBe(1); expect(setup!.captureCharFrame()).toContain("Mesh controls");
	press("M"); await settle(); expect(prepared).toBe(2); expect(released).toBe(1);
	selectAirfoil(generateNACA4("2412")); await settle();
	frame = setup!.captureCharFrame(); expect(frame).toContain("NACA 2412"); expect(frame).not.toContain("Mesh · medium"); expect(released).toBe(2);
	press("m"); await settle(); press("u"); await settle(); expect(store!.meshPreview()).toBeNull(); expect(released).toBe(3);
	press("m"); await settle(); press("i"); closeSetup(); await settle(); expect(store!.meshPreview()).toBeNull(); expect(released).toBe(4);
	press("m"); await settle();
	const edited = generateNACA4("2412"); edited.coordinates!.y[10] += 0.001;
	selectAirfoil(edited); await settle(); expect(store!.meshPreview()).toBeNull(); expect(released).toBe(5);
}, 30_000);

test("the tab renders immediately while setup is pending and never replaces controls with a loading screen", async () => {
	let release!: (value: CollectedDependencyReport) => void; const pending = new Promise<CollectedDependencyReport>(done => { release = done; });
	makeStore({ detect: () => pending }); await mount(80, 24);
	try { const frame = setup!.captureCharFrame(); expect(frame).toContain("Backend: Auto"); expect(frame).toContain("Checking CFD tools"); expect(frame).not.toContain("Loading CFD"); }
	finally { release(report()); await settle(); }
});

test("modal and input editing guards protect backend selection and comparison", async () => {
	const h = makeStore({ detect: async () => report("unsupported") }); await mount();
	setInputMode(true); press("b"); press("B"); expect(store!.settings().backend).toBe("auto");
	setInputMode(false); openHelp(); press("b"); press("B"); expect(store!.settings().backend).toBe("auto"); expect(h.calls).toEqual([]);
	closeHelp(); press("B"); await settle(); expect(h.calls).toEqual([]); expect(store!.error()).toContain("No qualified evidence");
});

test("running ownership blocks edits and Escape waits for cleanup while preserving the TUI", async () => {
	let release!: (result: CfdResult) => void, requestId = ""; const pending = new Promise<CfdResult>(done => { release = done; });
	makeStore({ detect: async () => report("qualified"), run: async (input, options) => {
		const request = createCfdRequest(input); requestId = request.id; options.onRequest?.(request); options.emit?.({ phase: "meshing", message: "Building the selected airfoil mesh" }); return pending;
	} }); await mount(); press("r"); await settle();
	try {
		expect(store!.running()).toBe(true); expect(setup!.captureCharFrame()).toContain("Building the selected"); expect(setup!.captureCharFrame()).toContain("NACA 0012");
		press("b"); press("B"); focusAndEngagePanel("browser"); press("l"); expect(store!.settings().tutorial).toBe(false); expect(store!.settings().backend).toBe("auto");
		press("\u001b"); await settle(); expect(store!.running()).toBe(true); expect(store!.progress()?.message).toContain("cleanup"); expect(setup!.captureCharFrame()).toContain("Backend: Auto");
	} finally { release(createCfdResult({ ...cfdFixture(), requestId })); await settle(); }
	expect(store!.running()).toBe(false); expect(store!.result()).toBeNull();
});

test("tutorial is explicit and a completed but unconverged result displays its true verdict", async () => {
	const h = makeStore(); await mount(); focusAndEngagePanel("browser"); press("l"); expect(store!.settings().tutorial).toBe(true);
	press("r"); await settle(); expect(h.calls).toEqual(["run"]); expect(store!.result()?.request.backend).toBe("openfoam");
	const frame = setup!.captureCharFrame(); expect(frame).toContain("unconverged"); expect(frame).toContain("Pressure not settled"); expect(frame).toContain("Transition top/bottom"); expect(frame).toContain("n/a");
	expect(frame).not.toContain("matches reference data"); expect(frame).not.toContain("L/D =");
});

test("setup shortcut opens the relevant feature; closing it refreshes support", async () => {
	let scans = 0; makeStore({ detect: async () => { scans++; return report(); } }); await mount();
	press("b"); press("b"); press("i"); expect(state.setupOpen).toBe(true); expect(state.setupFeature).toBe("su2");
	const before = scans; closeSetup(); await settle(); expect(scans).toBeGreaterThan(before);
});

test("global XFOIL graphics chords defer Shift+B to the CFD tab", () => {
	setActiveTab("cfd"); let calls = 0;
	expect(handleAnalysisGraphicsChord({ name: "b", shift: true }, { fetchBoundaryLayerData: () => { calls++; }, showCpPlot: async () => { calls++; return { isRunning: () => false }; }, showPolarPlot: async () => { calls++; return { isRunning: () => false }; }, setStatusMessage: () => { calls++; } })).toBe(false);
	expect(calls).toBe(0);
});


test("Shift+B displays both verdicts and model/mesh differences; field selection opens the SU2 VTU", async () => {
	const h = makeStore({ detect: async () => report("qualified"), compare: async (input, options) => {
		const request = createCfdRequest(input); options.onRequest?.(request);
		const runs = (["openfoam", "su2"] as const).map(backend => {
			const base = cfdFixture(); const result = createCfdResult({ ...base, requestId: request.id, backend, support: "qualified",
				convergence: { ...base.convergence, state: backend === "openfoam" ? "unconverged" : "converged", reasons: backend === "openfoam" ? ["Pressure not settled"] : [] },
				artifacts: [{ kind: "surface", format: "csv", path: "/case/surface.csv" }, { kind: "volume", format: "vtu", path: "/case/volume.vtu" }],
				provenance: { ...base.provenance, backend } });
			return { backend, result, convergence: result.convergence.state, support: result.support, runtimeMs: 1000, cellCount: 1234, model: `${backend} model`, mesh: `${backend} mesh` };
		});
		for (let index = 0; index < runs.length; index++) await options.onRun?.(runs[index], request, index);
		return { request, runs, deltas: [{ baseline: "openfoam", candidate: "su2", coefficients: { CL: 0.01, CD: 0.001, CM: 0.002 },
			convergence: { baseline: "unconverged", candidate: "converged" }, support: { baseline: "qualified", candidate: "qualified" }, runtimeMs: { baseline: 1000, candidate: 1000 }, cellCount: { baseline: 1234, candidate: 1234 },
			models: { baseline: "openfoam model", candidate: "su2 model" }, meshes: { baseline: "openfoam mesh", candidate: "su2 mesh" } }] };
	} });
	await mount(); press("B"); await settle(); expect(h.store.comparison()?.comparison.runs).toHaveLength(2);
	let frame = setup!.captureCharFrame(); expect(frame).toContain("Sequential backend comparison"); expect(frame).toContain("unconverged"); expect(frame).toContain("Models differ; meshes differ");
	press("]"); await settle(); frame = setup!.captureCharFrame(); expect(frame).toContain("Field source: su2");
	const launch = spyOn(foamService, "openInParaView").mockResolvedValue({ ok: true }); press("v"); await settle();
	expect(launch).toHaveBeenCalledWith("/case/volume.vtu", "artifact");
});

for (const [width, height] of [[80, 24], [120, 40]]) test(`${width}x${height}: a partial comparison shows its failure and retains the first result`, async () => {
	makeStore({ detect: async () => report("qualified"), compare: async (input, options) => {
		const request = createCfdRequest(input); options.onRequest?.(request);
		const base = cfdFixture();
		const result = createCfdResult({ ...base, requestId: request.id, backend: "openfoam", support: "qualified", provenance: { ...base.provenance, backend: "openfoam" } });
		await options.onRun?.({ backend: "openfoam", result, convergence: result.convergence.state, support: result.support, runtimeMs: 1000, cellCount: 1234, model: "SA", mesh: "Gmsh" }, request, 0);
		throw new Error("SU2 launch failed");
	} });
	await mount(width, height); press("B"); await settle();
	expect(store!.comparison()?.resultIds).toEqual(["f".repeat(32)]);
	const frame = setup!.captureCharFrame(); expect(frame).toContain("Comparison incomplete"); expect(frame).toContain("SU2 launch failed");
	expect(frame).not.toContain("ΔCL"); expect(store!.comparison()?.comparison.deltas).toEqual([]);
	press("]"); await settle(); expect(setup!.captureCharFrame()).toContain("openfoam");
});
