import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { AnalysisService, getAnalysisCache } from "../../analysis";
import { NeuralFoilEngine } from "../../analysis/neuralfoil/engine";
import * as router from "../../analysis/router";
import { XfoilProcessPool } from "../../analysis/xfoil/pool";
import {
	generateCLPolarWithXfoil,
	isXfoilMandatoryFailure,
	type XfoilOwnedTransport,
	type XfoilRequestOptions,
	XfoilWrapper,
} from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { DEFAULT_RETRY_STRATEGY, type AeroResult, type Airfoil } from "../../core/types";
import { SupervisorChannelPreparationError } from "../../integrations/native-supervisor-channels";
import { SupervisorCaptureError, SupervisorOutputCapture } from "../../integrations/native-supervisor-output";
import { SupervisorProtocolError, SupervisorReceiptDecoder, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";

const AIRFOIL = generateNACA4("0012");
const CONDITIONS = { alpha: 5, Re: 1e6 };
const FAKE_BINARY = "/fixture-only/xfoil-not-executed";
const CONVERGED =
	"a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const STEP_MS = 1_000;
const TEST_MS = 4_000;

function settled<T>(pending: Promise<T>): Promise<PromiseSettledResult<T>> {
	return pending.then(
		(value) => ({ status: "fulfilled", value }),
		(reason: unknown) => ({ status: "rejected", reason }),
	);
}

async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			pending,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`Fixture deadline: ${label}`)), STEP_MS);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface DirectoryTransport {
	executeInDirectory(
		commands: string[],
		options: (XfoilRequestOptions & { onChunk?: (accumulated: string) => void }) | undefined,
		directory: string,
	): Promise<string>;
}

function holdFirstWorker(output = CONVERGED) {
	const entered = Promise.withResolvers<{ directory: string; signal?: AbortSignal }>();
	const release = Promise.withResolvers<Error | null>();
	// Replace only the transport. Command construction, workspace ownership,
	// retry logic, and pool admission all run unchanged; no child is launched.
	const transport = spyOn(
		XfoilWrapper.prototype as unknown as DirectoryTransport,
		"executeInDirectory",
	).mockImplementation(async (_commands, options, directory) => {
		if (transport.mock.calls.length === 1) {
			entered.resolve({ directory, signal: options?.signal });
			const failure = await release.promise;
			if (failure) throw failure;
		}
		return output;
	});
	return { entered, release, transport };
}

const serviceXfoilRoutes = [
	{ label: "explicit", config: { engine: "xfoil" } },
	{ label: "auto", config: { engine: "auto", autoEngine: "xfoil" } },
] as const;

for (const { label, config } of serviceXfoilRoutes) {
	test.serial(`AnalysisService ${label} XFOIL rejects pre-abort before looking up a warm result`, async () => {
		const service = new AnalysisService();
		const cache = getAnalysisCache();
		const airfoil = { ...AIRFOIL, id: `xfoil-${label}-pre-abort-cache-fixture` };
		const { alpha, Re } = CONDITIONS;
		const worker = holdFirstWorker();
		const lookup = spyOn(cache, "get");
		const controller = new AbortController();
		const reason = Object.freeze({ kind: "pre-aborted-cache-request" });
		try {
			worker.release.resolve(null);
			const warm = await bounded(service.analyze(airfoil, alpha, Re, config), "warm XFOIL cache");
			expect(warm).toMatchObject({ source: "xfoil", converged: true });
			expect(await bounded(service.analyze(airfoil, alpha, Re, config), "verify the warm cache hit")).toBe(warm);
			expect(worker.transport).toHaveBeenCalledTimes(1);
			lookup.mockClear();

			controller.abort(reason);
			const outcome = await bounded(settled(service.analyze(
				airfoil, alpha, Re, { ...config, signal: controller.signal },
			)), "pre-aborted cache request");
			expect({
				status: outcome.status,
				exactReason: outcome.status === "rejected" && outcome.reason === reason,
				cacheLookups: lookup.mock.calls.length,
				transportAttempts: worker.transport.mock.calls.length,
			}).toEqual({ status: "rejected", exactReason: true, cacheLookups: 0, transportAttempts: 1 });

			expect(await bounded(service.analyze(airfoil, alpha, Re, config), "cache hit after abort")).toBe(warm);
			expect(worker.transport).toHaveBeenCalledTimes(1);
		} finally {
			lookup.mockRestore();
			worker.transport.mockRestore();
			cache.invalidateAirfoil(airfoil.id);
		}
	}, TEST_MS);

	test.serial(`AnalysisService ${label} XFOIL discards a result aborted before cache insertion`, async () => {
		const service = new AnalysisService();
		const cache = getAnalysisCache();
		const airfoil = { ...AIRFOIL, id: `xfoil-${label}-late-abort-cache-fixture` };
		const { alpha, Re } = CONDITIONS;
		const controller = new AbortController();
		const reason = Object.freeze({ kind: "abort-after-routed-result" });
		const worker = holdFirstWorker();
		const write = spyOn(cache, "set");
		const analyze = router.analyze;
		let routedResult: AeroResult | undefined;
		const dispatch = spyOn(router, "analyze").mockImplementationOnce((...args) => {
			const routed = analyze(...args);
			// Observe fulfillment before the service awaits this same promise.
			void routed.then(result => {
				routedResult = result;
				controller.abort(reason);
			}, () => {});
			return routed;
		});
		const operation = settled(service.analyze(airfoil, alpha, Re, { ...config, signal: controller.signal }));
		try {
			const entry = await bounded(worker.entered.promise, "routed XFOIL transport entry");
			expect(entry.signal).toBe(controller.signal);
			expect(controller.signal.aborted).toBe(false);
			worker.release.resolve(null);
			const outcome = await bounded(operation, "service settlement after routed result");
			expect(routedResult).toMatchObject({ source: "xfoil", converged: true });
			expect({
				status: outcome.status,
				exactReason: outcome.status === "rejected" && outcome.reason === reason,
				cacheWrites: write.mock.calls.length,
				transportAttempts: worker.transport.mock.calls.length,
				workspacePresent: existsSync(entry.directory),
			}).toEqual({
				status: "rejected", exactReason: true, cacheWrites: 0, transportAttempts: 1, workspacePresent: false,
			});

			const fresh = await bounded(service.analyze(airfoil, alpha, Re, config), "fresh request after cancellation");
			expect(fresh).toMatchObject({ source: "xfoil", converged: true });
			expect(fresh).not.toBe(routedResult);
			expect(worker.transport).toHaveBeenCalledTimes(2);
			expect(write).toHaveBeenCalledTimes(1);
			expect(await bounded(service.analyze(airfoil, alpha, Re, config), "read the fresh cache entry")).toBe(fresh);
			expect(worker.transport).toHaveBeenCalledTimes(2);
		} finally {
			worker.release.resolve(null);
			try { await bounded(operation, "service teardown"); }
			finally {
				dispatch.mockRestore();
				write.mockRestore();
				worker.transport.mockRestore();
				cache.invalidateAirfoil(airfoil.id);
			}
		}
	}, TEST_MS);
}

interface ProcessTransport {
	executeProcess(commands: string[]): Promise<string>;
}

interface WorkspaceCommands {
	buildCpCommands(airfoil: Airfoil, alpha: number, Re: number, options: object, destination: string): string[];
	execute(commands: string[], options?: XfoilRequestOptions): Promise<string>;
}

function decodeStartedTerminal(terminal: TerminalReceipt): TerminalReceipt {
	const decoder = new SupervisorReceiptDecoder();
	decoder.push(Buffer.from(
		`{"abi":1,"event":"ready"}\n{"abi":1,"event":"started","pid":42}\n${JSON.stringify(terminal)}\n`,
	));
	return decoder.finish();
}

interface RetainedFixtureError extends Error {
	readonly kind: "ownership";
	readonly workspace: string;
	readonly commandInput?: string;
	retire?(): Promise<void>;
}

function fixtureRetainedError(reason: unknown): RetainedFixtureError | undefined {
	if (reason instanceof Error && "kind" in reason && reason.kind === "ownership") {
		return reason as RetainedFixtureError;
	}
}

const fixtureRetirement = {
	async request() {},
	async proveRetired() {},
};

for (const mode of [
	"proved", "no quiescence", "no drain", "solver exit 7", "solver exit 7 with wrong counts", "solver exit 7 with failed helper",
	"caller stop before start", "caller stop after start", "caller stop with wrong counts", "owner stop before late abort",
	"proved timeout", "timeout before late abort", "caller abort before timeout",
	"timeout without quiescence", "timeout without stderr EOF",
] as const) {
	test.serial(`owned XFOIL workspace requires completion proof: ${mode}`, async () => {
		const root = await mkdtemp(join(tmpdir(), "xfoil-owned-proof-"));
		const destination = join(root, "cp.txt");
		const original = "caller destination\n";
		const staged = "1.0 -0.1\n0.05 -1.2\n0.08 -1.0\n1.0 0.1\n";
		const stdout = new PassThrough(), stderr = new PassThrough();
		const capture = new SupervisorOutputCapture(stdout, stderr, () => {});
		const exit = Promise.withResolvers<{ code: number; signal: null }>();
		const receipt = Promise.withResolvers<TerminalReceipt>();
		const controller = new AbortController();
		const reason = Object.freeze({ kind: "fixture-caller-abort" });
		const callerStop = mode.startsWith("caller stop");
		const stopped = callerStop || mode === "owner stop before late abort";
		const timedOut = mode.includes("timeout");
		const lateAbort = mode === "timeout before late abort";
		const callerBeforeTimeout = mode === "caller abort before timeout";
		const noChild = mode === "caller stop before start";
		const output = noChild ? "" : CONVERGED;
		let firstStop: "caller" | "owner" | undefined = mode === "owner stop before late abort" ? "owner" : undefined;
		const solverExit = mode.startsWith("solver exit") ? 7 : 0;
		const helperExit = { code: mode === "solver exit 7 with failed helper" ? 70 : 0, signal: null };
		const terminal: TerminalReceipt = mode === "no quiescence" || mode === "timeout without quiescence"
			? { abi: 1, event: "cleanup-failed", reason: timedOut ? "timeout" : "exit", reaped: 1, remainingDirect: 1, quiescent: false }
			: {
				abi: 1, event: "settled", reason: timedOut ? "timeout" : stopped ? "stop" : mode === "no drain" ? "transport" : "exit",
				exitCode: stopped || timedOut ? null : solverExit,
				signal: (stopped || timedOut) && !noChild ? 15 : null, reaped: noChild ? 0 : 1,
				stdoutBytes: Buffer.byteLength(output) + (mode.endsWith("wrong counts") ? 1 : 0),
				stderrBytes: 0, quiescent: true, drained: mode !== "no drain",
			};
		const validatedTerminal = timedOut ? decodeStartedTerminal(terminal) : terminal;
		const entered = Promise.withResolvers<void>();
		let workspace: string | undefined, copiedInput: string | undefined, stagedOutput: string | undefined;
		let commandInput: string | undefined;
		let ownedCalls = 0;
		let completed = false;
		let operation: Promise<PromiseSettledResult<string>> | undefined;
		const stage = async (commands: string[], directory: string) => {
			workspace = directory;
			copiedInput = join(directory, commands.find(command => command.startsWith("LOAD "))!.slice(5));
			stagedOutput = join(directory, commands.find(command => command.startsWith("CPWR "))!.slice(5));
			await writeFile(stagedOutput, staged);
			entered.resolve();
		};
		const owned: XfoilOwnedTransport = async (commands, _options, directory) => {
			ownedCalls++;
			await stage(commands, directory);
			return {
				capture, completion: { exit: exit.promise, receipt: receipt.promise },
				callerInitiatedStop: () => firstStop === "caller",
				retirement: fixtureRetirement,
			};
		};
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY }, owned);
		const legacy = spyOn(wrapper as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (commands, _options, directory) => {
				await stage(commands, directory);
				return CONVERGED;
			});
		const finish = () => {
			receipt.resolve(validatedTerminal);
			exit.resolve(helperExit);
			if (!stdout.writableEnded) stdout.end(output);
			if (!stderr.writableEnded && !stderr.destroyed) stderr.end();
		};
		const snapshot = () => ({
			workspace: !!workspace && existsSync(workspace),
			input: !!commandInput && existsSync(commandInput),
			copy: !!copiedInput && existsSync(copiedInput),
			staged: !!stagedOutput && existsSync(stagedOutput),
		});
		try {
			await writeFile(destination, original);
			const commands = wrapper as unknown as WorkspaceCommands;
			const batch = commands.buildCpCommands(AIRFOIL, CONDITIONS.alpha, CONDITIONS.Re, {}, destination);
			commandInput = batch.find(command => command.startsWith("LOAD "))!.slice(5);
			const originalInput = await readFile(commandInput);
			const request = stopped || lateAbort || callerBeforeTimeout ? { signal: controller.signal } : undefined;
			operation = settled(commands.execute(batch, request)).then(outcome => {
				completed = true;
				return outcome;
			});
			await bounded(entered.promise, "owned workspace staged");
			if (stopped || callerBeforeTimeout) {
				firstStop ??= "caller";
				controller.abort(reason);
			}
			stdout.end(output);
			receipt.resolve(validatedTerminal);
			await bounded(nextTurn(), "receipt without exit and stderr EOF");
			const beforeExit = { completed, ...snapshot(), destination: await readFile(destination, "utf8") };
			exit.resolve(helperExit);
			await bounded(nextTurn(), "exit without stderr EOF");
			const beforeEof = { completed, ...snapshot(), destination: await readFile(destination, "utf8") };
			if (lateAbort) controller.abort(reason);
			if (mode === "timeout without stderr EOF") stderr.destroy();
			else stderr.end();
			const outcome = await bounded(operation, "owned workspace settlement");
			const held = { completed: false, workspace: true, input: true, copy: true, staged: true, destination: original };
			const published = mode === "proved";
			const provedFailure = mode === "solver exit 7" || (stopped && !mode.endsWith("wrong counts"))
				|| mode === "proved timeout" || lateAbort || callerBeforeTimeout;
			const retain = !published && !provedFailure;
			expect({
				ownedCalls, legacyCalls: legacy.mock.calls.length, beforeExit, beforeEof,
				outcome: outcome.status, ...snapshot(), destination: await readFile(destination, "utf8"),
			}).toEqual({
				ownedCalls: 1, legacyCalls: 0, beforeExit: held, beforeEof: held,
				outcome: published ? "fulfilled" : "rejected", workspace: retain, input: retain,
				copy: retain, staged: retain, destination: published ? staged : original,
			});
			if (retain) {
				expect(outcome.status === "rejected" && outcome.reason).toMatchObject({
					kind: "ownership", workspace, commandInput,
					cause: { kind: mode.endsWith("wrong counts") || mode === "timeout without stderr EOF" ? "transport" : "outcome" },
				});
				if (timedOut) expect(outcome.status === "rejected" && isXfoilMandatoryFailure(outcome.reason)).toBe(true);
				expect((await readFile(commandInput)).equals(originalInput)).toBe(true);
				expect((await readFile(copiedInput!)).equals(originalInput)).toBe(true);
				expect(await readFile(stagedOutput!, "utf8")).toBe(staged);
			} else if (published) {
				expect(outcome).toEqual({ status: "fulfilled", value: CONVERGED });
			} else {
				if (callerStop || callerBeforeTimeout) {
					expect(outcome.status === "rejected" && outcome.reason).toBe(reason);
				} else if (stopped) {
					expect(outcome.status === "rejected" && outcome.reason).toMatchObject({ kind: "stopped" });
					expect(outcome.status === "rejected" && isXfoilMandatoryFailure(outcome.reason)).toBe(true);
				} else if (timedOut) {
					expect(outcome.status === "rejected" && outcome.reason).toMatchObject({ kind: "timeout" });
					expect(outcome.status === "rejected" && isXfoilMandatoryFailure(outcome.reason)).toBe(false);
				} else {
					expect(outcome.status === "rejected" && outcome.reason).toMatchObject({ kind: "solver-exit", exitCode: 7 });
				}
				expect(capture.stats()).toMatchObject({ state: "consumed", retainedStdoutCodeUnits: 0 });
			}
		} finally {
			finish();
			try {
				if (operation) {
					const outcome = await bounded(operation, "owned workspace teardown");
					const retired = outcome.status === "rejected" && fixtureRetainedError(outcome.reason)?.retire?.();
					if (retired) await bounded(retired, "retire workspace fixture");
				}
			}
			finally {
				legacy.mockRestore();
				stdout.destroy();
				stderr.destroy();
				if (workspace) await rm(workspace, { recursive: true, force: true });
				if (commandInput) await rm(commandInput, { force: true });
				await rm(root, { recursive: true, force: true });
			}
		}
	}, TEST_MS);
}

for (const matchingCounts of [true, false]) {
	test.serial(`owned XFOIL ASEQ timeout ${matchingCounts ? "recovers only after cleanup" : "with wrong counts cannot recover"}`, async () => {
		const timedOutOutput = CONVERGED.replace("5.000", "99.000");
		const stderrOutput = "fixture deadline\n";
		const attempts: string[] = [];
		const progress: number[] = [];
		const firstExit = Promise.withResolvers<{ code: number; signal: null }>();
		let firstWorkspace: string | undefined;
		let retainedInput: string | undefined;
		let firstWorkspacePresentAtRecovery: boolean | undefined;
		const entered = Promise.withResolvers<void>();
		const owned: XfoilOwnedTransport = async (commands, _options, directory) => {
			const command = commands.find(line => /^(ASEQ|ALFA) /.test(line)) ?? "missing sweep command";
			attempts.push(command);
			const first = attempts.length === 1;
			if (first) {
				firstWorkspace = directory;
				entered.resolve();
			} else if (firstWorkspacePresentAtRecovery === undefined) {
				firstWorkspacePresentAtRecovery = !!firstWorkspace && existsSync(firstWorkspace);
			}
			const stdout = first ? timedOutOutput : CONVERGED.replace("5.000", command.slice(5));
			const stderr = first ? stderrOutput : "";
			const terminal = decodeStartedTerminal({
				abi: 1, event: "settled", reason: first ? "timeout" : "exit",
				exitCode: first ? null : 0, signal: first ? 15 : null, reaped: 1,
				stdoutBytes: Buffer.byteLength(stdout),
				stderrBytes: Buffer.byteLength(stderr) + (first && !matchingCounts ? 1 : 0),
				quiescent: true, drained: true,
			});
			return {
				capture: new SupervisorOutputCapture(
					Readable.from([Buffer.from(stdout)], { objectMode: false }),
					Readable.from(stderr ? [Buffer.from(stderr)] : [], { objectMode: false }),
					() => {},
				),
				completion: {
					exit: first ? firstExit.promise : Promise.resolve({ code: 0, signal: null }),
					receipt: Promise.resolve(terminal),
				},
				retirement: fixtureRetirement,
			};
		};
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY }, owned);
		const legacy = spyOn(wrapper as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async () => { throw new Error("owned timeout must not reach legacy transport"); });
		const operation = settled(wrapper.generatePolar(
			AIRFOIL, { start: 5, end: 6, step: 1 }, CONDITIONS.Re, {}, done => progress.push(done),
		));
		try {
			await bounded(entered.promise, "ASEQ timeout workspace entered");
			await bounded(nextTurn(), "timeout receipt without helper exit");
			expect(attempts).toEqual(["ASEQ 5 6 1"]);
			expect(progress).toEqual([]);
			expect(firstWorkspace && existsSync(firstWorkspace)).toBe(true);
			firstExit.resolve({ code: 0, signal: null });
			const outcome = await bounded(operation, "ASEQ timeout settlement");
			if (matchingCounts) {
				expect(outcome.status === "fulfilled" && outcome.value.points.map(point => point.alpha)).toEqual([5, 6]);
				expect(attempts).toEqual(["ASEQ 5 6 1", "ALFA 5", "ALFA 6"]);
				expect(progress).toEqual([1, 2]);
				expect(firstWorkspacePresentAtRecovery).toBe(false);
			} else {
				expect(outcome.status).toBe("rejected");
				if (outcome.status === "rejected") retainedInput = outcome.reason?.commandInput;
				expect(outcome.status === "rejected" && outcome.reason).toMatchObject({
					kind: "ownership", workspace: firstWorkspace, commandInput: expect.any(String), cause: { kind: "transport" },
				});
				expect(attempts).toEqual(["ASEQ 5 6 1"]);
				expect(progress).toEqual([]);
				expect(firstWorkspace && existsSync(firstWorkspace)).toBe(true);
				expect(retainedInput && existsSync(retainedInput)).toBe(true);
			}
			expect(legacy).not.toHaveBeenCalled();
		} finally {
			firstExit.resolve({ code: 0, signal: null });
			try {
				const outcome = await bounded(operation, "ASEQ timeout teardown");
				if (outcome.status === "rejected") {
					const retained = fixtureRetainedError(outcome.reason);
					retainedInput ??= retained?.commandInput;
					const retired = retained?.retire?.();
					if (retired) await bounded(retired, "retire ASEQ timeout fixture");
				}
			} finally {
				legacy.mockRestore();
				if (firstWorkspace) await rm(firstWorkspace, { recursive: true, force: true });
				if (retainedInput) await rm(retainedInput, { force: true });
			}
		}
	}, TEST_MS);
}

for (const peerMode of ["owned", "legacy"] as const) {
	test.serial(`retained XFOIL owner blocks ${peerMode} peer batches until explicit retirement proof`, async () => {
		const ack = Promise.withResolvers<void>();
		const requestEntered = Promise.withResolvers<void>();
		const proofEntered = Promise.withResolvers<void>();
		const firstProof = Promise.withResolvers<void>();
		const secondProof = Promise.withResolvers<void>();
		const proofFailure = new Error("fixture observer could not prove retirement");
		let retirementRequests = 0, proofRequests = 0;
		let firstWorkspace: string | undefined;
		let peerStarts = 0;
		const polarText = "alpha CL CD CDp CM Top_Xtr Bot_Xtr\n5 .81 .008 .005 -.05 .9 .8\n6 .91 .009 .006 -.05 .9 .8\n";
		const capture = (output: string) => new SupervisorOutputCapture(
			Readable.from([Buffer.from(output)], { objectMode: false }),
			Readable.from([], { objectMode: false }),
			() => {},
		);
		const range = { start: 5, end: 6, step: 1 };
		const firstTransport: XfoilOwnedTransport = async (_commands, _options, directory) => {
			firstWorkspace = directory;
			return {
				capture: capture(""),
				completion: {
					exit: Promise.resolve({ code: 71, signal: null }),
					receipt: Promise.resolve(decodeStartedTerminal({
						abi: 1, event: "cleanup-failed", reason: "stop", reaped: 1, remainingDirect: 1, quiescent: false,
					})),
				},
				retirement: {
					request() {
						retirementRequests++;
						requestEntered.resolve();
						return ack.promise;
					},
					proveRetired() {
						proofRequests++;
						proofEntered.resolve();
						return proofRequests === 1 ? firstProof.promise : secondProof.promise;
					},
				},
			};
		};
		const peerTransport: XfoilOwnedTransport = async () => {
			peerStarts++;
			return {
				capture: capture(polarText),
				completion: {
					exit: Promise.resolve({ code: 0, signal: null }),
					receipt: Promise.resolve(decodeStartedTerminal({
						abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null, reaped: 1,
						stdoutBytes: Buffer.byteLength(polarText), stderrBytes: 0, quiescent: true, drained: true,
					})),
				},
			};
		};
		const first = new XfoilWrapper({ binary: FAKE_BINARY }, firstTransport);
		const peer = new XfoilWrapper({ binary: FAKE_BINARY }, peerMode === "owned" ? peerTransport : undefined);
		const legacy = spyOn(peer as unknown as DirectoryTransport, "executeInDirectory").mockImplementation(async () => {
			if (peerMode !== "legacy") throw new Error("owned peer must not reach legacy transport");
			peerStarts++;
			return polarText;
		});
		const runPeer = () => settled(peer.generatePolar(AIRFOIL, range, CONDITIONS.Re));
		let retained: RetainedFixtureError | undefined;
		const refuses = async (phase: string) => {
			const outcome = await bounded(runPeer(), phase);
			expect(outcome.status).toBe("rejected");
			if (outcome.status !== "rejected") throw new Error(`Peer admitted: ${phase}`);
			expect(outcome.reason).toMatchObject({ kind: "admission" });
			expect(outcome.reason.cause).toBe(retained);
			expect(isXfoilMandatoryFailure(outcome.reason)).toBe(true);
			expect(peerStarts).toBe(0);
			expect(firstWorkspace && existsSync(firstWorkspace)).toBe(true);
			expect(retained?.commandInput && existsSync(retained.commandInput)).toBe(true);
		};
		try {
			const failure = await bounded(settled(first.generatePolar(AIRFOIL, range, CONDITIONS.Re)), "first owner retained");
			if (failure.status === "rejected") retained = fixtureRetainedError(failure.reason);
			expect(retained).toMatchObject({ kind: "ownership", workspace: firstWorkspace, cause: { kind: "outcome" } });
			await refuses("no retirement requested");
			expect(retirementRequests).toBe(0);
			if (!retained?.retire) throw new Error("retained owner has no explicit retirement operation");

			const firstPass = retained.retire();
			const firstOutcome = settled(firstPass);
			expect(retained.retire()).toBe(firstPass);
			await bounded(requestEntered.promise, "retirement request entered");
			await refuses("retirement request pending");
			expect(proofRequests).toBe(0);

			ack.resolve();
			await bounded(proofEntered.promise, "proof request entered after acknowledgement");
			await refuses("retirement acknowledged but not proved");
			firstProof.reject(proofFailure);
			expect(await bounded(firstOutcome, "retirement proof refused")).toEqual({ status: "rejected", reason: proofFailure });
			await refuses("failed proof");
			expect(retirementRequests).toBe(1);

			const retry = retained.retire();
			secondProof.resolve();
			await bounded(retry, "explicit retry proved retirement");
			expect([retirementRequests, proofRequests]).toEqual([2, 2]);
			expect(firstWorkspace && existsSync(firstWorkspace)).toBe(false);
			expect(retained.commandInput && existsSync(retained.commandInput)).toBe(false);
			const fresh = await bounded(runPeer(), "fresh batch after proved retirement");
			expect(fresh.status === "fulfilled" && fresh.value.points.map(point => point.alpha)).toEqual([5, 6]);
			expect(peerStarts).toBe(1);
			expect(legacy.mock.calls.length).toBe(peerMode === "legacy" ? 1 : 0);
		} finally {
			ack.resolve();
			firstProof.resolve();
			secondProof.resolve();
			try {
				const retirement = retained?.retire?.();
				if (retirement) await bounded(retirement, "retire shared admission fixture");
			} finally {
				legacy.mockRestore();
				if (firstWorkspace) await rm(firstWorkspace, { recursive: true, force: true });
				if (retained?.commandInput) await rm(retained.commandInput, { force: true });
			}
		}
	}, TEST_MS);
}

function holdEightOwnedBatches() {
	const full = Promise.withResolvers<void>();
	const releases = Array.from({ length: 8 }, () => Promise.withResolvers<"settled" | "quarantined">());
	const workspaces: string[] = [];
	const slots: string[] = [];
	const run = (signal?: AbortSignal, slot?: number) => {
		const transport: XfoilOwnedTransport = async (_commands, _options, directory) => {
			workspaces.push(directory);
			if (slot !== undefined) {
				slots[slot] = directory;
				if (workspaces.length === 8) full.resolve();
			}
			const disposition = slot === undefined ? Promise.resolve("settled") : releases[slot]!.promise;
			return {
				capture: new SupervisorOutputCapture(
					Readable.from([Buffer.from(CONVERGED)], { objectMode: false }),
					Readable.from([], { objectMode: false }),
					() => {},
				),
				completion: {
					exit: disposition.then(() => ({ code: 0, signal: null })),
					receipt: disposition.then(result => decodeStartedTerminal(result === "quarantined"
						? { abi: 1, event: "cleanup-failed", reason: "stop", reaped: 1, remainingDirect: 1, quiescent: false }
						: {
							abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null, reaped: 1,
							stdoutBytes: Buffer.byteLength(CONVERGED), stderrBytes: 0, quiescent: true, drained: true,
						})),
				},
				retirement: fixtureRetirement,
			};
		};
		return settled(new XfoilWrapper({ binary: FAKE_BINARY }, transport).analyze(AIRFOIL, CONDITIONS, { signal }));
	};
	const active = releases.map((_, slot) => run(undefined, slot));
	const pending = [...active];
	return {
		full: full.promise, workspaces, slots, active,
		release: (slot: number, result: "settled" | "quarantined") => releases[slot]!.resolve(result),
		run(signal?: AbortSignal) {
			const operation = run(signal);
			pending.push(operation);
			return operation;
		},
		async dispose() {
			for (const release of releases) release.resolve("settled");
			for (const result of await bounded(Promise.all(pending), "eight-slot fixture teardown")) {
				const owner = result.status === "rejected" && fixtureRetainedError(result.reason);
				const retired = owner && owner.retire?.();
				if (retired) await bounded(retired, "retire eight-slot fixture owner");
			}
		},
	};
}

test.serial("XFOIL ownership slots reject the queued ninth and fresh batches on quarantine", async () => {
	const group = holdEightOwnedBatches();
	const queuedSignal = new AbortController();
	const add = spyOn(queuedSignal.signal, "addEventListener");
	const remove = spyOn(queuedSignal.signal, "removeEventListener");
	try {
		await bounded(group.full, "eight owner entries");
		const queued = group.run(queuedSignal.signal);
		await bounded(nextTurn(), "ninth batch waits on capacity");
		group.release(0, "quarantined");
		const failure = await bounded(group.active[0]!, "quarantine one of eight owners");
		if (failure.status !== "rejected") throw new Error("Fixture owner did not enter quarantine");
		const owner = fixtureRetainedError(failure.reason);
		expect(owner).toMatchObject({ kind: "ownership" });
		const rejected = await bounded(queued, "queue rejected without a slot release");
		const fresh = await bounded(group.run(), "fresh batch refused after quarantine");
		for (const outcome of [rejected, fresh]) {
			expect(outcome.status).toBe("rejected");
			if (outcome.status !== "rejected") throw new Error("Batch bypassed quarantine");
			expect(outcome.reason).toMatchObject({ kind: "admission" });
			expect(outcome.reason.cause).toBe(owner);
		}
		expect(add).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledTimes(1);
		expect(remove.mock.calls[0]?.[1]).toBe(add.mock.calls[0]?.[1]);
		expect(group.workspaces).toHaveLength(8);
		expect(group.workspaces.every(path => existsSync(path))).toBe(true);
		if (!owner?.retire) throw new Error("Fixture owner has no retirement operation");
		await bounded(owner.retire(), "explicitly retire the quarantined slot");
		expect(existsSync(group.slots[0]!)).toBe(false);
		const replacement = await bounded(group.run(), "replace the explicitly retired owner");
		expect(replacement).toMatchObject({ status: "fulfilled", value: { converged: true } });
		expect(group.workspaces).toHaveLength(9);
	} finally {
		add.mockRestore();
		remove.mockRestore();
		await group.dispose();
	}
}, TEST_MS);

test.serial("XFOIL ownership slots detach an aborted waiter and admit the next batch after release", async () => {
	const group = holdEightOwnedBatches();
	const controller = new AbortController();
	const reason = Object.freeze({ kind: "queued-owner-fixture-abort" });
	try {
		await bounded(group.full, "eight owner entries");
		const canceled = group.run(controller.signal);
		const next = group.run();
		await bounded(nextTurn(), "both batches queued");
		controller.abort(reason);
		const result = await bounded(canceled, "queued cancellation without a slot release");
		expect(result.status === "rejected" && result.reason).toBe(reason);
		expect(group.workspaces).toHaveLength(8);
		group.release(0, "settled");
		const replacement = await bounded(next, "replacement after proved owner completion");
		expect(replacement).toMatchObject({ status: "fulfilled", value: { converged: true } });
		expect(group.workspaces).toHaveLength(9);
		expect(existsSync(group.slots[0]!)).toBe(false);
		expect(group.slots.slice(1).every(path => existsSync(path))).toBe(true);
	} finally {
		await group.dispose();
	}
}, TEST_MS);

test.serial("XFOIL ownership queue rejects waiter 129 before staging or transport entry", async () => {
	const group = holdEightOwnedBatches();
	const waiters = Array.from({ length: 128 }, () => new AbortController());
	const overflow = new AbortController();
	const cancellation = Object.freeze({ kind: "queue-capacity-fixture-dismissal" });
	const inventory = async () => (await readdir(tmpdir())).filter(name => name.startsWith("xfoil-run-")).sort();
	try {
		await bounded(group.full, "eight owner entries");
		const originalWorkspaces = await inventory();
		let settledWaiters = 0;
		const queued = waiters.map(({ signal }) => group.run(signal).then(outcome => {
			settledWaiters++;
			return outcome;
		}));
		const refused = await bounded(group.run(overflow.signal), "waiter 129 refused without releasing an owner");
		expect(refused.status).toBe("rejected");
		if (refused.status !== "rejected") throw new Error("Overflow batch bypassed the queue");
		expect(refused.reason).toMatchObject({ kind: "admission", message: "XFOIL batch admission queue is full (128 waiters)" });
		expect(isXfoilMandatoryFailure(refused.reason)).toBe(true);
		expect(settledWaiters).toBe(0);
		expect(group.workspaces).toHaveLength(8);
		expect(await inventory()).toEqual(originalWorkspaces);

		// All 128 were genuinely waiting: each rejects with its exact abort
		// reason while the eight owners still hold their slots.
		for (const waiter of waiters) waiter.abort(cancellation);
		const outcomes = await bounded(Promise.all(queued), "cancel all 128 waiters without releasing an owner");
		expect(outcomes.filter(outcome => outcome.status === "rejected" && outcome.reason === cancellation)).toHaveLength(128);
		expect(group.workspaces).toHaveLength(8);
		expect(await inventory()).toEqual(originalWorkspaces);
	} finally {
		for (const waiter of waiters) waiter.abort(cancellation);
		overflow.abort(cancellation);
		await group.dispose();
	}
}, TEST_MS);

test.serial("XFOIL quarantine requests STOP from seven peers without releasing unproved slots", async () => {
	const owners = Array.from({ length: 8 }, () => ({
		entered: Promise.withResolvers<string>(),
		exit: Promise.withResolvers<{ code: number; signal: null }>(),
		receipt: Promise.withResolvers<TerminalReceipt>(),
		stderr: new PassThrough(),
		stopRequests: 0,
	}));
	const lateHandle = Promise.withResolvers<void>();
	const stopReceipt = decodeStartedTerminal({
		abi: 1, event: "settled", reason: "stop", exitCode: null, signal: 15, reaped: 1,
		stdoutBytes: Buffer.byteLength(CONVERGED), stderrBytes: 0, quiescent: true, drained: true,
	});
	const active = owners.map((owner, index) => {
		const transport: XfoilOwnedTransport = async (_commands, _options, directory) => {
			owner.entered.resolve(directory);
			if (index === 7) await lateHandle.promise;
			return {
				capture: new SupervisorOutputCapture(
					Readable.from([Buffer.from(CONVERGED)], { objectMode: false }),
					owner.stderr,
					() => {},
				),
				completion: { exit: owner.exit.promise, receipt: owner.receipt.promise },
				requestStop() {
					owner.stopRequests++;
					// A failed STOP acknowledgement must not affect any peer's
					// request or stand in for missing settlement.
					if (index === 2) return Promise.reject(new Error("fixture STOP acknowledgement failed"));
					return Promise.resolve();
				},
				retirement: fixtureRetirement,
			};
		};
		return settled(new XfoilWrapper({ binary: FAKE_BINARY }, transport).analyze(AIRFOIL, CONDITIONS));
	});
	const queuedSignal = new AbortController();
	const add = spyOn(queuedSignal.signal, "addEventListener");
	const remove = spyOn(queuedSignal.signal, "removeEventListener");
	let replacement: (typeof active)[number] | undefined;
	let replacementStarts = 0;
	try {
		const workspaces = await bounded(Promise.all(owners.map(owner => owner.entered.promise)), "eight active owner entries");
		const failed = owners[0]!;
		failed.receipt.resolve(decodeStartedTerminal({
			abi: 1, event: "cleanup-failed", reason: "stop", reaped: 1, remainingDirect: 1, quiescent: false,
		}));
		failed.exit.resolve({ code: 0, signal: null });
		failed.stderr.end();
		const failure = await bounded(active[0]!, "first owner quarantined");
		const quarantined = failure.status === "rejected" && fixtureRetainedError(failure.reason);
		if (!quarantined || !quarantined.retire) throw new Error("Fixture owner did not enter quarantine");
		expect(owners.map(owner => owner.stopRequests)).toEqual([0, 1, 1, 1, 1, 1, 1, 0]);

		await bounded(quarantined.retire(), "explicitly retire the first owner");
		lateHandle.resolve();
		await bounded(nextTurn(), "late peer handle after admission reopens");
		expect(owners.map(owner => owner.stopRequests)).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
		expect(workspaces.slice(1).every(path => existsSync(path))).toBe(true);

		const replacementTransport: XfoilOwnedTransport = async () => {
			replacementStarts++;
			return {
				capture: new SupervisorOutputCapture(
					Readable.from([Buffer.from(CONVERGED)], { objectMode: false }),
					Readable.from([], { objectMode: false }),
					() => {},
				),
				completion: {
					exit: Promise.resolve({ code: 0, signal: null }),
					receipt: Promise.resolve(decodeStartedTerminal({
						abi: 1, event: "settled", reason: "exit", exitCode: 0, signal: null, reaped: 1,
						stdoutBytes: Buffer.byteLength(CONVERGED), stderrBytes: 0, quiescent: true, drained: true,
					})),
				},
			};
		};
		const probe = new XfoilWrapper({ binary: FAKE_BINARY }, replacementTransport);
		// Use the one slot the first owner freed, but hold that replacement in
		// its transport. The probe must still queue behind all seven peers.
		const refillEntered = Promise.withResolvers<void>();
		const settleRefill = Promise.withResolvers<void>();
		const refill = new XfoilWrapper({ binary: FAKE_BINARY }, async (...args) => {
			refillEntered.resolve();
			await settleRefill.promise;
			return replacementTransport(...args);
		});
		const refilling = settled(refill.analyze(AIRFOIL, CONDITIONS));
		try {
			await bounded(refillEntered.promise, "refill the explicitly retired slot");
			replacement = settled(probe.analyze(AIRFOIL, CONDITIONS, { signal: queuedSignal.signal }));
			const peer = owners[1]!;
			peer.receipt.resolve(stopReceipt);
			await bounded(nextTurn(), "STOP receipt without exit or stderr EOF");
			expect(add).toHaveBeenCalledTimes(1);
			expect(remove).not.toHaveBeenCalled();

			peer.exit.resolve({ code: 0, signal: null });
			await bounded(nextTurn(), "STOP receipt and exit without stderr EOF");
			expect(remove).not.toHaveBeenCalled();
			expect(replacementStarts).toBe(0);
			expect(workspaces.slice(1).every(path => existsSync(path))).toBe(true);

			peer.stderr.end();
			const stopped = await bounded(active[1]!, "one peer fully settled");
			expect(stopped.status === "rejected" && stopped.reason).toMatchObject({ kind: "stopped" });
			expect(await bounded(replacement, "probe admitted after peer settlement")).toMatchObject({
				status: "fulfilled", value: { converged: true },
			});
			expect(remove).toHaveBeenCalledTimes(1);
			expect(replacementStarts).toBe(1);
			expect(existsSync(workspaces[1]!)).toBe(false);
			expect(workspaces.slice(2).every(path => existsSync(path))).toBe(true);
			expect(owners.map(owner => owner.stopRequests)).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
		} finally {
			settleRefill.resolve();
			await bounded(refilling, "refill teardown");
		}
	} finally {
		queuedSignal.abort();
		lateHandle.resolve();
		for (const owner of owners) {
			owner.receipt.resolve(stopReceipt);
			owner.exit.resolve({ code: 0, signal: null });
			if (!owner.stderr.writableEnded) owner.stderr.end();
		}
		try {
			for (const outcome of await bounded(Promise.all(active), "STOP fan-out fixture teardown")) {
				const owner = outcome.status === "rejected" && fixtureRetainedError(outcome.reason);
				const retired = owner && owner.retire?.();
				if (retired) await bounded(retired, "retire STOP fixture owner");
			}
			if (replacement) await bounded(replacement, "queue probe teardown");
		} finally {
			add.mockRestore();
			remove.mockRestore();
		}
	}
}, TEST_MS);

function holdXfoilShutdownDeadline() {
	const nativeSetTimeout = setTimeout;
	const deadlines: (() => void)[] = [];
	const timers: ReturnType<typeof setTimeout>[] = [];
	type RuntimeSetTimeout = (...args: Parameters<typeof setTimeout>) => ReturnType<typeof setTimeout>;
	const timerHost: { setTimeout: RuntimeSetTimeout } = globalThis;
	const timer = spyOn(timerHost, "setTimeout").mockImplementation((callback, delay, ...args) => {
		const handle = nativeSetTimeout(callback, delay, ...args);
		if (delay === 5000) {
			deadlines.push(() => callback(...args));
			timers.push(handle);
		}
		return handle;
	});
	return {
		deadlines,
		dispose() {
			for (const expire of deadlines) expire();
			for (const handle of timers) clearTimeout(handle);
			timer.mockRestore();
		},
	};
}

test.serial("XFOIL shutdown requests STOP and hands off unproved owners at one shared deadline", async () => {
	// The production shutdown latch is permanent; isolate its module state.
	const modulePath = "../../analysis/xfoil/wrapper.ts?shutdown-deadline-fixture";
	const isolated: typeof import("../../analysis/xfoil/wrapper") & {
		shutdownOwnedXfoil?: () => Promise<void>;
	} = await import(modulePath);
	const root = await mkdtemp(join(tmpdir(), "xfoil-shutdown-fixture-"));
	const ownerIds = [0, 1, 2] as const;
	const output = "fixture staged Cp\n";
	const original = "caller destination\n";
	const requests: number[] = [];
	const handoffs: number[] = [];
	const owners = ownerIds.map(index => ({
		destination: join(root, `cp${index}.txt`),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		exit: Promise.withResolvers<{ code: number; signal: null }>(),
		receipt: Promise.withResolvers<TerminalReceipt>(),
		staged: Promise.withResolvers<{ workspace: string; copy: string; cp: string }>(),
		input: undefined as string | undefined,
	}));
	const stopReceipt = decodeStartedTerminal({
		abi: 1, event: "settled", reason: "stop", exitCode: null, signal: 15, reaped: 1,
		stdoutBytes: Buffer.byteLength(CONVERGED), stderrBytes: 0, quiescent: true, drained: true,
	});
	const finish = (owner: (typeof owners)[number]) => {
		owner.receipt.resolve(stopReceipt);
		owner.exit.resolve({ code: 0, signal: null });
		if (!owner.stdout.writableEnded) owner.stdout.end(CONVERGED);
		if (!owner.stderr.writableEnded) owner.stderr.end();
	};
	const timer = holdXfoilShutdownDeadline();
	const { deadlines } = timer;
	const workspaces: string[] = [];
	const operations: Promise<PromiseSettledResult<string>>[] = [];
	let closing: Promise<void> | undefined;
	try {
		for (const index of ownerIds) {
			const owner = owners[index]!;
			await writeFile(owner.destination, original);
			const wrapper = new isolated.XfoilWrapper({ binary: FAKE_BINARY }, async (commands, _options, workspace) => {
				workspaces.push(workspace);
				const copy = join(workspace, commands.find(command => command.startsWith("LOAD "))!.slice(5));
				const cp = join(workspace, commands.find(command => command.startsWith("CPWR "))!.slice(5));
				await writeFile(cp, output);
				const capture = new SupervisorOutputCapture(owner.stdout, owner.stderr, () => {});
				owner.staged.resolve({ workspace, copy, cp });
				return {
					capture, completion: { exit: owner.exit.promise, receipt: owner.receipt.promise },
					requestStop() {
						requests.push(index);
						if (index === 2) return new Promise<void>(() => {});
					},
					handoffOnShutdown() { handoffs.push(index); },
				};
			});
			const internal = wrapper as unknown as WorkspaceCommands;
			const batch = internal.buildCpCommands(AIRFOIL, CONDITIONS.alpha, CONDITIONS.Re, {}, owner.destination);
			owner.input = batch.find(command => command.startsWith("LOAD "))!.slice(5);
			operations.push(settled(internal.execute(batch)));
		}
		const staging = await bounded(Promise.all(owners.map(owner => owner.staged.promise)), "three pre-existing job workspaces");
		const shutdown = isolated.shutdownOwnedXfoil;
		if (!shutdown) throw new Error("Owned XFOIL shutdown coordinator is missing");
		closing = shutdown();
		expect(shutdown()).toBe(closing);
		let closed = false;
		void closing.then(() => { closed = true; }, () => {});
		await bounded(nextTurn(), "STOP requests sent without waiting for acknowledgement");
		expect(requests.sort()).toEqual([0, 1, 2]);
		expect(deadlines).toHaveLength(1);
		expect(handoffs).toEqual([]);

		finish(owners[0]!);
		const stopped = await bounded(operations[0]!, "proved STOP before the shared deadline");
		expect(stopped.status === "rejected" && stopped.reason).toMatchObject({ kind: "stopped" });
		expect(existsSync(staging[0]!.workspace)).toBe(false);
		expect(existsSync(owners[0]!.input!)).toBe(false);
		const stillHeld = async () => {
			for (const index of [1, 2] as const) {
				expect(await readFile(staging[index]!.cp, "utf8")).toBe(output);
				expect((await readFile(owners[index]!.input!)).equals(await readFile(staging[index]!.copy))).toBe(true);
			}
		};
		// Valid receipt and helper exit, but no EOF, still leave one of the
		// unproved slots held. The other owner never acknowledges STOP.
		owners[1]!.receipt.resolve(stopReceipt);
		owners[1]!.exit.resolve({ code: 0, signal: null });
		await stillHeld();
		expect(closed).toBe(false);
		expect(handoffs).toEqual([]);

		deadlines[0]!();
		await bounded(closing, "both unproved owners handed off at the shared deadline");
		expect(handoffs.sort()).toEqual([1, 2]);
		expect(deadlines).toHaveLength(1);
		for (const index of [1, 2] as const) {
			const outcome = await bounded(operations[index]!, "request detached from missing proof");
			expect(outcome.status === "rejected" && outcome.reason).toMatchObject({
				kind: "ownership", workspace: staging[index]!.workspace, commandInput: owners[index]!.input,
				cause: { name: "XfoilShutdownDeadlineError" },
			});
			finish(owners[index]!);
		}
		await bounded(nextTurn(), "late settlement cannot publish or retire a handed-off job");
		await stillHeld();
		for (const owner of owners) expect(await readFile(owner.destination, "utf8")).toBe(original);
		const peer = new isolated.XfoilWrapper({ binary: FAKE_BINARY }, async () => {
			throw new Error("shutdown must not start another transport");
		});
		const refused = await bounded(settled(peer.analyze(AIRFOIL, CONDITIONS)), "fresh work after shutdown");
		expect(refused.status === "rejected" && refused.reason).toMatchObject({ kind: "admission" });
		expect(shutdown()).toBe(closing);
	} finally {
		for (const owner of owners) finish(owner);
		timer.dispose();
		try {
			await bounded(Promise.all(operations), "shutdown fixture teardown");
			if (closing) await bounded(closing, "shutdown coordinator teardown");
		} finally {
			for (const workspace of workspaces) await rm(workspace, { recursive: true, force: true });
			for (const owner of owners) {
				if (owner.input) await rm(owner.input, { force: true });
				owner.stdout.destroy();
				owner.stderr.destroy();
			}
			await rm(root, { recursive: true, force: true });
		}
	}
}, TEST_MS);

test.serial("XFOIL shutdown revokes START while identity persistence is stalled", async () => {
	const modulePath = "../../analysis/xfoil/wrapper.ts?shutdown-prelaunch-fixture";
	const isolated: typeof import("../../analysis/xfoil/wrapper") = await import(modulePath);
	const root = await mkdtemp(join(tmpdir(), "xfoil-prelaunch-fixture-"));
	const original = "caller Cp destination\n";
	const stagedCp = "fixture Cp result\n";
	const jobs = ["control", "before-deadline", "after-deadline"].map(id => ({
		id, destination: join(root, `${id}.txt`),
		entered: Promise.withResolvers<void>(),
		persistence: Promise.withResolvers<void>(),
		persisted: Promise.withResolvers<void>(),
		receipt: Promise.withResolvers<TerminalReceipt>(),
		exit: Promise.withResolvers<{ code: number; signal: null }>(),
		stdout: new PassThrough(), stderr: new PassThrough(),
		starts: 0, stops: 0, handoffs: 0, workspace: "", commandInput: "", record: "", localCp: "",
	}));
	const [control, beforeDeadline, afterDeadline] = [jobs[0]!, jobs[1]!, jobs[2]!];
	const returned = (job: (typeof jobs)[number], started: boolean) => {
		const terminal: TerminalReceipt = {
			abi: 1, event: "settled", reason: started ? "exit" : "stop", exitCode: started ? 0 : null,
			signal: null, reaped: started ? 1 : 0, stdoutBytes: started ? Buffer.byteLength(CONVERGED) : 0,
			stderrBytes: 0, quiescent: true, drained: true,
		};
		if (started) job.receipt.resolve(decodeStartedTerminal(terminal));
		else {
			const decoder = new SupervisorReceiptDecoder();
			decoder.push(Buffer.from(`{"abi":1,"event":"ready"}\n${JSON.stringify(terminal)}\n`));
			job.receipt.resolve(decoder.finish());
		}
		job.exit.resolve({ code: 0, signal: null });
		if (!job.stdout.writableEnded) job.stdout.end(started ? CONVERGED : "");
		if (!job.stderr.writableEnded) job.stderr.end();
	};
	const operations: Promise<PromiseSettledResult<string>>[] = [];
	let shutdown: Promise<void> | undefined;
	let timer: ReturnType<typeof holdXfoilShutdownDeadline> | undefined;
	try {
		for (const job of jobs) {
			await writeFile(job.destination, original);
			const wrapper = new isolated.XfoilWrapper({ binary: FAKE_BINARY }, async (commands, _options, workspace) => {
				job.workspace = workspace;
				job.localCp = join(workspace, commands.find(command => command.startsWith("CPWR "))!.slice(5));
				job.record = JSON.stringify({ job: job.id, workspace }) + "\n";
				await writeFile(join(workspace, "job.json"), job.record, { mode: 0o600, flag: "wx" });
				await writeFile(job.localCp, stagedCp);
				return {
					capture: new SupervisorOutputCapture(job.stdout, job.stderr, () => {}),
					completion: { exit: job.exit.promise, receipt: job.receipt.promise },
					prelaunch: {
						async persistIdentity() {
							job.entered.resolve();
							await job.persistence.promise;
							job.persisted.resolve();
						},
						start() { job.starts++; },
					},
					requestStop() { job.stops++; },
					handoffOnShutdown() { job.handoffs++; },
				};
			});
			const internal = wrapper as unknown as WorkspaceCommands;
			const batch = internal.buildCpCommands(AIRFOIL, CONDITIONS.alpha, CONDITIONS.Re, {}, job.destination);
			job.commandInput = batch.find(command => command.startsWith("LOAD "))!.slice(5);
			operations.push(settled(internal.execute(batch)));
		}
		await bounded(Promise.all(jobs.map(job => job.entered.promise)), "three identity persistence operations stalled");
		expect(jobs.map(job => job.starts)).toEqual([0, 0, 0]);
		control.persistence.resolve();
		await bounded(control.persisted.promise, "control identity proof completed");
		await bounded(nextTurn(), "control START after proof");
		expect(control.starts).toBe(1);
		returned(control, true);
		expect(await bounded(operations[0]!, "control settled")).toEqual({ status: "fulfilled", value: CONVERGED });
		expect(await readFile(control.destination, "utf8")).toBe(stagedCp);

		timer = holdXfoilShutdownDeadline();
		shutdown = isolated.shutdownOwnedXfoil();
		let closed = false;
		void shutdown.then(() => { closed = true; });
		expect(jobs.map(job => job.stops)).toEqual([0, 1, 1]);
		expect(timer.deadlines).toHaveLength(1);

		beforeDeadline.persistence.resolve();
		await bounded(beforeDeadline.persisted.promise, "persistence returns during shutdown window");
		await bounded(nextTurn(), "STOP bars START during shutdown window");
		expect(beforeDeadline.starts).toBe(0);
		returned(beforeDeadline, false);
		const stopped = await bounded(operations[1]!, "STOP proved without START");
		expect(stopped.status === "rejected" && stopped.reason).toMatchObject({ kind: "stopped" });
		expect(existsSync(beforeDeadline.workspace)).toBe(false);
		expect(closed).toBe(false);
		expect(afterDeadline.handoffs).toBe(0);

		timer.deadlines[0]!();
		await bounded(shutdown, "shutdown finishes without identity persistence");
		expect(jobs.map(job => job.handoffs)).toEqual([0, 0, 1]);
		const detached = await bounded(operations[2]!, "pending preparation detached");
		expect(detached.status === "rejected" && detached.reason).toMatchObject({
			kind: "ownership", workspace: afterDeadline.workspace, commandInput: afterDeadline.commandInput,
			cause: { name: "XfoilShutdownDeadlineError" },
		});
		expect(await readFile(join(afterDeadline.workspace, "job.json"), "utf8")).toBe(afterDeadline.record);

		afterDeadline.persistence.resolve();
		await bounded(afterDeadline.persisted.promise, "persistence returns after handoff");
		// Even synthetic successful output arriving late cannot be published.
		returned(afterDeadline, true);
		await bounded(nextTurn(), "late persistence and output ignored");
		expect(jobs.map(job => job.starts)).toEqual([1, 0, 0]);
		expect(await readFile(afterDeadline.localCp, "utf8")).toBe(stagedCp);
		expect(existsSync(afterDeadline.commandInput)).toBe(true);
		expect(await readFile(join(afterDeadline.workspace, "job.json"), "utf8")).toBe(afterDeadline.record);
		expect(await readFile(beforeDeadline.destination, "utf8")).toBe(original);
		expect(await readFile(afterDeadline.destination, "utf8")).toBe(original);
	} finally {
		for (const job of jobs) {
			job.persistence.resolve();
			returned(job, job.starts > 0);
		}
		timer?.dispose();
		try {
			await bounded(Promise.all(operations), "prelaunch fixture teardown");
			if (shutdown) await bounded(shutdown, "prelaunch shutdown teardown");
		} finally {
			for (const job of jobs) {
				if (job.workspace) await rm(job.workspace, { recursive: true, force: true });
				if (job.commandInput) await rm(job.commandInput, { force: true });
				job.stdout.destroy();
				job.stderr.destroy();
			}
			await rm(root, { recursive: true, force: true });
		}
	}
}, TEST_MS);

for (const retain of [true, false]) {
	test.serial(`XFOIL workspace ${retain ? "survives unproved ownership" : "cleans up an ordinary failure"} without publishing output`, async () => {
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
		const execution = spyOn(wrapper as unknown as ProcessTransport, "executeProcess");
		const failure = retain
			? Object.assign(new Error("fixture ownership could not be proved"), { kind: "ownership" as const })
			: new Error("fixture settled transport failure");
		const cp = "1.0 -0.1\n0.05 -1.2\n0.08 -1.0\n1.0 0.1\n";
		let workspace: string | undefined;
		let copiedInput: string | undefined;
		let stagedOutput: string | undefined;
		let inputBytes: Buffer | undefined;
		const pathFor = (commands: string[], prefix: string): string =>
			commands.find(command => command.startsWith(prefix))!.slice(prefix.length);
		const transport = spyOn(wrapper as unknown as DirectoryTransport, "executeInDirectory")
			.mockImplementation(async (commands, _options, directory) => {
				workspace = directory;
				copiedInput = join(directory, pathFor(commands, "LOAD "));
				stagedOutput = join(directory, pathFor(commands, "CPWR "));
				inputBytes = await readFile(copiedInput);
				await writeFile(stagedOutput, cp);
				throw failure;
			});
		const operation = settled(wrapper.getCpDistribution(AIRFOIL, CONDITIONS.alpha, CONDITIONS.Re));
		try {
			const outcome = await bounded(operation, "Cp workspace settlement");
			const commands = execution.mock.calls[0]?.[0] ?? [];
			const commandInput = pathFor(commands, "LOAD ");
			const destination = pathFor(commands, "CPWR ");
			if (!inputBytes || !copiedInput || !stagedOutput) throw new Error("Missing staged fixture files");
			expect(inputBytes.length).toBeGreaterThan(0);
			expect({
				sameFailure: outcome.status === "rejected" && outcome.reason === failure,
				attempts: transport.mock.calls.length,
				workspace: !!workspace && existsSync(workspace),
				commandInput: existsSync(commandInput),
				copiedInput: !!copiedInput && existsSync(copiedInput),
				stagedOutput: !!stagedOutput && existsSync(stagedOutput),
				destination: existsSync(destination),
			}).toEqual({
				sameFailure: true, attempts: 1, workspace: retain, commandInput: retain,
				copiedInput: retain, stagedOutput: retain, destination: false,
			});
			if (retain) {
				expect((await readFile(commandInput)).equals(inputBytes)).toBe(true);
				expect((await readFile(copiedInput)).equals(inputBytes)).toBe(true);
				expect(await readFile(stagedOutput, "utf8")).toBe(cp);
			}
		} finally {
			try { await bounded(operation, "Cp workspace teardown"); }
			finally {
				const load = execution.mock.calls[0]?.[0]?.find(command => command.startsWith("LOAD "));
				execution.mockRestore();
				transport.mockRestore();
				// Only this fake has no live owner; real retained paths require explicit retirement.
				if (workspace) await rm(workspace, { recursive: true, force: true });
				if (load) await rm(load.slice(5), { force: true });
			}
		}
	}, TEST_MS);
}

async function captureOutcomeFailure(receipt: TerminalReceipt): Promise<SupervisorCaptureError> {
	const capture = new SupervisorOutputCapture(
		Readable.from([Buffer.from(CONVERGED)], { objectMode: false }),
		Readable.from([], { objectMode: false }),
		() => {},
	);
	const outcome = await bounded(settled(capture.consume({
		exit: Promise.resolve({ code: 0, signal: null }),
		receipt: Promise.resolve(receipt),
	})), "capture refuses unproved output");
	if (outcome.status !== "rejected" || !(outcome.reason instanceof SupervisorCaptureError)) {
		throw new Error("Expected a typed supervisor capture failure");
	}
	expect(outcome.reason.kind).toBe("outcome");
	return outcome.reason;
}

const failureCases = [
	{
		kind: "ownership",
		createError: () => Object.assign(
			new Error("fixture ownership confirmation timed out", { cause: new Error("fixture terminal receipt missing") }),
			{ kind: "ownership" as const },
		),
	},
	{
		kind: "supervisor protocol",
		createError: () => new SupervisorProtocolError("fixture timed out with an incomplete receipt"),
	},
	{
		kind: "supervisor stream capture",
		createError: () => new SupervisorCaptureError(
			"transport", "fixture capture timed out without stream EOF", new Error("fixture stdout closed before EOF"),
		),
	},
	{
		kind: "supervisor output limit",
		createError: () => new SupervisorCaptureError(
			"output-limit", "fixture capture timed out after exceeding its output limit",
		),
	},
	{
		kind: "supervisor output consumer",
		createError: () => new SupervisorCaptureError(
			"consumer", "fixture output consumer timed out", new Error("fixture consumer was not ready"),
		),
	},
	{
		kind: "supervisor outcome without quiescence",
		createError: () => captureOutcomeFailure({
			abi: 1, event: "cleanup-failed", reason: "exit", reaped: 1, remainingDirect: 1, quiescent: false,
		}),
	},
	{
		kind: "supervisor outcome without drain",
		createError: () => captureOutcomeFailure({
			abi: 1, event: "settled", reason: "transport", exitCode: 0, signal: null, reaped: 1,
			stdoutBytes: Buffer.byteLength(CONVERGED), stderrBytes: 0, quiescent: true, drained: false,
		}),
	},
	{
		kind: "supervisor retained channel preparation",
		createError: () => new SupervisorChannelPreparationError(
			new Error("fixture channel setup failed"),
			new Error("fixture channel retirement timed out"),
			{
				directory: "/fixture-only/retained-supervisor-channels",
				directoryState: "retained",
				retired: Promise.resolve(),
				async retire() {},
			},
		),
	},
] as const;
const failureRoutes = ["service point", "routed polar", "ASEQ", "explicit alpha list"] as const;
for (const { kind, createError, route } of failureCases.flatMap(failure => failureRoutes.map(route => ({ ...failure, route })))) {
	test.serial(`XFOIL ${kind} failure stops ${route} without caller abort`, async () => {
		const cache = getAnalysisCache();
		const airfoil = { ...AIRFOIL, id: `xfoil-failure-fixture-${kind}-${route}` };
		const controller = new AbortController();
		const { alpha, Re } = CONDITIONS;
		const range = { start: 5, end: 6, step: 1 };
		const failure = await createError();
		const retire = failure instanceof SupervisorChannelPreparationError ? spyOn(failure.resources, "retire") : undefined;
		// Inject the transport's failure at the process boundary. This does not
		// exercise directory retention, native ownership, or retirement.
		const transport = spyOn(XfoilWrapper.prototype as unknown as ProcessTransport, "executeProcess")
			.mockImplementation(async commands => {
				if (commands.includes("ALFA 6")) return CONVERGED;
				throw failure;
			});
		const fallback = spyOn(NeuralFoilEngine.prototype, "analyzeAirfoil");
		const write = spyOn(cache, "set");
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		const service = new AnalysisService();
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
		const config = { engine: "xfoil", signal: controller.signal, fallbackToNeuralFoil: true } as const;
		const progress: number[] = [];
		async function run(): Promise<unknown> {
			switch (route) {
				case "service point": return service.analyze(airfoil, alpha, Re, config);
				case "routed polar": return service.generatePolar(airfoil, range, Re, 0, config);
				default: return wrapper.generatePolar(
					airfoil, range, Re, {}, done => { progress.push(done); },
					route === "explicit alpha list" ? [5, 6] : undefined, { signal: controller.signal },
				);
			}
		}
		try {
			const outcome = await bounded(settled(run()), `${route} ${kind} failure`);
			const attempts = transport.mock.calls.flatMap(([commands]) =>
				commands.filter(command => command.startsWith("ALFA ") || command.startsWith("ASEQ ")),
			);
			expect({
				status: outcome.status,
				sameFailure: outcome.status === "rejected" && outcome.reason === failure,
				aborted: controller.signal.aborted,
				attempts, fallback: fallback.mock.calls.length, cacheWrites: write.mock.calls.length, progress,
			}).toEqual({
				status: "rejected", sameFailure: true, aborted: false,
				attempts: [route === "ASEQ" ? "ASEQ 5 6 1" : "ALFA 5"],
				fallback: 0, cacheWrites: 0, progress: [],
			});
			if (retire) expect(retire).not.toHaveBeenCalled();
		} finally {
			const calls = transport.mock.calls;
			retire?.mockRestore();
			warn.mockRestore();
			write.mockRestore();
			fallback.mockRestore();
			transport.mockRestore();
			cache.invalidateAirfoil(airfoil.id);
			if (kind === "ownership") {
				// This fake has no owner; remove only its generated LOAD inputs.
				for (const [commands] of calls) {
					const load = commands.find(command => command.startsWith("LOAD "));
					if (load) await rm(load.slice(5), { force: true });
				}
			}
		}
	}, TEST_MS);
}

for (const failure of [null, new Error("fixture transport failed while cancelling")]) {
	test.serial(`routed XFOIL polar stops retry and engine fallback on ${failure ? "abort with failure" : "abort"}`, async () => {
		const worker = holdFirstWorker("");
		const fallback = spyOn(NeuralFoilEngine.prototype, "analyzeAirfoil");
		const controller = new AbortController();
		const reason = new Error("fixture caller cancelled routed polar");
		const operation = settled(router.generatePolar(
			AIRFOIL, { start: 5, end: 6, step: 1 }, CONDITIONS.Re,
			{ engine: "xfoil", signal: controller.signal, fallbackToNeuralFoil: true },
		));
		try {
			const entry = await bounded(worker.entered.promise, "first routed polar point");
			controller.abort(reason);
			expect(existsSync(entry.directory)).toBe(true);
			worker.release.resolve(failure ?? reason);
			const outcome = await bounded(operation, "cancelled routed polar settlement");
			expect({
				forwarded: entry.signal === controller.signal,
				attempts: worker.transport.mock.calls.length,
				fallback: fallback.mock.calls.length,
				status: outcome.status,
				exactReason: outcome.status === "rejected" && outcome.reason === (failure ?? reason),
				workspacePresent: existsSync(entry.directory),
			}).toEqual({
				forwarded: true, attempts: 1, fallback: 0, status: "rejected", exactReason: true,
				workspacePresent: false,
			});
		} finally {
			worker.release.resolve(null);
			try { await bounded(operation, "routed polar teardown"); }
			finally { worker.transport.mockRestore(); fallback.mockRestore(); }
		}
	}, TEST_MS);
}

test.serial("an in-process worker holds the real wrapper workspace until release", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const operation = settled(wrapper.analyze(AIRFOIL, CONDITIONS));
	try {
		const { directory } = await bounded(worker.entered.promise, "worker entry");
		expect(existsSync(directory)).toBe(true);
		worker.release.resolve(null);
		const outcome = await bounded(operation, "wrapper settlement");
		expect(outcome).toMatchObject({ status: "fulfilled", value: { converged: true } });
		expect(worker.transport).toHaveBeenCalledTimes(1);
		expect(existsSync(directory)).toBe(false);
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(operation, "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

test.serial("abort discards late ASEQ progress and successful output", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const controller = new AbortController();
	const reason = Object.freeze({ kind: "discard-late-polar" });
	const progress: number[] = [];
	const operation = settled(wrapper.generatePolar(
		AIRFOIL, { start: 5, end: 6, step: 1 }, CONDITIONS.Re, {},
		(done) => progress.push(done), undefined, { signal: controller.signal },
	));
	try {
		const entry = await bounded(worker.entered.promise, "active ASEQ worker");
		const onChunk = worker.transport.mock.calls[0]?.[1]?.onChunk;
		expect(onChunk).toBeFunction();
		const stored = "Point added to stored polar\n";
		onChunk!(stored);
		controller.abort(reason);
		onChunk!(stored + stored);
		worker.release.resolve(null);
		const outcome = await bounded(operation, "late ASEQ settlement");
		expect(existsSync(entry.directory)).toBe(false);
		expect({ progress, outcome }).toEqual({ progress: [1], outcome: { status: "rejected", reason } });
		if (outcome.status === "rejected") expect(outcome.reason).toBe(reason);
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(operation, "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

for (const alphas of [undefined, [5, 6]]) {
	const mode = alphas ? "explicit points" : "timeout recovery";
	test.serial(`abort between ${mode} prevents the next point`, async () => {
		const worker = holdFirstWorker();
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
		const controller = new AbortController();
		const reason = Object.freeze({ kind: "stop-after-first-point" });
		const progress: number[] = [];
		const operation = settled(wrapper.generatePolar(
			AIRFOIL, { start: 5, end: 6, step: 1 }, CONDITIONS.Re, {},
			(done) => {
				progress.push(done);
				controller.abort(reason);
			},
			alphas,
			{ signal: controller.signal },
		));
		try {
			await bounded(worker.entered.promise, `first worker: ${mode}`);
			worker.release.resolve(alphas ? null : new Error("XFOIL timed out after fixture deadline"));
			const outcome = await bounded(operation, `${mode} settlement`);
			const point = worker.transport.mock.calls[alphas ? 0 : 1];
			expect(point?.[0]).toContain("ALFA 5");
			expect({
				attempts: worker.transport.mock.calls.length,
				forwarded: point?.[1]?.signal === controller.signal,
				progress,
				status: outcome.status,
				exactReason: outcome.status === "rejected" && outcome.reason === reason,
			}).toEqual({
				attempts: alphas ? 1 : 2, forwarded: true, progress: [1], status: "rejected", exactReason: true,
			});
		} finally {
			worker.release.resolve(null);
			try {
				await bounded(operation, "fixture teardown");
			} finally {
				worker.transport.mockRestore();
			}
		}
	}, TEST_MS);
}

test.serial("wrapper cancellation after worker cleanup is not a numerical retry", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const controller = new AbortController();
	const reason = new DOMException("fixture caller aborted", "AbortError");
	const conditions = { ...CONDITIONS, retryStrategy: { ...DEFAULT_RETRY_STRATEGY, maxRetries: 1 } };
	const operation = settled(wrapper.analyzeWithRetry(AIRFOIL, conditions, { signal: controller.signal }));
	let settledEarly = false;
	void operation.then(() => {
		settledEarly = true;
	});
	try {
		const entry = await bounded(worker.entered.promise, "running wrapper");
		controller.abort(reason);
		await bounded(nextTurn(), "abort before worker cleanup");
		expect(settledEarly).toBe(false);
		expect(existsSync(entry.directory)).toBe(true);
		worker.release.resolve(reason);
		const outcome = await bounded(operation, "aborted wrapper settlement");
		expect(existsSync(entry.directory)).toBe(false);
		expect({
			attempts: worker.transport.mock.calls.length,
			forwarded: entry.signal === controller.signal,
			status: outcome.status,
			exactReason: outcome.status === "rejected" && outcome.reason === reason,
		}).toEqual({ attempts: 1, forwarded: true, status: "rejected", exactReason: true });
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(operation, "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

test.serial("an ownership-shaped caller abort reason does not retain XFOIL files", async () => {
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const execution = spyOn(wrapper as unknown as ProcessTransport, "executeProcess");
	const worker = holdFirstWorker();
	const controller = new AbortController();
	const reason = Object.assign(new Error("fixture caller cancelled"), { kind: "ownership" as const });
	const operation = settled(wrapper.analyze(AIRFOIL, CONDITIONS, { signal: controller.signal }));
	let directory: string | undefined;
	try {
		directory = (await bounded(worker.entered.promise, "running caller-abort fixture")).directory;
		controller.abort(reason);
		worker.release.resolve(null);
		const outcome = await bounded(operation, "caller-abort settlement");
		const input = execution.mock.calls[0]?.[0]?.find(command => command.startsWith("LOAD "))?.slice(5);
		expect(outcome.status === "rejected" && outcome.reason === reason).toBe(true);
		expect(existsSync(directory)).toBe(false);
		expect(input && existsSync(input)).toBe(false);
	} finally {
		worker.release.resolve(null);
		try { await bounded(operation, "caller-abort teardown"); }
		finally {
			const input = execution.mock.calls[0]?.[0]?.find(command => command.startsWith("LOAD "))?.slice(5);
			const entered = worker.transport.mock.calls.length > 0;
			execution.mockRestore();
			worker.transport.mockRestore();
			if (input) await rm(input, { force: true });
			if (entered && !directory) {
				directory = (await bounded(worker.entered.promise, "caller-abort entry teardown")).directory;
			}
			if (directory) await rm(directory, { recursive: true, force: true });
		}
	}
}, TEST_MS);

test.serial("pool cancellation rejects a queued job without dispatching it", async () => {
	const worker = holdFirstWorker();
	const pool = new XfoilProcessPool({ workers: 1, xfoilPath: FAKE_BINARY });
	const controller = new AbortController();
	const reason = new DOMException("fixture queued caller aborted", "AbortError");
	const active = settled(pool.analyze(AIRFOIL, CONDITIONS));
	let queued: Promise<PromiseSettledResult<AeroResult>> | undefined;
	const observed: { queued?: PromiseSettledResult<AeroResult> } = {};
	try {
		await bounded(worker.entered.promise, "active pool worker");
		queued = settled(pool.analyze(AIRFOIL, CONDITIONS, { signal: controller.signal }));
		void queued.then((outcome) => {
			observed.queued = outcome;
		});
		await bounded(nextTurn(), "queue admission");
		expect(pool.getStats()).toMatchObject({ activeWorkers: 1, queuedJobs: 1 });
		controller.abort(reason);
		await bounded(nextTurn(), "queued cancellation");
		const beforeRelease = pool.getStats();
		const canceledBeforeRelease =
			observed.queued?.status === "rejected" && observed.queued.reason === reason;
		worker.release.resolve(null);
		const [activeResult, queuedResult] = await bounded(Promise.all([active, queued]), "pool settlement");
		expect(activeResult).toMatchObject({ status: "fulfilled", value: { converged: true } });
		expect({
			canceledBeforeRelease,
			queuedBeforeRelease: beforeRelease.queuedJobs,
			activeBeforeRelease: beforeRelease.activeWorkers,
			attempts: worker.transport.mock.calls.length,
			status: queuedResult.status,
			exactReason: queuedResult.status === "rejected" && queuedResult.reason === reason,
		}).toEqual({
			canceledBeforeRelease: true, queuedBeforeRelease: 0, activeBeforeRelease: 1,
			attempts: 1, status: "rejected", exactReason: true,
		});
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(pool.shutdown(), "pool shutdown");
			await bounded(Promise.all([active, queued]), "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

test.serial("pre-aborted point requests never enter wrapper or pool transport", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const pool = new XfoilProcessPool({ workers: 1, xfoilPath: FAKE_BINARY });
	const reason = Object.freeze({ kind: "pre-aborted" });
	const signal = AbortSignal.abort(reason);
	worker.release.resolve(null);
	try {
		for (const result of await bounded(Promise.all([
			settled(wrapper.analyze(AIRFOIL, CONDITIONS, { signal })),
			settled(pool.analyze(AIRFOIL, CONDITIONS, { signal })),
		]), "pre-abort settlement")) {
			expect(result.status).toBe("rejected");
			if (result.status === "rejected") expect(result.reason).toBe(reason);
		}
		expect(worker.transport).not.toHaveBeenCalled();
	} finally {
		await pool.shutdown();
		worker.transport.mockRestore();
	}
}, TEST_MS);

test.serial("a running pool request keeps its worker until the transport settles", async () => {
	const worker = holdFirstWorker();
	const pool = new XfoilProcessPool({ workers: 1, xfoilPath: FAKE_BINARY });
	const controller = new AbortController();
	const reason = Object.freeze({ kind: "discard-late-success" });
	const active = settled(pool.analyze(AIRFOIL, CONDITIONS, { signal: controller.signal }));
	let queued: Promise<PromiseSettledResult<AeroResult>> | undefined;
	try {
		const entry = await bounded(worker.entered.promise, "active pool worker");
		controller.abort(reason);
		queued = settled(pool.analyze(AIRFOIL, CONDITIONS));
		await bounded(nextTurn(), "following request queues");
		expect(pool.getStats()).toMatchObject({ activeWorkers: 1, queuedJobs: 1 });
		expect(worker.transport).toHaveBeenCalledTimes(1);
		expect(existsSync(entry.directory)).toBe(true);
		worker.release.resolve(null);
		const [first, second] = await bounded(Promise.all([active, queued]), "pool settlement");
		expect(entry.signal).toBe(controller.signal);
		expect(first.status).toBe("rejected");
		if (first.status === "rejected") expect(first.reason).toBe(reason);
		expect(second).toMatchObject({ status: "fulfilled", value: { converged: true } });
		expect(worker.transport).toHaveBeenCalledTimes(2);
		expect(existsSync(entry.directory)).toBe(false);
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(pool.shutdown(), "pool shutdown");
			await bounded(Promise.all([active, queued]), "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

test.serial("a transport failure is not replaced by a caller abort reason or retried", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const controller = new AbortController();
	const conditions = { ...CONDITIONS, retryStrategy: { ...DEFAULT_RETRY_STRATEGY, maxRetries: 1 } };
	const active = settled(wrapper.analyzeWithRetry(AIRFOIL, conditions, { signal: controller.signal }));
	const failure = new Error("fixture transport failure during abort");
	try {
		const entry = await bounded(worker.entered.promise, "active wrapper");
		controller.abort(new Error("fixture caller abort"));
		worker.release.resolve(failure);
		const result = await bounded(active, "transport failure");
		expect(result.status).toBe("rejected");
		if (result.status === "rejected") expect(result.reason).toBe(failure);
		expect(worker.transport).toHaveBeenCalledTimes(1);
		expect(existsSync(entry.directory)).toBe(false);
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(active, "fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

test.serial("active ASEQ abort settles after cleanup without per-point recovery", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const analyzePoint = spyOn(wrapper, "analyze");
	const controller = new AbortController();
	// AbortSignal.reason is caller-controlled. A timeout-shaped message must
	// not turn the exact abort reason into numerical recovery.
	const reason = new Error("fixture caller timed out");
	let progressCalls = 0;
	const operation = settled(wrapper.generatePolar(
		AIRFOIL, { start: 5, end: 6, step: 1 }, CONDITIONS.Re, {},
		() => { progressCalls++; }, undefined, { signal: controller.signal },
	));
	let settledEarly = false;
	void operation.then(() => {
		settledEarly = true;
	});
	try {
		const entry = await bounded(worker.entered.promise, "active ASEQ worker");
		expect(worker.transport.mock.calls[0]?.[0]).toContain("ASEQ 5 6 1");
		controller.abort(reason);
		await bounded(nextTurn(), "abort before ASEQ worker cleanup");
		expect(settledEarly).toBe(false);
		expect(existsSync(entry.directory)).toBe(true);

		worker.release.resolve(reason);
		const outcome = await bounded(operation, "aborted ASEQ settlement");
		expect(existsSync(entry.directory)).toBe(false);
		expect({
			attempts: worker.transport.mock.calls.length,
			pointCalls: analyzePoint.mock.calls.length,
			progressCalls,
			forwarded: entry.signal === controller.signal,
			status: outcome.status,
			exactReason: outcome.status === "rejected" && outcome.reason === reason,
		}).toEqual({
			attempts: 1, pointCalls: 0, progressCalls: 0,
			forwarded: true, status: "rejected", exactReason: true,
		});
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(operation, "fixture teardown");
		} finally {
			analyzePoint.mockRestore();
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);

const CL_RANGE = { start: 0.2, end: 0.4, step: 0.2 };

test.serial("pre-aborted CSEQ does not start transport", async () => {
	const worker = holdFirstWorker();
	const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
	const reason = Object.freeze({ kind: "pre-aborted-cl-sweep" });
	worker.release.resolve(null);
	try {
		const pending = wrapper.generateCLPolar(AIRFOIL, CL_RANGE, CONDITIONS.Re, {}, {
			signal: AbortSignal.abort(reason),
		});
		const outcome = await bounded(settled(pending), "pre-aborted CSEQ settlement");
		expect({
			status: outcome.status,
			exactReason: outcome.status === "rejected" && outcome.reason === reason,
			attempts: worker.transport.mock.calls.length,
		}).toEqual({ status: "rejected", exactReason: true, attempts: 0 });
	} finally {
		worker.transport.mockRestore();
	}
}, TEST_MS);

for (const failure of [null, new Error("fixture CSEQ transport failure")]) {
	const completion = failure ? "transport failure" : "late success";
	test.serial(`active CSEQ abort waits for ${completion} and rejects after cleanup`, async () => {
		const worker = holdFirstWorker();
		const wrapper = new XfoilWrapper({ binary: FAKE_BINARY });
		const controller = new AbortController();
		const reason = Object.freeze({ kind: "active-cl-sweep-abort" });
		const operation = settled(wrapper.generateCLPolar(AIRFOIL, CL_RANGE, CONDITIONS.Re, {}, {
			signal: controller.signal,
		}));
		let settledEarly = false;
		void operation.then(() => {
			settledEarly = true;
		});
		try {
			const entry = await bounded(worker.entered.promise, "active CSEQ worker");
			expect(worker.transport.mock.calls[0]?.[0]).toContain("CSEQ 0.2 0.4 0.2");
			controller.abort(reason);
			await bounded(nextTurn(), "abort before CSEQ transport settlement");
			expect(settledEarly).toBe(false);
			expect(existsSync(entry.directory)).toBe(true);

			worker.release.resolve(failure);
			const outcome = await bounded(operation, "aborted CSEQ settlement");
			expect(existsSync(entry.directory)).toBe(false);
			expect({
				status: outcome.status,
				exactReason: outcome.status === "rejected" && outcome.reason === (failure ?? reason),
				forwarded: entry.signal === controller.signal,
				attempts: worker.transport.mock.calls.length,
			}).toEqual({ status: "rejected", exactReason: true, forwarded: true, attempts: 1 });
		} finally {
			worker.release.resolve(null);
			try {
				await bounded(operation, "fixture teardown");
			} finally {
				worker.transport.mockRestore();
			}
		}
	}, TEST_MS);
}

test.serial("generateCLPolarWithXfoil preserves the caller's abort reason after CSEQ cleanup", async () => {
	const worker = holdFirstWorker();
	const controller = new AbortController();
	const reason = Object.freeze({ kind: "abort-cl-sweep-via-helper" });
	const operation = settled(generateCLPolarWithXfoil(AIRFOIL, CL_RANGE, CONDITIONS.Re, {}, {
		signal: controller.signal,
	}));
	let settledEarly = false;
	void operation.then(() => {
		settledEarly = true;
	});
	try {
		const entry = await bounded(worker.entered.promise, "helper CSEQ entry");
		expect(worker.transport.mock.calls[0]?.[0]).toContain("CSEQ 0.2 0.4 0.2");
		controller.abort(reason);
		await bounded(nextTurn(), "abort with helper transport held");
		expect(settledEarly).toBe(false);
		expect(existsSync(entry.directory)).toBe(true);

		worker.release.resolve(null);
		const outcome = await bounded(operation, "helper CSEQ settlement");
		expect(existsSync(entry.directory)).toBe(false);
		expect({
			status: outcome.status,
			exactReason: outcome.status === "rejected" && outcome.reason === reason,
			forwarded: entry.signal === controller.signal,
			attempts: worker.transport.mock.calls.length,
		}).toEqual({ status: "rejected", exactReason: true, forwarded: true, attempts: 1 });
	} finally {
		worker.release.resolve(null);
		try {
			await bounded(operation, "helper fixture teardown");
		} finally {
			worker.transport.mockRestore();
		}
	}
}, TEST_MS);
