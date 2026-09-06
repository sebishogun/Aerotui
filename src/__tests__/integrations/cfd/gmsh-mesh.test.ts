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
import { renderGmshAirfoilGeo } from "../../../integrations/cfd/mesh/gmsh-template";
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

describe("deterministic Gmsh mesh pipeline", () => {
	test("uses recombined wall cells and fans at convex corners in a closed profile", () => {
		const sharp = canonicalizeCfdGeometry({
			name: "sharp capability profile",
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.03, 0.05, 0.04, 0, -0.04, -0.05, -0.03, 0],
		});
		const rendered = renderGmshAirfoilGeo(sharp, "coarse");
		expect(rendered.text).toContain("Field[1].Quads = 1;");
		expect(rendered.text).toContain("Field[1].FanPointsList = { 1, 5 };");
	});

	test("handles both corners of a blunt trailing edge without fanning smooth segments", () => {
		const rendered = renderGmshAirfoilGeo(geometry, "medium");
		// Canonical order starts with the upper and lower trailing edge, then
		// follows the lower surface to the nose and returns over the upper side.
		expect(rendered.text).toContain("Field[1].FanPointsList = { 1, 2, 6 };");
	});

	test("resolves the outer fan arc at least as finely as the last radial layer", () => {
		for (const preset of ["coarse", "medium", "fine"] as const) {
			const rendered = renderGmshAirfoilGeo(geometry, preset);
			const fans = rendered.text.match(/FanPointsList = \{ ([^}]+) \}/)![1].split(", ").map(Number);
			const density = Number(rendered.text.match(/Mesh.BoundaryLayerFanElements = (\d+);/)?.[1]);
			expect(Number.isSafeInteger(density)).toBe(true);
			const points = geometry.x.length - 1;
			for (let fan = 0; fan < fans.length; fan++) {
				const i = fans[fan] - 1;
				const previous = (i + points - 1) % points;
				const next = (i + 1) % points;
				const ax = geometry.x[i] - geometry.x[previous];
				const az = geometry.y[i] - geometry.y[previous];
				const bx = geometry.x[next] - geometry.x[i];
				const bz = geometry.y[next] - geometry.y[i];
				const turn = Math.acos((ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz)));
				const growth = rendered.parameters.boundaryLayerGrowth;
				// Last radial cell / outer radius approaches (growth-1)/growth.
				const sectors = Math.round(turn * density / Math.PI) + 1;
				expect(turn / sectors).toBeLessThanOrEqual((growth - 1) / growth);
			}
		}
	});

	test("renders byte-identical owned geometry with every physical marker", () => {
		const first = renderGmshAirfoilGeo(geometry, "medium");
		const second = renderGmshAirfoilGeo(geometry, "medium");
		expect(first.text).toBe(second.text);
		expect(first.digest).toBe(second.digest);
		expect(first.text).toContain("Point(1) = { 1, 0, 0.01, surfaceSize };");
		expect(first.text).toContain("Extrude { 0, span, 0 }");
		for (const marker of ["farfield", "airfoil-wall", "front", "back"]) {
			expect(first.text).toContain(`Physical Surface("${marker}")`);
		}
		expect(first.parameters).toBe(CFD_MESH_PARAMETERS.medium);
		expect(first.text.endsWith("\n")).toBe(true);
	});

	test("passes paths as literal argv and records version plus script digest", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui gmsh case "));
		const fixture = await readFile(fixtureUrl);
		const calls: RunCommandTreeArgvOptions[] = [];
		try {
			const generated = await generateGmshAirfoilMesh({
				caseDir,
				geometry,
				preset: "medium",
				executable: "/opt/Gmsh 4.15/bin/gmsh",
				run: async (options) => {
					calls.push(options);
					if (options.args.includes("--version")) return successful("4.15.2\n");
					const outputIndex = options.args.indexOf("-o") + 1;
					await writeFile(options.args[outputIndex], fixture);
					return successful();
				},
			});
			const rendered = renderGmshAirfoilGeo(geometry, "medium");
			expect(calls[0].args).toEqual(["/opt/Gmsh 4.15/bin/gmsh", "--version"]);
			expect(calls[1].args).toEqual([
				"/opt/Gmsh 4.15/bin/gmsh",
				generated.geoPath,
				"-3",
				"-format",
				"msh2",
				"-o",
				generated.meshPath,
				"-v",
				"2",
			]);
			expect(calls[1].cwd).toBe(caseDir);
			expect(generated.gmshVersion).toBe("4.15.2");
			expect(generated.scriptDigest).toBe(rendered.digest);
			expect(generated.metadata.generatorVersion).toBe("4.15.2");
			expect(generated.metadata.markerCounts).toEqual({
				farfield: 1,
				"airfoil-wall": 2,
				front: 1,
				back: 1,
			});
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

	test("rejects a generated mesh whose measured span disagrees with the requested chord", async () => {
		const caseDir = await mkdtemp(join(tmpdir(), "aerotui gmsh wrong span "));
		try {
			await expect(generateGmshAirfoilMesh({
				caseDir, geometry, preset: "medium", chord: 2,
				run: async (options) => {
					if (options.args.includes("--version")) return successful("4.15.2\n");
					await writeFile(options.args[options.args.indexOf("-o") + 1], await readFile(fixtureUrl));
					return successful();
				},
			})).rejects.toMatchObject({ code: "invalid-mesh", message: expect.stringMatching(/span/) });
		} finally {
			await rm(caseDir, { recursive: true, force: true });
		}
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
});
