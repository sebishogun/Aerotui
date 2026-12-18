import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { generateNACA4 } from "../../core/airfoil";
import type { CfdRequest } from "../../integrations/cfd/types";
import { readGmshPlanarMesh } from "../../integrations/cfd/mesh/planar";
import { getCfdMeshParameters } from "../../integrations/cfd/mesh/types";
import type { PreparedCfdMeshPreview } from "../../integrations/cfd/mesh/prepare-preview";
import { createDependencyReport } from "../../integrations/deps/report";
import { createCfdControlsStore, type CfdControlsDependencies, type CfdControlsStore } from "../../tui/stores/cfdControlsStore";
import type { RetainedGmshMesh } from "../../integrations/cfd/mesh/types";
import { createCfdRequest, createCfdResult } from "../../integrations/cfd/types";
import { cfdFixture } from "../mcp/cfd-fixture";

const bytes = await readFile(new URL("../fixtures/cfd/gmsh/valid.msh", import.meta.url));
const stores: CfdControlsStore[] = [];
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function artifact(request: CfdRequest, release: () => Promise<void>): PreparedCfdMeshPreview {
	return { geometry: request.geometry, chord: request.chord, preset: request.mesh, contextKey: request.id, release,
		source: { geometryDigest: request.geometry.digest, chord: request.chord, preset: request.mesh, scriptDigest: "f".repeat(64),
			meshPath: "/owned/airfoil.msh", meshDigest: readGmshPlanarMesh(bytes).inspection.digest, generatorVersion: "AeroTUI C-grid 1" },
		mesh: readGmshPlanarMesh(bytes), files: { specPath: "/owned/airfoil.mesh.json", meshPath: "/owned/airfoil.msh",
			generatorVersion: "AeroTUI C-grid 1", scriptDigest: "f".repeat(64), parameters: getCfdMeshParameters(request.mesh, request.chord) } };
}
function makeStore(overrides: Partial<CfdControlsDependencies> = {}) {
	let prepared = 0, released = 0, version = "4.15.2";
	const store = createCfdControlsStore({
		detect: async () => ({ ...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"],
			observations: [{ id: "gmsh", state: "detected", path: "/selected/gmsh", version, checks: [] }] }),
			collection: { mode: "detect", status: "completed", unsettledDependencies: [] } }),
		prepareMesh: async request => { prepared++; return artifact(request, async () => { released++; }); },
		run: async () => { throw new Error("Unexpected solver execution"); }, ...overrides,
	});
	stores.push(store); store.setAirfoil(generateNACA4("0012"));
	return { store, prepared: () => prepared, released: () => released, changeSetup: () => { version = "4.16.0"; } };
}
afterEach(async () => { await Promise.all(stores.splice(0).map(store => store.dispose())); });

const qualifiedDetection: CfdControlsDependencies["detect"] = async () => ({
	...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: ["openfoam", "su2"], observations:
		(["openfoam", "su2", "gmsh", "gmshToFoam", "checkMesh"] as const).map(id => ({ id, state: "detected", path: `/tools/${id}`, version: "test", checks: [],
			...(["openfoam", "su2"].includes(id) ? { qualification: { preset: "low-speed-steady", status: "qualified", manifestRevision: "fixture", reasons: [] } as const } : {}) })) }),
	collection: { mode: "detect", status: "completed", unsettledDependencies: [] },
});

test.each(["point", "polar", "comparison"] as const)("%s receives the retained mesh and input edits wait for its consumer cleanup", async kind => {
	const started = deferred<{ signal?: AbortSignal; mesh?: RetainedGmshMesh }>(), finish = deferred<void>();
	const wait = async (signal?: AbortSignal, mesh?: RetainedGmshMesh) => { started.resolve({ signal, mesh }); await finish.promise; throw new Error("Cancelled fixture consumer"); };
	const h = makeStore({ detect: qualifiedDetection,
		run: async (request, options) => wait(request.signal, options.retainedMesh),
		compare: async (request, options) => wait(request.signal, options.retainedMesh),
		sweep: async (request, _angles, options) => wait(request.signal, options.retainedMesh),
	});
	await h.store.refresh(); await h.store.prepareMesh(); const preview = h.store.meshPreview()!;
	const work = h.store.start(kind, kind === "polar" ? [1, 2] : undefined), observed = await started.promise;
	try {
		expect(observed.mesh).toBe(preview.source);
		h.store.update({ chord: 2 });
		expect(observed.signal?.aborted).toBe(true); expect(h.store.meshPreview()).toBeNull();
		expect(h.released()).toBe(0); expect(h.store.running()).toBe(true);
	} finally { finish.resolve(); await work; }
	expect(h.released()).toBe(1); expect(h.store.running()).toBe(false);
});

test("successful repeated points retain the preview and application disposal awaits deferred file removal", async () => {
	let calls = 0;
	const h = makeStore({ detect: qualifiedDetection, save: async () => "f".repeat(32), run: async (input, options) => {
		calls++; const request = createCfdRequest(input); options.onRequest?.(request);
		expect(options.retainedMesh).toBe(h.store.meshPreview()!.source);
		const base = cfdFixture(); return createCfdResult({ ...base, requestId: request.id });
	} });
	await h.store.refresh(); await h.store.prepareMesh();
	await h.store.start(); await h.store.start();
	expect(calls).toBe(2); expect(h.prepared()).toBe(1); expect(h.released()).toBe(0);
	await h.store.dispose(); expect(h.released()).toBe(1);

	const started = deferred<void>(), consumer = deferred<void>(), deletion = deferred<void>(); let deleted = false;
	const owned = makeStore({ detect: qualifiedDetection,
		prepareMesh: async request => artifact(request, async () => { await deletion.promise; deleted = true; }),
		run: async () => { started.resolve(); await consumer.promise; throw new Error("Cancelled fixture"); },
	});
	await owned.store.refresh(); await owned.store.prepareMesh();
	const running = owned.store.start(); await started.promise;
	let closed = false; const closing = owned.store.dispose().then(() => { closed = true; });
	try {
		expect(deleted).toBe(false); consumer.resolve(); await running;
		expect(closed).toBe(false); expect(deleted).toBe(false);
	} finally { consumer.resolve(); deletion.resolve(); await closing; }
	expect(deleted).toBe(true); expect(closed).toBe(true);
});

test("mesh preparation needs no qualified solver; unchanged selection reuses it and edits invalidate it", async () => {
	const h = makeStore(); await h.store.refresh();
	expect(h.store.disabledReason()).not.toBeNull();
	expect(await h.store.prepareMesh()).toBe(true);
	expect(await h.store.prepareMesh()).toBe(true);
	expect(h.prepared()).toBe(1);
	expect(h.store.meshPreview()?.geometry.name).toBe("NACA 0012");
	h.store.update({ chord: 2 });
	expect(h.store.meshPreview()).toBeNull();
	expect(h.released()).toBe(1);
	expect(await h.store.prepareMesh()).toBe(true);
	expect(h.store.meshPreview()?.chord).toBe(2);
	expect(await h.store.prepareMesh(true)).toBe(true);
	expect(h.prepared()).toBe(3);
	expect(h.released()).toBe(2);
});

test("the fixed tutorial and fidelities without a generator never show an unrelated mesh", async () => {
	const h = makeStore();
	h.store.update({ tutorial: true });
	expect(await h.store.prepareMesh()).toBe(false);
	expect(h.store.error()).toContain("bundled mesh");
	h.store.update({ tutorial: false, preset: "scale-resolving-3d" });
	expect(await h.store.prepareMesh()).toBe(false);
	expect(h.store.error()).toContain("generator is not defined");
	expect(h.prepared()).toBe(0);
});

test.each(["cancel", "geometry", "settings", "setup", "dispose"] as const)("%s during preparation waits for cleanup and cannot publish an old mesh", async kind => {
	const waiting = deferred<PreparedCfdMeshPreview>(), started = deferred<CfdRequest>();
	let released = 0;
	const h = makeStore({ prepareMesh: async (request, emit) => {
		emit({ phase: "meshing", message: "Building the selected mesh" }); started.resolve(request); return waiting.promise;
	} });
	await h.store.refresh();
	const work = h.store.prepareMesh(), request = await started.promise;
	expect(h.store.running()).toBe(true); expect(h.store.meshPreparing()).toBe(true);
	expect(await h.store.start()).toBe(false);
	let closing: Promise<void> | undefined;
	if (kind === "cancel") h.store.cancel();
	else if (kind === "geometry") h.store.setAirfoil(generateNACA4("2412"));
	else if (kind === "settings") h.store.update({ mesh: "fine" });
	else if (kind === "setup") { h.changeSetup(); await h.store.refresh(); }
	else closing = h.store.dispose();
	expect(request.signal?.aborted).toBe(true);
	expect(h.store.running()).toBe(true);
	waiting.resolve(artifact(request, async () => { released++; }));
	expect(await work).toBe(false); await closing;
	expect(h.store.running()).toBe(false); expect(h.store.meshPreparing()).toBe(false);
	expect(h.store.meshPreview()).toBeNull(); expect(released).toBe(1);
});

test("explicit recheck invalidation and application disposal release the retained mesh", async () => {
	const h = makeStore(); await h.store.prepareMesh();
	h.store.invalidateMesh(); expect(h.store.meshPreview()).toBeNull(); expect(h.released()).toBe(1);
	await h.store.prepareMesh(); await h.store.dispose(); expect(h.released()).toBe(2);
	expect(await h.store.prepareMesh()).toBe(false);
});

test("rejects mismatched preparation provenance and releases its files", async () => {
	let released = 0;
	const h = makeStore({ prepareMesh: async request => ({ ...artifact(request, async () => { released++; }), chord: 99 }) });
	expect(await h.store.prepareMesh()).toBe(false);
	expect(h.store.meshPreview()).toBeNull(); expect(released).toBe(1);
	expect(h.store.error()).toContain("does not match");
});
