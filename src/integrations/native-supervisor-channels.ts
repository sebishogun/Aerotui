/** Preparation-owned Unix channels. No sockets or files are created on import. */
import { createConnection, createServer, type Socket, type Server, type ServerOpts, type IpcNetConnectOpts } from "node:net";
import { lstat, mkdtemp, realpath, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { EventEmitter } from "node:events";

export interface SupervisorChannels {
	readonly directory: string;
	readonly input: Socket;
	readonly stdout: Socket;
	readonly stderr: Socket;
	readonly control: Socket;
	readonly receipts: Socket;
	readonly childInput: Socket;
	readonly childStdout: Socket;
	readonly childStderr: Socket;
	readonly childControl: Socket;
	readonly childReceipts: Socket;
	/** Call only after spawn has inherited all five child endpoints. Never calls end(). */
	releaseChildEnds(): Promise<void>;
	dispose(): Promise<void>;
}

/** A failed preparation owns resources, not an executable child or native proof. */
export type SupervisorChannelDirectoryState = "present" | "removing" | "removed" | "retained" | "failed";
export interface SupervisorChannelPreparationResources {
	readonly directory: string;
	/** In-flight removal is owned across passes; it is not a retention promise. */
	readonly directoryState: SupervisorChannelDirectoryState;
	/** Actual listener/socket closure only; retained directory evidence is separate. */
	readonly retired: Promise<void>;
	/** One bounded pass. Concurrent callers share it; failed requests may be retried explicitly. */
	retire(): Promise<void>;
}

export class SupervisorChannelPreparationError extends Error {
	readonly kind = "channel-preparation";
	constructor(cause: unknown, readonly cleanupError: unknown,
		readonly resources: SupervisorChannelPreparationResources) {
		super("Supervisor channel preparation retained resources", { cause });
		this.name = "SupervisorChannelPreparationError";
	}
}

async function waitFor<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted();
	let abort: (() => void) | undefined;
	try {
		return await Promise.race([pending, new Promise<never>((_, reject) => {
			abort = () => reject(signal.reason);
			signal.addEventListener("abort", abort, { once: true });
			if (signal.aborted) abort();
		})]);
	} finally { if (abort) signal.removeEventListener("abort", abort); }
}

export interface SupervisorChannelNetwork {
	createServer(options: ServerOpts): Server;
	createConnection(options: IpcNetConnectOpts): Socket;
}
const defaultNetwork: SupervisorChannelNetwork = { createServer, createConnection };

export async function createSupervisorChannels(
	requestSignal?: AbortSignal, network: SupervisorChannelNetwork = defaultNetwork,
): Promise<SupervisorChannels> {
	requestSignal?.throwIfAborted();
	if (process.platform !== "linux") throw new Error("Owned supervisor channels require Linux");
	const failedPreparation = new AbortController();
	const signal = AbortSignal.any([AbortSignal.timeout(5000), failedPreparation.signal,
		...(requestSignal ? [requestSignal] : [])]);
	// Deliberately independent of a potentially >103-byte caller TMPDIR/workspace.
	const temporaryRoot = "/tmp";
	const rootStat = await lstat(temporaryRoot);
	if (!rootStat.isDirectory() || rootStat.isSymbolicLink()
		|| (rootStat.uid !== 0 && rootStat.uid !== process.getuid!())
		|| ((rootStat.mode & 0o022) !== 0 && !(rootStat.uid === 0 && (rootStat.mode & 0o1000)))) {
		throw new Error("Unsafe supervisor channel temporary root");
	}
	signal.throwIfAborted();
	const directory = await mkdtemp(join(await realpath(temporaryRoot), "aerotui-xfs-"));
	const sockets: Socket[] = [], servers: { closed: Promise<void>; close(): void }[] = [];
	const closures = new Map<Socket, Promise<void>>();
	const pendingEvents = new Set<(error: unknown) => void>();
	let closing = false, preparing = true;
	let cleanupFailureRecorded = false, cleanupError: unknown;
	let retainDirectory = false, directoryRemoved = false;
	let directoryState: SupervisorChannelDirectoryState = "present";
	let directoryRemoval: Promise<void> | undefined;
	const physicallyRetired = Promise.withResolvers<void>();
	let retirementWaitStarted = false;
	let activePass: { promise: Promise<void>; fail(error: unknown): void } | undefined;
	function cleanupFailed(error: unknown) {
		if (!cleanupFailureRecorded) {
			cleanupFailureRecorded = true;
			cleanupError = error;
		}
		retainDirectory = true;
		if (directoryState === "present") directoryState = "retained";
		activePass?.fail(error);
	}
	function removeDirectory(force: boolean): Promise<void> {
		if (directoryRemoval) return directoryRemoval;
		directoryState = "removing";
		directoryRemoval = (async () => {
			try {
				await rm(directory, force ? { recursive: true, force: true } : { recursive: true });
				directoryRemoved = true;
				directoryState = "removed";
			} catch (error) {
				directoryState = "failed";
				throw error;
			}
		})();
		void directoryRemoval.catch(() => {});
		return directoryRemoval;
	}
	function destroy(socket: Socket) {
		try { socket.destroy(); }
		catch (error) { cleanupFailed(error); }
	}
	function channelFailed(error: unknown) {
		if (preparing && !closing) failedPreparation.abort(error);
	}
	function track(socket: Socket): Socket {
		if (closures.has(socket)) return socket;
		sockets.push(socket);
		closures.set(socket, new Promise<void>(accept => socket.once("close", () => {
			channelFailed(new Error("Supervisor channel closed before handoff"));
			accept();
		})));
		// Individual waits still reject on errors; retained sockets cannot emit
		// unhandled events during disposal after a different setup stage failed.
		socket.on("error", channelFailed);
		socket.once("end", () => channelFailed(new Error("Supervisor channel ended before handoff")));
		// Accept can already be queued when cancellation stops the listener.
		// Late children belong to this same owner, not a completed snapshot.
		if (closing) destroy(socket);
		return socket;
	}
	async function closeSockets(selected: readonly Socket[]) {
		for (const socket of selected) socket.destroy();
		await Promise.all(selected.map(socket => closures.get(socket)!));
	}
	let disposal: Promise<void> | undefined;
	function retirementPass(bounded: boolean): Promise<void> {
		if (activePass) return activePass.promise;
		const result = Promise.withResolvers<void>(), failure = Promise.withResolvers<never>();
		const pass = { promise: result.promise, fail: failure.reject };
		activePass = pass;
		// Install every rejection observer and the finite deadline BEFORE close/
		// destroy methods can invoke a callback or throw synchronously.
		const timer = bounded ? setTimeout(() => {
			cleanupFailed(new Error("Supervisor channel retirement deadline exceeded"));
		}, 1000) : undefined;
		const completion = physicallyRetired.promise.then(async () => {
			// A timed-out pass still owns a removal it already started. Neither
			// retention nor a successor may skip an outstanding/failed operation.
			if (directoryRemoval) await directoryRemoval;
			else if (!directoryRemoved && !retainDirectory) await removeDirectory(true);
		});
		void Promise.race([completion, failure.promise]).then(() => {
			if (timer !== undefined) clearTimeout(timer);
			if (activePass === pass) activePass = undefined;
			result.resolve();
		}, error => {
			cleanupFailed(error);
			if (timer !== undefined) clearTimeout(timer);
			if (activePass === pass) activePass = undefined;
			result.reject(error);
		});
		closing = true;
		for (const cancel of pendingEvents) {
			try { cancel(signal.aborted ? signal.reason : new Error("Channel preparation closed")); }
			catch (error) { cleanupFailed(error); }
		}
		for (const entry of servers) {
			try { entry.close(); }
			catch (error) { cleanupFailed(error); }
		}
		for (const socket of sockets) destroy(socket);
		if (!retirementWaitStarted) {
			retirementWaitStarted = true;
			void (async () => {
				// Listener retirement ends allocation. Only then is the closure
				// registry complete, including any accept queued before cancellation.
				await Promise.all(servers.map(entry => entry.closed));
				await Promise.all(closures.values());
				physicallyRetired.resolve();
			})().catch(cleanupFailed);
		}
		return result.promise;
	}
	function retire(): Promise<void> { return retirementPass(true); }
	// Successful leases retain their previous physical-disposal lifetime; the
	// fixture's existing outer retirement budget governs post-spawn publication.
	function dispose(): Promise<void> { return disposal ??= retirementPass(preparing); }
	function waitEvent(source: EventEmitter, event: string): Promise<void> {
		return new Promise<void>((accept, reject) => {
			const clear = () => {
				source.off(event, done); source.off("error", failed); source.off("close", ended);
				pendingEvents.delete(failed);
			};
			const done = () => { clear(); accept(); };
			const failed = (error: unknown) => { clear(); reject(error); };
			const ended = () => failed(signal.aborted ? signal.reason : new Error(`Channel closed before ${event}`));
			source.once(event, done);
			source.once("error", failed);
			source.once("close", ended);
			pendingEvents.add(failed);
		});
	}
	async function pair(name: string): Promise<readonly [Socket, Socket]> {
		const path = join(directory, name);
		if (Buffer.byteLength(path) > 103) throw new Error("Supervisor Unix channel path exceeds 103 bytes");
		const server = network.createServer({ pauseOnConnect: true, allowHalfOpen: true });
		server.maxConnections = 1;
		const terminal = Promise.withResolvers<void>(), accepted = Promise.withResolvers<Socket>();
		let closeRequested = false, acceptedOnce = false, listenerClosed = false;
		const onConnection = (socket: Socket) => {
			track(socket);
			if (closing || acceptedOnce) {
				destroy(socket);
				if (closing) accepted.reject(signal.aborted ? signal.reason : new Error("Channel preparation closed"));
			} else { acceptedOnce = true; accepted.resolve(socket); }
		};
		const onError = (error: Error) => accepted.reject(error);
		const retired = () => {
			if (listenerClosed) return;
			listenerClosed = true;
			server.off("close", retired);
			server.off("connection", onConnection);
			server.off("error", onError);
			accepted.reject(signal.aborted ? signal.reason : new Error("Channel listener closed"));
			terminal.resolve();
		};
		const entry = { closed: terminal.promise, close() {
			if (closeRequested || listenerClosed) return;
			closeRequested = true;
			const failed = (error: unknown) => {
				closeRequested = false;
				if (closing) cleanupFailed(error);
				else channelFailed(error);
			};
			try {
				server.close(error => {
					if (error !== undefined && error !== null) {
						let notRunning = false;
						try { notRunning = (error as NodeJS.ErrnoException).code === "ERR_SERVER_NOT_RUNNING"; } catch { /* Opaque errors remain opaque. */ }
						if (notRunning && !server.listening) retired();
						else failed(error);
					}
				});
			} catch (error) {
				closeRequested = false;
				if (closing) cleanupFailed(error);
				else throw error;
			}
		} };
		servers.push(entry);
		server.on("connection", onConnection);
		server.on("error", onError);
		server.once("close", retired);
		void accepted.promise.catch(() => {});
		const listening = waitEvent(server, "listening");
		void listening.catch(() => {});
		signal.throwIfAborted();
		server.listen(path);
		await waitFor(listening, signal);
		signal.throwIfAborted();
		const parent = track(network.createConnection({ path }));
		const connected = waitEvent(parent, "connect");
		const [child] = await waitFor(Promise.all([accepted.promise, connected]), signal);
		if (!child.isPaused() || child.bytesRead !== 0) throw new Error("Child channel consumed bytes before handoff");
		entry.close();
		try { await unlink(path); }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
		signal.throwIfAborted();
		return [parent, child] as const;
	}
	try {
		const stat = await lstat(directory);
		if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid!()
			|| (stat.mode & 0o7777) !== 0o700 || await realpath(directory) !== directory) {
			throw new Error("Unsafe supervisor channel directory");
		}
		const [control, childControl] = await pair("control");
		const [receipts, childReceipts] = await pair("receipts");
		const [input, childInput] = await pair("input");
		const [stdout, childStdout] = await pair("stdout");
		const [stderr, childStderr] = await pair("stderr");
		signal.throwIfAborted();
		// Successful leases retain no filesystem work for release/app shutdown.
		await removeDirectory(false);
		signal.throwIfAborted();
		if (sockets.some(socket => socket.destroyed || socket.readableEnded || socket.writableEnded)) {
			throw new Error("Supervisor channel closed before handoff");
		}
		preparing = false;
		const childEnds = [childInput, childStdout, childStderr, childControl, childReceipts];
		return { directory, input, stdout, stderr, control, receipts,
			childInput, childStdout, childStderr, childControl, childReceipts,
			releaseChildEnds: () => closeSockets(childEnds), dispose };
	} catch (error) {
		try { await dispose(); }
		catch {
			// Keep the complete registry and real-close waits reachable even when
			// the operation failed or its deadline expired. Never replace cause.
			throw new SupervisorChannelPreparationError(error, cleanupError, {
				directory, get directoryState() { return directoryState; },
				retired: physicallyRetired.promise, retire,
			});
		}
		throw error;
	}
}
