import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const script = readFileSync(join(process.cwd(), "scripts", "install.sh"), "utf8");
const windowsInstaller = readFileSync(join(process.cwd(), "scripts", "install.ps1"), "utf8");
const windowsInstallerTemplate = readFileSync(
	join(process.cwd(), "scripts", "release", "windows-installer", "install.ps1.tmpl"),
	"utf8",
);
const windowsInstallerSmoke = readFileSync(
	join(process.cwd(), "scripts", "ci", "smoke-windows-installer.ps1"),
	"utf8",
);

describe("install.sh safety contract", () => {
	test("does not suppress native package-manager confirmation", () => {
		expect(script).not.toMatch(/(?:^|\s)(?:-y|--noconfirm)(?=\s|$)/m);
	});

	test("does not pipe downloaded scripts into a shell", () => {
		expect(script).not.toMatch(/curl[^\n]*\|\s*(?:bash|sh)\b/);
	});

	test("does not fall back to unverified source archives", () => {
		expect(script).not.toContain("install_xfoil_from_source");
		expect(script).not.toContain("install_openvsp_from_source");
		expect(script).not.toContain("xfoil6.99.tgz");
		expect(script).not.toContain("OpenVSP/archive/refs/tags");
	});

	test("installs a release without a source runtime or optional solver bootstrap", () => {
		expect(script).not.toMatch(/\b(?:bun|npm|apt|yay|paru) (?:install|add|run|-S)\b/);
		expect(script).toContain("Optional engines: open AeroTUI and use Setup");
		expect(script).toContain("release-manifest.json");
		expect(script).toContain("--proto-redir '=https'");
	});

	test("verifies the archive before reading members, then the executable before execution", () => {
		const staging = script.slice(script.indexOf('remote=true'));
		expect(staging.indexOf('$(hash "$stage/archive.tar.gz")')).toBeLessThan(staging.indexOf('unpack_archive "$executable_size"'));
		expect(staging.indexOf('$(hash "$stage/candidate/aerotui")')).toBeLessThan(staging.indexOf('chmod -- 700'));
		expect(script).not.toContain('chmod 700 --');
		expect(script).not.toMatch(/\beval\s|\btar\s+[^\n]*-x/);
		expect(script).toContain('mv -Tf -- "$stage/next" "$runtime/current"');
		expect(script).toContain('trap cleanup EXIT');
	});
});

describe("install.ps1 safety contract", () => {
	test("Assert-DestinationPath requires a real non-reparse directory instead of inverted FileInfo checks", () => {
		for (const source of [windowsInstaller, windowsInstallerTemplate]) {
			expect(source).not.toContain("-not $item -isnot [IO.FileInfo]");
			expect(source).toContain(
				"if (($item -isnot [IO.DirectoryInfo]) -or (-not $item.PSIsContainer) -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0))",
			);
		}
	});

	test("private directory and managed file ownership checks handle elevated trusted TokenOwner safely", () => {
		for (const source of [windowsInstaller, windowsInstallerTemplate]) {
			expect(source).toContain("$identity.Owner");
			expect(source).toContain("$script:trustedSids -contains $identity.Owner.Value");
			expect(source).toContain("$script:allowedOwners -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value");
		}
	});

	test("Windows installer smoke helper redirects child stdout away from returned exit code", () => {
		expect(windowsInstallerSmoke).toContain("| Out-Host");
		expect(windowsInstallerSmoke).toContain("return [int]$LASTEXITCODE");
	});
});
