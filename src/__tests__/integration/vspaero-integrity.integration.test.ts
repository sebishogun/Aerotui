import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const python = Bun.which(process.platform === "win32" ? "python" : "python3");
const service = fileURLToPath(new URL("../../integrations/openvsp/service.ts", import.meta.url));
let root: string;
const fixture = `import atexit, json, os, pathlib, subprocess, sys
case = os.environ.get('VSP_INTEGRITY_CASE', 'valid')
SET_ALL = 0
def GetVSPVersion(): return 'OpenVSP 3.46.0'
def ReadVSPFile(path): pass
def WriteVSPFile(path, selected): pathlib.Path(path).write_text('<Vsp_Geometry/>')
def Update(): pass
def FindGeoms(): return ['wing']
def GetGeomTypeName(geom): return 'Wing'
def SetAnalysisInputDefaults(name): pass
def SetIntAnalysisInput(*args): pass
def SetDoubleAnalysisInput(*args): pass
def SetStringAnalysisInput(*args): pass
solver_dir = os.environ.get('VSP_INTEGRITY_BIN', '')
def GetVSPAEROPath(): return solver_dir
def SetVSPAEROPath(path):
 global solver_dir
 solver_dir = path
 return True
def ExecAnalysis(name):
 if case == 'empty-analysis' or (case == 'geometry-analysis-failure' and name == 'VSPAEROComputeGeometry'): return ''
 if name == 'VSPAEROSweep' and case != 'missing-exit-evidence':
  for tool in ['vspaero', 'vsploads']:
   subprocess.run([os.path.join(solver_dir, tool), '-omp', '1', str(pathlib.Path.cwd() / 'aerotui_vspaero')])
 return name
def FindLatestResultsID(name): return 'polar' if name == 'VSPAERO_Polar' and case not in ['history-only', 'history-fallback'] else ''
def GetAllResultsNames(): return ['VSPAERO_Polar']
columns = {'Alpha':[0.,4.], 'Beta':[0.,0.], 'Mach':[0.2,0.2], 'CLtot':[0.,0.4], 'CDi':[0.,0.008],
 'CDtot':[0.01,0.018], 'CStot':[0.,0.], 'CMxtot':[0.,0.], 'CMytot':[0.,-0.02], 'CMztot':[0.,0.],
 'CFxtot':[0.01,-0.01], 'CFytot':[0.,0.], 'CFztot':[0.,0.4], 'E':[float('nan'),0.85]}
if case == 'missing-drag': del columns['CDi']
if case == 'short-lift': columns['CLtot'] = [0.]
if case == 'nan-lift': columns['CLtot'][1] = float('nan')
if case == 'infinite-moment': columns['CMytot'][1] = float('inf')
if case == 'wrong-alpha': columns['Alpha'] = [0.,5.]
if case == 'duplicate-alpha': columns['Alpha'] = [0.,0.]
if case == 'wrong-mach': columns['Mach'] = [0.3,0.3]
if case == 'wrong-beta': columns['Beta'] = [2.,2.]
if case == 'extra-point':
 for name, values in columns.items(): values.append(values[-1])
if case == 'missing-force': del columns['CFxtot']
if case == 'exit-after-result' and len(sys.argv) > 0 and sys.argv[0].endswith('.py'): atexit.register(lambda: os._exit(7))
histories = []
if case.startswith('history-') and case != 'history-only':
 histories = [{name:[values[i]] for name,values in columns.items()} for i in range(2)]
 for history in histories:
  history.update({'WakeIter':[1], 'log10( L2Residual )':[-8.], 'log10( MaxResidual )':[-7.]})
 if case == 'history-short-core': histories[1]['CLtot'] = []
 if case == 'history-nan-residual': histories[1]['log10( L2Residual )'] = [float('nan')]
 if case == 'history-mismatch': histories[1]['CLtot'] = [0.9]
 if case == 'history-duplicate': histories[1]['Alpha'] = [0.]
 if case == 'history-extra': histories.append(histories[0])
 if case == 'history-missing-step':
  for name,values in histories[1].items(): values.append(values[0])
  histories[1]['WakeIter'] = [1,3]
def GetNumResults(name): return len(histories) if name == 'VSPAERO_History' else 1
def FindResultsID(name, i): return 'history'+str(i)
def data(rid): return columns if rid == 'polar' else histories[int(rid[7:])]
def GetNumData(rid, name): return 1 if name in data(rid) else 0
def GetDoubleResults(rid, name, index=0): return data(rid)[name]
def GetIntResults(rid, name, index=0): return data(rid)[name]
`;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "vspaero-integrity-"));
	await mkdir(join(root, "modules"));
	await writeFile(join(root, "modules", "openvsp.py"), fixture);
	await mkdir(join(root, "bin"));
	for (const tool of ["vspaero", "vsploads", "vspviewer"]) {
		await writeFile(join(root, "bin", tool), `#!/bin/sh\nif [ "$VSP_INTEGRITY_CASE" = "${tool}-exit-seven" ]; then exit 7; fi\nexit 0\n`, { mode: 0o700 });
	}
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function run(scenario: string, sourceOverride?: string): Promise<{ success: boolean; error?: string; data?: { results: Record<string, unknown>[] } }> {
	const stale = join(root, "home", "vspaero_run");
	await mkdir(stale, { recursive: true });
	await writeFile(join(stale, "stale.polar"), "previous student result");
	const source = sourceOverride ?? `import {runVSPAero} from ${JSON.stringify(service)}; console.log(JSON.stringify(await runVSPAero({analysisType:"vortex_lattice",alpha:[0,4],mach:0.2})));`;
	const child = Bun.spawn([process.execPath, "--eval", source], {
		env: { ...process.env, AEROTUI_HOME: join(root, "home"), AEROTUI_PYTHON: python!,
			PYTHONPATH: join(root, "modules"), VSP_INTEGRITY_CASE: scenario, VSP_INTEGRITY_BIN: join(root, "bin") },
		stdout: "pipe", stderr: "pipe", cwd: root,
	});
	const guard = setTimeout(() => child.kill(), 10000);
	try {
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(code, stderr).toBe(0);
		expect(await readFile(join(stale, "stale.polar"), "utf8")).toBe("previous student result");
		expect((await readdir(join(root, "home", "vsp-tmp"))).filter(name => name.startsWith("vspaero-") || name.startsWith("vsp_script_") || name.startsWith("vsp_args_") || name.startsWith("vsp_result_"))).toEqual([]);
		return JSON.parse(stdout);
	} finally { clearTimeout(guard); child.kill(); await child.exited; }
}

for (const mode of ["request", "shutdown"]) {
	test.skipIf(!python || process.platform !== "linux")(`${mode} cancellation stops the active solver tree and cleans private files`, async () => {
		const marker = join(root, "solver.pid");
		await writeFile(join(root, "bin", "vspaero"), `#!/bin/sh\ntrap '' TERM\necho $$ > '${marker}'\nexec sleep 30\n`, { mode: 0o700 });
		const source = `import {runVSPAero,shutdownVSPAero} from ${JSON.stringify(service)};
const controller = new AbortController();
const task = runVSPAero({analysisType:"vortex_lattice",alpha:[0,4],mach:0.2}, {signal:controller.signal});
const deadline = Date.now()+5000;
while (!await Bun.file(${JSON.stringify(marker)}).exists()) { if(Date.now()>deadline) throw Error("Solver did not start"); await Bun.sleep(10); }
${mode === "request" ? "controller.abort();" : "await shutdownVSPAero();"}
console.log(JSON.stringify(await task));`;
		const result = await run("valid", source);
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/cancelled/i);
		const pid = (await readFile(marker, "utf8")).trim();
		const state = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
		expect(!state || state.split(") ")[1].startsWith("Z")).toBe(true);
	}, 15000);
}

test.skipIf(!python || process.platform === "win32")("real generated bridge preserves forces, unavailable efficiency and unverified convergence", async () => {
	const result = await run("valid");
	expect(result.success, result.error).toBe(true);
	expect(result.data?.results).toHaveLength(2);
	expect(result.data?.results[0].E).toBeNull();
	expect(result.data?.results[1].CFz).toBe(0.4);
	expect(result.data?.results[1].E).toBe(0.85);
	expect(result.data?.results.every(row => row.converged === null)).toBe(true);
}, 15000);

for (const scenario of ["missing-drag", "short-lift", "nan-lift", "infinite-moment", "wrong-alpha", "duplicate-alpha", "wrong-mach", "wrong-beta", "extra-point", "history-only", "exit-after-result", "history-short-core", "history-nan-residual", "history-mismatch", "history-duplicate", "history-extra", "history-missing-step", "empty-analysis", "geometry-analysis-failure", "vspaero-exit-seven", "vsploads-exit-seven", "missing-exit-evidence"]) {
	test.skipIf(!python || process.platform === "win32")(`real generated bridge rejects ${scenario}`, async () => {
		const result = await run(scenario);
		expect(result.success, JSON.stringify(result)).toBe(false);
		expect(result.error).toBeTruthy();
		expect(result.data).toBeUndefined();
	}, 15000);
}

test.skipIf(!python || process.platform === "win32")("absent optional force components are unavailable rather than fabricated zero", async () => {
	const result = await run("missing-force");
	expect(result.success, result.error).toBe(true);
	expect(result.data?.results[1].CFx).toBeNull();
}, 15000);

for (const scenario of ["history-valid", "history-fallback"]) {
	test.skipIf(!python || process.platform === "win32")(`complete ${scenario} preserves measured residual evidence without claiming convergence`, async () => {
		const result = await run(scenario);
		expect(result.success, result.error).toBe(true);
		expect(result.data?.results[1].convergence).toMatchObject({ status: "unverified", wakeIterations: 1, log10L2Residual: -8, log10MaxResidual: -7 });
		expect(result.data?.results[1].converged).toBeNull();
	}, 15000);
}

test.skipIf(!python || process.platform !== "win32")("Windows reports missing exit verification instead of accepting unverified execution", async () => {
 const result = await run("valid");
 expect(result.success).toBe(false);
 expect(result.error).toContain("exit verification is not implemented on this platform");
}, 15000);

 test.skipIf(!python || process.platform === "win32")("cancellation during final cleanup cannot publish successful coefficients", async () => {
 const source = `import {spyOn} from "bun:test";
import * as fs from "node:fs/promises";
import {runVSPAero} from ${JSON.stringify(service)};
const controller = new AbortController();
const remove = fs.rm;
const spy = spyOn(fs,"rm").mockImplementation(async (...args) => {
 if (String(args[0]).includes("/vspaero-")) controller.abort();
 return remove(...args);
});
try { console.log(JSON.stringify(await runVSPAero({analysisType:"vortex_lattice",alpha:[0,4],mach:.2},{signal:controller.signal}))); }
finally {spy.mockRestore();}`;
 const result = await run("valid", source);
 expect(result.success).toBe(false);
 expect(result.error).toMatch(/cancelled/i);
 expect(result.data).toBeUndefined();
 }, 15000);
