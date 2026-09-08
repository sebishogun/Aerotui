import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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

if (enabled && skipReason) throw new Error(`Gmsh live integration prerequisites failed: ${skipReason}`);
const liveTest = enabled ? test : test.skip;
const liveTestName = skipReason
	? `Gmsh live integration skipped: ${skipReason}`
	: "generates the deterministic thin-span mesh with Gmsh 4.15.2";
liveTest(liveTestName, async () => {
	const caseDir = await mkdtemp(join(tmpdir(), "aerotui-gmsh-live-"));
	const signal = AbortSignal.timeout(30000);
	try {
		const airfoil = generateNACA4("0012");
		const geometry = canonicalizeCfdGeometry({ name: airfoil.name, ...airfoil.coordinates! });
		const generated = await generateGmshAirfoilMesh({
			caseDir,
			geometry,
			preset: "coarse",
			executable: executable!,
			signal,
		});
		expect(generated.gmshVersion).toBe("4.15.2");
		expect(generated.metadata.cellCount).toBeGreaterThan(0);
		expect(generated.metadata.topology).toBe("mixed");
		expect(generated.metadata.spanwiseCells).toBe(1);
		expect(generated.metadata.span).toBeCloseTo(0.1, 12);
		expect(generated.metadata.minimumVolume).toBeGreaterThan(0);
		// Triangles outside the quad boundary layer extrude into prisms;
		// layer quads extrude into hexahedra. Account for every volume cell.
		const elements = (await readFile(generated.meshPath, "utf8")).split("$Elements\n")[1].split("$EndElements")[0].trim().split("\n");
		const count = Number(elements.shift());
		expect(elements).toHaveLength(count);
		const types = elements.map(line => Number(line.trim().split(/\s+/)[1]));
		const hexahedra = types.filter(type => type === 5).length;
		const prisms = types.filter(type => type === 6).length;
		expect(hexahedra).toBeGreaterThan(0);
		expect(prisms).toBeGreaterThan(0);
		expect(hexahedra + prisms).toBe(generated.metadata.cellCount);
		for (const marker of ["farfield", "airfoil-wall", "front", "back"] as const) {
			expect(generated.metadata.markerCounts[marker]).toBeGreaterThan(0);
		}
		const repeated = await generateGmshAirfoilMesh({ caseDir: join(caseDir, "repeat"), geometry, preset: "coarse", executable: executable!, signal });
		expect(repeated.metadata.digest).toBe(generated.metadata.digest);
		console.info("Gmsh live mesh", JSON.stringify({ hexahedra, prisms, ...generated.metadata }));
	} finally {
		if (process.env.AEROTUI_RETAIN_GMSH_EVIDENCE === "1") console.info(`Retained native Gmsh evidence: ${caseDir}`);
		else await rm(caseDir, { recursive: true, force: true });
	}
}, 45000);
