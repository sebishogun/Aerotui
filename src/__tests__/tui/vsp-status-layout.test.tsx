import { afterEach, expect, test, spyOn } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VSPService } from "../../integrations/openvsp/service";
import { VSPScriptBridge } from "../../integrations/openvsp/script-bridge";
import * as displayFix from "../../integrations/openvsp/display-fix";
import { createSignal, Show } from "solid-js";
import type { VSPView } from "../../tui/tabs/vsp-nav";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { AnalyzeView, BrowserPanel, StatusView, ResultsPanel, VSPTab, checkVspscriptForSetup } from "../../tui/tabs/VSPTab";
import type { VSPAeroResult, VSPServiceStatus } from "../../integrations/openvsp/types";
import { setActiveTab, setFocusedPanel, deselectPanel, focusAndEngagePanel } from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;
const status = (gui: boolean, api: boolean): VSPServiceStatus => ({
	available: gui || api, executablePath: gui ? "/test/vsp" : undefined,
	pythonApiAvailable: api, vspaeroAvailable: false,
});
const noop = () => {};
afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	setActiveTab("airfoils");
	setFocusedPanel("browser");
	deselectPanel();
});

for (const [name, gui, api] of [["GUI only", true, false], ["API only", false, true], ["both", true, true], ["missing", false, false]] as const) {
	test(`${name}: setup actions follow their actual capability`, async () => {
		setup = await testRender(() => <StatusView status={status(gui, api)} loading={false} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={noop} onGoToCreate={noop} />, { width: 80, height: 40 });
		await setup.flush();
		const frame = setup.captureCharFrame();
		expect(/launch (?:OpenVSP )?GUI/i.test(frame)).toBe(gui);
		expect(/create geometry/i.test(frame)).toBe(api);
		expect(/installer|install automatically/i.test(frame)).toBe(!gui || !api);
	});
}

for (const prior of [null, status(false, false), status(true, true)]) {
	test(`loading with ${prior === null ? "unknown" : prior.available ? "available" : "missing"} prior evidence never advertises absence or stale actions`, async () => {
		setup = await testRender(() => <StatusView status={prior} loading={true} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={noop} onGoToCreate={noop} />, { width: 80, height: 40 });
		await setup.flush();
		const frame = setup.captureCharFrame();
		expect(frame).toContain("Checking");
		expect(frame).not.toMatch(/not installed|not found|launch (?:OpenVSP )?GUI|create geometry|install automatically/i);
	});
}

test("unknown status invites a check without declaring OpenVSP missing", async () => {
	setup = await testRender(() => <StatusView status={null} loading={false} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={noop} onGoToCreate={noop} />, { width: 80, height: 40 });
	await setup.flush();
	const frame = setup.captureCharFrame();
	expect(frame).toMatch(/check status/i);
	expect(frame).not.toMatch(/not installed|not found|install automatically/i);
});

for (const [state, text] of [["broken", "Import failed"], ["not-checked", "Not checked"]] as const) {
	for (const [gui, script] of [[true, false], [false, true], [false, false]] as const) {
		test(`setup preserves ${state} Python status with GUI=${gui}, vspscript=${script}`, async () => {
			setActiveTab("vsp");
			focusAndEngagePanel("main");
			const actions: string[] = [];
			const observed = { ...status(gui, false), pythonApiCheck: { state, reason: "Inspect the selected Python setup." } };
			setup = await testRender(() => <StatusView status={observed} loading={false} scriptAvailable={script} onLaunchVSP={() => { actions.push("gui"); }} onRefresh={() => { actions.push("refresh"); }} onGoToInstall={() => { actions.push("install"); }} onGoToCreate={() => { actions.push("create"); }} />, { width: 80, height: 24 });
			await setup.flush();
			const frame = setup.captureCharFrame();
			expect(frame).toContain(`Python API: ${text}`);
			expect(frame).toContain("Inspect the selected Python setup.");
			expect(frame.includes("Launch GUI")).toBe(gui);
			expect(frame.includes("Create geometry")).toBe(script);
			expect(frame).not.toMatch(/Python API: Not found|open installer/i);
			for (const key of ["o", "c", "i", "r"]) press(key);
			expect(actions).toEqual([...(gui ? ["gui"] : []), ...(script ? ["create"] : []), "refresh"]);
		});
	}
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error("Cannot parse test key");
	setup!.renderer.keyInput.processParsedKey(key);
}

test("compact VSPAERO results show unavailable evidence and page to every point", async () => {
	setActiveTab("vsp");
	focusAndEngagePanel("results");
	const results: VSPAeroResult[] = [0, 4, 8].map(alpha => ({ alpha, beta: 0, mach: 0.2, CL: alpha / 10,
		CDi: 0.008, CDtot: 0.018, CY: 0, CMx: 0, CMy: -0.02, CMz: 0, CFx: null, CFy: null, CFz: null, E: null, converged: null }));
	setup = await testRender(() => <box height="100%" border><ResultsPanel status={status(false, true)} loading={false} model={null} results={results} installProgress={null} /></box>, { width: 30, height: 24 });
	await setup.flush();
	let frame = setup.captureCharFrame();
	expect(frame).toContain("unavailable");
	expect(frame).toContain("Convergence unverified");
	for (let i = 0; i < 5; i++) press("\x1b[6~");
	await setup.flush();
	frame = setup.captureCharFrame();
	expect(frame).toContain("α = 8.0°");
	expect(frame).toContain("PgUp/PgDn");
	expect(frame).toContain("h/l: Panels");
	expect(frame.split("\n").at(-2)).toMatch(/^└─+┘$/);
	for (let i = 0; i < 5; i++) press("\x1b[5~");
	await setup.flush();
	expect(setup.captureCharFrame()).toContain("α = 0.0°");
});

test("compact populated VSPAERO controls remain readable and keep the plot inside its panel", async () => {
	setActiveTab("vsp");
	focusAndEngagePanel("main");
	const rows: VSPAeroResult[] = [{ alpha: 8, beta: 0, mach: .3, CL: .6, CDi: .02, CDtot: .03, CY: 0,
		CMx: 0, CMy: 0, CMz: 0, CFx: null, CFy: null, CFz: null, E: null, converged: null }];
	setup = await testRender(() => <box border height="100%"><AnalyzeView model={{ name: "wing", geometries: [], modified: false }} status={{ ...status(false, true), vspaeroAvailable: true }} results={rows} running={false} startedAt={() => 0} onRun={noop} /></box>, { width: 32, height: 20 });
	await setup.flush();
	let frame = setup.captureCharFrame();
	for (const label of ["Alpha 5°", "Mach 0.30", "min -4°", "max 12°", "step 2°"]) expect(frame).toContain(label);
	expect(setup.renderer.root.findDescendantById("vsp-analyze-plot")).toBeFalsy();
	for (let i = 0; i < 4; i++) press("\x1b[6~");
	await setup.flush();
	frame = setup.captureCharFrame();
	expect(frame).toContain("latest (α 8.0°)");
	expect(frame).toContain("L/D 20.0");
	expect(frame).toContain("PgUp/PgDn: Scroll");
	press("\x1b[5~");
	await setup.flush();
	expect(setup.captureCharFrame()).toContain("Alpha 5°");
 setup.resize(100, 40);
 await setup.flush();
 expect(setup.renderer.root.findDescendantById("vsp-analyze-plot")).toBeTruthy();
 setup.resize(32, 20);
 await setup.flush();
 expect(setup.renderer.root.findDescendantById("vsp-analyze-plot")).toBeFalsy();
 expect(setup.captureCharFrame()).toContain("Alpha 5°");
 deselectPanel();
 press("h");
 await setup.flush();
 expect(setup.captureCharFrame()).toContain("Alpha 5°");
});

test("i opens installer choices without starting an installation", async () => {
	setActiveTab("vsp");
	setFocusedPanel("browser");
	deselectPanel();
	const actions: string[] = [];
	setup = await testRender(() => <BrowserPanel status={status(false, true)} loading={false} model={null} view="status" selectedIdx={0} onViewChange={(view) => { actions.push(view); }} onSelectIdx={noop} onRefresh={noop} onLaunchVSP={noop} />, { width: 40, height: 40 });
	await setup.flush();
	press("i");
	expect(actions).toEqual(["install"]);
});

for (const [gui, api] of [[false, true], [true, false], [true, true], [false, false]]) {
	test(`engaged status actions work exactly once with GUI=${gui}, API=${api}`, async () => {
		setActiveTab("vsp");
		focusAndEngagePanel("main");
		const calls: string[] = [];
		setup = await testRender(() => <StatusView status={status(gui!, api!)} loading={false} onLaunchVSP={() => { calls.push("gui"); }} onRefresh={() => { calls.push("refresh"); }} onGoToInstall={() => { calls.push("install"); }} onGoToCreate={() => { calls.push("create"); }} />, { width: 40, height: 24 });
		await setup.flush();
		for (const key of ["o", "c", "i", "r"]) press(key);
		expect(calls).toEqual([...(gui ? ["gui"] : []), ...(api ? ["create"] : []), ...(!gui || !api ? ["install"] : []), "refresh"]);
	});
}

test("compact status keeps actions and footer readable, and pages long details", async () => {
	setActiveTab("vsp");
	const longStatus = { ...status(false, true), pythonPath: `/private/${"long-install-path/".repeat(12)}python-FINAL_PATH_MARKER` };
	setup = await testRender(() => <box height="100%" border><StatusView status={longStatus} loading={false} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={noop} onGoToCreate={noop} /></box>, { width: 30, height: 20 });
	await setup.flush();
	let frame = setup.captureCharFrame();
	expect(frame).toContain("c: Create geometry");
	expect(frame).toContain("i: Open installer");
	expect(frame).toContain("PgUp/PgDn: Details");
	expect(frame).toContain("r: Check · Esc: Views");
	expect(frame).not.toContain("FINAL_PATH_MARKER");
	for (let index = 0; index < 15; index++) press("\x1b[6~");
	await setup.flush();
	frame = setup.captureCharFrame();
	expect(frame).toContain("FINAL_PATH_MARKER");
	expect(frame).toContain("PgUp/PgDn: Details");
	expect(frame.split("\n").at(-2)).toMatch(/^└─+┘$/);
	for (let index = 0; index < 15; index++) press("\x1b[5~");
	await setup.flush();
	expect(setup.captureCharFrame()).toContain("Python API: Available");
});

test("compact browser keeps every view and its footer on separate rows", async () => {
	setup = await testRender(() => <box border height="100%"><BrowserPanel status={status(false, true)} loading={false} model={null} view="status" selectedIdx={0} onViewChange={noop} onSelectIdx={noop} onRefresh={noop} onLaunchVSP={noop} /></box>, { width: 28, height: 20 });
	await setup.flush();
	const frame = setup.captureCharFrame();
	for (const label of ["Status", "Install", "Dependencies", "Model", "Create", "Analyze", "Structures (FEA)", "Export", "3D Wireframe", "Enter: View", "r: Check"]) expect(frame).toContain(label);
	expect(frame).not.toContain("VSP Ready");
	expect(frame).not.toContain("o: GUI");
	const rows = frame.split("\n");
	for (const key of ["s", "i", "d", "m", "c", "a", "f", "e", "w"]) {
		const row = rows.find((line) => line.includes(`[${key}]`));
		expect(row, frame).toBeDefined();
		expect(row!.match(/\[[a-z]\]/g)?.length, frame).toBe(1);
	}
	expect(rows.at(-2)).toMatch(/^└─+┘$/);
});

for (const [key, destination] of [["i", "install"], ["c", "create"]] as const) {
	test(`combined browser and status dispatch ${key} only once during focus changes`, async () => {
		setActiveTab("vsp");
		setFocusedPanel("browser");
		deselectPanel();
		const actions: VSPView[] = [];
		const [view, setView] = createSignal<VSPView>("status");
		const changeView = (next: VSPView) => {
			actions.push(next);
			setView(next);
			if (next === "status") setFocusedPanel("browser");
			else focusAndEngagePanel("main");
		};
		setup = await testRender(() => <box flexDirection="row"><BrowserPanel status={status(false, true)} loading={false} model={null} view={view()} selectedIdx={0} onViewChange={changeView} onSelectIdx={noop} onRefresh={noop} onLaunchVSP={noop} /><Show when={view() === "status"}><StatusView status={status(false, true)} loading={false} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={() => changeView("install")} onGoToCreate={() => changeView("create")} /></Show></box>, { width: 80, height: 24 });
		await setup.flush();
		press(key);
		await setup.flush();
		expect(actions).toEqual([destination]);
	});
}

test("vspscript alone offers supported geometry without advertising the GUI", async () => {
	setActiveTab("vsp");
	focusAndEngagePanel("main");
	let creates = 0;
	setup = await testRender(() => <StatusView status={status(false, false)} loading={false} scriptAvailable={true} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={noop} onGoToCreate={() => { creates++; }} />, { width: 80, height: 30 });
	await setup.flush();
	const frame = setup.captureCharFrame();
	expect(frame).toContain("c: Create geometry");
	expect(frame).not.toContain("Python API is needed");
	expect(frame).not.toContain("Launch GUI");
	press("c");
	expect(creates).toBe(1);
});

for (const [gui, api, script] of [[false, true, false], [true, false, false], [false, false, true]]) {
	test(`Results setup guidance follows GUI=${gui}, API=${api}, script=${script}`, async () => {
		setup = await testRender(() => <ResultsPanel status={status(gui!, api!)} loading={false} scriptAvailable={script} model={null} results={[]} installProgress={null} />, { width: 60, height: 30 });
		await setup.flush();
		const frame = setup.captureCharFrame();
		expect(/o: (?:VSP )?GUI/.test(frame)).toBe(gui);
		expect(/create a demo|Create geometry/.test(frame)).toBe(api || script);
		expect(frame).not.toContain("VSPAERO polar");
	});
}

for (const loading of [true, false]) {
	test(`Results has no stale setup actions when ${loading ? "checking" : "unknown"}`, async () => {
		setup = await testRender(() => <ResultsPanel status={loading ? status(true, true) : null} loading={loading} model={null} results={[]} installProgress={null} />, { width: 60, height: 30 });
		await setup.flush();
		expect(setup.captureCharFrame()).not.toMatch(/o: (?:VSP )?GUI|create a demo|Create geometry|VSPAERO polar/);
	});
}

test("a failed status check does not turn inconclusive evidence into missing components", async () => {
	setActiveTab("vsp");
	focusAndEngagePanel("main");
	let installs = 0;
	setup = await testRender(() => <StatusView status={{ ...status(false, false), error: "Probe timed out" }} loading={false} onLaunchVSP={noop} onRefresh={noop} onGoToInstall={() => { installs++; }} onGoToCreate={noop} />, { width: 50, height: 24 });
	await setup.flush();
	const frame = setup.captureCharFrame();
	expect(frame).toContain("Probe timed out");
	expect(frame).not.toMatch(/Not found|i: Open installer/);
	press("i");
	expect(installs).toBe(0);
});

test("setup revalidates a cached script path after the executable is removed", async () => {
	const root = await mkdtemp(join(tmpdir(), "vsp-setup-script-"));
	const executable = join(root, "vspscript");
	try {
		await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
		const bridge = { resolveVspscript: async () => executable };
		expect(await checkVspscriptForSetup(bridge)).toBe(true);
		await rm(executable);
		expect(await checkVspscriptForSetup(bridge)).toBe(false);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("actual tab refresh clears old setup advice when the new check rejects", async () => {
	setActiveTab("vsp");
	setFocusedPanel("browser");
	deselectPanel();
	const check = spyOn(VSPService.prototype, "checkAvailability")
		.mockResolvedValueOnce(status(false, false))
		.mockRejectedValueOnce(new Error("Refresh probe failed"));
	const script = spyOn(VSPScriptBridge.prototype, "resolveVspscript").mockResolvedValue(null);
	try {
		const Harness = () => {
			const panels = VSPTab();
			return <box flexDirection="row"><box width={30}>{panels.browser}</box><box width={60}>{panels.main}</box></box>;
		};
		setup = await testRender(() => <Harness />, { width: 90, height: 30 });
		await Bun.sleep(60);
		await setup.flush();
		expect(setup.captureCharFrame()).toContain("i: Open installer");
		press("r");
		await Bun.sleep(60);
		await setup.flush();
		const frame = setup.captureCharFrame();
		expect(check).toHaveBeenCalledTimes(2);
		expect(frame).toContain("Refresh probe failed");
		expect(frame).not.toContain("i: Open installer");
	} finally {
		setup?.renderer.destroy();
		setup = undefined;
		check.mockRestore();
		script.mockRestore();
	}
});

test("opening an API-only VSP tab does not inspect or rewrite GUI display preferences", async () => {
	setActiveTab("vsp");
	const check = spyOn(VSPService.prototype, "checkAvailability").mockResolvedValue(status(false, true));
	const script = spyOn(VSPScriptBridge.prototype, "resolveVspscript").mockResolvedValue(null);
	// Contain the old side effect while demonstrating that mount invokes it.
	const preferences = spyOn(displayFix, "applyRecommendedVSPSettings").mockResolvedValue();
	try {
		setup = await testRender(() => { const panels = VSPTab(); return panels.main; }, { width: 90, height: 30 });
		await Bun.sleep(60);
		await setup.flush();
		expect(check).toHaveBeenCalledTimes(1);
		expect(preferences).not.toHaveBeenCalled();
	} finally {
		setup?.renderer.destroy(); setup = undefined;
		check.mockRestore(); script.mockRestore(); preferences.mockRestore();
	}
});
