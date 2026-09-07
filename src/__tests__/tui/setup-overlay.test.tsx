import { afterEach, expect, test } from "bun:test";
import { parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import { testRender } from "@opentui/solid";
import type { TestRendererSetup } from "@opentui/core/testing";
import { SetupOverlay } from "../../tui/components/SetupOverlay";
import { closeHelp, closeSetup, openHelp, openSetup, state } from "../../tui/stores/appStore";
import { handleGlobalEscapeKey } from "../../tui/global-interrupt-keys";
import type { SetupAdapters } from "../../tui/setup-session";
import { Show } from "solid-js";
import { Layout } from "../../tui/components/Layout";
import { TutorialOverlay } from "../../tui/components/TutorialOverlay";
import { startTutorial, exitTutorial, tutorialState } from "../../tutorials/store";
import { setupActivation, setupPlan, setupReport } from "../../../tests/fixtures/su2-setup-plan";

let setup: TestRendererSetup | undefined;
afterEach(() => { setup?.renderer.destroy(); setup = undefined; closeSetup(); closeHelp(); exitTutorial(); });
function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true }); if (!key) throw new Error("Invalid fixture key");
	setup!.renderer.keyInput.processParsedKey(key);
}
const adapters: SetupAdapters = { report: async feature => setupReport(feature), plan: async () => setupPlan, apply: async () => setupActivation };
async function flush(): Promise<void> { await Promise.resolve(); await setup!.flush(); await Promise.resolve(); await setup!.flush(); }

test("opening paths consumes u; text and modified shortcuts cannot activate", async () => {
	openSetup("su2"); let applied = 0, planned = 0, verified = 0; let paths: string[] = [];
	setup = await testRender(() => <SetupOverlay adapters={{ ...adapters,
		report: async (_feature, verify) => { if (verify) verified++; return setupReport(); },
		plan: async (solver, gmsh) => { planned++; paths = [solver, gmsh]; return setupPlan; },
		apply: async () => { applied++; return setupActivation; },
	}} />, { width: 80, height: 24 });
	await flush(); press("\x1bv"); await flush(); expect(verified).toBe(0);
	press("u"); await flush();
	expect(setup.captureCharFrame().split("\n").findIndex(row => row.includes("SU2 executable"))).toBeLessThan(7);
	for (const character of "/tools/a-v-u SU2") press(character);
	press("\t"); for (const character of "/tools/gmsh") press(character);
	await flush(); expect(planned).toBe(0); expect(applied).toBe(0);
	press("\r"); await flush(); expect(paths).toEqual(["/tools/a-v-u SU2", "/tools/gmsh"]);
	expect(setup.captureCharFrame()).toContain("verify and save"); expect(applied).toBe(0);
	press("\r"); await flush(); expect(applied).toBe(0);
	press("a"); await flush(); expect(applied).toBe(1);
	expect(setup.captureCharFrame()).toContain("Selected pair saved");
});

for (const [width, height] of [[80, 24], [120, 40]]) {
	test(`full reviewed paths remain reachable with fixed actions at ${width}x${height}`, async () => {
		openSetup("su2");
		const longPath = `/tools/${"student directory with spaces/".repeat(10)}FINAL_SU2_CFD`;
		setup = await testRender(() => <SetupOverlay adapters={{ ...adapters,
			plan: async () => ({ ...setupPlan, solver: { ...setupPlan.solver, realPath: longPath } }),
		}} />, { width, height });
		await flush(); press("u"); await flush(); press("\r"); await flush();
		const rows = new Map<number, string>();
		for (let i = 0; i < 12; i++) {
			const scroll = setup.renderer.root.findDescendantById("setup-details") as ScrollBoxRenderable;
			const frame = setup.captureCharFrame().split("\n");
			for (let row = 0; row < scroll.viewport.height; row++) rows.set(scroll.scrollTop + row, frame[scroll.viewport.y + row].slice(scroll.viewport.x, scroll.viewport.x + scroll.viewport.width));
			expect(setup.captureCharFrame()).toContain("verify and save");
			press("\x1b[6~"); await flush();
		}
		const reached = [...rows].sort(([a], [b]) => a - b).map(([, value]) => value).join("").replace(/\s/g, "");
		expect(reached).toContain(longPath.replace(/\s/g, ""));
		expect(reached).toContain(setupPlan.digest);
		expect(reached).toContain("separatequalification");
	});
}

test("Escape belongs to setup above help and does not leak after closing", async () => {
	openHelp(); openSetup("su2");
	setup = await testRender(() => <SetupOverlay adapters={adapters} />, { width: 80, height: 24 });
	await flush(); let leaked = false;
	setup.renderer.keyInput.on("keypress", () => { leaked = true; });
	expect(handleGlobalEscapeKey({ name: "escape", ctrl: false, stopPropagation() {} })).toBe(false);
	press("\x1b"); await flush();
	expect(state.setupOpen).toBe(false); expect(state.helpOpen).toBe(true); expect(leaked).toBe(false);
});

test("setup temporarily hides the tutorial and restores the same step on close", async () => {
	startTutorial("welcome"); openSetup("su2"); const step = tutorialState.currentStepIndex;
	setup = await testRender(() => <>
		<Layout leftPanel={<text>Browser</text>} centerPanel={<text>Main</text>} rightPanel={<text>Results</text>}
			overlay={<Show when={state.setupOpen}><SetupOverlay adapters={adapters} /></Show>} />
		<TutorialOverlay />
	</>, { width: 80, height: 24 });
	await flush(); expect(setup.captureCharFrame()).toContain("select paths"); expect(setup.captureCharFrame()).not.toContain("Welcome to AeroTUI!");
	press("\x1b"); await flush();
	expect(tutorialState.currentStepIndex).toBe(step); expect(setup.captureCharFrame()).toContain("Welcome to AeroTUI!");
});

test("failed activation returns to editable paths and requires a fresh review", async () => {
	openSetup("su2"); let applied = 0;
	setup = await testRender(() => <SetupOverlay adapters={{ ...adapters,
		apply: async () => { applied++; throw new Error("Selected files changed; review again."); },
	}} />, { width: 80, height: 24 });
	await flush(); press("u"); await flush(); press("\r"); await flush(); press("a"); await flush();
	expect(setup.captureCharFrame()).toContain("SU2 executable"); expect(setup.captureCharFrame()).toContain("Enter: review");
	expect(setup.captureCharFrame()).not.toContain("a: verify and save");
	press("a"); await flush(); expect(applied).toBe(1);
});
