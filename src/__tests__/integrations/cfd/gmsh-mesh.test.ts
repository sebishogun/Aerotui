import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CfdError } from "../../../integrations/cfd/errors";
import { canonicalizeCfdGeometry } from "../../../integrations/cfd/geometry";
import {
	convertGmshToOpenFoam,
	convertGmshToSu2,
	createMeshConversionMetadata,
} from "../../../integrations/cfd/mesh/convert";
import { generateGmshAirfoilMesh } from "../../../integrations/cfd/mesh/gmsh";
import { CGRID_GENERATOR_LABEL, renderAirfoilMeshSpec } from "../../../integrations/cfd/mesh/spec";
import { inspectGmshMesh } from "../../../integrations/cfd/mesh/inspect";
import { CFD_MESH_PARAMETERS } from "../../../integrations/cfd/mesh/types";
import type {
	RunCommandTreeArgvOptions,
	RunCommandTreeResult,
} from "../../../integrations/process-runner";

const geometry = canonicalizeCfdGeometry({
	name: "NACA 0012",
	x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
	y: [0.01, 0.06, 0.09, 0.07, 0, -0.06, -0.07, -0.04, -0.01],
});

const fixtureUrl = new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url);
const invalidFixtureUrl = new URL("../../fixtures/cfd/gmsh/invalid.msh", import.meta.url);

function successful(stdout = ""): RunCommandTreeResult {
	return {
		success: true,
		output: stdout,
		stdout,
		stderr: "",
		code: 0,
		signal: null,
		timedOut: false,
		cancelled: false,
		outputLimitExceeded: false,
		spawnFailed: false,
	};
}

describe("owned C-grid mesh files", () => {
	test("renders a deterministic spec keyed by geometry, preset and chord", () => {
		const first = renderAirfoilMeshSpec(geometry, "medium");
		const second = renderAirfoilMeshSpec(geometry, "medium");
		expect(first.text).toBe(second.text);
		expect(first.digest).toBe(second.digest);
		expect(first.parameters).toBe(CFD_MESH_PARAMETERS.medium);
		expect(JSON.parse(first.text)).toMatchObject({
			generator: "aerotui-cgrid", geometryDigest: geometry.digest, preset: "medium", chord: 1,
		});
		expect(first.text.endsWith("\n")).toBe(true);
		expect(renderAirfoilMeshSpec(geometry, "coarse").digest).not.toBe(first.digest);
		expect(renderAirfoilMeshSpec(geometry, "medium", 2).digest).not.toBe(first.digest);
	});

	test("writes the spec and an inspected hexahedral C-grid with every marker", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui cgrid case "));
		try {
			const generated = await generateGmshAirfoilMesh({ caseDir, geometry, preset: "coarse" });
			const rendered = renderAirfoilMeshSpec(geometry, "coarse");
			expect(await readFile(generated.specPath, "utf8")).toBe(rendered.text);
			expect(generated.scriptDigest).toBe(rendered.digest);
			expect(generated.generatorVersion).toBe(CGRID_GENERATOR_LABEL);
			expect(generated.metadata.generatorVersion).toBe(CGRID_GENERATOR_LABEL);
			expect(generated.metadata.topology).toBe("hexahedron");
			expect(generated.metadata.dimensionality).toBe("3d");
			expect(generated.metadata.firstCellHeight).toBe(CFD_MESH_PARAMETERS.coarse.firstCellHeight);
			const { markerCounts, cellCount } = generated.metadata;
			expect(markerCounts.front).toBe(cellCount);
			expect(markerCounts.back).toBe(cellCount);
			expect(markerCounts["airfoil-wall"]).toBeGreaterThanOrEqual(2 * CFD_MESH_PARAMETERS.coarse.surfaceCellsPerSide);
			expect(markerCounts.farfield).toBeGreaterThan(0);
			const again = await generateGmshAirfoilMesh({ caseDir: join(caseDir, "again"), geometry, preset: "coarse" });
			expect(again.metadata.digest).toBe(generated.metadata.digest);
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("scales coordinates and span by the physical chord", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui cgrid chord "));
		try {
			const generated = await generateGmshAirfoilMesh({ caseDir, geometry, preset: "coarse", chord: 2 });
			expect(generated.metadata.span).toBeCloseTo(2 * CFD_MESH_PARAMETERS.coarse.span, 12);
			expect(generated.metadata.firstCellHeight).toBeCloseTo(2 * CFD_MESH_PARAMETERS.coarse.firstCellHeight, 18);
			expect(generated.metadata.physicalChord).toBe(2);
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("does not start when cancelled", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui cgrid cancel "));
		try {
			const controller = new AbortController();
			controller.abort();
			await expect(generateGmshAirfoilMesh({ caseDir, geometry, preset: "coarse", signal: controller.signal }))
				.rejects.toMatchObject({ code: "cancellation" });
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("inspects topology, dimensions, markers, cells, quality, and SHA-256 once", async () => {
		const fixture = await readFile(fixtureUrl);
		const inspected = inspectGmshMesh(fixture);
		expect(inspected.dimensionality).toBe("3d");
		expect(inspected.topology).toBe("prism");
		expect(inspected.cellCount).toBe(1);
		expect(inspected.minimumVolume).toBeGreaterThan(0);
		expect(inspected.spanwiseCells).toBe(1);
		expect(inspected.span).toBeCloseTo(0.1, 12);
		expect(inspected.markerCounts["airfoil-wall"]).toBe(2);
		expect(inspected.minimumQuality).toBeGreaterThan(0);
		expect(inspected.maximumSkewness).toBeLessThan(1);
		expect(inspected.maximumNonOrthogonality).toBe(20);
		expect(inspected.digest).toMatch(/^[a-f0-9]{64}$/);
	});

	test("rejects missing and duplicate physical markers", async () => {
		const fixture = await readFile(fixtureUrl, "utf8");
		const missing = fixture.replace('2 4 "back"\n', "").replace("$PhysicalNames\n5", "$PhysicalNames\n4");
		const duplicate = fixture
			.replace("$PhysicalNames\n5", "$PhysicalNames\n6")
			.replace('$EndPhysicalNames', '2 6 "farfield"\n$EndPhysicalNames');
		const wrongDimension = fixture.replace('2 4 "back"', '1 4 "back"');
		for (const mesh of [missing, duplicate, wrongDimension]) {
			expect(() => inspectGmshMesh(new TextEncoder().encode(mesh))).toThrow(CfdError);
		}
	});

	test("rejects non-positive cells, invalid extrusion, and declared quality limits", async () => {
		const invalid = await readFile(invalidFixtureUrl);
		expect(() => inspectGmshMesh(invalid)).toThrow(/positive volume/);
		const fixture = await readFile(fixtureUrl, "utf8");
		const extraSpanwisePlane = fixture.replace("4 0 0.1 0", "4 0 0.05 0");
		const skewed = fixture.replace("maximumSkewness 0.92", "maximumSkewness 1.01");
		const nonOrthogonal = fixture.replace(
			"maximumNonOrthogonality 20",
			"maximumNonOrthogonality 75",
		);
		expect(() => inspectGmshMesh(new TextEncoder().encode(extraSpanwisePlane))).toThrow(
			/spanwise/,
		);
		expect(() => inspectGmshMesh(new TextEncoder().encode(skewed))).toThrow(/skewness/);
		expect(() => inspectGmshMesh(new TextEncoder().encode(nonOrthogonal))).toThrow(
			/non-orthogonality/,
		);
	});

	test("records conversion output without replacing the shared source identity", async () => {
		const source = inspectGmshMesh(await readFile(fixtureUrl));
		const converted = createMeshConversionMetadata(source, {
			targetFormat: "su2",
			path: "/tmp/mesh.su2",
			digest: "converted-digest",
			cellCount: 1,
			topologyChanged: false,
		});
		expect(converted.meshIdentity).toBe(source.digest);
		expect(converted.sourceMeshDigest).toBe(source.digest);
		expect(converted.convertedMeshDigest).toBe("converted-digest");
		expect(converted.topologyChanged).toBe(false);
	});

	test("generates SU2 from the shared mesh through literal argv", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui su2 conversion "));
		const sourcePath = join(caseDir, "shared mesh.msh");
		const targetPath = join(caseDir, "nested output", "mesh output.su2");
		const source = inspectGmshMesh(await readFile(fixtureUrl));
		await writeFile(sourcePath, await readFile(fixtureUrl));
		let command: RunCommandTreeArgvOptions | undefined;
		try {
			const converted = await convertGmshToSu2({
				sourceMeshPath: sourcePath,
				targetPath,
				source,
				executable: "/opt/Gmsh 4.15/bin/gmsh",
				run: async (options) => {
					command = options;
					await writeFile(
						targetPath,
						"NDIME= 3\nNELEM= 1\n13 0 1 2 3 4 5 0\nNPOIN= 6\nNMARK= 4\n",
					);
					return successful();
				},
			});
			expect(command?.args).toEqual([
				"/opt/Gmsh 4.15/bin/gmsh",
				sourcePath,
				"-save",
				"-format",
				"su2",
				"-o",
				targetPath,
				"-v",
				"2",
			]);
			expect(converted.targetFormat).toBe("su2");
			expect(converted.meshIdentity).toBe(source.digest);
			expect(converted.convertedMeshDigest).toMatch(/^[a-f0-9]{64}$/);
			expect(converted.cellCount).toBe(1);
			expect(converted.topologyChanged).toBeNull();
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("never overwrites the shared source mesh during SU2 conversion", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui same mesh conversion "));
		const sourcePath = join(caseDir, "shared.msh");
		const fixture = await readFile(fixtureUrl);
		const source = inspectGmshMesh(fixture);
		await writeFile(sourcePath, fixture);
		let ran = false;
		try {
			await expect(
				convertGmshToSu2({
					sourceMeshPath: sourcePath,
					targetPath: sourcePath,
					source,
					run: async () => {
						ran = true;
						return successful();
					},
				}),
			).rejects.toMatchObject({ code: "unsupported-request" });
			expect(ran).toBe(false);
			expect(await readFile(sourcePath)).toEqual(fixture);
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("runs gmshToFoam then checkMesh and records converted quality", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui openfoam conversion "));
		const sourcePath = join(caseDir, "shared mesh.msh");
		const source = inspectGmshMesh(await readFile(fixtureUrl));
		await writeFile(sourcePath, await readFile(fixtureUrl));
		await mkdir(join(caseDir, "constant", "polyMesh"), { recursive: true });
		await writeFile(join(caseDir, "constant", "polyMesh", "stale"), "stale mesh data\n");
		const commands: RunCommandTreeArgvOptions[] = [];
		const polyMeshFiles = {
			boundary: "converted-boundary\n",
			cellZones: "converted-cell-zones\n",
			faces: "converted-faces\n",
			neighbour: "converted-neighbour\n",
			owner: "converted-owner\n",
			points: "converted-points\n",
		} as const;
		try {
			const converted = await convertGmshToOpenFoam({
				sourceMeshPath: sourcePath,
				caseDir,
				source,
				gmshToFoamExecutable: "/opt/OpenFOAM/bin/gmshToFoam",
				checkMeshExecutable: "/opt/OpenFOAM/bin/checkMesh",
				run: async (options) => {
					commands.push(options);
					if (options.args[0].endsWith("gmshToFoam")) {
						const polyMesh = join(caseDir, "constant", "polyMesh");
						await mkdir(polyMesh, { recursive: true });
						for (const [filename, contents] of Object.entries(polyMeshFiles)) {
							await writeFile(join(polyMesh, filename), contents);
						}
						return successful();
					}
					return successful(
						"cells: 1\nMesh non-orthogonality Max: 32 average: 4\nMax skewness = 1.5 OK.\nMesh OK.\n",
					);
				},
			});
			expect(commands.map(({ args }) => args)).toEqual([
				["/opt/OpenFOAM/bin/gmshToFoam", "-case", caseDir, sourcePath],
				["/opt/OpenFOAM/bin/checkMesh", "-case", caseDir, "-constant"],
			]);
			expect(converted.targetFormat).toBe("openfoam");
			expect(converted.meshIdentity).toBe(source.digest);
			expect(converted.maximumSkewness).toBe(1.5);
			expect(converted.maximumNonOrthogonality).toBe(32);
			expect(converted.topologyChanged).toBeNull();
			const expectedDigest = createHash("sha256");
			for (const [filename, contents] of Object.entries(polyMeshFiles)) {
				expectedDigest.update(filename, "utf8").update("\0").update(contents, "utf8");
			}
			expect(converted.convertedMeshDigest).toBe(expectedDigest.digest("hex"));
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
	});

	test("accepts wall-resolved aspect ratio only when it is the single checkMesh failure", async () => {
		const aspect = " ***High aspect ratio cells found, Max aspect ratio: 4.33592e+06, number of cells 2296\n";
		const metrics = "cells: 1\nMesh non-orthogonality Max: 22 average: 3\nMax skewness = 0.2 OK.\n";
		const convert = async (checkOutput: string) => {
			const caseDir = await mkdtemp(join(tmpdir(), "aerotui aspect ratio "));
			const sourcePath = join(caseDir, "mesh.msh");
			await writeFile(sourcePath, await readFile(fixtureUrl));
			try {
				return await convertGmshToOpenFoam({
					sourceMeshPath: sourcePath, caseDir, source: inspectGmshMesh(await readFile(fixtureUrl)),
					run: async (options) => {
						if (options.args[0] === "gmshToFoam") {
							const polyMesh = join(caseDir, "constant", "polyMesh");
							await mkdir(polyMesh, { recursive: true });
							for (const name of ["boundary", "cellZones", "faces", "neighbour", "owner", "points"]) {
								await writeFile(join(polyMesh, name), `${name}\n`);
							}
							return successful();
						}
						return successful(checkOutput);
					},
				});
			} finally {
				await rm(caseDir, { recursive: true, force: true });
			}
		};
		const accepted = await convert(`${metrics}${aspect}Failed 1 mesh checks.\n`);
		expect(accepted.maximumAspectRatio).toBe(4.33592e6);
		expect(accepted.maximumNonOrthogonality).toBe(22);
		await expect(convert(`${metrics}${aspect} ***Error in face pyramids: 4 faces are incorrectly oriented.\nFailed 2 mesh checks.\n`))
			.rejects.toMatchObject({ code: "invalid-mesh", message: expect.stringMatching(/face pyramids/) });
		await expect(convert(`${metrics}${aspect}`)).rejects.toMatchObject({ code: "invalid-mesh" });
	});
});
