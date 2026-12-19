import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCfdCommand, type CfdCommandDependencies } from "../../cli/commands/cfd";
import { createCfdProductCatalog } from "../../integrations/cfd/catalog";
import { createSu2LowSpeedConfig } from "../../integrations/cfd/su2/config";
import { createOpenFOAMLowSpeedCaseDefinition } from "../../integrations/cfd/openfoam/case";
import { createCfdResultStore } from "../../integrations/cfd/result-store";
import { createDependencyReport } from "../../integrations/deps/report";
import type { CollectedDependencyReport } from "../../integrations/deps/collector";
import { createCfdRequest, createCfdResult, CFD_BACKEND_PREFERENCES, CFD_PRESET_IDS, CFD_MESH_PRESET_IDS, type CfdRequestInput, type CfdResult } from "../../integrations/cfd/types";
import { ENGINES } from "../../core/engines";
import { generateBashCompletion } from "../../cli/completions/bash";
import { generateZshCompletion } from "../../cli/completions/zsh";
import { generateFishCompletion } from "../../cli/completions/fish";
import { generatePowerShellCompletion } from "../../cli/completions/powershell";

const report: CollectedDependencyReport = {
	...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"], observations: [] }),
	collection: { mode: "detect", status: "completed", unsettledDependencies: [] },
};

function result(input: CfdRequestInput): CfdResult {
	const request = createCfdRequest(input);
	const backend = input.backend === "su2" ? "su2" : "openfoam";
	return createCfdResult({
		requestId: request.id, backend, status: "completed", support: "qualified", CL: 0.5, CD: 0.01, CM: -0.02,
		convergence: { state: "converged", residuals: { p: 1e-7, U: 1e-7 }, forceWindowSamples: 100, windowSpan: { CL: 0.0001, CD: 0.00001, CM: 0.0001 }, reasons: [] },
		mesh: { cellCount: 12345, dimensionality: "2d", generator: "test-gmsh", digest: "test-mesh" },
		provenance: {
			aerotuiVersion: "test", aerotuiCommit: "test", backend, backendFamily: backend === "su2" ? "su2" : "foundation", backendVersion: "test-version",
			executable: "/test/solver", preset: request.preset, schemaVersion: 1, physicalContract: "test-contract",
			configDigest: "test-config", geometryDigest: request.geometry.digest, meshDigest: "test-mesh", meshGenerator: "test-gmsh",
			conditions: { alpha: request.alpha, reynolds: request.reynolds, mach: request.mach }, reference: request.reference,
			platform: "linux-x64", startedAt: "2026-09-07T00:00:00Z", finishedAt: "2026-09-07T00:00:02Z",
			command: ["test-solver"], exitCode: 0, exitSignal: null, supportManifestRevision: "test-manifest",
		},
	});
}

function harness(overrides: Partial<CfdCommandDependencies> = {}) {
	const text: string[] = [], errors: string[] = [], json: unknown[] = [], calls: { kind: string; input: CfdRequestInput }[] = [];
	const saved: CfdResult[] = [];
	const signals = new EventEmitter();
	const progress: string[] = [];
	const dependencies: CfdCommandDependencies = {
		async run(input) { calls.push({ kind: "owned", input }); return result(input); },
		async runTutorial(input) { calls.push({ kind: "tutorial", input }); return { ...result(input), support: "diagnostic-only" }; },
		async compare(input, options) {
			calls.push({ kind: "compare", input });
			expect(options?.backends).toEqual(["openfoam", "su2"]);
			const request = createCfdRequest(input); options?.onRequest?.(request);
			const runs = ["openfoam", "su2"].map(backend => {
				const r = createCfdResult({ ...result({ ...input, backend: backend as "openfoam" | "su2" }), requestId: request.id });
				return { backend: r.backend, result: r, convergence: r.convergence.state, support: r.support, runtimeMs: 2000, cellCount: r.mesh!.cellCount, model: "test-contract", mesh: "test-gmsh" };
			});
			for (let index = 0; index < runs.length; index++) await options?.onRun?.(runs[index], request, index);
			return { request, runs, deltas: [] };
		},
		async saveResult(value) { saved.push(value); return String(saved.length).padStart(32, "0"); },
		async detect() { return report; },
		writeText(value) { text.push(value); }, writeError(value) { errors.push(value); }, writeJson(value) { json.push(value); },
		writeProgress(value) { progress.push(value); },
		signals,
		...overrides,
	};
	return { dependencies, text, errors, json, calls, signals, progress, saved };
}

describe("shared CFD CLI command", () => {
	test("omitting backend and preset uses the labelled tutorial diagnostic with unit area", async () => {
		const h = harness();
		expect(await runCfdCommand(["run", "NACA 0012"], {}, h.dependencies)).toBe(0);
		expect(h.calls).toHaveLength(1);
		expect(h.calls[0]).toMatchObject({ kind: "tutorial", input: { backend: "openfoam", preset: "low-speed-steady", mesh: "medium", mach: 0, reference: { area: 1 } } });
		expect(h.text.join("\n")).toContain("tutorial diagnostic");
		expect(h.text.join("\n")).toContain("Support: diagnostic-only");
		expect(h.text.join("\n")).toContain("Transitions: upper n/a, lower n/a");
	});

	test.each([...CFD_BACKEND_PREFERENCES])("explicit %s uses owned orchestration with exact conditions", async backend => {
		const h = harness();
		expect(await runCfdCommand(["run", "NACA 2412"], { backend, preset: "low-speed-steady", mesh: "fine", alpha: "-2", re: "6e6", mach: "0.15", chord: "2", iterations: "4500" }, h.dependencies)).toBe(0);
		expect(h.calls[0]).toMatchObject({ kind: "owned", input: { backend, preset: "low-speed-steady", mesh: "fine", alpha: -2, reynolds: 6e6, mach: 0.15, chord: 2, iterations: 4500 } });
		expect(h.calls[0].input.reference).toBeUndefined();
		expect(h.text.join("\n")).toContain(`Backend: ${backend === "su2" ? "su2" : "openfoam"}`);
	});

	test("preset alone opts into owned auto selection", async () => {
		const h = harness();
		await runCfdCommand(["run", "NACA 0012"], { preset: "compressible-steady" }, h.dependencies);
		expect(h.calls[0]).toMatchObject({ kind: "owned", input: { backend: "auto", preset: "compressible-steady" } });
	});

	test.each(["openfoam", "su2"] as const)("default owned conditions pass the real %s physical configuration", async backend => {
		const h = harness({ async run(input) {
			const request = createCfdRequest(input);
			if (backend === "openfoam") createOpenFOAMLowSpeedCaseDefinition(request, "foundation");
			else createSu2LowSpeedConfig(request);
			expect(input.mach).toBe(0.15);
			return result(input);
		} });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend, preset: "low-speed-steady" }, h.dependencies)).toBe(0);
		expect(h.errors).toEqual([]);
	});

	test("compare requests the two backends and excludes geometry and histories from JSON", async () => {
		const h = harness();
		expect(await runCfdCommand(["compare", "NACA 0012"], { preset: "low-speed-steady", json: true }, h.dependencies)).toBe(0);
		expect(h.calls[0].kind).toBe("compare");
		const output = JSON.stringify(h.json[0]);
		expect(output).toContain('"backend":"su2"');
		expect(output).not.toContain('"coefficientHistory"');
		expect(output).not.toContain('"geometry":');
		expect(output).toContain('"topTransition":null');
		expect(output).toContain('"status":"completed"');
		expect(h.saved).toHaveLength(2);
		expect(output).toContain('"resultId":"00000000000000000000000000000001"');
	});

	test.each([false, true])("a later comparison failure retains the persisted first result (JSON=%s)", async json => {
		let h: ReturnType<typeof harness>;
		h = harness({ compare: async (input, options) => {
			const request = createCfdRequest(input); options?.onRequest?.(request);
			const r = createCfdResult({ ...result(input), requestId: request.id });
			await options?.onRun?.({ backend: r.backend, result: r, convergence: r.convergence.state, support: r.support, runtimeMs: 2000, cellCount: 12345, model: "SA", mesh: "Gmsh" }, request, 0);
			expect(h.saved).toHaveLength(1); throw new Error("SU2 failed to launch");
		} });
		expect(await runCfdCommand(["compare", "NACA 0012"], { json }, h.dependencies)).toBe(1);
		const output = json ? JSON.stringify(h.json[0]) : h.text.join("\n");
		expect(output).toContain("SU2 failed to launch"); expect(output).toContain("00000000000000000000000000000001");
		if (json) { expect(h.json).toHaveLength(1); expect(h.json[0]).toMatchObject({ status: "incomplete", cancelled: false, deltas: [] }); }
		else expect(output).toContain("Comparison incomplete");
		expect(h.signals.listenerCount("SIGINT")).toBe(0);
	});

	for (const timing of ["during-save", "after-save"] as const) test.each([["SIGINT", 130], ["SIGTERM", 143]] as const)(`%s ${timing} retains comparison evidence and waits for cleanup`, async (signal, exitCode) => {
		const signals = new EventEmitter(); let persisted = false, cleaned = false;
		const h = harness({ signals,
			saveResult: async () => {
				if (timing === "during-save") signals.emit(signal);
				await Promise.resolve(); persisted = true; return "b".repeat(32);
			},
			compare: async (input, options) => {
				const request = createCfdRequest(input); options?.onRequest?.(request);
				const r = createCfdResult({ ...result(input), requestId: request.id });
				await options?.onRun?.({ backend: r.backend, result: r, convergence: r.convergence.state, support: r.support, runtimeMs: 2000, cellCount: 12345, model: "SA", mesh: "Gmsh" }, request, 0);
				if (timing === "after-save") signals.emit(signal);
				expect(request.signal.aborted).toBe(true); expect(persisted).toBe(true);
				await new Promise(resolve => setTimeout(resolve, 5)); cleaned = true; throw new Error("Backend cancelled");
			},
		});
		expect(await runCfdCommand(["compare", "NACA 0012"], { json: true }, h.dependencies)).toBe(exitCode);
		expect(cleaned).toBe(true); expect(h.json).toHaveLength(1);
		expect(h.json[0]).toMatchObject({ status: "incomplete", cancelled: true, deltas: [], runs: [{ resultId: "b".repeat(32) }] });
		expect(h.signals.listenerCount("SIGINT")).toBe(0); expect(h.signals.listenerCount("SIGTERM")).toBe(0);
	});

	test.each([1, 2])("persistence failure for comparison backend %s preserves previously stored evidence", async failAt => {
		let saved = 0;
		const h = harness({ saveResult: async () => { if (++saved === failAt) throw new Error("Storage full"); return "c".repeat(32); } });
		expect(await runCfdCommand(["compare", "NACA 0012"], { json: true }, h.dependencies)).toBe(1);
		if (failAt === 1) { expect(h.json).toHaveLength(0); expect(h.errors.join()).toContain("Storage full"); }
		else expect(h.json[0]).toMatchObject({ status: "incomplete", error: "Storage full", deltas: [], runs: [{ resultId: "c".repeat(32) }] });
	});

	test("the default comparison persistence produces readable shared result IDs", async () => {
		const h = harness(); const { saveResult: _saveResult, ...dependencies } = h.dependencies;
		expect(await runCfdCommand(["compare", "NACA 0012"], { json: true }, dependencies)).toBe(0);
		const output = h.json[0] as { runs: { resultId: string }[] };
		expect(output.runs).toHaveLength(2);
		const store = createCfdResultStore();
		const records = await Promise.all(output.runs.map(run => store.read(run.resultId)));
		expect(records.map(record => record.summary.backend)).toEqual(["openfoam", "su2"]);
		expect(records[0].summary.requestId).toBe(records[1].summary.requestId);
		expect(records.map(record => record.summary.CL)).toEqual([0.5, 0.5]);
	});

	test("completion, convergence and support are independent; an unconverged owned result exits nonzero", async () => {
		const h = harness({ async run(input) { const r = result(input); return { ...r, convergence: { ...r.convergence, state: "unconverged", reasons: ["lift has not stabilized"] } }; } });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend: "openfoam" }, h.dependencies)).toBe(1);
		const output = h.text.join("\n");
		expect(output).toContain("Process: completed");
		expect(output).toContain("Convergence: unconverged");
		expect(output).toContain("lift has not stabilized");
		expect(output).toContain("Support: qualified");
	});

	test("JSON bounds long histories without losing provenance or unknown-value semantics", async () => {
		const h = harness({ async run(input) {
			const r = result(input), values = new Float64Array(100_000).fill(0.01);
			return { ...r, CD: 0, coefficientHistory: { sample: values, CL: values, CD: values, CM: values } };
		} });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend: "su2", json: true }, h.dependencies)).toBe(0);
		const output = JSON.stringify(h.json[0]);
		expect(output.length).toBeLessThan(6000);
		expect(output).toContain('"coefficient":100000');
		expect(output).toContain('"liftToDrag":null');
		expect(output).toContain('"runtimeMs":2000');
		expect(output).toContain('"supportManifestRevision":"test-manifest"');
	});

	test("a wall-evidence downgrade is reflected in both output and exit status", async () => {
		const h = harness({ async run(input) {
			const r = result(input);
			return { ...r, provenance: { ...r.provenance, physicalContract: "su2-inc-rans-sa-low-speed-steady-v2" } };
		} });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend: "su2" }, h.dependencies)).toBe(1);
		expect(h.text.join("\n")).toContain("Support: diagnostic-only");
		expect(h.text.join("\n")).toContain("missing final wall y-plus measurements");
	});

	test("progress is bounded and never interleaved with machine-readable output", async () => {
		const run: CfdCommandDependencies["run"] = async (input, options) => {
			for (let i = 0; i <= 1000; i++) options?.emit?.({ backend: "su2", phase: "iterating", progress: i / 1000, message: `Iteration ${i}` });
			return result(input);
		};
		const human = harness({ run }), machine = harness({ run });
		await runCfdCommand(["run", "NACA 0012"], { backend: "su2" }, human.dependencies);
		await runCfdCommand(["run", "NACA 0012"], { backend: "su2", json: true }, machine.dependencies);
		expect(human.progress.length).toBeGreaterThan(1);
		expect(human.progress.length).toBeLessThanOrEqual(22);
		expect(machine.progress).toHaveLength(0);
		expect(machine.text).toHaveLength(0);
		expect(machine.json).toHaveLength(1);
	});

	test.each([
		{ backend: "bogus" }, { preset: "unknown" }, { mesh: "huge" }, { alpha: "2junk" }, { re: "Infinity" },
		{ iterations: "2.5" }, { mach: "-0.2" }, { chord: "0" },
	])("invalid options never reach orchestration: %j", async options => {
		const h = harness();
		expect(await runCfdCommand(["run", "NACA 0012"], options, h.dependencies)).toBe(1);
		expect(h.calls).toHaveLength(0);
		expect(h.errors).toHaveLength(1);
	});

	test("tutorial nonzero Mach rejects before capability probing with the existing boundary hint", async () => {
		const h = harness();
		expect(await runCfdCommand(["run", "NACA 0012"], { mach: "0.2" }, h.dependencies)).toBe(1);
		expect(h.calls).toHaveLength(0);
		expect(h.errors.join("\n")).toContain("Mach must be 0");
	});

	test("orchestrator rejection is printed exactly with no fallback", async () => {
		const h = harness({ async run() { throw new Error("Selected runtime has no qualifying evidence"); } });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend: "su2" }, h.dependencies)).toBe(1);
		expect(h.errors).toEqual(["Error: Selected runtime has no qualifying evidence"]);
		expect(h.calls).toHaveLength(0);
	});

	test.each([["SIGINT", 130], ["SIGTERM", 143]] as const)("%s waits for cleanup and removes listeners", async (signal, expectedCode) => {
		const signals = new EventEmitter();
		let cleaned = false;
		const h = harness({ signals, async run(input) {
			expect(signals.listenerCount(signal)).toBe(1);
			signals.emit(signal);
			expect(input.signal?.aborted).toBe(true);
			await new Promise(resolve => setTimeout(resolve, 5));
			cleaned = true;
			return result(input);
		} });
		expect(await runCfdCommand(["run", "NACA 0012"], { backend: "su2", json: true }, h.dependencies)).toBe(expectedCode);
		expect(cleaned).toBe(true);
		expect(h.json).toHaveLength(0);
		expect(signals.listenerCount("SIGINT")).toBe(0);
		expect(signals.listenerCount("SIGTERM")).toBe(0);
	});

	test("listing uses only routine dependency detection and preserves diagnostic IDs", async () => {
		const h = harness();
		expect(await runCfdCommand(["presets"], { json: true }, h.dependencies)).toBe(0);
		expect(h.calls).toHaveLength(0);
		const output = JSON.stringify(h.json[0]);
		for (const id of CFD_PRESET_IDS) expect(output).toContain(id);
		expect(output).toContain("naca0012-a10-re6e6");
		expect(h.signals.listenerCount("SIGINT")).toBe(0);
	});

	test("unscoped installation qualification cannot claim qualified support or enable unimplemented fidelities", () => {
		const detected = createDependencyReport({ platform: report.platform, observations: [
			{ id: "openfoam", state: "detected", path: "/test/foamRun", version: "13", checks: [],
				qualification: { status: "qualified", manifestRevision: "test", reasons: [] } },
			...(["gmsh", "gmshToFoam", "checkMesh"] as const).map(id => ({ id, state: "detected" as const, path: `/test/${id}`, checks: [] })),
		] });
		const catalog = createCfdProductCatalog(detected);
		expect(catalog[0].backends[0].support).toBe("diagnostic-only");
		expect(catalog[0].backends[0].selectable).toBe(true);
		expect(catalog[0].backends[1].selectable).toBe(false);
		for (const id of ["low-re-transition", "compressible-steady", "unsteady-separated"] as const) {
			const entry = catalog.find(p => p.id === id)!;
			expect(entry.backends[0].support).toBe("diagnostic-only");
			expect(entry.backends[0].selectable).toBe(true);
			expect(entry.backends[1].selectable).toBe(false);
		}
		const scale3d = catalog.find(p => p.id === "scale-resolving-3d")!;
		expect(scale3d.backends.every(backend => !backend.selectable && backend.support === "unsupported")).toBe(true);
		expect(scale3d.backends[0].reasons.join(" ")).toContain("3D mesh");
		const scoped = createDependencyReport({ platform: report.platform, observations: [
			...Object.values(detected.dependencies).filter(observation => observation.id !== "openfoam"),
			{ ...detected.dependencies.openfoam, qualification: { preset: "low-speed-steady", status: "qualified", manifestRevision: "test", reasons: [] } },
		] });
		const qualified = createCfdProductCatalog(scoped);
		expect(qualified[0].backends[0].support).toBe("qualified");
		expect(qualified[0].backends[0].selectable).toBe(true);
		// Qualification for low-speed-steady never leaks into the other regimes.
		expect(qualified.slice(1).every(preset => preset.backends[0].support !== "qualified")).toBe(true);
		expect(qualified.find(p => p.id === "scale-resolving-3d")!.backends[0].selectable).toBe(false);
	});

	test.each([generateBashCompletion, generateZshCompletion, generateFishCompletion, generatePowerShellCompletion])("completion choices share stable catalog values (%p)", generator => {
		const output = generator();
		for (const value of [...CFD_BACKEND_PREFERENCES, ...CFD_PRESET_IDS, ...CFD_MESH_PRESET_IDS, ...ENGINES.map(engine => engine.value)]) expect(output).toContain(value);
	});

	test.skipIf(!Bun.which("bash"))("Bash completes CFD backend values in a real shell", async () => {
		const script = generateBashCompletion() + `
_init_completion() { words=(aerotui cfd run 'NACA 0012' --backend s); cword=5; cur=s; prev=--backend; }
_aerotui_completions
printf '%s\\n' "\${COMPREPLY[@]}"
`;
		const child = Bun.spawn(["bash", "--noprofile", "--norc"], { stdin: new Blob([script]), stdout: "pipe", stderr: "pipe", timeout: 5000 });
		const output = await new Response(child.stdout).text();
		expect(await child.exited).toBe(0);
		expect(output.trim()).toBe("su2");
	});

	test.skipIf(!Bun.which("fish"))("Fish completes CFD presets in a real shell", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-cfd-fish-"));
		try {
			const script = join(root, "completions.fish");
			await writeFile(script, generateFishCompletion());
			const child = Bun.spawn(["fish", "--no-config", "-c", 'source "$argv[1]"; complete -C "aerotui cfd run \\"NACA 0012\\" --preset low-"', script], { stdout: "pipe", stderr: "pipe", timeout: 5000 });
			const output = await new Response(child.stdout).text();
			expect(await child.exited).toBe(0);
			expect(output).toContain("low-speed-steady");
			expect(output).toContain("low-re-transition");
		} finally { await rm(root, { recursive: true, force: true }); }
	});

	test.skipIf(!Bun.which("zsh"))("Zsh accepts the generated CFD completion syntax", async () => {
		const child = Bun.spawn(["zsh", "-n"], { stdin: new Blob([generateZshCompletion()]), stdout: "pipe", stderr: "pipe", timeout: 5000 });
		expect(await child.exited).toBe(0);
	});
});
