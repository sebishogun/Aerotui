import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

let root = "";
const modulePath = resolve("src/integrations/openvsp/display-fix.ts");
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const fixtureTest = process.platform === "win32" ? test.skip : test;
const linuxTest = process.platform === "linux" ? test : test.skip;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "vsp-display-"));
	await writeFile(join(root, "xrandr"), "#!/bin/sh\nsleep 0.15\nprintf 'Screen 0: 1920x1080+0+0\\n'\n", { mode: 0o755 });
	await writeFile(join(root, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
	await mkdir(join(root, "home"));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function run(script: string, extra: Record<string, string> = {}): Promise<string> {
	const child = Bun.spawn([process.execPath, "-e", `const display = await import(${JSON.stringify(modulePath)}); ${script}`], {
		env: { PATH: `${root}:${process.env.PATH ?? "/usr/bin:/bin"}`, HOME: join(root, "home"), DISPLAY: ":987", TMPDIR: root, ...extra },
		stdout: "pipe", stderr: "pipe",
	});
	const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect(code, errors).toBe(0);
	return output.trim();
}

linuxTest("display discovery leaves the event loop free", async () => {
	const output = await run(`let ticks=0; const timer=setInterval(()=>ticks++,5); const info=await display.detectDisplay(); clearInterval(timer); console.log(JSON.stringify({ticks,info}));`);
	const result = JSON.parse(output);
	expect(result.ticks).toBeGreaterThan(0);
	expect(result.info.resolution).toEqual({ width: 1920, height: 1080 });
});

fixtureTest("a generated launcher excludes unrelated environment secrets", async () => {
	const output = await run(`const script=await display.generateLaunchScript("/fake/vsp"); console.log(script.includes("synthetic-private-sentinel"));`, { AEROTUI_TEST_SECRET: "synthetic-private-sentinel" });
	expect(output).toBe("false");
});

fixtureTest("a launcher preserves hostile literals and arguments without executing substitutions", async () => {
	const executable = join(root, "fake gui ' $(true)");
	const outputPath = join(root, "args.json");
	await writeFile(executable, `#!/bin/sh\nprintf '%s\\n' "$1" > ${quote(outputPath)}\n`, { mode: 0o755 });
	const marker = join(root, "substitution-ran");
	const argument = "a model ' with spaces.vsp3";
	const code = `const script=await display.generateLaunchScript(${JSON.stringify(executable)}, {env:{VSP_LITERAL:${JSON.stringify(`$(touch ${quote(marker)})`)}}}); await Bun.write(${JSON.stringify(join(root, "launch.sh"))},script); const child=Bun.spawn(["bash",${JSON.stringify(join(root, "launch.sh"))},${JSON.stringify(argument)}],{stdout:"ignore",stderr:"ignore"}); console.log(await child.exited);`;
	expect(await run(code)).toBe("0");
	expect(await readFile(outputPath, "utf8")).toBe(`${argument}\n`);
	expect(await Bun.file(marker).exists()).toBe(false);
});

fixtureTest("launcher installation creates an owner-only file and missing parent directories", async () => {
	const path = await run(`console.log(await display.installLaunchScript("/fake/vsp"));`);
	expect(path).toBe(join(root, "home", ".local", "bin", "aerotui-vsp"));
	expect((await stat(path)).mode & 0o777).toBe(0o700);
});

linuxTest("display discovery times out and falls back to finite defaults", async () => {
	await writeFile(join(root, "xrandr"), "#!/bin/sh\nexec sleep 10\n", { mode: 0o755 });
	const result = JSON.parse(await run(`const start=performance.now(); const info=await display.detectDisplay({timeoutMs:25}); console.log(JSON.stringify({info,ms:performance.now()-start}));`, { GDK_SCALE: "NaN" }));
	expect(result.ms).toBeLessThan(1000);
	expect(result.info.scaleFactor).toBe(1);
	expect(result.info.resolution).toEqual({ width: 1920, height: 1080 });
});

linuxTest("cancellation during display discovery prevents GUI launch", async () => {
	const marker = join(root, "launched");
	const executable = join(root, "vsp");
	await writeFile(executable, `#!/bin/sh\ntouch ${quote(marker)}\n`, { mode: 0o755 });
	const output = await run(`const controller=new AbortController(); setTimeout(()=>controller.abort(),10); try {await display.launchVSPWithFixes(${JSON.stringify(executable)},[],{signal:controller.signal}); console.log("launched");} catch(error) {console.log(error.message);}`);
	expect(output).toBe("OpenVSP launch cancelled");
	expect(await Bun.file(marker).exists()).toBe(false);
});

fixtureTest("an already cancelled launch never starts the GUI", async () => {
	const marker = join(root, "launched");
	const executable = join(root, "vsp");
	await writeFile(executable, `#!/bin/sh\ntouch ${quote(marker)}\n`, { mode: 0o755 });
	const output = await run(`const controller=new AbortController(); controller.abort(); try {await display.launchVSPWithFixes(${JSON.stringify(executable)},[],{signal:controller.signal}); console.log("launched");} catch(error) {console.log(error.message);}`);
	expect(output).toBe("OpenVSP launch cancelled");
	expect(await Bun.file(marker).exists()).toBe(false);
});

fixtureTest("missing GUI launch rejects cleanly", async () => {
	const output = await run(`try {await display.launchVSPWithFixes(${JSON.stringify(join(root, "absent-vsp"))}); console.log("launched");} catch(error) {console.log(error.code);}`);
	expect(output).toBe("ENOENT");
});

fixtureTest("a generated launcher uses the display of its execution session", async () => {
	const executable = join(root, "vsp");
	const output = join(root, "display.txt");
	await writeFile(executable, `#!/bin/sh\nprintf '%s' "$DISPLAY" > ${quote(output)}\n`, { mode: 0o755 });
	await run(`await Bun.write(${JSON.stringify(join(root, "launch.sh"))},display.generateLaunchScript(${JSON.stringify(executable)})); const child=Bun.spawn(["bash",${JSON.stringify(join(root, "launch.sh"))}],{env:{...process.env,DISPLAY:":999"},stdout:"ignore",stderr:"ignore"}); await child.exited;`, { WAYLAND_DISPLAY: "wayland-test" });
	expect(await readFile(output, "utf8")).toBe(":999");
});

fixtureTest("delayed window resizing targets only the launched GUI process", async () => {
	const executable = join(root, "vsp");
	const pidPath = join(root, "gui.pid");
	const actions = join(root, "window-actions");
	await writeFile(executable, `#!/bin/sh\nprintf '%s' "$$" > ${quote(pidPath)}\nexec sleep 3\n`, { mode: 0o755 });
	await writeFile(join(root, "wmctrl"), `#!/bin/sh\nif [ "$1" = "-lp" ]; then\n printf '0x000001 0 999999 localhost Vehicle Sketch Pad\\n'\n printf '0x000002 0 %s localhost Vehicle Sketch Pad\\n' "$(cat ${quote(pidPath)})"\nelse\n printf '%s\\n' "$*" >> ${quote(actions)}\nfi\n`, { mode: 0o755 });
	await run(`const proc=await display.launchVSPWithFixes(${JSON.stringify(executable)},[],{geometry:"800x600+1+2"}); await new Promise(resolve=>proc.once("exit",resolve));`);
	expect(await readFile(actions, "utf8")).toBe("-i -r 0x000002 -e 0,1,2,800,600\n");
}, 10000);

fixtureTest("failed launcher replacement preserves existing data and removes its temporary file", async () => {
	const bin = join(root, "home", ".local", "bin");
	const target = join(bin, "aerotui-vsp");
	await mkdir(target, { recursive: true });
	await writeFile(join(target, "keep"), "unchanged");
	const output = await run(`try {await display.installLaunchScript("/fake/vsp"); console.log("installed");} catch {console.log("failed");}`);
	expect(output).toBe("failed");
	expect(await readFile(join(target, "keep"), "utf8")).toBe("unchanged");
	const { readdir } = await import("node:fs/promises");
	expect(await readdir(bin)).toEqual(["aerotui-vsp"]);
});
