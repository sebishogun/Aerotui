/**
 * Deps checker ↔ VSPService consistency — guards the regression where the System
 * Dependencies view showed OpenVSP Python API + VSPAERO as MISSING (red ✗) while
 * the rest of the app used them fine (the deps checker ran a bare `python3 -c
 * "import openvsp"` with no LD_LIBRARY_PATH, and looked for a standalone vspaero
 * binary that doesn't exist — it's bundled in the wheel). Both paths must now agree.
 *
 * Gating: SKIPS (passes) when the OpenVSP Python API isn't installed, so ordinary
 * PR CI (docker, no bridge) stays green. REQUIRE_VSP=1 makes absence a failure.
 */
import { describe, expect, test } from "bun:test";
import { getDependencyReport } from "../../integrations/deps/checker";
import { VSPService } from "../../integrations/openvsp/service";

// Never let OpenVSP pop an X window onto the user's desktop.
process.env.DISPLAY = "";
process.env.WAYLAND_DISPLAY = "";

const REQUIRE = process.env.REQUIRE_VSP === "1";

describe("deps checker ↔ VSPService OpenVSP detection", () => {
	test(
		"the deps view agrees with the app on Python API + VSPAERO",
		async () => {
			const status = await new VSPService().checkAvailability();
			if (!status.pythonApiAvailable) {
				if (REQUIRE) {
					throw new Error("REQUIRE_VSP=1 but VSPService reports the Python API unavailable");
				}
				console.log("SKIP: OpenVSP Python API not available");
				return;
			}

			const report = getDependencyReport();
			// The bug: this read false while the service (and the whole app) used it.
			expect(report.dependencies.openvspPythonApi.installed).toBe(true);
			// VSPAERO ships inside the openvsp wheel — if the service sees it, so must
			// the checker (it used to look only for a nonexistent standalone binary).
			if (status.vspaeroAvailable) {
				expect(report.dependencies.vspaero.installed).toBe(true);
			}
			// And the summary must not claim a required dep is missing.
			expect(report.allRequiredInstalled).toBe(true);
		},
		60000,
	);
});
