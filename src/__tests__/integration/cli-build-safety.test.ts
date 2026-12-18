import { describe, expect, test } from "bun:test";
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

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
	test.skipIf(!process.env.AEROTUI_TEST_BINARY)("compiled CFD commands work outside the source checkout", async () => {
		const binary = resolve(process.env.AEROTUI_TEST_BINARY!);
		const temporary = mkdtempSync(join(tmpdir(), "aerotui-compiled-cfd-"));
		mkdirSync(join(temporary, "tmp"));
		const run = async (args: string[]) => {
			const child = Bun.spawn([binary, ...args], { cwd: temporary,
				env: { ...process.env, AEROTUI_HOME: join(temporary, "home"), TMPDIR: join(temporary, "tmp") },
				stdout: "pipe", stderr: "pipe", timeout: 30000,
			});
			const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
			return { stdout, stderr, code };
		};
		try {
			for (const sub of ["run", "compare"]) {
				const args = ["cfd", sub, "NACA 0012", "--preset", "unknown", "--mesh", "fine", "--iterations", "4500"];
				if (sub === "run") args.push("--backend", "su2");
				const rejected = await run(args);
				expect(rejected.code).toBe(1);
				expect(rejected.stderr).toContain('Unknown --preset "unknown"');
			}
			const diagnostic = await run(["cfd", "verify", "naca0012-a10-re6e6", "1.05", "0.015", "--json"]);
			expect(diagnostic.code).toBe(0);
			expect(JSON.parse(diagnostic.stdout)).toMatchObject({ pass: true, qualification: "not-assessed" });
			const invalid = await run(["cfd", "verify", "naca0012-a10-re6e6", "1.05", "0.015", "NaN"]);
			expect(invalid.code).toBe(1);
			expect(invalid.stderr).toContain("finite numbers");
			const listed = await run(["cfd", "presets", "--json"]);
			expect(listed.code).toBe(0);
			const catalog = JSON.parse(listed.stdout);
			expect(catalog.collection.mode).toBe("detect");
			expect(catalog.presets.map((preset: { id: string }) => preset.id)).toEqual([
				"low-speed-steady", "low-re-transition", "compressible-steady", "unsteady-separated", "scale-resolving-3d",
			]);
			expect(catalog.diagnostics.some((preset: { id: string }) => preset.id === "naca0012-a10-re6e6")).toBe(true);
			for (const preset of catalog.presets) for (const backend of preset.backends) {
				if (backend.selectable) expect(["qualified", "diagnostic-only"]).toContain(backend.support);
				else expect(backend.reasons.length).toBeGreaterThan(0);
			}
		} finally { rmSync(temporary, { recursive: true, force: true }); }
	}, 60000);

	test("emits one CWD-preserving executable that ignores caller bunfig files", () => {
		const build = manifest.scripts.build;

		expect(build).toContain("bun run scripts/build.ts");
		expect(compiler).toContain('"src/cli/index.ts"');
		expect(compiler).toContain('from "@opentui/solid/bun-plugin"');
		expect(compiler).toContain("plugins: [native.plugin, solidPlugin]");
		expect(compiler).toContain("recordEmbeddedLibraries(resolve(values.outfile), nativeArtifacts)");
		expect(compiler).toContain("autoloadBunfig: false");
		expect(compiler).toMatch(/define:\s*\{[\s\S]*__AEROTUI_COMPILED__:\s*"true"/);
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
			const commands = workflow
				.split("\n")
				.filter((line) => /bun run (?:build\s*$|scripts\/build\.ts|release:build\b)/.test(line));
			expect(commands.length, `${name} must compile the CLI`).toBeGreaterThan(0);
			expect(workflow).not.toContain("bun build src/cli/index.ts");
			expect(workflow).toContain("python3 scripts/ci/smoke-compiled-tui.py");
		}
		expect(readFileSync(join(root, "scripts/release/build-artifacts.ts"), "utf8")).toContain(
			'join(root, "scripts/build.ts")',
		);

		expect(binaryBuildScript).toContain("bun run scripts/build.ts");
		expect(binaryBuildScript).not.toContain("src/cli/standalone.ts");
		expect(releaseWorkflow).not.toContain('cd "$RUNNER_TEMP"');
	});

	test("installer publishes the compiled executable instead of a source launcher", () => {
		expect(installer).not.toContain("src/cli/standalone.ts");
		expect(installer).not.toContain("create_launcher");
		expect(installer).not.toContain("bun run build");
		expect(installer).toContain("release-manifest.json");
		expect(installer).toContain('mv -Tf -- "$stage/next" "$runtime/current"');
	});
});

describe("self-hosted CI runtime contract", () => {
	test("pins isolated container runtime, init reaping, Python dependency, and isolated tests", () => {
		expect(ciWorkflow).toContain("image: oven/bun:1.3.14");
		expect(ciWorkflow).toContain("options: --init");
		expect(ciWorkflow).toMatch(/apt-get install [^\n]*python3/);
		// Accept both a one-line run and the command inside a multiline shard loop.
		const testStep = ciWorkflow.match(/ {6}- name: Test\n([\s\S]*?)(?=\n {6}- name:|$)/)?.[1];
		expect(testStep).toBeDefined();
		expect(testStep).toMatch(/^\s*(?:run:\s*)?bun test --isolate\b/m);

		const aptInstall = ciWorkflow
			.split("\n")
			.find((line) => line.includes("apt-get install")) ?? "";
		expect(aptInstall).not.toMatch(/\bxfoil\b/i);
	});
});
