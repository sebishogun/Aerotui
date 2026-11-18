import { expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { prepareSupervisor, prepareSupervisorFixture } from "../../../scripts/native-supervisor";
import type { SupervisorReceipt, TerminalReceipt } from "../../integrations/native-supervisor-protocol";
import type { NativeCaseContext } from "../fixtures/native-supervisor-case";

const runnerPath = new URL("../fixtures/native-supervisor-case.ts", import.meta.url);
const runner = existsSync(runnerPath) ? await import("../fixtures/native-supervisor-case") : null;

test("native case runner is shared without registering the native test suite", () => {
	expect(runner, "missing shared test-only native case runner").not.toBeNull();
	expect(runner?.runNativeCase).toBeFunction();
});

test("shared native case runner preserves artifact preparation failure before allocating a case", async () => {
	expect(runner, "missing shared test-only native case runner").not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	const reason = Object.freeze({ kind: "fixed artifact preparation refusal" });
	await expect(runner.runNativeCase({}, async () => { throw reason; })).rejects.toBe(reason);
});

const linux = test.skipIf(process.platform !== "linux" || process.arch !== "x64");
async function artifacts() {
	const helper = await prepareSupervisor("bun-linux-x64");
	return { executable: helper.executable, fixture: await prepareSupervisorFixture("bun-linux-x64") };
}
interface PreparedCase {
	readonly workspace: string;
	readonly helperPid: number;
	readonly helperStart: string;
}

linux("case observer sees the recorded helper before fixture execution", async () => {
	expect(runner, "missing shared test-only native case runner").not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	let called = false;
	const options = {
		mode: "echo",
		onPrepared: async (context: PreparedCase) => {
			await expect(access(join(context.workspace, "executed"))).rejects.toMatchObject({ code: "ENOENT" });
			const stat = await readFile(`/proc/${context.helperPid}/stat`, "utf8");
			expect(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]).toBe(context.helperStart);
			called = true;
		},
	};
	const result = await runner.createNativeCaseOwner().run(options, artifacts);
	expect(called, "missing pre-START case observation").toBe(true);
	expect(result.terminal).toMatchObject({ event: "settled", reason: "exit", exitCode: 0, reaped: 1 });
}, 100000);

linux("pre-START case observer rejection preserves its exact reason", async () => {
	expect(runner, "missing shared test-only native case runner").not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	const reason = Object.freeze({ kind: "fixed pre-START observer failure" });
	const owner = runner.createNativeCaseOwner();
	let workspace = "";
	const options = { mode: "echo", onPrepared: async (context: NativeCaseContext) => {
		workspace = context.workspace;
		throw reason;
	} };
	await expect(owner.run(options, artifacts)).rejects.toBe(reason);
	expect(existsSync(workspace)).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
}, 100000);

for (const kind of ["null-prototype", "throwing-toString", "throwing-console"] as const) {
	linux(`diagnostic ${kind} cannot replace a pre-START failure or bypass retirement`, async () => {
		if (!runner) throw new Error("Missing shared native case runner");
		const reason = kind === "null-prototype" ? Object.freeze(Object.create(null))
			: Object.freeze({ kind, toString() {
				if (kind === "throwing-toString") throw new Error("fixed diagnostic conversion failure");
				return kind === "throwing-console" ? "雪".repeat(4096) : kind;
			} });
		const owner = runner.createNativeCaseOwner();
		const closed = Promise.withResolvers<void>();
		const ended = [false, false, false];
		let workspace = "";
		let diagnosticBytes = 0;
		const diagnostic = kind === "throwing-console" ? spyOn(console, "error").mockImplementation((text: unknown) => {
			diagnosticBytes = Buffer.byteLength(String(text)) + 1;
			throw new Error("fixed console diagnostic failure");
		}) : undefined;
		let caught: unknown;
		try {
			caught = await owner.run({ onPrepared(context) {
				workspace = context.workspace;
				context.child.once("close", () => closed.resolve());
				for (const [index, source] of [context.channels.stdout, context.channels.stderr, context.channels.receipts].entries()) {
					source.once("end", () => { ended[index] = true; });
				}
				throw reason;
			} }, artifacts).catch(error => error);
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([closed.promise, new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Diagnostic control helper did not retire")), 5000);
				})]);
			} finally { if (timer) clearTimeout(timer); }
		} finally { diagnostic?.mockRestore(); }
		expect(caught).toBe(reason);
		expect(ended).toEqual([true, true, true]);
		expect(existsSync(workspace)).toBe(true);
		expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
		if (kind === "throwing-console") {
			expect(diagnosticBytes).toBeGreaterThan(0);
			expect(diagnosticBytes).toBeLessThanOrEqual(2048);
		}
	}, 100000);
}

linux("irreversible raw reader error retains its reservation after helper and parent resources retire", async () => {
	expect(runner).not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	const owner = runner.createNativeCaseOwner();
	const reason = new Error("fixed raw reader error");
	let workspace = "";
	const failure = await owner.run({
		onPrepared(context) {
			workspace = context.workspace;
			context.channels.stdout.emit("error", reason);
			expect(owner.stats().admissionClosed).toBe(true);
		},
	}, artifacts).catch(error => error);
	expect(failure).toBeInstanceOf(runner.NativeFixtureOwnershipError);
	expect(failure.cause).toBe(reason);
	expect(failure.record.firstCause).toBe(reason);
	await failure.record.retired;
	expect(failure.record.snapshot()).toMatchObject({
		disposition: "exited-unproved", helperExit: { code: 0, signal: null }, helperClosed: true,
		rawEndBits: 7, rawPrematureBits: 0, rawErrorBits: 1, transportComplete: false,
	});
	expect(existsSync(workspace)).toBe(true);
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	expect(failure.record.ownerStats).toEqual(owner.stats());
	let providers = 0;
	await expect(owner.run({}, async () => { providers++; return artifacts(); })).rejects.toMatchObject({ kind: "admission" });
	expect(providers).toBe(0);
}, 100000);

linux("admitted preparation remains owned when another case closes admission", async () => {
	expect(runner).not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	const owner = runner.createNativeCaseOwner();
	const held = Promise.withResolvers<Awaited<ReturnType<typeof artifacts>>>();
	const reason = Object.freeze({ kind: "fixed overlapping observer failure" });
	const preparation = owner.run({}, () => held.promise);
	void preparation.catch(() => {});
	try {
		await expect(owner.run({ onPrepared() { throw reason; } }, artifacts)).rejects.toBe(reason);
		expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 0 });
		held.resolve(await artifacts());
		const result = await preparation;
		expect(result.terminal).toMatchObject({ event: "settled", reason: "exit", exitCode: 0 });
		expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: true, retainedRecords: 0 });
	} finally {
		held.reject(reason);
		await preparation.catch(() => {});
	}
}, 100000);

for (const asynchronous of [false, true]) {
	linux(`${asynchronous ? "async" : "sync"} receipt consumer observer rejection remains the case failure`, async () => {
		expect(runner, "missing shared test-only native case runner").not.toBeNull();
		if (!runner) throw new Error("Missing shared native case runner");
		const reason = Object.freeze({ kind: "fixed receipt consumer failure", asynchronous });
		const options = {
			mode: "echo",
			onReceipt: (receipt: SupervisorReceipt) => {
				if (receipt.event !== "started") return;
				if (asynchronous) return Promise.reject(reason);
				throw reason;
			},
		};
		await expect(runner.createNativeCaseOwner().run(options, artifacts)).rejects.toBe(reason);
	}, 100000);
}

linux("raw terminal delivery advances while a receipt consumer is delayed", async () => {
	expect(runner, "missing shared test-only native case runner").not.toBeNull();
	if (!runner) throw new Error("Missing shared native case runner");
	const rawEnded = Promise.withResolvers<void>();
	let observed: TerminalReceipt | undefined;
	await runner.createNativeCaseOwner().run({
		mode: "echo",
		onPrepared: context => { context.channels.receipts.once("end", () => rawEnded.resolve()); },
		onReceipt: async (receipt, context) => {
			if (receipt.event !== "started") return;
			await rawEnded.promise;
			observed = (context as NativeCaseContext & { readonly terminalDelivered?: TerminalReceipt }).terminalDelivered;
		},
	}, artifacts);
	expect(observed, "missing synchronous decoded terminal state").toMatchObject({ event: "settled", reason: "exit" });
}, 100000);

linux("reader destroy provenance distinguishes natural EOF from explicit destruction", async () => {
	if (!runner) throw new Error("Missing shared native case runner");
	for (const explicitDestroy of [false, true]) {
		const owner = runner.createNativeCaseOwner();
		const events: { event: string; ended: boolean; destroyed: boolean }[] = [];
		let admissionClosedAtDestroy: boolean | undefined;
		const outcome = await owner.run({ onPrepared(context) {
			const source = context.channels.stdout;
			const trace = (event: string) => events.push({
				event, ended: source.readableEnded, destroyed: source.destroyed,
			});
			const destroy = source.destroy;
			source.destroy = function(error?: Error) {
				trace("destroy");
				return destroy.call(this, error);
			};
			source.once("end", () => trace("end"));
			source.once("close", () => trace("close"));
			if (explicitDestroy) {
				source.destroy();
				admissionClosedAtDestroy = owner.stats().admissionClosed;
			}
		} }, artifacts).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
		if (!outcome.ok && outcome.error instanceof runner.NativeFixtureOwnershipError) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([outcome.error.record.retired, new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Reader provenance control did not retire")), 5000);
				})]);
			} finally { if (timer) clearTimeout(timer); }
		}
		console.log(JSON.stringify({ readerDestroyProvenance: { explicitDestroy, events, ok: outcome.ok } }));
		if (explicitDestroy) {
			expect(admissionClosedAtDestroy).toBe(true);
			expect(outcome.ok).toBe(false);
			if (outcome.ok) throw new Error("Destroyed reader was accepted as successful EOF");
			expect(outcome.error).toBeInstanceOf(runner.NativeFixtureOwnershipError);
			expect(outcome.error.record.raw.stdout).toMatchObject({ ended: false, prematureClose: true });
			expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
			expect(events[0]).toEqual({ event: "destroy", ended: false, destroyed: false });
		} else {
			expect(outcome.ok).toBe(true);
			if (!outcome.ok) throw outcome.error;
			expect(outcome.value.stdout).toBe("fixture\n");
			expect(owner.stats()).toEqual({ activeReservations: 0, admissionClosed: false, retainedRecords: 0 });
			const firstDestroy = events.findIndex(event => event.event === "destroy");
			if (firstDestroy !== -1) expect(events[firstDestroy].ended).toBe(true);
			expect(events.find(event => event.event === "end")?.ended).toBe(true);
		}
	}
}, 100000);

linux("lease completion after the budget cannot beat a delayed timeout callback to release credit", async () => {
	if (!runner) throw new Error("Missing shared native case runner");
	const owner = runner.createNativeCaseOwner();
	const primary = Object.freeze({ kind: "fixed lease completion at expired budget" });
	let injectedAt = 0, disposedAt = 0;
	const outcome = await owner.run({ onPrepared(context) {
		const dispose = context.channels.dispose.bind(context.channels);
		context.channels.dispose = async () => {
			await dispose();
			await new Promise<void>(resolve => setTimeout(resolve,
				Math.max(0, Math.ceil(injectedAt + 4975 - performance.now()))));
			// Only the final <=35ms intentionally blocks this finite test's loop:
			// complete disposal in a microtask after the deadline, before its timer.
			while (performance.now() < injectedAt + 5010) {}
			disposedAt = performance.now();
		};
		injectedAt = performance.now();
		throw primary;
	} }, artifacts).then(() => null, error => error);
	console.log(JSON.stringify({ leaseDeadlineOrdering: {
		disposalMs: disposedAt - injectedAt,
		typed: outcome instanceof runner.NativeFixtureOwnershipError,
		directSame: outcome === primary, causeSame: outcome instanceof Error && outcome.cause === primary,
		stats: owner.stats(),
	} }));
	expect(disposedAt - injectedAt).toBeGreaterThanOrEqual(5000);
	expect(outcome).toBeInstanceOf(runner.NativeFixtureOwnershipError);
	expect(outcome.cause).toBe(primary);
	await outcome.record.retired;
	expect(outcome.record.snapshot()).toMatchObject({
		disposition: "exited-unproved", helperExit: { code: 0, signal: null }, helperClosed: true,
		rawEndBits: 7, transportComplete: true,
	});
	expect(owner.stats()).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
	expect(existsSync(outcome.record.workspace)).toBe(true);
}, 100000);
