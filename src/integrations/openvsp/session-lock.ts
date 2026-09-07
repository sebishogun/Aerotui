/**
 * Session lock — OS-managed cross-process lock via Bun SQLite (F1).
 *
 * Every OpenVSP bridge call spawns a fresh Python subprocess that READS and
 * WRITES the shared session model. Overlapping calls — the TUI and the MCP
 * server sharing one AEROTUI_HOME, or two concurrent requests in one process —
 * would interleave their reads/writes (torn file, last-writer clobber).
 *
 * Protocol: ONE SQLite write transaction IS the lock.
 * - Each acquisition opens its OWN connection to a private lock DB under
 *   getVSPTempDir() (0700 owner-private, honors AEROTUI_HOME — the same
 *   symlink/private-path policy as every other VSP artifact).
 * - busy_timeout=0: a contended BEGIN IMMEDIATE fails instantly with
 *   SQLITE_BUSY (never blocks the event loop), and the acquire loop polls with
 *   an async Bun.sleep until the bounded deadline, then throws the busy error.
 * - Every contender uses the same write transaction. The transaction is held
 *   across the op; COMMIT (success) / ROLLBACK (throw) + connection close
 *   happen in finally — closing a connection with an open transaction also
 *   rolls it back, so an exception or abort can never leave a lock held.
 * - Initialization (CREATE TABLE IF NOT EXISTS) runs INSIDE the acquired
 *   transaction: concurrent fresh-dir acquisition races serialize on the same
 *   write lock, and the DDL is idempotent.
 * - Process death needs NO protocol: SQLite rolls the dead transaction back
 *   automatically (hot-journal recovery on the next access) and the OS closes
 *   the file — there is no stale PID/token/mtime bookkeeping to get wrong.
 * - Non-BUSY SQLite errors (CANTOPEN, READONLY, …) surface immediately.
 */
import { Database } from "bun:sqlite";

/** Poll interval while a slot is contended (injectable short wait for tests). */
export const SESSION_LOCK_WAIT_MS = 50;
/** Maximum time a waiter waits for a legit holder before erroring. */
export const SESSION_LOCK_WAIT_TOTAL_MS = 5 * 60 * 1000;

export const SESSION_LOCK_BUSY_ERROR =
	"OpenVSP session is busy: another AeroTUI process holds the session model lock.";

export interface SessionLockOptions {
	/** Lock DB path, or a resolver (call-time — honors per-call data dirs). */
	lockPath: string | (() => string);
	/** Poll interval while waiting (injectable short wait for tests). */
	waitMs?: number;
	/** Bounded total wait before the busy error (injectable for tests). */
	waitTotalMs?: number;
	/** Operation-specific explanation when this lock is reused by another setup. */
	busyError?: string;
}

/** A held lock. `release()` commits; `rollback()` rolls back (both close the connection). */
export interface SessionLockHandle {
	release(): void;
	rollback(): void;
}

export interface SessionFileLock {
	/** Acquire (bounded async poll), run fn, COMMIT/ROLLBACK + close in finally. */
	withLock<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>;
	/** Acquire the lock; returns a handle that releases it. */
	acquire(signal?: AbortSignal): Promise<SessionLockHandle>;
}

function isBusy(e: unknown): boolean {
	return (e as { code?: string }).code === "SQLITE_BUSY";
}

function closeIdempotent(db: Database): void {
	try {
		db.close();
	} catch {
		/* already closed */
	}
}

export function createSessionFileLock(opts: SessionLockOptions): SessionFileLock {
	const waitMs = opts.waitMs ?? SESSION_LOCK_WAIT_MS;
	const waitTotalMs = opts.waitTotalMs ?? SESSION_LOCK_WAIT_TOTAL_MS;
	const resolvePath = () => (typeof opts.lockPath === "function" ? opts.lockPath() : opts.lockPath);

	async function acquire(signal?: AbortSignal): Promise<SessionLockHandle> {
		const deadline = Date.now() + waitTotalMs;
		for (;;) {
			signal?.throwIfAborted();
			const db = new Database(resolvePath(), { create: true });
			// Never block the event loop on contention — every poll is an
			// explicit async retry instead of a busy-timeout wait.
			db.exec("PRAGMA busy_timeout = 0;");
			try {
				db.exec("BEGIN IMMEDIATE");
			} catch (e) {
				closeIdempotent(db);
				if (!isBusy(e)) throw e; // CANTOPEN/READONLY/… — surface immediately
				if (Date.now() >= deadline) throw new Error(opts.busyError ?? SESSION_LOCK_BUSY_ERROR);
				await Bun.sleep(waitMs);
				continue;
			}
			// Init under the acquired write lock: concurrent fresh-dir races are
			// serialized by the same transaction; IF NOT EXISTS is idempotent.
			try {
				db.exec(
					"CREATE TABLE IF NOT EXISTS vsp_session_lock (id INTEGER PRIMARY KEY CHECK (id = 1), holder TEXT);",
				);
			} catch (e) {
				closeIdempotent(db); // close rolls the open transaction back
				throw e;
			}
			return {
				release: () => {
					try {
						db.exec("COMMIT");
					} catch {
						/* already rolled back / closed */
					}
					closeIdempotent(db);
				},
				rollback: () => {
					try {
						db.exec("ROLLBACK");
					} catch {
						/* no open transaction / already closed */
					}
					closeIdempotent(db);
				},
			};
		}
	}

	return {
		withLock: async <T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
			const handle = await acquire(signal);
			try {
				signal?.throwIfAborted();
				return await fn();
			} catch (e) {
				// Roll the transaction back BEFORE releasing: a thrown op must
				// leave no held lock and no committed side effects.
				handle.rollback();
				throw e;
			} finally {
				handle.release(); // no-op after rollback — close is idempotent
			}
		},
		acquire,
	};
}

export default createSessionFileLock;
