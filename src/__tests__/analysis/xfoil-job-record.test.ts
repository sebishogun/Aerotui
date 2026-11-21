import { expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, type Stats } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { XfoilWrapper, type XfoilOwnedTransport } from "../../analysis/xfoil/wrapper";
import { generateNACA4 } from "../../core/airfoil";
import { SupervisorOutputCapture } from "../../integrations/native-supervisor-output";
import { SupervisorReceiptDecoder, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";
import type * as JobRecords from "../../integrations/xfoil-job-record";

const AIRFOIL = generateNACA4("0012");
const OUTPUT = "a = 5.000 CL = 0.8094\nCm = -0.0540 CD = 0.00775 => CDf = 0.00497 CDp = 0.00278\n";
const HELPER_PID = 42; // Receipt fixture identity, not a process.

async function loadJobRecords(): Promise<typeof JobRecords> {
	const modulePath = "../../integrations/xfoil-job-record.ts";
	return import(modulePath).catch(cause => {
		throw new Error("Durable XFOIL job recorder unavailable", { cause });
	});
}

async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([promise, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`Job record fixture deadline: ${label}`)), 1200);
		})]);
	} finally { clearTimeout(timer); }
}

function receipt(reason: "exit" | "stop"): TerminalReceipt {
	const decoder = new SupervisorReceiptDecoder();
	const started = reason === "exit";
	const terminal: TerminalReceipt = {
		abi: 1, event: "settled", reason, exitCode: started ? 0 : null, signal: null, reaped: started ? 1 : 0,
		stdoutBytes: started ? Buffer.byteLength(OUTPUT) : 0, stderrBytes: 0, quiescent: true, drained: true,
	};
	decoder.push(Buffer.from(`{"abi":1,"event":"ready"}\n${started
		? `{"abi":1,"event":"started","pid":${HELPER_PID}}\n` : ""}${JSON.stringify(terminal)}\n`));
	return decoder.finish();
}

for (const mode of ["complete", "write", "record", "workspace"] as const) {
	test.skipIf(process.platform !== "linux")(`XFOIL durable job record gates START: ${mode}`, async () => {
		const { createXfoilJobRecord } = await loadJobRecords();
		const pending = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const stdout = new PassThrough(), stderr = new PassThrough();
		const exit = Promise.withResolvers<{ code: number; signal: null }>();
		const terminal = Promise.withResolvers<TerminalReceipt>();
		const failure = Object.assign(new Error(`fixture ${mode} failure`), { code: mode === "write" ? "ENOSPC" : "EIO" });
		const observations: string[] = [];
		let workspace = "", commandInput: string | undefined, copiedInput = "", staged = "";
		let retained: { retire?: () => Promise<void> } | undefined;
		let seed = "", seedStat: Stats | undefined;
		let starts = 0, stops = 0, durableOwner = false;
		const finish = (reason: "exit" | "stop") => {
			terminal.resolve(receipt(reason));
			exit.resolve({ code: 0, signal: null });
			if (!stdout.writableEnded) stdout.end(reason === "exit" ? OUTPUT : "");
			if (!stderr.writableEnded) stderr.end();
		};
		const transport: XfoilOwnedTransport = async (commands, _opts, directory) => {
			workspace = directory;
			copiedInput = join(directory, commands.find(command => command.startsWith("LOAD "))!.slice(5));
			staged = join(directory, "fixture.staged");
			await writeFile(staged, "staged evidence\n");
			let phase = "minimum";
			const recorder = await createXfoilJobRecord(directory, "fixture-owner", {
				async write(file: FileHandle, body: string) {
					observations.push(`${phase}:write`);
					if (phase === "owner" && mode === "write") {
						await file.writeFile(body.slice(0, 8));
						pending.resolve();
						await release.promise;
						throw failure;
					}
					await file.writeFile(body);
				},
				async sync(file: FileHandle, target: "record" | "workspace" | "parent") {
					observations.push(`${phase}:${target}`);
					if (phase === "owner" && (target === mode || (mode === "complete" && target === "workspace"))) {
						pending.resolve();
						await release.promise;
						if (mode !== "complete") throw failure;
					}
					await file.sync();
					if (phase === "owner" && target === "workspace") durableOwner = true;
				},
			});
			const minimum = join(directory, "job.json");
			seed = await readFile(minimum, "utf8");
			seedStat = lstatSync(minimum);
			phase = "owner";
			return {
				capture: new SupervisorOutputCapture(stdout, stderr, () => {}),
				completion: { exit: exit.promise, receipt: terminal.promise },
				prelaunch: {
					persistIdentity() { return recorder.persistOwner(HELPER_PID); },
					start() {
						starts++;
						observations.push("START");
						expect(durableOwner).toBe(true);
						const owner = join(directory, "owner.json");
						expect(readFileSync(owner, "utf8")).toBe(`${JSON.stringify({
							version: 1, jobId: "fixture-owner", workspace, helperPid: HELPER_PID,
						})}\n`);
						expect(lstatSync(owner).mode & 0o777).toBe(0o600);
						expect(lstatSync(owner).nlink).toBe(1);
						expect(lstatSync(minimum).ino).toBe(seedStat!.ino);
						finish("exit");
					},
				},
				requestStop() { stops++; },
				retirement: { async request() {}, async proveRetired() {} },
			};
		};
		const wrapper = new XfoilWrapper({ binary: "/fixture-only/xfoil-not-executed" }, transport);
		const operation = wrapper.analyze(AIRFOIL, { Re: 1e6, alpha: 5 }).then(
			value => ({ status: "fulfilled", value } as const),
			(reason: unknown) => ({ status: "rejected", reason } as const),
		);
		try {
			await bounded(pending.promise, "record I/O held before START");
			expect(starts).toBe(0);
			expect(durableOwner).toBe(false);
			expect(seed).toBe(`${JSON.stringify({ version: 1, jobId: "fixture-owner", workspace })}\n`);
			expect(seedStat?.mode && (seedStat.mode & 0o777)).toBe(0o600);
			expect(seedStat?.nlink).toBe(1);
			expect(lstatSync(workspace).mode & 0o777).toBe(0o700);
			expect(existsSync(join(workspace, "owner.json"))).toBe(mode === "complete" || mode === "workspace");
			expect(existsSync(join(workspace, ".owner.json.pending"))).toBe(mode === "record" || mode === "write");
			release.resolve();
			const outcome = await bounded(operation, "job result");
			const ownerSteps = mode === "write" ? ["owner:write"] : mode === "record" ? ["owner:write", "owner:record"]
				: ["owner:write", "owner:record", "owner:workspace"];
			expect(observations).toEqual([
				"minimum:write", "minimum:record", "minimum:workspace", "minimum:parent",
				...ownerSteps, ...(mode === "complete" ? ["START"] : []),
			]);
			if (mode === "complete") {
				expect(outcome).toMatchObject({ status: "fulfilled", value: { converged: true } });
				expect({ starts, stops, workspace: existsSync(workspace) }).toEqual({ starts: 1, stops: 0, workspace: false });
			} else {
				if (outcome.status !== "rejected") throw new Error("Unproved record authorized a result");
				retained = outcome.reason as typeof retained;
				commandInput = (outcome.reason as { commandInput?: string }).commandInput;
				expect(outcome.reason).toMatchObject({ kind: "ownership", workspace, commandInput: expect.any(String) });
				expect((outcome.reason as Error).cause).toBe(failure);
				expect({ starts, stops, durableOwner }).toEqual({ starts: 0, stops: 1, durableOwner: false });
				const minimum = join(workspace, "job.json");
				expect(await readFile(minimum, "utf8")).toBe(seed);
				expect(lstatSync(minimum).ino).toBe(seedStat!.ino);
				expect(await readFile(staged, "utf8")).toBe("staged evidence\n");
				expect(await readFile(copiedInput)).toEqual(await readFile(commandInput!));
			}
		} finally {
			release.resolve();
			finish("stop");
			try {
				const outcome = await bounded(operation, "fixture teardown");
				if (outcome.status === "rejected") {
					const error = outcome.reason as { retire?: () => Promise<void>; commandInput?: string };
					commandInput ??= error.commandInput;
					retained ??= error;
				}
				if (retained?.retire) await bounded(retained.retire(), "fixture retirement");
			} finally {
				if (workspace) await rm(workspace, { recursive: true, force: true });
				if (commandInput) await rm(commandInput, { force: true });
				stdout.destroy();
				stderr.destroy();
			}
		}
	}, 5000);
}

test.skipIf(process.platform !== "linux")("XFOIL job records refuse an existing owner record and a replacement workspace", async () => {
	const { createXfoilJobRecord } = await loadJobRecords();
	const root = await mkdtemp(join(tmpdir(), "xfoil-record-negative-"));
	try {
		const workspace = await mkdtemp(join(root, "xfoil-run-"));
		const recorder = await createXfoilJobRecord(workspace, "fixture-owner");
		const owner = join(workspace, "owner.json");
		await writeFile(owner, "previous owner evidence\n", { flag: "wx", mode: 0o600 });
		const ino = lstatSync(owner).ino;
		await expect(recorder.persistOwner(HELPER_PID)).rejects.toMatchObject({ code: "EEXIST" });
		expect(await readFile(owner, "utf8")).toBe("previous owner evidence\n");
		expect(lstatSync(owner).ino).toBe(ino);

		const prior = join(root, "prior");
		await rename(workspace, prior);
		await mkdir(workspace, { mode: 0o700 });
		await expect(recorder.persistOwner(HELPER_PID)).rejects.toThrow("no longer matches its minimum job record");
		expect(await readdir(workspace)).toEqual([]);
		expect(await readFile(join(prior, "owner.json"), "utf8")).toBe("previous owner evidence\n");
	} finally { await rm(root, { recursive: true, force: true }); }
}, 5000);

test.skipIf(process.platform !== "linux")("XFOIL minimum job record cannot authorize setup after parent sync failure", async () => {
	const { createXfoilJobRecord } = await loadJobRecords();
	const workspace = await mkdtemp(join(tmpdir(), "xfoil-run-"));
	const failure = Object.assign(new Error("fixture parent sync failure"), { code: "EIO" });
	try {
		await expect(createXfoilJobRecord(workspace, "fixture-owner", {
			write: (file, body) => file.writeFile(body),
			sync: (file, target) => target === "parent" ? Promise.reject(failure) : file.sync(),
		})).rejects.toBe(failure);
		expect(await readFile(join(workspace, "job.json"), "utf8")).toBe(
			`${JSON.stringify({ version: 1, jobId: "fixture-owner", workspace })}\n`,
		);
		expect(existsSync(join(workspace, "owner.json"))).toBe(false);
	} finally { await rm(workspace, { recursive: true, force: true }); }
}, 5000);
