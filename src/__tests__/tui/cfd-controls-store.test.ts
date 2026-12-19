import { describe, expect, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { createCfdRequest, createCfdResult, type CfdRequestInput, type CfdRequest, type CfdBackendId } from "../../integrations/cfd/types";
import type { CfdComparisonRun } from "../../integrations/cfd/orchestrator";
import { createDependencyReport } from "../../integrations/deps/report";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";
import { cfdFixture } from "../mcp/cfd-fixture";
import { createCfdControlsStore, type CfdControlsDependencies } from "../../tui/stores/cfdControlsStore";

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function comparisonRun(request: CfdRequest, backend: CfdBackendId): CfdComparisonRun {
	const base = cfdFixture();
	const result = createCfdResult({ ...base, requestId: request.id, backend, support: "qualified", provenance: { ...base.provenance, backend } });
	return { backend, result, convergence: result.convergence.state, support: result.support, runtimeMs: 123, cellCount: 1000, model: `${backend}-model`, mesh: `${backend}-mesh` };
}
function report(version = "13", support: "qualified" | "diagnostic-only" | "unsupported" = "qualified"): CollectedDependencyReport {
	return { ...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"], observations:
		["openfoam", "su2", "gmsh", "gmshToFoam", "checkMesh"].map(id => ({ id: id as "openfoam" | "su2" | "gmsh" | "gmshToFoam" | "checkMesh", state: "detected", path: `/tools/${id}`, version, checks: [],
			...(["openfoam", "su2"].includes(id) ? { qualification: { preset: "low-speed-steady", status: support, manifestRevision: version, reasons: support === "qualified" ? [] : ["No evidence for this runtime"] } as const } : {}) })) }),
		collection: { mode: "detect", status: "completed", unsettledDependencies: [] } };
}
function harness(overrides: Partial<CfdControlsDependencies> = {}) {
	const calls: CfdRequestInput[] = [], saves: string[] = [];
	const run: CfdControlsDependencies["run"] = async (input, options) => {
		calls.push(input); const request = createCfdRequest(input); options.onRequest?.(request);
		options.emit?.({ phase: "iterating", message: "Iteration 200", progress: 0.1, backend: "su2" });
		const base = cfdFixture();
		return createCfdResult({ ...base, backend: "su2", requestId: request.id, support: "qualified", provenance: { ...base.provenance,
			backend: "su2", conditions: { alpha: request.alpha, reynolds: request.reynolds, mach: request.mach }, geometryDigest: request.geometry.digest } });
	};
	const store = createCfdControlsStore({ detect: async () => report(), run, runTutorial: run,
		compare: async () => { throw new Error("Comparison fixture required"); },
		save: async result => { saves.push(result.requestId); return String(saves.length).padStart(32, "0"); }, ...overrides });
	store.setAirfoil(generateNACA4("0012"));
	return { store, calls, saves, run };
}

describe("neutral CFD controls and ownership", () => {
	test("cycles explicit shared backends/fidelities without skipping unavailable choices", async () => {
		const { store } = harness({ detect: async () => report("missing", "unsupported") }); await store.refresh();
		expect(store.settings().backend).toBe("auto");
		for (const backend of ["openfoam", "su2", "auto"] as const) { expect(store.cycleBackend(1)).toBe(true); expect(store.settings().backend).toBe(backend); }
		expect(store.disabledReason()).toContain("No evidence for this runtime");
		store.cyclePreset(1); expect(store.settings().preset).toBe("low-re-transition");
		expect(store.disabledReason()).toBeNull(); // Implemented experimental regime is selectable when tools are detected.
		store.update({ preset: "scale-resolving-3d" });
		expect(store.disabledReason()).toContain("3D mesh");
		store.update({ preset: "low-speed-steady" }); expect(store.settings().preset).toBe("low-speed-steady");
	});
	test("editing and overlay guards do not change the selected backend", () => {
		const { store } = harness();
		for (const guard of [{ editing: true }, { modalOpen: true }]) expect(store.cycleBackend(1, guard)).toBe(false);
		expect(store.settings().backend).toBe("auto");
	});
	test("a stale refresh cannot replace a newer version or its disabled reasons", async () => {
		const old = deferred<CollectedDependencyReport>(), fresh = deferred<CollectedDependencyReport>(); let count = 0; const signals: AbortSignal[] = [];
		const { store } = harness({ detect: signal => { signals.push(signal); return ++count === 1 ? old.promise : fresh.promise; } });
		const first = store.refresh(), second = store.refresh();
		expect(signals[0].aborted).toBe(true); fresh.resolve(report("new", "unsupported")); await second;
		old.resolve(report("old")); await first;
		expect(store.report()?.dependencies.su2.version).toBe("new");
		expect(store.disabledReason()).toContain("No evidence for this runtime"); expect(store.detecting()).toBe(false);
	});
	test("unsupported owned choices are rejected before a solve; diagnostic-only and tutorial are runnable", async () => {
		const { store, calls } = harness({ detect: async () => report("13", "unsupported") }); await store.refresh();
		expect(await store.start()).toBe(false); expect(calls).toHaveLength(0);
		store.update({ tutorial: true }); expect(store.cycleBackend(1)).toBe(false);
		await store.start(); expect(calls[0]).toMatchObject({ backend: "openfoam", mach: 0, reference: { area: 1 } });

		const experimental = harness({ detect: async () => report("13", "diagnostic-only") });
		await experimental.store.refresh();
		expect(experimental.store.disabledReason()).toBeNull();
		expect(await experimental.store.start()).toBe(true);
		expect(experimental.calls).toHaveLength(1);
	});
	test("records the actual immutable request identity and persists the common result", async () => {
		const { store, calls, saves } = harness(); store.update({ backend: "su2", alpha: 7, mach: 0.2 });
		expect(await store.start()).toBe(true);
		expect(calls[0]).toMatchObject({ alpha: 7, mach: 0.2, backend: "su2" });
		expect(store.result()?.result.requestId).toBe(store.result()?.request.id);
		expect(store.result()?.resultId).toBe("1".padStart(32, "0"));
		expect(store.result()?.result.coefficientHistory.CL).toBeInstanceOf(Float64Array);
		expect(saves).toHaveLength(1); expect(store.running()).toBe(false);
	});
	test("captures inputs before asynchronous detection; mutation cancels instead of changing the request", async () => {
		const scan = deferred<CollectedDependencyReport>();
		const { store, calls } = harness({ detect: () => scan.promise });
		const running = store.start(); store.update({ alpha: 8 }); scan.resolve(report()); await running;
		expect(calls).toHaveLength(0); expect(store.result()).toBeNull(); expect(store.running()).toBe(false);
	});
	test("retains ownership throughout cancellation cleanup and suppresses late results/progress", async () => {
		const complete = deferred<ReturnType<typeof cfdFixture>>(); let input: CfdRequestInput | undefined, emit: Parameters<CfdControlsDependencies["run"]>[1]["emit"];
		const { store, saves } = harness({ run: async (request, options) => { input = request; options.onRequest?.(createCfdRequest(request)); emit = options.emit; return complete.promise; } });
		await store.refresh(); const running = store.start();
		await Promise.resolve(); expect(store.running()).toBe(true); expect(store.cycleBackend(1)).toBe(false);
		expect(store.cancel()).toBe(true); expect(store.cancel()).toBe(true); expect(input?.signal?.aborted).toBe(true);
		expect(await store.start()).toBe(false); expect(store.running()).toBe(true);
		emit?.({ phase: "iterating", message: "late progress" }); expect(store.progress()?.message).not.toBe("late progress");
		complete.resolve(cfdFixture()); await running;
		expect(store.result()).toBeNull(); expect(saves).toHaveLength(0); expect(store.running()).toBe(false); expect(store.cancel()).toBe(false);
	});
	test("geometry edits clear prior results and cancel an active operation", async () => {
		const { store } = harness(); await store.start(); expect(store.result()).not.toBeNull();
		store.setAirfoil(generateNACA4("2412")); expect(store.result()).toBeNull();
	});
	test("comparison prechecks both supported backends and shares run ownership", async () => {
		let compared = false;
		const { store } = harness({ detect: async () => report("13", "unsupported"), compare: async () => { compared = true; throw new Error("must not start"); } });
		await store.refresh(); expect(await store.start("comparison")).toBe(false); expect(compared).toBe(false);
		store.update({ tutorial: true }); expect(await store.start("comparison")).toBe(false); expect(compared).toBe(false);
	});
	test("re-entering with the same geometry retains results; changed coordinates invalidate them", async () => {
		const { store } = harness(); await store.start(); const saved = store.result();
		store.setAirfoil(generateNACA4("0012")); expect(store.result()).toBe(saved);
		store.update({ alpha: store.settings().alpha }); expect(store.result()).toBe(saved);
		const changed = generateNACA4("0012"); changed.coordinates!.y[10] += 0.0001;
		store.setAirfoil(changed); expect(store.result()).toBeNull();
	});
	test("a synchronous detection failure settles and a later retry can run", async () => {
		let count = 0;
		const { store } = harness({ detect: () => { if (++count === 1) throw new Error("Probe failed"); return Promise.resolve(report()); } });
		expect(await store.start()).toBe(false); expect(store.detecting()).toBe(false); expect(store.running()).toBe(false);
		expect(await store.start()).toBe(true); expect(count).toBe(2);
	});
	test("a changed installation invalidates results instead of relabelling old evidence", async () => {
		let version = "13"; const { store } = harness({ detect: async () => report(version) });
		await store.start(); expect(store.result()).not.toBeNull(); version = "14"; await store.refresh();
		expect(store.result()).toBeNull(); expect(store.report()?.dependencies.openfoam.version).toBe("14");
	});
	test("comparison persists both native identities and keeps their model/mesh data", async () => {
		const { store, saves } = harness({ compare: async (input, options) => {
			const request = createCfdRequest(input); options.onRequest?.(request);
			const runs = (["openfoam", "su2"] as const).map(backend => comparisonRun(request, backend));
			for (let index = 0; index < runs.length; index++) await options.onRun?.(runs[index], request, index);
			return { request, runs, deltas: [] };
		} });
		expect(await store.start("comparison")).toBe(true); expect(saves).toHaveLength(2);
		expect(store.comparison()?.resultIds).toHaveLength(2);
		expect(store.comparison()?.comparison.runs.map(run => run.model)).toEqual(["openfoam-model", "su2-model"]);
		expect(store.result()).toBeNull(); expect(store.running()).toBe(false);
	});
	test("a later comparison failure retains the first result ID and exposes the incomplete verdict", async () => {
		const { store, saves } = harness({ compare: async (input, options) => {
			const request = createCfdRequest(input); options.onRequest?.(request);
			await options.onRun?.(comparisonRun(request, "openfoam"), request, 0);
			throw new Error("SU2 failed to launch");
		} });
		expect(await store.start("comparison")).toBe(false);
		expect(saves).toHaveLength(1); expect(store.comparison()?.resultIds).toEqual(["1".padStart(32, "0")]);
		expect(store.comparison()?.status).toBe("failed"); expect(store.comparison()?.error).toContain("SU2 failed");
		expect(store.comparison()?.comparison.runs.map(run => run.backend)).toEqual(["openfoam"]);
		expect(store.comparison()?.comparison.deltas).toEqual([]); expect(store.running()).toBe(false);
	});
	test.each(["manual", "geometry", "settings", "setup", "dispose"] as const)("%s interrupt after the first comparison result preserves only current evidence", async kind => {
		const paused = deferred<void>(), cleanup = deferred<void>();
		let version = "13";
		const { store } = harness({ detect: async () => report(version), compare: async (input, options) => {
			const request = createCfdRequest(input); options.onRequest?.(request);
			await options.onRun?.(comparisonRun(request, "openfoam"), request, 0);
			paused.resolve(); await cleanup.promise;
			throw new Error("Comparison cancelled");
		} });
		const running = store.start("comparison"); await paused.promise; let closing: Promise<void> | undefined;
		try {
			expect(store.comparison()?.resultIds).toHaveLength(1);
			if (kind === "manual") store.cancel(); else if (kind === "geometry") store.setAirfoil(generateNACA4("2412"));
			else if (kind === "settings") store.update({ mach: 0.2 });
			else if (kind === "setup") { version = "14"; await store.refresh(); } else closing = store.dispose();
			expect(store.running()).toBe(true); expect(await store.start()).toBe(false);
		} finally { cleanup.resolve(); await running; await closing; }
		if (kind === "manual") {
			expect(store.comparison()?.resultIds).toHaveLength(1); expect(store.comparison()?.status).toBe("cancelled");
			expect(store.comparison()?.error).toContain("cancelled"); expect(store.comparison()?.comparison.deltas).toEqual([]);
		} else if (kind !== "dispose") expect(store.comparison()).toBeNull();
		else expect(store.comparison()?.status).toBe("running"); // No post-disposal publication.
	});
	test.each(["manual", "settings", "manual-then-settings", "dispose"] as const)("%s interrupt during comparison persistence handles ownership", async kind => {
		const saving = deferred<void>(), saved = deferred<void>(); let saveSignal: AbortSignal | undefined;
		const { store } = harness({ save: async (_result, signal) => { saveSignal = signal; saving.resolve(); await saved.promise; return "a".repeat(32); },
			compare: async (input, options) => {
				const request = createCfdRequest(input); options.onRequest?.(request);
				await options.onRun?.(comparisonRun(request, "openfoam"), request, 0); throw new Error("Comparison cancelled");
			} });
		const running = store.start("comparison"); await Promise.race([saving.promise, running]); let closing: Promise<void> | undefined;
		try {
			expect(saveSignal).toBeDefined();
			if (kind === "manual") store.cancel(); else if (kind === "settings") store.update({ alpha: 3 });
			else if (kind === "manual-then-settings") { store.cancel(); store.update({ alpha: 3 }); } else closing = store.dispose();
			expect(saveSignal?.aborted).toBe(kind !== "manual"); expect(store.running()).toBe(true);
		} finally { saved.resolve(); await running; await closing; }
		if (kind === "manual") { expect(store.comparison()?.resultIds).toEqual(["a".repeat(32)]); expect(store.comparison()?.status).toBe("cancelled"); }
		else expect(store.comparison()).toBeNull();
	});
	test("dispose waits for active solver cleanup and prevents subsequent work", async () => {
		const cleanup = deferred<ReturnType<typeof cfdFixture>>(); let signal: AbortSignal | undefined;
		const { store } = harness({ run: async input => { signal = input.signal; return cleanup.promise; } });
		await store.refresh(); const running = store.start(); await Promise.resolve();
		let disposed = false; const closing = store.dispose().then(() => { disposed = true; }); await Promise.resolve();
		expect(signal?.aborted).toBe(true); expect(disposed).toBe(false); expect(store.running()).toBe(true);
		cleanup.resolve(cfdFixture()); await closing; await running;
		expect(store.running()).toBe(false); expect(await store.start()).toBe(false); expect(store.result()).toBeNull();
	});
	test("an unconverged completion is retained as diagnostic evidence, not reported as accepted", async () => {
		const { store } = harness({ run: async (input, options) => {
			const request = createCfdRequest(input); options.onRequest?.(request); const base = cfdFixture();
			return createCfdResult({ ...base, requestId: request.id, convergence: { ...base.convergence, state: "unconverged", reasons: ["Pressure not settled"] } });
		} });
		expect(await store.start()).toBe(false); expect(store.result()?.result.convergence.state).toBe("unconverged");
		expect(store.error()).toContain("Pressure not settled");
	});
});

describe("neutral CFD polar ownership", () => {
	test("retains compact point evidence and result IDs without duplicating full histories", async () => {
		let h: ReturnType<typeof harness>;
		h = harness({ sweep: async (input, alphas, options) => {
			for (let index = 0; index < alphas.length; index++) {
				let actual = createCfdRequest({ ...input, alpha: alphas[index] });
				const solved = await h.run(actual, { ...options, onRequest: request => { actual = request; options.onRequest?.(request); } });
				await options.onPoint?.(solved, actual, index);
			}
			return { backend: "su2", requestedPoints: alphas.length, completedPoints: alphas.length, cancelled: false, failures: [], remainingAlphas: [] };
		} });
		expect(await h.store.start("polar", [1, 2])).toBe(true);
		const polar = h.store.polar()!;
		expect(polar.points.map(point => point.alpha)).toEqual([1, 2]); expect(polar.points.map(point => point.cfd?.resultId)).toEqual(["1".padStart(32, "0"), "2".padStart(32, "0")]);
		expect(polar.cfd).toMatchObject({ requestedPoints: 2, completedPoints: 2, remainingAlphas: [], failures: [] });
		expect(Number.isNaN(polar.Ncrit)).toBe(true); expect(Number.isNaN(polar.points[0].Top_Xtr)).toBe(true);
		expect("coefficientHistory" in polar.points[0]).toBe(false); expect(h.store.result()?.request.alpha).toBe(2);
	});
	test.each(["manual", "geometry", "settings"] as const)("%s cancellation waits for cleanup and handles completed points truthfully", async kind => {
		const paused = deferred<void>(), cleanup = deferred<void>(); let h: ReturnType<typeof harness>;
		h = harness({ sweep: async (input, alphas, options) => {
			let actual = createCfdRequest({ ...input, alpha: alphas[0] });
			const solved = await h.run(actual, { ...options, onRequest: request => { actual = request; options.onRequest?.(request); } });
			await options.onPoint?.(solved, actual, 0); paused.resolve(); await cleanup.promise;
			return { backend: "su2", requestedPoints: 3, completedPoints: 1, cancelled: true, failures: [], remainingAlphas: [2, 3] };
		} });
		const running = h.store.start("polar", [1, 2, 3]); await paused.promise;
		expect(h.store.polar()?.points).toHaveLength(1);
		if (kind === "manual") h.store.cancel(); else if (kind === "geometry") h.store.setAirfoil(generateNACA4("2412")); else h.store.update({ mach: 0.2 });
		expect(h.store.running()).toBe(true); expect(await h.store.start()).toBe(false);
		cleanup.resolve(); expect(await running).toBe(false); expect(h.store.running()).toBe(false);
		if (kind === "manual") {
			expect(h.store.polar()?.points).toHaveLength(1); expect(h.store.polar()?.cancelled).toBe(true); expect(h.store.polar()?.cfd?.remainingAlphas).toEqual([2, 3]);
			expect(h.store.error()).toContain("cancelled");
		} else { expect(h.store.polar()).toBeNull(); expect(h.store.result()).toBeNull(); }
	});
	test("snapshots the complete angle list before asynchronous setup detection", async () => {
		const scan = deferred<CollectedDependencyReport>(), angles = [1, 2]; let captured: readonly number[] = [];
		const { store } = harness({ detect: () => scan.promise, sweep: async (_input, alphas) => {
			captured = alphas; return { backend: "su2", requestedPoints: 2, completedPoints: 0, cancelled: false, failures: [{ alpha: 1, error: "solver unavailable" }], remainingAlphas: [2] };
		} });
		const running = store.start("polar", angles); angles[0] = 99; scan.resolve(report());
		expect(await running).toBe(false); expect(captured).toEqual([1, 2]); expect(store.polar()?.cfd?.failures[0].error).toBe("solver unavailable");
	});
});

test("an entirely completed but unconverged polar keeps evidence and fails acceptance", async () => {
	let h: ReturnType<typeof harness>;
	h = harness({ sweep: async (input, alphas, options) => {
		for (let index = 0; index < alphas.length; index++) {
			let actual = createCfdRequest({ ...input, alpha: alphas[index] });
			const base = await h.run(actual, { ...options, onRequest: request => { actual = request; options.onRequest?.(request); } });
			const solved = createCfdResult({ ...base, convergence: { ...base.convergence, state: "unconverged", reasons: ["Pressure not settled"] } });
			await options.onPoint?.(solved, actual, index);
		}
		return { backend: "su2", requestedPoints: 2, completedPoints: 2, cancelled: false, failures: [], remainingAlphas: [] };
	} });
	expect(await h.store.start("polar", [1, 2])).toBe(false); expect(h.store.polar()?.cfd?.completedPoints).toBe(2);
	expect(h.store.polar()?.convergenceStats?.convergedPoints).toBe(0); expect(h.store.error()).toContain("Pressure not settled");
	expect(h.store.polar()?.points.every(point => point.cfd?.reasons[0] === "Pressure not settled")).toBe(true);
});
