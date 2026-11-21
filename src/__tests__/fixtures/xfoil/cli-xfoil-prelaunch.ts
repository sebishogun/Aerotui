/** Preload for real CLI shutdown with an in-memory XFOIL owner. */
import { appendFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { NeuralFoilEngine } from "../../../analysis/neuralfoil/engine";
import { XfoilWrapper, type XfoilRequestOptions } from "../../../analysis/xfoil/wrapper";
import { SupervisorOutputCapture } from "../../../integrations/native-supervisor-output";
import { SupervisorReceiptDecoder, type TerminalReceipt } from "../../../integrations/native-supervisor-protocol";

export type CliXfoilShutdownEvent =
	| { event: "persistence-pending"; workspace: string; commandInput: string; localInput: string }
	| { event: "stop"; at: number; aborted: boolean }
	| { event: "handoff" | "persistence-returned"; at: number }
	| { event: "START" | "fallback" | "retry" | "fixture-backstop" };

const send = process.send?.bind(process);
if (!send) throw new Error("CLI prelaunch fixture requires parent IPC");
const eventsPath = join(process.cwd(), "shutdown-events.jsonl");
const observe = (message: CliXfoilShutdownEvent): void => {
	appendFileSync(eventsPath, `${JSON.stringify(message)}\n`);
	send(message);
};
NeuralFoilEngine.prototype.analyzeAirfoil = () => {
	observe({ event: "fallback" });
	throw new Error("Fake owned XFOIL must not fall back");
};

let commandInput = "";
const owned = new XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async (commands, options, workspace) => {
	const localInput = join(workspace, commands.find(command => command.startsWith("LOAD "))!.slice(5));
	await writeFile(join(workspace, "job.json"), `${JSON.stringify({ jobId: "cli-prelaunch", workspace })}\n`, {
		flag: "wx", mode: 0o600,
	});
	await writeFile(join(workspace, "staged.txt"), "fixture staging\n");
	const stdout = new PassThrough(), stderr = new PassThrough();
	const exit = Promise.withResolvers<{ code: number; signal: null }>();
	const receipt = Promise.withResolvers<TerminalReceipt>();
	return {
		capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
		completion: { exit: exit.promise, receipt: receipt.promise },
		prelaunch: {
			async persistIdentity() {
				const release = Promise.withResolvers<void>();
				const onMessage = (message: unknown) => {
					if (message === "complete-identity") release.resolve();
				};
				process.on("message", onMessage);
				const bound = setTimeout(() => {
					observe({ event: "fixture-backstop" });
					release.resolve();
				}, 12_000);
				try {
					observe({ event: "persistence-pending", workspace, commandInput, localInput });
					await release.promise;
					observe({ event: "persistence-returned", at: performance.now() });
				} finally {
					clearTimeout(bound);
					process.off("message", onMessage);
				}
			},
			start() {
				observe({ event: "START" });
				const output = "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
				const decoder = new SupervisorReceiptDecoder();
				const terminal: TerminalReceipt = {
					abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null, reaped: 1,
					stdoutBytes: Buffer.byteLength(output), stderrBytes: 0, quiescent: true, drained: true,
				};
				decoder.push(Buffer.from(
					`{"abi":1,"event":"ready"}\n{"abi":1,"event":"started","pid":42}\n${JSON.stringify(terminal)}\n`,
				));
				stdout.end(output);
				stderr.end();
				receipt.resolve(decoder.finish());
				exit.resolve({ code: 0, signal: null });
			},
		},
		requestStop() {
			observe({ event: "stop", at: performance.now(), aborted: options?.signal?.aborted === true });
		},
		handoffOnShutdown() {
			observe({ event: "handoff", at: performance.now() });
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
		observe({ event: "retry" });
		throw new Error("Fake owned XFOIL must not retry");
	}
	commandInput = commands.find(command => command.startsWith("LOAD "))!.slice(5);
	// Use the real staging/proof/retention path, only substituting the owner.
	return execute.call(owned, commands, options);
};
