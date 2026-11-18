import { expect, test } from "bun:test";
import * as runner from "../fixtures/native-supervisor-case";

test("fixture owner reserves two preparations before either provider await", async () => {
	expect(runner.createNativeCaseOwner, "missing bounded test-only case owner").toBeFunction();
	const owner = runner.createNativeCaseOwner();
	const held = Promise.withResolvers<never>();
	const reason = Object.freeze({ kind: "fixed preparation rejection" });
	let providers = 0, thirdProvider = 0;
	const provider = () => { providers++; return held.promise; };
	const first = owner.run({}, provider), second = owner.run({}, provider);
	void first.catch(() => {}); void second.catch(() => {});
	try {
		expect(providers).toBe(2);
		expect(owner.stats()).toMatchObject({ activeReservations: 2, admissionClosed: false, retainedRecords: 0 });
		await expect(owner.run({}, async () => {
			thirdProvider++; throw new Error("Third provider must not be entered");
		})).rejects.toMatchObject({ kind: "admission" });
		expect(thirdProvider).toBe(0);
		expect(owner.stats().admissionClosed).toBe(false);
	} finally { held.reject(reason); }
	await expect(first).rejects.toBe(reason);
	await expect(second).rejects.toBe(reason);
	expect(owner.stats()).toMatchObject({ activeReservations: 0, admissionClosed: false, retainedRecords: 0 });
});

test("fixture owner releases a no-allocation preparation refusal without closing admission", async () => {
	expect(runner.createNativeCaseOwner, "missing bounded test-only case owner").toBeFunction();
	const owner = runner.createNativeCaseOwner();
	for (const kind of ["first", "second"] as const) {
		const reason = Object.freeze({ kind });
		await expect(owner.run({}, async () => { throw reason; })).rejects.toBe(reason);
		expect(owner.stats()).toMatchObject({ activeReservations: 0, admissionClosed: false, retainedRecords: 0 });
	}
	const synchronous = Object.freeze({ kind: "synchronous provider refusal" });
	await expect(owner.run({}, () => { throw synchronous; })).rejects.toBe(synchronous);
	expect(owner.stats()).toMatchObject({ activeReservations: 0, admissionClosed: false, retainedRecords: 0 });
});
