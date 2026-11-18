import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareSupervisor, prepareSupervisorFixture } from "../../../scripts/native-supervisor";
import * as channelModule from "../../integrations/native-supervisor-channels";
import { createNativeCaseOwner, NativeFixtureOwnershipError } from "../fixtures/native-supervisor-case";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
let prepared: Promise<{ executable: string; fixture: string }> | undefined;
function artifacts() {
	return prepared ??= (async () => ({
		executable: (await prepareSupervisor("bun-linux-x64")).executable,
		fixture: await prepareSupervisorFixture("bun-linux-x64"),
	}))();
}

async function bounded<T>(pending: Promise<T>, milliseconds: number, reason: Error): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(reason), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}

const releaseCases = [
	{ readerError: true, beforeRealRelease: false, label: "cannot mask an existing reader error" },
	{ readerError: false, beforeRealRelease: false, label: "has its own finite deadline" },
	{ readerError: false, beforeRealRelease: true, label: "cannot fabricate EOF through retained duplicate endpoints" },
];
for (const { readerError, beforeRealRelease, label } of releaseCases) {
	linux(`held child-end release ${label}`, async () => {
		await artifacts();
		const owner = createNativeCaseOwner();
		const primary = new Error("fixed reader error during held child-end release");
		const gate = Promise.withResolvers<void>(), entered = Promise.withResolvers<number>();
		const before = new Set(await readdir(tmpdir()));
		const createChannels = channelModule.createSupervisorChannels;
		let wrappersClosed = Promise.resolve();
		let wrappers: { closed: boolean }[] = [];
		let failSafe: ReturnType<typeof setTimeout> | undefined;
		let injectedAt = 0, gateOpened = false, observerCalls = 0;
		let admissionClosedAtInjection = false, settledWhileHeld = false;
		const spy = spyOn(channelModule, "createSupervisorChannels").mockImplementation(async (...args) => {
			const lease = await createChannels(...args);
			wrappers = [lease.input, lease.stdout, lease.stderr, lease.control, lease.receipts,
				lease.childInput, lease.childStdout, lease.childStderr, lease.childControl, lease.childReceipts];
			wrappersClosed = Promise.all(wrappers.map(pipe => pipe.closed ? Promise.resolve()
				: new Promise<void>(resolve => {
					// The actual lease sockets, before case handoff/exposure.
					(pipe as typeof lease.stdout).once("close", () => resolve());
				}))).then(() => {});
			void wrappersClosed.catch(() => {});
			const release = lease.releaseChildEnds.bind(lease);
			lease.releaseChildEnds = async () => {
				if (!beforeRealRelease) await release();
				injectedAt = performance.now();
				// Independent test-owned failsafe, unrelated to request settlement.
				failSafe = setTimeout(() => { gateOpened = true; gate.resolve(); }, 11000);
				if (readerError) lease.stdout.emit("error", primary);
				admissionClosedAtInjection = owner.stats().admissionClosed;
				entered.resolve(injectedAt);
				await gate.promise;
				if (beforeRealRelease) await release();
			};
			return lease;
		});
		const request = owner.run({ timeout: 1000, onPrepared() { observerCalls++; } }, artifacts).then(
			value => ({ ok: true as const, value, at: performance.now() }),
			error => ({ ok: false as const, error: error as unknown, at: performance.now() }),
		);
		let outcome: Awaited<typeof request> | undefined;
		const guard = new Error("held release request did not settle before gate release");
		try {
			await bounded(Promise.race([entered.promise, request.then(() => {
				throw new Error("Request settled before the release control was entered");
			})]), 5000, new Error("Missing real child-end release injection"));
			try {
				outcome = await bounded(request, beforeRealRelease ? 10500 : 5250, guard);
				settledWhileHeld = !gateOpened;
			} catch (error) { if (error !== guard) throw error; }
		} finally {
			gateOpened = true;
			gate.resolve();
			try {
				outcome = await bounded(request, 6000, new Error("Request did not retire after test gate release"));
				await bounded(wrappersClosed, 3000, new Error("Real lease wrappers did not close"));
				if (!outcome.ok && outcome.error instanceof NativeFixtureOwnershipError) {
					await bounded(outcome.error.record.retired, 3000, new Error("Returned record did not retire"));
				}
			} finally {
				if (failSafe) clearTimeout(failSafe);
				spy.mockRestore();
			}
		}
		const workspaces = (await readdir(tmpdir()))
			.filter(name => !before.has(name) && name.startsWith("aerotui-native-supervisor-"));
		console.log(JSON.stringify({ childEndReleaseFailure: {
			readerError, beforeRealRelease, settledWhileHeld, elapsedMs: outcome!.at - injectedAt, observerCalls,
			admissionClosedAtInjection, closedWrappers: wrappers.map(pipe => pipe.closed),
			stats: owner.stats(), workspaceCount: workspaces.length,
			typed: !outcome!.ok && outcome!.error instanceof NativeFixtureOwnershipError,
			directPrimary: !outcome!.ok && outcome!.error === primary,
			causePrimary: !outcome!.ok && outcome!.error instanceof Error && outcome!.error.cause === primary,
			message: !outcome!.ok && outcome!.error instanceof Error ? outcome!.error.message : null,
		} }));
		// Assertions cannot abandon a held gate, native helper or socket above.
		expect(settledWhileHeld).toBe(true);
		expect(outcome!.at - injectedAt).toBeLessThan(beforeRealRelease ? 10250 : 5250);
		expect(observerCalls).toBe(0);
		expect(wrappers).toHaveLength(10);
		expect(wrappers.every(pipe => pipe.closed)).toBe(true);
		expect(workspaces).toHaveLength(1);
		const workspace = join(tmpdir(), workspaces[0]!);
		expect(existsSync(workspace)).toBe(true);
		expect(existsSync(join(workspace, "executed"))).toBe(false);
		expect(outcome!.ok).toBe(false);
		if (outcome!.ok) throw new Error("Held child-end release returned successful output");
		const error = outcome!.error;
		if (beforeRealRelease) {
			expect(outcome!.at - injectedAt).toBeGreaterThanOrEqual(9900);
			expect(error).toBeInstanceOf(NativeFixtureOwnershipError);
			if (!(error instanceof NativeFixtureOwnershipError)) throw new Error("Missing retained duplicate-endpoint record");
			expect(error.cause).toBe(error.record.firstCause);
			expect(error.cause).toBeInstanceOf(Error);
			expect((error.cause as Error).message).toBe("Native fixture child-end release deadline exceeded");
			expect(outcome!.at - error.record.firstErrorAt!).toBeLessThan(5250);
			expect(error.record.snapshot()).toMatchObject({
				disposition: "exited-unproved", helperExit: { code: 0, signal: null }, helperClosed: true,
				rawEndBits: 0, rawPrematureBits: 7, rawErrorBits: 0, transportComplete: false,
			});
			expect(existsSync(`/proc/${error.record.helperPid}`)).toBe(false);
			expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
		} else if (readerError) {
			expect(admissionClosedAtInjection).toBe(true);
			expect(error).toBeInstanceOf(NativeFixtureOwnershipError);
			if (!(error instanceof NativeFixtureOwnershipError)) throw new Error("Missing retained reader-error record");
			expect(error.cause).toBe(primary);
			expect(error.record.firstCause).toBe(primary);
			expect(error.record.snapshot()).toMatchObject({
				disposition: "exited-unproved", helperExit: { code: 0, signal: null }, helperClosed: true,
				rawEndBits: 7, rawPrematureBits: 0, rawErrorBits: 1, transportComplete: false,
			});
			expect(existsSync(`/proc/${error.record.helperPid}`)).toBe(false);
			expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
		} else {
			expect(outcome!.at - injectedAt).toBeGreaterThanOrEqual(4900);
			expect(error).toBeInstanceOf(Error);
			expect((error as Error).message).toBe("Native fixture child-end release deadline exceeded");
			expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
		}
		let providerCalls = 0;
		await expect(owner.run({}, async () => { providerCalls++; return artifacts(); })).rejects.toMatchObject({ kind: "admission" });
		expect(providerCalls).toBe(0);
	}, 100000);
}
