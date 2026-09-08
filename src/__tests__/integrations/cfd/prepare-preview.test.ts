import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateNACA4 } from "../../../core/airfoil";
import { createCfdRequest } from "../../../integrations/cfd/types";
import { prepareCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import { MeshPreviewLoader } from "../../../integrations/cfd/mesh/preview-loader";
import type { CfdArgvRunner } from "../../../integrations/cfd/mesh/types";
import type { RunCommandTreeResult } from "../../../integrations/process-runner";

const roots: string[] = [];
const text = await readFile(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url), "utf8");
const success = (stdout = ""): RunCommandTreeResult => ({ success: true, output: stdout, stdout, stderr: "", code: 0,
	signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false });
const request = (signal?: AbortSignal, chord = 1) => {
	const shape = generateNACA4("0012");
	return createCfdRequest({ geometry: { name: shape.name, ...shape.coordinates! }, backend: "su2", preset: "low-speed-steady",
		mesh: "medium", chord, alpha: 5, reynolds: 1e6, mach: 0.15, signal });
};
async function root(): Promise<string> {
	const path = await mkdtemp(join(tmpdir(), "aerotui-preview-prepare-test-")); roots.push(path); return path;
}
const run = (contents = text): CfdArgvRunner => async options => {
	if (options.args.includes("--version")) return success("4.15.2\n");
	await writeFile(options.args[options.args.indexOf("-o") + 1], contents);
	return success();
};
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test("prepares a retained mesh without solver execution and releases only its private directory", async () => {
	const temporaryRoot = await root();
	await writeFile(join(temporaryRoot, "unrelated"), "keep");
	const input = request();
	const mutableCalls: string[][] = [];
	const runner: CfdArgvRunner = async options => { mutableCalls.push([...options.args]); return run()(options); };
	const prepared = await prepareCfdMeshPreview(input, { executable: "/path with spaces/gmsh", run: runner, temporaryRoot });
	try {
		expect(mutableCalls).toHaveLength(2);
		expect(mutableCalls.every(args => args[0] === "/path with spaces/gmsh")).toBe(true);
		expect(prepared.geometry.digest).toBe(input.geometry.digest);
		expect(prepared.mesh.inspection.cellCount).toBe(1);
		expect(prepared.mesh.edges.length).toBe(6);
		expect((await stat(prepared.files.meshPath)).isFile()).toBe(true);
		expect(await readFile(prepared.files.geoPath, "utf8")).toContain('Physical Surface("airfoil-wall")');
	} finally { await prepared.release(); await prepared.release(); }
		expect(await readdir(temporaryRoot)).toEqual(["unrelated"]);
});

test("retains readable failed quality, while malformed meshes and wrong physical span clean up", async () => {
	const temporaryRoot = await root();
	const failed = await prepareCfdMeshPreview(request(), { executable: "gmsh", temporaryRoot,
		run: run(text.replace("maximumNonOrthogonality 20", "maximumNonOrthogonality 90")) });
	expect(failed.mesh.qualityFailure).toContain("non-orthogonality 90 exceeds 70");
	await failed.release();
	for (const [input, contents, message] of [[request(), "not a mesh", "missing a required section"],
		[request(undefined, 2), text, "span disagrees"]] as const) {
		const error = await prepareCfdMeshPreview(input, { executable: "gmsh", temporaryRoot, run: run(contents) }).catch(error => error);
		expect(error).toBeInstanceOf(Error);
		expect(error.message).toContain(message);
		expect(await readdir(temporaryRoot)).toEqual([]);
	}
});

test("checks only the selected Gmsh setup and never executes a solver qualification probe", async () => {
	const temporaryRoot = await root();
	const calls: unknown[] = [];
	const prepared = await prepareCfdMeshPreview(request(), { temporaryRoot, run: run(), probe: async (id, context) => {
		calls.push([id, context.mode, context.features]);
		return { id, state: "detected", path: "/selected/gmsh", checks: [], reason: "Present" };
	} });
	expect(calls).toEqual([["gmsh", "detect", ["su2"]]]);
	await prepared.release();
	const missing = await prepareCfdMeshPreview(request(), { temporaryRoot, probe: async id => ({ id, state: "not-checked", checks: [], reason: "Selected Gmsh changed" }) }).catch(error => error);
	expect(missing.message).toBe("Selected Gmsh changed");
	expect(await readdir(temporaryRoot)).toEqual([]);
});

test("cancellation waits for mesher cleanup before deleting its files", async () => {
	const temporaryRoot = await root(), controller = new AbortController();
	let release!: () => void, started!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	const active = new Promise<void>(resolve => { started = resolve; });
	const pending = prepareCfdMeshPreview(request(controller.signal), { executable: "gmsh", temporaryRoot, run: async options => {
		if (options.args.includes("--version")) return success("4.15.2");
		started(); await held;
		return { ...success(), success: false, cancelled: options.signal!.aborted, code: 143 };
	} }).catch(error => error);
	await active; controller.abort();
	expect(await readdir(temporaryRoot)).toHaveLength(1);
	release();
	expect(await pending).toMatchObject({ code: "cancellation" });
	expect(await readdir(temporaryRoot)).toEqual([]);
});

test("worker cleanup failure removes an unpublished preview and preserves unrelated files", async () => {
	const temporaryRoot = await root();
	await writeFile(join(temporaryRoot, "unrelated"), "keep");
	const original = MeshPreviewLoader.prototype.dispose;
	const failure = new Error("Worker channel closed during cleanup");
	const disposal = spyOn(MeshPreviewLoader.prototype, "dispose").mockImplementation(async function (this: MeshPreviewLoader) {
		await original.call(this);
		throw failure;
	});
	try {
		await expect(prepareCfdMeshPreview(request(), { executable: "gmsh", temporaryRoot, run: run() })).rejects.toBe(failure);
		expect(await readdir(temporaryRoot)).toEqual(["unrelated"]);
		expect(await readFile(join(temporaryRoot, "unrelated"), "utf8")).toBe("keep");
	} finally { disposal.mockRestore(); }
});

test("cancellation during worker cleanup cannot publish or retain a prepared mesh", async () => {
	const temporaryRoot = await root(), controller = new AbortController();
	const original = MeshPreviewLoader.prototype.dispose;
	let release!: () => void, started!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	const disposing = new Promise<void>(resolve => { started = resolve; });
	const disposal = spyOn(MeshPreviewLoader.prototype, "dispose").mockImplementation(async function (this: MeshPreviewLoader) {
		await original.call(this);
		started(); await held;
	});
	const pending = prepareCfdMeshPreview(request(controller.signal), { executable: "gmsh", temporaryRoot, run: run() })
		.then(value => ({ value }), error => ({ error }));
	try {
		await disposing;
		expect(await readdir(temporaryRoot)).toHaveLength(1);
		controller.abort(); release();
		expect(await pending).toMatchObject({ error: { code: "cancellation" } });
		expect(await readdir(temporaryRoot)).toEqual([]);
	} finally { release(); await pending; disposal.mockRestore(); }
});
