import { expect, test } from "bun:test";
import { createCfdDependencyProbe, type CfdDependencyProbeOptions } from "../../integrations/deps/cfd-probe";
import { getHostDependencyReport } from "../../integrations/deps/host-probe";
import type { OpenFOAMCapabilityProbeResult, OpenFOAMEnvironmentFacts } from "../../integrations/cfd/openfoam/probe";
import type { RunCommandTreeResult } from "../../integrations/process-runner";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const facts: OpenFOAMEnvironmentFacts = { activationScript: "/selected/etc/bashrc", project: "OpenFOAM", projectDir: "/selected/OpenFOAM-13", version: "13", tutorialsDir: "", executablePaths: { foamRun: "/selected/bin/foamRun", gmsh: "/selected/bin/gmsh", gmshToFoam: "/selected/bin/gmshToFoam", checkMesh: "/selected/bin/checkMesh", foamToVTK: "/selected/bin/foamToVTK" } };
const passed: OpenFOAMCapabilityProbeResult = { executableProbePassed: true, modelProbePassed: true, unsupportedReasons: [], modelEvidence: { iterations: 1, CL: 0, CD: 0.2, CM: 0 } };
const result = (stdout = ""): RunCommandTreeResult => ({ success: true, output: stdout, stdout, stderr: "", code: 0, signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false });
const detect = { mode: "detect" as const, signal: new AbortController().signal };
const verify = { ...detect, mode: "verify" as const };
const options: CfdDependencyProbeOptions = {
	detectOpenFOAM: async () => facts, openFOAMSetupKey: async () => "setup-1", openFOAMFingerprint: async () => "files-1",
	resolve: async () => ({ state: "missing", reason: "Not found on PATH" }),
	support: async () => ({ support: "unsupported", testedVersionRange: null, manifestRevision: "empty-reviewed-manifest", reasons: ["No qualified evidence"] }),
	executableFingerprint: async () => "executable-1",
};

test("OpenFOAM detection uses activated paths without running solver or mesh checks", async () => {
	let operations = 0;
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async () => { operations++; return passed; }, run: async () => { operations++; return result(); } });
	for (const id of ["openfoam", "gmshToFoam", "checkMesh", "foamToVTK"] as const) {
		const status = await probe(id, detect);
		expect(status.state).toBe("detected");
		expect(status.path).toBe(id === "openfoam" ? facts.executablePaths.foamRun : facts.executablePaths[id]);
	}
	expect(operations).toBe(0);
});

test("a missing activated utility stays distinct from an absent solver", async () => {
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => ({ ...facts, executablePaths: { foamRun: facts.executablePaths.foamRun } }) });
	expect((await probe("openfoam", detect)).state).toBe("detected");
	expect((await probe("checkMesh", detect)).state).toBe("missing");
});

test("a solver on PATH without activation is an activation issue", async () => {
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => null, resolve: async () => ({ state: "found", path: "/path/foamRun" }) });
	expect((await probe("openfoam", detect)).state).toBe("activation-required");
});

test("failed installation inspection does not assert that OpenFOAM is missing", async () => {
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => null });
	expect((await probe("openfoam", detect)).state).toBe("not-checked");
});

test("explicit solver and mesh-tool verification share one owned numerical case", async () => {
	let calls = 0;
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async () => { calls++; await Bun.sleep(15); return passed; } });
	const statuses = await Promise.all(["openfoam", "gmshToFoam", "checkMesh"].map(id => probe(id as "openfoam" | "gmshToFoam" | "checkMesh", verify)));
	expect(statuses.map(status => status.state)).toEqual(["operational", "operational", "operational"]);
	expect(calls).toBe(1);
	expect(statuses[0].qualification?.status).toBe("unsupported");
});

test("exit status without finite numerical evidence cannot establish operation", async () => {
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async () => ({ ...passed, modelEvidence: undefined }) });
	expect((await probe("openfoam", verify)).state).toBe("broken");
});

test("setup changes during an owned case reject its previously passing output", async () => {
	let key = "before";
	const probe = createCfdDependencyProbe({ ...options, openFOAMSetupKey: async () => key, verifyOpenFOAM: async () => { key = "after"; return passed; } });
	const status = await probe("openfoam", verify);
	expect(status.state).toBe("not-checked");
	expect(status.reason).toContain("changed");
});

test("a failed model case does not recommend reinstalling a detected solver", async () => {
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async () => ({ executableProbePassed: true, modelProbePassed: false, unsupportedReasons: ["invalid-mesh"] }) });
	const status = await probe("openfoam", verify);
	expect(status.state).toBe("broken");
	expect(status.path).toBe(facts.executablePaths.foamRun);
	expect(status.reason).toContain("model case");
});

test("field-export help does not count as an exported field", async () => {
	let argv: string[] = [];
	const probe = createCfdDependencyProbe({ ...options, run: async call => { argv = call.args; return result("Usage: foamToVTK [OPTIONS]"); } });
	const status = await probe("foamToVTK", verify);
	expect(status.state).toBe("detected");
	expect(status.reason).toContain("field export");
	expect(argv).toContain(facts.activationScript);
	expect(argv).toContain(facts.executablePaths.foamToVTK);
});

test("SU2 help/version evidence remains separate from an owned CFD solve", async () => {
	const probe = createCfdDependencyProbe({ ...options, resolve: async () => ({ state: "found", path: "/selected/SU2_CFD" }), run: async () => result("SU2 v8.5.0\nUsage: SU2_CFD") });
	const status = await probe("su2", verify);
	expect(status.state).toBe("detected");
	expect(status.version).toBe("8.5.0");
	expect(status.qualification?.status).toBe("unsupported");
});

test("the actual host report dispatches CFD identities to specialist evidence", async () => {
	const report = await getHostDependencyReport({ dependencies: ["openfoam"] }, { cfd: options });
	expect(report.dependencies.openfoam.state).toBe("detected");
	expect(report.dependencies.openfoam.version).toBe("13");
});

test("unknown probe modes cannot trigger a CFD operation", async () => {
	let calls = 0;
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => { calls++; return facts; } });
	await expect(probe("openfoam", { ...verify, mode: "unexpected" as "verify" })).rejects.toThrow("mode");
	expect(calls).toBe(0);
});

test("an unknown OpenFOAM family is incompatible even if it only exposes simpleFoam", async () => {
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => ({ ...facts, project: "fork", projectDir: "/fork", version: "custom", executablePaths: { simpleFoam: "/fork/simpleFoam" } }) });
	expect((await probe("openfoam", detect)).state).toBe("incompatible");
});

test("ParaView supplied by OpenFOAM is checked inside the selected activation", async () => {
	let argv: string[] = [];
	const probe = createCfdDependencyProbe({ ...options, detectOpenFOAM: async () => ({ ...facts, executablePaths: { ...facts.executablePaths, paraview: "/selected/paraview" } }), run: async call => { argv = call.args; return result("paraview version 5.13.3"); } });
	expect((await probe("paraview", verify)).state).toBe("detected");
	expect(argv).toContain(facts.activationScript);
	expect(argv).toContain("/selected/paraview");
});

test("a setup change during the bundled viewer check rejects stale evidence", async () => {
	let key = "before";
	const probe = createCfdDependencyProbe({ ...options, openFOAMSetupKey: async () => key, detectOpenFOAM: async () => ({ ...facts, executablePaths: { ...facts.executablePaths, paraview: "/selected/paraview" } }), run: async () => { key = "after"; return result("paraview version 5.13.3"); } });
	expect((await probe("paraview", verify)).state).toBe("not-checked");
});

test("Gmsh timeout remains inconclusive and removes its owned directory", async () => {
	let directory: string | undefined;
	const probe = createCfdDependencyProbe({ ...options, run: async call => { directory = call.cwd; return { ...result(), success: false, timedOut: true }; } });
	const status = await probe("gmsh", verify);
	expect(status.state).toBe("not-checked");
	expect(directory).toBeDefined();
	expect(await Bun.file(`${directory}/airfoil.geo`).exists()).toBe(false);
});

test("cancelling one shared model check leaves another reader running", async () => {
	const first = new AbortController();
	const second = new AbortController();
	let finish!: () => void;
	let started!: () => void;
	let ownedSignal: AbortSignal | undefined;
	const running = new Promise<void>(resolve => { started = resolve; });
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async (_facts, signal) => { ownedSignal = signal; started(); await new Promise<void>(resolve => { finish = resolve; }); return passed; } });
	const one = probe("openfoam", { ...verify, signal: first.signal });
	await running;
	const two = probe("checkMesh", { ...verify, signal: second.signal });
	// The second reader crosses several async identity checkpoints before subscribing.
	await Bun.sleep(0);
	first.abort();
	expect((await one).state).toBe("not-checked");
	expect(ownedSignal?.aborted).toBe(false);
	finish();
	expect((await two).state).toBe("operational");
});

test("last model-check cancellation waits for owned cleanup", async () => {
	const controller = new AbortController();
	let started!: () => void;
	let clean!: () => void;
	const running = new Promise<void>(resolve => { started = resolve; });
	const probe = createCfdDependencyProbe({ ...options, verifyOpenFOAM: async (_facts, signal) => { started(); await new Promise<void>(resolve => signal.addEventListener("abort", () => { clean = resolve; }, { once: true })); return passed; } });
	let settled = false;
	const pending = probe("openfoam", { ...verify, signal: controller.signal }).then(value => { settled = true; return value; });
	await running;
	controller.abort();
	await Bun.sleep(0);
	expect(settled).toBe(false);
	clean();
	expect((await pending).state).toBe("not-checked");
});

test("default owned OpenFOAM runner timeouts remain inconclusive", async () => {
	const probe = createCfdDependencyProbe({ ...options, run: async () => ({ ...result(), success: false, timedOut: true }) });
	expect((await probe("openfoam", verify)).state).toBe("not-checked");
});

test("replacing the viewer executable during verification invalidates its evidence", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-viewer-identity-"));
	const path = join(directory, "paraview");
	try {
		await writeFile(path, "original executable", { mode: 0o700 });
		const probe = createCfdDependencyProbe({ ...options, executableFingerprint: undefined, resolve: async () => ({ state: "found", path }), run: async () => { await writeFile(path, "replacement executable, different length"); return result("paraview version 5.13.3"); } });
		expect((await probe("paraview", verify)).state).toBe("not-checked");
	} finally { await rm(directory, { recursive: true, force: true }); }
});

test("a setup change inside the last asynchronous fingerprint check rejects the old result", async () => {
	let key = "before";
	let fingerprints = 0;
	const probe = createCfdDependencyProbe({ ...options, openFOAMSetupKey: async () => key, openFOAMFingerprint: async () => { if (++fingerprints === 4) key = "after"; return "same-files"; }, verifyOpenFOAM: async () => passed });
	expect((await probe("openfoam", verify)).state).toBe("not-checked");
});

test("an environment change inside final executable inspection rejects viewer evidence", async () => {
	const previous = process.env.LD_LIBRARY_PATH;
	let calls = 0;
	try {
		const probe = createCfdDependencyProbe({ ...options, resolve: async () => ({ state: "found", path: "/test/paraview" }), executableFingerprint: async () => { if (++calls === 2) process.env.LD_LIBRARY_PATH = "/synthetic/replacement"; return "same-file"; }, run: async () => result("paraview version 5.13.3") });
		expect((await probe("paraview", verify)).state).toBe("not-checked");
	} finally {
		if (previous === undefined) delete process.env.LD_LIBRARY_PATH;
		else process.env.LD_LIBRARY_PATH = previous;
	}
});
