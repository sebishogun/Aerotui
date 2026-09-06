import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRuntimeAssetStore } from "../../core/runtime-assets";
import type { RuntimeAssetDescriptor } from "../../core/runtime-asset-types";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "runtime-assets-")); roots.push(root);
	const embeddedPath = join(root, "owned.py");
	await writeFile(embeddedPath, "print('owned')\n");
	const bytes = await readFile(embeddedPath);
	const asset: RuntimeAssetDescriptor = {
		key: "scripts/owned.py", group: "helpers", embeddedPath, mode: 0o600,
		size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
	};
	const options = { dataDir: () => join(root, "student data é"), version: "1.2.3" };
	return { root, asset, options, store: createRuntimeAssetStore([asset], options) };
}

describe("runtime assets", () => {
	test("materializes lazily, privately and concurrently without changing caller CWD", async () => {
		const { store, asset, options } = await fixture();
		const cwd = process.cwd();
		const paths = await Promise.all(Array.from({ length: 12 }, () => store.materialize(asset.key)));
		expect(new Set(paths).size).toBe(1);
		expect(paths[0].startsWith(join(await realpath(options.dataDir()), "runtime", "1.2.3"))).toBe(true);
		expect(await readFile(paths[0], "utf8")).toBe("print('owned')\n");
		if (process.platform !== "win32") {
			expect((await stat(paths[0])).mode & 0o777).toBe(0o600);
			expect((await stat(dirname(paths[0]))).mode & 0o777).toBe(0o700);
		}
		expect(process.cwd()).toBe(cwd);
	});
	test("independent stores converge on the same verified files and repair corrupt bytes", async () => {
		const { store, asset, options } = await fixture();
		const other = createRuntimeAssetStore([asset], options);
		const paths = await Promise.all([store.materialize(asset.key), other.materialize(asset.key)]);
		expect(paths[0]).toBe(paths[1]);
		await writeFile(paths[0], "corrupted");
		expect(await other.materialize(asset.key)).toBe(paths[0]);
		expect(await readFile(paths[0], "utf8")).toBe("print('owned')\n");
	});
	test("accepts a symlinked data prefix while keeping runtime files in its canonical directory", async () => {
		const { root, asset, options } = await fixture();
		const physical = join(root, "physical"); await mkdir(physical);
		const alias = join(root, "alias"); await symlink(physical, alias, "dir");
		const store = createRuntimeAssetStore([asset], { ...options, dataDir: () => join(alias, "new student data", "nested") });
		const path = await store.materialize(asset.key);
		expect(path.startsWith(join(await realpath(physical), "new student data", "nested", "runtime"))).toBe(true);
		expect(await readFile(path, "utf8")).toBe("print('owned')\n");
	});
	test("separates versions and grants executable mode only when explicitly declared", async () => {
		const { store, asset, options } = await fixture();
		const other = createRuntimeAssetStore([{ ...asset, mode: 0o700 }], { ...options, version: "1.2.4" });
		const first = await store.materialize(asset.key), second = await other.materialize(asset.key);
		expect(first).not.toBe(second);
		if (process.platform !== "win32") expect((await stat(second)).mode & 0o777).toBe(0o700);
	});
	test("rejects mismatched embedded bytes before publishing an executable", async () => {
		const { asset, options } = await fixture();
		const store = createRuntimeAssetStore([{ ...asset, sha256: "0".repeat(64), mode: 0o700 }], options);
		await expect(store.materialize(asset.key)).rejects.toThrow(/digest/i);
	});
	test.each(["../outside.py", "/outside.py", "C:/outside.py", "scripts/../outside.py", "scripts\\outside.py", "scripts/NUL.py"])("rejects unsafe catalog key %s", async key => {
		const { asset, options } = await fixture();
		expect(() => createRuntimeAssetStore([{ ...asset, key }], options)).toThrow();
	});
	test.each(["file", "parent", "runtime"])("refuses a symlink at the %s boundary without touching its target", async boundary => {
		const { root, store, asset, options } = await fixture();
		const path = await store.materialize(asset.key);
		const target = join(root, "foreign"); await mkdir(target);
		await writeFile(join(target, "sentinel"), "unchanged");
		const link = boundary === "file" ? path : boundary === "parent" ? dirname(path) : join(options.dataDir(), "runtime");
		await rm(link, { recursive: true, force: true });
		await symlink(boundary === "file" ? join(target, "sentinel") : target, link, boundary === "file" ? "file" : "dir");
		await expect(store.materialize(asset.key)).rejects.toThrow(/symlink/i);
		expect(await readFile(join(target, "sentinel"), "utf8")).toBe("unchanged");
	});
	test("repairs an existing data file's executable permissions", async () => {
		const { store, asset } = await fixture();
		const path = await store.materialize(asset.key); await chmod(path, 0o755);
		await store.materialize(asset.key);
		if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
	});
	test.skipIf(process.platform === "win32")("refuses a parent that other users can replace", async () => {
		const { store, asset, options } = await fixture();
		await mkdir(options.dataDir(), { recursive: true });
		await chmod(options.dataDir(), 0o777);
		await expect(store.materialize(asset.key)).rejects.toThrow(/writable by other users/);
	});
});
