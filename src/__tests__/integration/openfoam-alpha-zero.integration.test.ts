import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { runAirfoilCFD } from "../../integrations/openfoam/service";

const liveTest = process.env.AEROTUI_RUN_OPENFOAM_INTEGRATION === "1" ? test : test.skip;

describe("OpenFOAM generated-airfoil alpha-zero integration", () => {
	liveTest(
		"keeps generated NACA 0012 lift symmetric at alpha zero",
		async () => {
			const previousHome = process.env.AEROTUI_HOME;
			const temporaryHome = mkdtempSync(join(tmpdir(), "aerotui-openfoam-alpha-zero-"));
			process.env.AEROTUI_HOME = temporaryHome;
			try {
				const airfoil = generateNACA4("0012");
				const result = await runAirfoilCFD({
					alpha: 0,
					reynolds: 6e6,
					iterations: 2000,
					airfoil: { name: airfoil.name, coordinates: airfoil.coordinates! },
				});
				expect(Math.abs(result.Cl)).toBeLessThan(0.01);
				console.log(`OpenFOAM diagnostic convergence: ${result.convergence.state}`);
			} finally {
				if (previousHome === undefined) delete process.env.AEROTUI_HOME;
				else process.env.AEROTUI_HOME = previousHome;
				rmSync(temporaryHome, { recursive: true, force: true });
			}
		},
		2_400_000,
	);
});
