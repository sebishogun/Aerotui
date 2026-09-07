import { expect, test } from "bun:test";
import { createSetupSession, SetupSessionRegistry, type SetupAdapters } from "../../tui/setup-session";
import { setupActivation, setupPlan, setupReport } from "../../../tests/fixtures/su2-setup-plan";

const adapters: SetupAdapters = { report: async feature => setupReport(feature), plan: async () => setupPlan, apply: async () => setupActivation };
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

test("inspection, path editing and preview cannot activate; applying twice shares one operation", async () => {
	const owner = new SetupSessionRegistry(); let calls = 0;
	const gate = deferred(), started = deferred();
	const session = createSetupSession("su2", () => {}, { ...adapters, apply: async plan => {
		expect(plan).toBe(setupPlan); calls++; started.resolve(); await gate.promise; return setupActivation;
	} }, owner);
	await session.inspect(); session.editPaths(); session.setPaths("/tools/SU2_CFD", "/tools/gmsh");
	await session.preview(); expect(calls).toBe(0);
	const first = session.apply(), second = session.apply();
	await started.promise; expect(calls).toBe(1); gate.resolve(); await Promise.all([first, second]);
	expect(session.view.message).toContain("Selected pair saved");
	await owner.shutdown();
});

test("editing paths invalidates the reviewed plan", async () => {
	const owner = new SetupSessionRegistry(); let calls = 0;
	const session = createSetupSession("su2", () => {}, { ...adapters, apply: async () => { calls++; return setupActivation; } }, owner);
	session.editPaths(); await session.preview(); session.editPaths(); session.setPaths("/other/SU2_CFD", "/other/gmsh");
	await session.apply(); expect(calls).toBe(0); expect(session.view.plan).toBeUndefined();
	await owner.shutdown();
});

test("closing and shutdown wait for owned cleanup and suppress old callbacks", async () => {
	const owner = new SetupSessionRegistry(), started = deferred(), cleanup = deferred();
	let calls = 0, changes = 0;
	const owned: SetupAdapters = { ...adapters, report: async (_feature, _verify, signal) => {
		calls++; started.resolve(); await new Promise<void>(done => signal.addEventListener("abort", () => done(), { once: true }));
		await cleanup.promise; return setupReport();
	} };
	const session = createSetupSession("su2", () => { changes++; }, owned, owner);
	const pending = session.inspect(); await started.promise;
	const before = changes; let stopped = false;
	const closing = owner.shutdown().then(() => { stopped = true; });
	const reopened = createSetupSession("su2", () => { changes++; }, owned, owner);
	await reopened.inspect(); expect(calls).toBe(1); expect(stopped).toBe(false);
	cleanup.resolve(); await Promise.all([pending, closing]);
	expect(changes).toBe(before); expect(stopped).toBe(true);
});

test("cancellation after activation publication preserves the applied outcome without a refresh", async () => {
	const owner = new SetupSessionRegistry(), started = deferred(), gate = deferred(); let reports = 0;
	const session = createSetupSession("su2", () => {}, { ...adapters,
		report: async () => { reports++; return setupReport(); },
		apply: async () => { started.resolve(); await gate.promise; return setupActivation; },
	}, owner);
	session.editPaths(); await session.preview(); const applied = session.apply(); await started.promise;
	const cancelled = session.cancel(); gate.resolve(); await Promise.all([applied, cancelled]);
	expect(session.view.message).toContain("Selected pair saved"); expect(reports).toBe(0);
	await owner.shutdown();
});

test("a cancelled pre-publication check leaves no plan or ready report", async () => {
	const owner = new SetupSessionRegistry(), started = deferred();
	const session = createSetupSession("su2", () => {}, { ...adapters, apply: async (_plan, signal) => {
		started.resolve(); await new Promise<void>(done => signal.addEventListener("abort", () => done(), { once: true }));
		signal.throwIfAborted(); return setupActivation;
	} }, owner);
	session.editPaths(); await session.preview(); const applied = session.apply(); await started.promise;
	await session.cancel(); await applied;
	expect(session.view.message).toContain("saved selection is unchanged"); expect(session.view.plan).toBeUndefined(); expect(session.view.report).toBeUndefined();
	await owner.shutdown();
});

test("an incomplete collection cannot present a ready summary", async () => {
	const owner = new SetupSessionRegistry();
	const session = createSetupSession("core", () => {}, { ...adapters,
		report: async () => ({ ...setupReport("core"), collection: { mode: "verify", status: "incomplete", unsettledDependencies: [] } }),
	}, owner);
	await session.inspect(true); expect(session.view.message).toContain("readiness is unverified"); await owner.shutdown();
});
