import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RUNTIME_ASSETS } from "../../generated/runtime-assets";
import { readRuntimeAsset } from "../../core/runtime-assets";
import { createCfdRequest } from "../../integrations/cfd/types";
import { renderAirfoilMeshSpec } from "../../integrations/cfd/mesh/spec";
import { createOpenFOAMLowSpeedCaseDefinition, renderOpenFOAMLowSpeedCase } from "../../integrations/cfd/openfoam/case";

describe("owned runtime asset catalog", () => {
		test("compiled consumers decode, seed and materialize outside the source working directory", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-compiled-assets-"));
		try {
			const source = resolve(import.meta.dir, "../..");
			const input: Parameters<typeof createCfdRequest>[0] = {
				geometry: { name: "bundled template check", x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1], y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0] },
				alpha: 5, reynolds: 6_000_000, mach: 0.15, chord: 1,
				preset: "low-speed-steady", mesh: "coarse", backend: "openfoam", iterations: 2500,
			};
			const request = createCfdRequest(input);
			const templates = {
				meshSpec: renderAirfoilMeshSpec(request.geometry, request.mesh, request.reference.chord).digest,
				foundation: renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, "foundation")).configDigest,
				opencfd: renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, "opencfd")).configDigest,
			};
			const entry = join(root, "probe.ts"), executable = join(root, process.platform === "win32" ? "probe.exe" : "probe");
			await writeFile(entry, `
import { decodeAsset } from ${JSON.stringify(join(source, "learn/image-asset.ts"))};
import { initializeDatabase } from ${JSON.stringify(join(source, "data/sqlite/schema.ts"))};
import { getRepository } from ${JSON.stringify(join(source, "data/sqlite/repository.ts"))};
import { materializeRuntimeAsset, readRuntimeAsset } from ${JSON.stringify(join(source, "core/runtime-assets.ts"))};
import { loadBundledSupportManifest } from ${JSON.stringify(join(source, "integrations/cfd/qualification/manifest.ts"))};
import { RUNTIME_ASSETS } from ${JSON.stringify(join(source, "generated/runtime-assets.ts"))};
import { renderAirfoilMeshSpec } from ${JSON.stringify(join(source, "integrations/cfd/mesh/spec.ts"))};
import { createCfdRequest } from ${JSON.stringify(join(source, "integrations/cfd/types.ts"))};
import { createOpenFOAMLowSpeedCaseDefinition, renderOpenFOAMLowSpeedCase } from ${JSON.stringify(join(source, "integrations/cfd/openfoam/case.ts"))};
console.error('support revision', loadBundledSupportManifest().revision);
// Coexist with the actual synchronous CFD consumers in this executable.
for (const asset of RUNTIME_ASSETS) await readRuntimeAsset(asset.key);
const request = createCfdRequest(${JSON.stringify(input)});
const templates = {
meshSpec: renderAirfoilMeshSpec(request.geometry, request.mesh, request.reference.chord).digest,
foundation: renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, 'foundation')).configDigest,
opencfd: renderOpenFOAMLowSpeedCase(createOpenFOAMLowSpeedCaseDefinition(request, 'opencfd')).configDigest,
};
await initializeDatabase();
const image = await decodeAsset("four-forces-nasa-pd.png");
const script = await materializeRuntimeAsset("scripts/neuralfoil_server.py");
const helper = await materializeRuntimeAsset("scripts/neuralfoil_socket_utils.py");
const reference = await readRuntimeAsset("src/integrations/cfd/assets/qualification/naca0012-re6m-m015/reference.json");
console.log(JSON.stringify({ templates, image: !!image?.width, uiuc: getRepository().getAll().filter(row => row.source === "uiuc").length, script: (await Bun.file(script).text()).includes("import neuralfoil"), helper: (await Bun.file(helper).text()).includes("default_socket_path"), referenceJson: new TextDecoder().decode(reference).includes("naca0012-re6m-m015"), cwd: process.cwd() }));
`);
			// Compile in a fresh process, as the release builder does. Bun test's
			// loader/mocks must not participate in dependency resolution.
			const builder = join(root, "build.ts");
			await writeFile(builder, `const result = await Bun.build(${JSON.stringify({ root: resolve(source, ".."), entrypoints: [entry], target: "bun", compile: { outfile: executable, autoloadBunfig: false } })}); if (!result.success) { console.error(result.logs); process.exitCode = 1; }`);
			const build = Bun.spawn([process.execPath, "run", builder], { stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(15000) });
			const [buildOut, buildError, buildExit] = await Promise.all([new Response(build.stdout).text(), new Response(build.stderr).text(), build.exited]);
			expect(buildExit, buildOut + buildError).toBe(0);
			const directory = join(root, "empty student directory é"); await mkdir(directory);
			const child = Bun.spawn([executable], {
				cwd: directory, stdout: "pipe", stderr: "pipe",
				env: { ...process.env, AEROTUI_HOME: join(root, "private data"), AEROTUI_DB_DIR: join(root, "db") },
				signal: AbortSignal.timeout(15000),
			});
			const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
			expect(exit, stderr).toBe(0);
			const result = JSON.parse(stdout) as { image: boolean; uiuc: number; script: boolean; helper: boolean; referenceJson: boolean; cwd: string };
			expect(result).toMatchObject({ templates, image: true, script: true, helper: true, referenceJson: true, cwd: await realpath(directory) });
			expect(result.uiuc).toBeGreaterThan(1500);
		} finally { await rm(root, { recursive: true, force: true }); }
	}, 30000);
	test("generated catalog has no missing files or stale metadata", async () => {
		const result = Bun.spawn([process.execPath, "run", "scripts/generate-runtime-assets.ts", "--check"], { stdout: "pipe", stderr: "pipe" });
		const [stdout, stderr, exit] = await Promise.all([new Response(result.stdout).text(), new Response(result.stderr).text(), result.exited]);
		expect(exit, stdout + stderr).toBe(0);
	});
	test("includes every declared resource family with stable paths and digests", async () => {
		const keys = RUNTIME_ASSETS.map(asset => asset.key);
		expect(keys).toEqual([...keys].sort());
		expect(new Set(keys.map(key => key.toLowerCase())).size).toBe(keys.length);
		for (const key of [
			"data/uiuc/coord_seligFmt/a18.dat",
			"src/learn/assets/four-forces-nasa-pd.png",
			"scripts/neuralfoil_server.py", "scripts/neuralfoil_socket_utils.py",
			"scripts/install-openvsp-linux.sh",
			"src/integrations/cfd/assets/qualification/naca0012-re6m-m015/reference.json",
			"src/integrations/cfd/qualification/support-manifest.json",
		]) expect(keys).toContain(key);
		expect(keys.some(key => key.endsWith(".msh.gz"))).toBe(false);
		for (const asset of RUNTIME_ASSETS) {
			const bytes = await readRuntimeAsset(asset.key);
			expect(bytes.byteLength, asset.key).toBe(asset.size);
			expect(createHash("sha256").update(bytes).digest("hex"), asset.key).toBe(asset.sha256);
			expect(Object.isFrozen(asset)).toBe(true);
			expect(asset.mode).toBe(0o600); // Helpers run through their interpreter.
		}
		expect(Object.isFrozen(RUNTIME_ASSETS)).toBe(true);
	});

	test.each(["../package.json", "/etc/passwd", "C:\\Windows\\win.ini", "src/learn/assets/../content.ts", "missing.png"])("refuses unknown or escaping asset key %s", async key => {
		await expect(readRuntimeAsset(key)).rejects.toThrow();
	});
});
