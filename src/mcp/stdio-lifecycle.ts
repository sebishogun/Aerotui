import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { JSONRPCMessage, RequestId } from "@modelcontextprotocol/sdk/types.js";
import type { Readable, Writable } from "node:stream";

/** Keep client IDs intact on the wire while giving the pinned SDK non-falsy,
 * unique request IDs. The SDK owns validation, cancellation and handler cleanup. */
export class OwnedStdioServerTransport extends StdioServerTransport {
	private readonly requests = new Map<RequestId, number>();
	private readonly clients = new Map<number, RequestId>();
	private nextId = 1;
	private started = false;
	private closed = false;
	private writes = 0;
	private awaitingWriteError = false;
	private outputErrorSeen = false;
	private readonly pendingWrites = new Set<(error: Error) => void>();
	private readonly inputClosed = (): void => { void this.close().catch(error => this.onerror?.(error)); };
	private readonly outputFailed = (error: Error): void => {
		this.outputErrorSeen = true;
		this.awaitingWriteError = false;
		this.inputClosed();
		this.releaseOutputListeners();
		this.onerror?.(error);
	};
	private readonly outputClosed = (): void => {
		this.awaitingWriteError = false;
		this.inputClosed();
		this.releaseOutputListeners();
	};

	constructor(private readonly input: Readable = process.stdin, private readonly output: Writable = process.stdout) {
		super(input, output);
	}

	override async start(): Promise<void> {
		if (this.started || this.closed) throw new Error("MCP transport cannot be restarted");
		this.started = true;
		const receive = this.onmessage;
		this.onmessage = message => {
			if (this.closed) return;
			if ("method" in message && "id" in message) {
				if (this.requests.has(message.id) || !Number.isSafeInteger(this.nextId)) {
					this.onerror?.(new Error("Duplicate active MCP request ID or exhausted request counter"));
					this.inputClosed();
					return;
				}
				const internal = this.nextId++;
				this.requests.set(message.id, internal);
				this.clients.set(internal, message.id);
				receive?.({ ...message, id: internal });
			} else if ("method" in message && message.method === "notifications/cancelled") {
				const client = message.params?.requestId;
				if (typeof client !== "string" && typeof client !== "number") return;
				const internal = this.requests.get(client);
				if (internal === undefined) return; // An unknown client ID cannot target an internal request.
				this.requests.delete(client);
				this.clients.delete(internal);
				receive?.({ ...message, params: { ...message.params, requestId: internal } });
			} else receive?.(message); // Includes responses to server-originated requests.
		};
		this.input.once("end", this.inputClosed);
		this.input.once("close", this.inputClosed);
		this.input.once("error", this.inputClosed);
		this.output.on("close", this.outputClosed);
		this.output.on("error", this.outputFailed);
		try {
			await super.start();
			if (this.input.readableEnded || this.input.destroyed || this.output.destroyed || this.output.writableEnded) await this.close();
		} catch (error) { await this.close(); throw error; }
	}

	private releaseOutputListeners(): void {
		// Failed write callbacks precede the stream's error event. Keep its owner
		// through that event even when stdin has already closed the protocol.
		if (!this.closed || this.writes > 0 || this.awaitingWriteError) return;
		this.output.off("close", this.outputClosed);
		this.output.off("error", this.outputFailed);
	}

	override async send(message: JSONRPCMessage): Promise<void> {
		if (this.closed || this.output.destroyed || this.output.writableEnded) throw new Error("MCP transport is closed");
		if ("id" in message && message.id !== undefined && !("method" in message)) {
			if (typeof message.id !== "number" || !this.clients.has(message.id)) return; // Cancelled late response.
			const client = this.clients.get(message.id)!;
			this.clients.delete(message.id);
			this.requests.delete(client);
			message = { ...message, id: client };
		}
		const json = serializeMessage(message);
		await new Promise<void>((resolve, reject) => {
			this.writes++;
			this.pendingWrites.add(reject);
			try {
				this.output.write(json, error => {
					this.writes--;
					this.pendingWrites.delete(reject);
					if (error) {
						this.awaitingWriteError = !this.outputErrorSeen;
						reject(error);
						this.inputClosed();
					} else resolve();
					this.releaseOutputListeners();
				});
			} catch (error) {
				this.writes--;
				this.pendingWrites.delete(reject);
				reject(error);
				this.inputClosed();
				this.releaseOutputListeners();
			}
		});
	}

	override async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		this.input.off("end", this.inputClosed);
		this.input.off("close", this.inputClosed);
		this.input.off("error", this.inputClosed);
		this.requests.clear();
		this.clients.clear();
		for (const reject of this.pendingWrites) reject(new Error("MCP transport closed during output"));
		this.pendingWrites.clear();
		this.releaseOutputListeners();
		await super.close(); // Protocol onclose aborts every SDK-owned request.
	}
}
