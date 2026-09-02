import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { canonicalizeCfdGeometry } from "../../integrations/cfd/geometry";
import { generateGmshAirfoilMesh } from "../../integrations/cfd/mesh/gmsh";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const enabled = process.env.AEROTUI_RUN_GMSH_INTEGRATION === "1";
const executable = Bun.which("gmsh");
const probe =
	enabled && executable
		? await runCommandTreeArgv({
				args: [executable, "--version"],
				timeout: 5_000,
				maxOutputBytes: 4_096,
				stdin: "ignore",
			})
		: undefined;
const detectedVersion = probe?.success ? probe.stdout.trim().split(/\s+/)[0] : undefined;
const skipReason = !enabled
	? "set AEROTUI_RUN_GMSH_INTEGRATION=1"
	: !executable
		? "gmsh is not installed"
		: detectedVersion !== "4.15.2"
			? `requires Gmsh 4.15.2, detected ${detectedVersion ?? "an unreadable version"}`
			: undefined;

const liveTest = skipReason ? test.skip : test;
const liveTestName = skipReason
	? `Gmsh live integration skipped: ${skipReason}`
	: "generates the deterministic thin-span mesh with Gmsh 4.15.2";
liveTest(liveTestName, async () => {
	const caseDir = await mkdtemp(join(tmpdir(), "aerotui-gmsh-live-"));
	try {
		const airfoil = generateNACA4("0012");
		const geometry = canonicalizeCfdGeometry({ name: airfoil.name, ...airfoil.coordinates! });
		const generated = await generateGmshAirfoilMesh({
			caseDir,
			geometry,
			preset: "coarse",
			executable: executable!,
		});
		expect(generated.gmshVersion).toBe("4.15.2");
		expect(generated.metadata.cellCount).toBeGreaterThan(0);
		expect(generated.metadata.topology).toBe("prism");
		for (const marker of ["farfield", "airfoil-wall", "front", "back"] as const) {
			expect(generated.metadata.markerCounts[marker]).toBeGreaterThan(0);
		}
	} finally {
		await rm(caseDir, { recursive: true, force: true });
	}
});
