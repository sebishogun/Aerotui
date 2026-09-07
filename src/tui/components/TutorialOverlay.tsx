/**
 * Tutorial Overlay Component
 * Shows tutorial steps and instructions
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import {
	exitTutorial,
	getCurrentStep,
	getProgress,
	getTutorialsWithAvailability,
	getTutorialState,
	nextStep,
	prevStep,
	tutorialState,
} from "../../tutorials/store";
import {
	anyBlockingOverlayOpen,
	isAnyOverlayOpen,
	state,
} from "../stores/appStore";

// =============================================================================
// Tutorial Overlay
// =============================================================================

export function TutorialOverlay() {
	const currentStep = createMemo(() => getCurrentStep());
	const progress = createMemo(() => getProgress());

	useKeyboard((key) => {
		// Only handle keys when tutorial is active
		if (!tutorialState.activeTutorial || !tutorialState.overlayVisible) return false;

		// Block when other overlays are open — derived from the overlay registry
		// (hand-written boolean lists here missed every newly added overlay).
		if (isAnyOverlayOpen()) return false;

		switch (key.name) {
			case "escape":
				exitTutorial();
				return true; // Consumed - exit tutorial
			case "return":
			case "n":
				// Next step (for manual triggers only)
				if (currentStep()?.trigger.type === "manual") {
					nextStep();
					return true; // Consumed - only when advancing manual step
				}
				return false; // Let Enter pass through for other uses (e.g., search confirm)
			case "backspace":
				prevStep();
				return true; // Consumed - go back
		}

		// Don't consume other keys - let them pass through to normal handlers
		// This allows search (/), analysis (a), polar (p), navigation (j/k/h/l), etc. to work
		return false;
	});

	// Background color constant for all elements
	const BG = "#0a0a2a";

	// Pre-compute all text values to avoid rendering issues
	const tutorialName = () => tutorialState.activeTutorial?.name ?? "";
	const stepCount = () => `Step ${tutorialState.currentStepIndex + 1}/${tutorialState.activeTutorial?.steps.length ?? 0}`;
	const progressBar = () => {
		const filled = Math.floor(progress() / 5);
		return `[${"=".repeat(filled)}${"-".repeat(20 - filled)}] ${Math.round(progress())}%`;
	};
	const stepTitle = () => currentStep()?.title ?? "";
	const stepInstruction = () => currentStep()?.instruction ?? "";
	const footerLeft = () => currentStep()?.trigger.type === "manual" ? "[Enter] Next" : "Complete action to continue";

	return (
		<Show when={tutorialState.activeTutorial && tutorialState.overlayVisible && !state.setupOpen}>
			<box
				position="absolute"
				bottom={2}
				left={2}
				right={2}
				height={16}
				border
				borderColor="#00aaff"
				backgroundColor={BG}
				flexDirection="column"
				padding={1}
				zIndex={100}
			>
				{/* Header - single line with pre-computed text */}
				<box height={1} width="100%" backgroundColor={BG}>
					<text fg="#00aaff" bg={BG} attributes={TextAttributes.BOLD}>
						{`${tutorialName()}                                        ${stepCount()}`}
					</text>
				</box>

				{/* Progress bar - single text element */}
				<box height={1} marginTop={1} width="100%" backgroundColor={BG}>
					<text fg="#00aaff" bg={BG}>{progressBar()}</text>
				</box>

				{/* Step content */}
				<Show when={currentStep()}>
					<box flexDirection="column" marginTop={1} width="100%" backgroundColor={BG}>
						<box height={1} width="100%" backgroundColor={BG}>
							<text fg="#ffffff" bg={BG} attributes={TextAttributes.BOLD}>
								{stepTitle()}
							</text>
						</box>
						{/* Instruction: three rows so longer steps (CFD field view, VSP intro)
						    wrap instead of clipping at the old fixed 2 rows. */}
						<box height={3} width="100%" backgroundColor={BG}>
							<text fg="#cccccc" bg={BG}>{stepInstruction()}</text>
						</box>

						{/* Hints */}
						<Show when={currentStep()?.hints && currentStep()!.hints!.length > 0}>
							<box marginTop={1} flexDirection="column" width="100%" backgroundColor={BG}>
								<For each={currentStep()?.hints ?? []}>
									{(hint) => (
										<box height={1} width="100%" backgroundColor={BG}>
											<text fg="#666666" bg={BG}>{`- ${hint}`}</text>
										</box>
									)}
								</For>
							</box>
						</Show>

						{/* Theory link — the Learn course module behind this step (opens via :learn) */}
						<Show when={currentStep()?.learn}>
							<box height={1} width="100%" backgroundColor={BG} marginTop={1}>
								<text fg="#00d0ff" bg={BG}>
									{`theory → :learn ${currentStep()!.learn}  (Shift+L)`}
								</text>
							</box>
						</Show>
					</box>
				</Show>

				{/* Footer */}
				<box flexGrow={1} backgroundColor={BG} />
				<box height={1} width="100%" backgroundColor={BG}>
					<text fg="#555555" bg={BG}>{`${footerLeft()}                    [Backspace] Back | [Esc] Exit`}</text>
				</box>
			</box>
		</Show>
	);
}

// =============================================================================
// Tutorial List Component (for selecting tutorials)
// =============================================================================

export function TutorialList(props: {
	onSelect: (tutorialId: string) => void;
	onClose: () => void;
}) {
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	// Course map: ALL tutorials with lock state — locked ones render greyed with
	// their missing prerequisite, so the path (Welcome → First Analysis → …) is
	// visible instead of hidden.
	const entries = createMemo(() => getTutorialsWithAvailability());
	const selectableCount = createMemo(
		() => entries().filter((e) => e.missingPrereqs.length === 0).length,
	);

	useKeyboard((key) => {
		// Block when any OTHER overlay is open. Registry-derived, but NOT
		// isAnyOverlayOpen(): that includes tutorialListOpen itself and would
		// self-deadlock this handler while the list is showing.
		if (anyBlockingOverlayOpen() || state.globalSearchOpen || state.modelPaletteOpen)
			return;

		const list = entries();
		switch (key.name) {
			case "j":
			case "down": {
				// Step over locked entries so the highlight never rests on one.
				let next = Math.min(selectedIndex() + 1, list.length - 1);
				while (next < list.length - 1 && list[next].missingPrereqs.length > 0) next++;
				setSelectedIndex(next);
				break;
			}
			case "k":
			case "up": {
				let prev = Math.max(selectedIndex() - 1, 0);
				while (prev > 0 && list[prev].missingPrereqs.length > 0) prev--;
				setSelectedIndex(prev);
				break;
			}
			case "return": {
				const entry = list[selectedIndex()];
				if (entry && entry.missingPrereqs.length === 0) {
					props.onSelect(entry.tutorial.id);
				}
				break;
			}
			case "escape":
			case "q":
				props.onClose();
				break;
		}
	});

	const BG = "#0a0a2a";
	const BG_SELECTED = "#2a2a4e";

	return (
		<box
			position="absolute"
			top={4}
			left={10}
			right={10}
			bottom={4}
			border
			borderColor="#00aaff"
			backgroundColor={BG}
			flexDirection="column"
			padding={2}
			zIndex={100}
		>
			<box height={1} width="100%" backgroundColor={BG}>
				<text fg="#00aaff" bg={BG} attributes={TextAttributes.BOLD}>
					Available Tutorials
				</text>
			</box>
			<box height={1} width="100%" backgroundColor={BG}>
				<text fg="#888888" bg={BG}>Select a tutorial to begin — follow the path, greyed ones unlock</text>
			</box>
			<box height={1} backgroundColor={BG} />

			<For each={entries()}>
				{(entry, index) => {
					const isSelected = () => index() === selectedIndex();
					const locked = entry.missingPrereqs.length > 0;
					const bgColor = () => (isSelected() ? BG_SELECTED : BG);
					return (
						<box
							backgroundColor={bgColor()}
							padding={1}
							flexDirection="column"
							width="100%"
						>
							<box height={1} width="100%" backgroundColor={bgColor()}>
								<text
									fg={
										locked
											? "#555555"
											: entry.completed
												? "#00ff88"
												: isSelected()
													? "#00ff88"
													: "#ffffff"
									}
									bg={bgColor()}
								>
									{`${locked ? "🔒 " : entry.completed ? "✓ " : "  "}${entry.tutorial.name} (${entry.tutorial.duration})`}
								</text>
							</box>
							<box height={1} width="100%" backgroundColor={bgColor()}>
								<text fg={locked ? "#444444" : "#666666"} bg={bgColor()}>
									{locked
										? `requires: ${entry.missingPrereqs.join(", ")}`
										: entry.tutorial.description}
								</text>
							</box>
						</box>
					);
				}}
			</For>

			<box flexGrow={1} backgroundColor={BG} />
			<box height={1} width="100%" backgroundColor={BG}>
				<text fg="#555555" bg={BG}>
					{`[Enter] Start | [Esc] Close  ·  ${selectableCount()}/${entries().length} unlocked`}
				</text>
			</box>
		</box>
	);
}
