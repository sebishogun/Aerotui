/** Pinned scanner, selected compile inputs, deterministic SPDX. No completeness claim for native runtime closure. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import Ajv from "ajv";
import spdxSchemaDocument from "./spdx-schema.json";
import { runCommandTreeArgv } from "../../src/integrations/process-runner";
import { OPENTUI_VERSION, PATCHES, SOURCE } from "../native-opentui-manifest";
import { parseBuildInputs, verifyBuildInputs, type BuildInputs } from "./build-inputs";
import { readRegularFile } from "./files";
import { artifactStem, commitSchema, digestSchema, epochSchema, releaseUrl, sha256, TARGETS, versionSchema, type Asset, type Target } from "./manifest";

export const SYFT = {
	version: "1.51.0", platform: "linux", architecture: "x64", size: 86278306,
	sha256: "5a8b71e94f4607973145f02e27e01d50b9f7c7bc41e38d40b39606ad138b43b5",
	archiveUrl: "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_linux_amd64.tar.gz",
	archiveSha256: "2a2e837a2c8d59ec9af5472ee22d3b04ee463c4e44476ecf993fd1e5ab6ebc7f",
} as const;
export const SYFT_CONFIG = "check-for-app-update: false\nparallelism: 2\nfile:\n  metadata:\n    selection: all\n    digests: [sha256]\njavascript:\n  search-remote-licenses: false\ngolang:\n  search-remote-licenses: false\njava:\n  use-network: false\n";

const checksumSchema = z.object({ algorithm: z.string(), checksumValue: z.string() }).strict();
const packageSchema = z.object({ SPDXID: z.string(), name: z.string(), versionInfo: z.string().optional() }).passthrough();
const fileSchema = z.object({ SPDXID: z.string(), fileName: z.string(), checksums: z.array(checksumSchema) }).passthrough();
const relationshipSchema = z.object({ spdxElementId: z.string(), relatedSpdxElement: z.string(), relationshipType: z.string(), comment: z.string().optional() }).strict();
const spdxSchema = z.object({ spdxVersion: z.literal("SPDX-2.3"), dataLicense: z.literal("CC0-1.0"), SPDXID: z.literal("SPDXRef-DOCUMENT"), name: z.string(),
	documentNamespace: z.string(), creationInfo: z.object({ created: z.string(), creators: z.array(z.string()) }).passthrough(),
	packages: z.array(packageSchema), files: z.array(fileSchema), relationships: z.array(relationshipSchema),
}).passthrough();
const validateStandard = new Ajv({ strict: false, allErrors: true }).compile(spdxSchemaDocument);
export function validateSpdxDocument(value: unknown): void {
	if (!validateStandard(value)) throw new Error(`SPDX 2.3 schema validation failed: ${JSON.stringify(validateStandard.errors)}`);
}

/** SPDX arrays are unordered sets here; sort keys and entries for stable serialization. */
export function canonicalJson(value: unknown): string {
	function canonical(item: unknown): unknown {
		if (Array.isArray(item)) return item.map(canonical).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) === JSON.stringify(b) ? 0 : 1);
		if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1).map(([key, entry]) => [key, canonical(entry)]));
		return item;
	}
	return `${JSON.stringify(canonical(value), null, 2)}\n`;
}

export interface SbomContext {
	version: string; sourceCommit: string; sourceDateEpoch: number; target: Target; archive: Asset;
}
export function normalizeSpdx(raw: unknown, inventory: BuildInputs, context: SbomContext): Buffer {
	inventory = parseBuildInputs(inventory);
	versionSchema.parse(context.version); commitSchema.parse(context.sourceCommit); digestSchema.parse(context.archive.sha256);
	epochSchema.parse(context.sourceDateEpoch);
	if (!Object.hasOwn(TARGETS, context.target) || context.target !== inventory.target) throw new Error("SBOM target mismatch");
	const archiveName = artifactStem(context.version, context.target) + TARGETS[context.target].extension;
	if (context.archive.name !== archiveName || context.archive.url !== releaseUrl(context.version, archiveName)) throw new Error("SBOM archive metadata mismatch");
	const spdx = spdxSchema.parse(raw);
	const root = spdx.packages.find(pkg => pkg.SPDXID.startsWith("SPDXRef-DocumentRoot-"));
	if (!root || spdx.packages.filter(pkg => pkg.SPDXID.startsWith("SPDXRef-DocumentRoot-")).length !== 1) throw new Error("Scanner omitted the unique document root");
	const expected = new Set(inventory.packages.map(pkg => `${pkg.name}@${pkg.version}`));
	const scanned = spdx.packages.filter(pkg => pkg !== root);
	if (scanned.some(pkg => !expected.has(`${pkg.name}@${pkg.versionInfo}`)) || [...expected].some(key => !scanned.some(pkg => `${pkg.name}@${pkg.versionInfo}` === key))) throw new Error("Scanner package inventory does not match compiled inputs");
	const expectedFiles = new Map([[TARGETS[context.target].executable, inventory.binarySha256], ...inventory.packages.map(pkg => [pkg.manifestPath, pkg.manifestSha256] as [string, string])]);
	const removed = new Set<string>();
	spdx.files = spdx.files.filter(file => {
		const expectedHash = expectedFiles.get(file.fileName);
		if (!expectedHash) {
			// Syft includes directory pseudo-files with a zero SHA1; they are not file evidence.
			if ((file.fileName === "" || [...expectedFiles.keys()].some(path => path.startsWith(`${file.fileName}/`))) && file.checksums.length === 1 && file.checksums[0].algorithm === "SHA1" && file.checksums[0].checksumValue === "0".repeat(40)) { removed.add(file.SPDXID); return false; }
			throw new Error(`Unexpected scanner file: ${file.fileName}`);
		}
		if (!file.checksums.some(sum => sum.algorithm === "SHA256" && sum.checksumValue === expectedHash)) throw new Error(`Scanner file digest mismatch: ${file.fileName}`);
		if (file.fileName !== TARGETS[context.target].executable) file.comment = "Package metadata for a contributing compile input; not a loose file in the release archive.";
		return true;
	});
	if (spdx.files.length !== expectedFiles.size || new Set(spdx.files.map(file => file.fileName)).size !== expectedFiles.size) throw new Error("Scanner omitted or duplicated expected file evidence");
	spdx.relationships = spdx.relationships.filter(edge => !removed.has(edge.spdxElementId) && !removed.has(edge.relatedSpdxElement));
	root.name = "aerotui"; root.versionInfo = context.version; root.primaryPackagePurpose = "APPLICATION";
	root.downloadLocation = context.archive.url; root.checksums = [{ algorithm: "SHA256", checksumValue: context.archive.sha256 }];
	root.sourceInfo = `Compiled inputs at source commit ${context.sourceCommit}; executable SHA256 ${inventory.binarySha256}. Native runtime transitive inventory remains unreviewed.`;
	const added: z.infer<typeof packageSchema>[] = [{
		SPDXID: "SPDXRef-Runtime-Bun", name: "bun", versionInfo: inventory.bunVersion,
		downloadLocation: "NOASSERTION", filesAnalyzed: false, licenseConcluded: "NOASSERTION", licenseDeclared: "NOASSERTION",
		sourceInfo: "Bun compiler/runtime version from the bound compile receipt; transitive native components require separate inventory.",
	}];
	for (const library of inventory.nativeLibraries) added.push({
		SPDXID: `SPDXRef-Native-${library.target}`, name: `@opentui/${library.target}`, versionInfo: OPENTUI_VERSION,
		downloadLocation: "NOASSERTION", filesAnalyzed: false, licenseConcluded: "NOASSERTION", licenseDeclared: "NOASSERTION",
		checksums: [{ algorithm: "SHA256", checksumValue: library.sha256 }],
		sourceInfo: `Locally corrected embedded library; upstream ${SOURCE.url} SHA256 ${SOURCE.sha256}; patches ${PATCHES.map(patch => `${patch.file}:${patch.sha256}`).join(", ")}. Native transitive component inventory remains unreviewed.`,
	});
	for (const pkg of [...scanned, ...added]) {
		if (!spdx.relationships.some(edge => edge.spdxElementId === root.SPDXID && edge.relatedSpdxElement === pkg.SPDXID && edge.relationshipType === "CONTAINS")) spdx.relationships.push({ spdxElementId: root.SPDXID, relatedSpdxElement: pkg.SPDXID, relationshipType: "CONTAINS" });
	}
	spdx.packages.push(...added);
	spdx.name = `aerotui-${context.version}-${context.target}-compiled-inputs`;
	spdx.documentNamespace = `https://github.com/sebishogun/Aerotui/sbom/${context.sourceCommit}/${context.target}/${inventory.binarySha256}`;
	spdx.creationInfo.created = new Date(context.sourceDateEpoch * 1000).toISOString().replace(".000Z", "Z");
	spdx.creationInfo.creators.push("Tool: aerotui-release-sbom-v1");
	spdx.comment = "Scope: package identities from contributing Bun compile inputs, the executable, Bun runtime version and verified embedded OpenTUI libraries. This is not a reviewed transitive native-runtime SBOM. Package-manifest files are build-input evidence. Compiler external-import records require separate resolution review.";
	const ids = new Set([spdx.SPDXID, ...spdx.packages.map(pkg => pkg.SPDXID), ...spdx.files.map(file => file.SPDXID)]);
	if (ids.size !== 1 + spdx.packages.length + spdx.files.length || spdx.relationships.some(edge => !ids.has(edge.spdxElementId) || !ids.has(edge.relatedSpdxElement))) throw new Error("Duplicate or dangling SPDX identifier");
	validateSpdxDocument(spdx);
	return Buffer.from(canonicalJson(spdx));
}

export async function generateSbom(options: SbomContext & { sourceRoot: string; inventory: unknown; binary: Buffer; syftPath: string; diagnosticPath?: string; signal?: AbortSignal }): Promise<{ bytes: Buffer; raw: Buffer; provenance: Record<string, unknown> }> {
	options.signal?.throwIfAborted();
	if (process.platform !== SYFT.platform || process.arch !== SYFT.architecture) throw new Error("The pinned SBOM runner currently requires Linux x64; it can inventory any release target");
	const inventory = parseBuildInputs(options.inventory);
	await verifyBuildInputs(inventory, options.sourceRoot, options.binary, options.target);
	const tool = await readRegularFile(options.syftPath, SYFT.size, SYFT.size);
	if (sha256(tool) !== SYFT.sha256) throw new Error("Syft binary does not match the reviewed pin");
	const directory = await mkdtemp(join(tmpdir(), "aerotui-sbom-"));
	try {
		const input = join(directory, "input"), executable = join(directory, "syft");
		await mkdir(input); await writeFile(executable, tool, { mode: 0o700, flag: "wx" });
		await writeFile(join(directory, "syft.yaml"), SYFT_CONFIG, { mode: 0o600, flag: "wx" });
		await writeFile(join(input, TARGETS[options.target].executable), options.binary, { mode: 0o600, flag: "wx" });
		for (const pkg of inventory.packages) {
			const bytes = await readRegularFile(join(options.sourceRoot, pkg.manifestPath), 1024 * 1024);
			if (sha256(bytes) !== pkg.manifestSha256) throw new Error("Package metadata changed while staging SBOM");
			await mkdir(dirname(join(input, pkg.manifestPath)), { recursive: true });
			await writeFile(join(input, pkg.manifestPath), bytes, { mode: 0o600, flag: "wx" });
		}
		const env: NodeJS.ProcessEnv = { HOME: process.env.HOME, PATH: process.env.PATH };
		for (const [key, name] of [["TMPDIR", "tmp"], ["XDG_CONFIG_HOME", "config"], ["XDG_CACHE_HOME", "cache"]]) { await mkdir(join(directory, name)); env[key] = join(directory, name); }
		const run = async (args: string[], limit: number, timeout: number) => {
			const result = await runCommandTreeArgv({ args: [executable, "--config", join(directory, "syft.yaml"), ...args], cwd: directory, env, timeout, maxOutputBytes: limit, stdin: "ignore", killGraceMs: 150, signal: options.signal });
			if (!result.success) throw new Error(`Syft failed (exit ${result.code}, timeout ${result.timedOut}): ${result.stderr.slice(0, 1024)}`);
			return result.stdout;
		};
		const version = JSON.parse(await run(["version", "-o", "json"], 8192, 15000)) as { version?: string };
		if (version.version !== SYFT.version) throw new Error("Syft reported a different version");
		const raw = Buffer.from(await run(["scan", "dir:./input", "--source-name", `aerotui-${options.version}-${options.target}`, "--source-version", options.version, "--override-default-catalogers", "javascript-package-cataloger", "-o", "spdx-json"], 32 * 1024 * 1024, 120000));
		if (options.diagnosticPath) await writeFile(options.diagnosticPath, raw, { mode: 0o600, flag: "wx" });
		if (sha256(await readRegularFile(executable, SYFT.size, SYFT.size)) !== SYFT.sha256) throw new Error("Scanner changed during execution");
		const bytes = normalizeSpdx(JSON.parse(raw.toString("utf8")), inventory, options);
		if (bytes.includes(Buffer.from(directory))) throw new Error("SBOM contains a private scan path");
		return { bytes, raw, provenance: { tool: "syft", version: SYFT.version, sha256: SYFT.sha256,
			archiveUrl: SYFT.archiveUrl, archiveSha256: SYFT.archiveSha256, configSha256: sha256(Buffer.from(SYFT_CONFIG)),
			inputInventorySha256: sha256(Buffer.from(canonicalJson(inventory))), packageInstances: inventory.packages.length,
			scope: "compiled-inputs", nativeRuntimeClosure: "unreviewed", sbomSha256: sha256(bytes) } };
	} finally { await rm(directory, { recursive: true, force: true }); }
}
