import { expect, test } from "bun:test";
import { SharedInspection } from "../../integrations/shared-inspection";

test("inspection errors reach every live reader without becoming empty success", async () => {
	const shared = new SharedInspection(async () => { throw new Error("inspection failed"); });
	const results = await Promise.allSettled([shared.read(), shared.read()]);
	expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
	expect(shared.active).toBe(false);
});

test("even an undefined rejection stays a rejection", async () => {
	const shared = new SharedInspection(async () => { throw undefined; });
	const [result] = await Promise.allSettled([shared.read()]);
	expect(result.status).toBe("rejected");
});

test("the final cancelled reader waits for shared cleanup", async () => {
	let release: () => void = () => {};
	let started: () => void = () => {};
	let cleaning = false;
	const gate = new Promise<void>(resolve => { release = resolve; });
	const reached = new Promise<void>(resolve => { started = resolve; });
	const shared = new SharedInspection(async signal => {
		signal.addEventListener("abort", () => { cleaning = true; });
		started(); await gate; return "old result";
	});
	const first = new AbortController(); const last = new AbortController();
	const a = shared.read(first.signal); const b = shared.read(last.signal);
	let lastSettled = false;
	void b.then(() => { lastSettled = true; });
	await reached;
	first.abort(); last.abort();
	expect(await a).toBeNull();
	expect(cleaning).toBe(true);
	expect(lastSettled).toBe(false);
	release();
	expect(await b).toBeNull();
	expect(shared.active).toBe(false);
});

test("an owner invalidation rejects stale values for readers that did not cancel", async () => {
	let release: () => void = () => {};
	const gate = new Promise<void>(resolve => { release = resolve; });
	const shared = new SharedInspection(async () => { await gate; return "stale"; });
	const a = shared.read(); const b = shared.read();
	shared.cancel(); release();
	expect(await Promise.all([a, b])).toEqual([null, null]);
	expect(await shared.read()).toBeNull();
});

test("a pre-cancelled reader neither starts nor cancels a later reader's inspection", async () => {
	let calls = 0;
	const shared = new SharedInspection(async () => { calls++; return "fresh"; });
	expect(await shared.read(AbortSignal.abort())).toBeNull();
	expect(calls).toBe(0);
	expect(await shared.read()).toBe("fresh");
	expect(calls).toBe(1);
});
