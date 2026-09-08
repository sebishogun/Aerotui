/** Canonical release contract. Parsing validates claims, not their authenticity. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { RELEASE_TARGETS } from "../native-opentui-manifest";

export const TARGETS = {
	"bun-linux-x64": { platform: "linux", architecture: "x64", executable: "aerotui", extension: ".tar.gz" },
	"bun-linux-arm64": { platform: "linux", architecture: "arm64", executable: "aerotui", extension: ".tar.gz" },
	"bun-windows-x64": { platform: "win32", architecture: "x64", executable: "aerotui.exe", extension: ".zip" },
	"bun-darwin-x64": { platform: "darwin", architecture: "x64", executable: "aerotui", extension: ".tar.gz" },
	"bun-darwin-arm64": { platform: "darwin", architecture: "arm64", executable: "aerotui", extension: ".tar.gz" },
} as const satisfies Record<keyof typeof RELEASE_TARGETS, { platform: string; architecture: string; executable: string; extension: string }>;
export type Target = keyof typeof TARGETS;
export const targetNames = Object.keys(TARGETS) as Target[];
export const MAX_EXECUTABLE_BYTES = 512 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = MAX_EXECUTABLE_BYTES + 1024 * 1024;
export const versionSchema = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
export const commitSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
// Intersection of USTAR and ZIP DOS date ranges. ZIP represents seconds in pairs.
export const epochSchema = z.number().int().min(315532800).max(4354819198);
const targetSchema = z.enum(["bun-linux-x64", "bun-linux-arm64", "bun-windows-x64", "bun-darwin-x64", "bun-darwin-arm64"]);
const assetSchema = z.object({
	name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).max(150),
	size: z.number().int().positive().max(MAX_ARCHIVE_BYTES),
	sha256: digestSchema,
	url: z.string().url(),
}).strict();
export type Asset = z.infer<typeof assetSchema>;
const artifactSchema = z.object({
	target: targetSchema,
	version: versionSchema,
	sourceCommit: commitSchema,
	platform: z.enum(["linux", "win32", "darwin"]),
	architecture: z.enum(["x64", "arm64"]),
	archive: assetSchema,
	executable: z.object({ name: z.enum(["aerotui", "aerotui.exe"]), size: z.number().int().positive().max(MAX_EXECUTABLE_BYTES), sha256: digestSchema }).strict(),
	nativeVerification: z.object({
		platform: z.enum(["linux", "win32", "darwin"]), architecture: z.enum(["x64", "arm64"]),
		executableSha256: digestSchema, versionOutput: z.string().max(128),
	}).strict().nullable(),
	sbom: assetSchema.nullable(),
	buildInputs: assetSchema.nullable().default(null),
	provenance: assetSchema.nullable(),
	// Attaching a signature does not verify it. No signing verifier exists yet;
	// reject invented "verified" states instead of trusting a caller's boolean.
	signature: z.discriminatedUnion("status", [
		z.object({ status: z.literal("missing") }).strict(),
		z.object({ status: z.literal("unverified"), asset: assetSchema }).strict(),
	]),
	notarization: z.enum(["not-applicable", "missing", "unverified"]),
}).strict();
export type Artifact = z.infer<typeof artifactSchema>;
const manifestSchema = z.object({
	schemaVersion: z.literal(1), kind: z.enum(["candidate", "release"]),
	version: versionSchema, sourceCommit: commitSchema, sourceDateEpoch: epochSchema,
	artifacts: z.array(artifactSchema).min(1).max(5),
}).strict();
export type Manifest = z.infer<typeof manifestSchema>;

export function sha256(bytes: Uint8Array): string { return createHash("sha256").update(bytes).digest("hex"); }
export function artifactStem(version: string, target: Target): string { return `aerotui-${version}-${target.slice(4)}`; }
export function releaseUrl(version: string, name: string): string {
	return `https://github.com/sebishogun/Aerotui/releases/download/v${version}/${name}`;
}
export function assetFor(version: string, name: string, bytes: Uint8Array): Asset {
	return { name, size: bytes.byteLength, sha256: sha256(bytes), url: releaseUrl(version, name) };
}

export function artifactAssets(artifact: Artifact): Asset[] {
	return [artifact.archive, artifact.buildInputs, artifact.sbom, artifact.provenance,
		artifact.signature.status === "unverified" ? artifact.signature.asset : null].filter((asset): asset is Asset => asset !== null);
}

export function checksumFile(manifest: Manifest, manifestBytes: Buffer): Buffer {
	const assets = [...manifest.artifacts.flatMap(artifactAssets), { name: `${manifest.kind}-manifest.json`, sha256: sha256(manifestBytes) }];
	return Buffer.from(`${assets.sort((a, b) => a.name < b.name ? -1 : 1).map(asset => `${asset.sha256}  ${asset.name}`).join("\n")}\n`);
}

export function parseManifest(input: unknown, options: { requireRelease?: boolean; requireSigned?: boolean } = {}): Manifest {
	const manifest = manifestSchema.parse(input);
	const seen = new Set<Target>();
	for (const artifact of manifest.artifacts) {
		if (seen.has(artifact.target)) throw new Error(`Duplicate target: ${artifact.target}`);
		seen.add(artifact.target);
		const target = TARGETS[artifact.target];
		if (artifact.version !== manifest.version || artifact.sourceCommit !== manifest.sourceCommit) throw new Error("Artifact version/source mismatch");
		if (artifact.platform !== target.platform || artifact.architecture !== target.architecture || artifact.executable.name !== target.executable) throw new Error("Artifact target mismatch");
		const stem = artifactStem(manifest.version, artifact.target);
		for (const [asset, name] of [
			[artifact.archive, stem + target.extension], [artifact.sbom, `${stem}.spdx.json`],
			[artifact.buildInputs, `${stem}.build-inputs.json`],
			[artifact.provenance, `${stem}.provenance.json`],
			[artifact.signature.status === "unverified" ? artifact.signature.asset : null, `${stem}${target.extension}.sig`],
		] as const) {
			if (asset && (asset.name !== name || asset.url !== releaseUrl(manifest.version, name))) throw new Error("Asset name or immutable versioned URL mismatch");
		}
		const verification = artifact.nativeVerification;
		if ((!!artifact.sbom !== !!artifact.buildInputs) || (artifact.sbom && !artifact.provenance)) throw new Error("SPDX evidence requires bound build inputs and provenance together");
		if (verification && (verification.platform !== target.platform || verification.architecture !== target.architecture || verification.executableSha256 !== artifact.executable.sha256 || verification.versionOutput !== `AeroTUI v${manifest.version}`)) throw new Error("Native verification target, executable or version mismatch");
		if ((target.platform === "darwin") === (artifact.notarization === "not-applicable")) throw new Error("Notarization target mismatch");
		if (manifest.kind === "release" && (!verification || !artifact.sbom || !artifact.provenance)) throw new Error("Full release requires native verification, SBOM and provenance for every target");
	}
	if (manifest.kind === "release" && seen.size !== targetNames.length) throw new Error("Full release requires all five targets");
	if (options.requireRelease && manifest.kind !== "release") throw new Error("A candidate is not a full release manifest");
	if (options.requireSigned) {
		const blockers = releaseBlockers(manifest);
		if (blockers.length) throw new Error(`Release blocked: ${blockers.join("; ")}`);
	}
	return manifest;
}

export function releaseBlockers(manifest: Manifest): string[] {
	const blockers: string[] = [];
	for (const target of targetNames) {
		const row = manifest.artifacts.find(artifact => artifact.target === target);
		if (!row) { blockers.push(`${target}: artifact is missing`); continue; }
		if (!row.nativeVerification) blockers.push(`${target}: native execution is missing`);
		if (!row.sbom) blockers.push(`${target}: SPDX SBOM is missing`);
		if (!row.buildInputs) blockers.push(`${target}: compiled input inventory is missing`);
		// Current SPDX generation explicitly leaves transitive native coverage
		// unreviewed. Attaching the new report must not clear that release gate.
		if (row.sbom) blockers.push(`${target}: native runtime dependency review is missing`);
		if (!row.provenance) blockers.push(`${target}: provenance is missing`);
		blockers.push(`${target}: detached signature is ${row.signature.status}`);
		if (row.notarization !== "not-applicable") blockers.push(`${target}: notarization is ${row.notarization}`);
	}
	return blockers;
}

/** Header identity is a preflight, never a substitute for native execution. */
export function inspectBinary(bytes: Buffer, target: Target): void {
	const { platform, architecture } = TARGETS[target];
	let matches = false;
	if (bytes.length >= 64 && platform === "linux") {
		matches = bytes.subarray(0, 7).equals(Buffer.from([0x7f, 69, 76, 70, 2, 1, 1])) &&
			[2, 3].includes(bytes.readUInt16LE(16)) && bytes.readUInt16LE(18) === (architecture === "x64" ? 62 : 183);
	} else if (bytes.length >= 64 && platform === "win32" && bytes.toString("ascii", 0, 2) === "MZ") {
		const offset = bytes.readUInt32LE(60);
		matches = offset >= 64 && offset <= bytes.length - 26 && bytes.toString("ascii", offset, offset + 4) === "PE\0\0" && bytes.readUInt16LE(offset + 4) === 0x8664 && bytes.readUInt16LE(offset + 24) === 0x20b;
	} else if (bytes.length >= 32 && platform === "darwin") {
		matches = bytes.readUInt32LE(0) === 0xfeedfacf && bytes.readUInt32LE(4) === (architecture === "x64" ? 0x1000007 : 0x100000c) && bytes.readUInt32LE(12) === 2;
	}
	if (!matches) throw new Error(`Executable header does not match target ${target}`);
}
