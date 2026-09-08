import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, mkdir, symlink, writeFile } from "node:fs/promises";
import Ajv from "ajv";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPackageDefinitions, writePackageDefinitions, NFPM_PIN } from "../../../scripts/release/render-packages";
import { parseManifest, type Manifest, sha256 } from "../../../scripts/release/manifest";
import { createArchive } from "../../../scripts/release/archives";
import { stagePackagePayload } from "../../../scripts/release/build-packages";

const fixture = await readFile(join(import.meta.dir, "../fixtures/release/release-manifest.json"), "utf8");
const manifest = (): Manifest => parseManifest(JSON.parse(fixture));

describe("package channel definitions", () => {
	test("the system-package smoke refuses execution without explicit container selection", () => {
		const run = Bun.spawnSync(["bash", join(import.meta.dir, "../../../scripts/ci/smoke-system-package.sh")], {
			env: { ...process.env, AEROTUI_PACKAGE_ACCEPTANCE: "" }, stdout: "pipe", stderr: "pipe",
		});
		expect(run.exitCode).toBe(1);
		expect(new TextDecoder().decode(run.stderr)).toContain("Run only in the disposable package acceptance container");
	});

	test("renders every channel from the same complete manifest", async () => {
		const input = manifest();
		const files = await renderPackageDefinitions(input);
		expect(Object.keys(files).sort()).toEqual([
			"LICENSE", "README.md", "aur/LICENSE", "aur/PKGBUILD", "homebrew/aerotui.rb",
			"nfpm/linux-arm64.yaml", "nfpm/linux-x64.yaml", "package-inputs.json", "release-manifest.json",
			"scoop/aerotui.json", "winget/AeroTUI.AeroTUI.installer.yaml",
			"winget/AeroTUI.AeroTUI.locale.en-US.yaml", "winget/AeroTUI.AeroTUI.yaml",
		].sort());
		for (const row of input.artifacts) {
			const destinations = row.platform === "win32"
				? ["scoop/aerotui.json", "winget/AeroTUI.AeroTUI.installer.yaml"]
				: row.platform === "darwin" ? ["homebrew/aerotui.rb"]
					: ["homebrew/aerotui.rb", "aur/PKGBUILD", `nfpm/${row.target.slice(4)}.yaml`];
			for (const name of destinations) {
				expect(files[name]).toContain(input.version);
				expect(files[name]).toContain(row.archive.url);
				expect(files[name]).toContain(row.archive.sha256);
			}
		}
		const receipt = JSON.parse(files["package-inputs.json"]);
		expect(receipt.manifestSha256).toBe(sha256(Buffer.from(files["release-manifest.json"])));
		expect(receipt.publicationReady).toBe(false);
		expect(receipt.nfpm).toEqual(NFPM_PIN);
		expect(NFPM_PIN.archive.sha256).toMatch(/^[a-f0-9]{64}$/);
	});

	test("each Windows definition exposes the same portable command", async () => {
		const files = await renderPackageDefinitions(manifest());
		const scoop = JSON.parse(files["scoop/aerotui.json"]);
		expect(scoop.bin).toBe("aerotui.exe");
		expect(Object.keys(scoop.architecture)).toEqual(["64bit"]);
		expect(scoop.architecture["64bit"].hash).toBe(manifest().artifacts[2].archive.sha256);
		expect(files["winget/AeroTUI.AeroTUI.installer.yaml"]).toContain("NestedInstallerType: portable");
		expect(files["winget/AeroTUI.AeroTUI.installer.yaml"]).toContain("PortableCommandAlias: aerotui");
	});

	test("Windows definitions validate against pinned official schemas", async () => {
		const files = await renderPackageDefinitions(manifest());
		const schemas = join(import.meta.dir, "../../../scripts/release/package-schemas");
		const sources = JSON.parse(await readFile(join(schemas, "sources.json"), "utf8")) as Array<{ file: string; sha256: string; source: string }>;
		for (const source of sources) {
			expect(sha256(await readFile(join(schemas, source.file)))).toBe(source.sha256);
			expect(source.source).toMatch(/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\//);
		}
		const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
		for (const [schema, file] of [
			["winget-installer.json", "winget/AeroTUI.AeroTUI.installer.yaml"],
			["winget-version.json", "winget/AeroTUI.AeroTUI.yaml"],
			["winget-defaultLocale.json", "winget/AeroTUI.AeroTUI.locale.en-US.yaml"],
			["scoop.json", "scoop/aerotui.json"],
		]) {
			const validate = ajv.compile(JSON.parse(await readFile(join(schemas, schema), "utf8")));
			const input = file.endsWith(".yaml") ? Bun.YAML.parse(files[file]) : JSON.parse(files[file]);
			expect(validate(input), JSON.stringify(validate.errors)).toBe(true);
			if (file.includes("installer")) {
				const invalid = structuredClone(input) as { Installers: Array<{ Architecture: string }> };
				invalid.Installers[0].Architecture = "made-up";
				expect(validate(invalid)).toBe(false);
			}
		}
	});

	test("Linux binary packages preserve executable bytes and include the project license", async () => {
		const files = await renderPackageDefinitions(manifest());
		expect(files["aur/PKGBUILD"]).toContain("'!strip'");
		expect(files["aur/PKGBUILD"]).toContain("'!debug'");
		expect(files["aur/PKGBUILD"]).toContain(sha256(Buffer.from(files["aur/LICENSE"])));
		for (const target of ["linux-x64", "linux-arm64"]) {
			const config = files[`nfpm/${target}.yaml`];
			expect(config).toContain(`/usr/bin/aerotui`);
			expect(config).toContain(`payloads/bun-${target}/aerotui`);
			expect(config).toContain("/usr/share/doc/aerotui/copyright");
			expect(config).toContain("mode: 0755");
			const parsed = Bun.YAML.parse(config) as { contents: Array<{ dst: string; type?: string }> };
			expect(parsed.contents.filter(item => item.type === "dir").map(item => item.dst)).toEqual(["/usr/share/doc/aerotui"]);
		}
	});

	test("package staging rejects changed archives and payloads before creating files", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-package-staging-"));
		try {
			const input = manifest(); input.kind = "candidate"; input.artifacts = [input.artifacts[0]];
			const row = input.artifacts[0];
			const executable = Buffer.alloc(100);
			executable.set([0x7f, 69, 76, 70, 2, 1, 1]); executable.writeUInt16LE(2, 16); executable.writeUInt16LE(62, 18);
			const archive = createArchive(executable, row.target, input.sourceDateEpoch);
			row.archive.size = archive.length; row.archive.sha256 = sha256(archive);
			row.executable.size = executable.length; row.executable.sha256 = sha256(executable);
			row.nativeVerification = null; row.sbom = null; row.buildInputs = null; row.provenance = null;
			const archivePath = join(root, row.archive.name); await writeFile(archivePath, archive);
			await stagePackagePayload(input, row.target, root, join(root, "valid"));
			expect(await readFile(join(root, "valid/aerotui"))).toEqual(executable);
			row.executable.sha256 = "0".repeat(64);
			await expect(stagePackagePayload(input, row.target, root, join(root, "bad-payload"))).rejects.toThrow("SHA-256");
			row.executable.sha256 = sha256(executable);
			const corrupt = Buffer.from(archive); corrupt[0] ^= 1; await writeFile(archivePath, corrupt);
			await expect(stagePackagePayload(input, row.target, root, join(root, "bad-archive"))).rejects.toThrow("SHA-256");
			await rm(archivePath); await writeFile(join(root, "linked-archive"), archive); await symlink(join(root, "linked-archive"), archivePath);
			await expect(stagePackagePayload(input, row.target, root, join(root, "bad-link"))).rejects.toThrow("symlink");
		} finally { await rm(root, { recursive: true, force: true }); }
	});

	test("does not add mutable downloads, source builds, solver dependencies or self-update hooks", async () => {
		const files = await renderPackageDefinitions(manifest());
		for (const [name, content] of Object.entries(files)) {
			if (name === "README.md" || name === "package-inputs.json") continue;
			expect(content).not.toMatch(/releases\/latest|refs\/heads|refs\/tags|\b(?:bun|npm) (?:install|run)|git clone/);
			expect(content).not.toMatch(/\b(?:openfoam|su2|xfoil|neuralfoil|openvsp|ollama)\b/i);
			expect(content).not.toMatch(/pre_install|post_install|postinstall|autoupdate|Invoke-Expression/);
			expect(content).not.toContain("{{");
		}
	});

	test("rejects incomplete, mutable, mismatched and injection-shaped metadata", async () => {
		const mutations: Array<(input: Manifest) => void> = [
			input => { input.kind = "candidate"; },
			input => { input.artifacts.pop(); },
			input => { input.artifacts[0].archive.url = "https://example.com/latest.tar.gz"; },
			input => { input.artifacts[0].archive.sha256 = "bad"; },
			input => { input.artifacts[0].architecture = "arm64"; },
			input => { input.version = "0.7.2'; touch /tmp/escape"; },
			input => { input.artifacts[1] = input.artifacts[0]; },
		];
		for (const mutate of mutations) {
			const input = manifest(); mutate(input);
			await expect(renderPackageDefinitions(input)).rejects.toThrow();
		}
	});

	test("deterministic output does not depend on manifest target ordering", async () => {
		const input = manifest();
		const first = await renderPackageDefinitions(input);
		input.artifacts.reverse();
		expect(await renderPackageDefinitions(input)).toEqual(first);
	});

	test("writes only a new private output tree and preserves existing destinations", async () => {
		const root = await mkdtemp(join(tmpdir(), "aerotui-package-definitions-"));
		try {
			const output = join(root, "student packages");
			await writePackageDefinitions(manifest(), output);
			const first = await readFile(join(output, "scoop/aerotui.json"), "utf8");
			await expect(writePackageDefinitions(manifest(), output)).rejects.toThrow();
			expect(await readFile(join(output, "scoop/aerotui.json"), "utf8")).toBe(first);
			const foreign = join(root, "foreign"); await mkdir(foreign);
			const link = join(root, "linked"); await symlink(foreign, link);
			await expect(writePackageDefinitions(manifest(), join(link, "output"))).rejects.toThrow();
		} finally { await rm(root, { recursive: true, force: true }); }
	});
});
