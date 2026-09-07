import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";
import { OpenFOAMDetectionCache } from "../../integrations/cfd/openfoam/detection-cache";
import { probeOpenFOAMCapabilities, probeOpenFOAMTutorialCapabilities } from "../../integrations/cfd/openfoam/probe";
import { installDependencies } from "../../integrations/deps/installer";
import type { PlatformInfo } from "../../integrations/deps/package-manager";
import { detectOpenFOAMAsync, openInParaView, resetOpenFOAMCache } from "../../integrations/openfoam/service";
import { runCommandTreeArgv } from "../../integrations/process-runner";
import { getHostDependencyReport } from "../../integrations/deps/host-probe";

let root = "";
let oldActivation: string | undefined;
let oldDataDir: string | undefined;
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "openfoam-detection-"));
	await mkdir(join(root, "bin"));
	oldActivation = process.env.OPENFOAM_BASHRC;
	oldDataDir = process.env.AEROTUI_HOME;
	process.env.AEROTUI_HOME = join(root, "app-home");
	process.env.OPENFOAM_BASHRC = join(root, "bashrc");
	await writeFile(join(root, "bashrc"), `printf 'checked\\n' >> ${quote(join(root, "checks"))}\nexport WM_PROJECT=OpenFOAM WM_PROJECT_VERSION=13 WM_PROJECT_DIR=${quote(root)} FOAM_TUTORIALS=${quote(join(root, "tutorials"))}\nexport PATH=${quote(join(root, "bin"))}:"$PATH"\n`);
	for (const command of ["foamRun", "gmsh"]) {
		await writeFile(join(root, "bin", command), `#!/bin/sh\nprintf 'executed\\n' >> ${quote(join(root, "tool-ran"))}\nexit 1\n`, { mode: 0o755 });
	}
	await resetOpenFOAMCache();
});
afterEach(async () => {
	if (oldActivation === undefined) delete process.env.OPENFOAM_BASHRC;
	else process.env.OPENFOAM_BASHRC = oldActivation;
	await resetOpenFOAMCache();
	await rm(root, { recursive: true, force: true });
	if (oldDataDir === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = oldDataDir;
});

test("routine detection discovers the environment without meshing or executing a solver", async () => {
	const status = await detectOpenFOAMAsync();
	expect(status.available).toBe(true);
	expect(status.version).toBe("13");
	expect(await Bun.file(join(root, "tool-ran")).exists()).toBe(false);
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
});

test("concurrent checks share one stable environment inspection pair", async () => {
	const statuses = await Promise.all([detectOpenFOAMAsync(), detectOpenFOAMAsync(), detectOpenFOAMAsync()]);
	expect(statuses.every((status) => status.available)).toBe(true);
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
});

test.skipIf(process.platform === "win32")("host discovery lets cold activation fill its cache beyond five seconds", async () => {
	const activation = join(root, "bashrc");
	await writeFile(activation, `sleep 2.7\n${await readFile(activation, "utf8")}`);
	const report = await getHostDependencyReport({ dependencies: ["openfoam"] });
	expect(report.collection.status).toBe("completed");
	expect(report.dependencies.openfoam.state).toBe("detected");
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
	// Bound the report after imports separately from process startup/cleanup.
	// A cache miss cannot complete within 1.5s: one activation takes 2.7s.
	const script = 'import {getHostDependencyReport} from "./src/integrations/deps/host-probe"; console.log(JSON.stringify(await getHostDependencyReport({dependencies:["openfoam"],timeoutMs:1500})));';
	const child = await runCommandTreeArgv({
		args: [process.execPath, "-e", script], env: process.env, stdin: "ignore",
		timeout: 10000, killGraceMs: 100, maxOutputBytes: 64 * 1024,
	});
	expect(child.success, child.stderr || child.error).toBe(true);
	const cached = JSON.parse(child.stdout);
	expect(cached.collection.status).toBe("completed");
	expect(cached.dependencies.openfoam.state).toBe("detected");
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
	expect(await Bun.file(join(root, "tool-ran")).exists()).toBe(false);
}, 20000);

test.skipIf(process.platform === "win32")("host cold discovery still obeys an explicit short report deadline", async () => {
	const activation = join(root, "bashrc");
	await writeFile(activation, `sleep 10\n${await readFile(activation, "utf8")}`);
	const started = performance.now();
	const report = await getHostDependencyReport({ dependencies: ["openfoam"], timeoutMs: 100 });
	expect(report.collection.status).toBe("timed-out");
	expect(report.dependencies.openfoam.state).toBe("not-checked");
	expect(performance.now() - started).toBeLessThan(3000);
	expect(await Bun.file(join(root, "app-home", "cache", "openfoam-detection", "status.json")).exists()).toBe(false);
}, 5000);

test("a pre-cancelled cache reader starts no installation inspection", async () => {
	let calls = 0;
	const cache = new OpenFOAMDetectionCache({ find: async () => { calls++; return null; }, inspect: async () => { calls++; return null; }, cacheDir: () => join(root, "cancelled-cache") });
	expect(await cache.detect(AbortSignal.abort())).toBeNull();
	expect(calls).toBe(0);
});

test.skipIf(process.platform === "win32")("cancelling the last reader terminates and reaps its owned inspection", async () => {
	const controller = new AbortController();
	let pid = 0;
	let cancelled = false;
	const cache = new OpenFOAMDetectionCache({
		cacheDir: () => join(root, "cancelled-inspection"), find: async () => join(root, "bashrc"),
		inspect: async (_activation, signal) => {
			const result = await runCommandTreeArgv({ args: ["/bin/sh", "-c", "echo $$; exec sleep 10"], signal, timeout: 600, killGraceMs: 100, maxOutputBytes: 4096, stdin: "ignore", onOutput: output => {
				const found = output.trim().match(/^\d+$/);
				if (found) { pid = Number(found[0]); controller.abort(); }
			} });
			cancelled = result.cancelled;
			return null;
		},
	});
	expect(await cache.detect(controller.signal)).toBeNull();
	expect(cancelled).toBe(true);
	expect(pid).toBeGreaterThan(0);
	expect(() => process.kill(pid, 0)).toThrow();
	expect(await Bun.file(join(root, "cancelled-inspection", "status.json")).exists()).toBe(false);
});

test("cancelling one shared reader leaves the other reader's inspection running", async () => {
	const first = new AbortController();
	const second = new AbortController();
	let started: () => void = () => {};
	let release: () => void = () => {};
	let joined: () => void = () => {};
	const reached = new Promise<void>(resolve => { started = resolve; });
	const gate = new Promise<void>(resolve => { release = resolve; });
	const secondFound = new Promise<void>(resolve => { joined = resolve; });
	let observeSecond = false;
	let calls = 0;
	let inspectionAborted = false;
	const cache = new OpenFOAMDetectionCache({
		cacheDir: () => join(root, "shared-readers"),
		find: async () => { if (observeSecond) { observeSecond = false; joined(); } return join(root, "bashrc"); },
		inspect: async (_activation, signal) => {
			if (++calls === 1) { signal?.addEventListener("abort", () => { inspectionAborted = true; }); started(); await gate; }
			return { activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version: "13", tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } };
		},
	});
	const a = cache.detect(first.signal);
	await reached;
	observeSecond = true;
	const b = cache.detect(second.signal);
	await secondFound;
	await Bun.sleep(0); // Drain the second reader's subscription microtasks.
	first.abort();
	try {
		const cancelled = await Promise.race([a.then(value => ({ settled: true, value })), Bun.sleep(100).then(() => ({ settled: false, value: null }))]);
		expect(cancelled).toEqual({ settled: true, value: null });
		expect(inspectionAborted).toBe(false);
	} finally { release(); await Promise.all([a, b]); }
	expect((await b)?.version).toBe("13");
	expect(calls).toBe(2);
});

test("changing the selected CFD activation script invalidates old version evidence", async () => {
	expect((await detectOpenFOAMAsync()).version).toBe("13");
	const next = join(root, "other-bashrc");
	await writeFile(next, (await readFile(join(root, "bashrc"), "utf8")).replace("VERSION=13", "VERSION=14"));
	process.env.OPENFOAM_BASHRC = next;
	expect((await detectOpenFOAMAsync()).version).toBe("14");
});

test("replacing activation contents invalidates cached version evidence", async () => {
	expect((await detectOpenFOAMAsync()).version).toBe("13");
	await writeFile(join(root, "bashrc"), (await readFile(join(root, "bashrc"), "utf8")).replace("VERSION=13", "VERSION=14"));
	expect((await detectOpenFOAMAsync()).version).toBe("14");
});

test("a fresh app process reuses unchanged installation detection", async () => {
	const script = 'import {detectOpenFOAMAsync} from "./src/integrations/openfoam/service"; console.log(JSON.stringify(await detectOpenFOAMAsync()));';
	for (let attempt = 0; attempt < 2; attempt++) {
		const child = Bun.spawn([process.execPath, "-e", script], { env: process.env, stdout: "pipe", stderr: "pipe" });
		const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		expect(code, errors).toBe(0);
		expect(JSON.parse(output).version).toBe("13");
	}
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
});

test("invalidating during a check prevents its old result from repopulating the cache", async () => {
	let release: () => void = () => {};
	let started: () => void = () => {};
	const waiting = new Promise<void>((resolve) => { release = resolve; });
	const reached = new Promise<void>((resolve) => { started = resolve; });
	let calls = 0;
	const cache = new OpenFOAMDetectionCache({
		cacheDir: () => join(root, "race-cache"), find: async () => join(root, "bashrc"),
		inspect: async () => {
			const call = ++calls;
			if (call === 1) { started(); await waiting; }
			return { activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version: call === 1 ? "13" : "14", tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } };
		},
	});
	const old = cache.detect();
	await reached;
	await cache.invalidate();
	expect((await cache.detect())?.version).toBe("14");
	release();
	expect(await old).toBeNull();
	expect((await cache.detect())?.version).toBe("14");
	expect(calls).toBe(3);
});

test("even a failed package installation invalidates cached CFD setup facts", async () => {
	await detectOpenFOAMAsync();
	const platform: PlatformInfo = { os: "linux", distro: "debian", arch: "x64", packageManager: { name: "apt", installCmd: "false", updateCmd: "true", checkCmd: "true", requiresSudo: false } };
	const result = await installDependencies(["xfoil"], { platform, skipPrompt: true });
	expect(result.success).toBe(false);
	await detectOpenFOAMAsync();
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(4));
});

test("editing version-specific user preferences invalidates cached environment facts", async () => {
	const priorHome = process.env.HOME;
	const userHome = join(root, "user");
	const prefs = join(userHome, ".OpenFOAM", "13", "prefs.sh");
	await mkdir(dirname(prefs), { recursive: true });
	await writeFile(prefs, "export WM_PROJECT_VERSION=13\n");
	await writeFile(join(root, "bashrc"), (await readFile(join(root, "bashrc"), "utf8")) + '\nsource "$HOME/.OpenFOAM/13/prefs.sh"\n');
	try {
		process.env.HOME = userHome;
		expect((await detectOpenFOAMAsync()).version).toBe("13");
		await writeFile(prefs, "export WM_PROJECT_VERSION=14\n");
		expect((await detectOpenFOAMAsync()).version).toBe("14");
	} finally {
		if (priorHome === undefined) delete process.env.HOME;
		else process.env.HOME = priorHome;
	}
});

test("a cache hit cannot return facts for an environment that changed while awaiting discovery", async () => {
	const priorLibraryPath = process.env.LD_LIBRARY_PATH;
	let release: () => void = () => {};
	let reached: () => void = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	const started = new Promise<void>((resolve) => { reached = resolve; });
	let block = false;
	const cache = new OpenFOAMDetectionCache({
		cacheDir: () => join(root, "context-cache"),
		find: async () => { if (block) { reached(); await gate; } return join(root, "bashrc"); },
		inspect: async () => ({ activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version: process.env.LD_LIBRARY_PATH!, tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } }),
	});
	try {
		process.env.LD_LIBRARY_PATH = "old";
		expect((await cache.detect())?.version).toBe("old");
		block = true;
		const pending = cache.detect();
		await started;
		process.env.LD_LIBRARY_PATH = "new";
		release();
		expect(await pending).toBeNull();
		expect((await cache.detect())?.version).toBe("new");
	} finally {
		release();
		if (priorLibraryPath === undefined) delete process.env.LD_LIBRARY_PATH;
		else process.env.LD_LIBRARY_PATH = priorLibraryPath;
	}
});

test("an explicitly selected relative activation path is resolved consistently", async () => {
	process.env.OPENFOAM_BASHRC = relative(process.cwd(), join(root, "bashrc"));
	expect((await detectOpenFOAMAsync()).available).toBe(true);
});

test("ParaView checks keep the event loop responsive and reuse setup detection", async () => {
	await writeFile(join(root, "bashrc"), (await readFile(join(root, "bashrc"), "utf8")) + '\nsleep 0.1\n');
	let heartbeats = 0;
	const timer = setInterval(() => { heartbeats++; }, 5);
	try {
		for (let attempt = 0; attempt < 2; attempt++) await openInParaView(join(root, "missing-case"));
		expect(heartbeats).toBeGreaterThan(0);
		expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(2));
	} finally { clearInterval(timer); }
});

test("versioned site preferences are tracked from the activated environment", async () => {
	const site = join(root, "custom-site");
	const prefs = join(site, "13", "etc", "prefs.sh");
	await mkdir(dirname(prefs), { recursive: true });
	await writeFile(prefs, "export WM_PROJECT_VERSION=13\n");
	await writeFile(join(root, "bashrc"), (await readFile(join(root, "bashrc"), "utf8")) + `\nexport WM_PROJECT_SITE=${quote(site)}\nsource "$WM_PROJECT_SITE/13/etc/prefs.sh"\n`);
	expect((await detectOpenFOAMAsync()).version).toBe("13");
	await writeFile(prefs, "export WM_PROJECT_VERSION=14\n");
	expect((await detectOpenFOAMAsync()).version).toBe("14");
});

test("replacing a detected tool invalidates setup facts and removing the solver disables it", async () => {
	await writeFile(join(root, "bashrc"), (await readFile(join(root, "bashrc"), "utf8")).replace(':"$PATH"', ''));
	expect((await detectOpenFOAMAsync()).available).toBe(true);
	await writeFile(join(root, "bin", "gmsh"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
	expect((await detectOpenFOAMAsync()).available).toBe(true);
	expect(await readFile(join(root, "checks"), "utf8")).toBe("checked\n".repeat(4));
	await rm(join(root, "bin", "foamRun"));
	expect((await detectOpenFOAMAsync()).available).toBe(false);
});

test("expiry, corrupt disk records and another cache instance's invalidation force fresh checks", async () => {
	let calls = 0;
	let now = 1000;
	let version = "1";
	const options = {
		cacheDir: () => join(root, "shared-cache"), now: () => now, find: async () => join(root, "bashrc"),
		inspect: async () => { calls++; return { activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version, tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } }; },
	};
	const first = new OpenFOAMDetectionCache(options);
	const second = new OpenFOAMDetectionCache(options);
	expect((await first.detect())?.version).toBe("1");
	expect((await second.detect())?.version).toBe("1");
	await second.invalidate();
	version = "2";
	expect((await first.detect())?.version).toBe("2");
	now += 5 * 60 * 1000;
	version = "3";
	expect((await first.detect())?.version).toBe("3");
	await writeFile(join(root, "shared-cache", "status.json"), "{broken-json");
	version = "4";
	expect((await new OpenFOAMDetectionCache(options).detect())?.version).toBe("4");
	expect(calls).toBe(8);
});


test("preferences changed after the shell read them cannot be stored as current evidence", async () => {
	const priorHome = process.env.HOME;
	const prefs = join(root, "user", ".OpenFOAM", "13", "prefs.sh");
	await mkdir(dirname(prefs), { recursive: true });
	await writeFile(prefs, "old");
	let release: () => void = () => {};
	let reached: () => void = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	const started = new Promise<void>((resolve) => { reached = resolve; });
	let calls = 0;
	const options = {
		cacheDir: () => join(root, "prefs-race-cache"), find: async () => join(root, "bashrc"),
		inspect: async () => {
			const version = await readFile(prefs, "utf8");
			if (++calls === 1) { reached(); await gate; }
			return { activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version, tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } };
		},
	};
	try {
		process.env.HOME = join(root, "user");
		const cache = new OpenFOAMDetectionCache(options);
		const pending = cache.detect();
		await started;
		await writeFile(prefs, "new");
		release();
		const result = await pending;
		expect(result === null || result.version === "new").toBe(true);
		expect((await cache.detect())?.version).toBe("new");
		expect((await new OpenFOAMDetectionCache(options).detect())?.version).toBe("new");
	} finally {
		release();
		if (priorHome === undefined) delete process.env.HOME;
		else process.env.HOME = priorHome;
	}
});

for (const [name, probe] of [["owned", probeOpenFOAMCapabilities], ["tutorial", probeOpenFOAMTutorialCapabilities]] as const) {
	test(`${name} capability evidence is invalidated by runtime changes and another instance's setup update`, async () => {
		const previous = process.env.LD_LIBRARY_PATH;
		let checks = 0;
		const facts = { activationScript: join(root, "bashrc"), project: "OpenFOAM", projectDir: root, version: "13", tutorialsDir: "", executablePaths: { foamRun: join(root, "bin", "foamRun") } };
		const hooks = {
			findActivationScript: () => facts.activationScript, inspectEnvironment: async () => facts,
			runCapabilityProbe: async () => { checks++; return { executableProbePassed: process.env.LD_LIBRARY_PATH === "old", modelProbePassed: true, unsupportedReasons: [] }; },
		};
		try {
			process.env.LD_LIBRARY_PATH = "old";
			expect((await probe(hooks)).available).toBe(true);
			process.env.LD_LIBRARY_PATH = "new";
			expect((await probe(hooks)).available).toBe(false);
			await new OpenFOAMDetectionCache({ find: async () => null, inspect: async () => null }).invalidate();
			expect((await probe(hooks)).available).toBe(false);
			expect(checks).toBe(3);
		} finally {
			if (previous === undefined) delete process.env.LD_LIBRARY_PATH;
			else process.env.LD_LIBRARY_PATH = previous;
		}
	});
}

test("ParaView receives a field filename as literal argv, with no case marker", async () => {
	const artifact = join(root, "field ' dollar$(no-command) name.vtu"), output = join(root, "paraview-argv");
	await writeFile(artifact, "<VTKFile />");
	await writeFile(join(root, "bin", "paraview"), `#!/bin/sh\nprintf '%s\\n' "$@" > ${quote(output)}\n`, { mode: 0o755 });
	await resetOpenFOAMCache();
	expect((await openInParaView(artifact, "artifact")).ok).toBe(true);
	for (let index = 0; index < 100 && !await Bun.file(output).exists(); index++) await Bun.sleep(10);
	expect(await readFile(output, "utf8")).toBe(`${artifact}\n`);
	expect(await Bun.file(join(root, "case.foam")).exists()).toBe(false);
});

test("SU2 field viewing can launch ParaView without an OpenFOAM installation", async () => {
	const artifact = join(root, "volume.vtu"), output = join(root, "standalone-argv"), previousPath = process.env.PATH;
	await writeFile(artifact, "<VTKFile />");
	await writeFile(join(root, "bin", "paraview"), `#!/bin/sh\nprintf '%s\\n' "$@" > ${quote(output)}\n`, { mode: 0o755 });
	process.env.OPENFOAM_BASHRC = join(root, "missing-activation"); process.env.PATH = `${join(root, "bin")}:${previousPath}`;
	try {
		await resetOpenFOAMCache(); expect((await openInParaView(artifact, "artifact")).ok).toBe(true);
		for (let index = 0; index < 100 && !await Bun.file(output).exists(); index++) await Bun.sleep(10);
		expect(await readFile(output, "utf8")).toBe(`${artifact}\n`);
	} finally { process.env.PATH = previousPath; }
});
