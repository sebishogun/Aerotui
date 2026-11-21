/** Test-only preload for real CLI XFOIL endpoints. No solver is launched. */
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { NeuralFoilEngine } from "../../../analysis/neuralfoil/engine";
import { type XfoilRequestOptions, XfoilWrapper } from "../../../analysis/xfoil/wrapper";
import { SupervisorChannelPreparationError } from "../../../integrations/native-supervisor-channels";

const send = process.send?.bind(process);
if (!send) throw new Error("CLI XFOIL transport fixture requires parent IPC");

const eventsPath = join(process.cwd(), "transport-events.jsonl");
const record = (event: object): void => appendFileSync(eventsPath, `${JSON.stringify(event)}\n`);
let workspace: string | undefined;
const failure = process.env.XFOIL_FIXTURE_TRANSPORT_FAILURE;
const pointOutput = "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";

const analyzeFallback = NeuralFoilEngine.prototype.analyzeAirfoil;
NeuralFoilEngine.prototype.analyzeAirfoil = function (...args) {
	record({ event: "fallback" });
	return analyzeFallback.apply(this, args);
};

const report = console.error.bind(console);
console.error = (...args: unknown[]) => {
	if (workspace) record({ event: "reported", workspacePresent: existsSync(workspace) });
	report(...args);
};

interface DirectoryTransport {
	executeInDirectory(
		commands: string[],
		options: XfoilRequestOptions | undefined,
		directory: string,
	): Promise<string>;
}

(XfoilWrapper.prototype as unknown as DirectoryTransport).executeInDirectory = async (
	commands, options, directory,
) => {
	const command = commands.find(line => line.startsWith("CSEQ ") || line.startsWith("ALFA "));
	record({ event: "attempt", command });
	if (workspace) return failure === "none" ? pointOutput : "";
	workspace = directory;
	const release = Promise.withResolvers<void>();
	const onMessage = (message: unknown): void => {
		if (message === "release") release.resolve();
		else release.reject(new Error("unexpected CLI XFOIL transport message"));
	};
	// Observe real signals even on the RED CLI, which has no handler of its own.
	// The CLI's handler, when present, was registered before transport entry.
	const onSignal = (): void => {
		send({ event: "signal", aborted: options?.signal?.aborted === true, workspacePresent: existsSync(directory) });
	};
	process.once("message", onMessage);
	process.once("SIGINT", onSignal);
	process.once("SIGTERM", onSignal);
	try {
		send({ event: "started", command });
		await release.promise;
		record({ event: "settled" });
		if (failure === "channel-preparation") {
			throw new SupervisorChannelPreparationError(
				new Error("fixture channel setup failed"),
				new Error("fixture channel retirement timed out"),
				{
					directory: join(process.cwd(), "retained-channels"),
					directoryState: "retained",
					retired: Promise.resolve(),
					async retire() { record({ event: "retire" }); },
				},
			);
		}
		if (failure === "transport") {
			throw new Error(`fixture XFOIL transport failure in ${directory}`);
		}
		return pointOutput;
	} finally {
		process.off("message", onMessage);
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
		process.disconnect?.();
	}
};
