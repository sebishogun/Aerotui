import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { VSPAeroEffectiveConfig } from "../../integrations/openvsp/types";
import { createHash } from "node:crypto";

const python = Bun.which(process.platform === "win32" ? "python" : "python3");
const service = fileURLToPath(new URL("../../integrations/openvsp/service.ts", import.meta.url));
let root: string;
const fixture = `import atexit, json, os, pathlib, subprocess, sys
case = os.environ.get('VSP_INTEGRITY_CASE', 'valid')
SET_ALL = 0
SET_NONE = -1
INT_DATA = 1
DOUBLE_DATA = 2
STABILITY_OFF = 0
VSPAERO_PROP_STATIC = 0
def GetVSPVersion(): return 'OpenVSP 3.46.0'
def ReadVSPFile(path): pass
def WriteVSPFile(path, selected): pathlib.Path(path).write_text('<Vsp_Geometry/>')
def Update(): pass
def FindGeoms(): return ['body'] if case == 'no-reference-wing' else ['wing']
def GetGeomTypeName(geom): return 'Fuselage' if geom == 'body' else 'Wing'
def GetParmVal(geom, name, group):
 if case == 'tiny-wing-reference': return 0.0000001
 if case == 'oversized-wing-reference': return 1e13
 return {'TotalArea':12., 'TotalSpan':8., 'TotalChord':1.5}[name]
inputs = {}
input_types = {}
def SetAnalysisInputDefaults(name):
 ints = {'GeomSet':-1,'ThinGeomSet':1,'UseModeFlag':0,'Symmetry':0,'RefFlag':0,'AlphaNpts':2,'MachNpts':1,'BetaNpts':1,
  'NCPU':4,'WakeNumIter':5,'FixedWakeFlag':0,'UnsteadyType':0,'PropBladesMode':0,'GroundEffectToggle':0,
  'ManualVrefFlag':0,'ReCrefNpts':1,'FromSteadyState':0,'StopBeforeRun':0,'NoiseCalcFlag':0}
 doubles = {'Sref':100.,'bref':1.,'cref':1.,'Xcg':0.,'Ycg':0.,'Zcg':0.,'ReCref':1e7,'ReCrefEnd':2e7,
  'AlphaStart':0.,'AlphaEnd':4.,'MachStart':.2,'MachEnd':.2,'BetaStart':0.,'BetaEnd':0.}
 inputs[name] = {key:[value] for key,value in {**ints,**doubles}.items()}
 input_types[name] = {**{key:INT_DATA for key in ints},**{key:DOUBLE_DATA for key in doubles}}
 if case == 'unsupported-input': del inputs[name]['UseModeFlag']
def GetAnalysisInputNames(name): return list(inputs[name])
def GetAnalysisInputType(analysis, name): return input_types[analysis][name]
def SetIntAnalysisInput(analysis, name, values, index=0):
 if case != 'ignored-wake-input' or name != 'WakeNumIter': inputs[analysis][name] = values
def SetDoubleAnalysisInput(analysis, name, values, index=0): inputs[analysis][name] = values
def SetStringAnalysisInput(analysis, name, values, index=0): inputs[analysis][name] = values
def GetIntAnalysisInput(analysis, name, index=0): return inputs[analysis][name]
def GetDoubleAnalysisInput(analysis, name, index=0): return inputs[analysis][name]
solver_dir = os.environ.get('VSP_INTEGRITY_BIN', '')
def GetVSPAEROPath(): return solver_dir
def SetVSPAEROPath(path):
 global solver_dir
 solver_dir = path
 return True
def ExecAnalysis(name):
 pathlib.Path(os.environ['VSP_INTEGRITY_BIN']).parent.joinpath('configured-inputs.json').write_text(json.dumps(inputs))
 if case == 'empty-analysis' or (case == 'geometry-analysis-failure' and name == 'VSPAEROComputeGeometry'): return ''
 if name == 'VSPAEROSweep' and case != 'missing-exit-evidence':
  deck = {'Sref':'Sref','Bref':'bref','Cref':'cref','X_cg':'Xcg','Y_cg':'Ycg','Z_cg':'Zcg','Mach':'MachStart',
   'AoA':'AlphaStart','Beta':'BetaStart','ReCref':'ReCref','WakeIters':'WakeNumIter','Symmetry':'Symmetry'}
  lines = [key+' = '+str(inputs[name][field][0]) for key,field in deck.items()]
  lines = [line if not line.startswith('AoA = ') else 'AoA = 0, 4' for line in lines]
  if case == 'wrong-deck-cg': lines = ['X_cg = 99' if line.startswith('X_cg = ') else line for line in lines]
  if case == 'inherited-controls': lines += ['NumberOfControlGroups = 1', 'Flap', 'Flap_Surf', '1', '7.5', 'NumberOfRotors = 1', '1']
  pathlib.Path('aerotui_vspaero.vspaero').write_text('\\n'.join(lines))
  for tool in ['vspaero', 'vsploads']:
   subprocess.run([os.path.join(solver_dir, tool), '-omp', str(inputs[name]['NCPU'][0]), str(pathlib.Path.cwd() / 'aerotui_vspaero')])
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
def data(rid):
 if rid == 'VSPAEROComputeGeometry':
  geom = inputs[rid]
  if case == 'wrong-executed-geometry': return {'GeometrySet':[0], 'ThinGeometrySet':[-1]}
  return {'GeometrySet':geom['GeomSet'], 'ThinGeometrySet':geom['ThinGeomSet']}
 return columns if rid == 'polar' else histories[int(rid[7:])]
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

async function run(scenario: string, sourceOverride?: string): Promise<{ success: boolean; error?: string; data?: { results: Record<string, unknown>[]; effectiveConfig: VSPAeroEffectiveConfig } }> {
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
		expect((await readdir(join(root, "home", "vsp-tmp")).catch(error => { if (error.code === "ENOENT") return []; throw error; })).filter(name => name.startsWith("vspaero-") || name.startsWith("vsp_script_") || name.startsWith("vsp_args_") || name.startsWith("vsp_result_"))).toEqual([]);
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

function configuredSource(overrides: Record<string, unknown>): string {
 return `import {runVSPAero} from ${JSON.stringify(service)}; console.log(JSON.stringify(await runVSPAero(${JSON.stringify({analysisType:"vortex_lattice",alpha:[0,4],mach:.2,...overrides})})));`;
}

test.skipIf(!python || process.platform === "win32")("requested panel geometry, CG and wake settings reach both analyses", async () => {
 const result = await run("valid", configuredSource({analysisType:"panel",cgLocation:[.4,.1,-.2],numWakeIterations:9,numCpuThreads:2}));
 expect(result.success,result.error).toBe(true);
 const inputs = JSON.parse(await readFile(join(root,"configured-inputs.json"),"utf8"));
 for (const name of ["VSPAEROComputeGeometry","VSPAEROSweep"]) {
  expect(inputs[name]).toMatchObject({GeomSet:[0],ThinGeomSet:[-1],UseModeFlag:[0],Symmetry:[0]});
 }
 expect(inputs.VSPAEROSweep).toMatchObject({Xcg:[.4],Ycg:[.1],Zcg:[-.2],WakeNumIter:[9],NCPU:[2]});
 expect(result.data?.effectiveConfig).toMatchObject({analysisType:"panel",cgLocation:[.4,.1,-.2],numWakeIterations:9,numCpuThreads:2,
  geometrySets:{GeomSet:0,ThinGeomSet:-1},referenceWingId:"wing",referenceOverrides:[],referenceChordBasis:"average"});
},15000);

test.skipIf(!python || process.platform === "win32")("partial reference overrides keep real wing values for unspecified dimensions", async () => {
 const result = await run("valid",configuredSource({refArea:20}));
 expect(result.success,result.error).toBe(true);
 const inputs = JSON.parse(await readFile(join(root,"configured-inputs.json"),"utf8"));
 expect(inputs.VSPAEROSweep).toMatchObject({RefFlag:[0],Sref:[20],bref:[8],cref:[1.5]});
 expect(result.data?.effectiveConfig).toMatchObject({refArea:20,refSpan:8,refChord:1.5,referenceOverrides:["refArea"]});
},15000);

test.skipIf(!python || process.platform === "win32")("complete explicit references support models without a wing",async () => {
 const result = await run("no-reference-wing",configuredSource({analysisType:"panel",refArea:20,refSpan:10,refChord:2}));
 expect(result.success,result.error).toBe(true);
 expect(result.data?.effectiveConfig).toMatchObject({refArea:20,refSpan:10,refChord:2,referenceWingId:null,
  referenceOverrides:["refArea","refSpan","refChord"],referenceChordBasis:"explicit"});
},15000);

test.skipIf(!python || process.platform === "win32")("retains inherited control and rotor settings in the hashed solver deck",async () => {
 const result = await run("inherited-controls");
 expect(result.success,result.error).toBe(true);
 const deck = result.data!.effectiveConfig.solverInput;
 expect(deck.text).toContain("NumberOfControlGroups = 1\nFlap\nFlap_Surf\n1\n7.5");
 expect(deck.text).toContain("NumberOfRotors = 1\n1");
 expect(deck.sha256).toBe(createHash("sha256").update(deck.text).digest("hex"));
},15000);

for (const [scenario,config] of [["valid",{refChord:1e-7}], ["tiny-wing-reference",{}], ["oversized-wing-reference",{}]] as const) {
 test.skipIf(!python || process.platform === "win32")(`rejects unusable reference before geometry: ${scenario}`,async () => {
  const result = await run(scenario,configuredSource(config));
  expect(result.success,JSON.stringify(result)).toBe(false);
  expect(result.error).toMatch(/reference|refChord/i);
  expect(await Bun.file(join(root,"configured-inputs.json")).exists()).toBe(false);
 },15000);
}

test.skipIf(!python || process.platform === "win32")("legacy wake alias configures the actual wake limit", async () => {
 const result = await run("valid",configuredSource({wakeNumIter:7}));
 expect(result.success,result.error).toBe(true);
 const inputs = JSON.parse(await readFile(join(root,"configured-inputs.json"),"utf8"));
 expect(inputs.VSPAEROSweep.WakeNumIter).toEqual([7]);
},15000);

for (const [scenario,config] of [
 ["valid",{numWakeIterations:7,wakeNumIter:9}], ["valid",{numWakeIterations:2}], ["valid",{numCpuThreads:1.5}],
 ["valid",{alpha:[]}], ["valid",{alpha:[0,0]}], ["valid",{refArea:-1}], ["valid",{cgLocation:[0,1]}],
 ["no-reference-wing",{}], ["unsupported-input",{}], ["ignored-wake-input",{numWakeIterations:9}], ["wrong-deck-cg",{cgLocation:[.4,0,0]}],
 ["wrong-executed-geometry",{}],
] as [string,Record<string,unknown>][]) {
 test.skipIf(!python || process.platform === "win32")(`rejects unapplied or invalid configuration ${scenario} ${JSON.stringify(config)}`,async () => {
  const result = await run(scenario,configuredSource(config));
  expect(result.success,JSON.stringify(result)).toBe(false);
  expect(result.error).toBeTruthy();
  expect(result.data).toBeUndefined();
 },15000);
}
