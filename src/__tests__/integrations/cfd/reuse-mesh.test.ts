import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { access, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateNACA4 } from "../../../core/airfoil";
import { createCfdRequest } from "../../../integrations/cfd/types";
import { prepareCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import { generateGmshAirfoilMesh } from "../../../integrations/cfd/mesh/gmsh";
import { copyRetainedMesh } from "../../../integrations/cfd/mesh/reuse";
import type { RetainedGmshMesh } from "../../../integrations/cfd/mesh/types";

const roots: string[] = [];
const shape = generateNACA4("0012");
const input = () => createCfdRequest({ geometry: { name: shape.name, ...shape.coordinates! }, backend: "su2",
	preset: "low-speed-steady", mesh: "coarse", chord: 1, alpha: 5, reynolds: 1e6, mach: 0.15 });
let bytes = Buffer.alloc(0);
async function preview() {
	const root = await mkdtemp(join(tmpdir(), "aerotui-reuse-test-")); roots.push(root);
	const request = input();
	const mesh = await prepareCfdMeshPreview(request, { temporaryRoot: root });
	bytes = await readFile(mesh.files.meshPath);
	return { root, request, mesh, options: { caseDir: join(root, "solver"), geometry: request.geometry,
		preset: request.mesh, chord: request.chord, retainedMesh: mesh.source } };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test("copies exactly the inspected bytes and preserves the preview, without regenerating", async () => {
	const h = await preview(), before = await stat(h.mesh.files.meshPath, { bigint: true });
	const result = await generateGmshAirfoilMesh(h.options);
	expect(result.meshPath).not.toBe(h.mesh.files.meshPath);
	expect(await readFile(result.meshPath)).toEqual(bytes);
	expect(result.metadata.digest).toBe(h.mesh.source.meshDigest);
	expect(result.metadata.scriptDigest).toBe(h.mesh.source.scriptDigest);
	const after = await stat(h.mesh.files.meshPath, { bigint: true });
	for (const key of ["dev", "ino", "size", "mtimeNs", "ctimeNs"] as const) expect(after[key]).toBe(before[key]);
	await h.mesh.release(); expect(await readFile(result.meshPath)).toEqual(bytes);
});

test("same-size changed bytes with restored mtime cannot pass as the preview", async () => {
	const h = await preview(), before = await stat(h.mesh.files.meshPath);
	const changed = Buffer.from(bytes);
	const digit = changed.indexOf("1 1 ") + 2; // first node line: "1 <x> ..."
	changed[digit] = changed[digit] === 0x31 ? 0x32 : 0x31;
	await writeFile(h.mesh.files.meshPath, changed);
	await utimes(h.mesh.files.meshPath, before.atime, before.mtime);
	await expect(generateGmshAirfoilMesh(h.options)).rejects.toThrow("no longer matches");
	expect(await access(join(h.options.caseDir, "airfoil.msh")).then(() => true, () => false)).toBe(false);
	expect(await access(h.mesh.files.meshPath).then(() => true)).toBe(true);
});

test("rejects geometry, preset, scale, spec and generator mismatches", async () => {
	const h = await preview();
	const mutations: Partial<RetainedGmshMesh>[] = [{ geometryDigest: "a".repeat(64) }, { preset: "medium" }, { chord: 2 },
		{ scriptDigest: "b".repeat(64) }, { generatorVersion: "AeroTUI C-grid 0" }];
	for (const [index, change] of mutations.entries()) await expect(generateGmshAirfoilMesh({ ...h.options,
		caseDir: join(h.root, `mismatch-${index}`), retainedMesh: { ...h.mesh.source, ...change } })).rejects.toThrow("regenerate");
	await expect(generateGmshAirfoilMesh({ ...h.options, caseDir: join(h.mesh.files.meshPath, "..") })).rejects.toThrow("overwrite");
	expect(await readFile(h.mesh.files.meshPath)).toEqual(bytes);
});

test("snapshots retained identity before asynchronous work", async () => {
	const h = await preview(), source = { ...h.mesh.source };
	const pending = generateGmshAirfoilMesh({ ...h.options, retainedMesh: source });
	source.meshPath = "/unrelated"; source.meshDigest = "0".repeat(64);
	expect((await pending).metadata.digest).toBe(h.mesh.source.meshDigest);
});

test("bounded copies reject missing/oversized inputs and never overwrite an existing target", async () => {
	const h = await preview(), target = join(h.root, "copy.msh");
	await expect(copyRetainedMesh({ ...h.mesh.source, meshPath: join(h.root, "absent") }, target, 1024 ** 2)).rejects.toThrow("unavailable");
	await expect(copyRetainedMesh(h.mesh.source, target, 1)).rejects.toThrow("size limit");
	await writeFile(target, "existing");
	await expect(copyRetainedMesh(h.mesh.source, target, 1024 ** 2)).rejects.toThrow();
	expect(await readFile(target, "utf8")).toBe("existing");
	await mkdir(join(h.root, "directory"));
	await expect(copyRetainedMesh({ ...h.mesh.source, meshPath: join(h.root, "directory") }, join(h.root, "other"), 1024 ** 2)).rejects.toThrow();
});

test("cancelling a live copy closes handles and removes only its partial destination", async () => {
	const h = await preview(), target = join(h.root, "copy.msh"), large = Buffer.alloc(32 * 1024 ** 2, 65);
	await writeFile(h.mesh.files.meshPath, large);
	const source = { ...h.mesh.source, meshDigest: createHash("sha256").update(large).digest("hex") };
	const controller = new AbortController();
	const work = copyRetainedMesh(source, target, large.length, controller.signal).then(() => null, error => error);
	const deadline = Date.now() + 2000;
	while (Date.now() < deadline && !await access(target).then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 1));
	expect(await access(target).then(() => true, () => false)).toBe(true); controller.abort();
	expect(await work).toMatchObject({ code: "cancellation" });
	expect(await access(target).then(() => true, () => false)).toBe(false);
	expect((await stat(source.meshPath)).size).toBe(large.length);
});

test.skipIf(process.platform === "win32")("owned directories and copies are private and symlinks cannot redirect reuse", async () => {
	const h = await preview(), target = join(h.root, "copy.msh"), linkedSource = join(h.root, "linked-source.msh");
	const directory = join(h.mesh.files.meshPath, "..");
	expect((await stat(directory)).mode & 0o077).toBe(0);
	await copyRetainedMesh(h.mesh.source, target, bytes.length);
	expect((await stat(target)).mode & 0o777).toBe(0o600);
	expect(await readFile(target)).toEqual(bytes);
	await rm(target);
	await symlink(h.mesh.files.meshPath, linkedSource);
	await expect(copyRetainedMesh({ ...h.mesh.source, meshPath: linkedSource }, target, bytes.length)).rejects.toMatchObject({ code: "invalid-mesh" });
	expect(await access(target).then(() => true, () => false)).toBe(false);
	await symlink(h.mesh.files.meshPath, target);
	await expect(copyRetainedMesh(h.mesh.source, target, bytes.length)).rejects.toThrow();
	expect((await lstat(target)).isSymbolicLink()).toBe(true);
	expect(await readFile(h.mesh.files.meshPath)).toEqual(bytes);
	await h.mesh.release();
	// Unrelated links are not traversed or removed by release.
	expect((await lstat(target)).isSymbolicLink()).toBe(true);
});
