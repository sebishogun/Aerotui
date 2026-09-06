import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
	test.each(["native", "without no-follow"].flatMap(mode => ["identical", "executable", "hardlink", "symlink"].map(kind => [kind, mode] as const)))("checks a concurrent %s replacement %s during publication", async (kind, mode) => {
		const { asset, options } = await fixture();
		// A symlink target must otherwise satisfy ownership/mode/hash checks,
		// so the test proves pathname rejection rather than a permission mismatch.
		await chmod(asset.embeddedPath, 0o600);
		// Isolate the filesystem interception so no other test sees a mocked open.
		const script = `
import { mock } from 'bun:test';
import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
const original = { ...fs };
let replaced = false;
mock.module('node:fs/promises', () => ({ ...original, open: async (path, ...args) => {
  if (!replaced && String(path).endsWith(${JSON.stringify(join("scripts", "owned.py"))}) && typeof args[0] === 'number') {
    replaced = true;
    // A second instance publishes identical bytes after lstat, before open.
	const replacement = String(path) + '.replacement';
    if (${JSON.stringify(kind)} === 'symlink') await original.symlink(${JSON.stringify(asset.embeddedPath)}, replacement);
    else if (${JSON.stringify(kind)} === 'hardlink') await original.link(${JSON.stringify(asset.embeddedPath)}, replacement);
    else {
      await original.copyFile(path, replacement);
      if (${JSON.stringify(kind)} === 'executable') await original.chmod(replacement, 0o755);
    }
    await original.rename(replacement, path);
  }
  if (${JSON.stringify(mode)} === 'without no-follow' && typeof args[0] === 'number') args[0] &= ~(constants.O_NOFOLLOW ?? 0);
  return original.open(path, ...args);
} }));
const { createRuntimeAssetStore } = await import(${JSON.stringify(resolve(import.meta.dir, "../../core/runtime-assets.ts"))});
const store = createRuntimeAssetStore([${JSON.stringify(asset)}], { dataDir: () => ${JSON.stringify(options.dataDir())}, version: '1.2.3' });
const path = await store.materialize(${JSON.stringify(asset.key)});
console.log(JSON.stringify({ replaced, text: await original.readFile(path, 'utf8') }));
`;
		const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(10000) });
		const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		if (kind === "identical" || (kind === "executable" && process.platform === "win32")) {
			expect(exit, stderr).toBe(0);
			expect(JSON.parse(stdout)).toEqual({ replaced: true, text: "print('owned')\n" });
		} else expect(exit, "unsafe replacement must not be accepted").not.toBe(0);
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
