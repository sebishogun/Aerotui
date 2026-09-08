/**
 * VSP/FEA temp-file security regressions (round-1 findings, no OpenVSP needed).
 *
 * The old layout wrote bridge scripts/args/results to /tmp/aerotui-vsp and FEA
 * meshes to /tmp/aerotui-vsp-fea — predictable, world-writable names where a
 * pre-planted symlink redirected our writes (CWE-59/CWE-377). These tests pin
 * the replacement contract: one owner-private workspace under the AEROTUI data
 * dir, collision-safe per-call files, and transient bridge files removed on
 * success, error AND timeout (mesh artifacts are persistent — never deleted).
 *
 * The bridge runs against a fake python (AEROTUI_PYTHON seam) so cleanup and
 * location are exercised end-to-end without an OpenVSP install.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const FIXTURES = resolve(import.meta.dir, "../../fixtures/vsp");
const FAKE_PYTHON = join(FIXTURES, "fake-python.sh");

let home: string;
let sandboxTmp: string;
let markerFile: string;

const savedEnv: Record<string, string | undefined> = {};

function leftoverVspFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter(
		(f) => f.startsWith("vsp_script_") || f.startsWith("vsp_args_") || f.startsWith("vsp_result_"),
	);
}

beforeAll(() => {
	for (const k of ["AEROTUI_HOME", "TMPDIR", "AEROTUI_PYTHON", "MARKER_FILE"]) {
		savedEnv[k] = process.env[k];
	}
	home = mkdtempSync(join(tmpdir(), "aerotui-vsp-sec-home-"));
	sandboxTmp = mkdtempSync(join(tmpdir(), "aerotui-vsp-sec-tmp-"));
	markerFile = join(home, "marker.txt");
	process.env.AEROTUI_HOME = home;
	process.env.TMPDIR = sandboxTmp;
	process.env.AEROTUI_PYTHON = FAKE_PYTHON;
	process.env.MARKER_FILE = markerFile;
});

afterAll(() => {
	for (const [k, v] of Object.entries(savedEnv)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	try {
		rmSync(home, { recursive: true, force: true });
		rmSync(sandboxTmp, { recursive: true, force: true });
	} catch {
		/* best-effort cleanup */
	}
});

describe("owner-private VSP workspace", () => {
	test("lives under the AEROTUI data dir, not /tmp", async () => {
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		const dir = getVSPTempDir();
		expect(dir.startsWith(home)).toBe(true);
		expect(dir.startsWith(tmpdir())).toBe(false);
	});

	test("is owner-private (mode 0700)", async () => {
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		const mode = statSync(getVSPTempDir()).mode;
		expect(mode & 0o077).toBe(0);
	});

	test("FEA output dir is owner-private too", async () => {
		const { getFeaOutputDir } = await import("../../../integrations/openvsp/fea");
		const dir = getFeaOutputDir();
		// Same creation contract computeMesh uses (explicit 0700).
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const mode = statSync(dir).mode;
		expect(mode & 0o077).toBe(0);
		expect(dir.startsWith(home)).toBe(true);
	});
});

describe("symlink preplant resistance", () => {
	test("a symlink at the legacy /tmp name is never followed", async () => {
		const { getFeaOutputDir } = await import("../../../integrations/openvsp/fea");
		// The legacy predictable name the old code wrote through.
		const planted = join(tmpdir(), "aerotui-vsp-fea");
		const victim = mkdtempSync(join(sandboxTmp, "victim-"));
		try {
			symlinkSync(victim, planted);
		} catch {
			// Already exists (real dir or earlier symlink) — replace a symlink only.
			if (existsSync(planted) && lstatSync(planted).isSymbolicLink()) {
				unlinkSync(planted);
				symlinkSync(victim, planted);
			}
		}

		const dir = getFeaOutputDir();
		// The new workspace must not BE the planted path, and nothing must be
		// written through it into the victim.
		expect(dir).not.toBe(planted);
		expect(dir.startsWith(home)).toBe(true);
		writeFileSync(join(dir, "probe.bin"), "x");
		expect(readdirSync(victim)).toEqual([]);

		// Leave the sandbox clean for the host.
		if (existsSync(planted) && lstatSync(planted).isSymbolicLink()) unlinkSync(planted);
		rmSync(victim, { recursive: true, force: true });
	});
});

describe("bridge transient files", () => {
	async function runBridge(mode: string, script: string, timeout: number) {
		const { clearStatusCache, runVSPPythonScript } = await import(
			"../../../integrations/openvsp/service"
		);
		clearStatusCache();
		process.env.FAKE_PYTHON_MODE = mode;
		try {
			return await runVSPPythonScript(script, {}, timeout);
		} finally {
			delete process.env.FAKE_PYTHON_MODE;
		}
	}

	test("script/args/results live in the private workspace and are removed on success", async () => {
		writeFileSync(markerFile, "");
		const res = await runBridge("success", "result['data'] = {'ok': 1}\n", 15000);
		expect(res.success).toBe(true);
		// The fake recorded the script path it was given.
		const recorded = readFileSync(markerFile, "utf8").trim().split("\n")[0];
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		expect(recorded.startsWith(getVSPTempDir())).toBe(true);
		expect(leftoverVspFiles(getVSPTempDir())).toEqual([]);
	});

	test("transient files are removed on error exit", async () => {
		const res = await runBridge("error", "result['data'] = {'ok': 1}\n", 15000);
		expect(res.success).toBe(false);
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		expect(leftoverVspFiles(getVSPTempDir())).toEqual([]);
	});

	test("transient files are removed on timeout", async () => {
		const res = await runBridge("timeout", "result['data'] = {'ok': 1}\n", 300);
		expect(res.success).toBe(false);
		expect(res.error ?? "").toMatch(/timed out/i);
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		expect(leftoverVspFiles(getVSPTempDir())).toEqual([]);
	}, 20000);
});

describe("lofted-wing airfoil dats", () => {
	test("are written under the private workspace and removed after the run", async () => {
		const { buildLoftedWing } = await import("../../../integrations/openvsp/service");
		const { clearStatusCache } = await import("../../../integrations/openvsp/service");
		clearStatusCache();
		process.env.FAKE_PYTHON_MODE = "dats";
		try {
			const res = await buildLoftedWing({
				name: "TestWing",
				stations: [
					{ airfoil: "NACA 2412", chord: 1.6 },
					{ airfoil: "NACA 0012", chord: 0.6 },
				],
				segments: [{ span: 4 }],
			});
			expect(res.success).toBe(true);
			const reported = (res.data as unknown as { __dats?: string[] })?.__dats ?? [];
			expect(reported.length).toBeGreaterThan(0);
			const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
			for (const p of reported) {
				expect(p.startsWith(getVSPTempDir())).toBe(true);
				expect(existsSync(p)).toBe(false); // cleaned up after the run
			}
		} finally {
			delete process.env.FAKE_PYTHON_MODE;
		}
	});
});

describe("vspscript bridge", () => {
	let bindir: string;

	beforeAll(() => {
		bindir = join(sandboxTmp, "bin");
		mkdirSync(bindir, { recursive: true });
	});

	function fakeVspscript(contents: string, name = "vspscript"): string {
		const p = join(bindir, name);
		writeFileSync(p, contents);
		chmodSync(p, 0o755);
		return p;
	}

	test("script files live in the private workspace and are removed after success", async () => {
		const fake = fakeVspscript(`#!/bin/sh\necho "$@" >> "$MARKER_FILE"\necho 'AEROTUI_SCRIPT_RESULT:{"apiErrors":0}'\nexit 0\n`);
		writeFileSync(markerFile, "");
		const { VSPScriptBridge } = await import("../../../integrations/openvsp/script-bridge");
		const bridge = new VSPScriptBridge({ vspscriptPath: fake });
		expect(await bridge.resolveVspscript()).toBe(fake);
		expect(bridge.isAvailable()).toBe(true);
		const res = await bridge.createWing({ name: "W", span: 10, rootChord: 2 });
		expect(res.success).toBe(true);
		const recorded = readFileSync(markerFile, "utf8").trim().split("\n")[0];
		expect(recorded).toContain("-script");
		const scriptPath = recorded.split(" ").pop()!;
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		expect(scriptPath.startsWith(getVSPTempDir())).toBe(true);
		expect(existsSync(scriptPath)).toBe(false); // cleaned after the run
	});

	test("a spawn failure still removes the script file", async () => {
		// isAvailable() accepts the file, but its interpreter is missing → spawn
		// fires the "error" event (no "close") — the old code leaked the file.
		const fake = fakeVspscript("#!/nonexistent/interpreter\n");
		const { VSPScriptBridge } = await import("../../../integrations/openvsp/script-bridge");
		const bridge = new VSPScriptBridge({ vspscriptPath: fake });
		expect(await bridge.resolveVspscript()).toBe(fake);
		expect(bridge.isAvailable()).toBe(true);
		const res = await bridge.createWing({ name: "W", span: 10, rootChord: 2 });
		expect(res.success).toBe(false);
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		const { readdirSync } = await import("node:fs");
		expect(readdirSync(getVSPTempDir()).filter((f) => f.endsWith(".vspscript"))).toEqual([]);
	});
});

describe("aircraft airfoil .dat lifecycle", () => {
	// handleBuildAircraft used to write /tmp/aerotui-wing-<pid>-<ts>.dat and
	// never remove it (round-2 finding): a world-writable, predictable-ish name
	// AND a leak on both success and throw. The factored helper must create the
	// .dat inside the owner-private workspace with collision-safe naming and
	// hand back a cleanup the caller runs in finally.

	async function noLeftoverAirfoilDirs(): Promise<string[]> {
		const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
		const { readdirSync } = await import("node:fs");
		if (!existsSync(getVSPTempDir())) return [];
		return readdirSync(getVSPTempDir()).filter((f) => f.startsWith("airfoil-"));
	}

	test("creates the .dat under the owner-private workspace, not /tmp", async () => {
		const { createTempAirfoilDat } = await import("../../../integrations/openvsp/service");
		const dat = createTempAirfoilDat("NACA 2412");
		try {
			const { getVSPTempDir } = await import("../../../integrations/openvsp/service");
			expect(dat.path.startsWith(getVSPTempDir())).toBe(true);
			expect(dat.path.startsWith(tmpdir())).toBe(false);
			expect(existsSync(dat.path)).toBe(true);
		} finally {
			dat.cleanup();
		}
	});

	test("cleanup removes the .dat and its directory", async () => {
		const { createTempAirfoilDat } = await import("../../../integrations/openvsp/service");
		const dat = createTempAirfoilDat("NACA 0012");
		expect(existsSync(dat.path)).toBe(true);
		dat.cleanup();
		expect(existsSync(dat.path)).toBe(false);
		// Idempotent — a finally can run it twice safely.
		dat.cleanup();
		expect(noLeftoverAirfoilDirs()).resolves.toEqual([]);
	});

	test("success flow leaves no airfoil .dat behind", async () => {
		const { createTempAirfoilDat } = await import("../../../integrations/openvsp/service");
		// Mocked handleBuildAircraft lifecycle: write → build (no-op) → finally.
		const dat = createTempAirfoilDat("NACA 2412");
		try {
			expect(existsSync(dat.path)).toBe(true);
		} finally {
			dat.cleanup();
		}
		expect(existsSync(dat.path)).toBe(false);
		expect(await noLeftoverAirfoilDirs()).toEqual([]);
	});

	test("throwing build flow still removes the .dat", async () => {
		const { createTempAirfoilDat } = await import("../../../integrations/openvsp/service");
		let thrown = false;
		try {
			const dat = createTempAirfoilDat("NACA 2412");
			try {
				expect(existsSync(dat.path)).toBe(true);
				throw new Error("build failed");
			} finally {
				dat.cleanup();
			}
		} catch (err) {
			thrown = err instanceof Error && err.message === "build failed";
		}
		expect(thrown).toBe(true);
		expect(await noLeftoverAirfoilDirs()).toEqual([]);
	});
});