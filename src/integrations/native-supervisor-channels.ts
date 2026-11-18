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
		if (closing) socket.destroy();
		return socket;
	}
	async function closeSockets(selected: readonly Socket[]) {
		for (const socket of selected) socket.destroy();
		await Promise.all(selected.map(socket => closures.get(socket)!));
	}
	let disposal: Promise<void> | undefined;
	let directoryRemoved = false;
	function dispose(): Promise<void> {
		return disposal ??= (async () => {
			closing = true;
			for (const cancel of pendingEvents) {
				cancel(signal.aborted ? signal.reason : new Error("Channel preparation closed"));
			}
			for (const entry of servers) entry.close();
			for (const socket of sockets) socket.destroy();
			// Keep the accept guards until every listener has retired. They
			// destroy late sockets; only then is the closure set complete.
			await Promise.all(servers.map(entry => entry.closed));
			await Promise.all(closures.values());
			if (!directoryRemoved) await rm(directory, { recursive: true, force: true });
		})();
	}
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
		let closeRequested = false, acceptedOnce = false;
		const onConnection = (socket: Socket) => {
			track(socket);
			if (closing || acceptedOnce) {
				socket.destroy();
				if (closing) accepted.reject(signal.aborted ? signal.reason : new Error("Channel preparation closed"));
			} else { acceptedOnce = true; accepted.resolve(socket); }
		};
		const onError = (error: Error) => accepted.reject(error);
		const retired = () => {
			server.off("close", retired);
			server.off("connection", onConnection);
			server.off("error", onError);
			accepted.reject(signal.aborted ? signal.reason : new Error("Channel listener closed"));
			terminal.resolve();
		};
		const entry = { closed: terminal.promise, close() {
			if (closeRequested) return;
			closeRequested = true;
			server.close(error => {
				if (error && (error as NodeJS.ErrnoException).code === "ERR_SERVER_NOT_RUNNING") retired();
				else if (error) terminal.reject(error);
			});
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
		await rm(directory, { recursive: true });
		directoryRemoved = true;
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
		await dispose();
		throw error;
	}
}
