import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show, batch, createSignal } from "solid-js";
import { createAirfoil } from "../../core/airfoil";
import { FEATURE_CATALOG } from "../../integrations/deps/catalog";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { themedScrollbarOptions } from "./ui";
import { STUDENT_EXERCISES, type StudentExercise } from "../student-exercises";
import {
	closeExerciseChooser, openLearn, openSetup, selectAirfoil, setActiveTab,
	setAlphaRange, setEngine, setMach, setReynolds, setStatusMessage,
} from "../stores/appStore";

function openWorkspace(exercise: StudentExercise): void {
	batch(() => {
		closeExerciseChooser();
		if (exercise.id === "section") {
			setEngine("analytical"); setReynolds(1e6); setMach(0); setAlphaRange(-5, 10, 1);
			selectAirfoil(createAirfoil("NACA 2412"));
		}
		setActiveTab(exercise.tab);
		setStatusMessage(exercise.id === "section" ? "Analytical example ready · a: point · p: polar · e: export · :start: exercises" : "Exercise workspace · :start: instructions and tool setup");
	});
}

export function ExerciseChooser() {
	const dims = useTerminalDimensions();
	const width = () => Math.max(1, Math.min(88, dims().width - 2));
	const height = () => Math.max(1, dims().height - 2);
	const [choice, setChoice] = createSignal(0);
	const [phase, setPhase] = createSignal<"choices" | "exercise" | "setup">("choices");
	const [feature, setFeature] = createSignal(0);
	const exercise = () => STUDENT_EXERCISES[choice()];
	const featureRows = () => Math.max(1, height() - 8);
	const visibleFeatures = () => exercise().setup.slice(Math.max(0, feature() - featureRows() + 1), Math.max(featureRows(), feature() + 1));
	let details: ScrollBoxRenderable | undefined;
	const choose = (index: number): void => { setChoice(index); setFeature(0); setPhase("exercise"); details?.scrollTo(0); };
	useGuardedKeyboard("exercise-chooser", key => {
		if (key.ctrl || key.meta || key.option) return;
		const consume = (): void => { key.preventDefault(); key.stopPropagation(); };
		if (key.name === "escape" || key.name === "q") {
			consume();
			if (phase() === "setup") setPhase("exercise");
			else if (phase() === "exercise") setPhase("choices");
			else closeExerciseChooser();
			return;
		}
		if (dims().width < 80 || dims().height < 24) return;
		if (phase() === "choices") {
			if (key.name === "j" || key.name === "down") { consume(); setChoice(i => Math.min(i + 1, STUDENT_EXERCISES.length - 1)); }
			else if (key.name === "k" || key.name === "up") { consume(); setChoice(i => Math.max(0, i - 1)); }
			else if (key.name === "return") { consume(); choose(choice()); }
			else if (/^[1-4]$/.test(key.name)) { consume(); choose(Number(key.name) - 1); }
		} else if (phase() === "setup") {
			if (key.name === "j" || key.name === "down") { consume(); setFeature(i => Math.min(i + 1, exercise().setup.length - 1)); }
			else if (key.name === "k" || key.name === "up") { consume(); setFeature(i => Math.max(0, i - 1)); }
			else if (key.name === "return") {
				consume(); const selected = exercise().setup[feature()];
				if (selected) batch(() => { closeExerciseChooser(); openSetup(selected); });
			}
		} else {
			if (key.name === "return") { consume(); openWorkspace(exercise()); }
			else if (key.name === "l") { consume(); batch(() => { closeExerciseChooser(); openLearn(exercise().module); }); }
			else if (key.name === "s" && exercise().setup.length) { consume(); setPhase("setup"); }
			else if (["j", "down", "k", "up", "pagedown", "pageup"].includes(key.name)) {
				consume(); const direction = ["j", "down", "pagedown"].includes(key.name) ? 1 : -1;
				details?.scrollBy(direction * (key.name.startsWith("page") ? Math.max(1, (details?.viewport.height ?? 2) - 1) : 1));
			}
		}
	});
	return <box position="absolute" top={1} left={Math.max(0, Math.floor((dims().width - width()) / 2))}
		width={width()} height={height()} border borderColor="#5eafff" backgroundColor="#111820"
		flexDirection="column" paddingX={1} zIndex={100}>
		<text fg="#8ac8ff" attributes={TextAttributes.BOLD} flexShrink={0}>{phase() === "choices" ? "Welcome to AeroTUI · Choose an exercise" : exercise().title}</text>
		<Show when={dims().width >= 80 && dims().height >= 24} fallback={<text flexGrow={1}>Use at least 80 columns and 24 rows. Esc goes back or closes.</text>}>
			<Show when={phase() === "choices"} fallback={<Show when={phase() === "exercise"} fallback={<>
				<text fg="#d6e0eb" flexShrink={0}>Choose the next tool to inspect. Setup checks one feature at a time.</text>
				<text fg="#acb7c5" flexShrink={0}>Installation choices depend on the selected feature and platform.</text>
				<box flexDirection="column" flexGrow={1} minHeight={0} paddingTop={1}>
					<For each={visibleFeatures()}>{id => <text flexShrink={0} fg={id === exercise().setup[feature()] ? "#8ac8ff" : "#d6e0eb"}>
						{id === exercise().setup[feature()] ? "> " : "  "}{FEATURE_CATALOG[id].displayName}</text>}</For>
				</box>
				<text fg="#acb7c5" flexShrink={0}>{feature() + 1}/{exercise().setup.length} · No tools are installed by this chooser.</text>
			</>}>
				<scrollbox id="exercise-details" ref={value => { details = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ flexDirection: "column", paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<text fg="#8ac8ff" flexShrink={0} marginBottom={1}>Read first · then open the workspace when ready</text>
					<For each={exercise().steps}>{(step, index) => <text fg="#d6e0eb" flexShrink={0} marginBottom={1}>{index() + 1}. {step}</text>}</For>
				</scrollbox>
			</Show>}>
				<text fg="#d6e0eb" flexShrink={0}>Learn before installing tools. You can change paths later with :start.</text>
				<box flexDirection="column" flexGrow={1} minHeight={0} paddingTop={1}>
					<For each={STUDENT_EXERCISES}>{(item, index) => <box id={`student-exercise-${item.id}`} flexDirection="column" flexShrink={0} marginBottom={1}
						onMouseDown={event => { if (event.button === 0) { event.stopPropagation(); choose(index()); } }}>
						<text fg={index() === choice() ? "#8ac8ff" : "#d6e0eb"} flexShrink={0}>{index() === choice() ? "> " : "  "}{index() + 1}. {item.title}</text>
						<text fg="#acb7c5" flexShrink={0}>{item.summary}</text>
					</box>}</For>
				</box>
			</Show>
		</Show>
		<text fg="#8ac8ff" flexShrink={0}>{phase() === "choices" ? "1–4 / j/k: choose · Enter: read · Esc: explore without setup"
			: phase() === "setup" ? "j/k: choose · Enter: inspect setup · Esc: back"
			: `Enter: open workspace · l: lesson${exercise().setup.length ? " · s: set up tools" : ""} · Esc: back`}</text>
		<Show when={phase() === "exercise"}><text fg="#acb7c5" flexShrink={0}>j/k / PgUp/PgDn: scroll · :start reopens these instructions</text></Show>
	</box>;
}
