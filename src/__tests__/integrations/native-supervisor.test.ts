import { expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { createSupervisorChannels, type SupervisorChannels } from "../../integrations/native-supervisor-channels";

function readText(stream: Readable, failure?: Error, onFailure?: () => void) {
	const retired = Promise.withResolvers<void>();
	const result = new Promise<string>((accept, reject) => {
		let text = "", failed = false, ended = false;
		const fail = (error: unknown) => { if (!failed) { failed = true; reject(error); } };
		stream.on("data", chunk => {
			if (failed) return; // Continue servicing raw data until actual EOF.
			if (failure) {
				try { onFailure?.(); } catch (error) { fail(error); return; }
				fail(failure); return;
			}
			const part = chunk.toString();
			if (part.length > 4096 - text.length) { fail(new Error("Extra-pipe fixture exceeded its output bound")); return; }
			text += part;
		});
		stream.once("error", fail);
		stream.once("end", () => { ended = true; accept(text); retired.resolve(); });
		stream.once("close", () => {
			if (!ended) fail(new Error("Extra-pipe fixture reader closed without EOF"));
			retired.resolve();
		});
	});
	return { result, retired: retired.promise };
}
async function deadline<T>(operation: Promise<T>, milliseconds: number, message: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([operation, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(message)), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}

async function startTime(pid: number): Promise<string | null> {
	try {
		const stat = await readFile(`/proc/${pid}/stat`, "utf8");
		return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

async function stopOwnedFixture(pid: number | undefined, identity: string | null): Promise<void> {
	if (pid && identity !== null && await startTime(pid) === identity) {
		try { process.kill(-pid, "SIGKILL"); }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
	}
}

interface ProbeHooks {
	failStdout?: Error;
	onClose?: () => void;
	onReaderSettled?: () => void;
	onReaderFailure?: () => void;
	onBeforeRemove?: (root: string, state: { commandDestroyed: boolean; controlDestroyed: boolean; eof: boolean[] }) => void;
}

async function cleanupProbe(
	child: ChildProcess, identity: string | null, readers: readonly Promise<string>[],
	retired: readonly Promise<void>[], exit: Promise<unknown>, root: string,
	channels: SupervisorChannels, hooks: ProbeHooks,
): Promise<void> {
	let failed = false, failure: unknown;
	channels.input.destroy(); channels.control.destroy();
	try { await stopOwnedFixture(child.pid, identity); }
	catch (error) { failed = true; failure = error; }
	// The first reader failure must not bypass the independent close/readers.
	try {
		await deadline(Promise.allSettled([...readers, ...retired, exit]), 2000, `Extra-pipe retirement unproved; retain ${root}`);
		await deadline(channels.dispose(), 2000, `Extra-pipe channel disposal unproved; retain ${root}`);
	} catch (error) { if (!failed) { failed = true; failure = error; } }
	if (failed) throw failure;
	if (child.pid && await startTime(child.pid) !== null) throw new Error(`Extra-pipe child remains; retain ${root}`);
	hooks.onBeforeRemove?.(root, { commandDestroyed: channels.input.destroyed, controlDestroyed: channels.control.destroyed,
		eof: [channels.stdout.readableEnded, channels.stderr.readableEnded, channels.receipts.readableEnded] });
	await rm(root, { recursive: true, force: true });
}

async function runExtraPipeProbe(hooks: ProbeHooks = {}): Promise<void> {
	const root = await mkdtemp(join(tmpdir(), "aerotui-extra-fd-"));
	const channels = await createSupervisorChannels().catch(async error => {
		await rm(root, { recursive: true, force: true }); throw error;
	});
	const input = 'NACA 0012\n{"abi":1,"event":"settled"}\nQUIT\n';
	// An external deadline remains effective even while a synchronous read waits.
	// This is a finite transport capability probe, not a native ownership fixture.
	const code = `
		const { readSync, writeFileSync } = await import("node:fs");
		const buffer = Buffer.alloc(1024);
		async function readFd(fd) {
			let text = "";
			for (;;) {
				let size;
				try { size = readSync(fd, buffer, 0, buffer.length, null); }
				catch (error) {
					if (error.code === "EINTR") continue;
					if (error.code === "EAGAIN") { await Bun.sleep(1); continue; }
					throw error;
				}
				if (!size) return text;
				if (size > 4096 - text.length) throw new Error("Finite fixture input exceeded 4096 bytes");
				text += buffer.toString("utf8", 0, size);
			}
		}
		const input = await readFd(0);
		${hooks.failStdout ? 'writeFileSync(1, input); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);' : ""}
		const control = await readFd(3);
		${hooks.failStdout ? "" : "writeFileSync(1, input);"}
		writeFileSync(2, "fixture-stderr\\n");
		writeFileSync(4, JSON.stringify({ control, inputBytes: Buffer.byteLength(input) }) + "\\n");
	`;
	let child: ChildProcess;
	try {
		child = spawn("/usr/bin/timeout", ["--kill-after=1s", "5s", process.execPath,
			"--no-env-file", "--no-install", "--config=/dev/null", "--eval", code], {
			cwd: root, detached: true, stdio: [channels.childInput, channels.childStdout, channels.childStderr,
				channels.childControl, channels.childReceipts],
			env: { HOME: root, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: root, AEROTUI_HOME: root },
		});
	} catch (error) { await channels.dispose(); await rm(root, { recursive: true, force: true }); throw error; }
	const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
		child.once("error", reject);
		child.once("close", (code, signal) => { hooks.onClose?.(); resolve({ code, signal }); });
	});
	const observeReader = (reader: Promise<string>) => reader.then(value => {
		hooks.onReaderSettled?.(); return value;
	}, error => { hooks.onReaderSettled?.(); throw error; });
	const collectors = [readText(channels.stdout, hooks.failStdout, hooks.onReaderFailure),
		readText(channels.stderr), readText(channels.receipts)] as const;
	const readers = [observeReader(collectors[0].result), observeReader(collectors[1].result),
		observeReader(collectors[2].result)] as const;
	// Install readers/exit handlers before stdin/control writes can fail.
	const output = Promise.all([
		...readers, exit,
	]);
	void output.catch(() => {});
	let inputFailure: Error | undefined;
	channels.input.on("error", error => { inputFailure = error; });
	const control = channels.control;
	control.on("error", error => { inputFailure = error; });
	let identity: string | null = null;
	try {
		await channels.releaseChildEnds();
		identity = child.pid ? await startTime(child.pid) : null;
		Bun.gc(true);
		channels.input.end(input);
		if (hooks.failStdout) control.write("START\n");
		else control.end("START\n");
		const [stdout, stderr, receipt, completion] = await deadline(output, 7000, "Extra-pipe exchange deadline");
		expect(completion, `extra-pipe child stderr=${stderr}; stdout=${stdout}; receipts=${receipt}`).toEqual({ code: 0, signal: null });
		expect(inputFailure).toBeUndefined();
		expect(stdout).toBe(input);
		expect(stderr).toBe("fixture-stderr\n");
		expect(JSON.parse(receipt)).toEqual({ control: "START\n", inputBytes: Buffer.byteLength(input) });
	} finally {
		try {
			await cleanupProbe(child, identity, readers, collectors.map(collector => collector.retired),
				exit, root, channels, hooks);
		} finally { await deadline(channels.dispose(), 2000, `Extra-pipe channels retained at ${root}`); }
	}
}

test.skipIf(process.platform !== "linux")("pinned Bun keeps caller-owned command/control/receipt/stdout/stderr channels separate", async () => {
	await runExtraPipeProbe();
}, 20000);

test.skipIf(process.platform !== "linux")("fixture reader failure waits for child closure and every reader before removal", async () => {
	const reason = new Error("injected stdout reader failure");
	let closed = false, readersSettled = 0;
	let failureAt = 0, closedAt = 0, removalAt = 0;
	let atRemoval: { closed: boolean; readersSettled: number; commandDestroyed: boolean;
		controlDestroyed: boolean; eof: boolean[] } | undefined;
	await expect(runExtraPipeProbe({
		failStdout: reason,
		onClose: () => { closed = true; closedAt = performance.now(); },
		onReaderSettled: () => { readersSettled++; },
		onReaderFailure: () => { failureAt = performance.now(); },
		onBeforeRemove: (_, state) => {
			removalAt = performance.now(); atRemoval = { closed, readersSettled, ...state };
		},
	})).rejects.toBe(reason);
	expect(atRemoval).toEqual({ closed: true, readersSettled: 3,
		commandDestroyed: true, controlDestroyed: true, eof: [true, true, true] });
	expect(failureAt).toBeGreaterThan(0);
	expect(closedAt).toBeGreaterThanOrEqual(failureAt);
	expect(closedAt - failureAt).toBeLessThan(2000);
	expect(removalAt).toBeGreaterThanOrEqual(closedAt);
	expect(removalAt - failureAt).toBeLessThan(2000);
	console.log(JSON.stringify({ extraPipeFailureTeardown: {
		childCloseAfterFailureMs: closedAt - failureAt, removalAfterFailureMs: removalAt - failureAt,
		retirement: atRemoval,
	} }));
}, 20000);
