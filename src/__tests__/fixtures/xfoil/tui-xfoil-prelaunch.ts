/** Test-only owner for the real TUI mounted in a private PTY. */
import { writeSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { XfoilWrapper, type XfoilRequestOptions } from "../../../analysis/xfoil/wrapper";
import { SupervisorOutputCapture } from "../../../integrations/native-supervisor-output";
import { SupervisorReceiptDecoder, type TerminalReceipt } from "../../../integrations/native-supervisor-protocol";
import { state } from "../../../tui/stores/appStore";

const eventsFd = Number(process.env.AEROTUI_TEST_PTY_EVENTS_FD);
if (!Number.isInteger(eventsFd) || eventsFd < 3) throw new Error("TUI prelaunch fixture requires a private event pipe");
const observe = (event: string, fields: object = {}): void => {
	writeSync(eventsFd, `${JSON.stringify({ event, at: performance.now(), ...fields })}\n`);
};
const usesPersistenceIO = !!process.env.AEROTUI_TEST_PERSISTENCE_FIFO;
process.once("exit", code => observe("exit", { code, published: state.currentResult != null }));

let commandInput = "";
const owned = new XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async (commands, _options, workspace) => {
	const localInput = join(workspace, commands.find(command => command.startsWith("LOAD "))!.slice(5));
	await writeFile(join(workspace, "job.json"), `${JSON.stringify({ jobId: "tui-prelaunch", workspace })}\n`, {
		flag: "wx", mode: 0o600,
	});
	await writeFile(join(workspace, "staged.txt"), "fixture staging\n");
	const stdout = new PassThrough(), stderr = new PassThrough();
	const exit = Promise.withResolvers<{ code: number; signal: null }>();
	const receipt = Promise.withResolvers<TerminalReceipt>();
	// Represents a live parent transport handle, independent of pending
	// persistence; the handoff must retire it for a natural event-loop exit.
	let handle: ReturnType<typeof setTimeout> | undefined;
	let worker: Worker | undefined;
	return {
		capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
		completion: { exit: exit.promise, receipt: receipt.promise },
		prelaunch: {
			persistIdentity() {
				handle = setTimeout(() => observe("fixture-backstop"), 12_000);
				if (usesPersistenceIO) {
					return new Promise<void>((resolve, reject) => {
						worker = new Worker(new URL("./tui-xfoil-persistence-worker.ts", import.meta.url).href);
						worker.onmessage = ({ data }) => {
							if (data === "issued") {
								observe("persistence-pending", { workspace, commandInput, localInput, io: "fifo-open" });
							} else if (data === "completed") {
								observe("persistence-completed");
								resolve();
							}
						};
						worker.onerror = () => reject(new Error("Fixture persistence worker failed"));
					});
				}
				observe("persistence-pending", { workspace, commandInput, localInput });
				return new Promise<void>(() => {});
			},
			detachPersistence() {
				if (!worker) return;
				worker.unref();
				observe("persistence-detached");
			},
			start() {
				observe("START");
				const output = "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
				const terminal: TerminalReceipt = {
					abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null, reaped: 1,
					stdoutBytes: Buffer.byteLength(output), stderrBytes: 0, quiescent: true, drained: true,
				};
				const decoder = new SupervisorReceiptDecoder();
				decoder.push(Buffer.from(
					`{"abi":1,"event":"ready"}\n{"abi":1,"event":"started","pid":42}\n${JSON.stringify(terminal)}\n`,
				));
				stdout.end(output);
				stderr.end();
				receipt.resolve(decoder.finish());
				exit.resolve({ code: 0, signal: null });
			},
		},
		requestStop() { observe("stop"); },
		handoffOnShutdown() {
			observe("handoff", { raw: process.stdin.isRaw });
			clearTimeout(handle);
			stdout.destroy();
			stderr.destroy();
		},
	};
});

interface BatchExecution {
	executeProcess(commands: string[], options?: XfoilRequestOptions): Promise<string>;
}
const prototype = XfoilWrapper.prototype as unknown as BatchExecution;
const execute = prototype.executeProcess;
prototype.executeProcess = async (commands, options) => {
	if (commandInput) {
		observe("retry");
		throw new Error("TUI fake XFOIL must not retry");
	}
	commandInput = commands.find(command => command.startsWith("LOAD "))!.slice(5);
	return execute.call(owned, commands, options);
};
