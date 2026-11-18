import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import type { Stats } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { supervisorCallerReadyOnlyRecipe, validateSupervisorElf } from "../../../scripts/native-supervisor";
import { SupervisorProtocolError, SupervisorReceiptDecoder, type SupervisorReceipt } from "../../integrations/native-supervisor-protocol";
import { SupervisorOutputCapture } from "../../integrations/native-supervisor-output";
import { createNativeCaseOwner, NativeFixtureOwnershipError, type NativeCaseContext } from "../fixtures/native-supervisor-case";
import { requirePreTerminalCaseInjection } from "../fixtures/native-supervisor-case-injection";

const root = resolve(import.meta.dir, "../../..");
const source = join(root, "src/__tests__/fixtures/native-supervisor-caller-ready-only.c");
const inertTarget = "/aerotui-test/never-executed";
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

// A private fixed-group request, not an artifact path, environment switch or case selector.
function qualificationRequested(): boolean {
	const path = join(process.cwd(), "native-caller-cause-request.json");
	let entry: Stats;
	try { entry = lstatSync(path); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw new Error("Invalid caller cause qualification request", { cause: error });
	}
	let fd: number | undefined;
	try {
		const uid = process.getuid?.(), cwd = lstatSync(process.cwd());
		if (uid === undefined || !cwd.isDirectory() || cwd.isSymbolicLink() || cwd.uid !== uid
			|| (cwd.mode & 0o7777) !== 0o700 || !entry.isFile() || entry.isSymbolicLink() || entry.uid !== uid
			|| (entry.mode & 0o7777) !== 0o600 || entry.nlink !== 1 || entry.size > 256) throw new Error("unsafe request");
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const opened = fstatSync(fd);
		if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino || opened.uid !== uid
			|| (opened.mode & 0o7777) !== 0o600 || opened.nlink !== 1 || opened.size > 256) throw new Error("changed request");
		const bytes = Buffer.alloc(257), size = readSync(fd, bytes, 0, bytes.length, 0);
		if (size !== opened.size || size > 256) throw new Error("invalid request length");
		const value: unknown = JSON.parse(bytes.subarray(0, size).toString("utf8"));
		if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid request shape");
		const record = value as Record<string, unknown>;
		if (Object.keys(record).length !== 2 || !Object.hasOwn(record, "format") || !Object.hasOwn(record, "mode")
			|| record.format !== 1 || record.mode !== "ready-only-original-cause") throw new Error("invalid request mode");
		return true;
	} catch (error) {
		throw new Error("Invalid caller cause qualification request", { cause: error });
	} finally { if (fd !== undefined) closeSync(fd); }
}

// Resolve once before registering active jobs, and before owner/provider invocation.
// Ordinary missing-request runs do not even inspect the cache.
function preparedExecutable(): string {
	const target = "bun-linux-x64";
	const recipe = {
		...supervisorCallerReadyOnlyRecipe(target, hash(readFileSync(source))),
		builderSha256: hash(readFileSync(join(root, "scripts/native-supervisor.ts"))),
		resolverSha256: hash(readFileSync(join(root, "scripts/native-opentui.ts"))),
		manifestSha256: hash(readFileSync(join(root, "scripts/native-supervisor-manifest.ts"))),
		fixture: false,
	};
	const key = hash(JSON.stringify(recipe));
	const prefix = "supervisor-caller-ready-only-test-bun-linux-x64-";
	const directory = join(root, "node_modules/.cache/aerotui-native", `${prefix}${key}`);
	if (basename(directory) !== `${prefix}${key}`) throw new Error("Invalid caller responder cache prefix");
	for (const path of [directory, join(directory, "manifest.json")]) {
		if (lstatSync(path).isSymbolicLink()) throw new Error("Unsafe caller responder artifact");
	}
	const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
	if (manifest.key !== key || JSON.stringify(manifest.recipe) !== JSON.stringify(recipe)) {
		throw new Error("Stale caller responder recipe/key");
	}
	const executable = join(directory, "helper"), entry = lstatSync(executable);
	if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("Unsafe caller responder executable");
	const bytes = readFileSync(executable);
	if (manifest.sha256 !== hash(bytes)) throw new Error("Invalid caller responder artifact hash");
	validateSupervisorElf(bytes, target);
	return executable;
}
const requested = qualificationRequested();
const active = requested && process.platform === "linux" && process.arch === "x64";
const executable = active ? preparedExecutable() : undefined;

test("fixed caller ready-only source exists without preparation or invocation", () => {
	expect(existsSync(source)).toBe(true);
});

async function withFixtureDeadline<T>(pending: Promise<T>, milliseconds: number, message: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(message)), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}

// Serial scope: every spy is call-through and must retire before the next case.
describe.serial.skipIf(!active)("qualification-only caller original-cause identity (not native descendant proof)", () => {
	for (const [kind, reason] of [
		["null-prototype", Object.freeze(Object.create(null))],
		["opaque", Object.freeze({ toString() { throw new Error("original reason must not be formatted"); } })],
	] as const) {
		test(`${kind}: actual caller retains original cause after ready-only exit70 and parent retirement`, async () => {
			const owner = createNativeCaseOwner();
			let context: NativeCaseContext | undefined, ownership: NativeFixtureOwnershipError | undefined;
			const closures: Promise<unknown>[] = [];
			let actualExit: { code: number | null; signal: NodeJS.Signals | null } | undefined, childClosed = false;
			const raw = Buffer.alloc(4096), stdout = Buffer.alloc(256), stderr = Buffer.alloc(256);
			let rawSize = 0, outSize = 0, errSize = 0, overflow = false;
			let decoder: SupervisorReceiptDecoder | undefined, secondary: unknown, finishCalls = 0, mixedDecoders = false;
			const decoded: SupervisorReceipt[] = [];
			const originalPush = SupervisorReceiptDecoder.prototype.push, originalFinish = SupervisorReceiptDecoder.prototype.finish;
			// Observe the actual parser return, not a replay or the preflight-gated onReceipt observer.
			const parser = SupervisorReceiptDecoder.prototype as unknown as { parseFrame(): SupervisorReceipt };
			const originalParse = parser.parseFrame;
			const originalConsume = SupervisorOutputCapture.prototype.consume;
			let consumption: ReturnType<typeof originalConsume> | undefined, consumptionRejected = false, published = false;
			let consumptionError: unknown;
			const spies: { mockRestore(): void }[] = [];
			let task: ReturnType<typeof owner.run> | undefined, taskFailed = false;
			try {
				spies.push(spyOn(SupervisorReceiptDecoder.prototype, "push").mockImplementation(function(this: SupervisorReceiptDecoder, bytes) {
					if (decoder && decoder !== this) mixedDecoders = true;
					decoder = this;
					if (bytes.length > raw.length - rawSize) overflow = true;
					else { raw.set(bytes, rawSize); rawSize += bytes.length; }
					return originalPush.call(this, bytes);
				}));
				spies.push(spyOn(parser, "parseFrame").mockImplementation(function(this: SupervisorReceiptDecoder) {
					const frame = originalParse.call(this);
					if (decoded.length < 3) decoded.push(frame); else overflow = true;
					return frame;
				}));
				spies.push(spyOn(SupervisorReceiptDecoder.prototype, "finish").mockImplementation(function(this: SupervisorReceiptDecoder) {
					finishCalls++;
					if (decoder && decoder !== this) mixedDecoders = true;
					decoder = this;
					try { return originalFinish.call(this); }
					catch (error) { secondary = error; throw error; }
				}));
				spies.push(spyOn(SupervisorOutputCapture.prototype, "consume").mockImplementation(function(this: SupervisorOutputCapture, ...args) {
					const originalPromise = originalConsume.apply(this, args);
					consumption = originalPromise;
					void originalPromise.then(() => { published = true; }, error => {
						consumptionRejected = true; consumptionError = error;
					});
					return originalPromise;
				}));
				task = owner.run({ mode: "echo", onPrepared(prepared) {
					context = prepared;
					closures.push(new Promise<void>(accept => prepared.child.once("exit", (code, signal) => {
						actualExit = { code, signal }; accept();
					})));
					closures.push(new Promise<void>(accept => prepared.child.once("close", () => { childClosed = true; accept(); })));
					const channels = prepared.channels;
					const childEnds = [channels.childInput, channels.childStdout, channels.childStderr,
						channels.childControl, channels.childReceipts];
					const all = [...childEnds, channels.input, channels.stdout, channels.stderr, channels.control, channels.receipts];
					for (const wrapper of all) {
						if (!wrapper.closed) closures.push(new Promise<void>(accept => wrapper.once("close", accept)));
					}
					channels.stdout.on("data", (bytes: Buffer) => {
						if (bytes.length > stdout.length - outSize) overflow = true;
						else { stdout.set(bytes, outSize); outSize += bytes.length; }
					});
					channels.stderr.on("data", (bytes: Buffer) => {
						if (bytes.length > stderr.length - errSize) overflow = true;
						else { stderr.set(bytes, errSize); errSize += bytes.length; }
					});
					for (const wrapper of childEnds) expect(wrapper.closed).toBe(true);
					expect(prepared.child.exitCode).toBeNull();
					expect(prepared.child.signalCode).toBeNull();
					requirePreTerminalCaseInjection(prepared);
					throw reason;
				} }, async () => ({ executable: executable!, fixture: inertTarget }));
				let failure: unknown, returned = false;
				try { await withFixtureDeadline(task, 8000, "caller task deadline"); returned = true; }
				catch (error) { failure = error; }
				expect(returned).toBe(false);
				expect(failure).toBeInstanceOf(NativeFixtureOwnershipError);
				if (!(failure instanceof NativeFixtureOwnershipError)) throw new Error("actual caller ownership rejection missing");
				ownership = failure;
				await withFixtureDeadline(Promise.all([...closures, failure.record.retired]), 6000, "caller closure/retirement deadline");
				if (actualExit === undefined) throw new Error("caller exit observation missing after retirement");
				expect(context).toBeDefined();
				const record = failure.record;
				expect(failure.cause).toBe(reason);
				expect(record.firstCause).toBe(reason);
				expect(record.workspace).toBe(context!.workspace);
				expect(record.child).toBe(context!.child);
				expect(record.channels).toBe(context!.channels);
				expect(lstatSync(record.workspace).isDirectory()).toBe(true);
				expect(record.terminalDelivered).toBeUndefined();
				expect(context!.terminalDelivered).toBeUndefined();
				expect(actualExit).toEqual({ code: 70, signal: null });
				expect(childClosed).toBe(true);
				expect(record.helperExit).toEqual(actualExit);
				expect(record.helperClosed).toBe(true);
				expect(record.snapshot()).toEqual({ disposition: "lost", helperExit: { code: 70, signal: null },
					helperClosed: true, transportComplete: true, rawEndBits: 7, rawPrematureBits: 0, rawErrorBits: 0 });
				const channels = record.channels;
				for (const wrapper of [channels.input, channels.stdout, channels.stderr, channels.control, channels.receipts,
					channels.childInput, channels.childStdout, channels.childStderr, channels.childControl, channels.childReceipts]) {
					expect(wrapper.closed).toBe(true);
				}
				expect(overflow).toBe(false);
				expect(mixedDecoders).toBe(false);
				expect(raw.subarray(0, rawSize).toString()).toBe('{"abi":1,"event":"ready"}\n');
				expect(decoded).toEqual([{ abi: 1, event: "ready" }]);
				expect(stdout.subarray(0, outSize).toString()).toBe("caller-ready-only stdout sentinel\n");
				expect(stderr.subarray(0, errSize).toString()).toBe("caller-ready-only stderr sentinel\n");
				expect(finishCalls).toBe(1);
				expect(secondary).toBeInstanceOf(SupervisorProtocolError);
				expect((secondary as Error).message).toBe("Supervisor receipt protocol: missing terminal receipt");
				expect(secondary).not.toBe(reason);
				const originalSecondary = secondary;
				let repeated: unknown;
				try { decoder!.finish(); } catch (error) { repeated = error; }
				expect(repeated).toBe(originalSecondary);
				expect(secondary).toBe(originalSecondary);
				expect(failure.cause).toBe(reason);
				expect(record.firstCause).toBe(reason);
				expect(consumption).toBeDefined();
				await consumption!.catch(() => {});
				expect(consumptionRejected).toBe(true);
				expect(consumptionError).toBeDefined();
				expect(published).toBe(false);
				const stats = { activeReservations: 1, admissionClosed: true, retainedRecords: 1 };
				expect(owner.stats()).toEqual(stats);
				expect(record.ownerStats).toEqual(stats);
				let invoked = false;
				await expect(owner.run({}, async () => {
					invoked = true;
					throw new Error("closed admission invoked provider");
				})).rejects.toMatchObject({ kind: "admission" });
				expect(invoked).toBe(false);
				expect(owner.stats()).toEqual(stats);
				console.log(JSON.stringify({ kind: "caller-original-cause", originalIdentity: true,
					secondaryIdentity: true, retired: true, retainedCredit: true, outputPublished: false }));
			} catch (error) { taskFailed = true; throw error; }
			finally {
				try {
					await withFixtureDeadline(Promise.all([
						...(task ? [task.then(() => {}, error => {
							if (error instanceof NativeFixtureOwnershipError) return error.record.retired;
						})] : []), ...closures, ...(ownership ? [ownership.record.retired] : []),
					]), 8000, "caller final retirement deadline");
				} catch (error) {
					if (!taskFailed) throw error;
					console.error(JSON.stringify({ kind: "caller-final-retirement-failed", originalFailurePreserved: true }));
				} finally { for (const spy of spies.reverse()) spy.mockRestore(); }
			}
		});
	}

	test("fixed responder rejects eight invalid argv vectors silently without files (not retirement proof)", () => {
		const valid = ["--abi", "1", "--timeout-ms", "3000", "--inactivity-ms", "0", "--", inertTarget, "echo"];
		for (const args of [
			[], ["unknown"], [...valid, "extra"], [...valid.slice(0, 1), "2", ...valid.slice(2)],
			[...valid.slice(0, 3), "1", ...valid.slice(4)], [...valid.slice(0, 7), "/missing", "echo"],
			[...valid.slice(0, 8), "unknown"], [...valid.slice(0, 7), "echo"],
		]) {
			const cwd = mkdtempSync(join(tmpdir(), "caller-ready-only-invalid-"));
			expect(lstatSync(cwd).mode & 0o7777).toBe(0o700);
			let status: number | null = null;
			try { execFileSync(executable!, args, { cwd, timeout: 2000, maxBuffer: 65536, stdio: "pipe", env: {} }); }
			catch (error) {
				const failure = error as { status: number | null; signal: string | null; stdout: Buffer; stderr: Buffer };
				status = failure.status;
				expect(failure.signal).toBeNull();
				expect(failure.stdout.length).toBe(0);
				expect(failure.stderr.length).toBe(0);
			}
			expect(status).toBe(70);
			expect(readdirSync(cwd)).toEqual([]);
		}
	});
});
