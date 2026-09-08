/**
 * The three TUI blocking chains:
 *
 * 1. checkVSPAvailability (and everything flowing through it) must be a truly
 *    async bounded probe — parallel vsp/Python/vspaero, generation-safe cache
 *    so a stale in-flight probe can't overwrite a refresh.
 * 2. VSPInstaller: constructor must not sync-probe; the Python API build
 *    pipeline (git/cmake/make/pip/verify) runs async bounded commands that
 *    abort-kill their whole tree; failure stops later steps and cleans the
 *    build dir; success invalidates the probe only after verification.
 * 3. VSPTab must not call detectPlatform() in render setup.
 *
 * Fake fixtures: slow `which`, fake python (AEROTUI_PYTHON, flag-driven),
 * fake git/cmake/swig/make/nproc. No installs, network, or host config.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkVSPAvailability, clearStatusCache, runVSPPythonScript } from "../../../integrations/openvsp/service";
import { VSPInstaller, type PlatformInfo, type InstallProgress } from "../../../integrations/openvsp/installer";
import { getCachedOpenVSPProbe, invalidateOpenVSPProbe } from "../../../integrations/deps/probe-cache";

const runtimeMetadataWriter = `import {statSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const [script,mode]=Bun.argv.slice(-2);const root=dirname(process.env.FAKE_PY_MODE!);
const path=join(root,'python3');const s=statSync(path,{bigint:true});
const value=mode.includes('installed')?{version:'3.46.0-'+(mode.match(/v[0-9]/)?.[0]??'base'),solverDirectory:root,
 files:{[path]:[s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.ctimeNs].join(':')}}:{problem:'missing-package'};
writeFileSync(join(dirname(script),'result.json'),JSON.stringify(value));`;
const runtimeFixtureQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
const runtimeFixtureCommand = `${runtimeFixtureQuote(process.execPath)} --eval ${runtimeFixtureQuote(runtimeMetadataWriter)}`;

let root = "";
let restore: (() => void) | null = null;
let oldPython: string | undefined;
let oldMode: string | undefined;
let oldNoVM: string | undefined;

function writeExec(name: string, body: string): void {
	const p = join(root, name);
	writeFileSync(p, body);
	chmodSync(p, 0o755);
}

function installFixture(files: Record<string, string>): void {
	for (const [name, body] of Object.entries(files)) writeExec(name, body);
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const oldPath = process.env.PATH;
	process.env.PATH = `${root}:${whichDir}`;
	restore = () => {
		process.env.PATH = oldPath;
	};
}

async function waitForFileText(
	path: string,
	expected: string,
	timeoutMs = 5000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let actual = "";
	while (Date.now() <= deadline) {
		actual = (await Bun.file(path).text().catch(() => "")).trim();
		if (actual === expected) return;
		await Bun.sleep(25);
	}
	throw new Error(
		`timed out waiting for ${path} to contain ${JSON.stringify(expected)}; last value: ${JSON.stringify(actual)}`,
	);
}

async function waitForPidFile(path: string, timeoutMs = 5000): Promise<number> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() <= deadline) {
		const text = (await Bun.file(path).text().catch(() => "")).trim();
		const pid = Number.parseInt(text, 10);
		if (Number.isInteger(pid) && pid > 0) return pid;
		await Bun.sleep(25);
	}
	throw new Error(`timed out waiting for pid file ${path}`);
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitForProcessExit(pid: number, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() <= deadline) {
		if (!isProcessAlive(pid)) return;
		await Bun.sleep(25);
	}
	throw new Error(`timed out waiting for process ${pid} to exit`);
}

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
exec /usr/bin/which "$@"
`;

// Flag-driven fake python: version/prefix/include probes (fast), openvsp
// import probe (slow when the mode says so — the slow phase is HERE so a
// probe snapshots its mode at START and only its OUTPUT is delayed), pip
// installs, and the bridge script runner.
const FAKE_PYTHON = `#!/bin/sh
mode=$(cat "$FAKE_PY_MODE" 2>/dev/null)
case "$1" in
 */aerotui-openvsp-check-*/check.py)
  printf '%s\n' "$mode" > "$FAKE_PY_MODE.snapshot"
  case "$mode" in *slow*) sleep 0.4 ;; esac
  ${runtimeFixtureCommand} "$1" "$mode"
  exit $?
  ;;
esac
case "$*" in
  *"import openvsp"*) printf '%s\n' "$mode" > "$FAKE_PY_MODE.snapshot" ;;
esac
case "$*" in
  *"-m pip install"*) exit 0 ;;
  *sys.prefix*) echo "/fake/prefix"; exit 0 ;;
  *sysconfig*) echo "/fake/include"; exit 0 ;;
  *"import sys"*) echo "3.11"; exit 0 ;;
esac
case "$mode" in
  *slow*) sleep 0.4 ;;
  *) sleep 0.05 ;;
esac
case "$mode" in
  *installed*)
    if echo "$*" | grep -q "import openvsp"; then
      ver=$(echo "$mode" | grep -o 'v[0-9]' | head -1)
      echo "3.46.0-\${ver:-base}"
      echo "/fake/vspaero"
      exit 0
    fi
    script="$1"
    token=$(echo "$script" | sed 's/.*vsp_script_\\(.*\\)\\.py/\\1/')
    echo "{\\"success\\": true, \\"data\\": {\\"ok\\": true}}" > "$(dirname "$script")/vsp_result_$token.json"
    exit 0
    ;;
  *) exit 1 ;;
esac
`;

const FAKE_GIT = `#!/bin/sh
for arg in "$@"; do last=$arg; done
mkdir -p "$last"
exit 0
`;

const FAKE_CMAKE = `#!/bin/sh
case "$*" in
  *--version*) echo "cmake version 3.29.0" ;;
esac
exit 0
`;

const FAKE_MAKE = `#!/bin/sh
mkdir -p "$PWD/OpenVSP-prefix/src/OpenVSP-build/python_pseudo/utilities" \
  "$PWD/OpenVSP-prefix/src/OpenVSP-build/python_pseudo/openvsp_config" \
  "$PWD/OpenVSP-prefix/src/OpenVSP-build/python_pseudo/degen_geom" \
  "$PWD/OpenVSP-prefix/src/OpenVSP-build/python_pseudo/openvsp" \
  "$PWD/OpenVSP-prefix/src/OpenVSP-build/_CPack_Packages/Linux/ZIP/OpenVSP-3.46.0"
touch "$PWD/OpenVSP-prefix/src/OpenVSP-build/_CPack_Packages/Linux/ZIP/OpenVSP-3.46.0/vsp" \
  "$PWD/OpenVSP-prefix/src/OpenVSP-build/_CPack_Packages/Linux/ZIP/OpenVSP-3.46.0/vspaero"
exit 0
`;

const FAKE_SWIG = `#!/bin/sh
exit 0
`;

const FAKE_NPROC = `#!/bin/sh
echo "4"
exit 0
`;

const FAKE_PLATFORM: PlatformInfo = {
	os: "linux",
	arch: "x64",
	distro: "debian",
	packageManager: "apt",
	aurHelper: "none",
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-async-pipe-"));
	oldPython = process.env.AEROTUI_PYTHON;
	oldMode = process.env.FAKE_PY_MODE;
	oldNoVM = process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS;
	process.env.FAKE_PY_MODE = join(root, "mode");
	process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS = "1";
	writeFileSync(join(root, "mode"), "absent");
 writeExec("vspaero", "#!/bin/sh\nexit 0\n");
	invalidateOpenVSPProbe();
	clearStatusCache();
});

afterEach(() => {
	restore?.();
	restore = null;
	if (oldPython === undefined) delete process.env.AEROTUI_PYTHON;
	else process.env.AEROTUI_PYTHON = oldPython;
	if (oldMode === undefined) delete process.env.FAKE_PY_MODE;
	else process.env.FAKE_PY_MODE = oldMode;
	if (oldNoVM === undefined) delete process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS;
	else process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS = oldNoVM;
	rmSync(root, { recursive: true, force: true });
	invalidateOpenVSPProbe();
	clearStatusCache();
});

describe("checkVSPAvailability (async bounded probe)", () => {
	test("a managed vspscript executable is never advertised as the desktop GUI", async () => {
		installFixture({ python3: FAKE_PYTHON });
		process.env.AEROTUI_PYTHON = join(root, "python3");
		const appHome = join(root, "home");
		mkdirSync(join(appHome, ".local/bin"), { recursive: true });
		const scriptPath = join(appHome, ".local/bin/vspscript");
		writeFileSync(scriptPath, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
		const priorHome = process.env.HOME;
		try {
			process.env.HOME = appHome;
			const status = await checkVSPAvailability();
			expect(status.executablePath).not.toBe(scriptPath);
		} finally {
			if (priorHome === undefined) delete process.env.HOME;
			else process.env.HOME = priorHome;
		}
	});

	test("does not block the event loop (slow which + fake python)", async () => {
		installFixture({ which: SLOW_WHICH, python3: FAKE_PYTHON });
		writeFileSync(join(root, "mode"), "installed slow");
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const status = await checkVSPAvailability();
		const resolvedAt = Date.now();
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
		expect(status.available).toBe(true);
		expect(status.pythonApiAvailable).toBe(true);
		expect(status.vspaeroAvailable).toBe(true);
		expect(status.version).toBe("3.46.0-base");
	}, 10000);

	test("clearStatusCache drops a stale in-flight probe (generation guard)", async () => {
		installFixture({
			which: SLOW_WHICH,
			python3: FAKE_PYTHON,
		});
		writeFileSync(join(root, "mode"), "installed v1 slow");
		const stale = checkVSPAvailability();
		// Prove the stale import probe read v1 before changing fixture state.
		await waitForFileText(join(root, "mode.snapshot"), "installed v1 slow");
		clearStatusCache();
		writeFileSync(join(root, "mode"), "installed v2");
		const fresh = await checkVSPAvailability();
		expect(fresh.version).toBe("3.46.0-v2");
		const late = await stale;
		expect(late.pythonApiAvailable).toBe(false); // invalidated evidence cannot select the old runtime
		const now = await checkVSPAvailability();
		expect(now.version).toBe("3.46.0-v2"); // cache NOT clobbered by the stale probe
	}, 10000);

	test("runVSPPythonScript keeps the loop free via the resolved interpreter", async () => {
		installFixture({ which: SLOW_WHICH, python3: FAKE_PYTHON });
		writeFileSync(join(root, "mode"), "installed slow");
		process.env.AEROTUI_PYTHON = join(root, "python3");
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const result = await runVSPPythonScript("result['data'] = {'ok': True}");
		const resolvedAt = Date.now();
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(resolvedAt - timerFiredAt).toBeGreaterThan(100);
		expect(result.success).toBe(true);
		expect(result.data).toEqual({ ok: true });
	}, 10000);

	test("no sync spawn machinery in the service layer", () => {
		const source = require("node:fs").readFileSync(
			"src/integrations/openvsp/service.ts",
			"utf-8",
		);
		expect(source).not.toContain("spawnSync(");
		expect(source).not.toContain('from "node:child_process"');
		expect(source).toContain("findCompatiblePythonAsync");
		expect(source).toContain("spawnBoundedText");
	});
});

describe("VSPInstaller async pipeline", () => {
	test("the constructor does not sync-probe", () => {
		installFixture({ which: SLOW_WHICH });
		const started = Date.now();
		new VSPInstaller();
		expect(Date.now() - started).toBeLessThan(50);
	}, 5000);

	test("full fake pipeline: nonblocking, progress streamed, verify drives success", async () => {
		installFixture({
			which: SLOW_WHICH,
			python3: FAKE_PYTHON,
			git: FAKE_GIT,
			cmake: FAKE_CMAKE,
			swig: FAKE_SWIG,
			make: FAKE_MAKE,
			nproc: FAKE_NPROC,
		});
		process.env.AEROTUI_PYTHON = join(root, "python3");
		writeFileSync(join(root, "mode"), "installed");
		const sourceDir = join(root, "src");
		const progress: InstallProgress[] = [];
		const installer = new VSPInstaller({
			platform: FAKE_PLATFORM,
			sourceDir,
			installDir: join(root, "install"),
			onProgress: (p) => progress.push(p),
		});
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const lines: string[] = [];
		const ok = await installer.installPythonAPI((l) => lines.push(l));
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(ok).toBe(true);
		expect(progress.some((p) => p.step === "complete" && p.progress === 100)).toBe(true);
		expect(progress.some((p) => p.step === "building_python")).toBe(true);
		expect(lines.some((l) => l.includes("Cloning OpenVSP repository"))).toBe(true);
		expect(lines.some((l) => l.includes("Installing utilities"))).toBe(true);
		expect(lines.some((l) => l.includes("Symlinked vsp"))).toBe(true);
		// The probe cache was invalidated by the successful verification.
		expect(getCachedOpenVSPProbe()).toBeUndefined();
	}, 15000);

	test("abort kills the whole build tree (grandchildren included)", async () => {
		const pidfile = join(root, "git.pid");
		// Fast which: the deps checks must not delay the clone past the abort.
		installFixture({
			which: `#!/bin/sh\nexec /usr/bin/which "$@"\n`,
			python3: FAKE_PYTHON,
			git: `#!/bin/sh
for arg in "$@"; do last=$arg; done
mkdir -p "$last"
sleep 30 & echo $! > "$FAKE_GIT_PID"
wait
`,
			cmake: FAKE_CMAKE,
			swig: FAKE_SWIG,
			make: FAKE_MAKE,
			nproc: FAKE_NPROC,
		});
		process.env.FAKE_GIT_PID = pidfile;
		process.env.AEROTUI_PYTHON = join(root, "python3");
		writeFileSync(join(root, "mode"), "installed");
		const installer = new VSPInstaller({
			platform: FAKE_PLATFORM,
			sourceDir: join(root, "src"),
			installDir: join(root, "install"),
		});
		const pending = installer.installPythonAPI();
		let pid: number;
		try {
			pid = await waitForPidFile(pidfile);
		} finally {
			installer.abort();
		}
		const ok = await pending;
		expect(ok).toBe(false);
		await waitForProcessExit(pid);
	}, 15000);

	test("a failing step stops subsequent steps and cleans the build dir", async () => {
		installFixture({
			which: SLOW_WHICH,
			python3: FAKE_PYTHON,
			git: FAKE_GIT,
			cmake: FAKE_CMAKE,
			swig: FAKE_SWIG,
			make: `#!/bin/sh\nexit 1\n`,
			nproc: FAKE_NPROC,
		});
		process.env.AEROTUI_PYTHON = join(root, "python3");
		writeFileSync(join(root, "mode"), "installed");
		const sourceDir = join(root, "src");
		const buildDir = join(sourceDir, "build-libs");
		const installer = new VSPInstaller({
			platform: FAKE_PLATFORM,
			sourceDir,
			installDir: join(root, "install"),
		});
		const ok = await installer.installPythonAPI();
		expect(ok).toBe(false);
		// make failed → pip never ran and the transient build dir is gone.
		expect(existsSync(buildDir)).toBe(false);
	}, 15000);
});

describe("VSPTab platform detection", () => {
	test("no sync detectPlatform in render setup; async resolution with stale guard", () => {
		const source = require("node:fs").readFileSync("src/tui/tabs/VSPTab.tsx", "utf-8");
		expect(source).not.toContain("createSignal(detectPlatform(");
		expect(source).toContain("detectPlatformAsync");
		expect(source).toContain("platformFromDetected");
		expect(source).toContain("platformEpoch");
		expect(source).toContain("tabUnmounted");
	});
});
