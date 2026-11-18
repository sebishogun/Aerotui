import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as builder from "../../../scripts/native-supervisor";
import { fileHash } from "../../../scripts/native-opentui";
import { SupervisorReceiptDecoder, type SupervisorReceipt } from "../../integrations/native-supervisor-protocol";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
let wrapperHash: Promise<string> | undefined;
const cases = [
	{ name: "proc-open-denied", selector: 1, operation: 1, error: 13, persistent: true },
	{ name: "proc-read-denied", selector: 2, operation: 2, error: 5, persistent: true },
	{ name: "pidfd-open-denied", selector: 3, operation: 3, error: 13, persistent: true },
	{ name: "pidfd-open-esrch-once", selector: 4, operation: 3, error: 3, persistent: false },
	{ name: "pidfd-open-eintr-once", selector: 5, operation: 3, error: 4, persistent: false },
	{ name: "signal-term-denied", selector: 6, operation: 4, error: 1, persistent: false },
] as const;
interface FaultObservation {
	sequence: number; selector: number; operation: number; error: number; pid: number; fd: number; timestampMs: number;
}
function decodeFaultTrace(bytes: Buffer): FaultObservation[] {
	expect(bytes.length).toBeGreaterThan(0);
	expect(bytes.length).toBeLessThanOrEqual(8192);
	expect(bytes.length % 32).toBe(0);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const result = new Array<FaultObservation>(bytes.length / 32);
	for (let offset = 0, i = 0; offset < bytes.length; offset += 32, i++) {
		expect(view.getUint32(offset, true)).toBe(0xa3e00101);
		const tag = view.getUint32(offset + 4, true);
		expect(tag >>> 16).toBe(i + 1);
		result[i] = { sequence: tag >>> 16, selector: tag & 0xffff, operation: view.getUint32(offset + 8, true),
			error: view.getUint32(offset + 12, true), pid: view.getInt32(offset + 16, true),
			fd: view.getInt32(offset + 20, true),
			timestampMs: view.getUint32(offset + 24, true) + view.getUint32(offset + 28, true) * 4294967296 };
		if (i > 0) expect(result[i].timestampMs).toBeGreaterThanOrEqual(result[i - 1].timestampMs);
	}
	return result;
}
test("primitive trace rejects backward timestamps after a valid positive control", () => {
	const bytes = Buffer.alloc(96);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let i = 0; i < 3; i++) {
		const offset = i * 32;
		view.setUint32(offset, 0xa3e00101, true);
		view.setUint32(offset + 4, ((i + 1) << 16) | 1, true);
		view.setUint32(offset + 8, i === 2 ? 7 : i === 0 ? 0 : 3, true);
		view.setInt32(offset + 16, 33, true);
		view.setInt32(offset + 20, -1, true);
		view.setUint32(offset + 24, 100 + i, true);
	}
	expect(decodeFaultTrace(bytes).map(row => row.timestampMs)).toEqual([100, 101, 102]);
	view.setUint32(32 + 24, 99, true);
	expect(() => decodeFaultTrace(bytes)).toThrow();
});
for (const fault of cases) {
	linux(`real ownership with injected ${fault.name}`, async () => {
		expect(builder.prepareSupervisorOwnershipFaultTest, "missing fixed ownership primitive preparation").toBeFunction();
		const helper = await builder.prepareSupervisorOwnershipFaultTest("bun-linux-x64", fault.name);
		expect(helper.executable).toContain("supervisor-ownership-primitive-test-");
		const manifest = JSON.parse(await readFile(join(dirname(helper.executable), "manifest.json"), "utf8"));
		expect(manifest.recipe).toMatchObject({ purpose: "test-only-ownership-primitive",
			ownershipFault: { name: fault.name, selector: fault.selector } });
		expect(manifest.recipe.ownershipWrapperSha256).toBe(await (wrapperHash ??=
			fileHash(join(import.meta.dir, "../fixtures/native-supervisor-ownership-primitive.c"))));
		const fixture = await builder.prepareSupervisorOwnershipFamilyTest("bun-linux-x64");
		const workspace = await mkdtemp(join(tmpdir(), `native-owner-${fault.name}-`));
		let accepted = false;
		try {
			const result = Bun.spawnSync([fixture.executable, "ownership-driver", helper.executable,
				fault.persistent ? "quarantine" : "nested-subreaper"], {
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
				releasedAtMs: number;
			};
			expect(report).toMatchObject({ helperExitCode: 0, driverEchild: true, driverAdopted: 0,
				outputEof: [true, true], receiptEof: true });
			const frames: SupervisorReceipt[] = [];
			const decoder = new SupervisorReceiptDecoder(frame => frames.push(frame));
			decoder.push(Buffer.from(report.receiptHex, "hex"));
			const terminal = decoder.finish();
			if (fault.persistent) {
				expect(terminal).toMatchObject({ event: "cleanup-failed", reason: "resource",
					remainingDirect: null, quiescent: false });
				expect(report).toMatchObject({ quarantineObserved: true, liveAtRelease: [true, true], retainedDuringFault: true });
				expect(report.elapsedMs).toBeGreaterThan(4000);
				expect(report.elapsedMs).toBeLessThan(6500);
				expect(frames.map(frame => frame.event)).toEqual(["ready", "started", "cleanup-failed"]);
			} else {
				expect(terminal).toMatchObject({ event: "settled", reason: fault.name === "signal-term-denied" ? "resource" : "exit",
					exitCode: 7, signal: null, reaped: 3, quiescent: true, drained: true });
				expect(report.elapsedMs).toBeLessThan(5000);
				expect(frames.map(frame => frame.event)).toEqual(["ready", "started", "settled"]);
			}
			const identities = new Array<{ pid: number; start: string }>(2);
			let i = 0;
			for (const name of ["intermediate.identity", "worker.identity"]) {
				const record = JSON.parse(await readFile(join(workspace, name), "utf8")) as { pid: number; start: string };
				expect(record.start).toMatch(/^\d+$/);
				await expect(readFile(`/proc/${record.pid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
				identities[i++] = record;
			}
			await expect(readFile(`/proc/${report.helperPid}/stat`)).rejects.toMatchObject({ code: "ENOENT" });
			const trace = decodeFaultTrace(await readFile(join(workspace, "ownership-fault-trace")));
			expect(trace.every(row => row.selector === fault.selector)).toBe(true);
			const completed = trace.filter(row => row.operation === 7);
			expect(completed).toHaveLength(1);
			expect(trace.at(-1)).toBe(completed[0]);
			expect(completed[0]).toMatchObject({ error: 0, pid: report.helperPid });
			const target = fault.operation <= 2 ? report.helperPid : identities[0].pid;
			const activation = trace.filter(row => row.operation === fault.operation
				&& row.error === fault.error && row.pid === target);
			expect(activation.length, "selector must actually refuse the intended owned primitive").toBeGreaterThan(0);
			const stops = trace.filter(row => row.operation === 0);
			expect(stops).toHaveLength(1);
			expect(stops[0].pid).toBe(report.helperPid);
			if (fault.persistent) {
				expect(activation.some(row => row.timestampMs < report.releasedAtMs)).toBe(true);
				expect(trace.some(row => row.operation === fault.operation && row.error === 0
					&& row.pid === target && row.timestampMs >= report.releasedAtMs)).toBe(true);
			}
			if (fault.name === "proc-read-denied") {
				const reuse = trace.filter(row => row.operation === 5);
				expect(reuse).toHaveLength(1);
				expect(reuse[0].error).toBe(0);
				expect(reuse[0].fd).toBe(activation[0].fd);
				expect(reuse[0].timestampMs).toBeLessThan(report.releasedAtMs);
			}
			if (fault.name === "pidfd-open-esrch-once" || fault.name === "pidfd-open-eintr-once") {
				expect(activation).toHaveLength(1);
				expect(trace.some(row => row.operation === 3 && row.error === 0
					&& row.pid === target && row.timestampMs >= activation[0].timestampMs)).toBe(true);
			}
			if (fault.name === "signal-term-denied") {
				const kill = trace.find(row => row.operation === 6 && row.error === 0 && row.pid === identities[0].pid);
				expect(kill, "intermediate needs an actual successful pidfd KILL").toBeDefined();
				expect(kill!.timestampMs - stops[0].timestampMs).toBeGreaterThanOrEqual(1000);
				expect(kill!.timestampMs - stops[0].timestampMs).toBeLessThan(1500);
				const workerSignals = trace.filter(row => (row.operation === 4 || row.operation === 6) && row.pid === identities[1].pid);
				expect(workerSignals).toHaveLength(1);
				expect(workerSignals[0]).toMatchObject({ operation: 6, error: 0 });
				expect(workerSignals[0].timestampMs).toBeGreaterThanOrEqual(kill!.timestampMs);
				expect(workerSignals[0].timestampMs - kill!.timestampMs).toBeLessThan(250);
			}
			console.log(JSON.stringify({ nativePrimitiveFault: fault, helper, report, terminal, trace, identities }));
			accepted = true;
		} finally { if (accepted) await rm(workspace, { recursive: true, force: true }); }
	}, 120000);
}
