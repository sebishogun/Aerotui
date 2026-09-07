import { afterEach, expect, test } from "bun:test";
import { parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender, useKeyboard } from "@opentui/solid";
import { Show } from "solid-js";
import { TutorialList, TutorialOverlay } from "../../tui/components/TutorialOverlay";
import { closeSetup, closeTutorialList, openSetup, openTutorialList, state } from "../../tui/stores/appStore";
import { exitTutorial, getTutorialsWithAvailability, nextStep, startTutorial, tutorialState } from "../../tutorials/store";
import { handleGlobalEscapeKey } from "../../tui/global-interrupt-keys";

let setup: TestRendererSetup | undefined;
afterEach(() => { setup?.renderer.destroy(); setup = undefined; closeSetup(); closeTutorialList(); exitTutorial(); });
function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error("Invalid fixture key");
	setup!.renderer.keyInput.processParsedKey(key);
}
async function settle(): Promise<void> {
	await setup!.flush(); await new Promise(resolve => setTimeout(resolve, 10)); await setup!.flush();
}

test("Enter starts the selected course once without advancing its first step", async () => {
	openTutorialList(); let selected = 0, leaked = false;
	setup = await testRender(() => <>
		<Show when={state.tutorialListOpen}><TutorialList onClose={closeTutorialList} onSelect={id => {
			selected++; closeTutorialList(); startTutorial(id);
		}} /></Show>
		<TutorialOverlay />
	</>, { width: 80, height: 24 });
	await settle(); setup.renderer.keyInput.on("keypress", () => { leaked = true; });
	press("\r"); await settle();
	expect(selected).toBe(1); expect(state.tutorialListOpen).toBe(false);
	expect(tutorialState.activeTutorial?.id).toBe("welcome");
	expect(tutorialState.currentStepIndex).toBe(0); expect(leaked).toBe(false);
});

for (const [width, height] of [[80, 24], [120, 40]]) {
	test(`every course and its prerequisite remain reachable inside ${width}x${height}`, async () => {
		openTutorialList(); let selected = 0;
		setup = await testRender(() => <TutorialList onSelect={() => { selected++; }} onClose={closeTutorialList} />, { width, height });
		const entries = getTutorialsWithAvailability();
		for (let index = 0; index < entries.length; index++) {
			await settle(); const frame = setup.captureCharFrame(); const rows = frame.split("\n");
			const bottom = rows.findIndex(row => row.includes("└"));
			const cursor = rows.findIndex(row => row.includes("> "));
			expect(cursor, frame).toBeGreaterThan(0); expect(cursor, frame).toBeLessThan(bottom);
			expect(rows[cursor], frame).toContain(entries[index].tutorial.name);
			const footer = rows.findIndex(row => row.includes("j/k: browse"));
			expect(footer, frame).toBeLessThan(bottom); expect(footer).toBeGreaterThan(cursor);
			for (const row of rows.slice(bottom + 1)) expect(row.trim()).toBe("");
			if (entries[index].missingPrereqs.length) {
				expect(frame).toContain(entries[index].missingPrereqs[0]);
				press("\r"); await settle(); expect(selected).toBe(0);
			}
			press("j");
		}
		for (let index = 0; index < entries.length; index++) press("k");
		await settle(); expect(setup.captureCharFrame()).toContain("> Welcome Tour");
		press("\r"); expect(selected).toBe(1);
	});
}

test("a higher setup overlay blocks the picker, and closing the picker consumes Escape", async () => {
	openTutorialList(); let selected = 0;
	setup = await testRender(() => <TutorialList onSelect={() => { selected++; }} onClose={closeTutorialList} />, { width: 80, height: 24 });
	await settle(); openSetup("su2"); press("j"); press("\r");
	expect(selected).toBe(0); closeSetup(); press("\r"); expect(selected).toBe(1);
	let leaked = false; setup.renderer.keyInput.on("keypress", () => { leaked = true; });
	press("\x1b"); expect(state.tutorialListOpen).toBe(false); expect(leaked).toBe(false);
});

test("the App Escape handler closes the picker without exiting the active tutorial", async () => {
	startTutorial("welcome"); nextStep(); openTutorialList();
	function Composition() {
		useKeyboard(key => { handleGlobalEscapeKey(key); });
		return <><TutorialOverlay /><Show when={state.tutorialListOpen}>
			<TutorialList onClose={closeTutorialList} onSelect={() => {}} />
		</Show></>;
	}
	setup = await testRender(() => <Composition />, { width: 80, height: 24 });
	await settle(); const step = tutorialState.currentStepIndex;
	press("\x1b"); await settle();
	expect(state.tutorialListOpen).toBe(false);
	expect(tutorialState.activeTutorial?.id).toBe("welcome");
	expect(tutorialState.currentStepIndex).toBe(step);
});

test("wrapped selection follows layout when shrinking and expanding the terminal", async () => {
	openTutorialList();
	setup = await testRender(() => <TutorialList onClose={closeTutorialList} onSelect={() => {}} />, { width: 160, height: 50 });
	await settle(); const last = getTutorialsWithAvailability().length - 1;
	for (let index = 0; index < last; index++) press("j");
	await settle();
	for (const [width, height] of [[80, 24], [120, 40], [80, 24]]) {
		setup.resize(width, height); await settle(); await settle();
		const scroll = setup.renderer.root.findDescendantById("tutorial-courses") as ScrollBoxRenderable;
		const item = setup.renderer.root.findDescendantById(`tutorial-course-${last}`)!;
		expect(item.y).toBeGreaterThanOrEqual(scroll.viewport.y);
		expect(item.y + item.height).toBeLessThanOrEqual(scroll.viewport.y + scroll.viewport.height);
	}
	press("k"); setup.renderer.destroy(); setup = undefined;
	await new Promise(resolve => setTimeout(resolve, 20));
});
