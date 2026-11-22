import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateNACA4 } from "../../../core/airfoil";
import { createCfdRequest } from "../../../integrations/cfd/types";
import { prepareCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import { MeshPreviewLoader } from "../../../integrations/cfd/mesh/preview-loader";
import { CGRID_GENERATOR_LABEL } from "../../../integrations/cfd/mesh/spec";

const roots: string[] = [];
const request = (signal?: AbortSignal, chord = 1) => {
	const shape = generateNACA4("0012");
	return createCfdRequest({ geometry: { name: shape.name, ...shape.coordinates! }, backend: "su2", preset: "low-speed-steady",
		mesh: "coarse", chord, alpha: 5, reynolds: 1e6, mach: 0.15, signal });
};
async function root(): Promise<string> {
	const path = await mkdtemp(join(tmpdir(), "aerotui-preview-prepare-test-")); roots.push(path); return path;
}
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test("prepares the owned mesh in-process without any external tool and releases only its private directory", async () => {
	const temporaryRoot = await root();
	await writeFile(join(temporaryRoot, "unrelated"), "keep");
	const input = request();
	const prepared = await prepareCfdMeshPreview(input, { temporaryRoot });
	try {
		expect(prepared.geometry.digest).toBe(input.geometry.digest);
		expect(prepared.mesh.inspection.topology).toBe("hexahedron");
		expect(prepared.mesh.inspection.cellCount).toBeGreaterThan(10_000);
		expect(prepared.mesh.qualityFailure).toBeNull();
		expect((await stat(prepared.files.meshPath)).isFile()).toBe(true);
		expect(JSON.parse(await readFile(prepared.files.specPath, "utf8"))).toMatchObject({ generator: "aerotui-cgrid", preset: "coarse" });
		expect(prepared.source).toMatchObject({ generatorVersion: CGRID_GENERATOR_LABEL, scriptDigest: prepared.files.scriptDigest });
	} finally { await prepared.release(); await prepared.release(); }
	expect(await readdir(temporaryRoot)).toEqual(["unrelated"]);
});

test("a failed mesh read cleans up the private directory", async () => {
	const temporaryRoot = await root();
	const failure = new Error("unreadable mesh");
	const load = spyOn(MeshPreviewLoader.prototype, "load").mockImplementation(async () => { throw failure; });
	try {
		await expect(prepareCfdMeshPreview(request(), { temporaryRoot })).rejects.toBe(failure);
		expect(await readdir(temporaryRoot)).toEqual([]);
	} finally { load.mockRestore(); }
});

test("an already-cancelled request creates nothing", async () => {
	const temporaryRoot = await root(), controller = new AbortController();
	controller.abort();
	await expect(prepareCfdMeshPreview(request(controller.signal), { temporaryRoot })).rejects.toMatchObject({ code: "cancellation" });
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
		await expect(prepareCfdMeshPreview(request(), { temporaryRoot })).rejects.toBe(failure);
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
	const pending = prepareCfdMeshPreview(request(controller.signal), { temporaryRoot })
		.then(value => ({ value }), error => ({ error }));
	try {
		await disposing;
		expect(await readdir(temporaryRoot)).toHaveLength(1);
		controller.abort(); release();
		expect(await pending).toMatchObject({ error: { code: "cancellation" } });
		expect(await readdir(temporaryRoot)).toEqual([]);
	} finally { release(); await pending; disposal.mockRestore(); }
});
