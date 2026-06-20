/** Diagnose OpenVSP detection: what findCompatiblePython picks + what
 * checkVSPAvailability returns (and whether it throws). */
import { findCompatiblePython } from "../../src/integrations/openvsp/installer";
import { checkVSPAvailability } from "../../src/integrations/openvsp/service";

const py = findCompatiblePython();
console.log("findCompatiblePython ->", JSON.stringify(py));
if (py) {
	const { spawnSync } = await import("node:child_process");
	const r = spawnSync(py.path, ["-c", "import openvsp; print(openvsp.GetVSPVersion())"], {
		encoding: "utf-8",
	});
	console.log("  import openvsp ->", r.status === 0 ? r.stdout.trim() : `FAIL: ${r.stderr?.trim()?.split("\n").pop()}`);
}
try {
	const status = await checkVSPAvailability();
	console.log("checkVSPAvailability ->", JSON.stringify(status, null, 2));
} catch (e) {
	console.log("CRASH:", e instanceof Error ? e.stack : e);
}
