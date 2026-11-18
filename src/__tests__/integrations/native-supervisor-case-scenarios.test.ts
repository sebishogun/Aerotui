/** Filtered child scenarios. Only the independent C outer owner runs these. */
import { expect, test } from "bun:test";
import { constants } from "node:os";
import { existsSync, fstatSync, readFileSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	runNativeCase, NativeFixtureOwnershipError, type NativeCaseContext, type NativeCaseDisposition,
} from "../fixtures/native-supervisor-case";
import { nativeFixtureMonotonicMs as clock } from "../fixtures/native-supervisor-test-clock";
import { requirePreTerminalCaseInjection } from "../fixtures/native-supervisor-case-injection";

interface Request {
	format: 1;
	mode: "cleanup" | "budget";
	reason?: "ordinary" | "null-prototype" | "throwing-toString";
	readerLoss?: "stdout" | "stderr" | "receipts";
	helper: string;
	family: string;
}
const requestPath = join(process.cwd(), "case-owner-request.json");
const request = existsSync(requestPath) ? JSON.parse(readFileSync(requestPath, "utf8")) as Request : null;
if (request && (request.format !== 1 || !["cleanup", "budget"].includes(request.mode)
	|| !["ordinary", "null-prototype", "throwing-toString"].includes(request.reason ?? "ordinary")
	|| !["none", "stdout", "stderr", "receipts"].includes(request.readerLoss ?? "none")
	|| !request.helper.startsWith("/") || !request.family.startsWith("/") || !fstatSync(3).isFIFO())) {
	throw new Error("Invalid fixed outer-owner scenario request");
}

interface Identity { pid: number; start: string }
interface RawState { end: number; premature: number; error: number; closed: number }
const dispositionCodes: Record<NativeCaseDisposition, number> = {
	active: 0, "retained-live": 1, "quiescent-retired": 2, "exited-unproved": 3, lost: 4, unknown: 5,
};
async function until<T>(operation: () => Promise<T | undefined>, deadline: number): Promise<T> {
	for (;;) {
		if (clock() >= deadline) throw new Error("Fixed case scenario observation deadline");
		const result = await operation();
		if (clock() >= deadline) throw new Error("Fixed case scenario observation deadline");
		if (result !== undefined) return result;
		await Bun.sleep(2);
	}
}
async function identityFile(path: string): Promise<Identity | undefined> {
	let wire: string;
	try { wire = await readFile(path, "utf8"); }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
	if (!wire.endsWith("\n")) return;
	const record = JSON.parse(wire) as Identity;
	if (!Number.isInteger(record.pid) || record.pid <= 0 || !/^[1-9]\d*$/.test(record.start)) {
		throw new Error("Malformed fixed family identity");
	}
	return record;
}

for (const mode of ["cleanup", "budget"] as const) {
	test.skipIf(!request || request.mode !== mode)(`case-owner child ${mode}`, async () => {
		if (!request) throw new Error("Missing outer-owner request");
		const token = mode === "cleanup" ? 0 : 1;
		const reason = request.readerLoss ? new Error(`Fixed live ${request.readerLoss} destruction`)
			: request.reason === "null-prototype" ? Object.freeze(Object.create(null))
			: request.reason === "throwing-toString" ? Object.freeze({
				toString() { throw new Error("Fixed live-family diagnostic conversion failure"); },
			}) : Object.freeze({ kind: "fixed live native case consumer failure", token });
		const raw: RawState = { end: 0, premature: 0, error: 0, closed: 0 };
		let context: NativeCaseContext | undefined;
		let outerStarted = 0, injectedAt = 0, cleanupAtInjection = false, armed = false;
		let wireBytes = 0, records = 0, handshakeFailure: unknown;
		const emit = (line: string) => {
			if (handshakeFailure) return;
			const bytes = Buffer.byteLength(line);
			if (!/^[\x20-\x7e]*\n$/.test(line) || bytes > 1024 || bytes > 4096 - wireBytes || records >= 6) {
				handshakeFailure = new Error("Fixed case handshake bound exceeded"); return;
			}
			try {
				if (writeSync(3, line) !== bytes) throw new Error("Short fixed case handshake write");
				wireBytes += bytes; records++;
			} catch (error) { handshakeFailure = error; }
		};
		const observe = (prepared: NativeCaseContext) => {
			context = prepared;
			for (const [stream, bit] of [[prepared.channels.stdout, 1], [prepared.channels.stderr, 2],
				[prepared.channels.receipts, 4]] as const) {
				stream.once("end", () => { if (!(raw.premature & bit)) raw.end |= bit; });
				stream.once("error", () => { raw.error |= bit; });
				stream.once("close", () => { raw.closed |= bit; if (!(raw.end & bit)) raw.premature |= bit; });
			}
		};
		let childClosed = false;
		const arm = async () => {
			if (armed) return;
			if (!context) throw new Error("No prepared case before family arm");
			const intermediate = await until(() => identityFile(join(context!.workspace, "intermediate.identity")), outerStarted + 2500);
			const worker = await until(() => identityFile(join(context!.workspace, "worker.identity")), outerStarted + 2500);
			emit(`ARMED ${token} ${intermediate.pid} ${intermediate.start} ${worker.pid} ${worker.start} ${outerStarted}\n`);
			armed = true;
		};
		let caught: unknown;
		try {
			await runNativeCase({
				executable: request.helper, exec: request.family, mode: "nested-subreaper-anchored", timeout: 86400000,
				onPrepared: async prepared => {
					observe(prepared);
					prepared.child.once("close", () => { childClosed = true; });
					const path = Buffer.from(prepared.workspace).toString("hex");
					if (Buffer.byteLength(prepared.workspace) > 384) throw new Error("Fixed scenario path too long");
					emit(`PREPARED ${token} ${prepared.helperPid} ${prepared.helperStart} ${clock()} ${path}\n`);
					const record = await until(async () => {
						try {
							const wire = await readFile(join(prepared.workspace, "outer-family-deadline"), "utf8");
							return wire.endsWith("\n") ? wire : undefined;
						}
						catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
					}, clock() + 1500);
					if (!/^[1-9]\d* [1-9]\d*\n$/.test(record) || record.indexOf("\n") !== record.length - 1) {
						throw new Error("Malformed outer deadline acknowledgement");
					}
					const [entry, deadline] = record.trim().split(" ").map(Number);
					if (!Number.isSafeInteger(entry) || deadline !== entry + 8000 || clock() >= deadline) {
						throw new Error("Invalid outer deadline acknowledgement");
					}
					outerStarted = entry;
				},
				onReceipt: async receipt => {
					if (receipt.event === "started") await arm();
					if ((mode === "budget" && receipt.event === "started")
						|| (mode === "cleanup" && receipt.event === "cleanup-failed")) {
						if (!armed) throw new Error("Consumer error before fixed family-ready barrier");
						const delivery = context!;
						if (mode === "budget") requirePreTerminalCaseInjection(delivery);
						cleanupAtInjection = delivery.terminalDelivered?.event === "cleanup-failed";
						injectedAt = clock();
						emit(`INJECTED ${token} ${injectedAt}\n`);
						if (request.readerLoss) {
							const bit = request.readerLoss === "stdout" ? 1 : request.readerLoss === "stderr" ? 2 : 4;
							if (raw.end & bit) throw new Error("Live reader-loss barrier already observed EOF");
							// Independent intent fact; Bun's later synthetic end is not EOF.
							raw.premature |= bit;
							if (!(reason instanceof Error)) throw new Error("Reader-loss injection requires its fixed Error");
							context!.channels[request.readerLoss].destroy(reason);
						}
						throw reason;
					}
				},
			}, async () => ({ executable: request.helper, fixture: request.family }));
		} catch (error) { caught = error; }
		if (!context || !injectedAt) throw new Error("Missing prepared/injected fixed case observation", { cause: caught });
		const owned = caught instanceof NativeFixtureOwnershipError ? caught : undefined;
		const record = owned?.record;
		const directSame = caught === reason, causeSame = owned?.cause === reason;
		emit(`FAILED ${token} ${clock()} ${Number(directSame)} ${Number(causeSame)} ${Number(cleanupAtInjection)}\n`);
		const disposition = () => dispositionCodes[record?.disposition ?? "unknown"];
		const beforeRetirement = record?.snapshot();
		if (mode === "budget") {
			emit(`RETAINED ${token} ${clock()} ${disposition()} ${Number(context.child.exitCode !== null || context.child.signalCode !== null)} ${Number(childClosed)} ${raw.end} ${raw.premature} ${raw.error}\n`);
		}
		const beforeRetirementStats = record?.ownerStats;
		let forbiddenProviders = 0;
		const refusesNewCase = async () => {
			try {
				await runNativeCase({}, async () => { forbiddenProviders++; throw new Error("Forbidden fixture preparation"); });
				return false;
			} catch (error) { return (error as { kind?: string }).kind === "admission"; }
		};
		const admissionClosedBefore = await refusesNewCase();
		let recordRetirementObserved = false;
		if (record?.retired) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([record.retired, new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Fixed retained-record retirement deadline")),
						Math.max(1, outerStarted + 7000 - clock()));
				})]);
				recordRetirementObserved = true;
			} finally { if (timer) clearTimeout(timer); }
		}
		await until(async () => childClosed && raw.closed === 7 ? true : undefined, outerStarted + 7000);
		const workspacePresent = existsSync(context.workspace);
		const signal = context.child.signalCode ? constants.signals[context.child.signalCode] : 0;
		emit(`RETIRED ${token} ${clock()} ${disposition()} ${context.child.exitCode ?? 0} ${signal} ${Number(childClosed)} ${raw.end} ${raw.premature} ${raw.error} ${Number(workspacePresent)} ${Number(causeSame)}\n`);
		expect(handshakeFailure).toBeUndefined();
		expect(caught).toBeInstanceOf(NativeFixtureOwnershipError);
		expect(record?.retired).toBeInstanceOf(Promise);
		expect(recordRetirementObserved).toBe(true);
		expect(directSame).toBe(false);
		expect(causeSame).toBe(true);
		expect(record?.firstCause).toBe(reason);
		expect(record?.firstErrorAt).not.toBeNull();
		expect(record?.workspace).toBe(context.workspace);
		expect(record?.child).toBe(context.child);
		expect(record?.channels).toBe(context.channels);
		expect(record?.helperPid).toBe(context.helperPid);
		expect(record?.helperStart).toBe(context.helperStart);
		expect(record?.terminalDelivered).toMatchObject({ event: "cleanup-failed", quiescent: false });
		expect(context.child.exitCode).toBe(0);
		expect(context.child.signalCode).toBeNull();
		const lostBit = request.readerLoss === "stdout" ? 1 : request.readerLoss === "stderr" ? 2
			: request.readerLoss === "receipts" ? 4 : 0;
		expect(raw).toEqual({ end: 7 ^ lostBit, premature: lostBit, error: lostBit, closed: 7 });
		expect(workspacePresent).toBe(true);
		expect(disposition()).toBe(3); // Exited-unproved, never retroactive quiescence.
		expect(beforeRetirement?.disposition).toBe(mode === "budget" ? "retained-live" : "exited-unproved");
		expect(record?.snapshot()).toEqual({
			disposition: "exited-unproved", helperExit: { code: 0, signal: null }, helperClosed: true,
			transportComplete: lostBit === 0, rawEndBits: raw.end, rawPrematureBits: raw.premature, rawErrorBits: raw.error,
		});
		expect(beforeRetirementStats).toEqual({ activeReservations: 1, admissionClosed: true, retainedRecords: 1 });
		expect(record?.ownerStats).toEqual(beforeRetirementStats);
		expect(admissionClosedBefore).toBe(true);
		expect(await refusesNewCase()).toBe(true);
		expect(forbiddenProviders).toBe(0);
	}, 8500);
}
