/**
 * Tutorial Store
 * Manages tutorial state and progress
 */

import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { atomicWriteFileSync } from "../core/atomic-write";
import { join } from "node:path";
import { createStore } from "solid-js/store";
import { getDataDir } from "../core/paths";
import type { Tutorial, TutorialState, TutorialStep, TutorialTrigger } from "./types";
import { getTutorialById, ALL_TUTORIALS } from "./definitions";

// =============================================================================
// Persistence
// =============================================================================

// Sibling of learn-progress (~/.aerotui, AEROTUI_HOME-aware) — NOT ~/.config.
// The old homedir()/.config path split tutorial progress from its sibling and
// ignored AEROTUI_HOME (the isolation family).
const CONFIG_DIR = getDataDir();
const PROGRESS_FILE = join(CONFIG_DIR, "tutorial-progress.json");

function loadCompletedTutorials(): string[] {
	try {
		if (existsSync(PROGRESS_FILE)) {
			const data = readFileSync(PROGRESS_FILE, "utf-8");
			const parsed = JSON.parse(data);
			if (Array.isArray(parsed.completedTutorials)) {
				return parsed.completedTutorials;
			}
		}
	} catch {
		/* progress file missing, corrupted, or unreadable — start fresh */
	}
	return [];
}

function saveCompletedTutorials(completedTutorials: string[]): void {
	try {
		if (!existsSync(CONFIG_DIR)) {
			mkdirSync(CONFIG_DIR, { recursive: true });
		}
		atomicWriteFileSync(PROGRESS_FILE, JSON.stringify({ completedTutorials }, null, 2));
	} catch (err) {
		/* tutorial progress save is best-effort — user won't lose critical data */
		console.error("Failed to save tutorial progress:", err);
	}
}

// =============================================================================
// Store
// =============================================================================

const [tutorialState, setTutorialState] = createStore<TutorialState>({
	activeTutorial: null,
	currentStepIndex: 0,
	overlayVisible: false,
	completedTutorials: loadCompletedTutorials(), // Load persisted progress
	enabled: true,
});

// A delayed-step timer that outlives the tutorial (exit/complete/restart before it
// fires) would advance a stale or new tutorial. Track it and cancel on any of those.
let pendingStepTimer: ReturnType<typeof setTimeout> | null = null;
function clearPendingStep(): void {
	if (pendingStepTimer !== null) {
		clearTimeout(pendingStepTimer);
		pendingStepTimer = null;
	}
}

// =============================================================================
// Actions
// =============================================================================

/**
 * Start a tutorial by ID
 */
export function startTutorial(tutorialId: string): boolean {
	const tutorial = getTutorialById(tutorialId);
	if (!tutorial) return false;

	clearPendingStep(); // don't let a prior tutorial's delayed step fire into this one
	setTutorialState({
		activeTutorial: tutorial,
		currentStepIndex: 0,
		overlayVisible: true,
	});

	return true;
}

/**
 * Go to the next step
 * Respects optional delay defined in the next step
 */
export function nextStep(): void {
	if (!tutorialState.activeTutorial) return;

	const nextIndex = tutorialState.currentStepIndex + 1;

	if (nextIndex >= tutorialState.activeTutorial.steps.length) {
		// Tutorial complete
		completeTutorial();
	} else {
		const nextStepData = tutorialState.activeTutorial.steps[nextIndex];
		const delay = nextStepData?.delay ?? 0;

		if (delay > 0) {
			// Apply delay before showing next step — cancel any prior pending one.
			clearPendingStep();
			pendingStepTimer = setTimeout(() => {
				pendingStepTimer = null;
				setTutorialState("currentStepIndex", nextIndex);
			}, delay);
		} else {
			clearPendingStep();
			setTutorialState("currentStepIndex", nextIndex);
		}
	}
}

/**
 * Go to previous step
 */
export function prevStep(): void {
	if (!tutorialState.activeTutorial) return;
	if (tutorialState.currentStepIndex > 0) {
		setTutorialState("currentStepIndex", tutorialState.currentStepIndex - 1);
	}
}

/**
 * Complete the current tutorial
 */
export function completeTutorial(): void {
	if (!tutorialState.activeTutorial) return;

	const tutorialId = tutorialState.activeTutorial.id;
	// Dedupe — re-completing a tutorial otherwise grows the persisted list unbounded.
	const newCompletedList = [...new Set([...tutorialState.completedTutorials, tutorialId])];

	setTutorialState({
		completedTutorials: newCompletedList,
		activeTutorial: null,
		currentStepIndex: 0,
		overlayVisible: false,
	});

	// Persist to disk
	saveCompletedTutorials(newCompletedList);
}

/**
 * Skip/exit the current tutorial
 */
export function exitTutorial(): void {
	clearPendingStep();
	setTutorialState({
		activeTutorial: null,
		currentStepIndex: 0,
		overlayVisible: false,
	});
}

/**
 * Toggle tutorial overlay visibility
 */
export function toggleTutorialOverlay(): void {
	setTutorialState("overlayVisible", !tutorialState.overlayVisible);
}

/**
 * Show tutorial overlay
 */
export function showTutorialOverlay(): void {
	setTutorialState("overlayVisible", true);
}

/**
 * Hide tutorial overlay
 */
export function hideTutorialOverlay(): void {
	setTutorialState("overlayVisible", false);
}

/**
 * Enable/disable tutorials
 */
export function setTutorialsEnabled(enabled: boolean): void {
	setTutorialState("enabled", enabled);
}

/**
 * Check if a trigger matches the current event
 */
export function checkTrigger(
	trigger: TutorialTrigger,
	event: {
		type: "key" | "action" | "navigation" | "selection" | "manual";
		key?: string;
		ctrl?: boolean;
		shift?: boolean;
		action?: string;
		tab?: string;
		panel?: string;
		itemType?: string;
	},
): boolean {
	// Manual triggers never match events - they require explicit nextStep()
	if (trigger.type === "manual") return false;
	if (trigger.type !== event.type) return false;

	switch (trigger.type) {
		case "key":
			return (
				trigger.key === event.key &&
				!!trigger.ctrl === !!event.ctrl &&
				!!trigger.shift === !!event.shift
			);
		case "action":
			return trigger.action === event.action;
		case "navigation":
			if (trigger.tab && trigger.tab !== event.tab) return false;
			if (trigger.panel && trigger.panel !== event.panel) return false;
			return true;
		case "selection":
			return trigger.itemType === event.itemType;
		default:
			return false;
	}
}

/**
 * Handle an event and potentially advance the tutorial
 */
export function handleTutorialEvent(event: {
	type: "key" | "action" | "navigation" | "selection";
	key?: string;
	ctrl?: boolean;
	shift?: boolean;
	action?: string;
	tab?: string;
	panel?: string;
	itemType?: string;
}): void {
	if (!tutorialState.activeTutorial || !tutorialState.enabled) return;

	const currentStep = tutorialState.activeTutorial.steps[tutorialState.currentStepIndex];
	if (!currentStep) return;

	if (checkTrigger(currentStep.trigger, event)) {
		nextStep();
	}
}

// =============================================================================
// Getters
// =============================================================================

/**
 * Get current tutorial state
 */
export function getTutorialState(): TutorialState {
	return tutorialState;
}

/**
 * Get current step
 */
export function getCurrentStep(): TutorialStep | null {
	if (!tutorialState.activeTutorial) return null;
	return tutorialState.activeTutorial.steps[tutorialState.currentStepIndex] ?? null;
}

/**
 * Get progress percentage
 */
export function getProgress(): number {
	if (!tutorialState.activeTutorial) return 0;
	return ((tutorialState.currentStepIndex + 1) / tutorialState.activeTutorial.steps.length) * 100;
}

/**
 * Check if tutorials are active
 */
export function isTutorialActive(): boolean {
	return tutorialState.activeTutorial !== null && tutorialState.overlayVisible;
}

/**
 * Get all available tutorials
 */
export function getAvailableTutorials(): Tutorial[] {
	return ALL_TUTORIALS.filter((tutorial) => {
		if (tutorial.prerequisites) {
			return tutorial.prerequisites.every((prereq) =>
				tutorialState.completedTutorials.includes(prereq),
			);
		}
		return true;
	});
}

/**
 * Course-map view: EVERY tutorial with its lock state, so the selector can show
 * the recommended path (locked entries greyed with their missing prerequisite
 * named) instead of hiding them. Also exposes the completion state.
 */
export function getTutorialsWithAvailability(): Array<{
	tutorial: Tutorial;
	completed: boolean;
	/** Names of prerequisites not yet completed (empty = unlocked). */
	missingPrereqs: string[];
}> {
	return ALL_TUTORIALS.map((tutorial) => {
		const missing =
			tutorial.prerequisites?.filter(
				(prereq) => !tutorialState.completedTutorials.includes(prereq),
			) ?? [];
		return {
			tutorial,
			completed: tutorialState.completedTutorials.includes(tutorial.id),
			missingPrereqs: missing.map(
				(id) => ALL_TUTORIALS.find((t) => t.id === id)?.name ?? id,
			),
		};
	});
}

/**
 * Check if a tutorial is completed
 */
export function isTutorialCompleted(tutorialId: string): boolean {
	return tutorialState.completedTutorials.includes(tutorialId);
}

// Export state for reactive access
export { tutorialState };
