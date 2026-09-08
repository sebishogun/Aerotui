import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, copyFile, mkdtemp, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { MeshPreviewLoader, type MeshPreviewLoaderOptions } from "../../../integrations/cfd/mesh/preview-loader";
import { inspectGmshMesh } from "../../../integrations/cfd/mesh/inspect";

const source = new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url);
const directories: string[] = [];
const loaders: MeshPreviewLoader[] = [];

async function fixture(options?: MeshPreviewLoaderOptions) {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-mesh-preview-test-"));
	directories.push(directory);
	const path = join(directory, "airfoil.msh");
	await copyFile(source, path);
	const loader = new MeshPreviewLoader(options);
	loaders.push(loader);
	return { directory, loader, request: { path, contextKey: "geometry-a:medium:setup-1" } };
}

afterEach(async () => {
	await Promise.all(loaders.splice(0).map(loader => loader.dispose()));
	await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

describe("asynchronous mesh preview loading", () => {
	test("returns authentic topology and reuses parsing without sharing mutable arrays", async () => {
		const { loader, request } = await fixture();
		const first = await loader.load(request);
		expect(first.cacheHit).toBe(false);
		expect(first.path).toBe(request.path);
		expect(first.mesh.inspection).toEqual(inspectGmshMesh(await readFile(source)));
		expect(first.mesh.edges.length).toBe(6);
		first.mesh.positions.fill(777);
		first.mesh.edgeMarkers.fill(0);
		const second = await loader.load({ ...request, expectedDigest: first.mesh.inspection.digest });
		expect(second.cacheHit).toBe(true);
		expect(second.mesh.positions[0]).toBe(0);
		expect(Array.from(second.mesh.edgeMarkers).sort()).toEqual([1, 2, 2]);
	});

	test("detects same-size replacement even when mtime is restored, and rejects stale artifact identity", async () => {
		const { loader, request, directory } = await fixture();
		const first = await loader.load(request);
		const before = await stat(request.path);
		const replacement = join(directory, "replacement.msh");
		await writeFile(replacement, (await readFile(source, "utf8")).replace("maximumNonOrthogonality 20", "maximumNonOrthogonality 90"));
		await utimes(replacement, before.atime, before.mtime);
		await rename(replacement, request.path);
		expect((await stat(request.path)).size).toBe(before.size);
		const next = await loader.load(request);
		expect(next.cacheHit).toBe(false);
		expect(next.mesh.inspection.digest).not.toBe(first.mesh.inspection.digest);
		expect(next.mesh.qualityFailure).toContain("non-orthogonality 90 exceeds 70");
		const rejected = await loader.load({ ...request, expectedDigest: first.mesh.inspection.digest }).catch(error => error);
		expect(rejected).toMatchObject({ code: "invalid-mesh", message: "Mesh no longer matches the selected artifact; prepare or load it again" });
	});

		test("invalidates context changes and explicit remesh/setup invalidation", async () => {
		const { loader, request } = await fixture();
		await loader.load(request);
		const changed = { ...request, contextKey: "geometry-b:fine:setup-2" };
		expect((await loader.load(changed)).cacheHit).toBe(false);
		expect((await loader.load(changed)).cacheHit).toBe(true);
		await loader.invalidate();
		expect((await loader.load(changed)).cacheHit).toBe(false);
	});

	test("snapshots quality limits so caller edits cannot change cached interpretation", async () => {
		const qualityLimits = { minimumQuality: 0, maximumSkewness: 4, maximumNonOrthogonality: 10 };
		const { loader, request } = await fixture({ qualityLimits });
		qualityLimits.maximumNonOrthogonality = 90;
		expect((await loader.load(request)).mesh.qualityFailure).toContain("non-orthogonality 20 exceeds 10");
		expect((await loader.load(request)).mesh.qualityFailure).toContain("non-orthogonality 20 exceeds 10");
		expect(() => new MeshPreviewLoader({ qualityLimits: { ...qualityLimits, maximumSkewness: NaN } })).toThrow("quality limits");
	});

	test("bounds the cache to two entries and honors a disabled or undersized byte budget", async () => {
		const { loader, request } = await fixture();
		await loader.load(request);
		await loader.load({ ...request, contextKey: "second" });
		await loader.load({ ...request, contextKey: "third" });
		expect((await loader.load(request)).cacheHit).toBe(false);
		for (const maximumCacheBytes of [0, 1]) {
			const limited = await fixture({ maximumCacheBytes });
			await limited.loader.load(limited.request);
			expect((await limited.loader.load(limited.request)).cacheHit).toBe(false);
		}
	});

	test("rejects invalid/oversized inputs and can recover after a file is repaired", async () => {
		const { loader, request } = await fixture();
		await writeFile(request.path, "not a mesh");
		await expect(loader.load(request)).rejects.toMatchObject({ code: "invalid-mesh" });
		await copyFile(source, request.path);
		expect((await loader.load(request)).cacheHit).toBe(false);
		const limited = await fixture({ maximumBytes: 10 });
		await expect(limited.loader.load(limited.request)).rejects.toThrow("regular file of 1–10 bytes");
		await expect(loader.load({ ...request, path: resolve(request.path, "..") })).rejects.toMatchObject({ code: "invalid-mesh" });
		await expect(loader.load({ ...request, expectedDigest: "old" })).rejects.toThrow("SHA-256");
		expect(() => new MeshPreviewLoader({ maximumBytes: Infinity })).toThrow("maximumBytes");
		expect(() => new MeshPreviewLoader({ maximumCacheBytes: -1 })).toThrow("maximumCacheBytes");
	});

	test("a new selection cannot publish the previous request; cancellation and disposal settle", async () => {
		const { loader, request } = await fixture();
		const old = loader.load(request).catch(error => error);
		const latest = loader.load({ ...request, contextKey: "new selection" });
		expect(await old).toMatchObject({ code: "cancellation" });
		expect((await latest).contextKey).toBe("new selection");
		const controller = new AbortController();
		const aborted = loader.load({ ...request, signal: controller.signal }).catch(error => error);
		await Promise.resolve();
		controller.abort();
		expect(await aborted).toMatchObject({ code: "cancellation" });
		expect((await loader.load(request)).mesh.inspection.cellCount).toBe(1);
		const pending = loader.load(request).catch(error => error);
		await loader.dispose();
		expect(await pending).toMatchObject({ code: "cancellation" });
		await expect(loader.load(request)).rejects.toMatchObject({ code: "cancellation" });
	});

	test("a pre-aborted request and bounded timeout stop without poisoning a later request", async () => {
		const { loader, request } = await fixture({ timeoutMs: 1 });
		await expect(loader.load({ ...request, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "cancellation" });
		// The shared worker may already be warm: use a real bounded read that
		// exceeds the deadline instead of relying on worker startup timing.
		await appendFile(request.path, Buffer.alloc(16 * 1024 ** 2, "\n"));
		await expect(loader.load(request)).rejects.toMatchObject({ code: "timeout" });
		await loader.dispose();
		const next = await fixture();
		expect((await next.loader.load(next.request)).mesh.inspection.cellCount).toBe(1);
	});

	test("one viewer's cancellation and release do not cancel or invalidate another viewer", async () => {
		const a = await fixture(), b = await fixture();
		const pending = a.loader.load(a.request).catch(error => error);
		const independent = b.loader.load(b.request);
		const released = a.loader.dispose();
		expect(await pending).toMatchObject({ code: "cancellation" });
		expect((await independent).mesh.inspection.cellCount).toBe(1);
		await released;
		expect((await b.loader.load(b.request)).cacheHit).toBe(true);
	});

	test("releasing a large read preserves returned arrays and another viewer's live cache", async () => {
		const a = await fixture(), b = await fixture();
		// Valid padding crosses the large-allocation path without manufacturing
		// different computational cells or relying on a process-wide RSS guess.
		await appendFile(a.request.path, Buffer.alloc(16 * 1024 ** 2, "\n"));
		const released = await a.loader.load(a.request);
		const live = await b.loader.load(b.request);
		await a.loader.dispose();
		expect(released.mesh.inspection.digest).not.toBe(live.mesh.inspection.digest);
		expect(Array.from(released.mesh.positions)).toEqual([0, 0, 1, 0, 0, 1]);
		expect(Array.from(released.mesh.edgeMarkers).sort()).toEqual([1, 2, 2]);
		const warm = await b.loader.load(b.request);
		expect(warm.cacheHit).toBe(true);
		expect(warm.mesh.inspection.digest).toBe(live.mesh.inspection.digest);
		expect(warm.mesh.positions).toEqual(live.mesh.positions);
	});

	test.skipIf(process.platform !== "linux")("repeated viewer disposal keeps native descriptor allocation bounded", async () => {
		const initial = await fixture();
		await initial.loader.load(initial.request);
		await initial.loader.dispose();
		const before = (await readdir("/proc/self/fd")).length;
		for (let i = 0; i < 12; i++) {
			const { loader, request } = await fixture();
			await loader.load(request);
			await loader.dispose();
		}
		// Warm the shared worker before the baseline. The rejected terminate/
		// recreate approach leaked another three native descriptors per viewer.
		expect((await readdir("/proc/self/fd")).length).toBeLessThanOrEqual(before);
	});

	test("embeds the real parser worker in a standalone executable with no source checkout or Bun on PATH", async () => {
		const { directory, request } = await fixture();
		const root = resolve(import.meta.dir, "../../../..");
		const binary = join(directory, process.platform === "win32" ? "preview.exe" : "preview");
		const build = await Bun.build({ root,
			entrypoints: [fileURLToPath(new URL("../../fixtures/cfd/preview-loader-cli.ts", import.meta.url)),
				join(root, "src/integrations/cfd/mesh/preview-worker.ts")],
			target: "bun", naming: { entry: "[name].[ext]" }, minify: true, define: { __AEROTUI_COMPILED__: "true" },
			compile: { outfile: binary, autoloadBunfig: false },
		});
		expect(build.success, build.logs.map(log => log.message).join("\n")).toBe(true);
		const empty = join(directory, "empty");
		await mkdir(empty);
		const child = Bun.spawn([binary, request.path], { cwd: empty,
			env: { ...process.env, PATH: empty, BUN_BE_BUN: undefined, BUN_OPTIONS: "",
				AEROTUI_HOME: join(directory, "app"), TMPDIR: empty,
				XDG_CACHE_HOME: empty, XDG_CONFIG_HOME: empty, XDG_DATA_HOME: empty },
			stdout: "pipe", stderr: "pipe", timeout: 15_000,
		});
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(code, stderr).toBe(0);
		expect(JSON.parse(stdout)).toMatchObject({ cold: false, warm: true, cells: 1,
			digest: inspectGmshMesh(await readFile(source)).digest, positions: [0, 0, 1, 0, 0, 1] });
	}, 30_000);
});
