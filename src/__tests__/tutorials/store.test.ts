/**
 * Tutorial store — the pure trigger matcher and the tutorial state machine.
 *
 * completeTutorial persists to ~/.config/aerotui/tutorial-progress.json, so the
 * one test that exercises it snapshots and restores that file.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	startTutorial,
	nextStep,
	prevStep,
	exitTutorial,
	completeTutorial,
	toggleTutorialOverlay,
	showTutorialOverlay,
	hideTutorialOverlay,
	setTutorialsEnabled,
	checkTrigger,
	handleTutorialEvent,
	getTutorialState,
	getCurrentStep,
	getProgress,
	isTutorialActive,
	getAvailableTutorials,
	getTutorialsWithAvailability,
	isTutorialCompleted,
} from "../../tutorials/store";
import type { TutorialTrigger } from "../../tutorials/types";

describe("checkTrigger", () => {
	test("manual triggers never match an event", () => {
		expect(checkTrigger({ type: "manual" }, { type: "manual" })).toBe(false);
	});

	test("a type mismatch never matches", () => {
		expect(checkTrigger({ type: "key", key: "a" }, { type: "action", action: "x" })).toBe(false);
	});

	test("key triggers compare key + ctrl + shift", () => {
		const trig: TutorialTrigger = { type: "key", key: "?", shift: true };
		expect(checkTrigger(trig, { type: "key", key: "?", shift: true })).toBe(true);
		expect(checkTrigger(trig, { type: "key", key: "?" })).toBe(false); // missing shift
		expect(checkTrigger({ type: "key", key: "a" }, { type: "key", key: "b" })).toBe(false);
	});

	test("action triggers compare the action name", () => {
		expect(checkTrigger({ type: "action", action: "run" }, { type: "action", action: "run" })).toBe(true);
		expect(checkTrigger({ type: "action", action: "run" }, { type: "action", action: "stop" })).toBe(false);
	});

	test("navigation triggers match when the constrained tab/panel agree", () => {
		const trig = { type: "navigation", tab: "analysis" } as TutorialTrigger;
		expect(checkTrigger(trig, { type: "navigation", tab: "analysis" })).toBe(true);
		expect(checkTrigger(trig, { type: "navigation", tab: "design" })).toBe(false);
		// An unconstrained navigation trigger matches any navigation event.
		expect(checkTrigger({ type: "navigation" } as TutorialTrigger, { type: "navigation", tab: "vault" })).toBe(true);
	});

	test("selection triggers compare itemType", () => {
		const trig = { type: "selection", itemType: "airfoil" } as TutorialTrigger;
		expect(checkTrigger(trig, { type: "selection", itemType: "airfoil" })).toBe(true);
		expect(checkTrigger(trig, { type: "selection", itemType: "polar" })).toBe(false);
	});
});

describe("tutorial state machine", () => {
	beforeEach(() => {
		exitTutorial();
		setTutorialsEnabled(true);
	});

	test("startTutorial activates a known tutorial and rejects an unknown one", () => {
		expect(startTutorial("welcome")).toBe(true);
		const s = getTutorialState();
		expect(s.activeTutorial?.id).toBe("welcome");
		expect(s.currentStepIndex).toBe(0);
		expect(s.overlayVisible).toBe(true);
		expect(isTutorialActive()).toBe(true);

		expect(startTutorial("does-not-exist")).toBe(false);
	});

	test("nextStep advances and prevStep clamps at zero", () => {
		startTutorial("welcome");
		expect(getCurrentStep()?.id).toBe("welcome-intro");

		nextStep();
		expect(getTutorialState().currentStepIndex).toBe(1);

		prevStep();
		expect(getTutorialState().currentStepIndex).toBe(0);
		prevStep(); // already at 0 — stays
		expect(getTutorialState().currentStepIndex).toBe(0);
	});

	test("getProgress reflects position through the steps", () => {
		startTutorial("welcome");
		const total = getTutorialState().activeTutorial!.steps.length;
		expect(getProgress()).toBeCloseTo((1 / total) * 100, 5);
		nextStep();
		expect(getProgress()).toBeCloseTo((2 / total) * 100, 5);
	});

	test("exitTutorial clears state without completing", () => {
		startTutorial("welcome");
		exitTutorial();
		const s = getTutorialState();
		expect(s.activeTutorial).toBeNull();
		expect(s.overlayVisible).toBe(false);
		expect(isTutorialActive()).toBe(false);
		expect(getCurrentStep()).toBeNull();
		expect(getProgress()).toBe(0);
	});

	test("overlay show/hide/toggle", () => {
		startTutorial("welcome"); // overlay visible
		hideTutorialOverlay();
		expect(getTutorialState().overlayVisible).toBe(false);
		showTutorialOverlay();
		expect(getTutorialState().overlayVisible).toBe(true);
		toggleTutorialOverlay();
		expect(getTutorialState().overlayVisible).toBe(false);
	});

	test("handleTutorialEvent advances only on a matching trigger", () => {
		startTutorial("welcome");
		nextStep();
		nextStep(); // step 2 = welcome-tabs, trigger navigation tab:analysis
		expect(getCurrentStep()?.id).toBe("welcome-tabs");

		handleTutorialEvent({ type: "navigation", tab: "design" }); // wrong tab
		expect(getCurrentStep()?.id).toBe("welcome-tabs");

		handleTutorialEvent({ type: "navigation", tab: "analysis" }); // matches
		expect(getCurrentStep()?.id).toBe("welcome-help"); // step 3, key "?"

		handleTutorialEvent({ type: "key", key: "?" }); // matches
		expect(getTutorialState().currentStepIndex).toBe(4);
	});

	test("handleTutorialEvent is inert when disabled or inactive", () => {
		// inactive
		handleTutorialEvent({ type: "key", key: "?" });
		expect(isTutorialActive()).toBe(false);

		// active but disabled
		startTutorial("welcome");
		nextStep();
		nextStep(); // navigation step
		setTutorialsEnabled(false);
		handleTutorialEvent({ type: "navigation", tab: "analysis" });
		expect(getCurrentStep()?.id).toBe("welcome-tabs"); // did not advance
	});

	test("getAvailableTutorials always includes the no-prerequisite welcome tour", () => {
		const ids = getAvailableTutorials().map((t) => t.id);
		expect(ids).toContain("welcome");
	});

	test("getTutorialsWithAvailability shows the full course map with lock state", () => {
		exitTutorial();
		const all = getTutorialsWithAvailability();
		// Every tutorial appears (locked or not) — the course map is not filtered.
		expect(all.length).toBeGreaterThanOrEqual(7);
		// Welcome never has prerequisites; first-analysis is locked exactly when
		// welcome is not yet completed (order-independent — a sibling test may
		// already have completed it).
		const welcome = all.find((e) => e.tutorial.id === "welcome")!;
		const first = all.find((e) => e.tutorial.id === "first-analysis")!;
		expect(welcome.missingPrereqs).toEqual([]);
		expect(first.missingPrereqs.length === 0).toBe(welcome.completed);

		// Completing the prerequisite always unlocks the dependent in the map too.
		startTutorial("welcome");
		completeTutorial();
		const after = getTutorialsWithAvailability();
		expect(after.find((e) => e.tutorial.id === "welcome")!.completed).toBe(true);
		expect(after.find((e) => e.tutorial.id === "first-analysis")!.missingPrereqs).toEqual([]);
	});
});

describe("completeTutorial (persists progress)", () => {
	const file = join(homedir(), ".config", "aerotui", "tutorial-progress.json");
	let snapshot: string | null = null;

	beforeAll(() => {
		snapshot = existsSync(file) ? readFileSync(file, "utf-8") : null;
	});
	afterAll(() => {
		if (snapshot === null) {
			if (existsSync(file)) rmSync(file);
		} else {
			writeFileSync(file, snapshot, "utf-8");
		}
	});

	test("completing a tutorial marks it done and unlocks dependents", () => {
		exitTutorial();
		startTutorial("welcome");
		completeTutorial();

		expect(isTutorialCompleted("welcome")).toBe(true);
		expect(getTutorialState().activeTutorial).toBeNull();
		// first-analysis requires welcome → now available.
		expect(getAvailableTutorials().map((t) => t.id)).toContain("first-analysis");
	});

	test("nextStep past the last step completes the tutorial", () => {
		exitTutorial();
		startTutorial("welcome");
		const total = getTutorialState().activeTutorial!.steps.length;
		for (let i = 0; i < total; i++) nextStep();
		expect(getTutorialState().activeTutorial).toBeNull();
		expect(isTutorialCompleted("welcome")).toBe(true);
	});
});
