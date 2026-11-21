/**
 * Standalone no-helper cohort. A real kernel accept occurs before cancellation;
 * only delivery to the factory's connection listener is deferred.
 */
import { describe, expect, mock, spyOn, test } from "bun:test";
import { lstat, readdir, realpath } from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import type { SupervisorChannelNetwork } from "../../integrations/native-supervisor-channels";

// Guard before module-global mocks, SUT import and private-directory checks.
if (process.env.CHANNEL_PREPARATION_OWNER_TEST === "1") {
const processCounts = { spawn: 0, spawnSync: 0, exec: 0, execSync: 0, execFile: 0, execFileSync: 0, fork: 0 };
function trap(name: keyof typeof processCounts): (...arguments_: unknown[]) => never {
	return () => {
		processCounts[name]++;
		throw new Error("Late-accept cohort forbids child creation");
	};
}
const processTraps = {
	spawn: trap("spawn"), spawnSync: trap("spawnSync"),
	exec: trap("exec"), execSync: trap("execSync"),
	execFile: trap("execFile"), execFileSync: trap("execFileSync"), fork: trap("fork"),
};
mock.module("node:child_process", () => processTraps);
mock.module("child_process", () => processTraps);
const channelModule = await import("../../integrations/native-supervisor-channels");
const caller = await import("../fixtures/native-supervisor-case");

let stageDeadline = Infinity;
async function bounded<T>(pending: Promise<T>, milliseconds = 1500): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const remaining = Math.max(1, Math.min(milliseconds, stageDeadline - performance.now()));
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Late-accept cohort deadline")), remaining);
		})]);
	} finally { if (timer !== undefined) clearTimeout(timer); }
}
async function turn() {
	await bounded(new Promise<void>(resolve => setImmediate(resolve)));
}
function object(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
function observe<T>(pending: Promise<T>) {
	const state: { settled: boolean; fulfilled: boolean; value: T | undefined; reason: unknown } = {
		settled: false, fulfilled: false, value: undefined, reason: undefined,
	};
	const done = pending.then(value => {
		state.settled = true; state.fulfilled = true; state.value = value;
	}, reason => { state.settled = true; state.reason = reason; });
	return { state, done };
}
async function privateRoot(): Promise<string> {
	const root = process.env.TMPDIR;
	if (!root || !isAbsolute(root) || root === "/tmp" || root === "/tmp/opencode") {
		throw new Error("Fresh private TMPDIR required");
	}
	const stat = await bounded(lstat(root));
	if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.()
		|| (stat.mode & 0o7777) !== 0o700 || await bounded(realpath(root)) !== root
		|| (await bounded(readdir(root))).length !== 0) {
		throw new Error("TMPDIR must be fresh, owned, real and mode0700");
	}
	return root;
}
const root = await privateRoot();

interface Resources {
	readonly directory: string;
	readonly directoryState: string;
	readonly retired: Promise<void>;
	retire(): Promise<void>;
}
interface Stats {
	activeReservations: number;
	retainedRecords: number;
	admissionClosed: boolean;
}
interface PreparationRecord {
	readonly kind: "preparation";
	readonly workspace: string;
	readonly resources: Resources;
	readonly firstCause: unknown;
	readonly cleanupError: unknown;
	readonly retired: Promise<void>;
	readonly ownerStats: Stats;
}
function preparationRecord(value: unknown): PreparationRecord | undefined {
	const record = object(value), resources = object(record?.resources);
	if (!record || record.kind !== "preparation" || typeof record.workspace !== "string"
		|| !resources || typeof resources.directory !== "string" || typeof resources.retire !== "function"
		|| !(resources.retired instanceof Promise) || !(record.retired instanceof Promise)
		|| !object(record.ownerStats)) return undefined;
	return value as PreparationRecord;
}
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

function lateNetwork(lateReason: unknown) {
	const sockets: WatchedSocket[] = [], servers: WatchedServer[] = [];
	const spies: { mockRestore(): void }[] = [];
	const accepted = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
	// Explicit mutable state avoids relying on control-flow inference across callbacks.
	const state: {
		actualAccepts: number; deliveries: number; destroyFaults: number; parentDestroys: number;
		closeStarted: boolean; listenerStopped: boolean; deliveryRunning: boolean;
		deliveryQueued: boolean; deliveryAfterClose: boolean; deliveryAfterParentDestroy: boolean;
		acceptedClosedAtDelivery: boolean; acceptedDestroyedAtDelivery: boolean;
		escaped: boolean; escapedReason: unknown; fallbackUsed: boolean;
		deferredDelivery: (() => void) | undefined; directory: string | undefined;
	} = {
		actualAccepts: 0, deliveries: 0, destroyFaults: 0, parentDestroys: 0,
		closeStarted: false, listenerStopped: false, deliveryRunning: false,
		deliveryQueued: false, deliveryAfterClose: false, deliveryAfterParentDestroy: false,
		acceptedClosedAtDelivery: false, acceptedDestroyedAtDelivery: false,
		escaped: false, escapedReason: undefined, fallbackUsed: false,
		deferredDelivery: undefined, directory: undefined,
	};
	function watch(socket: Socket, child: boolean): WatchedSocket {
		const savedDestroy = socket.destroy;
		const entry: WatchedSocket = {
			socket, closed: false,
			closure: new Promise<void>(resolve => socket.once("close", () => {
				entry.closed = true; resolve();
			})),
			destroy() { savedDestroy.call(socket); },
		};
		sockets.push(entry);
		socket.on("error", () => {});
		socket.destroy = function(error?: Error) {
			if (child && state.deliveryRunning && state.closeStarted && state.destroyFaults === 0) {
				state.destroyFaults++;
				throw lateReason;
			}
			const result = savedDestroy.call(this, error);
			if (!child) {
				state.parentDestroys++;
				if (state.closeStarted && state.listenerStopped && !state.deliveryQueued) {
					state.deliveryQueued = true;
					// This turn follows the real parent destroy and the real close
					// request. The SUT has installed its pass rejection observers.
					queueMicrotask(() => state.deferredDelivery?.());
				}
			}
			return result;
		};
		return entry;
	}
	const network: SupervisorChannelNetwork = {
		createServer(options) {
			const server = createServer(options), savedOn = server.on, savedOff = server.off, savedClose = server.close;
			const entry: WatchedServer = {
				server, closed: false,
				closure: new Promise<void>(resolve => server.once("close", () => {
					entry.closed = true; resolve();
				})),
				close() { savedClose.call(server); },
			};
			servers.push(entry);
			server.on("error", () => {});
			server.once("listening", () => {
				const address = server.address();
				if (typeof address === "string") state.directory = dirname(address);
			});
			// Test ownership is established on the REAL kernel connection event,
			// before the factory has registered its own connection listener.
			savedOn.call(server, "connection", (socket: Socket) => {
				state.actualAccepts++;
				watch(socket, true);
				accepted.resolve();
			});
			const wrappers = new Map<(...arguments_: never[]) => void, (socket: Socket) => void>();
			spies.push(spyOn(server, "on").mockImplementation(function(event: Parameters<Server["on"]>[0], listener: Parameters<Server["on"]>[1]) {
				if (event !== "connection") return savedOn.call(server, event, listener);
				const wrapped = (socket: Socket) => {
					// No emit(), fake socket or duplicate connection event. This is
					// the one delivery of the original factory callback.
					state.deferredDelivery = () => {
						if (state.deliveries !== 0) return;
						state.deliveries++;
						state.deliveryAfterClose = state.closeStarted && state.listenerStopped && !server.listening;
						state.deliveryAfterParentDestroy = state.parentDestroys > 0;
						const owned = sockets.find(candidate => candidate.socket === socket);
						state.acceptedClosedAtDelivery = owned?.closed !== false;
						state.acceptedDestroyedAtDelivery = socket.destroyed;
						state.deliveryRunning = true;
						try { listener.call(server, socket); }
						catch (reason) {
							// The private unguarded mutant must fail a target assertion,
							// not crash Bun or leak its accepted socket.
							state.escaped = true; state.escapedReason = reason;
						} finally {
							state.deliveryRunning = false;
							delivered.resolve();
						}
					};
				};
				wrappers.set(listener, wrapped);
				return savedOn.call(server, event, wrapped);
			}));
			spies.push(spyOn(server, "off").mockImplementation(function(event: Parameters<Server["off"]>[0], listener: Parameters<Server["off"]>[1]) {
				return savedOff.call(server, event, event === "connection" ? wrappers.get(listener) ?? listener : listener);
			}));
			server.close = function(callback?: (error?: Error) => void) {
				state.closeStarted = true;
				const result = savedClose.call(this, callback);
				state.listenerStopped = !server.listening;
				return result;
			};
			return server;
		},
		createConnection(options) {
			const socket = createConnection(options);
			watch(socket, false);
			return socket;
		},
	};
	return {
		network, state, sockets, servers, accepted: accepted.promise, delivered: delivered.promise,
		get physicallyClosed() { return servers.every(entry => entry.closed) && sockets.every(entry => entry.closed); },
		async closures() {
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]));
		},
		async fallback() {
			if (this.physicallyClosed) return;
			state.fallbackUsed = true;
			for (const entry of sockets) if (!entry.closed) entry.destroy();
			for (const entry of servers) if (!entry.closed && entry.server.listening) entry.close();
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]));
		},
		restore() { for (const spy of spies.reverse()) spy.mockRestore(); },
	};
}

async function collectFacts() {
	stageDeadline = performance.now() + 2600;
	const primary = new Error("cancel preparation after kernel accept");
	const lateReason = new Error("late accepted socket destroy failed");
	const controller = new AbortController(), fixture = lateNetwork(lateReason);
	const owner = caller.createNativeCaseOwner(), unhandled: unknown[] = [];
	const captureUnhandled = (reason: unknown) => { unhandled.push(reason); };
	process.on("unhandledRejection", captureUnhandled);
	const originalFactory = channelModule.createSupervisorChannels;
	let factoryFailure: unknown, providerCalls = 0;
	const factorySpy = spyOn(channelModule, "createSupervisorChannels").mockImplementation(requestSignal => {
		const signal = AbortSignal.any([controller.signal, ...(requestSignal ? [requestSignal] : [])]);
		return originalFactory(signal, fixture.network).catch(reason => {
			factoryFailure = reason;
			throw reason;
		});
	});
	let failure: unknown, record: PreparationRecord | undefined, operationFailure: unknown, cleanupFailure: unknown;
	let preStats: Stats | undefined, postStats: Stats | undefined;
	let retiredThroughOwner = false, closedBeforeFallback = false, admissionFailure: unknown;
	let workspacePresent = false, directoryPresent = false, stateAfter: unknown;
	let workspace: string | undefined, retireFulfilled = false;
	let task: ReturnType<typeof observe<unknown>> | undefined;
	try {
		task = observe(owner.run({}, async () => {
			providerCalls++;
			return { executable: "/aerotui-late-accept-never-executed/helper",
				fixture: "/aerotui-late-accept-never-executed/fixture" };
		}));
		// Handler installation precedes the accept barrier, cancellation and
		// deferred factory delivery. The accepted child is still factory-unknown.
		await bounded(fixture.accepted);
		controller.abort(primary);
		await bounded(fixture.delivered);
		await bounded(task.done);
		failure = task.state.reason;
		preStats = owner.stats();
		record = preparationRecord(object(failure)?.record);
		// Unguarded-mutant delivery can strand the child after track(). Use the
		// saved real methods before waiting for physical promises in that branch.
		if (fixture.state.escaped) await fixture.fallback();
		if (record) {
			const retirement = observe(record.resources.retire());
			await bounded(retirement.done);
			retireFulfilled = retirement.state.fulfilled;
			const retired = observe(record.retired);
			await bounded(retired.done);
			await fixture.closures();
			retiredThroughOwner = retirement.state.fulfilled && retired.state.fulfilled && fixture.physicallyClosed;
			closedBeforeFallback = fixture.physicallyClosed && !fixture.state.fallbackUsed;
			stateAfter = record.resources.directoryState;
		}
		const denied = observe(owner.run({}, async () => {
			providerCalls++;
			return { executable: "/aerotui-late-accept-never-executed/helper",
				fixture: "/aerotui-late-accept-never-executed/fixture" };
		}));
		await bounded(denied.done);
		admissionFailure = denied.state.reason;
		postStats = owner.stats();
		const names = await bounded(readdir(root));
		workspace = names.length === 1 ? join(root, names[0]!) : undefined;
		if (workspace) workspacePresent = (await bounded(lstat(workspace))).isDirectory();
		if (fixture.state.directory) directoryPresent = (await bounded(lstat(fixture.state.directory))).isDirectory();
	} catch (reason) {
		operationFailure = reason;
	} finally {
		// Whole operation phase <=2.6s plus shared cleanup <=1.3s, inside 5s.
		stageDeadline = performance.now() + 1300;
		controller.abort(primary);
		try { await fixture.fallback(); } catch (reason) { cleanupFailure = reason; }
		if (task) await bounded(task.done).catch(reason => { cleanupFailure = reason; });
		await turn().catch(reason => { cleanupFailure = reason; });
		factorySpy.mockRestore();
		fixture.restore();
		process.off("unhandledRejection", captureUnhandled);
		stageDeadline = Infinity;
	}
	return { primary, lateReason, failure, factoryFailure, record, operationFailure, cleanupFailure,
		preStats, postStats, retiredThroughOwner, closedBeforeFallback, admissionFailure,
		workspacePresent, directoryPresent, stateAfter, workspace, retireFulfilled, providerCalls, unhandled,
		state: fixture.state, serverCount: fixture.servers.length, socketCount: fixture.sockets.length,
		physicallyClosed: fixture.physicallyClosed };
}

describe.serial("fresh no-helper late accepted socket ownership", () => {
	test("late real accept destroy failure stays inside the preparation owner and retains published credit", async () => {
		const facts = await collectFacts();
		// All socket/server close waits and operation continuations have been
		// handled before the first target assertion, including the mutant path.
		expect(facts.state.escaped).toBe(false);
		expect(facts.state.escapedReason).toBeUndefined();
		expect(facts.state.actualAccepts).toBe(1);
		expect(facts.state.deliveries).toBe(1);
		expect(facts.state.deliveryAfterClose).toBe(true);
		expect(facts.state.deliveryAfterParentDestroy).toBe(true);
		// Explicit prerequisites: peer destruction must not have closed or
		// destroyed the accepted socket before deferred delivery runs.
		expect(facts.state.acceptedClosedAtDelivery).toBe(false);
		expect(facts.state.acceptedDestroyedAtDelivery).toBe(false);
		expect(facts.state.destroyFaults).toBe(1);
		expect(object(facts.failure)?.kind).toBe("preparation");
		expect(object(facts.factoryFailure)?.kind).toBe("channel-preparation");
		expect(object(facts.failure)?.cause).toBe(facts.primary);
		expect(object(facts.factoryFailure)?.cause).toBe(facts.primary);
		expect(object(facts.factoryFailure)?.cleanupError).toBe(facts.lateReason);
		expect(facts.record?.firstCause).toBe(facts.primary);
		expect(facts.record?.cleanupError).toBe(facts.lateReason);
		expect(facts.record?.resources as unknown).toBe(object(facts.factoryFailure)?.resources);
		expect(facts.record?.resources.directory).toBe(facts.state.directory);
		expect(facts.record?.retired).toBe(facts.record?.resources.retired);
		expect(facts.preStats).toEqual({ activeReservations: 1, retainedRecords: 1, admissionClosed: true });
		expect(facts.postStats).toEqual(facts.preStats);
		expect(facts.record?.ownerStats).toEqual(facts.postStats);
		expect(facts.record?.workspace).toBe(facts.workspace);
		expect(facts.stateAfter).toBe("retained");
		expect(facts.workspacePresent).toBe(true);
		expect(facts.directoryPresent).toBe(true);
		expect(facts.providerCalls).toBe(1);
		expect(object(facts.admissionFailure)?.kind).toBe("admission");
		expect(facts.serverCount).toBe(1);
		expect(facts.socketCount).toBe(2);
		expect(facts.retireFulfilled).toBe(true);
		expect(facts.retiredThroughOwner).toBe(true);
		expect(facts.closedBeforeFallback).toBe(true);
		expect(facts.physicallyClosed).toBe(true);
		expect(facts.state.fallbackUsed).toBe(false);
		expect(facts.operationFailure).toBeUndefined();
		expect(facts.cleanupFailure).toBeUndefined();
		expect(facts.unhandled.length).toBe(0);
		expect(processCounts).toEqual({ spawn: 0, spawnSync: 0, exec: 0, execSync: 0, execFile: 0, execFileSync: 0, fork: 0 });
		for (const key of ["child", "pid", "helperPid", "helperStart", "helperExit", "helperClosed",
			"receipt", "terminalDelivered", "channels", "proof", "nativeProof", "disposition"]) {
			expect(Object.hasOwn(facts.record!, key)).toBe(false);
		}
	}, 5000);
});
}
