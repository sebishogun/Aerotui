import { openfoamSetupAdapters, openfoamSetupPlan, openfoamSetupActivation } from "../../../tests/fixtures/openfoam-setup-plan";
import { expect, test } from "bun:test";
import { createSetupSession, SetupSessionRegistry, type SetupAdapters } from "../../tui/setup-session";
import { setupActivation, setupPlan, setupReport } from "../../../tests/fixtures/su2-setup-plan";

const adapters: SetupAdapters = { openfoam: openfoamSetupAdapters, report: async feature => setupReport(feature), plan: async () => setupPlan, apply: async () => setupActivation };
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

for (const feature of ["openfoam", "openfoam-fields"] as const) test(`${feature} reviews and applies the selected installation, then refreshes the same feature`, async () => {
	const owner = new SetupSessionRegistry();
	const reports: string[] = [], paths: string[][] = []; let applied = 0, su2Applied = 0;
	const session = createSetupSession(feature, () => {}, { ...adapters,
		report: async (selected, verify) => { reports.push(`${selected}:${verify}`); return setupReport(selected); },
		apply: async () => { su2Applied++; return setupActivation; },
		openfoam: { ...openfoamSetupAdapters,
			paths: async () => ({ activationPath: "/selected/etc/bashrc", solverPath: "/selected/foamRun", gmshPath: "/selected/gmsh" }),
			plan: async (activation, solver, gmsh) => { paths.push([activation, solver, gmsh]); return openfoamSetupPlan; },
			apply: async plan => { expect(plan).toBe(openfoamSetupPlan); applied++; return openfoamSetupActivation; },
		},
	}, owner);
	try {
		await session.inspect(); expect(session.view.activationPath).toBe("/selected/etc/bashrc");
		session.editPaths(); session.setPaths("", "", "/different install/etc/bashrc"); await session.preview();
		expect(paths).toEqual([["/different install/etc/bashrc", "", ""]]); expect(applied).toBe(0);
		await session.apply(); expect(applied).toBe(1); expect(su2Applied).toBe(0);
		expect(reports).toEqual([`${feature}:false`, `${feature}:false`]);
		expect(session.view.message).toContain("OpenFOAM selection saved");
		expect(session.view.message).toContain("accuracy is unqualified");
	} finally { await owner.shutdown(); }
});

test("changing the activation script or selected feature discards the reviewed OpenFOAM plan", async () => {
	const owner = new SetupSessionRegistry(); let applied = 0;
	const session = createSetupSession("openfoam", () => {}, { ...adapters,
		openfoam: { ...openfoamSetupAdapters, apply: async () => { applied++; return openfoamSetupActivation; } },
	}, owner);
	try {
		session.editPaths(); await session.preview(); session.editPaths(); session.setPaths("", "", "/new/etc/bashrc");
		await session.apply(); expect(applied).toBe(0); expect(session.view.plan).toBeUndefined();
		await session.preview(); await session.selectFeature("su2"); await session.apply();
		expect(applied).toBe(0); expect(session.view.activationPath).toBe(""); expect(session.view.plan).toBeUndefined();
	} finally { await owner.shutdown(); }
});

test("OpenFOAM cancellation remains busy until cleanup and preserves the prior selection verdict", async () => {
	const owner = new SetupSessionRegistry(), started = deferred(), cleanup = deferred();
	const session = createSetupSession("openfoam-fields", () => {}, { ...adapters,
		openfoam: { ...openfoamSetupAdapters, apply: async (_plan, signal) => {
			started.resolve(); await new Promise<void>(done => signal.addEventListener("abort", () => done(), { once: true }));
			await cleanup.promise; signal.throwIfAborted(); return openfoamSetupActivation;
		} },
	}, owner);
	try {
		session.editPaths(); await session.preview(); const applying = session.apply(); await started.promise;
		const cancelled = session.cancel(); expect(session.view.busy).toBe(true);
		const switching = session.selectFeature("su2"); expect(session.view.feature).toBe("openfoam-fields");
		cleanup.resolve(); await Promise.all([applying, cancelled, switching]);
		expect(session.view.busy).toBe(false); expect(session.view.plan).toBeUndefined();
		expect(session.view.message).toContain("saved selection is unchanged");
	} finally { cleanup.resolve(); await owner.shutdown(); }
});

test("OpenFOAM cancellation after publication keeps the success message", async () => {
	const owner = new SetupSessionRegistry(), started = deferred(), published = deferred(); let reports = 0;
	const session = createSetupSession("openfoam", () => {}, { ...adapters,
		report: async () => { reports++; return setupReport("openfoam"); },
		openfoam: { ...openfoamSetupAdapters, apply: async () => { started.resolve(); await published.promise; return openfoamSetupActivation; } },
	}, owner);
	try {
		session.editPaths(); await session.preview(); const applying = session.apply(); await started.promise;
		const cancelled = session.cancel(); published.resolve(); await Promise.all([applying, cancelled]);
		expect(session.view.message).toContain("OpenFOAM selection saved"); expect(reports).toBe(0);
	} finally { published.resolve(); await owner.shutdown(); }
});
