/**
 * F1: same-process serialization for shared-state MCP handlers (vault, VSP).
 *
 * MCP requests dispatch concurrently; vault ops and VSP session mutations/reads
 * (shared currentModel + session .vsp3) must run one-at-a-time in submission
 * order. createOpLock is the primitive: a promise chain where each op runs
 * only after the previous one settles — including failures.
 */
import { describe, expect, test } from "bun:test";
import { createOpLock } from "../../mcp/op-lock";

describe("createOpLock", () => {
	test("cancelled queue tickets settle promptly without releasing the active slot", async () => {
		const lock = createOpLock();
		let release!: () => void;
		const gate = new Promise<void>(resolve => { release = resolve; });
		const active = lock.withLock(() => gate);
		const controller = new AbortController();
		const order: string[] = [];
		const cancelled = lock.withLock(async () => { order.push("cancelled"); }, controller.signal);
		const later = lock.withLock(async () => { order.push("later"); });
		controller.abort();
		try {
			const outcome = await Promise.race([cancelled.then(() => "resolved", () => "cancelled"), Bun.sleep(100).then(() => "waiting")]);
			expect(outcome).toBe("cancelled");
			expect(order).toEqual([]);
		} finally { release(); await Promise.allSettled([active, cancelled, later]); }
		expect(order).toEqual(["later"]);
	});
	test("runs overlapping operations in submission order", async () => {
		const lock = createOpLock();
		const order: string[] = [];
		const slow = lock.withLock(async () => {
			await Bun.sleep(60);
			order.push("slow");
		});
		const fast = lock.withLock(async () => {
			order.push("fast");
		});
		await Promise.all([slow, fast]);
		expect(order).toEqual(["slow", "fast"]);
	});

	test("an operation submitted while one is in flight waits for it", async () => {
		const lock = createOpLock();
		const order: string[] = [];
		const first = lock.withLock(async () => {
			order.push("first-start");
			await Bun.sleep(40);
			order.push("first-end");
		});
		const second = lock.withLock(async () => {
			order.push("second-start");
		});
		await Promise.all([first, second]);
		expect(order).toEqual(["first-start", "first-end", "second-start"]);
	});

	test("a failing operation does not wedge the chain, and errors stay with their caller", async () => {
		const lock = createOpLock();
		const order: string[] = [];
		const failing = lock.withLock(async () => {
			order.push("fail");
			throw new Error("boom");
		});
		const after = lock.withLock(async () => {
			order.push("after");
			return "ok";
		});
		await expect(failing).rejects.toThrow("boom");
		await expect(after).resolves.toBe("ok");
		expect(order).toEqual(["fail", "after"]);
	});

	test("vault and VSP locks are independent (parallelism preserved)", () => {
		const vault = createOpLock();
		const vsp = createOpLock();
		expect(vault).not.toBe(vsp);
		// Interleaved submissions on different locks both proceed without waiting
		// on each other.
		const order: string[] = [];
		const v = vault.withLock(async () => {
			await Bun.sleep(30);
			order.push("vault");
		});
		const s = vsp.withLock(async () => {
			await Bun.sleep(10);
			order.push("vsp");
		});
		return Promise.all([v, s]).then(() => {
			// vsp finished first: it was not blocked by the vault op.
			expect(order).toEqual(["vsp", "vault"]);
		});
	});
});

describe("bounded queue wait (finding 5)", () => {
	function gate(): { promise: Promise<void>; open: () => void } {
		let open = () => {};
		const promise = new Promise<void>((res) => {
			open = res;
		});
		return { promise, open };
	}

	/** Consume a ticket the way production callers do (submission-time catch). */
	async function expectTimeout(ticket: Promise<unknown>): Promise<void> {
		const outcome = await ticket.then(
			(v) => (typeof v === "string" && v.startsWith("err:") ? v.slice(4) : "resolved"),
			(e: Error) => e.message,
		);
		expect(outcome).toMatch(/timed out/i);
	}

	test("hung-first: queued requests time out and reject while the running op is unsettled", async () => {
		const lock = createOpLock({ waitTotalMs: 60 });
		const g = gate();
		const order: string[] = [];
		const running = lock.withLock(async () => {
			order.push("run-start");
			await g.promise;
			order.push("run-end");
			return "r";
		});
		await Bun.sleep(20); // running op in flight
		// Catches attach at SUBMISSION — a rejection is never left handler-less
		// for even a tick (the realistic caller pattern).
		const t1 = lock.withLock(async () => {
			order.push("t1");
			return 1;
		}).catch((e) => `err:${(e as Error).message}`);
		const t2 = lock.withLock(async () => {
			order.push("t2");
			return 2;
		}).catch((e) => `err:${(e as Error).message}`);
		await expectTimeout(t1);
		await expectTimeout(t2);
		expect(order).toEqual(["run-start"]); // NEITHER ticket ran — the running op is unsettled
		g.open(); // the original running op finishes…
		await expect(running).resolves.toBe("r");
		expect(order).toEqual(["run-start", "run-end"]);
		// …and the skipped tickets never ran, even after their turn passed.
		await Bun.sleep(20);
		expect(order).toEqual(["run-start", "run-end"]);
	});

	test("multiple timed-out waiters are skipped; a later ticket stays chained behind the running op", async () => {
		const lock = createOpLock({ waitTotalMs: 80 });
		const g = gate();
		const order: string[] = [];
		const startedAt: Record<string, number> = {};
		const running = lock.withLock(async () => {
			order.push("run-start");
			await g.promise;
			order.push("run-end");
			return "r";
		});
		await Bun.sleep(20);
		const t1 = lock.withLock(async () => {
			order.push("t1");
			return 1;
		}).catch((e) => `err:${(e as Error).message}`);
		const t2 = lock.withLock(async () => {
			order.push("t2");
			return 2;
		}).catch((e) => `err:${(e as Error).message}`);
		await Bun.sleep(120); // t1 and t2 (deadlines ~100ms) must have rejected
		await expectTimeout(t1);
		await expectTimeout(t2);
		expect(order).toEqual(["run-start"]);

		// A ticket submitted after the timeouts — its deadline (submitted+80ms)
		// still covers the running op's settlement below, so it must WAIT for the
		// original op and only then run (chained, never concurrent with it).
		const t3 = lock.withLock(async () => {
			startedAt.t3 = Date.now();
			order.push("t3");
			return 3;
		});
		const settleAt = Date.now();
		g.open();
		await expect(running).resolves.toBe("r");
		await expect(t3).resolves.toBe(3);
		expect(order).toEqual(["run-start", "run-end", "t3"]);
		// t3 ran strictly AFTER the running op settled — it was not released at
		// t1/t2's rejection.
		expect(startedAt.t3).toBeGreaterThanOrEqual(settleAt);
	});

	test("a running op is NOT bounded by the lock wait (internal cancellation is its own)", async () => {
		const lock = createOpLock({ waitTotalMs: 60 });
		const started = Date.now();
		const running = lock.withLock(async () => {
			await Bun.sleep(150); // outlives the queue-wait policy
			return "r";
		});
		await expect(running).resolves.toBe("r");
		expect(Date.now() - started).toBeGreaterThanOrEqual(140);
	});

	test("error release: a throwing running op still passes the turn to the next ticket", async () => {
		const lock = createOpLock({ waitTotalMs: 500 });
		const order: string[] = [];
		const failing = lock.withLock(async () => {
			order.push("fail");
			throw new Error("boom");
		});
		const after = lock.withLock(async () => {
			order.push("after");
			return "ok";
		});
		await expect(failing).rejects.toThrow("boom");
		await expect(after).resolves.toBe("ok");
		expect(order).toEqual(["fail", "after"]);
	});

	test("timed-out tickets and a throwing later op leak no unhandled rejections", async () => {
		const lock = createOpLock({ waitTotalMs: 40 });
		const g = gate();
		const running = lock.withLock(async () => {
			await g.promise;
			return "r";
		});
		await Bun.sleep(15);
		const timed: Array<Promise<unknown>> = [];
		for (let i = 0; i < 5; i++) {
			timed.push(lock.withLock(async () => i).catch((e) => e));
		}
		const unhandled: unknown[] = [];
		const onUnhandled = (e: unknown) => {
			unhandled.push(e);
		};
		process.on("unhandledRejection", onUnhandled);
		try {
			g.open();
			await running;
			await Promise.all(timed);
			// A throwing op whose slot comes after the timed-out tickets must not
			// surface as an unhandled rejection either.
			await lock.withLock(async () => {
				throw new Error("later-boom");
			}).catch((e) => e);
			await Bun.sleep(80); // give any stray rejection a chance to fire
			expect(unhandled).toEqual([]);
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});
});
