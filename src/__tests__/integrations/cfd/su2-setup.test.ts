import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activateSu2Setup, planSu2Setup, type Su2SetupVerification } from "../../../integrations/cfd/su2/setup";
import { readSu2Activation, resolveSu2Tools, snapshotSu2Executable } from "../../../integrations/cfd/su2/selection";

let root: string;
let executable: string;
let gmshExecutable: string;
const evidence: Su2SetupVerification = { version: "8.5.0", iterations: 1, lastIteration: 0,
	CL: 0.1, CD: 0.02, CM: -0.01, residuals: { p: 0.1, U: 0.2, V: 0.3, W: 0.4, nuTilda: 0.5 }, surfacePoints: 20, maximumYPlus: 30 };
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "aerotui SU2 setup-"));
	executable = join(root, "SU2 candidate"); gmshExecutable = join(root, "Gmsh candidate");
	for (const file of [executable, gmshExecutable]) { await writeFile(file, "#!/bin/sh\nexit 0\n"); await chmod(file, 0o700); }
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const dataDir = () => join(root, "student data");
const plan = () => planSu2Setup({ executable, gmshExecutable, dataDir: dataDir() });

describe("existing SU2 installation activation", () => {
	test("preview reads files without creating state or executing either tool", async () => {
		const preview = await plan();
		expect(preview.route).toBe("existing-installation");
		expect(preview.solver.path).toBe(executable);
		expect(preview.gmsh.path).toBe(gmshExecutable);
		expect(preview.solver.sha256).toMatch(/^[a-f0-9]{64}$/);
		expect(preview.digest).toBe((await plan()).digest);
		expect(Object.isFrozen(preview.solver)).toBe(true);
		expect(await Bun.file(preview.destination).exists()).toBe(false);
		expect((await readSu2Activation(dataDir())).revision).toBe("absent");
	});
	test("requires the reviewed digest before verification or activation", async () => {
		const preview = await plan(); let calls = 0;
		await expect(activateSu2Setup(preview, { approvedDigest: "unapproved", verify: async () => { calls++; return evidence; } })).rejects.toThrow(/reviewed plan/);
		expect(calls).toBe(0);
		expect(await Bun.file(preview.destination).exists()).toBe(false);
	});
	test("publishes the exact verified pair and resolves it ahead of PATH", async () => {
		const preview = await plan();
		const activated = await activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async received => {
			expect(received.solver).toEqual(preview.solver); expect(received.gmsh).toEqual(preview.gmsh); return evidence;
		} });
		expect(activated.qualified).toBe(false);
		const selected = await resolveSu2Tools({ dataDir: dataDir(), resolve: async () => { throw new Error("Unexpected PATH fallback"); } });
		expect(selected.solver).toEqual({ state: "found", path: executable });
		expect(selected.gmsh).toEqual({ state: "found", path: gmshExecutable });
		expect(selected.revision).not.toBe("absent");
	});
	test.each(["solver", "gmsh"])("rejects a changed %s before verification", async changed => {
		const preview = await plan();
		await writeFile(changed === "solver" ? executable : gmshExecutable, "#!/bin/sh\nexit 1\n");
		let calls = 0;
		await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => { calls++; return evidence; } })).rejects.toThrow(/changed/);
		expect(calls).toBe(0);
	});
	test("failed or incomplete verification preserves the previous setup", async () => {
		let preview = await plan();
		await activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => evidence });
		const before = await readFile(preview.destination);
		for (const invalid of [{ ...evidence, iterations: 0 }, { ...evidence, CL: NaN }, { ...evidence, surfacePoints: 0 }, { ...evidence, residuals: { p: 0.1 } }]) {
			preview = await plan();
			await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => invalid })).rejects.toThrow(/verification/);
			expect(await readFile(preview.destination)).toEqual(before);
		}
	});
	test("rejects candidate replacement during verification without publishing", async () => {
		const preview = await plan();
		await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => {
			await writeFile(executable, "#!/bin/sh\nexit 2\n"); return evidence;
		} })).rejects.toThrow(/changed/);
		expect((await readSu2Activation(dataDir())).revision).toBe("absent");
	});
	test("a replaced selected executable is explicit failure without PATH fallback", async () => {
		const preview = await plan();
		await activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => evidence });
		await writeFile(executable, "#!/bin/sh\nexit 2\n");
		const selected = await resolveSu2Tools({ dataDir: dataDir(), resolve: async () => { throw new Error("Unexpected PATH fallback"); } });
		expect(selected.solver.state).toBe("not-checked");
		expect(selected.solver.reason).toMatch(/changed/);
	});
	test("an activation invalidates another plan for the previous selection", async () => {
		const first = await plan(), stale = await plan();
		await activateSu2Setup(first, { approvedDigest: first.digest, verify: async () => evidence });
		let calls = 0;
		await expect(activateSu2Setup(stale, { approvedDigest: stale.digest, verify: async () => { calls++; return evidence; } })).rejects.toThrow(/changed/);
		expect(calls).toBe(0);
	});
	test("cancellation before publication preserves the previous selection", async () => {
		const preview = await plan(), controller = new AbortController();
		await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, signal: controller.signal, verify: async () => { controller.abort(); return evidence; } })).rejects.toThrow();
		expect((await readSu2Activation(dataDir())).revision).toBe("absent");
	});
	test("late cancellation after publication reports the applied selection", async () => {
		const preview = await plan(), controller = new AbortController();
		const active = await activateSu2Setup(preview, { approvedDigest: preview.digest, signal: controller.signal, verify: async () => evidence,
			publish: async (source, destination) => { await rename(source, destination); controller.abort(); } });
		expect((await readSu2Activation(dataDir())).active?.generation).toBe(active.generation);
	});
	test("concurrent applies cannot overwrite the winning selection", async () => {
		const first = await plan(), second = await plan(); let calls = 0;
		let entered!: () => void, release!: () => void;
		const running = new Promise<void>(resolve => { entered = resolve; });
		const gate = new Promise<void>(resolve => { release = resolve; });
		const winner = activateSu2Setup(first, { approvedDigest: first.digest, verify: async () => { entered(); await gate; return evidence; } });
		await running;
		const loser = activateSu2Setup(second, { approvedDigest: second.digest, verify: async () => { calls++; return evidence; } });
		const rejected = loser.then(() => null, error => error as Error);
		release();
		const applied = await winner;
		expect((await rejected)?.message).toMatch(/changed/);
		expect(calls).toBe(0);
		expect((await readSu2Activation(dataDir())).active?.generation).toBe(applied.generation);
	});
	test("a symlink inside the setup tree cannot redirect publication", async () => {
		await mkdir(dataDir(), { mode: 0o700 });
		const outside = join(root, "outside"); await mkdir(outside, { mode: 0o700 });
		await symlink(outside, join(dataDir(), "setups"));
		await expect(plan()).rejects.toThrow(/symlink/);
		expect(await Bun.file(join(outside, "su2", "active.json")).exists()).toBe(false);
	});
	test("a symlinked lock cannot modify another file", async () => {
		const preview = await plan();
		await mkdir(join(dataDir(), "setups", "su2"), { recursive: true, mode: 0o700 });
		const outside = join(root, "unrelated.sqlite"); await writeFile(outside, "preserve");
		await symlink(outside, join(dataDir(), "setups", "su2", "activation.lock.sqlite"));
		await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => evidence })).rejects.toThrow(/private regular/);
		expect(await readFile(outside, "utf8")).toBe("preserve");
	});
	test("a malformed explicit record fails detection without PATH fallback", async () => {
		const preview = await plan();
		await mkdir(join(dataDir(), "setups", "su2"), { recursive: true, mode: 0o700 });
		await writeFile(preview.destination, "{broken", { mode: 0o600 });
		const selected = await resolveSu2Tools({ dataDir: dataDir(), resolve: async () => { throw new Error("Unexpected fallback"); } });
		expect(selected.solver.state).toBe("not-checked");
		expect(selected.solver.reason).toMatch(/invalid/);
	});
	test("replacement during final pathname resolution invalidates the held snapshot", async () => {
		const original = fs.realpath; let calls = 0;
		const hook = spyOn(fs, "realpath").mockImplementation((async (...args: Parameters<typeof fs.realpath>) => {
			if (args[0] === executable && ++calls === 2) {
				await writeFile(`${executable}.next`, "#!/bin/sh\nexit 3\n", { mode: 0o700 }); await rename(`${executable}.next`, executable);
			}
			return original(...args);
		}) as typeof fs.realpath);
		try { await expect(snapshotSu2Executable(executable)).rejects.toThrow(/changed/); }
		finally { hook.mockRestore(); }
	});
	test("candidate changes while staging prevent activation", async () => {
		const preview = await plan(), original = fs.open;
		const hook = spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
			if (String(args[0]).endsWith(".tmp")) await writeFile(executable, "#!/bin/sh\nexit 4\n");
			return original(...args);
		});
		try { await expect(activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => evidence })).rejects.toThrow(/changed/); }
		finally { hook.mockRestore(); }
		expect((await readSu2Activation(dataDir())).revision).toBe("absent");
	});
	test("cleanup failure after publication cannot report a failed activation", async () => {
		const preview = await plan(), original = fs.rm; let published = false;
		const hook = spyOn(fs, "rm").mockImplementation(async (...args: Parameters<typeof fs.rm>) => {
			if (published && String(args[0]).endsWith(".tmp")) throw Object.assign(new Error("Fixture cleanup failure"), { code: "EIO" });
			return original(...args);
		});
		try {
			const applied = await activateSu2Setup(preview, { approvedDigest: preview.digest, verify: async () => evidence,
				publish: async (source, destination) => { await rename(source, destination); published = true; } });
			expect((await readSu2Activation(dataDir())).active?.generation).toBe(applied.generation);
		} finally { hook.mockRestore(); }
	});
});
