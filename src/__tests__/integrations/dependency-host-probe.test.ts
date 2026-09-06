import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHostDependencyProbe, getHostDependencyReport } from "../../integrations/deps/host-probe";
import { collectDependencyReport } from "../../integrations/deps/collector";
import { runCommandTreeArgv } from "../../integrations/process-runner";
import { pythonExecutable } from "../../core/paths";

let root = "";
const context = { mode: "detect" as const, signal: new AbortController().signal };
const verify = { ...context, mode: "verify" as const };
const fixtureTest = process.platform === "win32" ? test.skip : test;
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "dependency-host-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
async function executable(body: string): Promise<string> {
	const path = join(root, "tool with ' spaces");
	await writeFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
	return path;
}

fixtureTest("routine detection never invokes an installed tool", async () => {
	const marker = join(root, "ran");
	const path = await executable(`touch ${quote(marker)}; sleep 10`);
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	const result = await probe("git", context);
	expect(result.state).toBe("detected");
	expect(result.path).toBe(path);
	expect(await Bun.file(marker).exists()).toBe(false);
});

test("inconclusive PATH evidence stays distinct from missing", async () => {
	const missing = createHostDependencyProbe({ resolve: async () => ({ state: "missing", reason: "Not found on PATH" }) });
	const timeout = createHostDependencyProbe({ resolve: async () => ({ state: "not-checked", reason: "PATH lookup timed out" }) });
	expect((await missing("git", context)).state).toBe("missing");
	expect((await timeout("git", context)).state).toBe("not-checked");
});

fixtureTest("version output alone does not establish Git operation", async () => {
	const path = await executable("printf 'git version 2.50.0\\n'");
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	expect((await probe("git", verify)).state).toBe("broken");
});

fixtureTest("explicit Git verification checks the known empty-object hash", async () => {
	const path = await executable("printf 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\\n'");
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	const result = await probe("git", verify);
	expect(result.state).toBe("operational");
	expect(result.checks.some(check => check.level === "operation" && check.outcome === "passed")).toBe(true);
});

fixtureTest("a present container client does not imply runtime readiness", async () => {
	const path = await executable("printf 'synthetic-private-service-error' >&2; exit 1");
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	expect((await probe("docker", context)).state).toBe("detected");
	const result = await probe("docker", verify);
	expect(result.state).toBe("activation-required");
	expect(JSON.stringify(result)).not.toContain("synthetic-private-service-error");
});

fixtureTest("a responding runtime remains unverified for actually running containers", async () => {
	const path = await executable("printf '{\"ServerVersion\":\"28.0.0\"}\\n'");
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	const result = await probe("docker", verify);
	expect(result.state).toBe("detected");
	expect(result.checks.some(check => check.level === "activation" && check.outcome === "passed")).toBe(true);
	expect(result.reason).toContain("container execution");
});

fixtureTest("collector cancellation terminates a hanging tool and preserves the deadline reason", async () => {
	const pidFile = join(root, "pid");
	const path = await executable(`printf '%s' "$$" > ${quote(pidFile)}; exec sleep 10`);
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	const report = await collectDependencyReport({ platform: { os: process.platform, architecture: process.arch }, dependencies: ["git"], mode: "verify", probeTimeoutMs: 150 }, probe);
	expect(report.dependencies.git.state).toBe("not-checked");
	expect(report.dependencies.git.reason).toContain("timed out");
	expect(report.collection.unsettledDependencies).toEqual([]);
	const pid = Number(await readFile(pidFile, "utf8"));
	expect(() => process.kill(pid, 0)).toThrow();
});

fixtureTest("NeuralFoil detection uses the managed interpreter without importing packages", async () => {
	const marker = join(root, "imported");
	const path = await executable(`touch ${quote(marker)}`);
	const probe = createHostDependencyProbe({ neuralFoilPython: async () => path });
	const result = await probe("neuralfoil", context);
	expect(result.state).toBe("detected");
	expect(result.path).toBe(path);
	expect(await Bun.file(marker).exists()).toBe(false);
});

test("an absent managed environment leaves the bridge's system fallback unchecked during detection", async () => {
	const probe = createHostDependencyProbe({ neuralFoilPython: async () => null, resolve: async () => ({ state: "found", path: "/fake/system-python" }) });
	const result = await probe("neuralfoil", context);
	expect(result.state).toBe("not-checked");
	expect(result.path).toBe("/fake/system-python");
	expect(result.reason).toContain("system Python");
});

fixtureTest("explicit NeuralFoil verification follows the bridge's system fallback", async () => {
	const path = await executable(`printf '%s\\n' '{"probe":"aerotui-neuralfoil-v1","version":"0.3.2","CL":0,"CD":0.01,"CM":0}'`);
	const names: string[] = [];
	const probe = createHostDependencyProbe({ neuralFoilPython: async () => null, resolve: async name => { names.push(name); return { state: "found", path }; } });
	expect((await probe("neuralfoil", verify)).state).toBe("operational");
	expect(names).toEqual([process.platform === "win32" ? "python" : "python3"]);
});

test("unimplemented specialist probes remain explicitly unchecked", async () => {
	const probe = createHostDependencyProbe({ resolve: async () => { throw new Error("must not guess package locations"); } });
	for (const id of ["openfoam", "openvspPythonApi", "glm", "ai-provider:anthropic"] as const) {
		const result = await probe(id, context);
		expect(result.state).toBe("not-checked");
		expect(result.reason).toContain("specialist");
	}
});

fixtureTest("probe output limits stop noisy executables without persisting raw output", async () => {
	const path = await executable("while :; do printf 'synthetic-private-output%.0s' 1; done");
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }), run: options => runCommandTreeArgv({ ...options, maxOutputBytes: 1024 }) });
	const result = await probe("git", verify);
	expect(result.state).toBe("not-checked");
	expect(result.reason).toContain("output limit");
	expect(JSON.stringify(result)).not.toContain("synthetic-private-output");
});

fixtureTest("NeuralFoil verification requires finite aerodynamic output and positive drag", async () => {
	const path = await executable(`printf '%s\\n' '{"probe":"aerotui-neuralfoil-v1","version":"0.3.2","CL":0,"CD":0.01,"CM":0}'`);
	const probe = createHostDependencyProbe({ neuralFoilPython: async () => path });
	expect((await probe("neuralfoil", verify)).state).toBe("operational");
	await writeFile(path, `#!/bin/sh\nprintf '%s\\n' '{"probe":"aerotui-neuralfoil-v1","version":"0.3.2","CL":0,"CD":-1,"CM":0}'\n`, { mode: 0o700 });
	expect((await probe("neuralfoil", verify)).state).toBe("broken");
	await writeFile(path, `#!/bin/sh\nprintf '%s\\n' '{"probe":"aerotui-neuralfoil-v1","version":"0.3.2","CL":1e999,"CD":0.01,"CM":0}'\n`, { mode: 0o700 });
	expect((await probe("neuralfoil", verify)).state).toBe("broken");
});

fixtureTest("Python verification rejects an incompatible major version", async () => {
	const path = await executable(`printf '%s\\n' '{"probe":"aerotui-python-v1","version":"2.7.18"}'`);
	const probe = createHostDependencyProbe({ resolve: async () => ({ state: "found", path }) });
	expect((await probe("python", verify)).state).toBe("incompatible");
});

test("C and C++ compiler evidence is required for the GNU toolchain", async () => {
	const probe = createHostDependencyProbe({ resolve: async name => name === "gcc" ? { state: "found", path: "/fake/gcc" } : { state: "missing", reason: "Not found on PATH" } });
	expect((await probe("gcc", context)).state).toBe("missing");
});

test("AI version arguments come from the shared agent registry", async () => {
	const { AGENTS } = await import("../../integrations/ai-cli/agents");
	const calls: string[][] = [];
	const probe = createHostDependencyProbe({
		resolve: async name => ({ state: "found", path: `/fake/${name}` }),
		run: async options => {
			calls.push(options.args);
			return { success: true, output: "v1.2.3", stdout: "v1.2.3", stderr: "", code: 0, signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false };
		},
	});
	for (const agent of Object.values(AGENTS)) {
		const result = await probe(`ai-cli:${agent.tool}`, verify);
		expect(result.state).toBe("detected");
		expect(calls.at(-1)).toEqual([`/fake/${agent.command}`, ...agent.versionArgs]);
	}
});

test("the host service preserves platform and distinguishes core from optional feature readiness", async () => {
	const hooks = { resolve: async () => ({ state: "found" as const, path: "/fake/git" }) };
	const core = await getHostDependencyReport({ dependencies: ["git"] }, hooks);
	expect(core.platform).toEqual({ os: process.platform, architecture: process.arch });
	expect(core.collection.mode).toBe("detect");
	expect(core.ready).toBe(true);
	const selected = await getHostDependencyReport({ dependencies: [], features: ["git"] }, hooks);
	expect(selected.ready).toBe(false);
	expect(selected.dependencies.git.state).toBe("detected");
});

test("pre-cancelled host inspection calls no resolver", async () => {
	let calls = 0;
	const probe = createHostDependencyProbe({ resolve: async () => { calls++; throw new Error("must not start"); } });
	expect((await probe("git", { ...verify, signal: AbortSignal.abort() })).state).toBe("not-checked");
	expect(calls).toBe(0);
});

async function isolatedProbe(script: string, env: Record<string, string>): Promise<Record<string, unknown>> {
	const modulePath = join(import.meta.dir, "../../integrations/deps/host-probe.ts");
	const child = Bun.spawn([process.execPath, "-e", `const host=await import(${JSON.stringify(modulePath)}); ${script}`], {
		env: { ...process.env, AEROTUI_HOME: root, ...env }, stdout: "pipe", stderr: "pipe",
	});
	const [output, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect(code, error).toBe(0);
	return JSON.parse(output.trim());
}

test.skipIf(!Bun.which(pythonExecutable()))("Python verification exposes the same inherited environment failure as the application", async () => {
	const path = Bun.which(pythonExecutable())!;
	const result = await isolatedProbe(`const probe=host.createHostDependencyProbe({resolve:async()=>({state:"found",path:${JSON.stringify(path)}})}); console.log(JSON.stringify(await probe("python",{mode:"verify",signal:new AbortController().signal})));`, { PYTHONHOME: join(root, "invalid-python-home") });
	expect(result.state).toBe("broken");
});

test.skipIf(!Bun.which("git"))("Git verification accepts a working SHA-256 repository selected by the environment", async () => {
	const git = Bun.which("git")!;
	const repository = join(root, "sha256-repository");
	const init = await runCommandTreeArgv({ args: [git, "init", "--bare", "--object-format=sha256", repository], stdin: "ignore", timeout: 5000, maxOutputBytes: 4096 });
	expect(init.success).toBe(true);
	const result = await isolatedProbe(`const probe=host.createHostDependencyProbe({resolve:async()=>({state:"found",path:${JSON.stringify(git)}})}); console.log(JSON.stringify(await probe("git",{mode:"verify",signal:new AbortController().signal})));`, { GIT_DIR: repository });
	expect(result.state).toBe("operational");
});

fixtureTest("NeuralFoil refresh reconciles a removed managed interpreter with the bridge cache", async () => {
	const installerPath = join(import.meta.dir, "../../integrations/neuralfoil/installer.ts");
	const path = await executable(`printf '%s\\n' '{"probe":"aerotui-neuralfoil-v1","version":"0.3.2","CL":0,"CD":0.01,"CM":0}'`);
	const result = await isolatedProbe(`const installer=await import(${JSON.stringify(installerPath)}); const fs=await import("node:fs/promises"); const p=await import("node:path"); const managed=installer.neuralFoilVenvPython(); await fs.mkdir(p.dirname(managed),{recursive:true}); await fs.writeFile(managed,"temporary interpreter"); installer.neuralFoilPython(); await fs.rm(managed); const probe=host.createHostDependencyProbe({resolve:async()=>({state:"found",path:${JSON.stringify(path)}})}); const report=await probe("neuralfoil",{mode:"verify",signal:new AbortController().signal}); console.log(JSON.stringify({state:report.state,cached:installer.neuralFoilPython()}));`, {});
	expect(result.state).toBe("operational");
	expect(result.cached).toBeNull();
});

fixtureTest("NeuralFoil cannot publish verification invalidated while the model check runs", async () => {
	const installerPath = join(import.meta.dir, "../../integrations/neuralfoil/installer.ts");
	const result = await isolatedProbe(`const installer=await import(${JSON.stringify(installerPath)}); const fs=await import("node:fs/promises"); const p=await import("node:path"); const managed=installer.neuralFoilVenvPython(); await fs.mkdir(p.dirname(managed),{recursive:true}); await fs.writeFile(managed,"temporary interpreter",{mode:0o700}); const probe=host.createHostDependencyProbe({run:async()=>{installer.clearNeuralFoilCache(); const output=JSON.stringify({probe:"aerotui-neuralfoil-v1",version:"0.3.2",CL:0,CD:0.01,CM:0}); return {success:true,output,stdout:output,stderr:"",code:0,signal:null,timedOut:false,cancelled:false,outputLimitExceeded:false,spawnFailed:false};}}); console.log(JSON.stringify(await probe("neuralfoil",{mode:"verify",signal:new AbortController().signal})));`, {});
	expect(result.state).toBe("not-checked");
	expect(result.reason).toContain("changed");
});

fixtureTest("replacing the selected NeuralFoil interpreter invalidates its in-flight check", async () => {
	const path = await executable("exit 0");
	const probe = createHostDependencyProbe({ neuralFoilPython: async () => path, run: async () => {
		await writeFile(path, "replacement interpreter with different bytes");
		const output = JSON.stringify({ probe: "aerotui-neuralfoil-v1", version: "0.3.2", CL: 0, CD: 0.01, CM: 0 });
		return { success: true, output, stdout: output, stderr: "", code: 0, signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false };
	} });
	const result = await probe("neuralfoil", verify);
	expect(result.state).toBe("not-checked");
	expect(result.reason).toContain("changed");
});
