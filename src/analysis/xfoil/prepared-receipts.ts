import type { Readable } from "node:stream";
import { SupervisorProtocolError, SupervisorReceiptDecoder, type TerminalReceipt } from "../../integrations/native-supervisor-protocol";

/** The launcher supplies object identity; ABI1 READY itself has no PID. */
export interface XfoilPreparedHelper {
	readonly pid: number;
}

export interface XfoilPreparedReceiptSource {
	readonly helper: XfoilPreparedHelper;
	readonly stream: Readable;
}

/** Observe READY and actual terminal EOF on the same helper's receipt stream. */
export function observePreparedXfoilReceipts(
	helper: XfoilPreparedHelper,
	source: XfoilPreparedReceiptSource | undefined,
	timeoutMs: number | undefined,
	requestStop: () => void | Promise<void>,
) {
	const readiness = Promise.withResolvers<void>();
	const completion = Promise.withResolvers<TerminalReceipt>();
	void readiness.promise.catch(() => {});
	void completion.promise.catch(() => {});
	let failure: Error | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let ready = false, committed = false, terminal = false, ended = false, listening = false;

	const fail = (error: Error) => {
		if (failure) return;
		failure = error;
		clearTimeout(timer);
		readiness.reject(error);
		completion.reject(error);
		try { void requestStop()?.catch(() => {}); }
		catch { /* The receipt error is primary; STOP acknowledgement is not proof. */ }
	};
	const decoder = new SupervisorReceiptDecoder(receipt => {
		if (receipt.event === "ready") {
			ready = true;
			clearTimeout(timer);
			readiness.resolve();
		} else if (receipt.event === "started") {
			if (!committed) throw new SupervisorProtocolError("STARTED before parent START");
		} else {
			terminal = true;
			clearTimeout(timer);
			if (!ready) readiness.reject(new SupervisorProtocolError("terminal receipt before READY"));
		}
	});
	const data = (chunk: unknown) => {
		if (failure) return; // Keep draining the owned stream after a protocol failure.
		try {
			if (!(chunk instanceof Uint8Array)) throw new SupervisorProtocolError("receipt stream must contain bytes");
			decoder.push(chunk);
		} catch (cause) { fail(cause as Error); }
	};
	const end = () => {
		ended = true;
		if (failure) return;
		try { completion.resolve(decoder.finish()); }
		catch (cause) {
			fail(ready ? cause as Error : new SupervisorProtocolError("receipt EOF before READY"));
		}
	};
	const error = (cause: Error) => fail(cause);
	const removeListeners = () => {
		if (!listening || !source) return;
		listening = false;
		source.stream.off("data", data);
		source.stream.off("end", end);
		source.stream.off("error", error);
		source.stream.off("close", close);
	};
	const close = () => {
		removeListeners();
		if (!ended) fail(new SupervisorProtocolError("receipt stream closed without EOF"));
	};
	const assertReady = () => {
		if (failure) throw failure;
		if (!ready || terminal || ended || committed) throw new SupervisorProtocolError("no live READY permission to START");
	};

	if (!source || source.helper !== helper) {
		fail(new SupervisorProtocolError(source ? "READY source belongs to a different helper" : "missing helper READY source"));
	} else if (source.stream.destroyed || source.stream.readableEnded) {
		fail(new SupervisorProtocolError("receipt stream unavailable before READY"));
	} else {
		const budget = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(5000, timeoutMs!)) : 5000;
		timer = setTimeout(() => fail(new SupervisorProtocolError("deadline before READY")), budget);
		listening = true;
		source.stream.on("error", error);
		source.stream.once("end", end);
		source.stream.once("close", close);
		source.stream.on("data", data);
	}
	return {
		ready: readiness.promise,
		terminal: completion.promise,
		assertReady,
		commitStart(start: () => undefined) {
			assertReady();
			committed = true;
			return start();
		},
		detach() {
			removeListeners();
			fail(new SupervisorProtocolError("receipt observation detached at shutdown"));
		},
	};
}
