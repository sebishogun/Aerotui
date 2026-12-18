import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TARGETS } from "../../../scripts/release/manifest";
import { RELEASE_TARGETS } from "../../../scripts/native-opentui-manifest";

const root = process.cwd();
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
	version: string;
};
const releaseHelper = readFileSync(join(root, "scripts", "release-auto.ts"), "utf8");
const releaseWorkflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
const fullReleaseWorkflow = readFileSync(join(root, ".github", "workflows", "release-full.yml"), "utf8");

function workflowDispatchInputs(source: string): string[] {
	const lines = source.split("\n");
	const dispatch = lines.findIndex((line) => /^\s{2}workflow_dispatch:\s*$/.test(line));
	const inputs = lines.findIndex((line, index) => index > dispatch && /^\s{4}inputs:\s*$/.test(line));
	if (dispatch < 0 || inputs < 0) return [];
	const names: string[] = [];
	for (let index = inputs + 1; index < lines.length; index++) {
		const line = lines[index];
		if (line.trim() && !/^\s{6,}/.test(line)) break;
		const match = line.match(/^\s{6}([a-zA-Z0-9_-]+):\s*$/);
		if (match) names.push(match[1]);
	}
	return names;
}

describe("release integrity contract", () => {
	test("archive and native build targets cannot drift apart", () => {
		expect(Object.keys(TARGETS).sort()).toEqual(Object.keys(RELEASE_TARGETS).sort());
	});

	test("source metadata uses a releasable semantic version", () => {
		expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+$/);
	});

	test("release dispatch plumbing uses exactly the declared workflow inputs", () => {
		expect(workflowDispatchInputs(releaseWorkflow)).toEqual(["release_name", "release_notes"]);
		for (const source of [releaseHelper, fullReleaseWorkflow]) {
			expect(source).not.toContain("include_macos");
			expect(source).not.toContain("includeMac");
		}
		expect(releaseHelper).toContain("release_name");
		expect(releaseHelper).toContain("release_notes");
	});

	test("release workflow verifies package and binary versions before upload", () => {
		const packageCheck = releaseWorkflow.indexOf("Verify tag and package version");
		const binaryCheck = releaseWorkflow.indexOf("Verify binary version");
		const upload = releaseWorkflow.indexOf("softprops/action-gh-release");
		expect(packageCheck).toBeGreaterThan(-1);
		expect(binaryCheck).toBeGreaterThan(packageCheck);
		expect(upload).toBeGreaterThan(binaryCheck);
		expect(releaseWorkflow).toContain("package.json");
		expect(releaseWorkflow).toContain("GITHUB_REF_NAME");
		expect(releaseWorkflow).toContain("--version");
	});

	test("release upload is gated by five-target native verification, SPDX SBOMs, and independent Linux frozen builds", () => {
		const verification = releaseWorkflow.indexOf("Verify independent frozen builds");
		expect(verification).toBeGreaterThan(releaseWorkflow.indexOf("Verify native compiled TUI"));
		expect(verification).toBeLessThan(releaseWorkflow.indexOf("softprops/action-gh-release"));
		const linuxX64Repro = releaseWorkflow.slice(verification, releaseWorkflow.indexOf("Verify native Linux x64 installers"));
		expect(linuxX64Repro).toContain("--target bun-linux-x64");
		expect(linuxX64Repro).toContain('--revision "$GITHUB_SHA"');
		expect(linuxX64Repro).toContain('--candidate-dir "$GITHUB_WORKSPACE/dist"');
		expect(linuxX64Repro).toContain('--candidate-cache "${AEROTUI_NATIVE_CACHE:-$GITHUB_WORKSPACE/node_modules/.cache/aerotui-native}"');
		const linuxArm64Repro = releaseWorkflow.slice(
			releaseWorkflow.indexOf("Verify independent frozen builds (Linux arm64)"),
			releaseWorkflow.indexOf("Verify native Linux arm64 installers"),
		);
		expect(linuxArm64Repro).toContain("--target bun-linux-arm64");
		// All five targets build, generate SPDX 2.3 SBOMs, and smoke-test natively on matching runners
		for (const runner of ["ubuntu-latest", "ubuntu-24.04-arm", "macos-latest", "macos-15-intel", "windows-latest"]) {
			expect(releaseWorkflow).toContain(`runs-on: ${runner}`);
		}
		expect(releaseWorkflow).toContain("Verify native Linux arm64 binary");
		expect(releaseWorkflow).toContain("Verify native macOS arm64 binary and installer");
		expect(releaseWorkflow).toContain("Verify native macOS x64 binary and installer");
		expect(releaseWorkflow).toContain("Verify native Windows binary and installer");
		for (const target of ["bun-linux-x64", "bun-linux-arm64", "bun-windows-x64", "bun-darwin-x64", "bun-darwin-arm64"]) {
			expect(releaseWorkflow).toContain(`--targets ${target}`);
		}
		expect(releaseWorkflow).toContain("bun run release:build --");
		expect(releaseWorkflow).toContain("bun run release:verify --");
		expect(releaseWorkflow).toContain("assemble-release-manifest.ts --assemble");
		expect(releaseWorkflow).toContain("release-manifest.json");
		expect(releaseWorkflow).toContain(".spdx.json");
		expect(releaseWorkflow).toContain(".build-inputs.json");
		expect(releaseWorkflow).toContain(".provenance.json");
	});

	test("auto-tag paths commit the selected package version before tagging", () => {
		for (const source of [releaseHelper, fullReleaseWorkflow]) {
			const versionUpdate = source.indexOf("package.json");
			const commit = source.indexOf("git commit");
			const tag = source.indexOf("git tag -a");
			expect(versionUpdate).toBeGreaterThan(-1);
			expect(commit).toBeGreaterThan(versionUpdate);
			expect(tag).toBeGreaterThan(commit);
		}
	});

	test("native installers and target checksums are verified before upload", () => {
		const installerStep = releaseWorkflow.indexOf("Verify native Linux x64 installers");
		const checksumStep = releaseWorkflow.indexOf("Prepare and verify checksums");
		const upload = releaseWorkflow.indexOf("softprops/action-gh-release");
		expect(installerStep).toBeGreaterThan(releaseWorkflow.indexOf("Verify independent frozen builds"));
		expect(checksumStep).toBeGreaterThan(installerStep);
		expect(checksumStep).toBeLessThan(upload);
		const installerText = releaseWorkflow.slice(installerStep, checksumStep);
		expect(installerText).toContain("test-native-installer.py");
		expect(installerText).toContain("smoke-native-installer.sh");
		expect(installerText).toContain("smoke-archive-installer.sh");
		expect(installerText).toContain("smoke-windows-installer.ps1");
		const checksumText = releaseWorkflow.slice(checksumStep, upload);
		for (const asset of [
			"aerotui-linux-x64",
			"aerotui-linux-arm64",
			"aerotui-windows-x64.exe",
			"aerotui-darwin-x64",
			"aerotui-darwin-arm64",
			"install-native-linux.sh",
			"install.sh",
			"install.ps1",
			"release-manifest.json",
		]) {
			expect(checksumText).toContain(asset);
		}
		expect(checksumText).toContain("sha256sum --check --strict SHA256SUMS");
	});
});
