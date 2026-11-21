/**
 * Fresh-process, no-helper preparation cohort. Run this file alone: the
 * child_process module is deliberately replaced, not passed through.
 * The runner supplies a fresh, owned, empty 0700 TMPDIR and retains it.
 */
import { describe, expect, mock, spyOn, test } from "bun:test";
import { lstat, readdir, realpath } from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import type { SupervisorChannelNetwork, SupervisorChannels } from "../../integrations/native-supervisor-channels";

// Standalone qualification only. Ordinary suite collection must remain inert.
if (process.env.CHANNEL_PREPARATION_OWNER_TEST === "1") {
const channelsModule = await import("../../integrations/native-supervisor-channels");
const processCalls: string[] = [];
function forbidden(name: string): (...args: unknown[]) => never {
	return () => {
		processCalls.push(name);
		throw new Error("No-helper preparation cohort attempted child creation");
	};
}
const childProcessTraps = {
	spawn: forbidden("spawn"),
	spawnSync: forbidden("spawnSync"),
	exec: forbidden("exec"),
	execSync: forbidden("execSync"),
	execFile: forbidden("execFile"),
	execFileSync: forbidden("execFileSync"),
	fork: forbidden("fork"),
};
// These replacements precede the ONLY caller import. No builder/cache imports.
mock.module("node:child_process", () => childProcessTraps);
mock.module("child_process", () => childProcessTraps);
const caller = await import("../fixtures/native-supervisor-case");

async function bounded<T>(pending: Promise<T>, milliseconds = 900): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Preparation cohort deadline")), milliseconds);
		})]);
	} finally { if (timer !== undefined) clearTimeout(timer); }
}

// Do not silently fall back to /tmp or inspect an inherited evidence namespace.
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

interface ResourceOwner {
	readonly directory: string;
	readonly retired: Promise<void>;
	retire(): Promise<void>;
}
interface OwnerStats {
	activeReservations: number;
	admissionClosed: boolean;
	retainedRecords: number;
}
// Planned interfaces only: every value below is obtained from an actual rejection.
interface PreparationRecord {
	readonly kind: "preparation";
	readonly workspace: string;
	readonly resources: ResourceOwner;
	readonly firstCause: unknown;
	readonly cleanupError: unknown;
	readonly retired: Promise<void>;
	readonly ownerStats: OwnerStats;
}
function object(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
function resourceOwner(value: unknown): ResourceOwner | undefined {
	const candidate = object(value);
	if (!candidate || typeof candidate.directory !== "string" || typeof candidate.retire !== "function"
		|| !(candidate.retired instanceof Promise)) return undefined;
	return value as ResourceOwner;
}
function preparationRecord(value: unknown): PreparationRecord | undefined {
	const candidate = object(value);
	if (!candidate || candidate.kind !== "preparation" || typeof candidate.workspace !== "string"
		|| !resourceOwner(candidate.resources) || !(candidate.retired instanceof Promise)
		|| !object(candidate.ownerStats)) return undefined;
	return value as PreparationRecord;
}

type Fault = "ordinary" | "callback" | "withheld" | "destroy" | "sync-close-and-destroy" | "success";
type CloseCallback = (error?: Error) => void;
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

/**
 * Only the injected operations are fake. The first pair, its accepted endpoint,
 * listening state and every close event are real. Saved methods are emergency
 * cleanup only; their use is recorded separately from factory retirement.
 */
function networkFixture(fault: Fault, primary: unknown, secondary: Error, later: Error,
	destroyFailure?: { reason: unknown }) {
	const sockets: WatchedSocket[] = [], servers: WatchedServer[] = [];
	const destroyed = new Set<Socket>(), reallyDestroyed = new Set<Socket>();
	let calls = 0, closeCalls = 0, callbackInjected = false, handlersInstalled = false;
	let callback: CloseCallback | undefined, directory: string | undefined;
	let completeHeldRequest: (() => void) | undefined;
	let destroyThrew = false, fallbackUsed = false, fallbacks = 0;
	function maybeInject() {
		if (fault !== "callback" || callbackInjected || !handlersInstalled || !callback || reallyDestroyed.size !== 2) return;
		callbackInjected = true;
		// Factory/caller rejection observers and the second destroy both precede
		// the callback fault. Never reject terminal promises from the spy itself.
		queueMicrotask(() => queueMicrotask(() => callback!(secondary)));
	}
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
		sockets.push(entry);
		socket.on("error", () => {});
		socket.destroy = function(error?: Error) {
			destroyed.add(socket);
			if (!destroyThrew && (fault === "destroy" || fault === "sync-close-and-destroy")) {
				destroyThrew = true;
				throw destroyFailure ? destroyFailure.reason : secondary;
			}
			const result = savedDestroy.call(this, error);
			reallyDestroyed.add(socket);
			maybeInject();
			return result;
		};
	}
	const network: SupervisorChannelNetwork = {
		createServer(options) {
			if (++calls === 2 && fault !== "success") throw primary;
			const server = createServer(options), savedClose = server.close;
			const entry: WatchedServer = {
				server, closed: false,
				closure: new Promise<void>(resolve => server.once("close", () => {
					entry.closed = true; resolve();
				})),
				close() { savedClose.call(server); },
			};
			servers.push(entry);
			server.on("error", () => {});
			// Registered before production receives the server, including late accepts.
			server.on("connection", watch);
			server.once("listening", () => {
				const address = server.address();
				if (typeof address === "string") directory = dirname(address);
			});
			if (fault === "callback" || fault === "withheld" || fault === "sync-close-and-destroy") {
				server.close = function(next?: CloseCallback) {
					closeCalls++;
					if (closeCalls === 1) {
						if (fault === "sync-close-and-destroy") throw primary;
						callback = next;
						// Completion of this SAME outstanding request, not an extra
						// factory close attempt or the emergency cleanup method.
						completeHeldRequest = () => { savedClose.call(server, next); };
						maybeInject();
						return server; // Keep the REAL listener open, not a fabricated flag.
					}
					if (closeCalls === 2 && fault === "callback") {
						queueMicrotask(() => next?.(later));
						return server;
					}
					return savedClose.call(this, next);
				};
			}
			return server;
		},
		createConnection(options) {
			const socket = createConnection(options);
			watch(socket);
			return socket;
		},
	};
	return {
		network, sockets, servers,
		arm() { handlersInstalled = true; maybeInject(); },
		get directory() { return directory; },
		get closeCalls() { return closeCalls; },
		get destroyAttempts() { return destroyed.size; },
		get injected() { return callbackInjected; },
		get fallbackUsed() { return fallbackUsed; },
		get fallbackCount() { return fallbacks; },
		get physicallyClosed() {
			return servers.every(entry => entry.closed) && sockets.every(entry => entry.closed);
		},
		completePendingRequest() {
			const complete = completeHeldRequest;
			completeHeldRequest = undefined;
			complete?.();
		},
		async closures() {
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]));
		},
		async fallback() {
			if (this.physicallyClosed) return;
			fallbackUsed = true;
			// One finite pass, using saved real methods. No recursive directory cleanup.
			for (const entry of sockets) {
				if (!entry.closed) { fallbacks++; entry.destroy(); }
			}
			for (const entry of servers) {
				if (!entry.closed && entry.server.listening) { fallbacks++; entry.close(); }
			}
			await bounded(Promise.all([...servers.map(entry => entry.closure), ...sockets.map(entry => entry.closure)]), 1200);
		},
	};
}

const reasons: readonly (readonly [string, () => unknown])[] = [
	["Error", () => new Error("pair2 setup failed")],
	["null-prototype", () => Object.freeze(Object.create(null))],
	["throwing-toString", () => Object.freeze({ toString() { throw new Error("Do not format setup reason"); } })],
	["undefined", () => undefined],
	["null", () => null],
];

async function exists(path: string | undefined): Promise<boolean> {
	if (path === undefined) return false;
	try { await bounded(lstat(path)); return true; }
	catch (error) {
		if (object(error)?.code === "ENOENT") return false;
		throw error;
	}
}

async function collect(fault: Exclude<Fault, "success">, primary: unknown, direct = false,
	opaqueCleanup?: { reason: unknown }) {
	const callbackError = new Error("first cleanup operation failed"), later = new Error("later close callback failed");
	const secondary = opaqueCleanup ? opaqueCleanup.reason : callbackError;
	const fixture = networkFixture(fault, primary, callbackError, later, opaqueCleanup);
	const owner = caller.createNativeCaseOwner(), beforeNames = new Set(await bounded(readdir(root)));
	const unhandled: unknown[] = [];
	const unhandledListener = (reason: unknown) => { unhandled.push(reason); };
	process.on("unhandledRejection", unhandledListener);
	const originalFactory = channelsModule.createSupervisorChannels;
	const factory = direct ? undefined : spyOn(channelsModule, "createSupervisorChannels")
		.mockImplementation(signal => originalFactory(signal, fixture.network));
	let providerCalls = 0, failure: unknown, fulfilled = false, admissionFailure: unknown;
	let resources: ResourceOwner | undefined, record: PreparationRecord | undefined;
	let recordRetired = false, retired = false, retirementFailure: unknown;
	let preStats: OwnerStats | undefined, postStats: OwnerStats | undefined;
	let preListening = false, preClosed = false, preDestroyAttempts = 0, preCloseCalls = 0;
	let pendingWhileListening = false, closedThroughOwner = false, recordRetiredThroughOwner = false;
	let directoryBefore = false, directoryAfter = false, workspaceBefore = false, workspaceAfter = false;
	let workspace: string | undefined, afterSecondaryCalls = 0, stickyAfterSecondary: unknown;
	let cleanupFailure: unknown;
	let outcomeDeadline = false, activePassSame = false, firstPassFailure: unknown;
	let firstPassRejected = false, finalPassResolved = false, finalPassRejected = false;
	let listeningAfterPassFailure = false, pendingAfterPassFailure = false, callsAfterPassFailure = 0;
	let publicationMilliseconds = 0, firstPassMilliseconds = 0;
	let outcome: Promise<void> | undefined;
	try {
		const started = performance.now();
		const task = direct ? originalFactory(undefined, fixture.network)
			: owner.run({}, async () => {
				providerCalls++;
				return { executable: "/aerotui-preparation-never-executed/helper",
					fixture: "/aerotui-preparation-never-executed/fixture" };
			});
		// Both fulfillment and rejection handlers are installed BEFORE fault injection.
		outcome = task.then(() => { fulfilled = true; }, error => { failure = error; });
		fixture.arm();
		await bounded(outcome, fault === "withheld" ? 1500 : 900).catch(reason => {
			outcomeDeadline = true; failure = reason;
		});
		publicationMilliseconds = performance.now() - started;
		preStats = owner.stats();
		preListening = fixture.servers.some(entry => entry.server.listening);
		preClosed = fixture.physicallyClosed;
		preDestroyAttempts = fixture.destroyAttempts;
		preCloseCalls = fixture.closeCalls;
		record = preparationRecord(object(failure)?.record);
		resources = direct ? resourceOwner(object(failure)?.resources) : record?.resources;
		const names = (await bounded(readdir(root))).filter(name => !beforeNames.has(name));
		workspace = names.length === 1 ? join(root, names[0]!) : undefined;
		workspaceBefore = await exists(workspace);
		directoryBefore = await exists(resources?.directory ?? fixture.directory);
		if (record) {
			void record.retired.then(() => { recordRetired = true; }, reason => { retirementFailure = reason; });
		}
		if (resources) {
			void resources.retired.then(() => { retired = true; }, reason => { retirementFailure = reason; });
			await new Promise<void>(resolve => queueMicrotask(resolve));
			pendingWhileListening = preListening && !retired && !recordRetired;
			if (fault === "callback" || fault === "withheld") {
				// Callback mode gets a DIFFERENT error; withheld mode expires.
				// Neither pass may reuse the historical cached rejection.
				const passStarted = performance.now();
				const pass = resources.retire(), concurrent = resources.retire();
				activePassSame = pass === concurrent;
				const observedPass = pass.then(() => {}, reason => {
					firstPassRejected = true; firstPassFailure = reason;
				});
				// Observe even an incorrectly separate concurrent pass on RED.
				void concurrent.catch(() => {});
				await bounded(observedPass, fault === "withheld" ? 1500 : 900);
				firstPassMilliseconds = performance.now() - passStarted;
				afterSecondaryCalls = fixture.closeCalls;
				stickyAfterSecondary = direct ? object(failure)?.cleanupError : record?.cleanupError;
				listeningAfterPassFailure = fixture.servers.some(entry => entry.server.listening);
				pendingAfterPassFailure = !retired && !recordRetired;
				callsAfterPassFailure = fixture.closeCalls;
			}
			const finalPass = resources.retire();
			const observedFinalPass = finalPass.then(() => { finalPassResolved = true; }, reason => {
				finalPassRejected = true; retirementFailure = reason;
			});
			if (fault === "withheld") fixture.completePendingRequest();
			await bounded(observedFinalPass);
			await bounded(resources.retired);
			if (record) await bounded(record.retired);
			await fixture.closures();
			closedThroughOwner = fixture.physicallyClosed && retired;
			recordRetiredThroughOwner = recordRetired;
		}
		if (!direct && !outcomeDeadline) {
			const denied = owner.run({}, async () => {
				providerCalls++;
				return { executable: "/aerotui-preparation-never-executed/helper",
					fixture: "/aerotui-preparation-never-executed/fixture" };
			});
			await bounded(denied.then(() => {}, reason => { admissionFailure = reason; }));
		}
		postStats = owner.stats();
		directoryAfter = await exists(resources?.directory ?? fixture.directory);
		workspaceAfter = await exists(workspace);
	} finally {
		// There are NO assertions before this finite emergency cleanup. A RED
		// missing-owner rejection cannot leak a live socket/listener into Bun.
		try { await fixture.fallback(); } catch (reason) { cleanupFailure = reason; }
		// A withheld old-source task is allowed to finish ONLY after the finite
		// fallback. Its missing typed outcome is then an assertion failure.
		if (outcomeDeadline && outcome) await bounded(outcome).catch(() => {});
		await bounded(new Promise<void>(resolve => setImmediate(resolve)));
		factory?.mockRestore();
		process.off("unhandledRejection", unhandledListener);
	}
	return { primary, secondary, later, failure, fulfilled, record, resources, preStats, postStats,
		preListening, preClosed, preDestroyAttempts, preCloseCalls, pendingWhileListening,
		closedThroughOwner, recordRetiredThroughOwner, retired, retirementFailure,
		directoryBefore, directoryAfter, workspace, workspaceBefore, workspaceAfter,
		providerCalls, admissionFailure, afterSecondaryCalls, stickyAfterSecondary,
		fallbackUsed: fixture.fallbackUsed, fallbackCount: fixture.fallbackCount,
		physicallyClosed: fixture.physicallyClosed, injected: fixture.injected, unhandled, cleanupFailure,
		outcomeDeadline, activePassSame, firstPassFailure, firstPassRejected, finalPassResolved, finalPassRejected,
		listeningAfterPassFailure, pendingAfterPassFailure, callsAfterPassFailure,
		publicationMilliseconds, firstPassMilliseconds };
}

function assertPreparation(facts: Awaited<ReturnType<typeof collect>>, direct: boolean) {
	// Compare primitive kind first: old code must fail an assertion, never call
	// an as-yet-unexported constructor or format the opaque original reason.
	expect(object(facts.failure)?.kind).toBe(direct ? "channel-preparation" : "preparation");
	const exported = object(direct ? channelsModule : caller);
	const constructor = exported?.[direct ? "SupervisorChannelPreparationError" : "NativeFixturePreparationError"];
	expect(typeof constructor).toBe("function");
	if (typeof constructor === "function") expect(facts.failure instanceof constructor).toBe(true);
	expect(facts.fulfilled).toBe(false);
	expect(facts.outcomeDeadline).toBe(false);
	expect(object(facts.failure)?.cause).toBe(facts.primary);
	expect(facts.resources).toBeDefined();
	expect(facts.resources?.directory).toBeDefined();
	expect(facts.cleanupFailure).toBeUndefined();
	expect(facts.physicallyClosed).toBe(true);
	expect(facts.fallbackUsed).toBe(false);
	expect(facts.fallbackCount).toBe(0);
	expect(facts.closedThroughOwner as boolean).toBe(true);
	expect(facts.finalPassResolved).toBe(true);
	expect(facts.finalPassRejected).toBe(false);
	expect(facts.directoryBefore).toBe(true);
	expect(facts.directoryAfter).toBe(true);
	expect(facts.unhandled.length).toBe(0);
	expect(processCalls.length).toBe(0);
	if (direct) {
		expect(object(facts.failure)?.cleanupError).toBe(facts.secondary);
	} else {
		expect(facts.record?.firstCause).toBe(facts.primary);
		expect(facts.record?.cleanupError).toBe(facts.secondary);
		expect(facts.record?.workspace).toBe(facts.workspace);
		expect(facts.recordRetiredThroughOwner).toBe(true);
		expect(facts.workspaceBefore).toBe(true);
		expect(facts.workspaceAfter).toBe(true);
		expect(facts.preStats).toEqual({ activeReservations: 1, retainedRecords: 1, admissionClosed: true });
		expect(facts.postStats).toEqual(facts.preStats);
		expect(facts.record?.ownerStats).toEqual(facts.postStats);
		expect(facts.providerCalls).toBe(1);
		expect(object(facts.admissionFailure)?.kind).toBe("admission");
		for (const key of ["child", "helperPid", "helperStart", "terminalDelivered", "proof", "channels"]) {
			expect(Object.hasOwn(facts.record!, key)).toBe(false);
		}
	}
}

describe.serial("fresh no-helper preparation resource owner", () => {
	for (const [label, makeReason] of reasons) {
		test(`ordinary pair2 cleanup preserves exact ${label} setup reason`, async () => {
			const primary = makeReason(), facts = await collect("ordinary", primary);
			expect(facts.fulfilled).toBe(false);
			expect(facts.failure).toBe(primary);
			expect(facts.preClosed).toBe(true);
			expect(facts.preListening).toBe(false);
			expect(facts.preDestroyAttempts).toBe(2);
			expect(facts.directoryAfter).toBe(false);
			expect(facts.workspaceBefore).toBe(true);
			expect(facts.workspaceAfter).toBe(true);
			expect(facts.preStats).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
			expect(facts.postStats).toEqual(facts.preStats);
			expect(facts.providerCalls).toBe(1);
			expect(object(facts.admissionFailure)?.kind).toBe("admission");
			expect(facts.fallbackUsed).toBe(false);
			expect(facts.cleanupFailure).toBeUndefined();
			expect(facts.unhandled.length).toBe(0);
			expect(processCalls.length).toBe(0);
		}, 5000);
		test(`partial callback cleanup retains ${label} identity, credit and live owner until explicit retirement`, async () => {
			const facts = await collect("callback", makeReason());
			assertPreparation(facts, false);
			expect(facts.preListening).toBe(true);
			expect(facts.preClosed).toBe(false);
			expect(facts.pendingWhileListening).toBe(true);
			expect(facts.preDestroyAttempts).toBe(2);
			expect(facts.preCloseCalls).toBe(1);
			expect(facts.afterSecondaryCalls).toBe(2);
			expect(facts.stickyAfterSecondary).toBe(facts.secondary);
			expect(facts.activePassSame).toBe(true);
			expect(facts.firstPassRejected).toBe(true);
			expect(facts.firstPassFailure).toBe(facts.later);
			expect(facts.firstPassMilliseconds).toBeLessThan(900);
			expect(facts.listeningAfterPassFailure).toBe(true);
			expect(facts.pendingAfterPassFailure).toBe(true);
			expect(facts.injected).toBe(true);
			expect(facts.retired).toBe(true);
		}, 5000);
	}

	test("direct factory publishes a partial owner rather than abandoning the real listener", async () => {
		const facts = await collect("callback", new Error("direct pair2 failure"), true);
		assertPreparation(facts, true);
		expect(facts.preListening).toBe(true);
		expect(facts.pendingWhileListening).toBe(true);
		expect(facts.preCloseCalls).toBe(1);
		expect(facts.afterSecondaryCalls).toBe(2);
		expect(facts.stickyAfterSecondary).toBe(facts.secondary);
		expect(facts.activePassSame).toBe(true);
		expect(facts.firstPassFailure).toBe(facts.later);
		expect(facts.providerCalls).toBe(0);
	}, 5000);

	test("withheld close reaches fixed1s retained publication; concurrent expiry never retries an outstanding request", async () => {
		const facts = await collect("withheld", new Error("pair2 while close callback withheld"));
		// Deadline cleanupError is generated by production, not the injected callback.
		expect(object(facts.failure)?.kind).toBe("preparation");
		expect(facts.outcomeDeadline).toBe(false);
		expect(object(facts.failure)?.cause).toBe(facts.primary);
		expect(facts.record?.firstCause).toBe(facts.primary);
		expect(facts.record?.cleanupError).toBeInstanceOf(Error);
		expect(facts.stickyAfterSecondary).toBe(facts.record?.cleanupError);
		expect(facts.publicationMilliseconds).toBeGreaterThanOrEqual(950);
		expect(facts.publicationMilliseconds).toBeLessThan(1500);
		expect(facts.activePassSame).toBe(true);
		expect(facts.firstPassRejected).toBe(true);
		expect(facts.firstPassFailure).toBeInstanceOf(Error);
		expect(facts.firstPassFailure).not.toBe(facts.record?.cleanupError);
		expect(facts.firstPassMilliseconds).toBeGreaterThanOrEqual(950);
		expect(facts.firstPassMilliseconds).toBeLessThan(1500);
		expect(facts.record?.workspace).toBe(facts.workspace);
		expect(facts.preListening).toBe(true);
		expect(facts.pendingWhileListening).toBe(true);
		expect(facts.listeningAfterPassFailure).toBe(true);
		expect(facts.pendingAfterPassFailure).toBe(true);
		expect(facts.preCloseCalls).toBe(1);
		expect(facts.callsAfterPassFailure).toBe(1);
		expect(facts.finalPassResolved).toBe(true);
		expect(facts.finalPassRejected).toBe(false);
		expect(facts.closedThroughOwner as boolean).toBe(true);
		expect(facts.recordRetiredThroughOwner).toBe(true);
		expect(facts.physicallyClosed).toBe(true);
		expect(facts.preStats).toEqual({ activeReservations: 1, retainedRecords: 1, admissionClosed: true });
		expect(facts.postStats).toEqual(facts.preStats);
		expect(facts.record?.ownerStats).toEqual(facts.postStats);
		expect(facts.providerCalls).toBe(1);
		expect(object(facts.admissionFailure)?.kind).toBe("admission");
		expect(facts.directoryBefore && facts.directoryAfter && facts.workspaceBefore && facts.workspaceAfter).toBe(true);
		expect(facts.fallbackUsed).toBe(false);
		expect(facts.cleanupFailure).toBeUndefined();
		expect(facts.unhandled.length).toBe(0);
		expect(processCalls.length).toBe(0);
	}, 5000);

	for (const cleanupReason of [undefined, null]) {
		test(`opaque ${cleanupReason === undefined ? "undefined" : "null"} cleanup throw is recorded, not mistaken for no failure`, async () => {
			const facts = await collect("destroy", undefined, false, { reason: cleanupReason });
			assertPreparation(facts, false);
			expect(Object.hasOwn(facts.failure as object, "cause")).toBe(true);
			expect(Object.hasOwn(facts.record!, "firstCause")).toBe(true);
			expect(Object.hasOwn(facts.record!, "cleanupError")).toBe(true);
			expect(facts.preDestroyAttempts).toBe(2);
		}, 5000);
	}

	test("socket destroy throw cannot skip the independent endpoint or publish an unhandled secondary reason", async () => {
		const facts = await collect("destroy", new Error("pair2 before destroy throw"));
		assertPreparation(facts, false);
		expect(facts.preDestroyAttempts).toBe(2);
		expect(facts.preClosed).toBe(false);
	}, 5000);

	test("synchronous first close throw plus destroy throw still attempts independent endpoint retirement", async () => {
		const facts = await collect("sync-close-and-destroy", new Error("synchronous first close failed"));
		assertPreparation(facts, false);
		expect(facts.preDestroyAttempts).toBe(2);
	}, 5000);

	test("successful five-channel lease keeps child endpoints paused and consumes no pre-handoff bytes", async () => {
		const fixture = networkFixture("success", undefined, new Error("unused"), new Error("unused"));
		let lease: SupervisorChannels | undefined, fallback = false;
		let paused: boolean[] = [], readBefore: number[] = [], readAfter: number[] = [];
		let payloads: string[] = [], physicalBeforeFallback = false, operationFailure: unknown;
		try {
			const task = channelsModule.createSupervisorChannels(undefined, fixture.network);
			const observed = task.then(value => { lease = value; }, reason => { operationFailure = reason; });
			fixture.arm();
			await bounded(observed);
			if (lease) {
				const parents = [lease.input, lease.stdout, lease.stderr, lease.control, lease.receipts];
				const children = [lease.childInput, lease.childStdout, lease.childStderr, lease.childControl, lease.childReceipts];
				paused = children.map(socket => socket.isPaused());
				readBefore = children.map(socket => socket.bytesRead);
				// A write completion is not a consuming data listener on the child.
				await bounded(Promise.all(parents.map((socket, index) => new Promise<void>((resolve, reject) => {
					socket.write(`fresh-${index}`, error => error ? reject(error) : resolve());
				}))));
				await new Promise<void>(resolve => setImmediate(resolve));
				readAfter = children.map(socket => socket.bytesRead);
				// Only after capturing nonconsumption, explicitly permit each reader.
				payloads = await bounded(Promise.all(children.map(socket => new Promise<string>((resolve, reject) => {
					socket.once("error", reject);
					socket.once("data", (bytes: Buffer) => { socket.pause(); resolve(bytes.toString()); });
					socket.resume();
				}))));
				await bounded(lease.releaseChildEnds());
				await bounded(lease.dispose());
				await fixture.closures();
				physicalBeforeFallback = fixture.physicallyClosed;
			}
		} finally {
			await fixture.fallback();
			fallback = fixture.fallbackUsed;
		}
		expect(operationFailure).toBeUndefined();
		expect(lease).toBeDefined();
		expect(paused).toEqual([true, true, true, true, true]);
		expect(readBefore).toEqual([0, 0, 0, 0, 0]);
		expect(readAfter).toEqual([0, 0, 0, 0, 0]);
		expect(payloads).toEqual(["fresh-0", "fresh-1", "fresh-2", "fresh-3", "fresh-4"]);
		expect(fixture.servers.length).toBe(5);
		expect(fixture.sockets.length).toBe(10);
		expect(physicalBeforeFallback).toBe(true);
		expect(fallback).toBe(false);
		expect(processCalls.length).toBe(0);
	}, 5000);
});
}
