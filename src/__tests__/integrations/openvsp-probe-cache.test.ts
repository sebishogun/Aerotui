/**
 * F3 — OpenVSP Python-API dependency probe cache.
 *
 * The probe result is memoised per process, so after a successful VSP Python
 * API install the dependency report kept reporting "missing" forever. The
 * cache must invalidate (a) after a successful Python API install and (b) on
 * explicit deps refresh / post-install verification — and an in-flight async
 * probe that started before the invalidation must not overwrite the cache with
 * its stale result.
 *
 * Regression shape: absent -> install -> present, ALL in one process, via a
 * fake Python interpreter (AEROTUI_PYTHON) whose behaviour is switched by a
 * flag file. No real OpenVSP or package manager involved.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getDependencyReport, probeOpenVSPPythonAsync } from "../../integrations/deps/checker";
import { invalidateOpenVSPProbe } from "../../integrations/deps/probe-cache";

const FAKE_PYTHON = `#!/bin/sh
# Fake python for probe tests: "installed" in the flag file -> API present.
if [ -f "$AEROTUI_PROBE_FLAG" ] && grep -q installed "$AEROTUI_PROBE_FLAG"; then
  if grep -q slow "$AEROTUI_PROBE_FLAG"; then sleep 2; fi
  echo "3.46.0"
  echo "/fake/vspaero"
  exit 0
fi
exit 1
`;

let root = "";
let oldPython = "";
let oldFlag: string | undefined;

function setFlag(content: string): void {
	writeFileSync(join(root, "flag"), content);
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-probe-"));
	const fake = join(root, "fake-python");
	writeFileSync(fake, FAKE_PYTHON);
	chmodSync(fake, 0o755);
	oldPython = process.env.AEROTUI_PYTHON ?? "";
	oldFlag = process.env.AEROTUI_PROBE_FLAG;
	process.env.AEROTUI_PYTHON = fake;
	process.env.AEROTUI_PROBE_FLAG = join(root, "flag");
	setFlag("absent");
	invalidateOpenVSPProbe();
});

afterEach(() => {
	if (oldPython) process.env.AEROTUI_PYTHON = oldPython;
	else delete process.env.AEROTUI_PYTHON;
	if (oldFlag === undefined) delete process.env.AEROTUI_PROBE_FLAG;
	else process.env.AEROTUI_PROBE_FLAG = oldFlag;
	rmSync(root, { recursive: true, force: true });
	invalidateOpenVSPProbe();
});

describe("OpenVSP probe cache", () => {
	test("absent -> install -> present in ONE process, after invalidation", () => {
		const before = getDependencyReport();
		expect(before.dependencies.openvspPythonApi.installed).toBe(false);
		expect(before.dependencies.vspaero.installed).toBe(false);

		// The install happened (e.g. installPythonAPI verification passed).
		setFlag("installed");
		invalidateOpenVSPProbe();

		const after = getDependencyReport();
		expect(after.dependencies.openvspPythonApi.installed).toBe(true);
		expect(after.dependencies.openvspPythonApi.version).toBe("3.46.0");
		expect(after.dependencies.vspaero.installed).toBe(true);
		expect(after.dependencies.vspaero.path).toBe("/fake/vspaero");
	});

	test("without invalidation the memoised 'missing' would stay stale", () => {
		expect(getDependencyReport().dependencies.openvspPythonApi.installed).toBe(false);
		setFlag("installed");
		// No invalidateOpenVSPProbe() — the stale snapshot persists.
		expect(getDependencyReport().dependencies.openvspPythonApi.installed).toBe(false);
	});

	test("an in-flight async probe started before invalidation cannot overwrite the cache", async () => {
		setFlag("absent slow");
		const stale = probeOpenVSPPythonAsync();

		// The install completes while the stale probe is still running.
		await Bun.sleep(100);
		setFlag("installed");
		invalidateOpenVSPProbe();

		const staleResult = await stale;
		expect(staleResult.apiInstalled).toBe(false); // its view is of the past

		// A fresh probe (post-install, fast) must be the one that lands in cache.
		const fresh = await probeOpenVSPPythonAsync();
		expect(fresh.apiInstalled).toBe(true);

		// And the cache now serves the fresh result to later callers.
		const later = await probeOpenVSPPythonAsync();
		expect(later.apiInstalled).toBe(true);
		expect(later.version).toBe("3.46.0");
	}, 10000);

	test("the OpenVSP installer invalidates the probe on Python-API verification success", () => {
		const { readFileSync } = require("node:fs") as typeof import("node:fs");
		const source = readFileSync("src/integrations/openvsp/installer.ts", "utf-8");
		const verifyBlock = source.slice(source.indexOf("// Verify installation using the compatible Python"));
		expect(verifyBlock).toContain("invalidateOpenVSPProbe");
		expect(verifyBlock).toContain("verifyResult?.status === 0");
	});
});