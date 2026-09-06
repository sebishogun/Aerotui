import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import meshFamily from "../../integrations/cfd/assets/qualification/naca0012-re6m-m015/mesh-family.json";
import { convertGmshToOpenFoam } from "../../integrations/cfd/mesh/convert";
import { inspectGmshMesh } from "../../integrations/cfd/mesh/inspect";
import { OPENFOAM_MESH_QUALITY_LIMITS } from "../../integrations/cfd/mesh/types";
import { createActivatedOpenFOAMRunner } from "../../integrations/cfd/openfoam/command";
import {
	detectOpenFOAMInstallationSync,
	runOpenFOAMOwnedCapabilityProbe,
} from "../../integrations/cfd/openfoam/probe";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const liveTest = process.env.AEROTUI_RUN_OPENFOAM_INTEGRATION === "1" ? test : test.skip;

describe("owned OpenFOAM capability case", () => {
	liveTest("passes real mesh validation and starts the matched solver model", async () => {
		const previousHome = process.env.AEROTUI_HOME;
		const home = await mkdtemp(join(tmpdir(), "aerotui-owned-capability-"));
		process.env.AEROTUI_HOME = home;
		const diagnostics: string[] = [];
		try {
			const facts = detectOpenFOAMInstallationSync();
			expect(facts, "live qualification requires an installed OpenFOAM environment").not.toBeNull();
			if (!facts) return;
			const result = await runOpenFOAMOwnedCapabilityProbe(facts, {
				temporaryRoot: join(home, "probe"),
				signal: AbortSignal.timeout(90_000),
				run: async (command) => {
					const output = await runCommandTreeArgv(command);
					diagnostics.push(`${command.args.join(" ")}\n${output.stdout}\n${output.stderr}`);
					return output;
				},
			});
			expect(result.executableProbePassed).toBe(true);
			expect(result.modelProbePassed, diagnostics.slice(-2).join("\n")).toBe(true);
			expect(result.unsupportedReasons).toEqual([]);
			expect(result.turbulenceModels).toContain("SpalartAllmaras");
		} finally {
			if (previousHome === undefined) delete process.env.AEROTUI_HOME;
			else process.env.AEROTUI_HOME = previousHome;
			await rm(home, { recursive: true, force: true });
		}
	}, 120_000);
});

describe("canonical OpenFOAM mesh conversion", () => {
	for (const level of meshFamily.levels) {
		liveTest(`${level.level} passes real mesh validation without changing cell count`, async () => {
			const facts = detectOpenFOAMInstallationSync();
			expect(facts).not.toBeNull();
			if (!facts) return;
			const caseDir = await mkdtemp(join(tmpdir(), `aerotui-canonical-${level.level}-`));
			try {
				await mkdir(join(caseDir, "system"));
				// Conversion only needs a valid case dictionary; no solver is run here.
				await writeFile(join(caseDir, "system/controlDict"), `
FoamFile { version 2.0; format ascii; class dictionary; object controlDict; }
application foamRun;
startFrom startTime;
startTime 0;
stopAt endTime;
endTime 1;
deltaT 1;
writeControl timeStep;
writeInterval 1;
`);
				const bytes = gunzipSync(await readFile(new URL(
					`../../integrations/cfd/assets/qualification/naca0012-re6m-m015/${level.path}`,
					import.meta.url,
				)));
				const source = inspectGmshMesh(bytes);
				const sourceMeshPath = join(caseDir, "source.msh");
				await writeFile(sourceMeshPath, bytes);
				const converted = await convertGmshToOpenFoam({
					sourceMeshPath,
					caseDir,
					source,
					run: createActivatedOpenFOAMRunner(runCommandTreeArgv, facts.activationScript),
					gmshToFoamExecutable: facts.executablePaths.gmshToFoam,
					checkMeshExecutable: facts.executablePaths.checkMesh,
					signal: AbortSignal.timeout(90_000),
					patchTypes: { farfield: "patch", "airfoil-wall": "wall", front: "empty", back: "empty" },
				});
				expect(converted.cellCount).toBe(level.cellCount);
				expect(converted.sourceMeshDigest).toBe(level.meshSha256);
				expect(converted.maximumNonOrthogonality).toBeLessThanOrEqual(
					OPENFOAM_MESH_QUALITY_LIMITS.maximumNonOrthogonality,
				);
				expect(converted.maximumSkewness).toBeLessThanOrEqual(
					OPENFOAM_MESH_QUALITY_LIMITS.maximumSkewness,
				);
			} finally {
				await rm(caseDir, { recursive: true, force: true });
			}
		}, 120_000);
	}
});
