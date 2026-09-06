import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface PackageManifest {
	scripts: Record<string, string>;
}

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageManifest;
const ciWorkflow = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
const releaseWorkflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
const binaryBuildScript = readFileSync(join(root, "scripts", "build-binary.sh"), "utf8");
const compiler = readFileSync(join(root, "scripts", "build.ts"), "utf8");
const installer = readFileSync(join(root, "scripts", "install.sh"), "utf8");

describe("compiled CLI build contract", () => {
	test("emits one CWD-preserving executable that ignores caller bunfig files", () => {
		const build = manifest.scripts.build;

		expect(build).toContain("bun run scripts/build.ts");
		expect(compiler).toContain('"src/cli/index.ts"');
		expect(compiler).toContain('from "@opentui/solid/bun-plugin"');
		expect(compiler).toContain("plugins: [solidPlugin]");
		expect(compiler).toContain("autoloadBunfig: false");
		expect(compiler).toContain('define: { __AEROTUI_COMPILED__: "true" }');
		expect(build).toMatch(/--outfile(?:=|\s+)aerotui(?:\s|$)/);
		expect(build).not.toContain("aerotui-bin");
		expect(build).not.toContain("cd /tmp");
	});

	test("disables caller bunfig loading on every compiled executable", () => {
		expect(manifest.scripts["build:mcp"]).toContain("--no-compile-autoload-bunfig");
		expect(manifest.scripts["build:mcp"]).toContain("--define __AEROTUI_COMPILED__=true");

		for (const [name, workflow] of [
			["CI", ciWorkflow],
			["release", releaseWorkflow],
		] as const) {
			const commands = workflow.split("\n").filter((line) => /bun run (?:build\s*$|scripts\/build\.ts)/.test(line));
			expect(commands.length, `${name} must compile the CLI`).toBeGreaterThan(0);
			expect(workflow).not.toContain("bun build src/cli/index.ts");
			expect(workflow).toContain("python3 scripts/ci/smoke-compiled-tui.py");
		}

		expect(binaryBuildScript).toContain("bun run scripts/build.ts");
		expect(binaryBuildScript).not.toContain("src/cli/standalone.ts");
		expect(releaseWorkflow).not.toContain('cd "$RUNNER_TEMP"');
	});

	test("installer publishes the compiled executable instead of a source launcher", () => {
		expect(installer).not.toContain("src/cli/standalone.ts");
		expect(installer).not.toContain("create_launcher");
		expect(installer).toMatch(/bun run build\s*$/m);
		expect(installer).toContain('ln -sf "$PROJECT_DIR/aerotui"');
	});
});

describe("self-hosted CI runtime contract", () => {
	test("pins isolated container runtime, init reaping, Python dependency, and isolated tests", () => {
		expect(ciWorkflow).toContain("image: oven/bun:1.3.14");
		expect(ciWorkflow).toContain("options: --init");
		expect(ciWorkflow).toMatch(/apt-get install [^\n]*python3/);
		expect(ciWorkflow).toMatch(/run:\s*bun test --isolate/);

		const aptInstall = ciWorkflow
			.split("\n")
			.find((line) => line.includes("apt-get install")) ?? "";
		expect(aptInstall).not.toMatch(/\bxfoil\b/i);
	});
});
