import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { generateNACA4 } from "../../core/airfoil";
import type { CfdRequest } from "../../integrations/cfd/types";
import { readGmshPlanarMesh } from "../../integrations/cfd/mesh/planar";
import { getCfdMeshParameters } from "../../integrations/cfd/mesh/types";
import type { PreparedCfdMeshPreview } from "../../integrations/cfd/mesh/prepare-preview";
import { createDependencyReport } from "../../integrations/deps/report";
import { createCfdControlsStore, type CfdControlsDependencies, type CfdControlsStore } from "../../tui/stores/cfdControlsStore";

const bytes = await readFile(new URL("../fixtures/cfd/gmsh/valid.msh", import.meta.url));
const stores: CfdControlsStore[] = [];
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function artifact(request: CfdRequest, release: () => Promise<void>): PreparedCfdMeshPreview {
	return { geometry: request.geometry, chord: request.chord, preset: request.mesh, contextKey: request.id, release,
		mesh: readGmshPlanarMesh(bytes), files: { geoPath: "/owned/airfoil.geo", meshPath: "/owned/airfoil.msh",
			gmshVersion: "4.15.2", scriptDigest: "f".repeat(64), parameters: getCfdMeshParameters(request.mesh, request.chord) } };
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
