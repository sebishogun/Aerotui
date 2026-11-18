import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";
import { SupervisorReceiptDecoder, type SupervisorReceipt } from "../../integrations/native-supervisor-protocol";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
linux("native owner retains live nested family after cleanup-failed and reaps late adoptee", async () => {
	expect(builder.prepareSupervisorOwnershipQuarantineTest, "missing fixed quarantine fault build").toBeFunction();
	const helper = await builder.prepareSupervisorOwnershipQuarantineTest("bun-linux-x64");
	const fixture = await builder.prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
	const workspace = await mkdtemp(join(tmpdir(), "native-owner-quarantine-"));
	let accepted = false;
	try {
		const result = Bun.spawnSync([fixture.executable, "ownership-driver", helper.executable, "quarantine"], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		expect(result.signalCode).toBeUndefined();
		expect(result.exitCode, result.stderr.toString()).toBe(0);
		const report = JSON.parse(result.stdout.toString()) as {
			helperPid: number; helperExitCode: number; driverEchild: boolean; driverAdopted: number;
			receiptHex: string; elapsedMs: number; quarantineObserved: boolean;
			liveAtRelease: boolean[]; retainedDuringFault: boolean; outputEof: boolean[]; receiptEof: boolean;
			quarantineObservedAtMs: number; releasedAtMs: number;
		};
		const frames: SupervisorReceipt[] = [];
		const decoder = new SupervisorReceiptDecoder(frame => frames.push(frame));
		decoder.push(Buffer.from(report.receiptHex, "hex"));
		expect(decoder.finish()).toMatchObject({ event: "cleanup-failed", reason: "resource",
			remainingDirect: null, quiescent: false });
		expect(frames.map(frame => frame.event)).toEqual(["ready", "started", "cleanup-failed"]);
		expect(report).toMatchObject({ helperExitCode: 0, driverEchild: true, driverAdopted: 0,
			quarantineObserved: true, liveAtRelease: [true, true], retainedDuringFault: true,
			outputEof: [true, true], receiptEof: true });
		expect(report.elapsedMs).toBeGreaterThan(4000);
		expect(report.elapsedMs).toBeLessThan(6500);
		const worker = JSON.parse(await readFile(join(workspace, "worker.identity"), "utf8")) as { pid: number };
		const intermediate = JSON.parse(await readFile(join(workspace, "intermediate.identity"), "utf8")) as { pid: number };
		const signals = (await readFile(join(workspace, "ownership-signals"), "utf8")).trim().split("\n")
			.map(line => line.split(" ").map(Number));
		const workerSignals = signals.filter(([, pid]) => pid === worker.pid);
		expect(workerSignals).toHaveLength(1);
		expect(workerSignals[0][2]).toBe(9); // Late adoptee gets KILL, not a renewed TERM grace.
		expect(workerSignals[0][3]).toBe(0);
		expect(workerSignals[0][0]).toBeGreaterThanOrEqual(report.releasedAtMs);
		for (const record of [intermediate, worker]) {
			await expect(readFile(`/proc/${record.pid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
		}
		await expect(readFile(`/proc/${report.helperPid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
		console.log(JSON.stringify({ nativeQuarantine: report, terminal: decoder.finish(), intermediate, worker, signals }));
		accepted = true;
	} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
}, 120000);

for (const mode of ["quarantine-broken-receipts", "quarantine-blocked-receipts"] as const) {
	linux(`post-fork ${mode} and control EOF retain ownership until independent release`, async () => {
		const helper = await builder.prepareSupervisorOwnershipQuarantineTest("bun-linux-x64");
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
				helperPid: number; helperExitCode: number; driverEchild: boolean; driverAdopted: number;
				receiptHex: string; elapsedMs: number; liveAtRelease: boolean[]; retainedDuringFault: boolean;
				receiptReaderClosed: boolean; receiptEof: boolean; postForkReceiptFault: boolean;
				controlClosed: boolean; prefillBytes: number; capacity: number; outputEof: boolean[];
			};
			expect(report).toMatchObject({ helperExitCode: 70, driverEchild: true, driverAdopted: 0,
				liveAtRelease: [true, true], retainedDuringFault: true, postForkReceiptFault: true,
				controlClosed: true, outputEof: [true, true],
				receiptReaderClosed: mode === "quarantine-broken-receipts",
				receiptEof: mode === "quarantine-blocked-receipts" });
			expect(report.elapsedMs).toBeGreaterThan(4000);
			expect(report.elapsedMs).toBeLessThan(6500);
			if (mode === "quarantine-blocked-receipts") {
				expect(report.capacity).toBeGreaterThan(0);
				expect(report.prefillBytes).toBe(report.capacity);
			} else expect(report.prefillBytes).toBe(0);
			const frames: SupervisorReceipt[] = [];
			const decoder = new SupervisorReceiptDecoder(frame => frames.push(frame));
			decoder.push(Buffer.from(report.receiptHex, "hex"));
			expect(frames.map(frame => frame.event)).toEqual(["ready", "started"]);
			expect(() => decoder.finish()).toThrow(/missing terminal/);
			const familyIdentities = new Array<{ pid: number }>(2);
			let index = 0;
			for (const name of ["intermediate.identity", "worker.identity"]) {
				const record = JSON.parse(await readFile(join(workspace, name), "utf8")) as { pid: number };
				await expect(readFile(`/proc/${record.pid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
				familyIdentities[index++] = record;
			}
			await expect(readFile(`/proc/${report.helperPid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
			const signals = await readFile(join(workspace, "ownership-signals"), "utf8");
			console.log(JSON.stringify({ nativePostForkReceiptFault: mode, report, familyIdentities, signalTrace: signals }));
			accepted = true;
		} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
	}, 120000);
}
