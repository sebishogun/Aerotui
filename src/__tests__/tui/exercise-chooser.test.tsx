import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { Show } from "solid-js";
import { findCommand } from "../../tui/components/CommandMode";
import { ExerciseChooser } from "../../tui/components/ExerciseChooser";
import { STUDENT_EXERCISES } from "../../tui/student-exercises";
import { COURSE } from "../../learn/content";
import { FEATURE_CATALOG } from "../../integrations/deps/catalog";
import {
	handleExerciseChooserCtrlCKey, handleGlobalCtrlCKey, handleGlobalEscapeKey, handleGlobalVimModeKey,
} from "../../tui/global-interrupt-keys";
import {
	closeExerciseChooser, closeLearn, closeSetup, isAnyOverlayOpen, openExerciseChooser, openSetup,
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

/**
 * Harness mirroring App's page-level key chain with the REAL chooser mounted:
 * Alt+V, Esc, the first-run chooser Ctrl+C route, the blocking-overlay return,
 * then App's shared Ctrl+C route and the base tab/handler layer.
 * App's listener registers before the chooser's guarded handler, so the order
 * of these guards decides whether Ctrl+C can reach the shared interrupt
 * policy at all — that order is what the first-run defect broke.
 */
function AppChrome(props: { onExit: () => void; onBaseKey: (name: string) => void }) {
	useKeyboard(key => {
		if (handleGlobalVimModeKey(key)) return;
		if (handleGlobalEscapeKey(key)) return;
		if (handleExerciseChooserCtrlCKey(key, props.onExit)) return;
		if (isAnyOverlayOpen()) return;
		props.onBaseKey(key.name);
		if (handleGlobalCtrlCKey(key, props.onExit)) return;
	});
	return <Show when={state.exerciseChooserOpen}><ExerciseChooser /></Show>;
}

async function mountChrome(onExit: () => void, onBaseKey: (name: string) => void = () => {}): Promise<void> {
	openExerciseChooser();
	setup = await testRender(() => <AppChrome onExit={onExit} onBaseKey={onBaseKey} />, { width: 120, height: 40 });
	await settle();
}

test("choices: Ctrl+C exits through the shared interrupt policy", async () => {
	let exits = 0;
	await mountChrome(() => exits++);
	expect(topOverlayScope()).toBe("exercise-chooser");
	expect(setup!.captureCharFrame()).toContain("Choose an exercise");
	press("\x03"); await settle();
	expect(exits).toBe(1);
});

test("details: Ctrl+C exits without dismissing the read-first preview", async () => {
	let exits = 0; const base: string[] = [];
	await mountChrome(() => exits++, name => base.push(name));
	press("2"); await settle();
	expect(setup!.captureCharFrame()).toContain("Read first");
	press("\x03"); await settle();
	expect(exits).toBe(1);
	expect(base).toEqual([]);
});

test("setup preview: Ctrl+C exits", async () => {
	let exits = 0;
	await mountChrome(() => exits++);
	press("2"); press("s"); await settle();
	expect(setup!.captureCharFrame()).toContain("No tools are installed by this chooser");
	press("\x03"); await settle();
	expect(exits).toBe(1);
});

test("plain keys stay modal: digits, q, s, j/k and Esc never reach the base layer", async () => {
	let exits = 0; const base: string[] = [];
	await mountChrome(() => exits++, name => base.push(name));
	for (const sequence of ["2", "s", "q", "j", "k", "0", "1", "3"]) { press(sequence); await settle(); }
	expect(base).toEqual([]);
	expect(exits).toBe(0);
	// Esc still walks back through the chooser instead of quitting the app.
	press("\x1b"); press("\x1b"); await settle();
	expect(state.exerciseChooserOpen).toBe(false);
	expect(exits).toBe(0); expect(base).toEqual([]);
});

test("a higher real Setup keeps Ctrl+C: no exit, Setup and chooser stay open", async () => {
	let exits = 0;
	await mountChrome(() => exits++);
	openSetup("su2");
	expect(topOverlayScope()).toBe("setup");
	press("\x03"); await settle();
	expect(exits).toBe(0);
	expect(state.setupOpen).toBe(true);
	expect(state.exerciseChooserOpen).toBe(true);
});

describe("App routes the chooser Ctrl+C ahead of the blocking-overlay guard (source-order)", () => {
	const appSrc = (): string => readFileSync(new URL("../../tui/App.tsx", import.meta.url), "utf8");

	test("the chooser Ctrl+C route runs after Esc and BEFORE the general overlay return", () => {
		const src = appSrc();
		const escapeRoute = src.indexOf("if (handleGlobalEscapeKey(key)) return;");
		const chooserRoute = src.indexOf("handleExerciseChooserCtrlCKey(key, requestExit)");
		const overlayGuard = src.indexOf("if (isAnyOverlayOpen()) {");
		expect(escapeRoute).toBeGreaterThan(-1);
		expect(chooserRoute).toBeGreaterThan(-1);
		expect(overlayGuard).toBeGreaterThan(-1);
		expect(chooserRoute).toBeGreaterThan(escapeRoute);
		expect(chooserRoute).toBeLessThan(overlayGuard);
	});

	test("no chooser-local quit pipeline: the chooser never exits the process itself", () => {
		const chooser = readFileSync(new URL("../../tui/components/ExerciseChooser.tsx", import.meta.url), "utf8");
		expect(chooser).not.toContain("process.exit");
		expect(chooser).not.toContain("requestExit");
	});
});
