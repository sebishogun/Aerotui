import { afterEach, expect, test } from "bun:test";
import { parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { Show } from "solid-js";
import { findCommand } from "../../tui/components/CommandMode";
import { ExerciseChooser } from "../../tui/components/ExerciseChooser";
import { STUDENT_EXERCISES } from "../../tui/student-exercises";
import { COURSE } from "../../learn/content";
import { FEATURE_CATALOG } from "../../integrations/deps/catalog";
import { handleGlobalEscapeKey } from "../../tui/global-interrupt-keys";
import {
	closeExerciseChooser, closeLearn, closeSetup, openExerciseChooser, openSetup,
	restoreExerciseChooser, setActiveTab, setEngine, state, topOverlayScope,
} from "../../tui/stores/appStore";
import { exitTutorial, nextStep, startTutorial, tutorialState } from "../../tutorials/store";

let setup: TestRendererSetup | undefined;
afterEach(() => { setup?.renderer.destroy(); setup = undefined; closeExerciseChooser(); closeLearn(); closeSetup(); exitTutorial(); });
function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error("Invalid fixture key");
	setup!.renderer.keyInput.processParsedKey(key);
}
async function settle(): Promise<void> { await setup!.flush(); await new Promise(resolve => setTimeout(resolve, 10)); await setup!.flush(); }
async function mount(width = 80, height = 24): Promise<void> {
	openExerciseChooser();
	setup = await testRender(() => <Show when={state.exerciseChooserOpen}><ExerciseChooser /></Show>, { width, height });
	await settle();
}
function inside(frame: string, needle: string): void {
	const rows = frame.split("\n"), index = rows.findIndex(row => row.includes(needle)), bottom = rows.findIndex(row => row.includes("└"));
	expect(index, frame).toBeGreaterThan(0); expect(index, frame).toBeLessThan(bottom);
	for (const row of rows.slice(bottom + 1)) expect(row.trim()).toBe("");
}

test("legacy restore keeps CFD and engine; a new student can dismiss into built-in analysis", () => {
	setActiveTab("cfd"); setEngine("su2"); restoreExerciseChooser(undefined);
	expect(state.exerciseChooserOpen).toBe(false); expect(state.analysisSettings.engine).toBe("su2"); expect(state.activeTab).toBe("cfd");
	restoreExerciseChooser(false); expect(state.exerciseChooserOpen).toBe(true); expect(state.exerciseChooserDismissed).toBe(false);
	closeExerciseChooser(); expect(state.exerciseChooserDismissed).toBe(true); expect(state.analysisSettings.engine).toBe("analytical");
	setEngine("xfoil"); openExerciseChooser(); closeExerciseChooser(); expect(state.analysisSettings.engine).toBe("xfoil");
});

test("selecting an exercise opens only its offline preview and consumes Enter", async () => {
	await mount(); let leaked = false; setup!.renderer.keyInput.on("keypress", () => { leaked = true; });
	press("j"); press("\r"); await settle();
	expect(setup!.captureCharFrame()).toContain("CFD flow around a section");
	expect(state.setupOpen).toBe(false); expect(state.learnOpen).toBe(false); expect(leaked).toBe(false);
});

for (const [width, height] of [[80,24],[120,40]]) {
	// Four complete journeys share this deadline, including every setup page.
	// Keep each OpenTUI flush bounded while allowing the full navigation trace.
	test(`all four paths, details and setup choices remain reachable at ${width}x${height}`, async () => {
		await mount(width,height);
		for (const exercise of STUDENT_EXERCISES) inside(setup!.captureCharFrame(),exercise.title);
		for (let index=0;index<STUDENT_EXERCISES.length;index++) {
			press(String(index+1)); await settle();
			inside(setup!.captureCharFrame(),"Enter: open workspace");
			press("\x1b[6~"); await settle();
			expect(setup!.captureCharFrame()).toContain(STUDENT_EXERCISES[index].steps[2].slice(0,30));
			if (STUDENT_EXERCISES[index].setup.length) {
				press("s"); await settle();
				for (const id of STUDENT_EXERCISES[index].setup) {
					await settle(); inside(setup!.captureCharFrame(),FEATURE_CATALOG[id].displayName);
					inside(setup!.captureCharFrame(),"Enter: inspect setup"); press("j");
				}
				press("\x1b");
			}
			press("\x1b"); await settle();
		}
	}, 30_000);
}

test("CFD backend selection opens only the requested setup feature", async () => {
	await mount(); press("2"); press("s"); press("j"); press("\r");
	expect(state.exerciseChooserOpen).toBe(false); expect(state.setupOpen).toBe(true); expect(state.setupFeature).toBe("su2");
});

test("the basic example applies its displayed conditions and no optional setup", async () => {
	await mount(); setEngine("su2"); press("1"); press("\r");
	expect(state.activeTab).toBe("analysis"); expect(state.selectedAirfoil?.name).toBe("NACA 2412");
	expect(state.analysisSettings).toMatchObject({engine:"analytical",Re:1e6,Mach:0,alphaMin:-5,alphaMax:10,alphaStep:1});
	expect(state.setupOpen).toBe(false); expect(state.exerciseChooserOpen).toBe(false);
});

test("every lesson points to shipped offline content and opens without setup", async () => {
	for (const exercise of STUDENT_EXERCISES) expect(COURSE.modules.some(module => module.id === exercise.module)).toBe(true);
	await mount(); press("2"); press("l");
	expect(state.learnOpen).toBe(true); expect(state.learnInitialModule).toBe("cfd-manual"); expect(state.setupOpen).toBe(false);
});

test("Escape goes back through the chooser without dismissing an active tutorial", async () => {
	startTutorial("welcome"); nextStep(); const step=tutorialState.currentStepIndex;
	openExerciseChooser();
	function Composition() { useKeyboard(key => { handleGlobalEscapeKey(key); }); return <Show when={state.exerciseChooserOpen}><ExerciseChooser /></Show>; }
	setup=await testRender(() => <Composition />, {width:80,height:24}); await settle();
	press("2"); press("s"); press("\x1b"); press("\x1b");
	expect(state.exerciseChooserOpen).toBe(true); press("\x1b");
	expect(state.exerciseChooserOpen).toBe(false); expect(tutorialState.activeTutorial?.id).toBe("welcome"); expect(tutorialState.currentStepIndex).toBe(step);
});

test("higher setup blocks chooser keys; resizing keeps details and actions available", async () => {
	await mount(160,50); openSetup("su2"); expect(topOverlayScope()).toBe("setup"); press("2"); closeSetup();
	expect(setup!.captureCharFrame()).toContain("Choose an exercise"); press("3");
	for (const [width,height] of [[80,24],[120,40],[80,24]]) {
		setup!.resize(width,height); await settle(); press("\x1b[6~"); await settle();
		inside(setup!.captureCharFrame(),"Enter: open workspace");
		const details=setup!.renderer.root.findDescendantById("exercise-details") as ScrollBoxRenderable;
		expect(details.viewport.height).toBeGreaterThan(0);
	}
	setup!.resize(60,16); await settle(); expect(setup!.captureCharFrame()).toContain("Use at least 80 columns");
	press("\r"); expect(state.exerciseChooserOpen).toBe(true);
});


test("start and exercises reopen the chooser after closing command mode", () => {
	for (const name of ["start", "exercises"]) {
		let closed = false;
		findCommand(name)!.action([], () => { closed = true; }, () => { throw new Error("Unexpected quit"); });
		expect(closed).toBe(true); expect(state.exerciseChooserOpen).toBe(true); closeExerciseChooser();
	}
});

test("clicking a path opens its preview without starting a workspace", async () => {
	await mount(); setActiveTab("airfoils");
	const item=setup!.renderer.root.findDescendantById("student-exercise-aircraft")!;
	await setup!.mockMouse.click(item.x+2,item.y); await settle();
	expect(setup!.captureCharFrame()).toContain("Read first");
	expect(setup!.captureCharFrame()).toContain("Aircraft and structures");
	expect(state.activeTab).toBe("airfoils"); expect(state.setupOpen).toBe(false);
});
