import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHostDependencyProbe, getHostDependencyReport, type HostProbeOptions } from "../../integrations/deps/host-probe";
import { runCommandTreeArgv, type RunCommandTreeArgvOptions, type RunCommandTreeResult } from "../../integrations/process-runner";

const detect = { mode: "detect" as const, signal: new AbortController().signal };
const verify = { ...detect, mode: "verify" as const };
const success = (stdout = ""): RunCommandTreeResult => ({ success: true, stdout, stderr: "", output: stdout, code: 0, signal: null, timedOut: false, cancelled: false, outputLimitExceeded: false, spawnFailed: false });
const polar = ` XFOIL Version 6.99
 alpha CL CD CDp CM Top_Xtr Bot_Xtr
 ----- ------ -------- -------- -------- -------- --------
 2.000 0.2140 0.0060 0.0010 -0.0020 0.45 0.65
`;
const displacement = ` S T E P 1
 INCREMENT 1
 displacements (vx,vy,vz) for set TIP and time 0.1000000E+01
 2 1.000000E-03 0.000000E+00 0.000000E+00
 3 1.000000E-03 -3.000000E-04 0.000000E+00
 6 1.000000E-03 0.000000E+00 -3.000000E-04
 7 1.000000E-03 -3.000000E-04 -3.000000E-04
`;
let directory: string;
let executable: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "aerotui-science-fixture-")); executable = join(directory, "tool"); await writeFile(executable, "synthetic executable", { mode: 0o700 }); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
function hooks(run: (command: RunCommandTreeArgvOptions) => Promise<RunCommandTreeResult>): HostProbeOptions {
	return { run, scientific: { select: async () => ({ state: "found", path: executable }) } };
}

test("scientific detection reports paths without invoking calculations", async () => {
	let calls = 0;
	const probe = createHostDependencyProbe(hooks(async () => { calls++; return success(); }));
	for (const id of ["xfoil", "calculix"] as const) {
		const status = await probe(id, detect);
		expect(status.state).toBe("detected");
		expect(status.path).toBe(executable);
	}
	expect(calls).toBe(0);
});

test("XFOIL verification requires its requested finite viscous polar point", async () => {
	let command: RunCommandTreeArgvOptions | undefined;
	const probe = createHostDependencyProbe(hooks(async call => { command = call; await writeFile(join(call.cwd!, "probe.pol"), polar); return success("XFOIL Version 6.99"); }));
	const status = await probe("xfoil", verify);
	expect(status.state).toBe("operational");
	expect(command?.input).toContain("ALFA 2");
	expect(command?.env?.DISPLAY).toBeUndefined();
	expect(command?.env?.WAYLAND_DISPLAY).toBeUndefined();
	expect(await Bun.file(join(command!.cwd!, "probe.pol")).exists()).toBe(false);
});

test("XFOIL accepts the real 6.99 polar layout with transition indices", async () => {
	const actualLayout = polar.replace("Top_Xtr Bot_Xtr", "Top_Xtr Bot_Xtr Top_Itr Bot_Itr").replace("0.45 0.65", "0.45 0.65 33.8301 150.7604");
	const probe = createHostDependencyProbe(hooks(async call => { await writeFile(join(call.cwd!, "probe.pol"), actualLayout); return success(); }));
	expect((await probe("xfoil", verify)).state).toBe("operational");
});

for (const [name, output] of [["missing", undefined], ["wrong alpha", polar.replace("2.000", "3.000")], ["nonfinite drag", polar.replace("0.0060", "NaN")], ["duplicate points", polar + " 2.000 0.2140 0.0060 0.0010 -0.0020 0.45 0.65\n"]] as const) {
	test(`XFOIL exit zero with ${name} output is not operational`, async () => {
		const probe = createHostDependencyProbe(hooks(async call => { if (output !== undefined) await writeFile(join(call.cwd!, "probe.pol"), output); return success(); }));
		expect((await probe("xfoil", verify)).state).toBe("broken");
	});
}

test("XFOIL convergence failure cannot pass with a leftover polar point", async () => {
	const probe = createHostDependencyProbe(hooks(async call => { await writeFile(join(call.cwd!, "probe.pol"), polar); return success("VISCAL:  Convergence failed"); }));
	expect((await probe("xfoil", verify)).state).toBe("broken");
});

test("CalculiX verification checks the owned elastic cube displacement", async () => {
	let workingDirectory: string | undefined;
	const probe = createHostDependencyProbe(hooks(async call => { workingDirectory = call.cwd; expect(call.args).toEqual([executable, "-i", "probe"]); expect(await Bun.file(join(call.cwd!, "probe.inp")).text()).toContain("TYPE=C3D8"); await writeFile(join(call.cwd!, "probe.dat"), displacement); return success("CalculiX Version 2.23\nJob finished"); }));
	const status = await probe("calculix", verify);
	expect(status.state).toBe("operational");
	expect(await Bun.file(join(workingDirectory!, "probe.inp")).exists()).toBe(false);
});

for (const [name, output] of [["missing", undefined], ["zero response", displacement.replaceAll("1.000000E-03", "0.000000E+00")], ["wrong increment", displacement.replace("0.1000000E+01", "0.5000000E+00")], ["incomplete nodes", displacement.replace(/\n 7[^\n]*/, "")], ["duplicate nodes", displacement.replace("\n 7", "\n 6")]] as const) {
	test(`CalculiX exit zero with ${name} results is not operational`, async () => {
		const probe = createHostDependencyProbe(hooks(async call => { if (output !== undefined) await writeFile(join(call.cwd!, "probe.dat"), output); return success(); }));
		expect((await probe("calculix", verify)).state).toBe("broken");
	});
}

test("scientific timeout retains presence and remains inconclusive", async () => {
	const probe = createHostDependencyProbe(hooks(async () => ({ ...success(), success: false, timedOut: true })));
	const status = await probe("xfoil", verify);
	expect(status.state).toBe("not-checked");
	expect(status.path).toBe(executable);
});

test("scientific executable replacement during a passing calculation rejects stale evidence", async () => {
	const probe = createHostDependencyProbe(hooks(async call => { await writeFile(join(call.cwd!, "probe.dat"), displacement); await writeFile(executable, "replacement of different size"); return success(); }));
	expect((await probe("calculix", verify)).state).toBe("not-checked");
});

(process.platform === "win32" ? test.skip : test)("scientific cancellation reaps the owned process before removing its directory", async () => {
	await writeFile(executable, "#!/bin/sh\ncat >/dev/null\necho $$\nexec sleep 10\n", { mode: 0o700 });
	const controller = new AbortController();
	let workingDirectory: string | undefined;
	let pid = 0;
	const probe = createHostDependencyProbe(hooks(command => { workingDirectory = command.cwd; return runCommandTreeArgv({ ...command, onOutput: output => { pid = Number(output.trim()); controller.abort(); } }); }));
	const status = await probe("xfoil", { ...verify, signal: controller.signal });
	expect(status.state).toBe("not-checked");
	expect(pid).toBeGreaterThan(0);
	expect(() => process.kill(pid, 0)).toThrow();
	expect(await Bun.file(join(workingDirectory!, "probe.pol")).exists()).toBe(false);
});

test("the shared report includes operational structural evidence", async () => {
	const report = await getHostDependencyReport({ dependencies: ["calculix"], mode: "verify" }, hooks(async command => { await writeFile(join(command.cwd!, "probe.dat"), displacement); return success(); }));
	expect(report.dependencies.calculix.state).toBe("operational");
});

test("default XFOIL report selection honors a configured path and never hides its absence", async () => {
	const previous = process.env.XFOIL_PATH;
	try {
		process.env.XFOIL_PATH = executable;
		const present = await getHostDependencyReport({ dependencies: ["xfoil"] });
		expect(present.dependencies.xfoil.state).toBe("detected");
		expect(present.dependencies.xfoil.path).toBe(executable);
		process.env.XFOIL_PATH = join(directory, "missing");
		const missing = await getHostDependencyReport({ dependencies: ["xfoil"] });
		expect(missing.dependencies.xfoil.state).toBe("missing");
	} finally {
		if (previous === undefined) delete process.env.XFOIL_PATH;
		else process.env.XFOIL_PATH = previous;
	}
});
