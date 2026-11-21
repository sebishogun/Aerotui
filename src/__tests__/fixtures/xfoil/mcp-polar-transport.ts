/** Test-only preload. Hold the first XFOIL transport behind an IPC barrier. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { appendFileSync, existsSync } from "node:fs";
import { NeuralFoilEngine } from "../../../analysis/neuralfoil/engine";
import { type XfoilRequestOptions, XfoilWrapper } from "../../../analysis/xfoil/wrapper";
import { SupervisorChannelPreparationError } from "../../../integrations/native-supervisor-channels";

function requireIpc() {
	const send = process.send?.bind(process);
	if (!send) throw new Error("MCP polar fixture requires parent IPC");
	return send;
}
const send = requireIpc();
if (process.env.XFOIL_FIXTURE_OBSERVE_BATCH === "1") {
	// Observe the real tool callback's completion without relying on a reply
	// to a cancelled request. Eager uses tool(); lazy uses registerTool().
	function observeTool<T extends typeof McpServer.prototype.tool | typeof McpServer.prototype.registerTool>(
		register: T, observedName: string,
	): T {
		return new Proxy(register, { apply(target, server, args) {
			const name = args[0];
			const index = args.length - 1;
			const callback = args[index];
			if (name === observedName && typeof callback === "function") {
				args[index] = async function (this: unknown, ...callArgs: unknown[]) {
					const [input] = callArgs;
					const batch = name === "batch_analyze" ||
						(typeof input === "object" && input !== null && "tool_name" in input && input.tool_name === "batch_analyze");
					try { return await Reflect.apply(callback, this, callArgs); }
					finally { if (batch) send({ event: "batch-handler-settled" }); }
				};
			}
			return Reflect.apply(target, server, args);
		} });
	}
	McpServer.prototype.tool = observeTool(McpServer.prototype.tool, "batch_analyze");
	McpServer.prototype.registerTool = observeTool(McpServer.prototype.registerTool, "execute_tool");
}
const released = Promise.withResolvers<void>();
process.once("message", message => {
	if (message === "release") released.resolve();
	else released.reject(new Error("unexpected MCP polar fixture message"));
});

interface DirectoryTransport {
	executeInDirectory(
		commands: string[],
		options: XfoilRequestOptions | undefined,
		directory: string,
	): Promise<string>;
}

let workspace: string | undefined;
let signal: AbortSignal | undefined;
const preparationFailure = process.env.XFOIL_FIXTURE_CHANNEL_PREPARATION_FAILURE === "1"
	? new SupervisorChannelPreparationError(
		new Error("fixture channel setup failed"),
		new Error("fixture channel retirement timed out"),
		{
			directory: "/fixture-only/retained-supervisor-channels",
			directoryState: "retained",
			retired: Promise.withResolvers<void>().promise,
			async retire() { appendFileSync("xfoil-attempts.jsonl", `${JSON.stringify("retire")}\n`); },
		},
	)
	: undefined;
const pointOutput = process.env.XFOIL_FIXTURE_UNCONVERGED === "1"
	? ""
	: "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";

const analyzeFallback = NeuralFoilEngine.prototype.analyzeAirfoil;
NeuralFoilEngine.prototype.analyzeAirfoil = function (...args) {
	appendFileSync("xfoil-attempts.jsonl", `${JSON.stringify("fallback")}\n`);
	return analyzeFallback.apply(this, args);
};

(XfoilWrapper.prototype as unknown as DirectoryTransport).executeInDirectory = async (commands, options, directory) => {
	const command = commands.find(command => command.startsWith("CSEQ ") || command.startsWith("ALFA "));
	appendFileSync("xfoil-attempts.jsonl", `${JSON.stringify(command ?? null)}\n`);
	if (workspace) return pointOutput;
	workspace = directory;
	signal = options?.signal;
	send({ event: "entered", command, reynoldsCommand: commands.find(command => command.startsWith("VISC ")) });
	await released.promise;
	send({
		event: "released",
		aborted: signal?.aborted === true,
		reason: signal?.reason ?? null,
		workspacePresent: existsSync(directory),
	});
	if (preparationFailure) throw preparationFailure;
	return pointOutput;
};

// Observe the first real wrapper operation after its workspace cleanup.
async function observe<T>(run: () => Promise<T>): Promise<T> {
	try {
		const result = await run();
		send({ event: "settled", status: "fulfilled", workspacePresent: !!workspace && existsSync(workspace) });
		return result;
	} catch (error) {
		send({
			event: "settled",
			status: "rejected",
			exactReason: signal?.aborted === true && error === signal.reason,
			...(preparationFailure ? { exactPreparationFailure: error === preparationFailure } : {}),
			workspacePresent: !!workspace && existsSync(workspace),
		});
		throw error;
	}
}
const generateCLPolar = XfoilWrapper.prototype.generateCLPolar;
XfoilWrapper.prototype.generateCLPolar = function (...args) {
	return observe(() => generateCLPolar.apply(this, args));
};
const analyzeWithRetry = XfoilWrapper.prototype.analyzeWithRetry;
XfoilWrapper.prototype.analyzeWithRetry = function (...args) {
	return workspace ? analyzeWithRetry.apply(this, args) : observe(() => analyzeWithRetry.apply(this, args));
};
