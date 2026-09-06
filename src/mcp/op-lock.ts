/**
 * Same-process serialization primitive for MCP handlers that share state
 * (vault ops, VSP session model). Each op runs only after the previous one
 * settles — success or failure — so overlapping requests never interleave
 * their shared-state mutations/reads. Separate lock instances are independent,
 * so the vault chain never blocks the VSP chain or vice versa.
 *
 * Bounded queue wait: a queued request that waits longer than the lock's
 * `waitTotalMs` policy rejects (busy) immediately — but its chain slot stays
 * in line behind the running operation and is SKIPPED when the turn arrives.
 * Serialization is never released while the running operation is unsettled:
 * later tickets remain chained behind it and never run concurrently. The wait
 * policy bounds only the QUEUE; a running operation is never interrupted (it
 * retains its own internal cancellation bounds).
 */
import { OP_LOCK_DEFAULT_WAIT_MS } from "./op-lock-policy";

export interface OpLockOptions {
	/** Max time a queued request waits for its turn before rejecting (per-lock policy). */
	waitTotalMs?: number;
}

export interface OpLock {
	/**
	 * Run `fn` after every previously submitted op has settled. The returned
	 * promise resolves/rejects with fn's own outcome; a failure never wedges
	 * the chain. If the queue wait exceeds the lock's waitTotalMs the promise
	 * rejects with a timeout error and the ticket is skipped when its turn
	 * arrives (its fn never runs).
	 */
	withLock<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>;
}

export function createOpLock(opts: OpLockOptions = {}): OpLock {
	const waitTotalMs = opts.waitTotalMs ?? OP_LOCK_DEFAULT_WAIT_MS;
	let chain: Promise<unknown> = Promise.resolve();
	return {
		withLock<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
			if (signal?.aborted) return Promise.reject(signal.reason);
			let started = false;
			let timedOut = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let settle: (result: { ok: true; value: T } | { ok: false; error: unknown }) => void;

			const ticket = new Promise<T>((resolve, reject) => {
				settle = (result) => {
					if (result.ok) resolve(result.value);
					else reject(result.error);
				};
			});
			const abort = () => {
				if (started || timedOut) return;
				timedOut = true;
				if (timer !== undefined) clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
				settle({ ok: false, error: signal?.reason });
			};
			signal?.addEventListener("abort", abort, { once: true });

			const run = chain.then(async () => {
				signal?.removeEventListener("abort", abort);
				if (timedOut) return undefined as T; // skipped — already rejected to its caller
				started = true;
				if (timer !== undefined) clearTimeout(timer);
				return await fn();
			});
			// Wire the slot into BOTH the chain and the ticket; the ticket settles
			// exactly once (a later timer fire after the slot started is a no-op).
			run.then(
				(value) => settle({ ok: true, value: value as T }),
				(error) => settle({ ok: false, error }),
			);
			chain = run.then(
				() => undefined,
				() => undefined,
			);

			if (Number.isFinite(waitTotalMs)) {
				timer = setTimeout(() => {
					if (!started) {
						signal?.removeEventListener("abort", abort);
						timedOut = true;
						settle({ ok: false, error: new Error(`Timed out waiting ${waitTotalMs}ms for the shared-state lock`) });
					}
				}, waitTotalMs);
			}
			return ticket;
		},
	};
}

export default createOpLock;
