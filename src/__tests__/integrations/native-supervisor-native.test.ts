import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createConnection, createServer, type Server, type Socket, type ServerOpts, type IpcNetConnectOpts } from "node:net";
import { dirname } from "node:path";
import { SupervisorReceiptDecoder, type SupervisorReceipt, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";
import { runNativeCase, type NativeCaseOptions } from "../fixtures/native-supervisor-case";

const root = resolve(import.meta.dir, "../../..");
const builderPath = join(root, "scripts/native-supervisor.ts");
const builder = existsSync(builderPath) ? await import("../../../scripts/native-supervisor") : null;
const channelsPath = join(root, "src/integrations/native-supervisor-channels.ts");
const channelModule = existsSync(channelsPath) ? await import("../../integrations/native-supervisor-channels") : null;
const native = describe.skipIf(process.platform !== "linux" || process.arch !== "x64");
let prepared: Promise<{ executable: string; fixture: string }> | undefined;

async function withFixtureDeadline<T>(pending: Promise<T>, milliseconds: number, reason: Error): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(reason), milliseconds);
		})]);
	} finally { if (timer) clearTimeout(timer); }
}

test("native fixture watchdog rejects a stalled receipt reader after helper exit", async () => {
	const reason = new Error("native fixture receipt deadline");
	const result = await Promise.race([
		withFixtureDeadline(new Promise<void>(() => {}), 20, reason).catch(error => error),
		Bun.sleep(100).then(() => "missing independent watchdog"),
	]);
	expect(result).toBe(reason);
}, 1000);

async function artifacts() {
	expect(builder, "native supervisor builder is not implemented").not.toBeNull();
	if (!builder) throw new Error("Missing native supervisor builder");
	return prepared ??= (async () => {
		const artifact = await builder.prepareSupervisor("bun-linux-x64");
		const fixture = await builder.prepareSupervisorFixture("bun-linux-x64");
		return { executable: artifact.executable, fixture };
	})();
}

async function identity(pid: number): Promise<string | null> {
	try {
		const stat = await readFile(`/proc/${pid}/stat`, "utf8");
		return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

async function releaseHeldFixture(workspace: string): Promise<void> {
	try { await writeFile(join(workspace, "release"), "release\n"); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

async function retireNetworkFixture(servers: readonly Server[], sockets: readonly Socket[]): Promise<void> {
	const closed = sockets.map(socket => socket.closed ? Promise.resolve()
		: new Promise<void>(accept => socket.once("close", accept)));
	for (const socket of sockets) socket.destroy();
	const listeners = servers.map(server => new Promise<void>(accept => server.close(() => accept())));
	await withFixtureDeadline(Promise.allSettled([...closed, ...listeners]), 1500,
		new Error("Network failure fixture did not retire"));
}

const runCase = (options: NativeCaseOptions = {}) => runNativeCase(options, artifacts);

function settled(receipt: TerminalReceipt) {
	expect(receipt.event).toBe("settled");
	if (receipt.event !== "settled") throw new Error("Unexpected retained owner in bootstrap control");
	return receipt;
}

interface NativeStallReport {
	mode: "stdout" | "stderr" | "receipts" | "receipts-prefilled";
	capacity: number;
	bufferedAtStop: number;
	stopSent: boolean;
	helperPid: number;
	helperReaped: boolean;
	helperExitCode: number | null;
	helperSignal: number | null;
	outputEof: boolean[];
	receiptEof: boolean;
	prefillBytes: number;
	receiptHex: string;
}

async function nativeStall(mode: NativeStallReport["mode"]) {
	const { executable, fixture } = await artifacts();
	const workspace = await mkdtemp(join(tmpdir(), `aerotui-native-stall-${mode}-`));
	let accepted = false;
	try {
		const run = Bun.spawnSync([fixture, "transport-driver", executable, mode], {
			cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
			timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
		});
		expect(run.exitCode, `Native pipe driver failed: ${run.stderr.toString()} ${run.stdout.toString()}`).toBe(0);
		expect(run.signalCode).toBeUndefined();
		const report: NativeStallReport = JSON.parse(run.stdout.toString());
		expect(report.mode).toBe(mode);
		expect(report.capacity).toBeGreaterThan(0);
		expect(report.bufferedAtStop).toBe(report.capacity);
		expect(report.stopSent).toBe(true);
		expect(report.helperReaped).toBe(true);
		expect(report.helperSignal).toBeNull();
		expect(report.outputEof).toEqual([true, true]);
		expect(report.receiptEof).toBe(true);
		expect(Number.isSafeInteger(report.helperPid) && report.helperPid > 0).toBe(true);
		expect(await identity(report.helperPid)).toBeNull();
		expect(report.receiptHex).toMatch(/^(?:[a-f0-9]{2})*$/);
		const frames: SupervisorReceipt[] = [];
		const decoder = new SupervisorReceiptDecoder(frame => frames.push(frame));
		decoder.push(Buffer.from(report.receiptHex, "hex"));
		if (mode === "receipts" || mode === "receipts-prefilled") {
			expect(report.helperExitCode).toBe(70);
			expect(report.prefillBytes).toBe(report.capacity);
			expect(frames).toEqual(mode === "receipts" ? [{ abi: 1, event: "ready" }] : []);
			expect(() => decoder.finish()).toThrow();
			expect(existsSync(join(workspace, "executed"))).toBe(false);
		} else {
			expect(report.helperExitCode).toBe(0);
			expect(report.prefillBytes).toBe(0);
			expect(settled(decoder.finish())).toMatchObject({ reason: "stop", reaped: 1, quiescent: true, drained: true });
			const started = frames.find(frame => frame.event === "started");
			expect(started?.event).toBe("started");
			if (!started || started.event !== "started") throw new Error("Native stall has no executed root identity");
			expect(await identity(started.pid)).toBeNull();
			expect(Number((await readFile(join(workspace, "executed"), "utf8")).trim())).toBe(started.pid);
		}
		console.log(JSON.stringify({ nativePipeStall: report }));
		accepted = true;
		return report;
	} finally {
		// Failed driver workspaces remain evidence; no generic failure cleanup
		// may erase a job whose native ownership proof did not complete.
		if (accepted) await rm(workspace, { recursive: true, force: true });
	}
}

function deferredEventNetwork(event: "listening" | "connection" | "connect", pairIndex: number) {
	const held = Promise.withResolvers<void>(), closing = Promise.withResolvers<void>();
	const servers: Server[] = [], sockets: Socket[] = [];
	const closed: Promise<void>[] = [];
	let replay: (() => void) | undefined, directory = "";
	function observe(socket: Socket) {
		sockets.push(socket);
		socket.on("error", () => {});
		closed.push(new Promise<void>(accept => socket.once("close", accept)));
	}
	function intercept(target: Server | Socket, selected: string) {
		const emit = target.emit.bind(target);
		target.emit = ((name: string | symbol, ...args: unknown[]) => {
			if (name === selected && !replay) {
				if (name === "connection") observe(args[0] as Socket);
				const address = servers[pairIndex - 1]?.address();
				if (typeof address === "string") directory = dirname(address);
				replay = () => { emit(name, ...args); };
				held.resolve();
				return true;
			}
			return emit(name, ...args);
		}) as typeof target.emit;
	}
	const network = {
		createServer: (options: ServerOpts) => {
			const server = createServer(options);
			servers.push(server);
			closed.push(new Promise<void>(accept => server.once("close", accept)));
			const close = server.close.bind(server);
			server.close = ((...parameters: Parameters<typeof server.close>) => {
				if (servers[pairIndex - 1] === server) closing.resolve();
				return close(...parameters);
			}) as typeof server.close;
			if (servers.length === pairIndex && event !== "connect") intercept(server, event);
			return server;
		},
		createConnection: (options: IpcNetConnectOpts) => {
			const socket = createConnection(options);
			observe(socket);
			if (servers.length === pairIndex && event === "connect") intercept(socket, event);
			return socket;
		},
	};
	return { network, servers, sockets, held: held.promise, closing: closing.promise,
		directory: () => directory, replay: () => replay?.(),
		async cleanup() {
			for (const socket of sockets) socket.destroy();
			for (const server of servers) if (server.listening) server.close();
			await withFixtureDeadline(Promise.allSettled(closed), 1500, new Error("Deferred-event fixture cleanup stalled"));
		},
	};
}

native("native supervisor bootstrap (finite C fixtures, no installed solver)", () => {
	test("channel preparation uses its supplied network resource owner", async () => {
		expect(channelModule).not.toBeNull();
		if (!channelModule) return;
		let listeners = 0, connections = 0;
		const lease = await channelModule.createSupervisorChannels(undefined, {
			createServer: (options: ServerOpts) => { listeners++; return createServer(options); },
			createConnection: (options: IpcNetConnectOpts) => { connections++; return createConnection(options); },
		});
		try { expect({ listeners, connections }).toEqual({ listeners: 5, connections: 5 }); }
		finally { await lease.dispose(); }
	}, 20000);

	for (const [event, pair] of [["listening", 1], ["connection", 1], ["connection", 2], ["connect", 2],
		["listening", 5], ["connection", 5], ["connect", 5]] as const) {
		test(`preparation cancellation retires pending ${event} callback in pair ${pair}`, async () => {
			expect(channelModule).not.toBeNull();
			if (!channelModule) return;
			const fixture = deferredEventNetwork(event, pair);
			const controller = new AbortController(), reason = new Error(`abort during ${event}/${pair}`);
			let published = false;
			const pending = channelModule.createSupervisorChannels(controller.signal, fixture.network)
				.then(lease => { published = true; return lease; }, error => error);
			try {
				await withFixtureDeadline(fixture.held, 1000, new Error("Missing deferred handshake"));
				controller.abort(reason);
				await withFixtureDeadline(fixture.closing, 1000, new Error("Cancellation did not close listener"));
				fixture.replay();
				const outcome = await withFixtureDeadline(pending, 250, new Error("Cancellation left a late-owned resource"));
				expect(outcome).toBe(reason);
				expect(published).toBe(false);
				expect(fixture.sockets.every(socket => socket.destroyed)).toBe(true);
				expect(fixture.servers.every(server => !server.listening)).toBe(true);
				expect(existsSync(fixture.directory())).toBe(false);
				expect(fixture.servers[pair - 1].listenerCount("listening")).toBe(0);
				expect(fixture.servers[pair - 1].listenerCount("connection")).toBe(0);
			} finally {
				fixture.replay();
				await fixture.cleanup();
				const outcome = await withFixtureDeadline(pending, 1500, new Error("Preparation did not retire after fixture cleanup"));
				if (outcome && typeof outcome.dispose === "function") await outcome.dispose();
			}
		}, 5000);
	}

	for (const fault of ["error", "close"] as const) {
		test(`preparation rejects a first-pair ${fault} while pair2 is still pending`, async () => {
			expect(channelModule).not.toBeNull();
			if (!channelModule) return;
			const fixture = deferredEventNetwork("connection", 2);
			const reason = new Error("first prepared channel failed");
			let published: Awaited<ReturnType<typeof channelModule.createSupervisorChannels>> | undefined;
			const pending = channelModule.createSupervisorChannels(undefined, fixture.network)
				.then(lease => { published = lease; return lease; }, error => error);
			try {
				await withFixtureDeadline(fixture.held, 1000, new Error("Missing pair2 handshake"));
				if (fault === "error") fixture.sockets[0].emit("error", reason);
				else {
					const closed = new Promise<void>(accept => fixture.sockets[0].once("close", accept));
					fixture.sockets[0].destroy();
					await closed;
				}
				fixture.replay();
				const outcome = await withFixtureDeadline(pending, 250, new Error("Failed pair did not retire"));
				expect(published).toBeUndefined();
				if (fault === "error") expect(outcome).toBe(reason);
				else expect(outcome).toBeInstanceOf(Error);
				expect(fixture.sockets.every(socket => socket.destroyed)).toBe(true);
				expect(fixture.servers.every(server => !server.listening)).toBe(true);
				expect(existsSync(fixture.directory())).toBe(false);
			} finally {
				fixture.replay();
				if (published) await published.dispose();
				await fixture.cleanup();
				await withFixtureDeadline(pending, 1500, new Error("Failed preparation stayed pending"));
			}
		}, 5000);
	}

	test("abort before the second bind forbids that bind and retires the first pair", async () => {
		expect(channelModule).not.toBeNull();
		if (!channelModule) return;
		const controller = new AbortController(), reason = new Error("abort before bind");
		const servers: Server[] = [], sockets: Socket[] = [];
		let binds = 0;
		const result = await channelModule.createSupervisorChannels(controller.signal, {
			createServer(options: ServerOpts) {
				const server = createServer(options);
				servers.push(server);
				server.once("connection", socket => sockets.push(socket));
				const listen = server.listen.bind(server);
				server.listen = ((...args: Parameters<typeof server.listen>) => {
					binds++;
					return listen(...args);
				}) as typeof server.listen;
				if (servers.length === 2) controller.abort(reason);
				return server;
			},
			createConnection(options: IpcNetConnectOpts) {
				const socket = createConnection(options);
				sockets.push(socket);
				return socket;
			},
		}).catch(error => error);
		expect(result).toBe(reason);
		expect(binds).toBe(1);
		expect(servers.every(server => !server.listening)).toBe(true);
		expect(sockets.every(socket => socket.destroyed)).toBe(true);
	}, 5000);

	for (const pair of [2, 5]) for (const point of ["server-constructor", "listen-sync", "connect-sync", "listen-error", "connect-error"] as const) {
		test(`pair${pair} ${point} failure retires every already-prepared pair`, async () => {
			expect(channelModule).not.toBeNull();
			if (!channelModule) return;
			const reason = new Error(`injected ${point} failure`);
			const servers: Server[] = [], sockets: Socket[] = [];
			let serverCalls = 0, connectionCalls = 0, directory = "";
			try {
				const result = await withFixtureDeadline(channelModule.createSupervisorChannels(undefined, {
					createServer(options: ServerOpts) {
						serverCalls++;
						if (point === "server-constructor" && serverCalls === pair) throw reason;
						const server = createServer(options);
						servers.push(server);
						server.once("connection", socket => sockets.push(socket));
						const listen = server.listen.bind(server);
						server.listen = ((...args: Parameters<typeof server.listen>) => {
							if (typeof args[0] === "string") directory = dirname(args[0]);
							if (servers.length === pair) {
								if (point === "listen-sync") throw reason;
								if (point === "listen-error") {
									queueMicrotask(() => server.emit("error", reason));
									return server;
								}
							}
							return listen(...args);
						}) as typeof server.listen;
						return server;
					},
					createConnection(options: IpcNetConnectOpts) {
						connectionCalls++;
						if (point === "connect-sync" && connectionCalls === pair) throw reason;
						const socket = createConnection(options);
						sockets.push(socket);
						if (point === "connect-error" && connectionCalls === pair) {
							queueMicrotask(() => socket.emit("error", reason));
						}
						return socket;
					},
				}).catch(error => error), 1500, new Error(`Unretired ${point} failure`));
				expect(result).toBe(reason);
				expect(servers.every(server => !server.listening)).toBe(true);
				expect(sockets.every(socket => socket.destroyed)).toBe(true);
				expect(existsSync(directory)).toBe(false);
			} finally { await retireNetworkFixture(servers, sockets); }
		}, 5000);
	}

	test("caller-owned channels are paused from creation and dispose every socket/path", async () => {
		expect(channelModule, "caller-owned supervisor channels are not implemented").not.toBeNull();
		if (!channelModule) return;
		const lease = await channelModule.createSupervisorChannels();
		const directory = lease.directory;
		try {
			expect(existsSync(directory)).toBe(false);
			expect(lease.input).toBeDefined();
			expect(lease.stdout).toBeDefined();
			expect(lease.stderr).toBeDefined();
			const children = [lease.childInput, lease.childStdout, lease.childStderr, lease.childControl, lease.childReceipts];
			expect(children.every(socket => socket.isPaused())).toBe(true);
			expect(children.reduce((count, socket) => count + socket.bytesRead, 0)).toBe(0);
		} finally { await lease.dispose(); }
		expect(existsSync(directory)).toBe(false);
		await lease.dispose();
	}, 20000);

	test("caller-owned preparation preserves pre-abort identity without creating a lease", async () => {
		expect(channelModule, "caller-owned supervisor channels are not implemented").not.toBeNull();
		if (!channelModule) return;
		const controller = new AbortController(), reason = new Error("pre-aborted channel preparation");
		controller.abort(reason);
		await expect(channelModule.createSupervisorChannels(controller.signal)).rejects.toBe(reason);
	});
	test("prepared executable and fixture are available without a runtime compiler", async () => {
		const result = await artifacts();
		await access(result.executable);
		await access(result.fixture);
	}, 120000);

	for (const mode of ["stdout", "stderr", "receipts", "receipts-prefilled"] as const) {
		const title = mode === "receipts-prefilled"
			? "native prefilled receipt pipe fails delivery without starting a solver"
			: `native kernel-full ${mode} pipe retains control/deadline responsiveness`;
		test(title, async () => {
			await nativeStall(mode);
		}, 20000);
	}

	test("native receipt stall rejects startup-only exit70 without READY", async () => {
		const { fixture } = await artifacts();
		const workspace = await mkdtemp(join(tmpdir(), "aerotui-stall-startup-negative-"));
		let accepted = false;
		try {
			const helper = join(workspace, "startup-only");
			// A control handshake makes the original false success deterministic:
			// STOP was queued, but no READY or receipt-delivery attempt happened.
			await writeFile(helper, "#!/bin/sh\nIFS= read -r control <&3\nexit 70\n", { mode: 0o700 });
			const run = Bun.spawnSync([fixture, "transport-driver", helper, "receipts"], {
				cwd: workspace, stdin: "ignore", stdout: "pipe", stderr: "pipe",
				timeout: 12000, killSignal: "SIGKILL", maxBuffer: 32768,
				env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color", TMPDIR: workspace, AEROTUI_HOME: workspace },
			});
			expect(run.exitCode, run.stdout.toString()).toBe(1);
			expect(run.signalCode).toBeUndefined();
			expect(run.stdout.length).toBe(0);
			expect(run.stderr.toString()).toContain("driver deadline expired");
			expect(existsSync(join(workspace, "executed"))).toBe(false);
			accepted = true;
		} finally {
			if (accepted) await rm(workspace, { recursive: true, force: true });
		}
	}, 20000);

	test("root zero exit preserves all final stdout/stderr bytes and reaps helper/root", async () => {
		const result = await runCase();
		expect(result.stdout).toBe("fixture\n");
		expect(result.stderr).toBe("fixture-tail\n");
		expect(settled(result.terminal)).toMatchObject({
			reason: "exit", exitCode: 0, signal: null, reaped: 1,
			stdoutBytes: 8, stderrBytes: 13, quiescent: true, drained: true,
		});
		expect(result.frames.map(item => item.event)).toEqual(["ready", "started", "settled"]);
	}, 20000);

	test("large queued input half-close flushes exact echo and final data tails", async () => {
		const input = `${"0123456789abcdef\n".repeat(49152)}stdout-tail\n`;
		expect(Buffer.byteLength(input)).toBeLessThanOrEqual(1048576);
		const result = await runCase({ input, gc: true });
		expect(result.queuedInputBytes).toBeGreaterThan(0);
		expect(result.stdout).toBe(input);
		expect(result.stderr).toBe("fixture-tail\n");
		expect(settled(result.terminal)).toMatchObject({
			reason: "exit", exitCode: 0, reaped: 1, drained: true,
			stdoutBytes: Buffer.byteLength(input), stderrBytes: 13,
		});
	}, 20000);

	test("consumer deferred until helper exit preserves captured bytes and actual data EOF", async () => {
		let release: Promise<void> | undefined;
		let barrier = "";
		try {
			const result = await runCase({ mode: "hold", deferConsumerUntilExit: true, gc: true,
				onStdout(text, workspace) {
					barrier = (barrier + text).slice(-8);
					if (!release && barrier === "holding\n") {
						release = releaseHeldFixture(workspace);
						void release.catch(() => {});
					}
				} });
			expect(result.consumerGate).toMatchObject({ consumptionSettled: false, state: "ready" });
			expect(result.consumerGate!.retainedCodeUnits).toBeGreaterThanOrEqual(8);
			expect(result.stdout).toBe("holding\nfixture\n");
			expect(result.stderr).toBe("fixture-tail\n");
			expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 0, drained: true });
		} finally { await release; }
	}, 20000);

	test("root nonzero exit is protocol data, not a missing receipt", async () => {
		const result = await runCase({ mode: "exit7" });
		expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 7, signal: null, reaped: 1 });
	}, 20000);

	test("adopted setsid worker acknowledges TERM and retires before its own watchdog", async () => {
		const workspace = await mkdtemp(join(tmpdir(), "native-owner-sentinel-"));
		const sentinel = Bun.spawn(["/usr/bin/sleep", "12"], { stdin: "ignore", stdout: "ignore", stderr: "ignore",
			env: { HOME: workspace, PATH: "/usr/bin:/bin", TERM: "xterm-256color",
				TMPDIR: workspace, AEROTUI_HOME: workspace } });
		let accepted = false;
		try {
			const result = await runCase({ mode: "adopted-worker", familyProof: true });
			console.log(JSON.stringify({ adoptedWorkerControl: result.family, terminal: result.terminal, proof: result.proof,
				unrelatedSentinelSurvived: sentinel.exitCode === null }));
			expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 7, signal: null,
				reaped: 2, quiescent: true, drained: true });
			expect(result.family).toMatchObject({ termCount: 1, watchdogExpired: false, retiredIdentity: null });
			expect(sentinel.exitCode).toBeNull();
			expect(result.proof).toMatchObject({ helperExit: { code: 0, signal: null },
				dataEof: [true, true], receiptEof: true, retiredHelperIdentity: null });
			accepted = true;
		} finally {
			sentinel.kill("SIGKILL");
			await withFixtureDeadline(sentinel.exited, 3000, new Error("Sentinel did not retire"));
			if (accepted) await rm(workspace, { recursive: true, force: true });
		}
	}, 20000);

	test("root signal status survives reaping", async () => {
		const result = await runCase({ mode: "signal" });
		expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: null, signal: 15, reaped: 1 });
	}, 20000);

	test("explicit exec failure has no started receipt and retains root wait status", async () => {
		const result = await runCase({ exec: "/nonexistent/aerotui-native-fixture" });
		expect(settled(result.terminal)).toMatchObject({ reason: "exec", exitCode: 127, reaped: 1 });
		expect(result.frames.map(item => item.event)).toEqual(["ready", "settled"]);
	}, 20000);

	for (const fault of ["stdin-dup2", "stdout-dup2", "stderr-dup2", "error-dup2",
		"cloexec", "fallback-getrlimit", "signal-mask"]) {
		test(`pre-exec checked ${fault} reports explicit setup126 without started`, async () => {
			expect(builder?.prepareSupervisorPreexecFault, "missing test-only pre-exec preparation").toBeFunction();
			if (!builder) throw new Error("Missing native supervisor builder");
			const artifact = await builder.prepareSupervisorPreexecFault("bun-linux-x64", fault);
			const result = await runCase({ executable: artifact.executable });
			console.log(JSON.stringify({ preexecFault: fault, artifact, frames: result.frames, proof: result.proof,
				executedMarker: result.marker }));
			expect(settled(result.terminal)).toMatchObject({ reason: "exec", exitCode: 126, signal: null,
				reaped: 1, quiescent: true, drained: true, stdoutBytes: 0, stderrBytes: 0 });
			expect(result.frames.map(item => item.event)).toEqual(["ready", "settled"]);
			expect(result.marker).toBeNull();
			expect(result.proof).toMatchObject({ helperExit: { code: 0, signal: null },
				retiredHelperIdentity: null, dataEof: [true, true], receiptEof: true,
				outputBytes: { stdoutBytes: 0, stderrBytes: 0 } });
		}, 30000);
	}

	test("pre-exec optional close_range fallback succeeds and closes private descriptors", async () => {
		expect(builder?.prepareSupervisorPreexecFault, "missing test-only pre-exec preparation").toBeFunction();
		if (!builder) throw new Error("Missing native supervisor builder");
		const artifact = await builder.prepareSupervisorPreexecFault("bun-linux-x64", "fallback-success");
		const result = await runCase({ executable: artifact.executable, mode: "fds" });
		expect(result.stdout).toBe("private-fds-closed\n");
		expect(result.frames.map(item => item.event)).toEqual(["ready", "started", "settled"]);
		expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 0, reaped: 1, drained: true });
		expect(result.marker).not.toBeNull();
		console.log(JSON.stringify({ preexecFallback: artifact, frames: result.frames, proof: result.proof }));
	}, 30000);

	test("pre-exec legitimate executable exit126 is not classified as setup failure", async () => {
		const result = await runCase({ mode: "exit126" });
		expect(result.marker).not.toBeNull();
		expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 126, signal: null, reaped: 1 });
		expect(result.frames.map(item => item.event)).toEqual(["ready", "started", "settled"]);
		expect(result.proof).toMatchObject({ helperExit: { code: 0, signal: null },
			dataEof: [true, true], receiptEof: true, retiredHelperIdentity: null });
	}, 20000);

	test("STOP wins over START in the same prelaunch control batch", async () => {
		const result = await runCase({ control: "START\nSTOP\n", beforeReady: true });
		expect(settled(result.terminal)).toMatchObject({ reason: "stop", exitCode: null, reaped: 0 });
		expect(result.marker).toBeNull();
	}, 20000);

	test("control EOF forbids launch even with complete input", async () => {
		const result = await runCase({ controlEof: true });
		expect(settled(result.terminal)).toMatchObject({ reason: "stop", reaped: 0 });
		expect(result.marker).toBeNull();
	}, 20000);

	test("STOP while input is unfinished never releases solver code", async () => {
		const result = await runCase({ beforeReady: true, holdInput: true });
		expect(settled(result.terminal)).toMatchObject({ reason: "stop", reaped: 0 });
		expect(result.marker).toBeNull();
	}, 20000);

	test("input without trailing LF is rejected before exec", async () => {
		const result = await runCase({ input: "no-final-newline" });
		expect(settled(result.terminal)).toMatchObject({ reason: "input", reaped: 0 });
		expect(result.marker).toBeNull();
	}, 20000);

	test("unknown control and duplicate START fail closed", async () => {
		for (const control of ["UNKNOWN\n", "START\nSTART\n"]) {
			const result = await runCase({ control, beforeReady: true });
			expect(settled(result.terminal)).toMatchObject({ reason: "protocol", reaped: 0 });
			expect(result.marker).toBeNull();
		}
	}, 20000);

	test("exec cannot inherit control/receipt or other helper descriptors", async () => {
		const result = await runCase({ mode: "fds" });
		expect(result.stdout).toBe("private-fds-closed\n");
		expect(settled(result.terminal)).toMatchObject({ exitCode: 0, reason: "exit" });
	}, 20000);

	test("prelaunch timeout with open input is finite and launches no solver", async () => {
		const result = await runCase({ timeout: 100, holdInput: true });
		expect(settled(result.terminal)).toMatchObject({ reason: "timeout", reaped: 0 });
		expect(result.marker).toBeNull();
	}, 20000);

	test("inherited channel copies close without shutting down delayed control or receipt traffic", async () => {
		const result = await runCase({ gc: true, inspectDescriptors: true });
		expect(result.stdout).toBe("fixture\n");
		expect(settled(result.terminal)).toMatchObject({ reason: "exit", exitCode: 0, drained: true });
	}, 20000);

	test("fixed sequential early exits retain actual receipt EOF across procfs reads and collection", async () => {
		const first = await runCase({ beforeReady: true, gc: true });
		const second = await runCase({ timeout: 100, holdInput: true, gc: true });
		const third = await runCase({ controlEof: true, gc: true });
		expect([first, second, third].map(result => settled(result.terminal).reason)).toEqual(["stop", "timeout", "stop"]);
		expect([first.marker, second.marker, third.marker]).toEqual([null, null, null]);
	}, 20000);

	test("later job exit and collection cannot strand channels of a still-live first job", async () => {
		await artifacts();
		const holding = Promise.withResolvers<string>();
		let text = "", firstFinished = false, workspace: string | undefined;
		const first = runCase({ mode: "hold", onStdout(chunk, directory) {
			text += chunk;
			workspace = directory;
			if (text.includes("holding\n")) holding.resolve(directory);
		} }).then(result => { firstFinished = true; return result; });
		void first.catch(() => {});
		try {
			const directory = await withFixtureDeadline(holding.promise, 1000, new Error("Missing live fixture barrier"));
			const marker = await readFile(join(directory, "executed"), "utf8");
			const firstRoot = Number(marker.trim());
			expect(await identity(firstRoot)).not.toBeNull();
			const second = await runCase({ controlEof: true, gc: true });
			expect(settled(second.terminal)).toMatchObject({ reason: "stop", reaped: 0 });
			expect(firstFinished).toBe(false);
			expect(await identity(firstRoot)).not.toBeNull();
			await writeFile(join(directory, "release"), "release\n", { flag: "wx" });
			const completed = await first;
			expect(completed.stdout).toBe("holding\nfixture\n");
			expect(settled(completed.terminal)).toMatchObject({
				reason: "exit", exitCode: 0, reaped: 1, drained: true,
			});
		} finally {
			if (!firstFinished && workspace) {
				await releaseHeldFixture(workspace);
			}
			await first.catch(() => {});
		}
	}, 20000);
});
