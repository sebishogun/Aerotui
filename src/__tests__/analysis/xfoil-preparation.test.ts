import { expect, spyOn, test } from "bun:test";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import * as defaultWrapper from "../../analysis/xfoil/wrapper";
import type * as Preparation from "../../analysis/xfoil/prepare-owned-transport";
import { generateNACA4 } from "../../core/airfoil";
import { SupervisorOutputCapture } from "../../integrations/native-supervisor-output";
import { SupervisorProtocolError, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";

const AIRFOIL = generateNACA4("0012");
const OUTPUT = "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const PID = 42; // Fixture data: a helper is never spawned.

async function bounded<T>(promise: Promise<T>, label: string, timeoutMs = 1200): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([promise, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`XFOIL preparation fixture deadline: ${label}`)), timeoutMs);
		})]);
	} finally { clearTimeout(timer); }
}

for (const mode of [
	"minimum-sync-failure", "owner-sync-failure", "proved", "shutdown-before-launch",
	"missing-ready", "foreign-ready", "malformed-ready", "receipt-close-during-owner-sync",
] as const) {
	test.skipIf(process.platform !== "linux")(`XFOIL injected preparation: ${mode}`, async () => {
		const preparationPath = "../../analysis/xfoil/prepare-owned-transport.ts";
		const { createPreparedXfoilTransport }: typeof Preparation = await import(preparationPath).catch(cause => {
			throw new Error("XFOIL preparation adapter unavailable", { cause });
		});
		const isolatedPath = "../../analysis/xfoil/wrapper.ts?prepare-owned-shutdown-fixture";
		const runtime: typeof defaultWrapper = mode === "shutdown-before-launch" ? await import(isolatedPath) : defaultWrapper;
		const minimumHeld = Promise.withResolvers<void>(), releaseMinimum = Promise.withResolvers<void>();
		const ownerHeld = Promise.withResolvers<void>(), releaseOwner = Promise.withResolvers<void>();
		const ownerPersisted = Promise.withResolvers<void>();
		const launched = Promise.withResolvers<void>();
		const stdout = new PassThrough(), stderr = new PassThrough(), receipts = new PassThrough();
		const exit = Promise.withResolvers<{ code: number; signal: null }>();
		const fault = Object.assign(new Error(`fixture ${mode}`), { code: "EIO" });
		const readyFailure = mode === "missing-ready" || mode === "foreign-ready" || mode === "malformed-ready";
		const receiptClose = mode === "receipt-close-during-owner-sync";
		const events: string[] = [];
		let launches = 0, starts = 0, stops = 0;
		let minimumDurable = false, ownerDurable = false;
		let workspace = "", commandInput: string | undefined;
		let localInput = "";
		let retained: { retire?: () => Promise<void> } | undefined;
		let shutdown: Promise<void> | undefined;
		const completion = (started: boolean) => {
			const terminal: TerminalReceipt = {
				abi: 1, event: "settled", reason: started ? "exit" : "stop", exitCode: started ? 0 : null,
				signal: null, reaped: started ? 1 : 0, stdoutBytes: started ? Buffer.byteLength(OUTPUT) : 0,
				stderrBytes: 0, quiescent: true, drained: true,
			};
			if (!receipts.destroyed && !receipts.writableEnded) receipts.end(
				`${started ? `{"abi":1,"event":"started","pid":${PID + 1}}\n` : ""}${JSON.stringify(terminal)}\n`,
			);
			exit.resolve({ code: 0, signal: null });
			if (!stdout.destroyed && !stdout.writableEnded) stdout.end(started ? OUTPUT : "");
			if (!stderr.writableEnded) stderr.end();
		};
		const prepared = createPreparedXfoilTransport((commands, _options, directory) => {
			launches++;
			events.push("launch");
			expect(minimumDurable).toBe(true);
			expect(JSON.parse(readFileSync(join(directory, "job.json"), "utf8"))).toEqual({
				version: 1, jobId: basename(directory), workspace: directory,
			});
			expect(existsSync(join(directory, "owner.json"))).toBe(false);
			localInput = join(directory, commands.find(line => line.startsWith("LOAD "))!.slice(5));
			const helper = { pid: PID };
			launched.resolve();
			return {
				helper,
				receipts: { helper: mode === "foreign-ready" ? { pid: PID } : helper, stream: receipts },
				capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
				exit: exit.promise,
				start() {
					starts++;
					events.push("START");
					expect(ownerDurable).toBe(true);
					expect(JSON.parse(readFileSync(join(directory, "owner.json"), "utf8"))).toEqual({
						version: 1, jobId: basename(directory), workspace: directory, helperPid: PID,
					});
					completion(true);
				},
				requestStop() { stops++; events.push("STOP"); },
				retirement: { async request() {}, async proveRetired() {} },
			};
		}, {
			write: (file, body) => file.writeFile(body),
			async sync(file, target) {
				if (target === "parent") {
					minimumHeld.resolve();
					await releaseMinimum.promise;
					if (mode === "minimum-sync-failure") throw fault;
					await file.sync();
					minimumDurable = true;
					events.push("minimum-durable");
				} else if (target === "workspace" && launches === 1) {
					ownerHeld.resolve();
					await releaseOwner.promise;
					if (mode === "owner-sync-failure") throw fault;
					await file.sync();
					ownerDurable = true;
					events.push("owner-durable");
				} else await file.sync();
			},
		});
		const wrapper = new runtime.XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async (...args) => {
			workspace = args[2];
			commandInput = args[0].find(line => line.startsWith("LOAD "))?.slice(5);
			const owner = await prepared(...args);
			if (!receiptClose || !owner.prelaunch) return owner;
			const prelaunch = owner.prelaunch;
			return { ...owner, prelaunch: {
				...prelaunch,
				async persistIdentity() {
					await prelaunch.persistIdentity();
					ownerPersisted.resolve();
				},
			} };
		});
		const operation = wrapper.analyzeWithRetry(AIRFOIL, { Re: 1e6, alpha: 5 }).then(
			value => ({ status: "fulfilled", value } as const),
			(reason: unknown) => ({ status: "rejected", reason } as const),
		);
		try {
			await bounded(minimumHeld.promise, "minimum parent sync held");
			expect(existsSync(join(workspace, "job.json"))).toBe(true);
			expect({ launches, starts, stops }).toEqual({ launches: 0, starts: 0, stops: 0 });
			if (mode === "shutdown-before-launch") shutdown = runtime.shutdownOwnedXfoil();
			releaseMinimum.resolve();
			if (readyFailure || mode === "owner-sync-failure" || mode === "proved" || receiptClose) {
				await bounded(launched.promise, "injected helper launch");
				if (mode === "missing-ready") receipts.end();
				else if (mode === "malformed-ready") receipts.write('{"event":"ready","abi":1}\n');
				else if (mode === "foreign-ready") receipts.end('{"abi":1,"event":"ready"}\n');
				else {
					receipts.write('{"abi":1,"event":"');
					await bounded(new Promise<void>(resolve => setImmediate(resolve)), "fragmented READY held");
					expect(existsSync(join(workspace, "owner.json"))).toBe(false);
					expect(starts).toBe(0);
					receipts.write('ready"}\n');
				}
			}
			if (mode === "owner-sync-failure" || mode === "proved" || receiptClose) {
				await bounded(ownerHeld.promise, "owner workspace sync held");
				expect(existsSync(join(workspace, "owner.json"))).toBe(true);
				expect({ launches, starts, stops }).toEqual({ launches: 1, starts: 0, stops: 0 });
				if (receiptClose) {
					const closed = once(receipts, "close");
					receipts.destroy();
					await bounded(closed, "receipt stream close without EOF");
					expect(receipts.readableEnded).toBe(false);
					expect(ownerDurable).toBe(false);
					expect(stops).toBe(1);
				} else releaseOwner.resolve();
			}
			const outcome = await bounded(operation, "wrapper settlement");
			if (shutdown) await bounded(shutdown, "shutdown after revoked launch");
			if (mode === "proved") {
				expect(outcome).toMatchObject({ status: "fulfilled", value: { converged: true } });
				expect(events).toEqual(["minimum-durable", "launch", "owner-durable", "START"]);
				expect(existsSync(workspace)).toBe(false);
			} else {
				if (outcome.status !== "rejected") throw new Error("Failed preparation returned a result");
				const error = outcome.reason as Error & { retire?: () => Promise<void>; commandInput?: string };
				retained = error;
				commandInput = error.commandInput ?? commandInput;
				expect(runtime.isXfoilMandatoryFailure(error)).toBe(true);
				if (readyFailure || receiptClose) {
					expect(error).toMatchObject({ kind: "ownership", workspace, commandInput: expect.any(String) });
					const captureCause = error.cause as Error;
					const protocolCause = captureCause instanceof SupervisorProtocolError ? captureCause : captureCause.cause;
					expect(protocolCause).toBeInstanceOf(SupervisorProtocolError);
					expect((protocolCause as Error).message).toContain(
						receiptClose ? "closed without EOF"
							: mode === "foreign-ready" ? "different helper" : mode === "missing-ready" ? "before READY" : "noncanonical",
					);
					expect(existsSync(join(workspace, "job.json"))).toBe(true);
					expect(existsSync(join(workspace, "owner.json"))).toBe(receiptClose);
					expect(existsSync(commandInput!)).toBe(true);
					expect({ launches, starts, stops }).toEqual({ launches: 1, starts: 0, stops: 1 });
					if (receiptClose) {
						expect(events).toEqual(["minimum-durable", "launch", "STOP"]);
						const ownerPath = join(workspace, "owner.json"), jobPath = join(workspace, "job.json");
						const [ownerBefore, jobBefore, inputBefore, localBefore] = await Promise.all([
							readFile(ownerPath), readFile(jobPath), readFile(commandInput!), readFile(localInput),
						]);
						expect(localBefore).toEqual(inputBefore);

						// A late successful sync does not repair the broken receipt channel
						// or convert this retained owner into a normal cleanup.
						releaseOwner.resolve();
						await bounded(ownerPersisted.promise, "owner persistence completed after close");
						await bounded(new Promise<void>(resolve => setImmediate(resolve)), "late persistence observed");
						expect(events).toEqual(["minimum-durable", "launch", "STOP", "owner-durable"]);
						expect({ starts, stops, ended: receipts.readableEnded }).toEqual({ starts: 0, stops: 1, ended: false });
						expect(await Promise.all([
							readFile(ownerPath), readFile(jobPath), readFile(commandInput!), readFile(localInput),
						])).toEqual([ownerBefore, jobBefore, inputBefore, localBefore]);
					}
				} else if (mode === "owner-sync-failure") {
					expect(error).toMatchObject({ kind: "ownership", workspace, commandInput: expect.any(String) });
					expect(error.cause).toBe(fault);
					expect(existsSync(commandInput!)).toBe(true);
					expect(events).toEqual(["minimum-durable", "launch", "STOP"]);
				} else {
					expect({ launches, starts, stops }).toEqual({ launches: 0, starts: 0, stops: 0 });
					expect(existsSync(workspace)).toBe(false);
					if (mode === "minimum-sync-failure") {
						expect(error).toMatchObject({ kind: "prelaunch-record", workspace });
						expect(error.cause).toBe(fault);
						expect(events).toEqual([]);
					} else {
						expect(error).toMatchObject({ kind: "admission" });
						expect(events).toEqual(["minimum-durable"]);
					}
				}
			}
		} finally {
			releaseMinimum.resolve();
			releaseOwner.resolve();
			// This stream cannot deliver a terminal receipt after destroy. If
			// an assertion failed before settlement, cause a separate capture
			// failure so teardown cannot mask the failed assertion.
			if (receiptClose && !stdout.writableEnded) stdout.destroy();
			completion(false);
			try {
				const outcome = await bounded(operation, "fixture teardown");
				if (outcome.status === "rejected") {
					const error = outcome.reason as { retire?: () => Promise<void>; commandInput?: string };
					retained ??= error;
					commandInput ??= error.commandInput;
				}
				if (retained?.retire) await bounded(retained.retire(), "fake owner retirement");
				if (shutdown) await bounded(shutdown, "shutdown teardown");
			} finally {
				if (workspace) await rm(workspace, { recursive: true, force: true });
				if (commandInput) await rm(commandInput, { force: true });
				stdout.destroy();
				stderr.destroy();
				receipts.destroy();
			}
		}
	}, 6000);
}

function beginShutdownWithHeldDeadline(shutdownOwnedXfoil: typeof defaultWrapper.shutdownOwnedXfoil) {
	const nativeSetTimeout = setTimeout;
	const timerHost: { setTimeout: (...args: Parameters<typeof setTimeout>) => ReturnType<typeof setTimeout> } = globalThis;
	const deadlines: (() => void)[] = [];
	// Intercept only timers scheduled synchronously by shutdown, not the
	// receipt reader's already-armed READY deadline or the fixture bounds.
	const timer = spyOn(timerHost, "setTimeout").mockImplementation((callback, delay, ...args) => {
		if (delay === 5000) deadlines.push(() => callback(...args));
		return nativeSetTimeout(callback, delay, ...args);
	});
	try {
		return { shutdown: shutdownOwnedXfoil(), deadlines };
	} finally {
		timer.mockRestore();
	}
}

async function exerciseLateXfoilReady(lateAfter: "STOP" | "handoff") {
	// Shutdown is permanent, so isolate the wrapper module's latch.
	const isolatedPath = `../../analysis/xfoil/wrapper.ts?shutdown-awaiting-ready-${lateAfter}-fixture`;
	const runtime: typeof defaultWrapper = await import(isolatedPath);
	const { createPreparedXfoilTransport } = await import("../../analysis/xfoil/prepare-owned-transport");
	const stdout = new PassThrough(), stderr = new PassThrough(), receipts = new PassThrough();
	const exit = Promise.withResolvers<{ code: number; signal: null }>();
	const waitingForReady = Promise.withResolvers<void>();
	const persistence = Promise.withResolvers<PromiseSettledResult<void>>();
	let workspace = "", stagedInput = "", commandInput: string | undefined;
	let launches = 0, writes = 0, starts = 0, stops = 0, handoffs = 0;
	let shutdown: Promise<void> | undefined;
	const prepared = createPreparedXfoilTransport((commands, _options, directory) => {
		launches++;
		workspace = directory;
		stagedInput = join(directory, commands.find(line => line.startsWith("LOAD "))!.slice(5));
		const helper = { pid: PID };
		return {
			helper,
			receipts: { helper, stream: receipts },
			capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
			exit: exit.promise,
			start() { starts++; },
			requestStop() { stops++; },
			handoffOnShutdown() { handoffs++; },
		};
	}, {
		write(file, body) { writes++; return file.writeFile(body); },
		sync: file => file.sync(),
	});
	const wrapper = new runtime.XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async (...args) => {
		const execution = await prepared(...args);
		const prelaunch = execution.prelaunch!;
		return { ...execution, prelaunch: {
			...prelaunch,
			persistIdentity() {
				const pending = prelaunch.persistIdentity();
				waitingForReady.resolve();
				void pending.then(
					value => persistence.resolve({ status: "fulfilled", value }),
					reason => persistence.resolve({ status: "rejected", reason }),
				);
				return pending;
			},
		} };
	});
	const operation = wrapper.analyzeWithRetry(AIRFOIL, { Re: 1e6, alpha: 5 }).then(
		value => ({ status: "fulfilled", value } as const),
		(reason: unknown) => ({ status: "rejected", reason } as const),
	);
	const terminal: TerminalReceipt = {
		abi: 1, event: "settled", reason: "stop", exitCode: null, signal: null,
		reaped: 0, stdoutBytes: 0, stderrBytes: 0, quiescent: true, drained: true,
	};
	const settleHelper = () => {
		if (!receipts.writableEnded) receipts.end(`${JSON.stringify(terminal)}\n`);
		if (!stdout.writableEnded) stdout.end();
		if (!stderr.writableEnded) stderr.end();
		exit.resolve({ code: 0, signal: null });
	};
	try {
		await bounded(waitingForReady.promise, "prepared owner waiting for READY");
		receipts.write('{"abi":1,"event":"');
		expect(existsSync(join(workspace, "job.json"))).toBe(true);
		expect({ launches, writes, starts, stops }).toEqual({ launches: 1, writes: 1, starts: 0, stops: 0 });

		if (lateAfter === "handoff") {
			const held = beginShutdownWithHeldDeadline(runtime.shutdownOwnedXfoil);
			shutdown = held.shutdown;
			expect(held.deadlines).toHaveLength(1);
			expect({ starts, stops, handoffs }).toEqual({ starts: 0, stops: 1, handoffs: 0 });
			held.deadlines[0]!();
			await bounded(shutdown, "shutdown deadline handoff");

			const detached = await bounded(operation, "unproved owner retained at handoff");
			if (detached.status !== "rejected") throw new Error("Handoff returned an analysis result");
			const originalInput = (detached.reason as { commandInput?: unknown }).commandInput;
			if (typeof originalInput !== "string") throw new Error("Handoff did not identify the original command input");
			commandInput = originalInput;
			expect(detached.reason).toMatchObject({
				kind: "ownership", workspace, cause: { name: "XfoilShutdownDeadlineError" },
			});
			expect(handoffs).toBe(1);
			const retained = [join(workspace, "job.json"), stagedInput, commandInput];
			const before = await Promise.all(retained.map(path => readFile(path)));

			const lateBytes = once(receipts, "data");
			receipts.write('ready"}\n');
			expect(await bounded(lateBytes, "READY bytes delivered after handoff")).toEqual([Buffer.from('ready"}\n')]);
			const readyWait = await bounded(persistence.promise, "detached READY wait rejected");
			expect(readyWait.status).toBe("rejected");
			if (readyWait.status !== "rejected") throw new Error("Post-handoff READY completed preparation");
			expect(readyWait.reason).toBeInstanceOf(SupervisorProtocolError);
			expect((readyWait.reason as Error).message).toContain("receipt observation detached at shutdown");
			expect({ writes, starts, stops, handoffs }).toEqual({ writes: 1, starts: 0, stops: 1, handoffs: 1 });
			expect(existsSync(join(workspace, "owner.json"))).toBe(false);
			expect(existsSync(join(workspace, ".owner.json.pending"))).toBe(false);
			expect(receipts.readableEnded).toBe(false);
			expect(await Promise.all(retained.map(path => readFile(path)))).toEqual(before);
			return;
		}

		shutdown = runtime.shutdownOwnedXfoil();
		expect(stops).toBe(1);
		receipts.write('ready"}\n');
		expect(await bounded(persistence.promise, "late READY processed after shutdown STOP")).toEqual({
			status: "fulfilled", value: undefined,
		});
		await bounded(new Promise<void>(resolve => setImmediate(resolve)), "late READY START decision");
		expect({ writes, starts, stops }).toEqual({ writes: 1, starts: 0, stops: 1 });
		expect(existsSync(join(workspace, "owner.json"))).toBe(false);
		expect(existsSync(join(workspace, ".owner.json.pending"))).toBe(false);
		expect(existsSync(stagedInput)).toBe(true);

		settleHelper();
		expect(await bounded(operation, "proved STOP settlement")).toMatchObject({
			status: "rejected", reason: { kind: "stopped" },
		});
		await bounded(shutdown, "shutdown after proved STOP");
		expect({ writes, starts, stops }).toEqual({ writes: 1, starts: 0, stops: 1 });
		expect(existsSync(workspace)).toBe(false);
	} finally {
		settleHelper();
		try {
			const outcome = await bounded(operation, "late READY fixture teardown");
			if (outcome.status === "rejected" && !commandInput) {
				const originalInput = (outcome.reason as { commandInput?: unknown }).commandInput;
				if (typeof originalInput === "string") commandInput = originalInput;
			}
			if (shutdown) await bounded(shutdown, "late READY shutdown teardown");
		} finally {
			stdout.destroy();
			stderr.destroy();
			receipts.destroy();
			if (workspace) await rm(workspace, { recursive: true, force: true });
			if (commandInput) await rm(commandInput, { force: true });
		}
	}
}

for (const lateAfter of ["STOP", "handoff"] as const) {
	test.skipIf(process.platform !== "linux")(
		`XFOIL shutdown bars owner publication when READY arrives after ${lateAfter}`,
		() => exerciseLateXfoilReady(lateAfter),
		6000,
	);
}

test.skipIf(process.platform !== "linux")("XFOIL shutdown retains late owner sync until a proved retirement retry", async () => {
	const isolatedPath = "../../analysis/xfoil/wrapper.ts?shutdown-owner-sync-fixture";
	const runtime: typeof defaultWrapper = await import(isolatedPath);
	const { createPreparedXfoilTransport } = await import("../../analysis/xfoil/prepare-owned-transport");
	const stdout = new PassThrough(), stderr = new PassThrough(), receipts = new PassThrough();
	const exit = Promise.withResolvers<{ code: number; signal: null }>();
	const ownerSyncHeld = Promise.withResolvers<void>(), releaseOwnerSync = Promise.withResolvers<void>();
	const persistence = Promise.withResolvers<PromiseSettledResult<void>>();
	const noRetirementProof = new Error("fixture retirement proof unavailable");
	const retryProofPending = Promise.withResolvers<void>(), releaseRetryProof = Promise.withResolvers<void>();
	let workspace = "", stagedInput = "", commandInput: string | undefined;
	let starts = 0, startAttempts = 0, stops = 0, handoffs = 0, retirementRequests = 0, proofChecks = 0;
	let ownerSynced = false;
	let shutdown: Promise<void> | undefined;
	let retry: Promise<void> | undefined;
	const prepared = createPreparedXfoilTransport((commands, _options, directory) => {
		workspace = directory;
		stagedInput = join(directory, commands.find(line => line.startsWith("LOAD "))!.slice(5));
		const helper = { pid: PID };
		receipts.write('{"abi":1,"event":"ready"}\n');
		return {
			helper,
			receipts: { helper, stream: receipts },
			capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
			exit: exit.promise,
			start() { starts++; },
			requestStop() { stops++; },
			handoffOnShutdown() { handoffs++; },
			retirement: {
				async request() { retirementRequests++; },
				async proveRetired() {
					if (++proofChecks === 1) throw noRetirementProof;
					retryProofPending.resolve();
					await releaseRetryProof.promise;
				},
			},
		};
	}, {
		write: (file, body) => file.writeFile(body),
		async sync(file, target) {
			if (target === "workspace" && workspace) {
				// The owner hard link is visible, but the directory is not yet synced.
				ownerSyncHeld.resolve();
				await releaseOwnerSync.promise;
				await file.sync();
				ownerSynced = true;
			} else await file.sync();
		},
	});
	const wrapper = new runtime.XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async (...args) => {
		const execution = await prepared(...args);
		const prelaunch = execution.prelaunch!;
		return { ...execution, prelaunch: {
			...prelaunch,
			persistIdentity() {
				const pending = prelaunch.persistIdentity();
				void pending.then(
					value => persistence.resolve({ status: "fulfilled", value }),
					reason => persistence.resolve({ status: "rejected", reason }),
				);
				return pending;
			},
			start() { startAttempts++; return prelaunch.start(); },
		} };
	});
	const operation = wrapper.analyzeWithRetry(AIRFOIL, { Re: 1e6, alpha: 5 }).then(
		value => ({ status: "fulfilled", value } as const),
		(reason: unknown) => ({ status: "rejected", reason } as const),
	);
	try {
		await bounded(ownerSyncHeld.promise, "owner directory sync held after READY");
		const ownerPath = join(workspace, "owner.json");
		expect(JSON.parse(await readFile(ownerPath, "utf8"))).toEqual({
			version: 1, jobId: basename(workspace), workspace, helperPid: PID,
		});
		expect({ ownerSynced, startAttempts, starts, stops, handoffs }).toEqual({
			ownerSynced: false, startAttempts: 0, starts: 0, stops: 0, handoffs: 0,
		});

		const shutdownStarted = performance.now();
		shutdown = runtime.shutdownOwnedXfoil();
		expect(stops).toBe(1);
		await bounded(shutdown, "real shutdown deadline and handoff", 7000);
		expect(performance.now() - shutdownStarted).toBeGreaterThanOrEqual(4900);
		const detached = await bounded(operation, "owner retained with sync still held");
		if (detached.status !== "rejected") throw new Error("Handoff returned an analysis result");
		const retained = detached.reason as { commandInput?: unknown; retire(): Promise<void> };
		if (typeof retained.commandInput !== "string") throw new Error("Handoff did not identify the original command input");
		commandInput = retained.commandInput;
		expect(retained).toMatchObject({ kind: "ownership", workspace, cause: { name: "XfoilShutdownDeadlineError" } });
		expect({ ownerSynced, handoffs }).toEqual({ ownerSynced: false, handoffs: 1 });
		const paths = [join(workspace, "job.json"), ownerPath, stagedInput, commandInput];
		const before = await Promise.all(paths.map(path => readFile(path)));

		releaseOwnerSync.resolve();
		expect(await bounded(persistence.promise, "late owner durability completed")).toEqual({
			status: "fulfilled", value: undefined,
		});
		await bounded(new Promise<void>(resolve => setImmediate(resolve)), "late persistence START decision");
		expect({ ownerSynced, startAttempts, starts, stops, handoffs }).toEqual({
			ownerSynced: true, startAttempts: 0, starts: 0, stops: 1, handoffs: 1,
		});
		expect(await Promise.all(paths.map(path => readFile(path)))).toEqual(before);
		const firstRetirement = retained.retire();
		await expect(bounded(firstRetirement, "retirement refused without proof")).rejects.toBe(noRetirementProof);
		expect({ retirementRequests, proofChecks }).toEqual({ retirementRequests: 1, proofChecks: 1 });
		expect(await Promise.all(paths.map(path => readFile(path)))).toEqual(before);

		retry = retained.retire();
		let retrySettled = false;
		const recordSettlement = () => { retrySettled = true; };
		void retry.then(recordSettlement, recordSettlement);
		expect(retry).not.toBe(firstRetirement);
		await bounded(retryProofPending.promise, "retirement retry awaiting independent proof");
		expect({ retirementRequests, proofChecks }).toEqual({ retirementRequests: 2, proofChecks: 2 });
		expect(await Promise.all(paths.map(path => readFile(path)))).toEqual(before);
		expect(retrySettled).toBe(false);

		releaseRetryProof.resolve();
		await bounded(retry, "proved retirement removes staging");
		expect([workspace, ...paths].filter(path => existsSync(path))).toEqual([]);
		expect({ startAttempts, starts, stops, handoffs }).toEqual({ startAttempts: 0, starts: 0, stops: 1, handoffs: 1 });

		let newTransports = 0;
		const fresh = new runtime.XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, async () => {
			newTransports++;
			throw new Error("Shutdown must not enter another XFOIL transport");
		});
		await expect(bounded(fresh.analyze(AIRFOIL, { Re: 1e6, alpha: 5 }), "admission after retirement"))
			.rejects.toMatchObject({ kind: "admission", message: "XFOIL batch admission closed for application shutdown" });
		expect(newTransports).toBe(0);
		expect(runtime.shutdownOwnedXfoil()).toBe(shutdown);
	} finally {
		releaseOwnerSync.resolve();
		releaseRetryProof.resolve();
		receipts.destroy();
		stdout.destroy();
		stderr.destroy();
		exit.resolve({ code: 0, signal: null });
		try {
			const outcome = await bounded(operation, "late owner-sync fixture teardown");
			if (outcome.status === "rejected" && !commandInput) {
				const originalInput = (outcome.reason as { commandInput?: unknown }).commandInput;
				if (typeof originalInput === "string") commandInput = originalInput;
			}
			if (shutdown) await bounded(shutdown, "late owner-sync shutdown teardown", 7000);
			if (workspace) await bounded(persistence.promise, "owner persistence teardown");
			if (retry) await bounded(retry.catch(() => {}), "retirement retry teardown");
		} finally {
			if (workspace) await rm(workspace, { recursive: true, force: true });
			if (commandInput) await rm(commandInput, { force: true });
		}
	}
}, 11000);
