import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { canonicalizeCfdGeometry } from "../../../integrations/cfd/geometry";
import { renderAirfoilMeshSpec } from "../../../integrations/cfd/mesh/spec";
import { inspectGmshMesh } from "../../../integrations/cfd/mesh/inspect";
import {
	CFD_MESH_PARAMETERS,
	CFD_MESH_PHYSICAL_MARKERS,
} from "../../../integrations/cfd/mesh/types";

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const MAXIMUM_COMPRESSED_BYTES = 64 * 1024 * 1024;
const MAXIMUM_MESH_BYTES = 256 * 1024 * 1024;
const repositoryRootUrl = new URL("../../../../", import.meta.url);
const fixtureRootUrl = new URL(
	"../../../integrations/cfd/assets/qualification/naca0012-re6m-m015/",
	import.meta.url,
);
const fixtureRoot = fileURLToPath(fixtureRootUrl);
const SOURCE_ROOT =
	"https://raw.githubusercontent.com/TMBWG/turbmodels/b714186e43ee213c14a9be898e7291b5aa3489df";
const EXPECTED_REFERENCE_ARTIFACTS = [
	{
		kind: "geometry-points",
		url: `${SOURCE_ROOT}/NACA0012_grids/n0012points_superbig_clust_fix.dat`,
		sha256: "74e147db4fa052be7ab79465a756c55b39b1786bfd7141a86257e89586728ae1",
	},
	{
		kind: "force",
		url: `${SOURCE_ROOT}/NACA0012_validation/CLCD_Ladson_expdata.dat`,
		sha256: "78cd2f6aa4968e80f44cbf6c96f699bd9c6e45681d958ec528a10cf72ed23357",
	},
	{
		kind: "surface-pressure",
		url: `${SOURCE_ROOT}/NACA0012_validation/CP_Gregory_expdata.dat`,
		sha256: "38d8474bc67661c3cef5e4cd9eeddb95d4a436d06abc1f58a8518066f510647c",
	},
] as const;

const sha256 = z.string().regex(SHA256_PATTERN);
const artifactSourceSchema = z
	.object({
		kind: z.enum(["geometry-points", "force", "surface-pressure"]),
		url: z.string().url(),
		sha256,
		citation: z.string().min(1),
		conditions: z
			.object({
				reynoldsNumber: z.number().positive().nullable(),
				machNumber: z.number().nonnegative().nullable(),
				alphaDegrees: z.number().finite().nullable(),
			})
			.strict(),
		caveat: z.string().min(1),
	})
	.strict();

const referenceSchema = z
	.object({
		schemaVersion: z.literal(1),
		id: z.literal("naca0012-re6m-m015"),
		title: z.string().min(1),
		source: z
			.object({
				organization: z.string().min(1),
				repositoryUrl: z.string().url(),
				commit: z.string().regex(/^[a-f0-9]{40}$/),
				pageUrl: z.string().url(),
				pageSha256: sha256,
				retrievedAt: z.string().datetime(),
				citation: z.string().min(1),
			})
			.strict(),
		redistribution: z
			.object({
				sourceSpdxId: z.literal("CC0-1.0"),
				generatedFilesSpdxId: z.literal("MIT"),
				allowsRedistribution: z.literal(true),
				licenseUrl: z.string().url(),
				licenseSha256: sha256,
				noticePath: z.literal("LICENSE.txt"),
			})
			.strict(),
		geometry: z
			.object({
				name: z.string().min(1),
				definition: z.string().min(1),
				formula: z
					.object({
						scale: z.number().positive(),
						coefficients: z.tuple([
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
							z.number().finite(),
						]),
					})
					.strict(),
				sampling: z
					.object({
						kind: z.literal("cosine"),
						pointsPerSide: z.number().int().min(33),
					})
					.strict(),
			})
			.strict(),
		operatingConditions: z
			.object({
				alphaDegrees: z.number().finite(),
				reynoldsNumber: z.number().positive(),
				machNumber: z.number().nonnegative(),
				flowRegime: z.literal("fully-turbulent"),
				farfieldRecommendationChord: z.number().positive(),
			})
			.strict(),
		referenceArtifacts: z.array(artifactSourceSchema).min(3),
		uncertainty: z
			.object({
				publishedBoundsAvailable: z.boolean(),
				observedForceHalfRange: z
					.object({ CL: z.number().nonnegative(), CD: z.number().nonnegative() })
					.strict(),
				rationale: z.string().min(1),
			})
			.strict(),
		acceptanceRationale: z.string().min(1),
	})
	.strict();

const meshParametersSchema = z
	.object({
		surfaceCellsPerSide: z.number().int().positive(),
		normalCells: z.number().int().positive(),
		firstCellHeight: z.number().positive(),
		farfieldDistance: z.number().positive(),
		wakeLength: z.number().positive(),
		leadingEdgeSpacing: z.number().positive(),
		trailingEdgeSpacing: z.number().positive(),
		wakeGrowth: z.number().gt(1),
		span: z.number().positive(),
		spanwiseCells: z.literal(1),
		qualityLimits: z
			.object({
				minimumQuality: z.number().nonnegative(),
				maximumSkewness: z.number().positive(),
				maximumNonOrthogonality: z.number().positive(),
			})
			.strict(),
	})
	.strict();

const markerCountsSchema = z
	.object({
		farfield: z.number().int().positive(),
		"airfoil-wall": z.number().int().positive(),
		front: z.number().int().positive(),
		back: z.number().int().positive(),
	})
	.strict();

const meshFamilySchema = z
	.object({
		schemaVersion: z.literal(1),
		caseId: z.literal("naca0012-re6m-m015"),
		referenceSha256: sha256,
		geometryDigest: sha256,
		geometryPointCount: z.number().int().positive(),
		refinementRatio: z.literal(2),
		generator: z
			.object({
				name: z.literal("aerotui-cgrid"),
				version: z.literal("1"),
				sourcePath: z.literal("src/integrations/cfd/mesh/cgrid.ts"),
				sourceSha256: sha256,
			})
			.strict(),
		compression: z
			.object({
				format: z.literal("gzip"),
				level: z.literal(9),
				mtime: z.literal(0),
				operatingSystem: z.literal(255),
			})
			.strict(),
		levels: z
			.array(
				z
					.object({
						level: z.enum(["coarse", "medium", "fine"]),
						path: z.string().regex(/^(coarse|medium|fine)\.msh\.gz$/),
						compressedSha256: sha256,
						meshSha256: sha256,
						uncompressedBytes: z.number().int().positive(),
						cellCount: z.number().int().positive(),
						dimensionality: z.literal("3d"),
						topology: z.literal("hexahedron"),
						spanwiseCells: z.literal(1),
						minimumVolume: z.number().positive(),
						markerCounts: markerCountsSchema,
						scriptDigest: sha256,
						parameters: meshParametersSchema,
					})
					.strict(),
			)
			.length(3),
	})
	.strict();

function digest(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function geometryFromReference(reference: z.infer<typeof referenceSchema>) {
	const { scale, coefficients } = reference.geometry.formula;
	const pointsPerSide = reference.geometry.sampling.pointsPerSide;
	const x = new Float64Array(pointsPerSide * 2 - 1);
	const y = new Float64Array(x.length);
	const thickness = (position: number): number => {
		if (position === 0 || position === 1) return 0;
		return scale
			* (coefficients[0] * Math.sqrt(position)
				+ coefficients[1] * position
				+ coefficients[2] * position ** 2
				+ coefficients[3] * position ** 3
				+ coefficients[4] * position ** 4);
	};
	for (let index = 0; index < pointsPerSide; index++) {
		const position = (1 + Math.cos((Math.PI * index) / (pointsPerSide - 1))) / 2;
		x[index] = position;
		y[index] = thickness(position);
	}
	for (let index = 1; index < pointsPerSide; index++) {
		const target = pointsPerSide - 1 + index;
		const position = (1 - Math.cos((Math.PI * index) / (pointsPerSide - 1))) / 2;
		x[target] = position;
		y[target] = -thickness(position);
	}
	return canonicalizeCfdGeometry({ name: reference.geometry.name, x, y });
}

async function parseJsonFile<T>(name: string, schema: z.ZodType<T>): Promise<T> {
	return schema.parse(JSON.parse(await readFile(new URL(name, fixtureRootUrl), "utf8")));
}

describe("canonical CFD qualification fixtures", () => {
	test("records an immutable licensed reference and its limitations", async () => {
		const reference = await parseJsonFile("reference.json", referenceSchema);
		expect(reference.source.commit).toBe("b714186e43ee213c14a9be898e7291b5aa3489df");
		expect(reference.source.pageUrl).toContain(reference.source.commit);
		expect(reference.source.pageSha256).toBe(
			"1aefab52ef9b079ecc9f0dbf3426cec68f32458216ea7fb25d14d2d3701ff400",
		);
		expect(reference.source.pageUrl).toBe(`${SOURCE_ROOT}/naca0012_val.html`);
		expect(reference.redistribution.licenseUrl).toBe(`${SOURCE_ROOT}/LICENSE`);
		expect(reference.redistribution.licenseSha256).toBe(
			"a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499",
		);
		expect(reference.geometry.formula).toEqual({
			scale: 0.594689181,
			coefficients: [
				0.298222773,
				-0.127125232,
				-0.357907906,
				0.291984971,
				-0.105174606,
			],
		});
		expect(reference.geometry.sampling).toEqual({ kind: "cosine", pointsPerSide: 65 });
		expect(reference.operatingConditions).toMatchObject({
			alphaDegrees: 10,
			reynoldsNumber: 6_000_000,
			machNumber: 0.15,
		});
		expect(reference.uncertainty.publishedBoundsAvailable).toBe(false);
		expect(reference.uncertainty.rationale).toMatch(/spread|uncertainty/i);
		expect(reference.acceptanceRationale).toMatch(/does not qualify|qualification/i);
		expect(reference.acceptanceRationale).toMatch(/farfield|500/);
		expect(
			reference.referenceArtifacts.map(({ kind, url, sha256: artifactSha256 }) => ({
				kind,
				url,
				sha256: artifactSha256,
			})),
		).toEqual([...EXPECTED_REFERENCE_ARTIFACTS]);
		const license = await readFile(new URL(reference.redistribution.noticePath, fixtureRootUrl), "utf8");
		expect(license).toContain("Upstream source license: CC0-1.0");
		expect(license).toContain("AeroTUI-generated files: MIT");
		expect(license).toContain(reference.redistribution.licenseSha256);
	});

	test("ships one bounded, checksummed coarse/medium/fine C-grid family", async () => {
		const referenceBytes = await readFile(new URL("reference.json", fixtureRootUrl));
		const reference = referenceSchema.parse(JSON.parse(new TextDecoder().decode(referenceBytes)));
		const family = await parseJsonFile("mesh-family.json", meshFamilySchema);
		const geometry = geometryFromReference(reference);
		expect(family.referenceSha256).toBe(digest(referenceBytes));
		expect(family.geometryDigest).toBe(geometry.digest);
		expect(family.geometryPointCount).toBe(geometry.x.length);
		expect(family.levels.map((level) => level.level)).toEqual(["coarse", "medium", "fine"]);
		// Any generator source change must regenerate the fixtures (bun run cfd:generate-meshes).
		const generatorBytes = await readFile(new URL(family.generator.sourcePath, repositoryRootUrl));
		expect(digest(generatorBytes)).toBe(family.generator.sourceSha256);

		const checksumText = await readFile(new URL("SHA256SUMS", fixtureRootUrl), "utf8");
		const checksumLines = checksumText.trimEnd().split("\n");
		expect(checksumLines).toHaveLength(3);
		const checksums = new Map<string, string>();
		for (const line of checksumLines) {
			const match = line.match(/^([a-f0-9]{64}) {2}((?:coarse|medium|fine)\.msh\.gz)$/);
			expect(match).not.toBeNull();
			checksums.set(match![2], match![1]);
		}

		let previousCellCount = 0;
		for (const level of family.levels) {
			const path = new URL(level.path, fixtureRootUrl);
			const stats = await lstat(path);
			expect(stats.isFile()).toBe(true);
			expect(stats.isSymbolicLink()).toBe(false);
			const compressed = await readFile(path);
			expect(compressed.byteLength).toBeGreaterThan(0);
			expect(compressed.byteLength).toBeLessThanOrEqual(MAXIMUM_COMPRESSED_BYTES);
			expect(digest(compressed)).toBe(level.compressedSha256);
			expect(checksums.get(level.path)).toBe(level.compressedSha256);
			expect(Array.from(compressed.subarray(0, 10))).toEqual([
				0x1f,
				0x8b,
				0x08,
				0x00,
				0x00,
				0x00,
				0x00,
				0x00,
				0x02,
				0xff,
			]);
			const mesh = gunzipSync(compressed, { maxOutputLength: MAXIMUM_MESH_BYTES });
			expect(mesh.byteLength).toBe(level.uncompressedBytes);
			expect(digest(mesh)).toBe(level.meshSha256);
			const inspection = inspectGmshMesh(mesh, { maximumBytes: MAXIMUM_MESH_BYTES });
			expect(inspection.digest).toBe(level.meshSha256);
			expect(inspection.cellCount).toBe(level.cellCount);
			expect(inspection.dimensionality).toBe(level.dimensionality);
			expect(inspection.topology).toBe(level.topology);
			expect(inspection.spanwiseCells).toBe(level.spanwiseCells);
			expect(inspection.minimumVolume).toBe(level.minimumVolume);
			expect(inspection.markerCounts).toEqual(level.markerCounts);
			for (const marker of CFD_MESH_PHYSICAL_MARKERS) {
				expect(inspection.markerCounts[marker]).toBeGreaterThan(0);
			}
			expect(level.parameters).toEqual(CFD_MESH_PARAMETERS[level.level]);
			expect(renderAirfoilMeshSpec(geometry, level.level).digest).toBe(level.scriptDigest);
			expect(level.cellCount).toBeGreaterThan(previousCellCount);
			previousCellCount = level.cellCount;
		}

		for (let index = 1; index < family.levels.length; index++) {
			const coarse = family.levels[index - 1].parameters;
			const fine = family.levels[index].parameters;
			expect(fine.surfaceCellsPerSide / coarse.surfaceCellsPerSide).toBe(family.refinementRatio);
			expect(fine.normalCells / coarse.normalCells).toBe(family.refinementRatio);
			expect(coarse.firstCellHeight / fine.firstCellHeight).toBe(family.refinementRatio);
			expect(coarse.leadingEdgeSpacing / fine.leadingEdgeSpacing).toBe(family.refinementRatio);
			expect(coarse.trailingEdgeSpacing / fine.trailingEdgeSpacing).toBe(family.refinementRatio);
		}
	});

	test("documents deterministic offline regeneration", async () => {
		const readme = await readFile(new URL("README.md", fixtureRootUrl), "utf8");
		expect(readme).toContain("bun run cfd:generate-meshes");
		expect(readme).toMatch(/no network|offline/i);
		expect(readme).toMatch(/not.*qualified|does not.*qualification/i);
		const generator = await readFile(
			fileURLToPath(new URL("../../../../scripts/cfd/generate-canonical-meshes.ts", import.meta.url)),
			"utf8",
		);
		expect(generator).not.toMatch(/\bfetch\s*\(|https?:\/\//);
	});
});
