import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";
import { SupervisorReceiptDecoder, type SupervisorReceipt } from "../../integrations/native-supervisor-protocol";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
async function identity(pid: number) {
	try {
		const text = await readFile(`/proc/${pid}/stat`, "utf8");
		return text.slice(text.lastIndexOf(")") + 2).split(" ")[19];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}
linux("outer driver rejects a helper that abandons the fixed family", async () => {
	expect(builder.prepareSupervisorOwnershipFamilyTest, "missing isolated finite family driver").toBeFunction();
	const fixture = await builder.prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
	const workspace = await mkdtemp(join(tmpdir(), "native-owner-abandoned-negative-"));
	let accepted = false;
	try {
		const helper = join(workspace, "abandon-helper");
		const quoted = `'${fixture.executable.replace(/'/g, "'\\''")}'`;
		await writeFile(helper, "#!/bin/sh\nprintf '%s\\n' '{\"abi\":1,\"event\":\"ready\"}' >&4\n"
			+ "IFS= read -r request <&3\nexec 3<&- 4>&-\n"
			+ `exec ${quoted} double-fork\n`, { mode: 0o700 });
		const result = Bun.spawnSync([fixture.executable, "ownership-driver", helper, "double-fork"], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		expect(result.signalCode).toBeUndefined();
		expect(result.exitCode).toBe(1);
		expect(result.stderr.toString()).toContain("helper lost family ownership to outer subreaper");
		expect(result.stdout.length).toBe(0);
		for (const name of ["intermediate.identity", "worker.identity"]) {
			const record = JSON.parse(await readFile(join(workspace, name), "utf8")) as { pid: number };
			expect(await identity(record.pid)).toBeNull();
		}
		console.log(JSON.stringify({ ownershipDriverNegative: "abandoned-family",
			exitCode: result.exitCode, stderr: result.stderr.toString(), familyRetired: true }));
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 120000);

linux("adopted completed children are reaped while the root remains live", async () => {
	const helper = await builder.prepareSupervisor("bun-linux-x64");
	const fixture = await builder.prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
	const workspace = await mkdtemp(join(tmpdir(), "native-owner-running-reap-"));
	let accepted = false;
	try {
		const result = Bun.spawnSync([fixture.executable, "ownership-driver", helper.executable, "running-reap"], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		expect(result.signalCode).toBeUndefined();
		expect(result.exitCode, result.stderr.toString()).toBe(0);
		const report = JSON.parse(result.stdout.toString()) as {
			helperPid: number; helperExitCode: number; runningOrphansRetired: boolean; driverEchild: boolean;
			driverAdopted: number; elapsedMs: number; receiptHex: string;
		};
		console.log(JSON.stringify({ runningRootReapControl: report, workspace }));
		expect(report.runningOrphansRetired).toBe(true);
		expect(report.helperExitCode).toBe(0);
		expect(report.elapsedMs).toBeLessThan(5000);
		expect(report.driverAdopted).toBe(0);
		expect(report.driverEchild).toBe(true);
		const decoder = new SupervisorReceiptDecoder();
		decoder.push(Buffer.from(report.receiptHex, "hex"));
		expect(decoder.finish()).toMatchObject({ event: "settled", reason: "exit", exitCode: 7,
			reaped: 34, quiescent: true, drained: true });
		const workerIdentities = new Array<{ pid: number; start: string }>(32);
		for (let i = 0; i < 32; i++) {
			const record = JSON.parse(await readFile(join(workspace, `running-worker-${i}.identity`), "utf8")) as { pid: number; start: string };
			expect(await identity(record.pid)).toBeNull();
			workerIdentities[i] = record;
		}
		expect(await identity(report.helperPid)).toBeNull();
		console.log(JSON.stringify({ runningRootIdentity: JSON.parse(await readFile(join(workspace, "running-root.identity"), "utf8")),
			workerIdentities }));
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 120000);
for (const mode of ["double-fork", "nested-subreaper"] as const) {
	linux(`independent native ownership driver retires ${mode} family`, async () => {
		expect(builder.prepareSupervisorOwnershipFamilyTest, "missing isolated finite family driver").toBeFunction();
		const helper = await builder.prepareSupervisor("bun-linux-x64");
		const fixture = await builder.prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
		const workspace = await mkdtemp(join(tmpdir(), `native-owner-${mode}-`));
		let accepted = false;
		try {
			const result = Bun.spawnSync([fixture.executable, "ownership-driver", helper.executable, mode], {
				cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
				timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
				env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
					TMPDIR: workspace, AEROTUI_HOME: workspace },
			});
			expect(result.signalCode).toBeUndefined();
			expect(result.exitCode, result.stderr.toString()).toBe(0);
			const report = JSON.parse(result.stdout.toString()) as {
				helperPid: number; helperExitCode: number; helperReaped: boolean;
				driverEchild: boolean; driverAdopted: number; outputEof: boolean[];
				receiptEof: boolean; receiptHex: string; elapsedMs: number;
			};
			const frames: SupervisorReceipt[] = [];
			const decoder = new SupervisorReceiptDecoder(frame => frames.push(frame));
			decoder.push(Buffer.from(report.receiptHex, "hex"));
			expect(decoder.finish()).toMatchObject({ event: "settled", reason: "exit", exitCode: 7,
				signal: null, reaped: 3, quiescent: true, drained: true });
			expect(report).toMatchObject({ helperReaped: true, helperExitCode: 0, driverEchild: true,
				driverAdopted: 0, outputEof: [true, true], receiptEof: true });
			expect(report.elapsedMs).toBeLessThan(5000); // Excludes every independent 8s fixture watchdog.
			expect(existsSync(join(workspace, "worker-expired"))).toBe(false);
			const familyIdentities = new Array<{ pid: number; group: number; start: string }>(2);
			let index = 0;
			for (const name of ["intermediate.identity", "worker.identity"]) {
				const record = JSON.parse(await readFile(join(workspace, name), "utf8")) as {
					pid: number; group: number; start: string;
				};
				expect(record.pid).toBeGreaterThan(0);
				expect(record.start).toMatch(/^\d+$/);
				expect(await identity(record.pid)).toBeNull();
				familyIdentities[index++] = record;
			}
			expect(await identity(report.helperPid)).toBeNull();
			expect(frames.map(frame => frame.event)).toEqual(["ready", "started", "settled"]);
			console.log(JSON.stringify({ nativeOwnershipFamily: mode, report, familyIdentities, terminal: decoder.finish() }));
			accepted = true;
		} finally {
			// The native driver is a separate subreaper with finite fixture
			// backstops. Never kill a live helper or delete failure evidence here.
			if (accepted) await rm(workspace, { recursive: true, force: true });
		}
	}, 120000);
}
