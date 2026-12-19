import { afterEach, describe, expect, test } from "bun:test";
import { link, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atomicCopy, fileHash, nativeBuildPlugin, readArtifact, readPatches, recordEmbeddedLibraries, releaseTarget, run, sha256, tarExecutable, verifiedDownload, verifyVersions, type NativeArtifact } from "../../../scripts/native-opentui";
import { NATIVE_TARGETS, OPENTUI_VERSION, PATCHES, RELEASE_TARGETS } from "../../../scripts/native-opentui-manifest";

const roots: string[] = [];
async function temporary(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "aerotui-native-packaging-"));
	roots.push(root);
	return root;
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function artifact(root: string): Promise<NativeArtifact> {
	const library = join(root, "libopentui.so");
	const entrypoint = join(root, "index.bun.js");
	await writeFile(library, "native fixture bytes: é界\0");
	await writeFile(entrypoint, 'const asset = await import("./libopentui.so", { with: { type: "file" } });\nexport default asset.default;\n');
	const result: NativeArtifact = { target: "core-linux-x64", key: "recipe", sha256: await fileHash(library), library, entrypoint };
	await writeFile(join(root, "manifest.json"), JSON.stringify(result));
	return result;
}

describe("native dependency delivery", () => {
	test("covers every release architecture and both Linux libc branches", () => {
		expect(Object.keys(RELEASE_TARGETS)).toHaveLength(5);
		const covered: string[] = Object.values(RELEASE_TARGETS).flat();
		expect(covered.sort()).toEqual(Object.keys(NATIVE_TARGETS).sort());
		for (const target of ["bun-linux-x64", "bun-linux-arm64"] as const) expect(RELEASE_TARGETS[target]).toHaveLength(2);
		expect(() => releaseTarget("bun-windows-arm64")).toThrow("Unsupported release target");
		expect(() => releaseTarget("../outside")).toThrow();
		expect(tarExecutable("linux")).toBe("tar");
		expect(tarExecutable("darwin")).toBe("tar");
		expect(tarExecutable("win32", "C:\\Windows")).toBe("C:\\Windows\\System32\\tar.exe");
		expect(tarExecutable("win32", "D:\\Win\\")).toBe("D:\\Win\\System32\\tar.exe");
	});

	test("rejects a matching installed version when the project allows an unreviewed upgrade", async () => {
		const root = await temporary();
		await mkdir(join(root, "node_modules/@opentui/core"), { recursive: true });
		await writeFile(join(root, "package.json"), JSON.stringify({ dependencies: { "@opentui/core": `^${OPENTUI_VERSION}` } }));
		await writeFile(join(root, "node_modules/@opentui/core/package.json"), JSON.stringify({ version: OPENTUI_VERSION }));
		await expect(verifyVersions(root, ["core-linux-x64"])).rejects.toThrow("require pinned");
	});

	test("atomic install detaches shared Bun-cache/worktree hardlinks", async () => {
		const root = await temporary();
		const shared = join(root, "other-worktree.so");
		const local = join(root, "local.so");
		const patched = join(root, "patched.so");
		await writeFile(shared, "original"); await link(shared, local); await writeFile(patched, "corrected");
		expect((await lstat(shared)).ino).toBe((await lstat(local)).ino);
		await atomicCopy(patched, local);
		expect(await readFile(shared, "utf8")).toBe("original");
		expect(await readFile(local, "utf8")).toBe("corrected");
		expect((await lstat(shared)).ino).not.toBe((await lstat(local)).ino);
	});

	test("applies verified patch snapshots and rejects later unreviewed edits", async () => {
		const root = await temporary();
		await mkdir(join(root, "patches/opentui"), { recursive: true });
		for (const patch of PATCHES) await writeFile(join(root, "patches/opentui", patch.file), await readFile(join(process.cwd(), "patches/opentui", patch.file)));
		const snapshots = await readPatches(root);
		await writeFile(join(root, "patches/opentui", PATCHES[0].file), "changed during download");
		expect(sha256(snapshots[0].bytes)).toBe(PATCHES[0].sha256);
		await expect(readPatches(root)).rejects.toThrow("Unreviewed OpenTUI patch");
	});

	test("failed or symlinked installation preserves the existing library", async () => {
		const root = await temporary();
		const shared = join(root, "shared");
		await writeFile(shared, "original");
		await expect(atomicCopy(join(root, "missing"), shared)).rejects.toThrow();
		expect(await readFile(shared, "utf8")).toBe("original");
		await symlink(shared, join(root, "alias"));
		await expect(atomicCopy(shared, join(root, "alias"))).rejects.toThrow("Refusing symlink");
		expect(await readFile(shared, "utf8")).toBe("original");
	});

	test("cache reuse requires the exact recipe, target, adapter and library hash", async () => {
		const root = await temporary();
		const value = await artifact(root);
		expect(await readArtifact(root, value.target, value.key)).toEqual(value);
		expect(await readArtifact(root, value.target, "changed-patch-or-compiler")).toBeNull();
		expect(await readArtifact(root, "core-linux-arm64", value.key)).toBeNull();
		await writeFile(value.library, "corrupted");
		expect(await readArtifact(root, value.target, value.key)).toBeNull();
		await artifact(root);
		await writeFile(value.entrypoint, "export default '/unpatched.so';");
		expect(await readArtifact(root, value.target, value.key)).toBeNull();
		await artifact(root);
		await writeFile(join(root, "manifest.json"), "partial interrupted write");
		expect(await readArtifact(root, value.target, value.key)).toBeNull();
	});

	test("verified archives work offline from cache and recover corrupted downloads", async () => {
		const root = await temporary();
		const payload = "pinned source archive";
		let requests = 0;
		let response = payload;
		const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { requests++; return new Response(response); } });
		const spec = { url: server.url.href, sha256: sha256(payload), size: payload.length };
		try {
			const archive = await verifiedDownload(spec, root);
			expect(await readFile(archive, "utf8")).toBe(payload);
			expect(await verifiedDownload(spec, root)).toBe(archive);
			expect(requests).toBe(1);
			await writeFile(archive, "tampered");
			await verifiedDownload(spec, root);
			expect(requests).toBe(2);
			await rm(archive);
			response = "wrong";
			await expect(verifiedDownload(spec, root)).rejects.toThrow("checksum/size mismatch");
			response = `${payload}too long`;
			await expect(verifiedDownload(spec, root)).rejects.toThrow("exceeds pinned size");
			response = payload;
			await verifiedDownload(spec, root);
		} finally { await server.stop(true); }
		expect(await fileHash(await verifiedDownload(spec, root))).toBe(spec.sha256);
	});

	test("verifiedDownload falls back across pinned mirror URLs on upstream errors", async () => {
		const root = await temporary();
		const payload = "mirror verified archive";
		const hits: string[] = [];
		const server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch(req) {
				const pathname = new URL(req.url).pathname;
				hits.push(pathname);
				if (pathname === "/primary") return new Response("unavailable", { status: 503 });
				if (pathname === "/mirror1") return new Response("not found", { status: 404 });
				return new Response(payload);
			},
		});
		const base = server.url.href.replace(/\/$/, "");
		try {
			const archive = await verifiedDownload(
				{
					url: `${base}/primary`,
					fallbackUrls: [`${base}/mirror1`, `${base}/mirror2`],
					sha256: sha256(payload),
					size: payload.length,
				},
				root,
			);
			expect(await readFile(archive, "utf8")).toBe(payload);
			expect(hits).toEqual(["/primary", "/mirror1", "/mirror2"]);
		} finally {
			await server.stop(true);
		}
	});

	test("ordinary Bun compilation embeds the selected bytes and detects missing/replaced assets", async () => {
		const root = await temporary();
		const value = await artifact(root);
		const entry = join(root, "app.ts");
		await writeFile(entry, 'import path from "@opentui/core-linux-x64"; console.log(path);');
		const native = nativeBuildPlugin([value]);
		const binary = join(root, process.platform === "win32" ? "app.exe" : "app");
		const built = await Bun.build({ entrypoints: [entry], plugins: [native.plugin], target: "bun", compile: { outfile: binary, autoloadBunfig: false } });
		expect(built.success).toBe(true);
		native.verify();
		await recordEmbeddedLibraries(binary, [value]);
		expect(JSON.parse(await readFile(`${binary}.native.json`, "utf8"))).toMatchObject({ binary: await fileHash(binary), libraries: [{ target: value.target, sha256: value.sha256 }] });
		await writeFile(value.library, "different native bytes");
		await expect(recordEmbeddedLibraries(binary, [value])).rejects.toThrow("does not embed verified");
		expect(() => nativeBuildPlugin([value]).verify()).toThrow("omitted corrected library");
	}, 30000);

	test.skipIf(process.platform !== "linux")("cancellation kills the owned build process and its descendant", async () => {
		const root = await temporary();
		const pids = join(root, "pids.json");
		const controller = new AbortController();
		const code = "import os,subprocess,json,time,sys; p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)']); open(sys.argv[1],'w').write(json.dumps([os.getpid(),p.pid])); time.sleep(30)";
		const operation = run(["python3", "-c", code, pids], root, controller.signal, 10000);
		const outcome = operation.then(() => null, (error: Error) => error);
		try {
			const deadline = Date.now() + 5000;
			while (!await Bun.file(pids).exists() && Date.now() < deadline) await Bun.sleep(25);
			const owned = await Bun.file(pids).json() as number[];
			controller.abort();
			expect((await outcome)?.message).toContain("cancelled");
			for (const pid of owned) {
				let state = "gone";
				try { const stat = await readFile(`/proc/${pid}/stat`, "utf8"); state = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0]; } catch {}
				expect(["gone", "Z"]).toContain(state);
			}
		} finally { controller.abort(); await operation.catch(() => {}); }
	}, 15000);
});
