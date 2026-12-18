/** Evidence from the actual Bun compile, not an inventory of all node_modules. */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { OPENTUI_VERSION, RELEASE_TARGETS } from "../native-opentui-manifest";
import { readRegularFile } from "./files";
import { digestSchema, sha256, type Target } from "./manifest";

const pathSchema = z.string().min(1).max(1024).refine(path => !path.includes("\\") && !path.includes(":") && !path.startsWith("/") && path.split("/").every(part => part && part !== "." && part !== ".."), "Expected a relative source path");
const fileSchema = z.object({ path: pathSchema, sha256: digestSchema, size: z.number().int().positive().max(512 * 1024 * 1024), bytesInOutput: z.number().int().positive() }).strict();
const packageSchema = z.object({ manifestPath: pathSchema, manifestSha256: digestSchema, name: z.string().min(1).max(200), version: z.string().min(1).max(100) }).strict();
const nativeSchema = z.object({ target: z.string().min(1), key: digestSchema, sha256: digestSchema, libraryPath: pathSchema, entrypointPath: pathSchema,
	size: z.number().int().positive().max(512 * 1024 * 1024), offset: z.number().int().nonnegative().max(512 * 1024 * 1024),
}).strict();
const inventorySchema = z.object({
	schemaVersion: z.literal(2), target: z.string().min(1), bunVersion: z.string().min(1), binarySha256: digestSchema,
	inputs: z.array(fileSchema).min(1).max(20000), packages: z.array(packageSchema).max(2000),
	nativeLibraries: z.array(nativeSchema).max(10), externalImports: z.array(z.string().min(1).max(1024)).max(1000),
}).strict();
export type BuildInputs = z.infer<typeof inventorySchema>;
export interface NativeInput { target: string; key: string; sha256: string; library: string; entrypoint: string }

function within(root: string, absolute: string): string {
	const path = relative(root, absolute);
	if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error("Build input is outside the source root");
	return pathSchema.parse(path.split(sep).join("/"));
}
async function containedFile(root: string, path: string, limit = 512 * 1024 * 1024): Promise<Buffer> {
	pathSchema.parse(path);
	const absolute = resolve(root, path);
	within(root, absolute);
	// Reject a link at any component, including package directories. Builds from
	// dependency symlinks need their own real snapshot before release acceptance.
	let component = root;
	for (const part of path.split("/")) {
		component = join(component, part);
		if ((await lstat(component)).isSymbolicLink()) throw new Error("Build input path contains a symlink");
	}
	within(root, await realpath(absolute));
	return readRegularFile(absolute, limit);
}
function packageManifest(path: string): string | undefined {
	const parts = path.split("/");
	const index = parts.lastIndexOf("node_modules");
	if (index < 0) return undefined;
	const name = parts[index + 1];
	if (!name || name.startsWith(".")) return undefined;
	const end = index + (name.startsWith("@") ? 3 : 2);
	if (end >= parts.length) throw new Error("Cannot identify package for build input");
	return `${parts.slice(0, end).join("/")}/package.json`;
}

export async function collectBuildInputs(options: {
	root: string; metadataBase: string; metafile: Bun.BuildMetafile; binary: Buffer; target: Target;
	nativeLibraries: readonly NativeInput[];
}): Promise<BuildInputs> {
	const rawRoot = resolve(options.root);
	const root = await realpath(rawRoot);
	const metadataBase = await realpath(options.metadataBase);
	const remapRootPrefix = (candidate: string): string => {
		const resolved = resolve(candidate);
		const rel = relative(rawRoot, resolved);
		if (rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
			return resolve(root, rel);
		}
		return resolved;
	};
	const contributions = new Map<string, { key: string; bytes: number }>();
	for (const output of Object.values(options.metafile.outputs)) for (const [key, input] of Object.entries(output.inputs)) {
		if (!Number.isSafeInteger(input.bytesInOutput) || input.bytesInOutput < 0) throw new Error("Invalid build input contribution");
		if (input.bytesInOutput === 0) continue;
		const path = within(root, resolve(metadataBase, key));
		if (!options.metafile.inputs[key]) throw new Error("Contributing input is missing from build graph");
		const previous = contributions.get(path);
		contributions.set(path, { key, bytes: (previous?.bytes ?? 0) + input.bytesInOutput });
	}
	if (!contributions.size) throw new Error("Compiled build input graph is empty");
	const inputs: BuildInputs["inputs"] = [], packages: BuildInputs["packages"] = [];
	const manifests = new Set<string>(), external = new Set<string>();
	const nativeLibraries: BuildInputs["nativeLibraries"] = [];
	for (const native of options.nativeLibraries) {
		const libraryPath = within(root, remapRootPrefix(native.library)), entrypointPath = within(root, remapRootPrefix(native.entrypoint));
		const bytes = await containedFile(root, libraryPath);
		if (sha256(bytes) !== native.sha256 || options.binary.indexOf(bytes) < 0) throw new Error("Native library is not embedded with the expected digest");
		nativeLibraries.push({ target: native.target, key: native.key, sha256: native.sha256, libraryPath, entrypointPath, size: bytes.length, offset: options.binary.indexOf(bytes) });
	}
	for (const [path, contribution] of [...contributions].sort(([a], [b]) => a < b ? -1 : 1)) {
		const bytes = await containedFile(root, path);
		inputs.push({ path, size: bytes.length, sha256: sha256(bytes), bytesInOutput: contribution.bytes });
		const manifest = packageManifest(path);
		if (manifest) manifests.add(manifest);
		else if (path.startsWith("node_modules/") && !nativeLibraries.some(native => path === native.libraryPath || path === native.entrypointPath)) throw new Error(`Unattributed generated dependency input: ${path}`);
		for (const dependency of options.metafile.inputs[contribution.key].imports) if (dependency.external) external.add(dependency.path);
	}
	for (const manifestPath of [...manifests].sort()) {
		const bytes = await containedFile(root, manifestPath, 1024 * 1024);
		const metadata = JSON.parse(bytes.toString("utf8")) as { name?: unknown; version?: unknown };
		packages.push(packageSchema.parse({ manifestPath, manifestSha256: sha256(bytes), name: metadata.name, version: metadata.version }));
	}
	return inventorySchema.parse({ schemaVersion: 2, target: options.target, bunVersion: Bun.version, binarySha256: sha256(options.binary),
		inputs, packages, nativeLibraries: nativeLibraries.sort((a, b) => a.target < b.target ? -1 : 1), externalImports: [...external].sort() });
}

export function parseBuildInputs(input: unknown): BuildInputs {
	const inventory = inventorySchema.parse(input);
	for (const rows of [inventory.inputs.map(row => row.path), inventory.packages.map(row => row.manifestPath), inventory.nativeLibraries.map(row => row.target), inventory.externalImports]) {
		if (new Set(rows).size !== rows.length) throw new Error("Duplicate build input inventory entry");
	}
	const expected = new Set(inventory.inputs.map(row => packageManifest(row.path)).filter((value): value is string => !!value));
	if (expected.size !== inventory.packages.length || inventory.packages.some(row => !expected.has(row.manifestPath))) throw new Error("Package inventory does not match contributing inputs");
	return inventory;
}

/** Verify shipped bytes without trusting local source paths or executing them. */
export function verifyInventoryBinary(input: unknown, binary: Buffer, target: Target, requireReleaseInputs = false): BuildInputs {
	const inventory = parseBuildInputs(input);
	if (inventory.target !== target) throw new Error("Build inventory target mismatch");
	if (inventory.binarySha256 !== sha256(binary)) throw new Error("Build inventory binary mismatch");
	for (const native of inventory.nativeLibraries) {
		if (native.offset + native.size > binary.length || sha256(binary.subarray(native.offset, native.offset + native.size)) !== native.sha256) throw new Error("Embedded native inventory bytes mismatch");
		for (const path of [native.libraryPath, native.entrypointPath]) if (!inventory.inputs.some(file => file.path === path)) throw new Error("Native library is missing from contributing inputs");
		const file = inventory.inputs.find(file => file.path === native.libraryPath)!;
		if (file.size !== native.size || file.sha256 !== native.sha256) throw new Error("Native library input identity mismatch");
	}
	if (requireReleaseInputs) {
		const expected: readonly string[] = RELEASE_TARGETS[target];
		if (inventory.nativeLibraries.length !== expected.length || inventory.nativeLibraries.some(native => !expected.includes(native.target))) throw new Error("Release build inventory omits a required native target");
		if (!inventory.inputs.some(file => file.path === "src/cli/index.ts") || ["@opentui/core", "@opentui/solid", "solid-js"].some(name => !inventory.packages.some(pkg => pkg.name === name))) throw new Error("Release build inventory omits application entrypoint or required packages");
		if (inventory.packages.some(pkg => ["@opentui/core", "@opentui/solid"].includes(pkg.name) && pkg.version !== OPENTUI_VERSION)) throw new Error("Release OpenTUI package/native version mismatch");
	}
	return inventory;
}

/** Check that the scanner sees the same bytes represented by the build receipt. */
export async function verifyBuildInputs(input: unknown, rootPath: string, binary: Buffer, target: Target): Promise<void> {
	const inventory = verifyInventoryBinary(input, binary, target), root = await realpath(rootPath);
	for (const file of inventory.inputs) {
		const bytes = await containedFile(root, file.path);
		if (bytes.length !== file.size || sha256(bytes) !== file.sha256) throw new Error(`Build input changed: ${file.path}`);
	}
	for (const pkg of inventory.packages) {
		const bytes = await containedFile(root, pkg.manifestPath, 1024 * 1024);
		const metadata = JSON.parse(bytes.toString("utf8")) as { name?: unknown; version?: unknown };
		if (sha256(bytes) !== pkg.manifestSha256 || metadata.name !== pkg.name || metadata.version !== pkg.version) throw new Error(`Build package metadata changed: ${pkg.manifestPath}`);
	}
	for (const native of inventory.nativeLibraries) {
		const bytes = await containedFile(root, native.libraryPath);
		if (sha256(bytes) !== native.sha256 || binary.indexOf(bytes) < 0) throw new Error("Native build input changed or missing from binary");
	}
}
