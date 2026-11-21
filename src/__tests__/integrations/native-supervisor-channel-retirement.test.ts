/**
 * Run alone in a fresh process with a fresh owned0700 TMPDIR.
 * No helper, builder, installed solver, child process or previous cohort import.
 */
import { describe, expect, mock, test } from "bun:test";
import * as fsPromises from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, isAbsolute } from "node:path";
import type { SupervisorChannelNetwork, SupervisorChannels } from "../../integrations/native-supervisor-channels";

// Guard before module-global mocks, SUT import and private-directory checks.
if (process.env.CHANNEL_PREPARATION_OWNER_TEST === "1") {
const processCalls: string[] = [];
function trap(name: string): (...arguments_: unknown[]) => never {
	return () => {
		processCalls.push(name);
		throw new Error("Channel retirement cohort forbids child creation");
	};
}
const processTraps = {
	spawn: trap("spawn"), spawnSync: trap("spawnSync"),
	exec: trap("exec"), execSync: trap("execSync"),
	execFile: trap("execFile"), execFileSync: trap("execFileSync"), fork: trap("fork"),
};
mock.module("node:child_process", () => processTraps);
mock.module("child_process", () => processTraps);

// Copy VALUES before replacing the module. Never spread a mocked namespace or
// look up rm through that namespace from inside the replacement.
const savedFS = { ...fsPromises };
const savedRm = savedFS.rm;
type RmOptions = Parameters<typeof savedRm>[1];
interface RemovalGate {
	directory(): string | undefined;
	requests: { path: string; options: RmOptions }[];
	promise: Promise<void>;
}
let activeRemoval: RemovalGate | undefined;
const interceptedRm: typeof savedRm = (path, options) => {
	const gate = activeRemoval;
	if (gate && typeof path === "string" && path === gate.directory()) {
		gate.requests.push({ path, options });
		return gate.promise;
	}
	return savedRm(path, options);
};
mock.module("node:fs/promises", () => ({ ...savedFS, rm: interceptedRm }));
// Dynamic SUT import is AFTER both module replacements.
const channels = await import("../../integrations/native-supervisor-channels");

// Serial standalone cohort: cap the whole operation phase, not just each wait,
// leaving cleanup time inside Bun's 5s test limit.
let stageDeadline = Infinity;
async function bounded<T>(pending: Promise<T>, milliseconds = 1500): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const remaining = Math.max(1, Math.min(milliseconds, stageDeadline - performance.now()));
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Channel retirement test deadline")), remaining);
		})]);
	} finally { if (timer !== undefined) clearTimeout(timer); }
}
function observe<T>(pending: Promise<T>) {
	const state: { settled: boolean; fulfilled: boolean; value: T | undefined; reason: unknown } = {
		settled: false, fulfilled: false, value: undefined, reason: undefined,
	};
	const done = pending.then(value => {
		state.settled = true; state.fulfilled = true; state.value = value;
	}, reason => {
		state.settled = true; state.reason = reason;
	});
	return { state, done };
}
async function turn(): Promise<void> {
	await bounded(new Promise<void>(resolve => setImmediate(resolve)));
}
function object(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
type DirectoryState = "present" | "removing" | "removed" | "retained" | "failed";
interface PartialOwner {
	readonly directory: string;
	readonly directoryState: DirectoryState;
	readonly retired: Promise<void>;
	retire(): Promise<void>;
}
function partialOwner(value: unknown): PartialOwner | undefined {
	const candidate = object(value);
	// Do not require the NEW getter here: missing directoryState must produce a
	// target assertion after cleanup, not prevent exercising the actual owner.
	if (!candidate || typeof candidate.directory !== "string"
		|| !(candidate.retired instanceof Promise) || typeof candidate.retire !== "function") return undefined;
	return value as PartialOwner;
}

async function requirePrivateRoot(): Promise<void> {
	const root = process.env.TMPDIR;
	if (!root || !isAbsolute(root) || root === "/tmp" || root === "/tmp/opencode") {
		throw new Error("Fresh private TMPDIR required");
	}
	const stat = await bounded(savedFS.lstat(root));
	if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.()
		|| (stat.mode & 0o7777) !== 0o700 || await bounded(savedFS.realpath(root)) !== root
		|| (await bounded(savedFS.readdir(root))).length !== 0) {
		throw new Error("TMPDIR must be fresh, owned, real and mode0700");
	}
}
await requirePrivateRoot();

interface WatchedSocket {
	socket: Socket;
	closed: boolean;
	closure: Promise<void>;
	destroy(): void;
}
interface WatchedServer {
	server: Server;
	closed: boolean;
	closure: Promise<void>;
	close(): void;
}
function realNetwork(options: { holdFirstClose: boolean; failPair2: boolean; primary: unknown }) {
	const sockets: WatchedSocket[] = [], servers: WatchedServer[] = [];
	let directory: string | undefined, completeHeld: (() => void) | undefined;
	let firstCloseRequests = 0, fallbackUsed = false, heldCompleted = false;
	function watch(socket: Socket) {
		if (sockets.some(entry => entry.socket === socket)) return;
		const savedDestroy = socket.destroy;
		const entry: WatchedSocket = {
			socket, closed: false,
			closure: new Promise<void>(resolve => socket.once("close", () => {
				entry.closed = true; resolve();
			})),
			destroy() { savedDestroy.call(socket); },
		};
		socket.on("error", () => {});
		sockets.push(entry);
	}
	const network: SupervisorChannelNetwork = {
		createServer(serverOptions) {
			if (servers.length === 1 && options.failPair2) throw options.primary;
			const server = createServer(serverOptions), savedClose = server.close;
			const entry: WatchedServer = {
				server, closed: false,
				closure: new Promise<void>(resolve => server.once("close", () => {
					entry.closed = true; resolve();
				})),
				close() { savedClose.call(server); },
			};
			servers.push(entry);
			// Every real accepted endpoint gets its close observer before the SUT
			// connection listener runs. No fabricated close or end events.
			server.on("connection", watch);
			server.on("error", () => {});
			server.once("listening", () => {
				const address = server.address();
				if (typeof address === "string") directory = dirname(address);
			});
			if (servers.length === 1 && options.holdFirstClose) {
				server.close = function(callback?: (error?: Error) => void) {
					firstCloseRequests++;
					if (firstCloseRequests === 1) {
						completeHeld = () => {
							heldCompleted = true;
							savedClose.call(server, callback);
						};
						return server;
					}
					return savedClose.call(this, callback);
				};
			}
			return server;
		},
		createConnection(connectionOptions) {
			const socket = createConnection(connectionOptions);
			watch(socket);
			return socket;
		},
	};
	return {
		network, sockets, servers,
		get directory() { return directory; },
		get firstCloseRequests() { return firstCloseRequests; },
		get heldCompleted() { return heldCompleted; },
		get fallbackUsed() { return fallbackUsed; },
		get physicallyClosed() {
			return servers.every(entry => entry.closed) && sockets.every(entry => entry.closed);
		},
		completePendingClose() {
			const complete = completeHeld;
			completeHeld = undefined;
			complete?.();
		},
		async closures() {
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]));
		},
		async fallback() {
			if (this.physicallyClosed) return;
			fallbackUsed = true;
			for (const entry of sockets) if (!entry.closed) entry.destroy();
			for (const entry of servers) if (!entry.closed && entry.server.listening) entry.close();
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]), 1200);
		},
	};
}

function unhandledCapture() {
	const reasons: unknown[] = [];
	const listener = (reason: unknown) => { reasons.push(reason); };
	process.on("unhandledRejection", listener);
	return { reasons, stop() { process.off("unhandledRejection", listener); } };
}
async function directoryExists(path: string | undefined): Promise<boolean> {
	if (path === undefined) return false;
	try { return (await bounded(savedFS.lstat(path))).isDirectory(); }
	catch (reason) {
		if (object(reason)?.code === "ENOENT") return false;
		throw reason;
	}
}

async function fullLeaseFacts() {
	stageDeadline = performance.now() + 3000;
	const unhandled = unhandledCapture();
	const fixture = realNetwork({ holdFirstClose: true, failPair2: false, primary: undefined });
	let lease: SupervisorChannels | undefined;
	let factoryFailure: unknown, cleanupFailure: unknown, operationFailure: unknown;
	let pendingAtGate = false, rejectedAtGate = false, listeningAtGate = false;
	let physicallyClosedAtGate = false, directoryRemoved = false, closedBeforeFallback = false;
	let disposalResolved = false, disposalReason: unknown, resolvedBeforeClosure = false;
	let gateMilliseconds = 0;
	let disposal: ReturnType<typeof observe<void>> | undefined;
	try {
		const factory = observe(channels.createSupervisorChannels(undefined, fixture.network));
		await bounded(factory.done);
		lease = factory.state.value;
		factoryFailure = factory.state.reason;
		if (lease) {
			directoryRemoved = !(await directoryExists(lease.directory));
			const pendingDisposal = lease.dispose();
			void pendingDisposal.then(() => {
				if (!fixture.physicallyClosed) resolvedBeforeClosure = true;
			}, () => {});
			disposal = observe(pendingDisposal);
			// The deliberate 1150ms hold crosses the preparation-only 1s budget.
			// It is test stimulus, not a sleep used to guess socket completion.
			const gateStarted = performance.now();
			await bounded(new Promise<void>(resolve => setTimeout(resolve, 1150)), 1500);
			gateMilliseconds = performance.now() - gateStarted;
			pendingAtGate = !disposal.state.settled;
			rejectedAtGate = disposal.state.settled && !disposal.state.fulfilled;
			listeningAtGate = fixture.servers[0]?.server.listening === true;
			physicallyClosedAtGate = fixture.physicallyClosed;
			resolvedBeforeClosure ||= disposal.state.fulfilled && !fixture.physicallyClosed;
			// Complete the SAME outstanding request through the test operation's
			// held continuation, not a new call to lease.dispose or fallback.
			fixture.completePendingClose();
			await fixture.closures();
			await bounded(disposal.done);
			disposalResolved = disposal.state.fulfilled;
			disposalReason = disposal.state.reason;
			closedBeforeFallback = fixture.physicallyClosed;
		}
	} catch (reason) {
		operationFailure = reason;
	} finally {
		stageDeadline = performance.now() + 1400;
		// Release the injected operation on every path before emergency methods.
		fixture.completePendingClose();
		try { await fixture.fallback(); } catch (reason) { cleanupFailure = reason; }
		if (disposal) await bounded(disposal.done).catch(reason => { cleanupFailure = reason; });
		await turn().catch(reason => { cleanupFailure = reason; });
		unhandled.stop();
		stageDeadline = Infinity;
	}
	return { factoryFailure, cleanupFailure, operationFailure, leasePresent: lease !== undefined,
		pendingAtGate, rejectedAtGate, listeningAtGate, physicallyClosedAtGate, directoryRemoved,
		closedBeforeFallback, disposalResolved, disposalReason, resolvedBeforeClosure, gateMilliseconds,
		firstCloseRequests: fixture.firstCloseRequests, heldCompleted: fixture.heldCompleted,
		fallbackUsed: fixture.fallbackUsed, physicallyClosed: fixture.physicallyClosed,
		serverCount: fixture.servers.length, socketCount: fixture.sockets.length, unhandled: unhandled.reasons };
}

async function removalFacts(rejectRemoval: boolean) {
	stageDeadline = performance.now() + 3000;
	const unhandled = unhandledCapture(), primary = new Error("pair2 setup before deferred rm");
	const filesystemReason: unknown = Object.freeze(Object.create(null));
	const fixture = realNetwork({ holdFirstClose: false, failPair2: true, primary });
	const deferred = Promise.withResolvers<void>();
	// This handler precedes ANY possible injected rejection, including cleanup.
	void deferred.promise.catch(() => {});
	const gate: RemovalGate = { directory: () => fixture.directory, requests: [], promise: deferred.promise };
	activeRemoval = gate;
	let gateSettled = false, realRemovalStarted = false, realRemovalFinished = false;
	async function releaseRemoval() {
		if (gateSettled) return;
		gateSettled = true;
		if (rejectRemoval) { deferred.reject(filesystemReason); return; }
		const request = gate.requests[0];
		if (!request || request.path !== fixture.directory) {
			deferred.reject(new Error("Missing exact owned removal request"));
			return;
		}
		try {
			const stat = await bounded(savedFS.lstat(request.path));
			if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.()
				|| (stat.mode & 0o7777) !== 0o700 || await bounded(savedFS.realpath(request.path)) !== request.path) {
				throw new Error("Unsafe deferred removal request");
			}
			realRemovalStarted = true;
			await bounded(savedRm(request.path, request.options));
			realRemovalFinished = true;
			deferred.resolve();
		} catch (reason) { deferred.reject(reason); }
	}
	let failure: unknown, resources: PartialOwner | undefined, historicalCleanup: unknown;
	let factoryFulfilled = false, factoryDeadline = false, cleanupFailure: unknown, operationFailure: unknown;
	let stateBefore: unknown, stateWhilePending: unknown, stateAfter: unknown;
	let physicalBefore = false, physicalAfter = false, successorPending = false, earlySuccess = false;
	let successorResolved = false, successorReason: unknown, successorRejected = false;
	let subsequentRejected = false, subsequentReason: unknown, cleanupAfter: unknown;
	let directoryBefore = false, directoryAfter = false, closedBeforeFallback = false, publishedMilliseconds = 0;
	let successor: ReturnType<typeof observe<void>> | undefined;
	let factory: ReturnType<typeof observe<SupervisorChannels>> | undefined;
	try {
		const started = performance.now();
		factory = observe(channels.createSupervisorChannels(undefined, fixture.network));
		await bounded(factory.done, 1600).catch(reason => {
			factoryDeadline = true; failure = reason;
		});
		publishedMilliseconds = performance.now() - started;
		if (!factoryDeadline) {
			failure = factory.state.reason;
			factoryFulfilled = factory.state.fulfilled;
		}
		resources = partialOwner(object(failure)?.resources);
		historicalCleanup = object(failure)?.cleanupError;
		if (resources) {
			const physical = observe(resources.retired);
			await bounded(physical.done);
			physicalBefore = physical.state.fulfilled && fixture.physicallyClosed;
			stateBefore = resources.directoryState;
			directoryBefore = await directoryExists(resources.directory);
			// Observe the successor immediately. On old source it incorrectly
			// resolves by skipping the still-active rm after retainDirectory=true.
			const pendingSuccessor = resources.retire();
			void pendingSuccessor.then(() => {
				if (!gateSettled || (!rejectRemoval && !realRemovalFinished)) earlySuccess = true;
			}, () => {});
			successor = observe(pendingSuccessor);
			await turn();
			successorPending = !successor.state.settled;
			earlySuccess ||= successor.state.fulfilled;
			stateWhilePending = resources.directoryState;
			await releaseRemoval();
			await bounded(successor.done);
			successorResolved = successor.state.fulfilled;
			successorRejected = successor.state.settled && !successor.state.fulfilled;
			successorReason = successor.state.reason;
			if (rejectRemoval) {
				const subsequent = observe(resources.retire());
				await bounded(subsequent.done);
				subsequentRejected = subsequent.state.settled && !subsequent.state.fulfilled;
				subsequentReason = subsequent.state.reason;
			}
			// Flush the original completion's rm handler, independently of the
			// successor's outcome, before inspecting its final directory state.
			await bounded(deferred.promise.then(() => {}, () => {}));
			await turn();
			stateAfter = resources.directoryState;
			cleanupAfter = object(failure)?.cleanupError;
			directoryAfter = await directoryExists(resources.directory);
			physicalAfter = physical.state.fulfilled && fixture.physicallyClosed;
			await fixture.closures();
			closedBeforeFallback = fixture.physicallyClosed;
		}
	} catch (reason) {
		operationFailure = reason;
	} finally {
		stageDeadline = performance.now() + 1400;
		// Never abandon an injected fs operation, even when the typed owner is
		// absent. Rejection mode leaves the exact failed directory as evidence.
		await releaseRemoval();
		try { await fixture.fallback(); } catch (reason) { cleanupFailure = reason; }
		await bounded(deferred.promise.then(() => {}, () => {})).catch(reason => { cleanupFailure = reason; });
		if (successor) await bounded(successor.done).catch(reason => { cleanupFailure = reason; });
		if (factory) await bounded(factory.done).catch(reason => { cleanupFailure = reason; });
		activeRemoval = undefined;
		await turn().catch(reason => { cleanupFailure = reason; });
		unhandled.stop();
		stageDeadline = Infinity;
	}
	return { primary, filesystemReason, failure, resources, historicalCleanup, factoryFulfilled, factoryDeadline,
		cleanupFailure, operationFailure, stateBefore, stateWhilePending, stateAfter, physicalBefore, physicalAfter,
		successorPending, earlySuccess, successorResolved, successorRejected, successorReason,
		subsequentRejected, subsequentReason, cleanupAfter, directoryBefore, directoryAfter,
		closedBeforeFallback, publishedMilliseconds, realRemovalStarted, realRemovalFinished, gateSettled,
		requests: gate.requests, fallbackUsed: fixture.fallbackUsed, physicallyClosed: fixture.physicallyClosed,
		unhandled: unhandled.reasons };
}

describe.serial("fresh no-helper channel retirement lifetimes", () => {
	test("full five-pair lease disposal stays pending beyond preparation deadline until actual listener closure", async () => {
		const facts = await fullLeaseFacts();
		expect(facts.pendingAtGate).toBe(true);
		expect(facts.rejectedAtGate).toBe(false);
		expect(facts.listeningAtGate).toBe(true);
		expect(facts.physicallyClosedAtGate).toBe(false);
		expect(facts.resolvedBeforeClosure).toBe(false);
		expect(facts.gateMilliseconds).toBeGreaterThanOrEqual(1100);
		expect(facts.gateMilliseconds).toBeLessThan(1500);
		expect(facts.leasePresent).toBe(true);
		expect(facts.directoryRemoved).toBe(true);
		expect(facts.serverCount).toBe(5);
		expect(facts.socketCount).toBe(10);
		expect(facts.firstCloseRequests).toBe(1);
		expect(facts.heldCompleted).toBe(true);
		expect(facts.disposalResolved).toBe(true);
		expect(facts.disposalReason).toBeUndefined();
		expect(facts.closedBeforeFallback).toBe(true);
		expect(facts.physicallyClosed).toBe(true);
		expect(facts.fallbackUsed).toBe(false);
		expect(facts.factoryFailure).toBeUndefined();
		expect(facts.operationFailure).toBeUndefined();
		expect(facts.cleanupFailure).toBeUndefined();
		expect(facts.unhandled.length).toBe(0);
		expect(processCalls.length).toBe(0);
	}, 5000);

	test("successor preparation retirement waits for already-running directory removal and then reports removed", async () => {
		const facts = await removalFacts(false);
		expect(object(facts.failure)?.kind).toBe("channel-preparation");
		expect(facts.stateBefore).toBe("removing");
		expect(facts.stateWhilePending).toBe("removing");
		expect(facts.successorPending).toBe(true);
		expect(facts.earlySuccess).toBe(false);
		expect(facts.stateAfter).toBe("removed");
		expect(facts.successorResolved).toBe(true);
		expect(facts.successorRejected).toBe(false);
		expect(facts.successorReason).toBeUndefined();
		expect(object(facts.failure)?.cause).toBe(facts.primary);
		expect(facts.historicalCleanup).toBeInstanceOf(Error);
		expect(facts.cleanupAfter).toBe(facts.historicalCleanup);
		expect(facts.physicalBefore && facts.physicalAfter && facts.closedBeforeFallback).toBe(true);
		expect(facts.directoryBefore).toBe(true);
		expect(facts.directoryAfter).toBe(false);
		expect(facts.realRemovalStarted && facts.realRemovalFinished && facts.gateSettled).toBe(true);
		expect(facts.requests.length).toBe(1);
		expect(facts.requests[0]?.path as string | undefined).toBe(facts.resources?.directory);
		expect(facts.requests[0]?.options).toEqual({ recursive: true, force: true });
		expect(facts.publishedMilliseconds).toBeGreaterThanOrEqual(950);
		expect(facts.publishedMilliseconds).toBeLessThan(1600);
		expect(facts.factoryFulfilled || facts.factoryDeadline || facts.fallbackUsed).toBe(false);
		expect(facts.operationFailure).toBeUndefined();
		expect(facts.cleanupFailure).toBeUndefined();
		expect(facts.unhandled.length).toBe(0);
		expect(processCalls.length).toBe(0);
	}, 5000);

	test("deferred directory rejection fails current and later passes without replacing the historical timeout", async () => {
		const facts = await removalFacts(true);
		expect(object(facts.failure)?.kind).toBe("channel-preparation");
		expect(facts.stateBefore).toBe("removing");
		expect(facts.successorPending).toBe(true);
		expect(facts.earlySuccess).toBe(false);
		expect(facts.stateWhilePending).toBe("removing");
		expect(facts.stateAfter).toBe("failed");
		expect(facts.successorRejected).toBe(true);
		expect(facts.successorReason).toBe(facts.filesystemReason);
		expect(facts.successorResolved).toBe(false);
		expect(facts.subsequentRejected).toBe(true);
		expect(facts.subsequentReason).toBe(facts.filesystemReason);
		expect(facts.historicalCleanup).toBeInstanceOf(Error);
		expect(facts.cleanupAfter).toBe(facts.historicalCleanup);
		expect(facts.historicalCleanup).not.toBe(facts.filesystemReason);
		expect(object(facts.failure)?.cause).toBe(facts.primary);
		expect(facts.physicalBefore && facts.physicalAfter && facts.closedBeforeFallback).toBe(true);
		expect(facts.directoryBefore && facts.directoryAfter && facts.gateSettled).toBe(true);
		expect(facts.realRemovalStarted || facts.realRemovalFinished).toBe(false);
		expect(facts.requests.length).toBe(1);
		expect(facts.requests[0]?.path as string | undefined).toBe(facts.resources?.directory);
		expect(facts.requests[0]?.options).toEqual({ recursive: true, force: true });
		expect(facts.factoryFulfilled || facts.factoryDeadline || facts.fallbackUsed).toBe(false);
		expect(facts.operationFailure).toBeUndefined();
		expect(facts.cleanupFailure).toBeUndefined();
		expect(facts.unhandled.length).toBe(0);
		expect(processCalls.length).toBe(0);
	}, 5000);
});
}
