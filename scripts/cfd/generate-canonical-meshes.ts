import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { canonicalizeCfdGeometry } from "../../src/integrations/cfd/geometry";
import { generateGmshAirfoilMesh } from "../../src/integrations/cfd/mesh/gmsh";
import { CFD_MESH_PARAMETERS } from "../../src/integrations/cfd/mesh/types";

const repositoryRoot = resolve(import.meta.dir, "../..");
const outputRoot = join(
	repositoryRoot,
	"src",
	"integrations",
	"cfd",
	"assets",
	"qualification",
	"naca0012-re6m-m015",
);
const referencePath = join(outputRoot, "reference.json");
const templatePath = join(
	repositoryRoot,
	"src",
	"integrations",
	"cfd",
	"assets",
	"templates",
	"gmsh",
	"airfoil-2d.geo.tmpl",
);
const templateRepositoryPath = "src/integrations/cfd/assets/templates/gmsh/airfoil-2d.geo.tmpl";
const levels = ["coarse", "medium", "fine"] as const;
const MAXIMUM_MESH_BYTES = 256 * 1024 * 1024;
const MAXIMUM_COMPRESSED_BYTES = 64 * 1024 * 1024;

const referenceInputSchema = z
	.object({
		schemaVersion: z.literal(1),
		id: z.literal("naca0012-re6m-m015"),
		geometry: z
			.object({
				name: z.string().min(1),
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
			.passthrough(),
	})
	.passthrough();

function digest(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function geometryFromReference(reference: z.infer<typeof referenceInputSchema>) {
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

function deterministicGzip(bytes: Uint8Array): Buffer {
	const compressed = gzipSync(bytes, { level: 9 });
	compressed.fill(0, 4, 8);
	compressed[9] = 255;
	if (compressed.byteLength > MAXIMUM_COMPRESSED_BYTES) {
		throw new Error(`compressed canonical mesh exceeds ${MAXIMUM_COMPRESSED_BYTES} bytes`);
	}
	return compressed;
}

async function atomicWrite(path: string, contents: Uint8Array | string): Promise<void> {
	const temporaryPath = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, contents, { flag: "wx", mode: 0o644 });
		await rename(temporaryPath, path);
	} catch (cause) {
		await rm(temporaryPath, { force: true });
		throw cause;
	}
}

function expectedVersionArgument(): string {
	const arguments_ = process.argv.slice(2);
	if (arguments_.length !== 2 || arguments_[0] !== "--gmsh-version") {
		throw new Error("Usage: bun run cfd:generate-meshes -- --gmsh-version <version>");
	}
	if (!/^\d+\.\d+\.\d+$/.test(arguments_[1])) {
		throw new Error("--gmsh-version must be an exact semantic version");
	}
	return arguments_[1];
}

const expectedVersion = expectedVersionArgument();
const executable = Bun.which("gmsh");
if (!executable) throw new Error("Gmsh is required to regenerate canonical meshes");

const referenceBytes = await readFile(referencePath);
const reference = referenceInputSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(referenceBytes)));
const geometry = geometryFromReference(reference);
const templateBytes = await readFile(templatePath);
const workspace = await mkdtemp(join(tmpdir(), "aerotui-canonical-meshes-"));
const generatedFiles: Array<{ path: string; bytes: Buffer }> = [];
const generatedLevels: Array<Record<string, unknown>> = [];

try {
	for (const level of levels) {
		const generated = await generateGmshAirfoilMesh({
			caseDir: join(workspace, level),
			geometry,
			preset: level,
			executable,
			maximumMeshBytes: MAXIMUM_MESH_BYTES,
		});
		if (generated.gmshVersion !== expectedVersion) {
			throw new Error(
				`canonical meshes require Gmsh ${expectedVersion}, detected ${generated.gmshVersion}`,
			);
		}
		const meshBytes = await readFile(generated.meshPath);
		const compressed = deterministicGzip(meshBytes);
		const filename = `${level}.msh.gz`;
		generatedFiles.push({ path: join(outputRoot, filename), bytes: compressed });
		generatedLevels.push({
			level,
			path: filename,
			compressedSha256: digest(compressed),
			meshSha256: generated.metadata.digest,
			uncompressedBytes: meshBytes.byteLength,
			cellCount: generated.metadata.cellCount,
			dimensionality: generated.metadata.dimensionality,
			topology: generated.metadata.topology,
			spanwiseCells: generated.metadata.spanwiseCells,
			minimumVolume: generated.metadata.minimumVolume,
			markerCounts: generated.metadata.markerCounts,
			scriptDigest: generated.scriptDigest,
			parameters: CFD_MESH_PARAMETERS[level],
		});
	}

	const meshFamily = {
		schemaVersion: 1,
		caseId: reference.id,
		referenceSha256: digest(referenceBytes),
		geometryDigest: geometry.digest,
		geometryPointCount: geometry.x.length,
		refinementRatio: 2,
		generator: {
			name: "Gmsh",
			version: expectedVersion,
			templatePath: templateRepositoryPath,
			templateSha256: digest(templateBytes),
		},
		compression: {
			format: "gzip",
			level: 9,
			mtime: 0,
			operatingSystem: 255,
		},
		levels: generatedLevels,
	};
	const checksumText = `${generatedFiles
		.map((file) => `${digest(file.bytes)}  ${file.path.slice(outputRoot.length + 1)}`)
		.join("\n")}\n`;
	await mkdir(outputRoot, { recursive: true });
	for (const file of generatedFiles) await atomicWrite(file.path, file.bytes);
	await atomicWrite(join(outputRoot, "mesh-family.json"), `${JSON.stringify(meshFamily, null, 2)}\n`);
	await atomicWrite(join(outputRoot, "SHA256SUMS"), checksumText);
	for (const file of generatedFiles) {
		console.log(`${digest(file.bytes)}  ${relative(repositoryRoot, file.path)}`);
	}
} finally {
	await rm(workspace, { recursive: true, force: true });
}
