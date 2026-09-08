/** Render channel inputs only. Rendering does not authenticate or publish assets. */
import { lstat, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readRegularFile } from "./files";
import { parseManifest, releaseBlockers, sha256, targetNames, type Target } from "./manifest";

const root = resolve(import.meta.dir, "../..");
export const NFPM_PIN = {
	version: "2.47.0", platform: "linux", architecture: "x64",
	archive: {
		url: "https://github.com/goreleaser/nfpm/releases/download/v2.47.0/nfpm_2.47.0_Linux_x86_64.tar.gz",
		size: 6612023, sha256: "0660ca602b2d2d2ae4781a06c692b3eeb9d437ffea05b831d76e41f4a3188783",
	},
	executable: { name: "nfpm", size: 16572578, sha256: "17133a2467ffb7cec851c2d7bae0c6098d09d7ed7d3d101a9605f6a473323936" },
} as const;

const templates = [
	"homebrew/aerotui.rb", "winget/AeroTUI.AeroTUI.yaml",
	"winget/AeroTUI.AeroTUI.installer.yaml", "winget/AeroTUI.AeroTUI.locale.en-US.yaml",
	"scoop/aerotui.json", "aur/PKGBUILD",
] as const;

async function template(name: string, values: Record<string, string>): Promise<string> {
	const source = (await readRegularFile(join(root, "packaging", `${name}.tmpl`), 65536)).toString("utf8");
	const result = source.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_placeholder, key: string) => {
		if (!Object.hasOwn(values, key)) throw new Error(`Unknown package template field: ${key}`);
		return values[key];
	});
	if (result.includes("{{") || result.includes("}}")) throw new Error("Unresolved package template field");
	return result;
}

export async function projectLicense(): Promise<string> {
	return (await readRegularFile(join(root, "LICENSE"), 65536)).toString("utf8");
}

/** Also used for a host-only local package candidate; never implies release acceptance. */
export async function renderNfpmDefinition(input: unknown, target: Target): Promise<string> {
	const manifest = parseManifest(input);
	const artifact = manifest.artifacts.find(row => row.target === target);
	if (!artifact || artifact.platform !== "linux") throw new Error("nFPM requires a selected Linux artifact");
	return template("nfpm.yaml", {
		VERSION: manifest.version, TARGET: target, NFPM_ARCH: artifact.architecture === "x64" ? "amd64" : "arm64",
		MTIME: new Date(manifest.sourceDateEpoch * 1000).toISOString().replace(".000Z", "Z"),
		ARCHIVE_URL: artifact.archive.url, ARCHIVE_SHA256: artifact.archive.sha256,
		EXECUTABLE_SHA256: artifact.executable.sha256,
	});
}

export async function renderPackageDefinitions(input: unknown): Promise<Record<string, string>> {
	const manifest = parseManifest(input, { requireRelease: true });
	manifest.artifacts.sort((a, b) => targetNames.indexOf(a.target) - targetNames.indexOf(b.target));
	const license = await projectLicense();
	const values: Record<string, string> = {
		VERSION: manifest.version, SOURCE_COMMIT: manifest.sourceCommit, LICENSE_SHA256: sha256(Buffer.from(license)),
	};
	for (const row of manifest.artifacts) {
		const key = row.target.slice(4).replaceAll("-", "_").toUpperCase();
		values[`${key}_URL`] = row.archive.url;
		values[`${key}_SHA256`] = row.archive.sha256;
		values[`${key}_EXECUTABLE_SHA256`] = row.executable.sha256;
	}
	const files: Record<string, string> = { LICENSE: license, "aur/LICENSE": license };
	for (const name of templates) files[name] = await template(name, values);
	for (const target of ["bun-linux-x64", "bun-linux-arm64"] as const) {
		files[`nfpm/${target.slice(4)}.yaml`] = await renderNfpmDefinition(manifest, target);
	}
	files["release-manifest.json"] = `${JSON.stringify(manifest, null, 2)}\n`;
	files["package-inputs.json"] = `${JSON.stringify({
		schemaVersion: 1, version: manifest.version, sourceCommit: manifest.sourceCommit,
		manifestSha256: sha256(Buffer.from(files["release-manifest.json"])), licenseSha256: values.LICENSE_SHA256,
		nfpm: NFPM_PIN, validation: "manifest-schema-only", publicationReady: false,
		blockers: ["Immutable assets, native package acceptance and publisher authorization have not been verified by the renderer", ...releaseBlockers(manifest)],
		artifacts: manifest.artifacts.map(row => ({ target: row.target, archive: row.archive, executable: row.executable })),
	}, null, 2)}\n`;
	files["README.md"] = `# Generated AeroTUI ${manifest.version} package inputs

These channel definitions are generated from release-manifest.json. They are
review inputs, not publication or native acceptance evidence. The renderer
does not download or authenticate the assets. package-inputs.json records the
manifest/license digests, archive/executable pins, nFPM pin and remaining gates.

Homebrew uses a project tap; this binary formula is not a Homebrew core submission.
WinGet uses its version, installer and default-locale manifests together. Scoop
uses the 64-bit portable executable. AUR requires PKGBUILD and its generated
LICENSE file together. Each feed owns installation, upgrades and removal.
Optional analysis engines are configured inside AeroTUI separately.

DEB/RPM inputs use nFPM ${NFPM_PIN.version}. Use the repository packages:build
command with a reviewed local manifest, its assets and the checksum-pinned nFPM
executable. It verifies artifact evidence and stages exact executable bytes before
packaging. Running nFPM directly on arbitrary payloads bypasses that verification.
Linux runtime dependency declarations currently cover the observed executable
glibc imports; complete embedded/transitive native review remains a release gate.

Do not publish these files until immutable public assets, native channel tests,
signing/notarization, license/dependency review and publisher authorization pass.
`;
	return files;
}

/** Reject linked parents, create only a new output tree, never replace user data. */
export async function createOutputDirectory(output: string): Promise<void> {
	const destination = resolve(output);
	for (let parent = dirname(destination); ; parent = dirname(parent)) {
		const stat = await lstat(parent);
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Output parents must be real directories");
		if (parent === dirname(parent)) break;
	}
	await mkdir(destination, { mode: 0o700 });
}

export async function writePackageDefinitions(input: unknown, output: string): Promise<{ output: string; files: number; publicationReady: false }> {
	const files = await renderPackageDefinitions(input);
	const destination = resolve(output);
	await createOutputDirectory(destination);
	try {
		for (const [name, content] of Object.entries(files)) {
			const path = join(destination, name);
			await mkdir(dirname(path), { recursive: true, mode: 0o700 });
			await writeFile(path, content, { flag: "wx", mode: 0o644 });
		}
		return { output: destination, files: Object.keys(files).length, publicationReady: false };
	} catch (error) { await rm(destination, { recursive: true, force: true }); throw error; }
}

if (import.meta.main) {
	try {
		const args = Bun.argv.slice(2); if (args[0] === "--") args.shift();
		const { values } = parseArgs({ args, options: { manifest: { type: "string" }, output: { type: "string" } }, strict: true });
		if (!values.manifest || !values.output) throw new Error("Usage: packages:render --manifest PATH --output NEW_DIRECTORY");
		const manifest: unknown = JSON.parse((await readRegularFile(resolve(values.manifest), 1024 * 1024)).toString("utf8"));
		console.log(JSON.stringify(await writePackageDefinitions(manifest, values.output), null, 2));
	} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
