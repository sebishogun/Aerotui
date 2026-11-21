import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommandTreeArgv } from "../../integrations/process-runner";

type Suite = "gmsh" | "su2";
type Tool = "valid" | "wrong" | "failed";
interface Scenario {
	name: string;
	suite: Suite;
	enabled: boolean;
	gmsh?: Tool;
	su2?: Tool;
	reason: string;
}
const scenarios: Scenario[] = [
	{ name: "optional Gmsh remains skipped", suite: "gmsh", enabled: false, reason: "set AEROTUI_RUN_GMSH_INTEGRATION=1" },
	{ name: "optional SU2 remains skipped", suite: "su2", enabled: false, reason: "set AEROTUI_RUN_SU2_INTEGRATION=1" },
	{ name: "required Gmsh missing", suite: "gmsh", enabled: true, reason: "gmsh is not installed" },
	{ name: "required Gmsh version mismatched", suite: "gmsh", enabled: true, gmsh: "wrong", reason: "requires Gmsh 4.15.2, detected 4.14.0" },
	{ name: "required Gmsh probe failed", suite: "gmsh", enabled: true, gmsh: "failed", reason: "unreadable version" },
	{ name: "required SU2 missing", suite: "su2", enabled: true, gmsh: "valid", reason: "SU2_CFD is not installed" },
	{ name: "required SU2 version mismatched", suite: "su2", enabled: true, su2: "wrong", gmsh: "valid", reason: "requires SU2 8.5.0, detected 8.4.0" },
	{ name: "required SU2 probe failed", suite: "su2", enabled: true, su2: "failed", gmsh: "valid", reason: "unreadable version" },
	{ name: "SU2 requires Gmsh installed", suite: "su2", enabled: true, su2: "valid", reason: "gmsh is not installed" },
	{ name: "SU2 requires matching Gmsh", suite: "su2", enabled: true, su2: "valid", gmsh: "wrong", reason: "requires Gmsh 4.15.2, detected 4.14.0" },
	{ name: "SU2 requires a successful Gmsh probe", suite: "su2", enabled: true, su2: "valid", gmsh: "failed", reason: "unreadable version" },
];
let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

for (const scenario of scenarios) {
	test.skipIf(process.platform === "win32")(scenario.name, async () => {
		root = await mkdtemp(join(tmpdir(), "aerotui-live-prerequisites-"));
		const bin = join(root, "bin"); await mkdir(bin);
		const unexpected = join(root, "unexpected-execution");
		for (const [name, behavior] of [["gmsh", scenario.gmsh], ["SU2_CFD", scenario.su2]] as const) {
			if (!behavior) continue;
			const version = name === "gmsh"
				? (behavior === "wrong" ? "4.14.0" : "4.15.2")
				: `SU2 version ${behavior === "wrong" ? "8.4.0" : "8.5.0"}`;
			const probe = behavior === "failed" ? "exit 7" : `printf '%s\\n' ${quote(version)}`;
			await writeFile(join(bin, name), `#!/bin/sh\ncase "$1" in\n--version|--help) ${probe} ;;\n*) printf unexpected > ${quote(unexpected)}; exit 89 ;;\nesac\n`, { mode: 0o700 });
		}
		const environment = { ...process.env, PATH: bin, AEROTUI_HOME: join(root, "home"), TMPDIR: root,
			AEROTUI_RUN_GMSH_INTEGRATION: scenario.enabled && scenario.suite === "gmsh" ? "1" : "0",
			AEROTUI_RUN_SU2_INTEGRATION: scenario.enabled && scenario.suite === "su2" ? "1" : "0" };
		const reportPath = join(root, "junit.xml");
		const result = await runCommandTreeArgv({
			args: [process.execPath, "test", `src/__tests__/integration/${scenario.suite}-live.integration.test.ts`, "--isolate", "--timeout", "5000",
				"--reporter", "junit", "--reporter-outfile", reportPath],
			env: environment, cwd: process.cwd(), stdin: "ignore", timeout: 10000, killGraceMs: 100, maxOutputBytes: 128 * 1024,
		});
		const output = result.stdout + result.stderr;
		expect(result.timedOut).toBe(false);
		expect(result.outputLimitExceeded).toBe(false);
		expect(result.code, output.slice(-1000)).toBe(scenario.enabled ? 1 : 0);
		if (scenario.enabled) {
			expect(output).toContain(scenario.reason);
			expect(output).not.toContain("(skip)");
		} else {
			// Console reporters can omit skipped names. The structured report
			// retains the actual testcase reason and skip verdict.
			const report = await readFile(reportPath, "utf8");
			expect(report).toContain(scenario.reason);
			expect(report).toContain("<skipped");
			expect(report).toContain('failures="0"');
		}
		expect(await Bun.file(unexpected).exists()).toBe(false);
	}, 15000);
}
