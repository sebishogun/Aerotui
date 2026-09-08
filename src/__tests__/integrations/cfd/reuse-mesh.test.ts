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
import type { CfdArgvRunner, RetainedGmshMesh } from "../../../integrations/cfd/mesh/types";
import type { RunCommandTreeResult } from "../../../integrations/process-runner";

const roots: string[] = [];
const bytes = await readFile(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url));
const success = (stdout = ""): RunCommandTreeResult => ({ success: true, output: stdout, stdout, stderr: "", code: 0,
	signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false });
const shape = generateNACA4("0012");
const input = () => createCfdRequest({ geometry: { name: shape.name, ...shape.coordinates! }, backend: "su2",
	preset: "low-speed-steady", mesh: "medium", chord: 1, alpha: 5, reynolds: 1e6, mach: 0.15 });
const executable = "/selected gmsh/bin/gmsh";
const versionOnly: CfdArgvRunner = async command => {
	expect(command.args).toEqual([executable, "--version"]);
	return success("4.15.2\n");
};
async function preview(contents = bytes) {
	const root = await mkdtemp(join(tmpdir(), "aerotui-reuse-test-")); roots.push(root);
	const request = input();
	const mesh = await prepareCfdMeshPreview(request, { temporaryRoot: root, executable, run: async command => {
		if (command.args.includes("--version")) return success("4.15.2");
		await writeFile(command.args[command.args.indexOf("-o") + 1], contents); return success();
	} });
	return { root, request, mesh, options: { caseDir: join(root, "solver"), geometry: request.geometry,
		preset: request.mesh, chord: request.chord, executable, retainedMesh: mesh.source, run: versionOnly } };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test("copies exactly the inspected bytes and preserves the preview, without another mesher invocation", async () => {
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
	await writeFile(h.mesh.files.meshPath, bytes.toString().replace("maximumNonOrthogonality 20", "maximumNonOrthogonality 21"));
	await utimes(h.mesh.files.meshPath, before.atime, before.mtime);
	await expect(generateGmshAirfoilMesh(h.options)).rejects.toThrow("no longer matches");
	expect(await access(join(h.options.caseDir, "airfoil.msh")).then(() => true, () => false)).toBe(false);
	expect(await access(h.mesh.files.meshPath).then(() => true)).toBe(true);
});

test("rejects geometry, preset, scale, script, installation and version mismatches", async () => {
	const h = await preview();
	const mutations: Partial<RetainedGmshMesh>[] = [{ geometryDigest: "a".repeat(64) }, { preset: "coarse" }, { chord: 2 },
		{ scriptDigest: "b".repeat(64) }, { executable: "/other/gmsh" }, { gmshVersion: "4.16.0" }];
	for (const [index, change] of mutations.entries()) await expect(generateGmshAirfoilMesh({ ...h.options,
		caseDir: join(h.root, `mismatch-${index}`), retainedMesh: { ...h.mesh.source, ...change } })).rejects.toThrow("regenerate");
	await expect(generateGmshAirfoilMesh({ ...h.options, caseDir: join(h.mesh.files.meshPath, "..") })).rejects.toThrow("overwrite");
	expect(await readFile(h.mesh.files.meshPath)).toEqual(bytes);
});

test("preview quality warnings still fail solver inspection without regeneration", async () => {
	const h = await preview(Buffer.from(bytes.toString().replace("maximumNonOrthogonality 20", "maximumNonOrthogonality 90")));
	expect(h.mesh.mesh.qualityFailure).toContain("non-orthogonality");
	await expect(generateGmshAirfoilMesh(h.options)).rejects.toThrow("non-orthogonality 90 exceeds 70");
	expect(await readFile(h.mesh.files.meshPath)).toEqual(await readFile(join(h.options.caseDir, "airfoil.msh")));
});

test("snapshots retained identity before asynchronous tool execution", async () => {
	const h = await preview(), source = { ...h.mesh.source };
	const result = await generateGmshAirfoilMesh({ ...h.options, retainedMesh: source, run: async command => {
		source.meshPath = "/unrelated"; source.meshDigest = "0".repeat(64); return versionOnly(command);
	} });
	expect(result.metadata.digest).toBe(h.mesh.source.meshDigest);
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
