import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { prepareSupervisor, prepareSupervisorFixture } from "../../../scripts/native-supervisor";
import { SupervisorProtocolError } from "../../integrations/native-supervisor-protocol";
import {
	createNativeCaseOwner, NativeFixtureOwnershipError,
	type NativeCaseContext, type NativeCaseOptions, type NativeCaseRecord,
} from "../fixtures/native-supervisor-case";

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
const sharedSource = new URL("../fixtures/native-supervisor-case.ts", import.meta.url);
async function sourceHash() {
	return createHash("sha256").update(await readFile(sharedSource)).digest("hex");
}
let initialSourceHash: string | undefined;
let prepared: Promise<{ executable: string; fixture: string }> | undefined;

async function artifacts() {
	return prepared ??= (async () => {
		console.log(JSON.stringify({ retirementEdgesArtifacts: "preparing" }));
		try {
			const helper = await prepareSupervisor("bun-linux-x64");
			const fixture = await prepareSupervisorFixture("bun-linux-x64");
			console.log(JSON.stringify({ retirementEdgesArtifacts: "ready", helper, fixture }));
			return { executable: helper.executable, fixture };
		} catch (error) {
			console.log(JSON.stringify({ retirementEdgesArtifacts: "failed",
				error: String(error), stack: error instanceof Error ? error.stack : null }));
			throw error;
		}
	})();
}

async function boundedRetirement(pending: Promise<void>, workspace: string): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			pending,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(
					`Unretired native case; retained without intervention: ${workspace}`,
				)), 3000);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

async function failedCase(
	label: string,
	options: NativeCaseOptions,
	provider: () => Promise<{ executable: string; fixture: string }>,
	expectedCause?: Error,
) {
	initialSourceHash ??= await sourceHash();
	const owner = createNativeCaseOwner();
	let observed: NativeCaseContext | undefined;
	let observedClose: Promise<void> | undefined;
	const trackedOptions = { ...options, onPrepared: options.onPrepared ? (context: NativeCaseContext) => {
		observed = context;
		observedClose = new Promise<void>(resolve => context.child.once("close", () => resolve()));
		return options.onPrepared!(context);
	} : undefined };
	// Install the rejection observer as soon as the request is created.
	const outcome = await owner.run(trackedOptions, provider).then(
		value => ({ ok: true as const, value }),
		error => ({ ok: false as const, error: error as unknown }),
	);
	if (outcome.ok || !(outcome.error instanceof NativeFixtureOwnershipError)) {
		let closeFailure: unknown;
		if (observed && observedClose) {
			try { await boundedRetirement(observedClose, observed.workspace); }
			catch (error) { closeFailure = error; }
		}
		console.log(JSON.stringify({ retirementEdge: label, missingOwnershipRecord: true, stats: owner.stats(),
			outcomeOk: outcome.ok,
			directError: outcome.ok ? null : String(outcome.error),
			directStack: !outcome.ok && outcome.error instanceof Error ? outcome.error.stack : null,
			successProof: outcome.ok ? outcome.value.proof : null,
			observerCalled: observed !== undefined,
			observed: observed ? { pid: observed.helperPid, start: observed.helperStart,
				workspace: observed.workspace, exitCode: observed.child.exitCode,
				signalCode: observed.child.signalCode,
				helperAbsent: !existsSync(`/proc/${observed.helperPid}`),
				closeFailure: closeFailure === undefined ? null : String(closeFailure) } : null }));
		if (closeFailure !== undefined) throw closeFailure;
		throw new Error(`Expected typed ownership failure for ${label}; no record available for retirement`);
	}
	const failure = outcome.error;
	const record = failure.record;
	let retirementFailure: unknown;
	try { await boundedRetirement(record.retired, record.workspace); } catch (error) { retirementFailure = error; }
	const helperAbsent = record.helperPid !== undefined && !existsSync(`/proc/${record.helperPid}`);
	console.log(JSON.stringify({
		retirementEdge: label, workspace: record.workspace, helperPid: record.helperPid,
		helperStart: record.helperStart, firstCause: String(record.firstCause),
		firstCauseIdentity: expectedCause ? record.firstCause === expectedCause : null,
		errorCauseIdentity: expectedCause ? failure.cause === expectedCause : null,
		snapshot: record.snapshot(), stats: owner.stats(), helperAbsent,
		parentResourcesRetired: retirementFailure === undefined,
		retirementFailure: retirementFailure === undefined ? null : String(retirementFailure),
		sharedSourceSha256: initialSourceHash,
	}));
	if (retirementFailure !== undefined) throw retirementFailure;
	// No assertion can abandon a still-unretired helper above this point.
	expect(failure.kind).toBe("ownership");
	expect(helperAbsent).toBe(true);
	expect(record.helperClosed).toBe(true);
	expect(record.disposition).not.toBe("active");
	expect(record.disposition).not.toBe("retained-live");
	expect(record.disposition).not.toBe("quiescent-retired");
	expect(existsSync(record.workspace)).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	expect(record.ownerStats).toEqual(owner.stats());
	let providerCalls = 0;
	const admission = await owner.run({}, async () => {
		providerCalls++;
		throw new Error("Closed admission must not prepare another request");
	}).then(() => null, error => error);
	expect(admission).toMatchObject({ kind: "admission" });
	expect(providerCalls).toBe(0);
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	return { failure, record };
}

afterAll(async () => {
	if (initialSourceHash !== undefined) console.log(JSON.stringify({
		retirementEdgesSource: { before: initialSourceHash, after: await sourceHash() },
	}));
});

linux("exit zero without native receipts retains a lost case after parent retirement", async () => {
	// Explicit Linux host-test dependency: GNU true ignores helper arguments,
	// produces no receipts, forks no family, and exits zero.
	await access("/usr/bin/true", constants.X_OK);
	const { record } = await failedCase("exit-zero-no-receipts", {}, async () => ({
		executable: "/usr/bin/true", fixture: "/usr/bin/true",
	}));
	expect(record.helperExit).toEqual({ code: 0, signal: null });
	expect(record.terminalDelivered).toBeUndefined();
	expect(record.disposition).toBe("lost");
	expect(record.snapshot().rawEndBits).toBe(7);
}, 100000);

linux("destroyed pre-START stdout never becomes raw EOF during parent retirement", async () => {
	const { record } = await failedCase("stdout-premature-close", {
		mode: "echo",
		onPrepared(context) {
			const stdout = context.channels.stdout;
			let sequence = 0;
			const trace = (event: string, error?: unknown) => console.log(JSON.stringify({
				retirementEdgeReader: "stdout-premature-close", sequence: sequence++, event,
				pid: context.helperPid, start: context.helperStart, workspace: context.workspace,
				readableEnded: stdout.readableEnded, destroyed: stdout.destroyed, closed: stdout.closed,
				error: error === undefined ? null : String(error),
			}));
			stdout.on("end", () => trace("end"));
			stdout.on("close", () => trace("close"));
			stdout.on("error", error => trace("error", error));
			trace("before-destroy");
			stdout.destroy();
			trace("after-destroy");
		},
	}, artifacts);
	expect(record.raw.stdout.prematureClose).toBe(true);
	expect(record.raw.stdout.ended).toBe(false);
	expect(record.snapshot().rawPrematureBits & 1).toBe(1);
	expect(record.snapshot().rawEndBits & 1).toBe(0);
	expect(record.snapshot().transportComplete).toBe(false);
}, 100000);

linux("owned stdout error remains primary even after all actual EOFs arrive", async () => {
	const reason = new Error("qualification owned stdout reader failure");
	const { failure, record } = await failedCase("stdout-error-with-service", {
		mode: "echo",
		onPrepared(context) { context.channels.stdout.emit("error", reason); },
	}, artifacts, reason);
	expect(failure.cause).toBe(reason);
	expect(record.firstCause).toBe(reason);
	expect(record.raw.stdout.error).toBe(reason);
	expect(record.snapshot().rawErrorBits).toBe(1);
	expect(record.snapshot().rawEndBits).toBe(7);
	expect(record.snapshot().rawPrematureBits).toBe(0);
	expect(record.raw.stdout.ended).toBe(true);
	expect(record.snapshot().transportComplete).toBe(false);
}, 100000);

for (const [reader, bit] of [["stderr", 2], ["receipts", 4]] as const) {
	linux(`destroyed pre-START ${reader} cannot become EOF after retirement`, async () => {
		const { record } = await failedCase(`${reader}-premature-close`, {
			onPrepared(context) { context.channels[reader].destroy(); },
		}, artifacts);
		expect(record.raw[reader]).toMatchObject({ ended: false, prematureClose: true, closed: true });
		expect(record.snapshot().rawPrematureBits).toBe(bit);
		expect(record.snapshot().rawEndBits).toBe(7 ^ bit);
		expect(record.snapshot().transportComplete).toBe(false);
	}, 100000);
}

linux("malformed receipt after START preserves protocol failure while raw readers drain", async () => {
	let injected = false;
	const { record, failure } = await failedCase("malformed-receipt-after-start", {
		onReceipt(receipt, context) {
			if (receipt.event === "started") {
				injected = true;
				// Component fault injection, not a receipt emitted by the native helper.
				context.channels.receipts.emit("data", Buffer.from("not-json\n"));
			}
		},
	}, artifacts);
	expect(injected).toBe(true);
	expect(failure.cause).toBeInstanceOf(SupervisorProtocolError);
	expect(failure.cause).toBe(record.firstCause);
	expect(record.disposition).toBe("lost");
	expect(record.snapshot()).toMatchObject({
		helperExit: { code: 0, signal: null }, helperClosed: true,
		rawEndBits: 7, rawPrematureBits: 0, rawErrorBits: 0, transportComplete: true,
	});
}, 100000);
