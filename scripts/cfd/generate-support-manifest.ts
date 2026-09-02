import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { listQualificationArtifacts } from "../../src/integrations/cfd/qualification/evaluate";
import {
	generateSupportManifest,
	serializeSupportManifest,
	type QualificationEvidenceCandidate,
} from "../../src/integrations/cfd/qualification/manifest";
import { qualificationEvidenceSchema } from "../../src/integrations/cfd/qualification/schema";

const repositoryRoot = resolve(import.meta.dir, "../..");
const evidenceRoot = join(repositoryRoot, "src", "integrations", "cfd", "qualification", "evidence");
const manifestPath = join(
	repositoryRoot,
	"src",
	"integrations",
	"cfd",
	"qualification",
	"support-manifest.json",
);
const initialGeneratedAt = "2026-09-02T00:00:00.000Z";

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

async function collectEvidenceFiles(directory: string, output: string[]): Promise<void> {
	let entries;
	try {
		entries = await readdir(directory, { withFileTypes: true });
	} catch (cause) {
		if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
		throw cause;
	}
	entries.sort((left, right) => compareText(left.name, right.name));
	for (const entry of entries) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) await collectEvidenceFiles(path, output);
		else if (entry.isFile() && entry.name === "evidence.json") output.push(path);
	}
}

function containedPath(root: string, candidate: string): boolean {
	const path = relative(root, candidate);
	return path === "" || (path !== ".." && !path.startsWith(`..${sep}`));
}

async function loadCandidate(path: string): Promise<{
	candidate: QualificationEvidenceCandidate;
	reviewedAt?: string;
}> {
	const bytes = await readFile(path);
	const evidence = qualificationEvidenceSchema.parse(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
	);
	const artifactDigests: Record<string, string> = Object.create(null);
	const canonicalRoot = await realpath(repositoryRoot);
	for (const artifact of listQualificationArtifacts(evidence)) {
		const artifactPath = resolve(repositoryRoot, artifact.path);
		if (!containedPath(repositoryRoot, artifactPath)) {
			throw new Error(`Evidence artifact escapes the repository: ${artifact.path}`);
		}
		try {
			const canonicalArtifactPath = await realpath(artifactPath);
			if (!containedPath(canonicalRoot, canonicalArtifactPath)) {
				throw new Error(`Evidence artifact resolves outside the repository: ${artifact.path}`);
			}
			artifactDigests[artifact.path] = createHash("sha256")
				.update(await readFile(canonicalArtifactPath))
				.digest("hex");
		} catch (cause) {
			if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
		}
	}
	return {
		candidate: {
			path: relative(repositoryRoot, path).split(sep).join("/"),
			bytes,
			artifactDigests,
		},
		reviewedAt: evidence.review?.reviewedAt,
	};
}

async function buildManifestText(): Promise<string> {
	const files: string[] = [];
	await collectEvidenceFiles(evidenceRoot, files);
	const candidates: QualificationEvidenceCandidate[] = [];
	let generatedAt = initialGeneratedAt;
	for (const file of files) {
		const loaded = await loadCandidate(file);
		candidates.push(loaded.candidate);
		if (loaded.reviewedAt && loaded.reviewedAt > generatedAt) generatedAt = loaded.reviewedAt;
	}
	return serializeSupportManifest(
		generateSupportManifest(candidates, { now: new Date(), generatedAt }),
	);
}

async function writeAtomic(path: string, contents: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const temporaryPath = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporaryPath, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temporaryPath, path);
	} catch (cause) {
		await rm(temporaryPath, { force: true });
		throw cause;
	}
}

const arguments_ = process.argv.slice(2);
if (arguments_.some((argument) => argument !== "--check")) {
	throw new Error(`Unknown arguments: ${arguments_.join(" ")}`);
}
const expected = await buildManifestText();
if (arguments_.includes("--check")) {
	const current = await readFile(manifestPath, "utf8");
	if (current !== expected) {
		console.error("support-manifest.json is stale; run bun run support:generate");
		process.exit(1);
	}
	console.log("support-manifest.json is current");
} else {
	await writeAtomic(manifestPath, expected);
	console.log(`wrote ${relative(repositoryRoot, manifestPath)}`);
}
