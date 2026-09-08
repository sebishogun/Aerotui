import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { generateNACA4 } from "../../core/airfoil";
import { createOpenFOAMBackend } from "../../integrations/cfd/backends/openfoam";
import { createCfdRequest, type CfdResult } from "../../integrations/cfd/types";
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
	liveTest("validates generated NACA meshes and preserves physical-chord similarity", async () => {
		const previousHome = process.env.AEROTUI_HOME;
		const home = await mkdtemp(join(tmpdir(), "aerotui-owned-similarity-"));
		process.env.AEROTUI_HOME = home;
		const signal = AbortSignal.timeout(300_000);
		try {
			const backend = createOpenFOAMBackend({ solverTimeoutMs: 120_000 });
			const capability = await backend.probe(signal);
			expect(capability.available).toBe(true);
			expect(capability.turbulenceModels).toContain("SpalartAllmaras");
			const airfoil = generateNACA4("0012");
			if (!airfoil.coordinates) throw new Error("NACA generation returned no coordinates");
			const geometry = { name: airfoil.name, ...airfoil.coordinates };
			const results: CfdResult[] = [];
			for (const { chord, mesh } of [
				{ chord: 1, mesh: "coarse" }, { chord: 0.5, mesh: "coarse" },
				{ chord: 1, mesh: "medium" }, { chord: 1, mesh: "fine" },
			] as const) {
				const request = createCfdRequest({
					geometry, chord, alpha: 5, reynolds: 6e6, mach: 0.15,
					preset: "low-speed-steady", mesh, backend: "openfoam",
					iterations: 203, output: { sampleEvery: 25, maximumSamples: 500 },
					fieldExport: { surface: true, volume: true, fields: ["p", "U", "nuTilda"] },
					retention: { retainCase: true }, signal,
				});
				const prepared = await backend.prepare(request, capability);
				const measured = inspectGmshMesh(await readFile(join(prepared.caseDir, "airfoil.msh")));
				expect(measured.span).toBeCloseTo(0.1 * chord, 12);
				// Preparation already requires real conversion and unchanged
				// checkMesh quality gates at each generated resolution (#348).
				if (mesh !== "coarse") continue;
				const result = await backend.execute(prepared);
				expect(result.status).toBe("completed");
				expect(result.convergence.reasons.join(" ")).not.toContain("residual iteration does not match");
				// Field cadence must not omit convergence or final wall evidence,
				// including when the iteration budget is not a write multiple.
				// Foundation also emits its initial condition at time zero.
				expect(result.coefficientHistory.sample).toEqual(Float64Array.from({ length: 204 }, (_, index) => index));
				const wallArtifact = result.artifacts.find((artifact) => artifact.format === "openfoam-y-plus")!;
				expect((await readFile(wallArtifact.path, "utf8")).trim().split("\n").at(-1)).toMatch(/^203\s+airfoil-wall\s/);
				const timeDirectories = (await readdir(prepared.caseDir, { withFileTypes: true }))
					.filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name)).map((entry) => entry.name);
				// Initial conditions, two periodic snapshots and the final snapshot.
				expect(timeDirectories.sort()).toEqual(["0", "175", "200", "203"]);
				for (const field of ["p", "U", "nuTilda", "yPlus"]) {
					expect((await readFile(join(prepared.caseDir, "203", field))).byteLength).toBeGreaterThan(0);
				}
				for (const kind of ["surface", "volume"] as const) {
					const artifact = result.artifacts.find((entry) => entry.kind === kind)!;
					expect(artifact.bytes).toBeGreaterThan(0);
					expect(artifact.path).toMatch(/_203\.vtk$/);
				}
				expect(result.mesh?.physicalChord).toBe(chord);
				expect(result.mesh?.span).toBe(measured.span);
				expect(result.provenance.reference.area).toBeCloseTo(measured.span * chord, 12);
				expect(result.yPlus).toBeDefined();
				expect(result.yPlus!.maximum).toBeGreaterThan(0);
				expect(result.yPlus!.minimum).toBeLessThanOrEqual(result.yPlus!.average!);
				expect(result.yPlus!.average!).toBeLessThanOrEqual(result.yPlus!.maximum);
				expect(result.yPlus!.maximum).toBeGreaterThan(1);
				expect(result.support).toBe("diagnostic-only");
				expect(result.wallResolution).toMatchObject({ state: "failed", maximumYPlus: 1, measuredMaximumYPlus: result.yPlus!.maximum });
				expect(result.wallResolution.reasons.join(" ")).toContain("exceeds");
				console.info("OpenFOAM live wall acceptance", JSON.stringify({ chord, yPlus: result.yPlus, wallResolution: result.wallResolution }));
				expect(result.artifacts).toContainEqual(expect.objectContaining({
					format: "openfoam-y-plus", bytes: expect.any(Number), sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
				}));
				results.push(result);
			}
			// This checks dimensional similarity of finite partial solves. It does
			// not certify convergence, reference accuracy or qualified support.
			for (const coefficient of ["CL", "CD", "CM"] as const) {
				expect(Number.isFinite(results[0][coefficient])).toBe(true);
				expect(results[1][coefficient]).toBeCloseTo(results[0][coefficient], 4);
			}
			expect(results[0].mesh?.cellCount).toBe(results[1].mesh?.cellCount);
			expect(results[0].provenance.geometryDigest).toBe(results[1].provenance.geometryDigest);
			expect(results[0].provenance.meshDigest).not.toBe(results[1].provenance.meshDigest);
		} finally {
			if (previousHome === undefined) delete process.env.AEROTUI_HOME;
			else process.env.AEROTUI_HOME = previousHome;
			await rm(home, { recursive: true, force: true });
		}
	}, 420_000);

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
			expect(result.modelEvidence?.iterations).toBe(1);
			for (const coefficient of ["CL", "CD", "CM"] as const) {
				expect(Number.isFinite(result.modelEvidence?.[coefficient])).toBe(true);
			}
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
