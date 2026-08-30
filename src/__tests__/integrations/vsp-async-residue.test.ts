/**
 * The remaining VSP async residue: `probeOpenVSPPythonAsync` /
 * `getDependencyReportAsync` must not reach the sync Python machinery —
 * `findCompatiblePython()` (spawnSync-based) or `pythonCmd()` (sync
 * `commandExists`). The async path needs `findCompatiblePythonAsync` +
 * `pythonCmdAsync` (bounded, reaping, runtime-PATH, `AEROTUI_PYTHON`-aware).
 *
 * Regressions hide mise/pyenv by pointing HOME at a temp dir and put a slow
 * fake `which` + fake `python3` on PATH: a sync lookup blocks the loop ~200ms
 * per call, so a 20ms timer cannot fire early.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getDependencyReportAsync, probeOpenVSPPythonAsync } from "../../integrations/deps/checker";
import { findCompatiblePythonAsync } from "../../integrations/openvsp/installer";

let root = "";
let oldHome = "";
let oldPython: string | undefined;
let oldMode: string | undefined;
let oldNoVM: string | undefined;
let restorePath: (() => void) | null = null;

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
exec /usr/bin/which "$@"
`;

const FAKE_PYTHON3 = `#!/bin/sh
sleep 0.2
if [ -f "$FAKE_PY_MODE" ] && grep -q installed "$FAKE_PY_MODE"; then
  echo "3.46.0"
  echo "/fake/vspaero"
  exit 0
fi
exit 1
`;

function installFixture(files: Record<string, string>): void {
	for (const [name, body] of Object.entries(files)) {
		const p = join(root, name);
		writeFileSync(p, body);
		chmodSync(p, 0o755);
	}
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const oldPath = process.env.PATH;
	process.env.PATH = `${root}:${whichDir}`;
	restorePath = () => {
		process.env.PATH = oldPath;
	};
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-async-"));
	oldHome = process.env.HOME ?? "";
	oldPython = process.env.AEROTUI_PYTHON;
	oldMode = process.env.FAKE_PY_MODE;
	oldNoVM = process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS;
	process.env.HOME = join(root, "home");
	process.env.FAKE_PY_MODE = join(root, "mode");
	// os.homedir() is cached at first call, so a temp HOME cannot hide mise —
	// force the deterministic system-Python branch of findCompatiblePythonAsync.
	process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS = "1";
	writeFileSync(join(root, "mode"), "absent");
	delete process.env.AEROTUI_PYTHON;
});

afterEach(() => {
	process.env.HOME = oldHome;
	if (oldPython === undefined) delete process.env.AEROTUI_PYTHON;
	else process.env.AEROTUI_PYTHON = oldPython;
	if (oldMode === undefined) delete process.env.FAKE_PY_MODE;
	else process.env.FAKE_PY_MODE = oldMode;
	if (oldNoVM === undefined) delete process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS;
	else process.env.AEROTUI_NO_VERSION_MANAGER_PYTHONS = oldNoVM;
	restorePath?.();
	restorePath = null;
	rmSync(root, { recursive: true, force: true });
});

describe("async VSP Python resolution stays on the event loop", () => {
	test("probeOpenVSPPythonAsync resolves the interpreter without blocking", async () => {
		installFixture({ which: SLOW_WHICH, python3: FAKE_PYTHON3 });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const probe = await probeOpenVSPPythonAsync({ timeout: 3000 });
		expect(timerFiredAt).toBeGreaterThan(0);
		// A sync `which`/version probe would hold the loop until >=200ms.
		expect(timerFiredAt - started).toBeLessThan(150);
		expect(probe.apiInstalled).toBe(false); // mode=absent -> import fails
	}, 10000);

	test("getDependencyReportAsync stays nonblocking across resolution + probe", async () => {
		installFixture({ which: SLOW_WHICH, python3: FAKE_PYTHON3 });
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const started = Date.now();
		const report = await getDependencyReportAsync({ probeTimeout: 3000 });
		expect(timerFiredAt - started).toBeLessThan(150);
		expect(report.dependencies.openvspPythonApi.installed).toBe(false);
	}, 10000);
});

describe("findCompatiblePythonAsync semantics", () => {
	test("AEROTUI_PYTHON is honored instantly (no lookup spawns)", async () => {
		installFixture({ which: SLOW_WHICH, python3: FAKE_PYTHON3 });
		process.env.AEROTUI_PYTHON = join(root, "forced-python");
		const started = Date.now();
		const found = await findCompatiblePythonAsync();
		expect(Date.now() - started).toBeLessThan(100);
		expect(found).toEqual({ path: join(root, "forced-python"), version: "override", source: "system" });
	}, 5000);

	test("a hung Python version probe is bounded and reaped", async () => {
		const pidfile = join(root, "python.pid");
		installFixture({
			python3: `#!/bin/sh\necho $$ > ${pidfile}\nexec sleep 30\n`,
		});
		const started = Date.now();
		const found = await findCompatiblePythonAsync({ timeout: 800 });
		expect(found).toBeNull();
		expect(Date.now() - started).toBeGreaterThanOrEqual(700);
		expect(Date.now() - started).toBeLessThan(4000);
		const pid = Number(require("node:fs").readFileSync(pidfile, "utf-8").trim());
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive).toBe(false); // killed + reaped
	}, 10000);
});

describe("no sync Python helper reachable from the async path", () => {
	test("the async deps region calls only the async helpers", () => {
		const source = require("node:fs").readFileSync("src/integrations/deps/checker.ts", "utf-8");
		const probeFn = source.slice(
			source.indexOf("Async probe of the OpenVSP Python API"),
			source.indexOf("function checkOpenVSPPythonApi()"),
		);
		const asyncSection = source.slice(
			source.indexOf("// Async Checkers"),
			source.indexOf("// Main Check Functions"),
		);
		const region = probeFn + asyncSection;
		expect(region).toContain("findCompatiblePythonAsync");
		expect(region).toContain("pythonCmdAsync");
		expect(region).not.toContain("findCompatiblePython()");
		expect(region).not.toContain("pythonCmd()");
		expect(region).not.toContain("commandExists(");
		expect(region).not.toContain("spawnSync(");
	});

	test("findCompatiblePythonAsync itself never calls the sync machinery", () => {
		const source = require("node:fs").readFileSync(
			"src/integrations/openvsp/installer.ts",
			"utf-8",
		);
		const start = source.indexOf("export async function findCompatiblePythonAsync");
		const end = source.indexOf("export function", start + 10);
		const fn = source.slice(start, end === -1 ? undefined : end);
		expect(fn).toContain("resolveCommandPathAsync");
		expect(fn).toContain("spawnBoundedText");
		expect(fn).not.toContain("spawnSync");
	});

	test("the sync helpers remain only for the sync/doctor and installer APIs", () => {
		const checker = require("node:fs").readFileSync(
			"src/integrations/deps/checker.ts",
			"utf-8",
		);
		expect(checker).toContain("function pythonCmd(): string");
		expect(checker).toContain("findCompatiblePython()"); // sync probe (doctor)
	});
});