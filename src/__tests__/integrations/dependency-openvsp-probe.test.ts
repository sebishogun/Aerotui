import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const python = Bun.which("python3");
const host = fileURLToPath(new URL("../../integrations/deps/host-probe.ts", import.meta.url));
const service = fileURLToPath(new URL("../../integrations/openvsp/service.ts", import.meta.url));
const cache = fileURLToPath(new URL("../../integrations/deps/probe-cache.ts", import.meta.url));
const runtime = fileURLToPath(new URL("../../integrations/openvsp/runtime-probe.ts", import.meta.url));
const cli = fileURLToPath(new URL("../../cli/index.ts", import.meta.url));
const fixtureTest = !python || process.platform === "win32" ? test.skip : test;
let root = "";
const moduleSource = `import json, os, pathlib
root = pathlib.Path(os.environ['VSP_PROBE_ROOT'])
with (root/'imports').open('a') as f: f.write('import\\n')
def GetVSPVersion(): return 'OpenVSP 3.46.0'
def GetVSPAEROPath(): return str(root/'bin')
geoms = []
span = 1.
def ClearVSPModel(): geoms.clear()
def AddGeom(kind, parent=''):
 geoms.append('wing'); return 'wing'
def SetGeomName(geom,name): pass
def GetGeomTypeName(geom): return 'Wing'
def SetParmVal(geom,name,group,value):
 global span
 span = value
def GetParmVal(geom,name,group): return span
def FindGeoms(): return geoms
def Update(): pass
SET_ALL=0
def WriteVSPFile(path,selected):
 pathlib.Path(path).write_text(json.dumps({'span':span,'geoms':geoms}))
def ReadVSPFile(path):
 global span
 saved=json.loads(pathlib.Path(path).read_text()); span=saved['span']; geoms.extend(saved['geoms'])
`;
beforeEach(async () => {
 root=await mkdtemp(join(tmpdir(),"dependency-openvsp-"));
 await mkdir(join(root,"vendor"));await mkdir(join(root,"bin"));
 await writeFile(join(root,"imports"),"");
 await writeFile(join(root,"vendor","openvsp.py"),moduleSource);
 for(const tool of ["vspaero","vsploads"]) await writeFile(join(root,"bin",tool),"#!/bin/sh\nexit 0\n",{mode:0o700});
});
afterEach(async () => {await rm(root,{recursive:true,force:true});});

async function run(source: string, env: Record<string,string> = {}): Promise<unknown> {
 const child=Bun.spawn([process.execPath,"--eval",`import {getEnvironmentDependencyReport as report} from ${JSON.stringify(host)};
${source}`],{cwd:root,env:{...process.env,AEROTUI_HOME:join(root,"home"),AEROTUI_PYTHON:python!,
  PYTHONPATH:"./vendor",PYTHONDONTWRITEBYTECODE:"1",VSP_PROBE_ROOT:root,DISPLAY:"",WAYLAND_DISPLAY:"",...env},stdout:"pipe",stderr:"pipe"});
 const guard=setTimeout(()=>child.kill(),12000);
 try {
  const [code,out,err]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  expect(code,err).toBe(0);return JSON.parse(out);
 } finally {clearTimeout(guard);child.kill();await child.exited;}
}

fixtureTest("routine report detects the bridge package and its actual bundled solver without a solve",async () => {
 const r=await run(`console.log(JSON.stringify(await report({features:['vspaero']})));`) as {dependencies:Record<string,{state:string;path:string;checks:{level:string}[]}>;ready:boolean};
 expect(r.dependencies.openvspPythonApi.state).toBe("detected");
 expect(r.dependencies.vspaero.state).toBe("detected");
 expect(r.dependencies.vspaero.path).toBe(join(root,"bin","vspaero"));
 expect(r.ready).toBe(false);
 expect(r.dependencies.openvspPythonApi.checks.some(c=>c.level==="operation")).toBe(false);
 expect((await readFile(join(root,"imports"),"utf8")).trim().split("\n").filter(Boolean)).toHaveLength(1);
},15000);

for(const [name,source,state] of [
 ["missing package","raise ModuleNotFoundError('absent', name='openvsp')","missing"],
 ["broken import","raise ImportError('synthetic-private-output')","broken"],
 ["unsuccessful import process","import os; os._exit(7)","broken"],
 ["malformed version",moduleSource+"\ndef GetVSPVersion(): return 'synthetic-private-output'\n","broken"],
 ["failed geometry reload",moduleSource+"\ndef ReadVSPFile(path): pass\n","broken"],
] as const) {
 fixtureTest(`reports ${name} without false readiness or raw diagnostics`,async () => {
  await writeFile(join(root,"vendor","openvsp.py"),source);
  const r=await run(`console.log(JSON.stringify(await report({features:['openvsp'],verify:true})));`) as {ready:boolean;dependencies:Record<string,{state:string}>};
  expect(r.ready).toBe(false);expect(r.dependencies.openvspPythonApi.state).toBe(state);
  expect(JSON.stringify(r)).not.toContain("synthetic-private-output");
 },15000);
}

for (const [kind, source] of [
 ["missing", "raise ModuleNotFoundError('synthetic-private-output', name='openvsp')"],
 ["broken", "raise ImportError('synthetic-private-output')"],
 ["not-checked", moduleSource],
 ["detected", moduleSource],
] as const) {
 fixtureTest(`service preserves ${kind} Python evidence`, async () => {
  await writeFile(join(root, "vendor", "openvsp.py"), source);
  const r = await run(`import {checkVSPAvailability} from ${JSON.stringify(service)};
 const signal = ${kind === "not-checked" ? "AbortSignal.abort()" : "undefined"};
 console.log(JSON.stringify(await checkVSPAvailability(signal)));`) as {
   pythonApiAvailable: boolean; pythonApiCheck?: {state: string; reason: string};
  };
  expect(r.pythonApiAvailable).toBe(kind === "detected");
  expect(r.pythonApiCheck?.state).toBe(kind);
  expect(r.pythonApiCheck?.reason).toBeTruthy();
  expect(JSON.stringify(r)).not.toContain("synthetic-private-output");
 }, 15000);
}

fixtureTest("CLI status distinguishes a broken Python import from a missing GUI", async () => {
 await writeFile(join(root, "vendor", "openvsp.py"), "raise ImportError('synthetic-private-output')");
 const r = await run(`const child = Bun.spawn({
  cmd: [process.execPath, "--no-env-file", "--no-install", ${JSON.stringify(cli)}, "vsp", "status"],
  stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 7000,
 });
 const [code, out, err] = await Promise.all([child.exited, child.stdout.text(), child.stderr.text()]);
 console.log(JSON.stringify({code, out, err}));`) as {code: number; out: string; err: string};
 expect(r.code, r.err).toBe(0);
 expect(r.out).toContain("Python API: Import failed");
 expect(r.out).toContain("Python API check:");
 expect(r.out).not.toContain("synthetic-private-output");
}, 15000);

fixtureTest("solver replacement and removal invalidate cached package facts",async () => {
 const r=await run(`await report({features:['vspaero']});
await Bun.write('bin/vspaero','#!/bin/sh\\n# replacement\\nexit 0\\n');
const next=await report({features:['vspaero']});
await Bun.file('bin/vsploads').unlink();const missing=await report({features:['vspaero']});
console.log(JSON.stringify({count:(await Bun.file('imports').text()).trim().split('\\n').length,state:missing.dependencies.vspaero.state,ready:missing.ready}));`) as {count:number;state:string;ready:boolean};
 expect(r.count).toBe(3);expect(r.state).toBe("broken");expect(r.ready).toBe(false);
},15000);

fixtureTest("cancelling one metadata reader leaves the other reader's inspection running",async () => {
 await writeFile(join(root,"vendor","openvsp.py"),"import time\ntime.sleep(.3)\n"+moduleSource);
 const r=await run(`import {inspectOpenVspRuntime} from ${JSON.stringify(runtime)};
const controller=new AbortController();const a=inspectOpenVspRuntime(controller.signal);const b=inspectOpenVspRuntime();
setTimeout(()=>controller.abort(),150);const [cancelled,completed]=await Promise.all([a,b]);
console.log(JSON.stringify({a:cancelled.state,b:completed.state,imports:await Bun.file('imports').text()}));`) as {a:string;b:string;imports:string};
 expect(r.a).toBe("not-checked");expect(r.b).toBe("detected");expect(r.imports.trim().split("\n")).toHaveLength(1);
},15000);

fixtureTest("last-reader cancellation reaps a TERM-resistant import and cleans private files",async () => {
 await mkdir(join(root,"tmp"));
 await writeFile(join(root,"vendor","openvsp.py"),`import os,pathlib,signal,time
signal.signal(signal.SIGTERM,signal.SIG_IGN)
pathlib.Path(os.environ['VSP_PROBE_ROOT'],'import.pid').write_text(str(os.getpid()))
time.sleep(30)
`);
 const r=await run(`import {inspectOpenVspRuntime} from ${JSON.stringify(runtime)};import {readdir} from 'node:fs/promises';
const controller=new AbortController();const task=inspectOpenVspRuntime(controller.signal);
const deadline=Date.now()+3000;while(!await Bun.file('import.pid').exists()){if(Date.now()>deadline)throw Error('import did not start');await Bun.sleep(10);}
const pid=Number(await Bun.file('import.pid').text());controller.abort();const state=(await task).state;
let alive=false;try{process.kill(pid,0);alive=true;}catch{}
console.log(JSON.stringify({state,alive,files:await readdir(process.env.TMPDIR!)}));`,{TMPDIR:join(root,"tmp")}) as {state:string;alive:boolean;files:string[]};
 expect(r.state).toBe("not-checked");expect(r.alive).toBe(false);expect(r.files).toEqual([]);
},15000);

fixtureTest("explicit geometry verification round-trips a private wing and preserves the student model",async () => {
 const r=await run(`import {mkdir} from 'node:fs/promises';
await mkdir(process.env.AEROTUI_HOME!,{recursive:true});
const student=process.env.AEROTUI_HOME+'/aerotui-vsp-session.vsp3';await Bun.write(student,'student unsaved model');
const r=await report({features:['openvsp'],verify:true});
console.log(JSON.stringify({r,student:await Bun.file(student).text()}));`) as {r:{ready:boolean;dependencies:Record<string,{state:string}>};student:string};
 expect(r.r.dependencies.openvspPythonApi.state).toBe("operational");
 expect(r.r.ready).toBe(true);expect(r.student).toBe("student unsaved model");
},15000);
fixtureTest("first verification succeeds without pre-existing bytecode caches",async () => {
 const r=await run(`console.log(JSON.stringify(await report({features:['openvsp'],verify:true})));`,{PYTHONDONTWRITEBYTECODE:""}) as {ready:boolean};
 expect(r.ready).toBe(true);
 expect(await readdir(join(root,"vendor"))).not.toContain("__pycache__");
},15000);

fixtureTest("warm detection is reused across reports and package replacement invalidates it",async () => {
 const r=await run(`const first=await report({features:['openvsp']});
await report({features:['openvsp']});
const before=await Bun.file('imports').text();
const path='vendor/openvsp.py';await Bun.write(path,(await Bun.file(path).text()).replace('OpenVSP 3.46.0','OpenVSP 3.46.123'));
const next=await report({features:['openvsp']});
console.log(JSON.stringify({before,after:await Bun.file('imports').text(),version:next.dependencies.openvspPythonApi.version}));`) as {before:string;after:string;version:string};
 expect(r.before.trim().split("\n").filter(Boolean)).toHaveLength(1);
 expect(r.after.trim().split("\n").filter(Boolean)).toHaveLength(2);
 expect(r.version).toBe("OpenVSP 3.46.123");
},15000);

fixtureTest("explicit cache invalidation drops shared OpenVSP runtime evidence",async () => {
 const r=await run(`import {invalidateOpenVSPProbe} from ${JSON.stringify(cache)};
await report({features:['openvsp']});invalidateOpenVSPProbe();await report({features:['openvsp']});
console.log(JSON.stringify(await Bun.file('imports').text()));`) as string;
 expect(r.trim().split("\n").filter(Boolean)).toHaveLength(2);
},15000);

fixtureTest("the next real bridge call follows an interpreter change after availability was cached",async () => {
 const wrapper=join(root,"replacement-python");
 await writeFile(wrapper,`#!/bin/sh\nprintf selected > '${join(root,"selected")}'\nexec '${python!}' "$@"\n`,{mode:0o700});
 const r=await run(`import {checkVSPAvailability,runVSPPythonScript} from ${JSON.stringify(service)};
await checkVSPAvailability();process.env.AEROTUI_PYTHON=${JSON.stringify(wrapper)};
const r=await runVSPPythonScript("result['data'] = {'ok': True}");
console.log(JSON.stringify({success:r.success,selected:await Bun.file('selected').exists()}));`) as {success:boolean;selected:boolean};
 expect(r.success).toBe(true);expect(r.selected).toBe(true);
},15000);

fixtureTest('module replacement during import must not publish old version under new identity',async()=>{
 await writeFile(join(root,'vendor','openvsp.py'),moduleSource+"\nimport time\n(root/'held').write_text('ready')\nwhile not (root/'release').exists(): time.sleep(.01)\n");
 const r=await run(`import {inspectOpenVspRuntime} from ${JSON.stringify(runtime)};
const task=inspectOpenVspRuntime();
const deadline=Date.now()+3000;while(!await Bun.file('held').exists()){if(Date.now()>deadline)throw Error('not held');await Bun.sleep(10);}
await Bun.write('vendor/openvsp.py',"raise ImportError('replacement-is-broken')\\n");
await Bun.write('release','go'); const first=await task; const next=await inspectOpenVspRuntime();
console.log(JSON.stringify({first:first.state,next:next.state,version:next.version}));`) as {first:string;next:string;version?:string};
 expect(r.next).not.toBe('detected');
},15000);
fixtureTest('earlier import-path insertion invalidates cached package selection',async()=>{
 await mkdir(join(root,'earlier'));
 const r=await run(`import {inspectOpenVspRuntime} from ${JSON.stringify(runtime)};
await inspectOpenVspRuntime();await Bun.write('earlier/openvsp.py',"raise ImportError('shadow-is-broken')\\n");
console.log(JSON.stringify(await inspectOpenVspRuntime()));`,{PYTHONPATH:'./earlier:./vendor'}) as {state:string};
 expect(r.state).not.toBe('detected');
},15000);
fixtureTest('adding an initializer to an earlier namespace directory invalidates package selection',async()=>{
 await mkdir(join(root,'earlier','openvsp'),{recursive:true});
 const r=await run(`import {inspectOpenVspRuntime} from ${JSON.stringify(runtime)};
await inspectOpenVspRuntime();await Bun.write('earlier/openvsp/__init__.py',"raise ImportError('new-shadow-package')\\n");
console.log(JSON.stringify(await inspectOpenVspRuntime()));`,{PYTHONPATH:'./earlier:./vendor'}) as {state:string};
 expect(r.state).not.toBe('detected');
},15000);
fixtureTest('environment change during final file check invalidates observation',async()=>{
 const r=await run(`import {inspectOpenVspRuntime,openVspRuntimeCurrent} from ${JSON.stringify(runtime)};
import * as fs from 'node:fs/promises';import {spyOn} from 'bun:test';
const facts=await inspectOpenVspRuntime();const realStat=fs.stat;let changed=false;
const spy=spyOn(fs,'stat').mockImplementation(async(...args)=>{const result=await realStat(...args);if(String(args[0]).endsWith('vendor/openvsp.py')&&!changed){changed=true;process.env.VSP_REVIEW_CHANGED='true';}return result;});
try {const current=await openVspRuntimeCurrent(facts,new AbortController().signal);console.log(JSON.stringify({current,changed}));}finally{spy.mockRestore();}`) as {current:boolean;changed:boolean};
 expect(r.changed).toBe(true);expect(r.current).toBe(false);
},15000);

async function scriptFixture(extra = "", output = ' AEROTUI_SCRIPT_GEOMETRY:save-reload-v1 \n AEROTUI_SCRIPT_RESULT:{"apiErrors":0} '): Promise<string> {
 const path=join(root,"bin","vspscript");
 await writeFile(path,`#!${python}\nimport pathlib,re,sys,os,time,signal\nroot=pathlib.Path(os.environ['VSP_PROBE_ROOT'])\n(root/'script-ran').write_text(sys.argv[-1])\nscript=pathlib.Path(sys.argv[-1]).read_text()\nmatch=re.search(r'WriteVSPFile\\( "([^"\\n]+)"',script)\n${extra}\nif match: pathlib.Path(match.group(1)).write_text('fixture-model')\nprint(${JSON.stringify(output)})\n`,{mode:0o700});
 return path;
}
fixtureTest("VSPScript detection selects PATH without executing the script tool",async()=>{
 await scriptFixture();
 const r=await run(`console.log(JSON.stringify(await report({features:['vspscript']})));`,{PATH:join(root,"bin")+":"+process.env.PATH}) as {dependencies:Record<string,{state:string;path:string}>};
 expect(r.dependencies.vspscript.state).toBe("detected");expect(r.dependencies.vspscript.path).toBe(join(root,"bin","vspscript"));
 expect(await Bun.file(join(root,"script-ran")).exists()).toBe(false);
});
fixtureTest("VSPScript verification uses private output and removes the run directory",async()=>{
 await scriptFixture();
 const r=await run(`console.log(JSON.stringify(await report({features:['vspscript'],verify:true})));`,{PATH:join(root,"bin")+":"+process.env.PATH}) as {dependencies:Record<string,{state:string}>};
 expect(r.dependencies.vspscript.state).toBe("operational");
 expect(await Bun.file((await readFile(join(root,"script-ran"),"utf8"))).exists()).toBe(false);
});
for(const [label,extra,output] of [
 ["missing artifact","match=None",'AEROTUI_SCRIPT_GEOMETRY:save-reload-v1\nAEROTUI_SCRIPT_RESULT:{"apiErrors":0}'],
 ["missing geometry record","",'AEROTUI_SCRIPT_RESULT:{"apiErrors":0}'],
 ["API error despite zero exit","",'AEROTUI_SCRIPT_GEOMETRY:save-reload-v1\nAEROTUI_SCRIPT_RESULT:{"apiErrors":1}'],
 ["nonzero exit","sys.exit(7)",''],
] as const) fixtureTest(`VSPScript ${label} cannot become operational`,async()=>{
 await scriptFixture(extra,output);
 const r=await run(`console.log(JSON.stringify(await report({features:['vspscript'],verify:true})));`,{PATH:join(root,"bin")+":"+process.env.PATH}) as {dependencies:Record<string,{state:string}>};
 expect(r.dependencies.vspscript.state).toBe("broken");
});
fixtureTest("VSPScript report cancellation kills the selected process and removes files",async()=>{
 await scriptFixture("signal.signal(signal.SIGTERM,signal.SIG_IGN)\n(root/'script.pid').write_text(str(os.getpid()))\ntime.sleep(30)");
 const r=await run(`const controller=new AbortController();const task=report({features:['vspscript'],verify:true,signal:controller.signal});
const deadline=Date.now()+3000;while(!await Bun.file('script.pid').exists()){if(Date.now()>deadline)throw Error('not started');await Bun.sleep(10);}
const pid=Number(await Bun.file('script.pid').text());controller.abort();const reportResult=await task;
let alive=false;try{process.kill(pid,0);alive=true;}catch{}
console.log(JSON.stringify({state:reportResult.dependencies.vspscript.state,alive,script:await Bun.file(await Bun.file('script-ran').text()).exists()}));`,{PATH:join(root,"bin")+":"+process.env.PATH}) as {state:string;alive:boolean;script:boolean};
 expect(r.state).toBe("not-checked");expect(r.alive).toBe(false);expect(r.script).toBe(false);
});
