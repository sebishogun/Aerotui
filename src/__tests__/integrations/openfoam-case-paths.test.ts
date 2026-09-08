import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateNACA4 } from "../../core/airfoil";
import { runAirfoilCFD } from "../../integrations/openfoam/service";
import { runOpenFOAMTutorialCapabilityProbe } from "../../integrations/cfd/openfoam/probe";
import { runCommandTreeArgv } from "../../integrations/process-runner";

const quote = (value: string): string => `'${value.replace(/'/g, `'"'"'`)}'`;
let root: string;
let installation: { bashrc: string; tutorialsDir: string; version: string };
let previousHome: string | undefined;
let previousTmp: string | undefined;

beforeEach(async () => {
	previousHome = process.env.AEROTUI_HOME;
	previousTmp = process.env.TMPDIR;
	root = await mkdtemp(join(tmpdir(), "aerotui-tutorial-path-"));
	process.env.AEROTUI_HOME = join(root, "student's école $(touch unexpected)");
	process.env.TMPDIR = join(root, "temporary files' é");
	await mkdir(process.env.TMPDIR);
	const bin = join(root, "installation's tools");
	await mkdir(bin);
	const tutorialsDir = join(root, "installation's tutorials é");
	const tutorial = join(tutorialsDir, "fluid/aerofoilNACA0012Steady");
	for (const file of ["0/U", "0/k", "0/omega", "system/blockMeshDict", "system/controlDict", "system/forceCoeffsCompressible", "system/fvSchemes", "system/fvSolution", "constant/physicalProperties", "constant/momentumTransport"]) {
		await mkdir(join(tutorial, file, ".."), { recursive: true });
		await writeFile(join(tutorial, file), "fixture");
	}
	await mkdir(join(tutorialsDir, "resources/geometry"), { recursive: true });
	await writeFile(join(tutorialsDir, "resources/geometry/NACA0012.obj.gz"), "fixture");
	const bashrc = join(root, "installation's bashrc");
	await writeFile(bashrc, `export PATH=${quote(bin)}:"$PATH"\n`);
	installation = { bashrc, tutorialsDir, version: "13" };
	for (const tool of ["foamDictionary", "blockMesh", "transformPoints", "extrudeMesh", "foamRun", "foamPostProcess"]) {
		await writeFile(join(bin, tool), `#!/bin/bash
set -e
tool=${quote(tool)}
if [[ "$tool" == foamRun && "$1" == -help ]]; then exit 0; fi
[[ "$1" == "-case" ]] || exit 51
case_path="$2"
shift 2
physical_cwd=$(pwd -P)
[[ "$physical_cwd" =~ ^[A-Za-z0-9_./+-]+$ && "$case_path" =~ ^[A-Za-z0-9_./+-]+$ ]] || exit 52
printf '%s|%s|%s\n' "$tool" "$physical_cwd" "$case_path" >> "$case_path/native-tools.log"
if [[ "$tool" == foamDictionary ]]; then
  [[ -f "\${!#}" && "\${!#}" == "$case_path/"* ]] || exit 53
fi
if [[ "$tool" == blockMesh && -f ${quote(join(root, "fail-mesh"))} ]]; then exit 9; fi
if [[ "$tool" == foamRun ]]; then
  if [[ -f ${quote(join(root, "slow-solver"))} ]]; then
    echo $$ > ${quote(join(root, "solver.pid"))}
    exec sleep 30
  fi
  mkdir -p "$case_path/postProcessing/forceCoeffsCompressible/0"
  printf '# Time Cm Cd Cl Cl(f) Cl(r)\n0 0 0.01 0.2 0.1 0.1\n100 0 0.01 0.2 0.1 0.1\n' > "$case_path/postProcessing/forceCoeffsCompressible/0/forceCoeffs.dat"
fi
`, { mode: 0o700 });
	}
});

afterEach(async () => {
	if (previousHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = previousHome;
	if (previousTmp === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = previousTmp;
	await rm(root, { recursive: true, force: true });
});

async function assertAliasesRemoved(caseDir: string): Promise<void> {
	const rows = (await readFile(join(caseDir, "native-tools.log"), "utf8")).trim().split("\n");
	expect(rows.length).toBeGreaterThan(0);
	for (const row of rows) {
		const [, cwd, alias] = row.split("|");
		expect(await stat(cwd).catch(() => null)).toBeNull();
		expect(await stat(alias).catch(() => null)).toBeNull();
	}
	expect((await stat(caseDir)).isDirectory()).toBe(true);
	expect(await stat(join(caseDir, "unexpected")).catch(() => null)).toBeNull();
}

for (const generated of [false, true]) test(`tutorial executes with quoted Unicode paths (${generated ? "generated" : "bundled"} geometry)`, async () => {
	const airfoil = generateNACA4("0012");
	const result = await runAirfoilCFD({
		alpha: 2, reynolds: 1e6, iterations: 100, installation,
		airfoil: generated ? { name: airfoil.name, coordinates: airfoil.coordinates! } : undefined,
	});
	expect(result.completed).toBe(true);
	expect(result.Cl).toBe(0.2);
	// The fake solver has no residual evidence, so it cannot establish convergence.
	expect(result.convergence.state).toBe("indeterminate");
	await assertAliasesRemoved(result.caseDir);
	const calls = await readFile(join(result.caseDir, "native-tools.log"), "utf8");
	for (const tool of ["foamDictionary", "blockMesh", "transformPoints", "extrudeMesh", "foamRun", "foamPostProcess"]) expect(calls).toContain(`${tool}|`);
	if (generated) expect(await readFile(join(result.caseDir, "constant/geometry/airfoil.obj"), "utf8")).toContain("v ");
});

test("native tutorial failure cleans its alias and retains the caller's case diagnostics", async () => {
	await writeFile(join(root, "fail-mesh"), "");
	const caseDir = join(root, "new student's case é");
	await expect(runAirfoilCFD({ alpha: 2, reynolds: 1e6, iterations: 100, installation, caseDir })).rejects.toThrow(/exit 9/);
	await assertAliasesRemoved(caseDir);
	expect(await stat(join(caseDir, "aerotui-solver.stderr.log"))).toBeDefined();
});

test("cancelled tutorial removes its alias and terminates the actual solver child", async () => {
	await writeFile(join(root, "slow-solver"), "");
	const caseDir = join(root, "cancelled student's case é");
	const controller = new AbortController();
	const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
	const outcome = runAirfoilCFD({ alpha: 2, reynolds: 1e6, iterations: 100, installation, caseDir, signal }).catch(error => error);
	try {
		let pidText: string | undefined;
		while (!signal.aborted && !pidText) {
			pidText = await readFile(join(root, "solver.pid"), "utf8").catch(() => undefined);
			if (!pidText) await Bun.sleep(20);
		}
		expect(pidText).toBeDefined();
		controller.abort();
		expect((await outcome).code).toBe("cancellation");
		expect(() => process.kill(Number(pidText!.trim()), 0)).toThrow();
		await assertAliasesRemoved(caseDir);
	} finally {
		controller.abort();
		await outcome;
	}
});

test("failed activation cannot continue to native tutorial commands", async () => {
	await writeFile(installation.bashrc, "return 1\n");
	const caseDir = join(root, "failed activation's case");
	await expect(runAirfoilCFD({ alpha: 2, reynolds: 1e6, installation, caseDir })).rejects.toThrow(/exit 127/);
	expect(await stat(join(caseDir, "native-tools.log")).catch(() => null)).toBeNull();
});

test("tutorial capability probe uses a compatible physical cwd and removes its private case", async () => {
	const temporaryRoot = join(root, "probe's école case");
	let aliasCwd: string | undefined;
	const report = await runOpenFOAMTutorialCapabilityProbe({
		activationScript: installation.bashrc, project: "OpenFOAM", projectDir: root,
		version: "13", tutorialsDir: installation.tutorialsDir,
		executablePaths: { foamRun: join(root, "installation's tools", "foamRun") },
	}, { temporaryRoot, run: async options => {
		if (options.cwd) aliasCwd = options.cwd;
		return runCommandTreeArgv(options);
	} });
	expect(report.executableProbePassed).toBe(true);
	expect(report.modelProbePassed).toBe(true);
	expect(aliasCwd).toMatch(/^[A-Za-z0-9_./+-]+$/);
	expect(await stat(aliasCwd!).catch(() => null)).toBeNull();
	expect(await stat(temporaryRoot).catch(() => null)).toBeNull();
});
