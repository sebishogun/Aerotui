/**
 * Tutorial System Types
 */

import type { TabId, PanelId } from "../core/types";

// =============================================================================
// Tutorial Types
// =============================================================================

export type TutorialTrigger =
	| { type: "key"; key: string; ctrl?: boolean; shift?: boolean }
	| { type: "action"; action: string }
	| { type: "navigation"; tab?: TabId; panel?: PanelId }
	| { type: "selection"; itemType: "airfoil" | "polar" }
	| { type: "manual" }; // User clicks "Next"

export interface TutorialStep {
	/** Unique step ID */
	id: string;
	/** Step title */
	title: string;
	/** Main instruction text */
	instruction: string;
	/** Optional hints */
	hints?: string[];
	/** Target panel to highlight */
	targetPanel?: PanelId;
	/** Target tab (auto-switch if needed) */
	targetTab?: TabId;
	/** Learn-course module for the theory behind this step (shown as a
	 *  "theory: :learn <module>" hint — the reader opens at its first section). */
	learn?: string;
	/** How to trigger completion */
	trigger: TutorialTrigger;
	/** Optional delay before showing (ms) */
	delay?: number;
}

export interface Tutorial {
	/** Tutorial ID */
	id: string;
	/** Tutorial name */
	name: string;
	/** Description */
	description: string;
	/** Estimated duration */
	duration: string;
	/** Steps */
	steps: TutorialStep[];
	/** Prerequisites (other tutorial IDs) */
	prerequisites?: string[];
}

export interface TutorialProgress {
	/** Tutorial ID */
	tutorialId: string;
	/** Current step index */
	currentStep: number;
	/** Completed step IDs */
	completedSteps: string[];
	/** Started timestamp */
	startedAt: Date;
	/** Completed timestamp */
	completedAt?: Date;
}

export interface TutorialState {
	/** Active tutorial (if any) */
	activeTutorial: Tutorial | null;
	/** Current step index */
	currentStepIndex: number;
	/** Whether tutorial overlay is visible */
	overlayVisible: boolean;
	/** Completed tutorials */
	completedTutorials: string[];
	/** Whether tutorials are enabled */
	enabled: boolean;
}
