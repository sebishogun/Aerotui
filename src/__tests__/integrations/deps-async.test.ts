/**
 * F6 — dependency probes must be truly async for the TUI render/event path and
 * the post-install path: Bun.spawn-based (never Promise-wrapped spawnSync),
 * parallelised, every spawn bounded, and the OpenVSP probe cache invalidated
 * race-safely on explicit refresh / post-install verification. The sync API
 * stays for the CLI doctor.
 *
 * Regression: a slow fake probe must not block the event loop (a 50ms timer
 * fires while the report is still running), a hung probe is killed at its
 * timeout, and absent -> install -> present re-probes in ONE process.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	checkAllDependenciesAsync,
	getDependencyReportAsync,
	probeOpenVSPPythonAsync,
} from "../../integrations/deps/checker";
import { getCachedOpenVSPProbe, invalidateOpenVSPProbe } from "../../integrations/deps/probe-cache";
import { installDependencies } from "../../integrations/deps/installer";
import type { PlatformInfo } from "../../integrations/deps/package-manager";

const FAKE_PYTHON = `#!/bin/sh
# $AEROTUI_PROBE_MODE: absent | installed | hung
mode=$(cat "$AEROTUI_PROBE_MODE")
if [ "$mode" = "hung" ]; then
  echo $$ > "$AEROTUI_PROBE_PID"
  exec sleep 30
fi
case "$1" in
  *check.py)
    dir=$(dirname "$1")
    if [ "$mode" = "installed" ]; then
      python3 -c 'import json, os, sys; p=os.path.abspath(sys.argv[1]); s=os.stat(p); ident=":".join(str(v) for v in [s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns]); open(os.path.join(sys.argv[2],"result.json"),"w").write(json.dumps({"version":"3.46.0","solverDirectory":"/fake","files":{p:ident}}))' "$0" "$dir"
      exit 0
    fi
    printf '{"problem":"missing-package"}\n' > "$dir/result.json"
    exit 0
    ;;
esac
if [ "$mode" = "installed" ]; then
  echo "3.46.0"
  echo "/fake/vspaero"
  exit 0
fi
exit 1
`;

let root = "";
let oldPython = "";
let oldMode: string | undefined;
let oldPid: string | undefined;

function setMode(mode: string): void {
	writeFileSync(join(root, "mode"), mode);
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "deps-async-"));
	const fake = join(root, "fake-python");
	writeFileSync(fake, FAKE_PYTHON);
	chmodSync(fake, 0o755);
	oldPython = process.env.AEROTUI_PYTHON ?? "";
	oldMode = process.env.AEROTUI_PROBE_MODE;
	oldPid = process.env.AEROTUI_PROBE_PID;
	process.env.AEROTUI_PYTHON = fake;
	process.env.AEROTUI_PROBE_MODE = join(root, "mode");
	process.env.AEROTUI_PROBE_PID = join(root, "pid");
	setMode("absent");
	invalidateOpenVSPProbe();
});

afterEach(() => {
	if (oldPython) process.env.AEROTUI_PYTHON = oldPython;
	else delete process.env.AEROTUI_PYTHON;
	if (oldMode === undefined) delete process.env.AEROTUI_PROBE_MODE;
	else process.env.AEROTUI_PROBE_MODE = oldMode;
	if (oldPid === undefined) delete process.env.AEROTUI_PROBE_PID;
	else process.env.AEROTUI_PROBE_PID = oldPid;
	rmSync(root, { recursive: true, force: true });
	invalidateOpenVSPProbe();
});

describe("async dependency probes", () => {
	test("a slow probe does NOT block the event loop (a timer fires mid-report)", async () => {
		setMode("hung");
		let ticked = false;
		setTimeout(() => {
			ticked = true;
		}, 50);
		const started = Date.now();
		// Probe timeout bounds the hang; the rest of the report is fast.
		const report = await getDependencyReportAsync({ probeTimeout: 800 });
		const elapsed = Date.now() - started;
		expect(ticked).toBe(true);
		expect(elapsed).toBeLessThan(5000);
		expect(report.dependencies.openvspPythonApi.installed).toBe(false);
		expect(report.allInstalled).toBe(false);
	}, 10000);

	test("a hung probe is killed at its timeout and leaves no process behind", async () => {
		setMode("hung");
		const pidfile = join(root, "pid");
		const t0 = Date.now();
		const probe = await probeOpenVSPPythonAsync({ timeout: 800 });
		expect(probe.apiInstalled).toBe(false);
		expect(Date.now() - t0).toBeLessThan(4000);
		const pid = Number(require("node:fs").readFileSync(pidfile, "utf-8").trim());
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive).toBe(false);
	}, 10000);

	test("parallel checks share the cached probe; refresh re-probes after invalidation", async () => {
		setMode("absent");
		const first = await checkAllDependenciesAsync();
		expect(first.openvspPythonApi.installed).toBe(false);

		// The install happens; explicit refresh invalidates and re-probes.
		setMode("installed");
		invalidateOpenVSPProbe();
		const second = await checkAllDependenciesAsync();
		expect(second.openvspPythonApi.installed).toBe(true);
		expect(second.openvspPythonApi.version).toBe("3.46.0");
		expect(second.vspaero.installed).toBe(true);
	}, 10000);

	test("post-install verification invalidates the cached probe", async () => {
		setMode("absent");
		await getDependencyReportAsync();
		expect(getCachedOpenVSPProbe()?.apiInstalled).toBe(false);

		setMode("installed");
		const platform: PlatformInfo = {
			os: "linux",
			arch: "x64",
			distro: "debian",
			packageManager: {
				name: "apt",
				installCmd: "true",
				updateCmd: "apt update",
				checkCmd: "dpkg -s",
				requiresSudo: false,
			},
		};
		const result = await installDependencies(["xfoil", "openvspPythonApi"], { platform, skipPrompt: true, timeout: 5000 });

		// The installer's post-install re-check re-probed — the cache now holds
		// the fresh (installed) result instead of the stale "missing".
		expect(getCachedOpenVSPProbe()?.apiInstalled).toBe(true);
		expect(result.installed).toContain("openvspPythonApi");
		expect(result.failed).not.toContain("openvspPythonApi");
	}, 10000);

	test("the TUI deps refresh path uses the async report and invalidates first", () => {
		const source = require("node:fs").readFileSync("src/tui/tabs/VSPTab.tsx", "utf-8");
		const refreshBlock = source.slice(source.indexOf("const refreshDeps = async"));
		expect(refreshBlock).toContain("getDependencyReportAsync");
		expect(refreshBlock).toContain("invalidateOpenVSPProbe");
	});
});
