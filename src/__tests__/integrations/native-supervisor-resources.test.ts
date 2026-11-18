import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";
import { SupervisorReceiptDecoder } from "../../integrations/native-supervisor-protocol";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
for (const [mode, workers, reaped, prefix] of [
	["registry-overflow", 257, 259, "running-worker"],
	["cumulative-reaps", 1025, 1026, "cumulative-worker"],
] as const) {
	linux(`production ownership resource gate: ${mode}`, async () => {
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
				helperPid: number; helperExitCode: number; driverEchild: boolean;
				driverAdopted: number; outputEof: boolean[]; receiptEof: boolean; elapsedMs: number; receiptHex: string;
			};
			expect(report).toMatchObject({ helperExitCode: 0, driverEchild: true, driverAdopted: 0,
				outputEof: [true, true], receiptEof: true });
			expect(report.elapsedMs).toBeLessThan(7000); // Excludes all eight-second fixture expiries.
			const decoder = new SupervisorReceiptDecoder();
			decoder.push(Buffer.from(report.receiptHex, "hex"));
			expect(decoder.finish()).toMatchObject({ event: "settled", reason: "resource",
				exitCode: 7, signal: null, reaped, quiescent: true, drained: true });
			const workerIdentities = new Array<{ pid: number; start: string }>(workers);
			for (let i = 0; i < workers; i++) {
				const record = JSON.parse(await readFile(join(workspace, `${prefix}-${i}.identity`), "utf8")) as {
					pid: number; start: string;
				};
				expect(record.start).toMatch(/^\d+$/);
				await expect(readFile(`/proc/${record.pid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
				workerIdentities[i] = record;
			}
			await expect(readFile(`/proc/${report.helperPid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
			console.log(JSON.stringify({ nativeProductionResource: mode, workers, workerIdentities,
				report, terminal: decoder.finish() }));
			accepted = true;
		} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
	}, 120000);
}
