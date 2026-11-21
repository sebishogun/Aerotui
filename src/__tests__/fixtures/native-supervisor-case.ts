import { expect } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, readlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SupervisorReceiptDecoder, type SupervisorReceipt, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";
import { SupervisorCaptureError, SupervisorOutputCapture } from "../../integrations/native-supervisor-output";
import type { SupervisorChannels } from "../../integrations/native-supervisor-channels";
import * as channelModule from "../../integrations/native-supervisor-channels";

async function withFixtureDeadline<T>(pending: Promise<T>, milliseconds: number, reason: Error): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(reason), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}

async function identity(pid: number): Promise<string | null> {
	try {
		const stat = await readFile(`/proc/${pid}/stat`, "utf8");
		return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

export interface NativeCaseContext {
	readonly workspace: string;
	readonly helperPid: number;
	readonly helperStart: string;
	readonly child: ChildProcess;
	readonly channels: SupervisorChannels;
	/** Raw decoder delivery, independent of the serial observer's progress. */
	readonly terminalDelivered: TerminalReceipt | undefined;
}

export interface NativeCaseOptions {
	executable?: string;
	familyProof?: boolean;
	mode?: string;
	input?: string;
	exec?: string;
	timeout?: number;
	control?: string;
	beforeReady?: boolean;
	controlEof?: boolean;
	holdInput?: boolean;
	gc?: boolean;
	inspectDescriptors?: boolean;
	deferConsumerUntilExit?: boolean;
	onStdout?: (text: string, workspace: string) => void;
	onPrepared?: (context: NativeCaseContext) => void | Promise<void>;
	onReceipt?: (receipt: SupervisorReceipt, context: NativeCaseContext) => void | Promise<void>;
}

type ArtifactProvider = () => Promise<{ executable: string; fixture: string }>;
type HelperExit = { code: number | null; signal: NodeJS.Signals | null };
export type NativeCaseDisposition = "active" | "retained-live" | "quiescent-retired" | "exited-unproved" | "lost" | "unknown";
interface RawReaderState {
	ended: boolean;
	closed: boolean;
	prematureClose: boolean;
	error: unknown;
}
interface NativeCaseOwnerStats {
	activeReservations: number;
	admissionClosed: boolean;
	retainedRecords: number;
}

export interface NativeCaseRecord {
	readonly workspace: string;
	readonly child: ChildProcess;
	readonly channels: SupervisorChannels;
	readonly helperPid: number | undefined;
	readonly helperStart: string | null;
	readonly firstCause: unknown;
	readonly firstErrorAt: number | null;
	readonly helperExit: HelperExit | null;
	readonly helperClosed: boolean;
	readonly terminalDelivered: TerminalReceipt | undefined;
	readonly disposition: NativeCaseDisposition;
	readonly ownerStats: NativeCaseOwnerStats;
	readonly raw: { stdout: RawReaderState; stderr: RawReaderState; receipts: RawReaderState };
	/** Parent-resource retirement only; never upgrades native ownership proof. */
	readonly retired: Promise<void>;
	snapshot(): {
		disposition: NativeCaseDisposition;
		helperExit: HelperExit | null;
		helperClosed: boolean;
		transportComplete: boolean;
		rawEndBits: number;
		rawPrematureBits: number;
		rawErrorBits: number;
	};
}

export class NativeFixtureOwnershipError extends Error {
	readonly kind = "ownership";
	constructor(cause: unknown, readonly record: NativeCaseRecord) {
		super(`Native fixture ownership ${record.disposition}`, { cause });
		this.name = "NativeFixtureOwnershipError";
	}
}

/** A preparation has no child, PID, receipt, or native ownership disposition. */
export interface NativePreparationRecord {
	readonly kind: "preparation";
	readonly workspace: string;
	readonly resources: channelModule.SupervisorChannelPreparationResources;
	readonly firstCause: unknown;
	readonly cleanupError: unknown;
	readonly retired: Promise<void>;
	readonly ownerStats: NativeCaseOwnerStats;
}

export class NativeFixturePreparationError extends Error {
	readonly kind = "preparation";
	constructor(cause: unknown, readonly record: NativePreparationRecord) {
		super("Native fixture preparation retained resources", { cause });
		this.name = "NativeFixturePreparationError";
	}
}

interface CaseReservation {
	stats(): NativeCaseOwnerStats;
	closeAdmission(): void;
	release(): void;
	retain(record: NativeCaseRecord | NativePreparationRecord): void;
}

/** Fixture-only, two concurrent preparations/jobs, no waiting queue. */
export function createNativeCaseOwner() {
	let activeReservations = 0, admissionClosed = false;
	const retained = new Set<NativeCaseRecord | NativePreparationRecord>();
	return {
		stats: () => ({ activeReservations, admissionClosed, retainedRecords: retained.size }),
		async run(options: NativeCaseOptions = {}, artifactProvider: ArtifactProvider) {
			if (admissionClosed || activeReservations === 2) {
				throw Object.assign(new Error("Native fixture admission closed or full"), { kind: "admission" });
			}
			// This executes before the provider's first await, including concurrent preparation.
			activeReservations++;
			let released = false, held = false;
			const reservation: CaseReservation = {
				stats: () => ({ activeReservations, admissionClosed, retainedRecords: retained.size }),
				closeAdmission() { admissionClosed = true; },
				release() {
					if (!released) { released = true; activeReservations--; }
				},
				retain(record) { held = true; retained.add(record); admissionClosed = true; },
			};
			try { return await runOwnedCase(options, artifactProvider, reservation); }
			finally { if (!held) reservation.release(); }
		},
	};
}

const defaultOwner = createNativeCaseOwner();
export const runNativeCase = (options: NativeCaseOptions = {}, artifactProvider: ArtifactProvider) =>
	defaultOwner.run(options, artifactProvider);

async function runOwnedCase(options: NativeCaseOptions, artifactProvider: ArtifactProvider, reservation: CaseReservation) {
	const { executable: productionExecutable, fixture } = await artifactProvider();
	const executable = options.executable ?? productionExecutable;
	expect(channelModule, "caller-owned supervisor channels are not implemented").not.toBeNull();
	if (!channelModule) throw new Error("Missing owned channels");
	const workspace = await mkdtemp(join(tmpdir(), "aerotui-native-supervisor-"));
	const channels = await channelModule.createSupervisorChannels().catch(error => {
		reservation.closeAdmission();
		if (error instanceof channelModule.SupervisorChannelPreparationError) {
			const record: NativePreparationRecord = {
				kind: "preparation", workspace, resources: error.resources,
				firstCause: error.cause, cleanupError: error.cleanupError,
				retired: error.resources.retired,
				get ownerStats() { return reservation.stats(); },
			};
			reservation.retain(record);
			throw new NativeFixturePreparationError(error.cause, record);
		}
		throw error;
	});
	const arguments_ = ["--abi", "1", "--timeout-ms", String(options.timeout ?? 3000),
		"--inactivity-ms", "0", "--", options.exec ?? fixture, options.mode ?? "echo"];
	let child: ChildProcess;
	try {
		child = spawn(executable, arguments_, {
			cwd: workspace, stdio: [channels.childInput, channels.childStdout, channels.childStderr,
				channels.childControl, channels.childReceipts],
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
	} catch (error) {
		reservation.closeAdmission();
		await channels.dispose();
		throw error;
	}
	const control = channels.control;
	let start: string | null = null;
	let firstCause: unknown, firstErrorAt: number | null = null;
	let helperExit: HelperExit | null = null, helperClosed = false;
	let terminalDelivered: TerminalReceipt | undefined, validatedTerminal: TerminalReceipt | undefined;
	let protocolFailed = false, retainedPublished = false, retirementExpired = false;
	let resourcesRetired = false, disposalStarted = false, stopRequested = false;
	let resourcesRetiredAt: number | null = null;
	const raw = {
		stdout: { ended: false, closed: false, prematureClose: false, error: undefined } as RawReaderState,
		stderr: { ended: false, closed: false, prematureClose: false, error: undefined } as RawReaderState,
		receipts: { ended: false, closed: false, prematureClose: false, error: undefined } as RawReaderState,
	};
	const rawStates = [raw.stdout, raw.stderr, raw.receipts];
	const retired = Promise.withResolvers<void>(), failed = Promise.withResolvers<never>();
	void retired.promise.catch(() => {});
	void failed.promise.catch(() => {});
	const consumerReady = Promise.withResolvers<void>();
	void consumerReady.promise.catch(() => {});
	const preflight = Promise.withResolvers<void>();
	void preflight.promise.catch(() => {});
	const transportComplete = () => rawStates.every(state => state.ended && !state.prematureClose && state.error === undefined);
	const nativeProof = () => !protocolFailed && validatedTerminal?.event === "settled"
		&& validatedTerminal.quiescent && validatedTerminal.drained
		&& helperExit?.code === 0 && helperExit.signal === null;
	const proved = () => !retainedPublished && nativeProof() && helperClosed && transportComplete()
		&& resourcesRetired && resourcesRetiredAt !== null
		// Actual resource completion, not timer callback ordering, decides credit.
		&& (firstErrorAt === null || resourcesRetiredAt - firstErrorAt <= 5000);
	const disposition = (): NativeCaseDisposition => {
		if (proved()) return "quiescent-retired";
		if (helperExit) return helperExit.code === 0 && helperExit.signal === null
			&& terminalDelivered !== undefined && !protocolFailed ? "exited-unproved" : "lost";
		return retainedPublished ? "retained-live" : "active";
	};
	const record: NativeCaseRecord = {
		workspace, child, channels, helperPid: child.pid,
		get helperStart() { return start; },
		get firstCause() { return firstCause; },
		get firstErrorAt() { return firstErrorAt; },
		get helperExit() { return helperExit; },
		get helperClosed() { return helperClosed; },
		get terminalDelivered() { return terminalDelivered; },
		get disposition() { return disposition(); },
		get ownerStats() { return reservation.stats(); },
		raw, retired: retired.promise,
		snapshot() {
			let rawEndBits = 0, rawPrematureBits = 0, rawErrorBits = 0;
			for (let index = 0; index < 3; index++) {
				if (rawStates[index].ended) rawEndBits |= 1 << index;
				if (rawStates[index].prematureClose) rawPrematureBits |= 1 << index;
				if (rawStates[index].error !== undefined) rawErrorBits |= 1 << index;
			}
			return { disposition: disposition(), helperExit, helperClosed,
				transportComplete: transportComplete(), rawEndBits, rawPrematureBits, rawErrorBits };
		},
	};
	function requestStop() {
		if (stopRequested) return;
		stopRequested = true;
		try {
			if (!control.destroyed && !control.writableEnded) control.end("STOP\n");
		} catch {}
		try { if (!channels.input.destroyed && !channels.input.writableEnded) channels.input.end(); } catch {}
	}
	function fail(error: unknown) {
		reservation.closeAdmission();
		if (firstErrorAt === null) {
			firstCause = error;
			firstErrorAt = performance.now();
			failed.reject(error);
			consumerReady.reject(error);
			preflight.reject(error);
		}
		requestStop();
	}
	const pipes = [channels.input, channels.stdout, channels.stderr, channels.control, channels.receipts];
	const pipeClosures = pipes.map(pipe => new Promise<void>(accept => pipe.once("close", accept)));
	function maybeDispose() {
		if (disposalStarted || (!helperExit && child.pid !== undefined) || !helperClosed) return;
		// EOF remains an independent sticky fact, even when unavailable wrappers must retire.
		if (child.pid !== undefined && !retirementExpired
			&& !rawStates.every(state => state.ended || state.closed)) return;
		disposalStarted = true;
		void (async () => {
			for (const pipe of pipes) pipe.destroy();
			await channels.dispose();
			await Promise.all(pipeClosures);
			resourcesRetiredAt = performance.now();
			resourcesRetired = true;
			if (proved()) reservation.release();
			retired.resolve();
		})().catch(error => { fail(error); retired.reject(error); });
	}
	for (const [index, source] of [channels.stdout, channels.stderr, channels.receipts].entries()) {
		const state = rawStates[index];
		const destroy = source.destroy;
		source.destroy = function(error?: Error) {
			// Bun can synthesize end after explicit destruction. Record the loss
			// before destroy can emit anything; natural EOF precedes auto-destroy.
			if (!state.ended && !state.prematureClose) {
				state.prematureClose = true;
				fail(error ?? new Error("Native raw reader destroyed before actual EOF"));
			}
			return destroy.call(this, error);
		};
		source.once("end", () => {
			if (!state.prematureClose) state.ended = true;
			maybeDispose();
		});
		source.on("error", error => {
			if (state.error === undefined) state.error = error;
			fail(error); maybeDispose();
		});
		source.once("close", () => {
			state.closed = true;
			if (!state.ended) {
				state.prematureClose = true;
				fail(new Error("Native raw reader closed without actual EOF"));
			}
			maybeDispose();
		});
	}
	// All lifecycle listeners precede releaseChildEnds, observers, input and control writes.
	channels.input.on("error", error => { if (!stopRequested) fail(error); });
	control.on("error", error => { if (!stopRequested) fail(error); });
	const exited = new Promise<HelperExit>((accept, reject) => {
		child.once("error", error => { fail(error); reject(error); });
		child.once("exit", (code, signal) => {
			helperExit = { code, signal };
			accept(helperExit);
			if (code !== 0 || signal !== null) fail(new Error("Native helper exited unexpectedly without successful retirement"));
			maybeDispose();
		});
	});
	void exited.catch(() => {});
	child.once("close", () => { helperClosed = true; maybeDispose(); });
	let readyToStart = false, preparedToStart = options.onPrepared === undefined && options.onReceipt === undefined;
	let context: NativeCaseContext | undefined;
	let receiptObservers = Promise.resolve();
	const permitStart = () => {
		if (firstErrorAt !== null || !readyToStart || !preparedToStart || options.beforeReady || options.controlEof) return;
		readyToStart = false;
		control.write(options.control ?? "START\n");
	};
	const frames: SupervisorReceipt[] = [];
	const receiptState = { size: 0, ended: false, closed: false };
	const capture = new SupervisorOutputCapture(channels.stdout, channels.stderr, error => {
		// Verified negative native controls deliberately do not publish successful output.
		if (error.kind !== "outcome") fail(error);
	});
	if (options.onStdout) channels.stdout.on("data", chunk => {
		try { options.onStdout!(chunk.toString(), workspace); } catch (error) { fail(error); }
	});
	const stream = new SupervisorReceiptDecoder(receipt => {
		frames.push(receipt);
		if (receipt.event === "settled" || receipt.event === "cleanup-failed") terminalDelivered = receipt;
		if (receipt.event === "cleanup-failed") reservation.closeAdmission();
		if (options.onReceipt || receipt.event === "cleanup-failed") {
			receiptObservers = receiptObservers.then(async () => {
				await preflight.promise;
				if (!context) throw new Error("Native receipt observer has no prepared case");
				await options.onReceipt?.(receipt, context);
				// The instrumented consumer's rejection remains primary, if it rejects.
				if (receipt.event === "cleanup-failed") throw new Error("Native fixture delivered cleanup-failed");
			});
			void receiptObservers.catch(fail);
		}
		if (receipt.event === "ready") { readyToStart = true; permitStart(); }
	});
	if (!options.deferConsumerUntilExit) consumerReady.resolve();
	const receiptDone = new Promise<void>((accept, reject) => {
		channels.receipts.on("data", chunk => {
			try {
				if (typeof chunk === "string") throw new Error("Native receipt reader must receive raw bytes");
				receiptState.size = Math.min(Number.MAX_SAFE_INTEGER, receiptState.size + chunk.length);
				stream.push(chunk);
			} catch (error) { protocolFailed = true; fail(error); reject(error); }
		});
		channels.receipts.once("error", reject);
		channels.receipts.once("end", () => { receiptState.ended = true; accept(); });
		channels.receipts.once("close", () => {
			receiptState.closed = true;
			if (!receiptState.ended) reject(new Error("Native receipt reader closed without EOF"));
		});
	});
	const terminalReceipt = receiptDone.then(() => {
		try { validatedTerminal = stream.finish(); maybeDispose(); return validatedTerminal; }
		catch (error) { protocolFailed = true; fail(error); throw error; }
	});
	void terminalReceipt.catch(fail);
	const complete = Promise.all([capture.drained, terminalReceipt, exited]);
	void complete.catch(() => {});
	const observedComplete = complete.then(async result => { await receiptObservers; return result; });
	void observedComplete.catch(() => {});
	const caseComplete = Promise.race([observedComplete, failed.promise]);
	void caseComplete.catch(() => {});
	let consumptionSettled = false;
	// Consumption is registered before execution, but permission can remain
	// held after every independent native/EOF proof has completed.
	const consumption = capture.consume({ exit: exited, receipt: terminalReceipt }, consumerReady.promise);
	void consumption.then(() => { consumptionSettled = true; }, () => { consumptionSettled = true; });
	void exited.catch(() => {});
	let queuedInputBytes = 0;
	let consumerGate: { consumptionSettled: boolean; state: string; retainedCodeUnits: number } | undefined;
	try {
		await withFixtureDeadline(Promise.race([channels.releaseChildEnds(), failed.promise]),
			5000, new Error("Native fixture child-end release deadline exceeded"));
		if (options.gc) Bun.gc(true);
		start = child.pid ? await identity(child.pid) : null;
		context = { workspace, helperPid: child.pid!, helperStart: start!, child, channels,
			get terminalDelivered() { return terminalDelivered; } };
		if (options.onPrepared || options.onReceipt) {
			if (!child.pid || !start) throw new Error("Native case helper identity missing before START");
			if (options.onPrepared) await withFixtureDeadline(Promise.race([
				Promise.resolve(options.onPrepared(context)), failed.promise]),
				5000, new Error("Native case pre-START observer deadline exceeded"));
			preflight.resolve();
			preparedToStart = true;
			permitStart();
		} else preflight.resolve();
		if (options.inspectDescriptors && child.pid) {
			for (const name of await readdir(`/proc/${child.pid}/fd`)) {
				if (Number(name) > 4) {
					expect(await readlink(`/proc/${child.pid}/fd/${name}`)).not.toStartWith("socket:");
				}
			}
		}
		if (options.holdInput) channels.input.write(options.input ?? "fixture\n");
		else channels.input.end(options.input ?? "fixture\n");
		queuedInputBytes = channels.input.writableLength;
		if (options.controlEof) control.end();
		else if (options.beforeReady) control.write(options.control ?? "STOP\n");
		const [, terminal, completion] = await withFixtureDeadline(caseComplete, 12000,
			new Error("Native fixture receipt/exit deadline exceeded"));
		expect(completion).toEqual({ code: 0, signal: null });
		await withFixtureDeadline(Promise.race([retired.promise, failed.promise]), 5000,
			new Error("Native fixture parent-resource retirement deadline exceeded"));
		if (!proved()) throw new Error("Native fixture retirement lacks complete ownership proof");
		if (options.deferConsumerUntilExit) {
			// Let consumption process every completed proof while permission
			// remains withheld. This is an event-loop turn, not a timing sleep.
			await new Promise<void>(resolve => setImmediate(resolve));
			const state = capture.stats();
			consumerGate = { consumptionSettled, state: state.state,
				retainedCodeUnits: state.retainedStdoutCodeUnits };
			expect(consumerGate.consumptionSettled).toBe(false);
			expect(state.state).toBe("ready");
			consumerReady.resolve();
		}
		let output = { stdout: "", stderr: "", polarPoints: 0 };
		try {
			output = await consumption;
		} catch (error) {
			// Expected non-success native controls do not publish captured data.
			// Transport/consumer failures remain failures of this fixture.
			if (!(error instanceof SupervisorCaptureError) || error.kind !== "outcome") throw error;
			expect(terminal.event === "settled" && terminal.reason === "exit"
				&& terminal.exitCode === 0 && terminal.signal === null && terminal.drained).toBe(false);
		}
		for (const receipt of frames) {
			if (receipt.event === "started") expect(await identity(receipt.pid)).toBeNull();
		}
		const retiredHelperIdentity = child.pid ? await identity(child.pid) : null;
		expect(retiredHelperIdentity).toBeNull();
		let marker: string | null = null;
		try { marker = await readFile(join(workspace, "executed"), "utf8"); }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
		let family: { pid: number; group: number; start: string; termCount: number;
			watchdogExpired: boolean; retiredIdentity: string | null } | undefined;
		if (options.familyProof) {
			const raw = await readFile(join(workspace, "worker.identity"));
			expect(raw.length).toBeLessThan(512);
			const record = JSON.parse(raw.toString()) as { pid: number; group: number; start: string };
			expect(Number.isSafeInteger(record.pid) && record.pid > 0).toBe(true);
			expect(record.group).toBe(record.pid); // Worker deliberately called setsid.
			let termCount = 0;
			try { termCount = (await readFile(join(workspace, "worker-term"))).length; }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
			family = { ...record, termCount, watchdogExpired: existsSync(join(workspace, "worker-expired")),
				retiredIdentity: await identity(record.pid) };
		}
		if (firstErrorAt !== null) throw firstCause;
		await rm(workspace, { recursive: true, force: true });
		return { ...output, terminal, frames, marker, queuedInputBytes, consumerGate, family,
			proof: { helperPid: child.pid, helperStart: start, helperExit: completion, retiredHelperIdentity,
				dataEof: [channels.stdout.readableEnded, channels.stderr.readableEnded],
				receiptEof: receiptState.ended, outputBytes: capture.stats() } };
	} catch (error) {
		fail(error);
		try {
			const diagnostic = JSON.stringify({ nativeFixtureFailure: {
				pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode,
				frames, receiptState, capture: capture.stats(),
				options: { mode: options.mode, gc: options.gc, inspectDescriptors: options.inspectDescriptors },
				error: String(error).slice(0, 2048), pipes: pipes.map(pipe => ({
					destroyed: pipe.destroyed, closed: pipe.closed,
					readableEnded: "readableEnded" in pipe ? pipe.readableEnded : null,
					writableEnded: "writableEnded" in pipe ? pipe.writableEnded : null,
				})),
			} });
			// A truncated final UTF-8 sequence can expand by two bytes on decoding.
			// Leave that space plus the console newline within the 2KiB bound.
			console.error(Buffer.from(diagnostic).subarray(0, 2044).toString("utf8"));
		} catch {
			// Formatting and diagnostic sinks cannot bypass ownership disposition.
		}
		const remaining = Math.max(0, Math.ceil(5000 - (performance.now() - firstErrorAt!)));
		const expired = Symbol("retirement-budget");
		const outcome = await withFixtureDeadline(retired.promise.then(() => true, () => false),
			remaining, new Error("Native fixture failure-retirement budget expired")).catch(() => expired);
		if (outcome !== expired && (proved() || (child.pid === undefined && resourcesRetired))) throw firstCause;
		retirementExpired = true;
		retainedPublished = true;
		reservation.retain(record);
		maybeDispose();
		throw new NativeFixtureOwnershipError(firstCause, record);
	}
}
