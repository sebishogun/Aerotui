import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { canonicalizeCfdGeometry } from "../../integrations/cfd/geometry";
import { convertGmshToSu2 } from "../../integrations/cfd/mesh/convert";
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

if (enabled && skipReason) throw new Error(`Gmsh live integration prerequisites failed: ${skipReason}`);
const liveTest = enabled ? test : test.skip;
const liveTestName = skipReason
	? `Gmsh live integration skipped: ${skipReason}`
	: "Gmsh 4.15.2 converts the owned C-grid mesh to SU2";
liveTest(liveTestName, async () => {
	const caseDir = await mkdtemp(join(tmpdir(), "aerotui-gmsh-live-"));
	const signal = AbortSignal.timeout(30000);
	try {
		const airfoil = generateNACA4("0012");
		const geometry = canonicalizeCfdGeometry({ name: airfoil.name, ...airfoil.coordinates! });
		const generated = await generateGmshAirfoilMesh({ caseDir, geometry, preset: "coarse", signal });
		expect(generated.metadata.topology).toBe("hexahedron");
		const converted = await convertGmshToSu2({
			sourceMeshPath: generated.meshPath, targetPath: join(caseDir, "mesh.su2"), source: generated.metadata,
			executable: executable!, signal,
		});
		expect(converted.cellCount).toBe(generated.metadata.cellCount);
		const su2 = await readFile(join(caseDir, "mesh.su2"), "utf8");
		for (const marker of ["farfield", "airfoil-wall", "front", "back"]) expect(su2).toContain(`MARKER_TAG= ${marker}`);
		console.info("Gmsh live SU2 conversion", JSON.stringify(converted));
	} finally {
		if (process.env.AEROTUI_RETAIN_GMSH_EVIDENCE === "1") console.info(`Retained native Gmsh evidence: ${caseDir}`);
		else await rm(caseDir, { recursive: true, force: true });
	}
}, 45000);
