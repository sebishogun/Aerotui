import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readCalculixResults } from "../../../integrations/openvsp/calculix-results";

const golden = await readFile("src/__tests__/fixtures/calculix/unit-cube.frd", "utf8");

test("portable FRD: Fortran D exponents preserve numerical fields", () => {
	const parsed = readCalculixResults(golden.replace(/E(?=[+-]\d{2})/g, "D"));
	expect(parsed.results.get(2)!.disp).toEqual([0.001, 0, 0]);
	expect(parsed).toEqual(readCalculixResults(golden));
});
test("portable FRD: short ASCII node and connectivity records preserve results", () => {
	let elements = false;
	const short = golden.split("\n").map(line => {
		if (/^\s+(?:2C|3C|100C)/.test(line)) {
			elements = /^\s+3C/.test(line);
			return line.slice(0, 73) + "0";
		}
		if (line.startsWith(" -1")) return line.slice(0, 3) + String(Number(line.slice(3, 13))).padStart(5) + line.slice(13);
		if (elements && line.startsWith(" -2")) {
			const ids: string[] = [];
			for (let i = 3; i < line.trimEnd().length; i += 10) ids.push(String(Number(line.slice(i, i + 10))).padStart(5));
			return line.slice(0, 3) + ids.join("");
		}
		return line;
	}).join("\n");
	const parsed = readCalculixResults(short);
	expect(parsed.results.size).toBe(8);
	expect(parsed).toEqual(readCalculixResults(golden));
});
const input = `*NODE
1,0,0,0
2,1,0,0
3,1,2,0
4,0,2,0
5,0.5,0,0
6,1,1,0
7,0.5,2,0
8,0,1,0
*ELEMENT,TYPE=S8,ELSET=EALL
1,1,2,3,4,5,6,7,8
*MATERIAL,NAME=ELASTIC
*ELASTIC
10000000,0.3
*SHELL SECTION,ELSET=EALL,MATERIAL=ELASTIC
0.1
`;

async function scenario(body: string, frd = golden, options: { cancel?: "before" | "during"; timeout?: number; concurrent?: boolean; settings?: string; mesh?: string; includes?: Record<string, string> } = {}): Promise<{ result: { success: boolean; cancelled?: boolean; error?: string; frdPath?: string; maxDisp?: number }; prior: string; input: string; files: string[]; alive: boolean; secondPath?: string; deck?: string }> {
	const directory = await mkdtemp(join(tmpdir(), "aerotui ccx run "));
	try {
		await writeFile(join(directory, "mesh.inp"), options.mesh ?? input);
		for (const [name, text] of Object.entries(options.includes ?? {})) await writeFile(join(directory, name), text);
		await writeFile(join(directory, "mesh_solve.frd"), golden);
		const executable = join(directory, "fixture-ccx");
		await writeFile(executable, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
		await writeFile(`${executable}.frd`, frd);
		// Only executable discovery is isolated; the real solve, filesystem and
		// subprocess lifecycle run against an owned harmless executable.
		const script = `
import { mock } from "bun:test";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
mock.module(${JSON.stringify(resolve("src/integrations/scientific-executable.ts"))}, () => ({
  findScientificExecutable: async () => ({ state: "found", path: ${JSON.stringify(executable)} }),
  findScientificExecutableSync: () => ${JSON.stringify(executable)},
}));
const { solveCalculix } = await import(${JSON.stringify(resolve("src/integrations/openvsp/fea-solve.ts"))});
const controller = new AbortController();
const cancelling = (async () => {
  if (${JSON.stringify(options.cancel)} === "before") controller.abort();
  if (${JSON.stringify(options.cancel)} !== "during") return;
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (await stat(${JSON.stringify(executable + ".pid")}).then(() => true, () => false)) { controller.abort(); return; }
    await Bun.sleep(5);
  }
  throw new Error("Fixture never started");
})();
const run = () => solveCalculix(${JSON.stringify(join(directory, "mesh.inp"))}, ${options.settings ?? "{}"}, ${options.timeout ?? 2000}, controller.signal);
const [result, second] = await Promise.all([run(), ${options.concurrent ? "run()" : "undefined"}]);
await cancelling;
let alive = false;
const pid = await readFile(${JSON.stringify(executable + ".pid")}, "utf8").then(Number, () => 0);
if (pid) { try { process.kill(pid, 0); alive = true; } catch {} }
console.log(JSON.stringify({ result, secondPath: second?.frdPath, alive, deck: result.success ? await readFile(join(dirname(result.frdPath), "solve.inp"), "utf8") : undefined, prior: await readFile(${JSON.stringify(join(directory, "mesh_solve.frd"))}, "utf8"), input: await readFile(${JSON.stringify(join(directory, "mesh.inp"))}, "utf8"), files: await readdir(${JSON.stringify(directory)}) }));
`;
		const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 4000 });
		const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(code, stderr).toBe(0);
		return JSON.parse(stdout);
	} finally { await rm(directory, { recursive: true, force: true }); }
}

const posixTest = process.platform === "win32" ? test.skip : test;
posixTest("a failed CalculiX run cannot reuse an earlier result", async () => {
	const output = await scenario("exit 2");
	expect(output.result.success).toBe(false);
	expect(output.result.error).toContain("exit 2");
	expect(output.prior).toBe(golden);
	expect(output.input).toBe(input);
	expect(output.files.some(name => name.startsWith(".aerotui-calculix-"))).toBe(false);
});
posixTest("a zero-exit run with no new result cannot reuse an earlier result", async () => {
	const output = await scenario("exit 0");
	expect(output.result.success).toBe(false);
	expect(output.prior).toBe(golden);
});
posixTest("a failed run cannot accept even newly written numerical output", async () => {
	const output = await scenario('cp "$0.frd" "$2.frd"\nexit 3');
	expect(output.result.success).toBe(false);
	expect(output.result.error).toContain("exit 3");
});
for (const [name, corrupt] of [
	["missing displacement", golden.replace(/ -4 {2}DISP[\s\S]*? -3\n/, "")],
	["missing stress", golden.replace(/ -4 {2}STRESS[\s\S]*? -3\n/, "")],
	["truncated file", golden.replace(/ 9999\n$/, "")],
	["nonfinite displacement", golden.replace("1.00000E-03", "         NaN")],
	["different stress time", golden.replace(/(1PSTEP\s+2[\s\S]*?100CL {2}101 )1.000000000/, (_, prefix) => `${prefix}0.500000000`)],
	["missing displacement node", golden.replace(/( -4 {2}DISP[\s\S]*?)( -1[^\n]*\n)/, "$1")],
	["duplicate displacement node", golden.replace(/( -4 {2}DISP[\s\S]*?)( -1[^\n]*\n)/, "$1$2$2")],
	["incomplete connectivity", golden.replace("         7         8\n", "         7\n")],
	["nonfinite coordinate", golden.replace("1.00000E+00", "         NaN")],
	["unfinished stress block", golden.replace(/( -4 {2}STRESS[\s\S]*?) -3\n/, "$1")],
] as const) {
	posixTest(`solve rejects ${name}`, async () => {
		const output = await scenario('cp "$0.frd" "$2.frd"', corrupt);
		expect(output.result.success).toBe(false);
	});
}
posixTest("a completed result has its own path and preserves earlier results", async () => {
	const output = await scenario('cp "$0.frd" "$2.frd"');
	expect(output.result.success).toBe(true);
	expect(output.result.frdPath).not.toEndWith("mesh_solve.frd");
	expect(output.result.maxDisp).toBeGreaterThan(0);
	expect(output.prior).toBe(golden);
	expect(output.input).toBe(input);
});

for (const cancel of ["before", "during"] as const) {
	posixTest(`cancellation ${cancel} a solve cleans up before returning`, async () => {
		const output = await scenario('printf "%s" "$$" > "$0.pid"\nexec sleep 30', golden, { cancel });
		expect(output.result.success).toBe(false);
		expect(output.result.cancelled).toBe(true);
		expect(output.alive).toBe(false);
		expect(output.files.some(name => name.startsWith(".aerotui-calculix-"))).toBe(false);
	});
}
posixTest("timeout terminates the solver before returning", async () => {
	const output = await scenario('printf "%s" "$$" > "$0.pid"\nexec sleep 30', golden, { timeout: 80 });
	expect(output.result.error).toContain("timed out");
	expect(output.alive).toBe(false);
});
posixTest("an excessive solver log stops the run", async () => {
	const output = await scenario('exec head -c 2097152 /dev/zero');
	expect(output.result.success).toBe(false);
	expect(output.result.error).toContain("log exceeded");
});
for (const [name, body] of [
	["symlink", 'ln -s "$0.frd" "$2.frd"'],
	["FIFO", 'mkfifo "$2.frd"'],
	["oversized file", 'truncate -s 134217729 "$2.frd"'],
] as const) {
	posixTest(`solve rejects a result ${name}`, async () => {
		const output = await scenario(body);
		expect(output.result.success).toBe(false);
		expect(output.result.error).toContain("regular result");
	});
}
posixTest("concurrent solves retain separate accepted result paths", async () => {
	const output = await scenario('cp "$0.frd" "$2.frd"', golden, { concurrent: true });
	expect(output.result.success).toBe(true);
	expect(output.secondPath).toBeDefined();
	expect(output.secondPath).not.toBe(output.result.frdPath);
	expect(output.files.filter(name => name.startsWith(".aerotui-calculix-")).length).toBe(2);
});

for (const settings of ["{ load: NaN }", "{ loadDistribution: 'wrong' }", "{ rootLocation: 'sideways' }", "{ rootFraction: -1 }", "{ material: {name:'invalid',E:1,nu:0.6,rho:1,yield:1} }"]) {
	posixTest(`invalid solve settings fail before invoking the solver: ${settings}`, async () => {
		const output = await scenario('cp "$0.frd" "$2.frd"', golden, { settings });
		expect(output.result.success).toBe(false);
		expect(output.result.error).toContain("Invalid");
		expect(output.files.some(name => name.startsWith(".aerotui-calculix-"))).toBe(false);
	});
}
posixTest("a nonzero-load solve returning all-zero displacement is rejected (#371)", async () => {
	const allZero = golden.replace(/ 1\.00000E-03|-3\.00000E-04/g, " 0.00000E+00");
	const output = await scenario('cp "$0.frd" "$2.frd"', allZero);
	expect(output.result.success).toBe(false);
	expect(output.result.error).toContain("zero structural response");
});
posixTest("relative includes are expanded into the private standalone deck", async () => {
	const output = await scenario('cp "$0.frd" "$2.frd"', golden, { mesh: '*INCLUDE,INPUT="part.inp"', includes: { "part.inp": input } });
	expect(output.result.success).toBe(true);
	expect(output.deck).toContain("10000000,0.3");
	expect(output.deck).not.toContain("*INCLUDE");
});
posixTest("cyclic includes fail without creating solve files", async () => {
	const output = await scenario('cp "$0.frd" "$2.frd"', golden, { mesh: '*INCLUDE,INPUT="part.inp"', includes: { "part.inp": '*INCLUDE,INPUT="mesh.inp"' } });
	expect(output.result.error).toContain("cyclic");
	expect(output.files.some(name => name.startsWith(".aerotui-calculix-"))).toBe(false);
});
