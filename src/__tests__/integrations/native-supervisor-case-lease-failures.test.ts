import { afterAll, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareSupervisor, prepareSupervisorFixture } from "../../../scripts/native-supervisor";
import * as channelModule from "../../integrations/native-supervisor-channels";
import {
	createNativeCaseOwner, NativeFixtureOwnershipError,
	type NativeCaseContext, type NativeCaseRecord,
} from "../fixtures/native-supervisor-case";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
const source = new URL("../fixtures/native-supervisor-case.ts", import.meta.url);
let initialHash: string | undefined;
let prepared: Promise<{ executable: string; fixture: string }> | undefined;
async function pinSource() {
	const hash = createHash("sha256").update(await readFile(source)).digest("hex");
	initialHash ??= hash;
	return hash;
}
async function artifacts() {
	return prepared ??= (async () => {
		const helper = await prepareSupervisor("bun-linux-x64");
		const fixture = await prepareSupervisorFixture("bun-linux-x64");
		return { executable: helper.executable, fixture };
	})();
}
async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`Unretired lease evidence retained: ${label}`)), 3000);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}
function observeContext(context: NativeCaseContext) {
	const pipes = [
		context.channels.input, context.channels.stdout, context.channels.stderr,
		context.channels.control, context.channels.receipts,
		context.channels.childInput, context.channels.childStdout, context.channels.childStderr,
		context.channels.childControl, context.channels.childReceipts,
	];
	const closed = Promise.all([
		new Promise<void>(resolve => context.child.once("close", () => resolve())),
		...pipes.map(pipe => pipe.closed ? Promise.resolve()
			: new Promise<void>(resolve => pipe.once("close", () => resolve()))),
	]).then(() => {});
	void closed.catch(() => {});
	return {
		closed,
		proof: () => ({
			pid: context.helperPid, start: context.helperStart, workspace: context.workspace,
			helperAbsent: !existsSync(`/proc/${context.helperPid}`),
			helperExit: context.child.exitCode, helperSignal: context.child.signalCode,
			closedWrappers: pipes.map(pipe => pipe.closed),
		}),
	};
}
async function assertClosedAdmission(owner: ReturnType<typeof createNativeCaseOwner>) {
	let called = false;
	const error = await owner.run({}, async () => {
		called = true;
		throw new Error("Closed admission invoked provider");
	}).then(() => null, error => error);
	expect(error).toMatchObject({ kind: "admission" });
	expect(called).toBe(false);
}

afterAll(async () => {
	if (initialHash) console.log(JSON.stringify({
		leaseFailureSource: { before: initialHash, after: await pinSource() },
	}));
});

linux("factory refusal before channel allocation closes admission and releases preparation credit", async () => {
	await pinSource();
	const owner = createNativeCaseOwner();
	const reason = new Error("qualification factory refused before allocating channels");
	// Only this service owns TMPDIR; do not enumerate the system temporary root.
	// Prior failed requests are deliberately retained, not counted as this request.
	for (let index = 0; index < 17; index++) await mkdtemp(join(tmpdir(), "lease-prior-evidence-"));
	const before = await readdir(tmpdir());
	let calls = 0;
	const spy = spyOn(channelModule, "createSupervisorChannels").mockImplementation(async () => {
		calls++;
		throw reason;
	});
	let caught: unknown;
	try {
		caught = await owner.run({}, async () => ({
			executable: "/usr/bin/true", fixture: "/usr/bin/true",
		})).then(() => null, error => error);
	} finally { spy.mockRestore(); }
	const after = await readdir(tmpdir());
	const workspaces = after.filter(name => !before.includes(name) && name.startsWith("aerotui-native-supervisor-"));
	console.log(JSON.stringify({
		leaseFailure: "factory-refusal-before-allocation", scope: "caller handles factory refusal; no partial-allocation cleanup claim",
		calls, exactCause: caught === reason, error: String(caught), stats: owner.stats(),
		beforeEntries: before.length, afterEntries: after.length,
		workspaces: workspaces.map(name => join(tmpdir(), name)), helperSpawned: false,
	}));
	expect(caught).toBe(reason);
	expect(calls).toBe(1);
	expect(workspaces).toHaveLength(1);
	expect(after.length - before.length).toBe(1);
	expect(existsSync(join(tmpdir(), workspaces[0]!))).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
	await assertClosedAdmission(owner);
}, 100000);

linux("disposal rejection preserves primary failure and rejects parent retirement with secondary cause", async () => {
	await pinSource();
	const owner = createNativeCaseOwner();
	const primary = new Error("qualification primary pre-START refusal");
	const secondary = new Error("qualification secondary disposed lease rejection");
	let observed: ReturnType<typeof observeContext> | undefined;
	let originalDisposed = false;
	const outcome = await owner.run({
		mode: "echo",
		onPrepared(context) {
			observed = observeContext(context);
			const dispose = context.channels.dispose.bind(context.channels);
			context.channels.dispose = async () => {
				await dispose();
				originalDisposed = true;
				throw secondary;
			};
			throw primary;
		},
	}, artifacts).then(() => null, error => error as unknown);
	// Obtain the retained record and observe its rejection before any assertion.
	const record = outcome instanceof NativeFixtureOwnershipError ? outcome.record : undefined;
	const retirement = record?.retired.then(() => ({ resolved: true as const }),
		error => ({ resolved: false as const, error: error as unknown }));
	if (observed) await bounded(observed.closed, "secondary-disposal helper/wrappers");
	const retirementOutcome = retirement ? await bounded(retirement, "secondary-disposal record") : null;
	console.log(JSON.stringify({
		leaseFailure: "disposal-rejection", error: String(outcome), primaryIdentity: record?.firstCause === primary,
		errorCauseIdentity: outcome instanceof Error && outcome.cause === primary,
		secondaryIdentity: retirementOutcome && !retirementOutcome.resolved && retirementOutcome.error === secondary,
		originalDisposed, proof: observed?.proof(), snapshot: record?.snapshot(), stats: owner.stats(),
		workspaceRetained: record && existsSync(record.workspace),
	}));
	expect(outcome).toBeInstanceOf(NativeFixtureOwnershipError);
	expect((outcome as NativeFixtureOwnershipError).cause).toBe(primary);
	expect(record!.firstCause).toBe(primary);
	expect(retirementOutcome).toEqual({ resolved: false, error: secondary });
	expect(originalDisposed).toBe(true);
	expect(observed!.proof().closedWrappers.every(Boolean)).toBe(true);
	expect(observed!.proof().helperAbsent).toBe(true);
	expect(record!.helperExit).toEqual({ code: 0, signal: null });
	expect(record!.snapshot()).toMatchObject({ disposition: "exited-unproved", rawEndBits: 7, transportComplete: true });
	expect(existsSync(record!.workspace)).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	await assertClosedAdmission(owner);
}, 100000);

linux("stalled lease completion retains its reservation and unproved disposition after late retirement", async () => {
	await pinSource();
	const owner = createNativeCaseOwner();
	const primary = new Error("qualification primary held parent lease");
	const gate = Promise.withResolvers<void>();
	let observed: ReturnType<typeof observeContext> | undefined;
	let originalDisposed = false, injectedAt = 0, publishedAt = 0;
	let record: NativeCaseRecord | undefined;
	let outcome: unknown;
	let before: ReturnType<NativeCaseRecord["snapshot"]> | undefined;
	let beforeStats: ReturnType<typeof owner.stats> | undefined;
	let retirementSettled = false, pendingAtPublication = false;
	try {
		outcome = await owner.run({
			mode: "echo",
			onPrepared(context) {
				observed = observeContext(context);
				const dispose = context.channels.dispose.bind(context.channels);
				context.channels.dispose = async () => {
					await dispose();
					originalDisposed = true;
					await gate.promise;
				};
				injectedAt = performance.now();
				throw primary;
			},
		}, artifacts).then(() => null, error => {
			publishedAt = performance.now();
			return error as unknown;
		});
		record = outcome instanceof NativeFixtureOwnershipError ? outcome.record : undefined;
		if (record) void record.retired.then(
			() => { retirementSettled = true; }, () => { retirementSettled = true; },
		);
		if (observed) await bounded(observed.closed, "held-disposal helper/wrappers");
		before = record?.snapshot();
		beforeStats = owner.stats();
		pendingAtPublication = !retirementSettled;
	} finally {
		// Always release the test-owned gate, including unexpected setup failures.
		gate.resolve();
		if (record) await bounded(record.retired, record.workspace);
	}
	console.log(JSON.stringify({
		leaseFailure: "stalled-disposal-late-completion", error: String(outcome),
		primaryIdentity: record?.firstCause === primary,
		errorCauseIdentity: outcome instanceof Error && outcome.cause === primary,
		publicationMs: publishedAt - injectedAt, pendingAtPublication, originalDisposed,
		proof: observed?.proof(), before, beforeStats, after: record?.snapshot(), afterStats: owner.stats(),
		terminal: record?.terminalDelivered, workspaceRetained: record && existsSync(record.workspace),
	}));
	expect(outcome).toBeInstanceOf(NativeFixtureOwnershipError);
	expect((outcome as NativeFixtureOwnershipError).cause).toBe(primary);
	expect(record!.firstCause).toBe(primary);
	expect(publishedAt - injectedAt).toBeGreaterThanOrEqual(5000);
	expect(publishedAt - injectedAt).toBeLessThan(5250);
	expect(pendingAtPublication).toBe(true);
	expect(originalDisposed).toBe(true);
	expect(observed!.proof().helperAbsent).toBe(true);
	expect(observed!.proof().closedWrappers.every(Boolean)).toBe(true);
	expect(record!.helperExit).toEqual({ code: 0, signal: null });
	expect(record!.terminalDelivered).toMatchObject({ event: "settled", quiescent: true, drained: true });
	expect(before).toMatchObject({ disposition: "exited-unproved", rawEndBits: 7, transportComplete: true });
	expect(beforeStats).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	expect(existsSync(record!.workspace)).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	expect(record!.disposition).toBe("exited-unproved");
	await assertClosedAdmission(owner);
}, 100000);
