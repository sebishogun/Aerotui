/**
 * Finding 5 — VSPScriptBridge must never sync-probe at import/construction:
 * vspscript is resolved LAZILY via bounded PATH evidence (shared
 * in-flight probe); constructing the bridge (VSPTab render path) spawns zero
 * commands. Importing VSPTab spawns zero commands.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VSPScriptBridge } from "../../../integrations/openvsp/script-bridge";

let root = "";
let restore: (() => void) | null = null;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "vsp-bridge-"));
});

afterEach(() => {
	restore?.();
	restore = null;
	rmSync(root, { recursive: true, force: true });
});

function installFixture(files: Record<string, string>): void {
	for (const [name, body] of Object.entries(files)) {
		const p = join(root, name);
		writeFileSync(p, body);
		chmodSync(p, 0o755);
	}
	const whichDir = (() => {
		try {
			return execSync("which which", { encoding: "utf-8" }).trim().replace(/\/which$/, "");
		} catch {
			return "/usr/bin";
		}
	})();
	const oldPath = process.env.PATH;
	process.env.PATH = `${root}:${whichDir}`;
	restore = () => {
		process.env.PATH = oldPath;
	};
}

const SLOW_WHICH = `#!/bin/sh
sleep 0.2
echo "probe" >> "$FAKE_WHICH_COUNT"
exec /usr/bin/which "$@"
`;

describe("VSPScriptBridge lazy resolution", () => {
	test("construction spawns nothing even with a slow `which` on PATH", () => {
		installFixture({ which: SLOW_WHICH });
		const started = Date.now();
		new VSPScriptBridge();
		expect(Date.now() - started).toBeLessThan(50);
	}, 5000);

	test("resolveVspscript is async (event loop free) and finds a fake vspscript", async () => {
		installFixture({ which: SLOW_WHICH, vspscript: "#!/bin/sh\nexit 0\n" });
		const bridge = new VSPScriptBridge();
		expect(bridge.isAvailable()).toBe(false); // unresolved yet — no probe at construction
		let timerFiredAt = 0;
		setTimeout(() => {
			timerFiredAt = Date.now();
		}, 20);
		const path = await bridge.resolveVspscript();
		expect(timerFiredAt).toBeGreaterThan(0);
		expect(path).toBe(join(root, "vspscript"));
		expect(bridge.isAvailable()).toBe(true);
	}, 5000);

	test("concurrent resolvers share ONE in-flight probe", async () => {
		const counter = join(root, "count");
		installFixture({ which: SLOW_WHICH, vspscript: "#!/bin/sh\nexit 0\n" });
		process.env.FAKE_WHICH_COUNT = counter;
		const bridge = new VSPScriptBridge();
		const [a, b] = await Promise.all([bridge.resolveVspscript(), bridge.resolveVspscript()]);
		expect(a).toBe(join(root, "vspscript"));
		expect(b).toBe(join(root, "vspscript"));
		const lines = require("node:fs").readFileSync(counter, "utf-8").trim().split("\n").filter(Boolean);
		expect(lines).toHaveLength(1); // one probe for both callers
		delete process.env.FAKE_WHICH_COUNT;
	}, 5000);

	test("nonzero exit cannot be rescued by a success message", async () => {
		installFixture({
			vspscript: `#!/bin/sh\necho "Wing created successfully"\nexit 1\n`,
		});
		const bridge = new VSPScriptBridge({ vspscriptPath: join(root, "vspscript") });
		const result = await bridge.executeScript("void main() { Print(\"x\"); }");
		expect(result.success).toBe(false);
		expect(result.execution?.code).toBe(1);
		expect(result.output).toContain("created");
	}, 5000);

	test("a missing vspscript reports not found without throwing", async () => {
		installFixture({});
		const bridge = new VSPScriptBridge();
		const result = await bridge.executeScript("void main() {}");
		expect(result.success).toBe(false);
		expect(result.error?.toLowerCase()).toContain("not found");
	}, 5000);

	test("no sync spawn machinery in the bridge; VSPTab imports it safely", () => {
		const bridgeSource = require("node:fs").readFileSync(
			"src/integrations/openvsp/script-bridge.ts",
			"utf-8",
		);
		expect(bridgeSource).not.toContain("spawnSync");
		expect(bridgeSource).not.toContain('from "node:child_process"');
		expect(bridgeSource).toContain("resolveCommandPathEvidenceAsync");
		const tabSource = require("node:fs").readFileSync("src/tui/tabs/VSPTab.tsx", "utf-8");
		const ctor = bridgeSource.slice(
			bridgeSource.indexOf("constructor(opts"),
			bridgeSource.indexOf("Resolve vspscript lazily"),
		);
		expect(ctor).not.toContain("spawn(");
		expect(tabSource).toContain("checkVspscriptForSetup()");
		expect(tabSource).toContain("await bridge.resolveVspscript()");
	});
});

const completion = ' AEROTUI_SCRIPT_RESULT:{"apiErrors":0} ';
for (const [label, output, expected] of [
 ["valid completion", completion, true],
 ["zero exit with only success words", "created saved exported successfully", false],
 ["API errors despite zero exit", 'AEROTUI_SCRIPT_RESULT:{"apiErrors":2}', false],
 ["duplicate completion", completion+"\n"+completion, false],
 ["malformed completion", 'AEROTUI_SCRIPT_RESULT:{"apiErrors":"0"}', false],
] as const) test(label, async () => {
 installFixture({vspscript: `#!/bin/sh\nprintf '%s\n' '${output}'\nexit 0\n`});
 const bridge=new VSPScriptBridge();
 const result=await bridge.executeScript(bridge.generateWingScript({name:"Test",span:4,rootChord:1}));
 expect(result.success).toBe(expected);
});

test("same PATH gains and loses an installed script executable",async()=>{
 installFixture({});const bridge=new VSPScriptBridge();
 expect(await bridge.resolveVspscript()).toBeNull();
 const path=join(root,"vspscript");writeFileSync(path,"#!/bin/sh\nexit 0\n",{mode:0o700});
 expect(await bridge.resolveVspscript()).toBe(path);
 rmSync(path);expect(await bridge.resolveVspscript()).toBeNull();expect(bridge.isAvailable()).toBe(false);
});
test("PATH change while lookup is running cannot publish the old path",async()=>{
 installFixture({which:SLOW_WHICH,vspscript:"#!/bin/sh\nexit 0\n"});
 const bridge=new VSPScriptBridge();const first=bridge.resolveVspscript();const second=bridge.resolveVspscript();
 const next=join(root,"next");mkdirSync(next);writeFileSync(join(next,"vspscript"),"#!/bin/sh\nexit 0\n",{mode:0o700});
 process.env.PATH=next+":/usr/bin";
 expect(await first).toBeNull();expect(await second).toBeNull();expect(bridge.isAvailable()).toBe(false);
 expect(await bridge.resolveVspscript()).toBe(join(next,"vspscript"));
});
test("nonexecutable explicit path is not available",async()=>{
 const path=join(root,"vspscript");writeFileSync(path,"unusable",{mode:0o600});
 const bridge=new VSPScriptBridge({vspscriptPath:path});
 expect(await bridge.resolveVspscript()).toBeNull();expect(bridge.isAvailable()).toBe(false);
});
test("cancelling one lookup does not cancel another reader",async()=>{
 installFixture({which:SLOW_WHICH,vspscript:"#!/bin/sh\nexit 0\n"});
 const bridge=new VSPScriptBridge();const controller=new AbortController();
 const cancelled=bridge.resolveVspscript(controller.signal);const independent=bridge.resolveVspscript();
 const timer=setTimeout(()=>controller.abort(),50);
 try {expect(await cancelled).toBeNull();expect(await independent).toBe(join(root,"vspscript"));}
 finally {clearTimeout(timer);controller.abort();await Promise.all([cancelled,independent]);}
});
test("executable replacement during a successful run invalidates its result",async()=>{
 const path=join(root,"vspscript"),started=join(root,"started");
 installFixture({vspscript:`#!/bin/sh\nprintf started > '${started}'\nsleep .2\nprintf '%s\n' '${completion}'\n`});
 const bridge=new VSPScriptBridge();const task=bridge.executeScript(bridge.generateWingScript({name:"Test",span:4,rootChord:1}));
 const deadline=Date.now()+2000;while(!await Bun.file(started).exists()){if(Date.now()>deadline)throw Error("not started");await Bun.sleep(10);}
 // Atomic replacement does not modify a shell script being read by its interpreter.
 rmSync(path);writeFileSync(path,"#!/bin/sh\nexit 1\n",{mode:0o700});
 const result=await task;expect(result.success).toBe(false);expect(result.stale).toBe(true);
});
for(const mode of ["cancel","timeout"] as const) test(`${mode} kills a TERM-resistant process and cleans its script`,async()=>{
 const python=Bun.which("python3");if(!python)throw Error("Python fixture runtime required");
 const marker=join(root,"pid");
 installFixture({vspscript:`#!${python}\nimport os,signal,time,pathlib,sys\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\npathlib.Path(${JSON.stringify(marker)}).write_text(str(os.getpid())+' '+sys.argv[-1])\ntime.sleep(30)\n`});
 const bridge=new VSPScriptBridge();const controller=new AbortController();
 const task=bridge.executeScript(bridge.generateWingScript({name:"Test",span:4,rootChord:1}),mode==="timeout"?500:3000,{signal:controller.signal});
 const deadline=Date.now()+2000;while(!await Bun.file(marker).exists()){if(Date.now()>deadline)throw Error("not started");await Bun.sleep(10);}
 const [pid,...parts]=readFileSync(marker,"utf8").split(" ");if(mode==="cancel")controller.abort();
 const result=await task;expect(result.success).toBe(false);
 expect(mode==="cancel"?result.execution?.cancelled:result.execution?.timedOut).toBe(true);
 expect(()=>process.kill(Number(pid),0)).toThrow();expect(await Bun.file(parts.join(" ")).exists()).toBe(false);
},5000);
test("pre-cancelled execution starts no process",async()=>{
 const marker=join(root,"started");installFixture({vspscript:`#!/bin/sh\ntouch '${marker}'\n`});
 const controller=new AbortController();controller.abort();
 const result=await new VSPScriptBridge().executeScript("int main(){return 0;}",1000,{signal:controller.signal});
 expect(result.success).toBe(false);expect(await Bun.file(marker).exists()).toBe(false);
});
test("output overflow fails even after a valid completion record",async()=>{
 const python=Bun.which("python3");if(!python)throw Error("Python required");
 installFixture({vspscript:`#!${python}\nprint(${JSON.stringify(completion)})\nprint('x'*1100000)\n`});
 const result=await new VSPScriptBridge().executeScript("int main(){return 0;}",3000);
 expect(result.success).toBe(false);expect(result.execution?.outputLimitExceeded).toBe(true);
 expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(1024*1024);
});
