/**
 * Tutorial Overlay Component
 * Shows tutorial steps and instructions
 */

import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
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
	isAnyOverlayOpen,
	state,
} from "../stores/appStore";

import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { themedScrollbarOptions } from "./ui";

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
	const renderer = useRenderer();
	const dimensions = useTerminalDimensions();
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	const entries = createMemo(() => getTutorialsWithAvailability());
	const selectableCount = createMemo(() => entries().filter(entry => entry.missingPrereqs.length === 0).length);
	const width = () => Math.max(24, Math.min(110, dimensions().width - 2));
	const height = () => Math.max(10, dimensions().height - 3);
	let list: ScrollBoxRenderable | undefined;
	let followTimer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => { if (followTimer) clearTimeout(followTimer); });

	// Resize events run after layout changes, unlike the terminal-size signal.
	// Defer the scroll write so it cannot re-enter the layout pass.
	const followSelection = (): void => {
		if (followTimer) clearTimeout(followTimer);
		followTimer = setTimeout(() => {
			const index = selectedIndex();
			const item = renderer.root.findDescendantById(`tutorial-course-${index}`);
			if (!list || !item) return;
			const offset = item.y - list.viewport.y + list.scrollTop;
			if (item.y < list.viewport.y) list.scrollTo(offset);
			else if (item.y + item.height > list.viewport.y + list.viewport.height)
				list.scrollTo(Math.max(0, offset + Math.min(item.height, list.viewport.height) - list.viewport.height));
		}, 0);
	};
	createEffect(() => { selectedIndex(); entries(); followSelection(); });
	onMount(() => {
		const mountedList = list;
		// Preserve ScrollBox's own onSizeChange callbacks and scrollbar updates.
		mountedList?.viewport.on("resize", followSelection);
		mountedList?.content.on("resize", followSelection);
		onCleanup(() => {
			mountedList?.viewport.off("resize", followSelection);
			mountedList?.content.off("resize", followSelection);
		});
	});

	useGuardedKeyboard("tutorial-list", key => {
		if (key.ctrl || key.meta || key.option) return;
		const consume = (): void => { key.preventDefault(); key.stopPropagation(); };
		switch (key.name) {
			case "j":
			case "down":
				consume(); setSelectedIndex(value => Math.min(value + 1, entries().length - 1)); break;
			case "k":
			case "up":
				consume(); setSelectedIndex(value => Math.max(0, value - 1)); break;
			case "return": {
				consume();
				const entry = entries()[selectedIndex()];
				if (entry && entry.missingPrereqs.length === 0) props.onSelect(entry.tutorial.id);
				break;
			}
			case "escape":
			case "q":
				consume(); props.onClose(); break;
		}
	});

	const BG = "#0a0a2a";
	return <box position="absolute" top={1}
		left={Math.max(0, Math.floor((dimensions().width - width()) / 2))}
		width={width()} height={height()} border borderColor="#00aaff"
		backgroundColor={BG} flexDirection="column" paddingX={1} zIndex={100}>
		<text fg="#00aaff" bg={BG} attributes={TextAttributes.BOLD} flexShrink={0}>Available Tutorials</text>
		<text fg="#aaaaaa" bg={BG} flexShrink={0}>Browse the course path. Locked courses show what to finish first.</text>
		<scrollbox id="tutorial-courses" ref={value => { list = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false}
			contentOptions={{ flexDirection: "column", paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
			<For each={entries()}>{(entry, index) => {
				const selected = () => index() === selectedIndex();
				const locked = () => entry.missingPrereqs.length > 0;
				const background = () => selected() ? "#2a2a4e" : BG;
				return <box id={`tutorial-course-${index()}`} flexDirection="column" flexShrink={0}
					backgroundColor={background()} marginBottom={1}>
					<text fg={selected() ? "#8ac8ff" : locked() ? "#999999" : "#ffffff"}
						bg={background()} flexShrink={0}>
						{`${selected() ? "> " : "  "}${entry.tutorial.name} (${entry.tutorial.duration})${entry.completed ? " · completed" : ""}`}
					</text>
					<text fg={locked() ? "#ffcf88" : "#bbbbbb"} bg={background()} flexShrink={0}>
						{locked() ? `Locked · finish: ${entry.missingPrereqs.join(", ")}` : entry.tutorial.description}
					</text>
				</box>;
			}}</For>
		</scrollbox>
		<text fg="#8ac8ff" bg={BG} flexShrink={0}>
			{`j/k: browse · Enter: start · Esc: close · ${selectableCount()}/${entries().length} unlocked`}
		</text>
	</box>;
}
