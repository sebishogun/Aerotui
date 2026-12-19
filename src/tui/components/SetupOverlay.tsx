import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show, createMemo, createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import type { DependencyObservation } from "../../integrations/deps/report";
import { DEPENDENCY_CATALOG, FEATURE_CATALOG, isFeatureId, type FeatureId } from "../../integrations/deps/catalog";
import { createSetupSession, isOpenFOAMSetupFeature, type SetupAdapters, type SetupView, type SetupPlan } from "../setup-session";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeSetup, state } from "../stores/appStore";
import { themedScrollbarOptions } from "./ui";

const FEATURES = Object.keys(FEATURE_CATALOG) as FeatureId[];
const LABELS = { missing: "Missing", detected: "Found; not verified", "activation-required": "Activation needed",
	incompatible: "Incompatible", broken: "Check failed", operational: "Operation verified", "not-checked": "Not verified" };

export function SetupOverlay(props: { adapters?: SetupAdapters } = {}) {
	const dims = useTerminalDimensions();
	const width = () => Math.max(20, Math.min(110, dims().width - 2));
	const height = () => Math.max(10, dims().height - 2);
	const initial = isFeatureId(state.setupFeature) ? state.setupFeature : "core";
	const [view, setView] = createSignal<SetupView>({ feature: initial, phase: "summary", busy: false,
		solverPath: "", gmshPath: "", activationPath: "", message: "Looking for this feature's tools…" });
	const session = createSetupSession(initial, setView, props.adapters);
	const [choosing, setChoosing] = createSignal(false);
	const [choice, setChoice] = createSignal(FEATURES.indexOf(initial));
	const [field, setField] = createSignal(0);
	const openfoam = () => isOpenFOAMSetupFeature(view().feature);
	const canSelect = () => view().feature === "su2" || openfoam();
	const reviewFiles = createMemo(() => {
		const plan = view().plan;
		if (!plan) return [];
		return plan.route === "existing-foundation13"
			? [{ label: "Activation script", file: plan.activation }, ...Object.entries(plan.tools).map(([label, file]) => ({ label, file }))]
			: [{ label: "SU2", file: plan.solver }, { label: "Gmsh", file: plan.gmsh }];
	});
	let details: ScrollBoxRenderable | undefined;
	const dependencies = createMemo(() => [...new Set(FEATURE_CATALOG[view().feature].requirements.flat())]);
	const visibleFeatures = createMemo(() => {
		const count = Math.max(3, height() - 9);
		const first = Math.max(0, Math.min(choice() - Math.floor(count / 2), FEATURES.length - count));
		return FEATURES.slice(first, first + count);
	});
	onMount(() => { void session.inspect(); });
	onCleanup(() => { void session.dispose(); });
	const top = (): void => { details?.scrollTo(0); };
	const edit = (): void => { session.editPaths(); setField(0); top(); };
	useGuardedKeyboard("setup", key => {
		const consume = (): void => { key.preventDefault(); key.stopPropagation(); };
		if (key.name === "escape") {
			consume();
			if (view().busy) { void session.cancel(); return; }
			if (choosing()) { setChoosing(false); return; }
			if (view().phase !== "summary") { void session.inspect(); top(); return; }
			closeSetup(); return;
		}
		if (view().busy) {
			consume();
			if (key.ctrl && key.name === "c") void session.cancel();
			return;
		}
		if (view().phase === "paths") {
			if (key.name === "tab") { consume(); const count = openfoam() ? 3 : 2; setField(value => (value + (key.shift ? count - 1 : 1)) % count); }
			else if (key.name === "return") { consume(); void session.preview(); top(); }
			else if (key.name === "pageup" || key.name === "pagedown") { consume(); details?.scrollBy((key.name === "pageup" ? -1 : 1) * Math.max(1, (details?.viewport.height ?? 8) - 1)); }
			return;
		}
		if (key.ctrl || key.meta || key.option) return;
		if (choosing()) {
			consume();
			if (key.name === "j" || key.name === "down") setChoice(value => Math.min(FEATURES.length - 1, value + 1));
			if (key.name === "k" || key.name === "up") setChoice(value => Math.max(0, value - 1));
			if (key.name === "return") { setChoosing(false); void session.selectFeature(FEATURES[choice()]); top(); }
			return;
		}
		if (key.name === "pagedown" || key.name === "pageup" || key.name === "j" || key.name === "k") {
			consume(); const distance = key.name.startsWith("page") ? Math.max(1, (details?.viewport.height ?? 8) - 1) : 1;
			details?.scrollBy((key.name === "pageup" || key.name === "k") ? -distance : distance); return;
		}
		if (view().phase === "review") {
			if (key.name === "a") { consume(); void session.apply(); top(); }
			else if (key.name === "e") { consume(); edit(); }
			return;
		}
		if (key.name === "f") { consume(); setChoice(FEATURES.indexOf(view().feature)); setChoosing(true); }
		else if (key.name === "r") { consume(); void session.inspect(); top(); }
		else if (key.name === "v") { consume(); void session.inspect(true); top(); }
		else if (key.name === "u" && canSelect()) { consume(); edit(); }
	});
	return <box position="absolute" left={Math.max(0, Math.floor((dims().width - width()) / 2))} top={1}
		width={width()} height={height()} border borderColor="#5eafff" backgroundColor="#111820" flexDirection="column" paddingX={1} zIndex={100}>
		<text fg="#8ac8ff" attributes={TextAttributes.BOLD} flexShrink={0}>Setup · {FEATURE_CATALOG[view().feature].displayName}</text>
		<text fg={view().error ? "#ffbb77" : "#d6e0eb"} flexShrink={0}>{view().message}</text>
		<Show when={choosing()} fallback={
			<Show when={view().phase === "paths"} fallback={
				<scrollbox id="setup-details" ref={value => { details = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false}
					contentOptions={{ flexDirection: "column", paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<Show when={view().error}><text fg="#ffbb77" flexShrink={0}>{view().error}</text></Show>
					<Show when={view().phase === "review"} fallback={<>
						<For each={dependencies()}>{id => <box flexDirection="column" flexShrink={0} marginBottom={1}>
							<text fg="#8ac8ff">{DEPENDENCY_CATALOG[id].displayName}: {LABELS[view().report?.dependencies[id].state ?? "not-checked"]}</text>
							<Show when={view().report?.dependencies[id].path}><text fg="#c0c9d3">{view().report?.dependencies[id].path}</text></Show>
							<text fg="#c0c9d3">{view().report?.dependencies[id].reason ?? "Waiting for inspection."}</text>
							<Show when={view().report?.dependencies[id].qualification}>{(qualification: Accessor<NonNullable<DependencyObservation["qualification"]>>) =>
								<text fg="#ffcf88">Scientific support: {qualification().status}</text>}</Show>
						</box>}</For>
						<Show when={!dependencies().length}><text flexShrink={0}>This feature needs no optional tools.</text></Show>
						<Show when={canSelect()} fallback={<text fg="#acb7c5" flexShrink={0}>Installation choices for this feature remain in its existing guide or tab.</text>}>
							<text fg="#ffcf88" flexShrink={0}>CFD accuracy qualification is incomplete.</text>
							<text fg="#acb7c5" flexShrink={0}>{openfoam()
								? "Press u to select an existing OpenFOAM installation. This route requires Foundation 13 and Gmsh 4.15.2; tested on Linux x64."
								: "Press u to select an existing SU2/Gmsh pair. This route requires SU2 8.5.0 and Gmsh 4.15.2; tested on Linux x64."}</text>
						</Show>
					</>}>
						<Show when={view().plan}>{(plan: Accessor<SetupPlan>) => <>
							<text fg="#8ac8ff" flexShrink={0}>Use this existing installation</text>
							<For each={reviewFiles()}>{entry => <>
								<text flexShrink={0}>{entry.label}: {entry.file.realPath}</text>
								<text fg="#acb7c5" flexShrink={0}>SHA-256: {entry.file.sha256}</text>
							</>}</For>
							<text flexShrink={0}>{plan().route === "existing-foundation13"
								? `Check: source the activation script; Foundation ${plan().operation.solverVersion}, Gmsh ${plan().operation.gmshVersion}; NACA 0012 mesh, one solver iteration and surface/volume pressure and velocity export. Up to two minutes.`
								: `Check: SU2 ${plan().operation.solverVersion}, Gmsh ${plan().operation.gmshVersion}; NACA 0012 mesh and one solver iteration, two threads. Up to two minutes.`}</text>
							<text flexShrink={0}>Save selection: {plan().destination}</text>
							<text flexShrink={0}>Downloads: none. Runs as your user. Shell profiles stay unchanged. Failure or cancellation before saving preserves the previous selection.</text>
							<text fg="#ffcf88" flexShrink={0}>This checks operation. Convergence and CFD accuracy need separate qualification.</text>
							<text fg="#acb7c5" flexShrink={0}>Plan: {plan().digest}</text>
						</>}</Show>
					</Show>
				</scrollbox>
			}>
				<box flexDirection="column" flexGrow={1} minHeight={0}>
					<Show when={openfoam()}>
						<text fg="#8ac8ff" flexShrink={0}>OpenFOAM activation script</text>
						<input id="setup-activation-path" maxLength={4096} flexShrink={0} value={view().activationPath} focused={!view().busy && field() === 0}
							onInput={value => session.setActivationPath(value)} placeholder="/path/to/OpenFOAM-13/etc/bashrc" />
					</Show>
					<text fg="#8ac8ff" flexShrink={0}>{openfoam() ? "foamRun executable (optional)" : "SU2 executable"}</text>
					<input id="setup-solver-path" maxLength={4096} flexShrink={0} value={view().solverPath} focused={!view().busy && field() === (openfoam() ? 1 : 0)}
						onInput={value => session.setPaths(value, view().gmshPath)} placeholder={openfoam() ? "Leave blank to find the installation's build" : "/path/to/SU2_CFD"} />
					<text fg="#8ac8ff" flexShrink={0}>Gmsh executable</text>
					<input id="setup-gmsh-path" maxLength={4096} flexShrink={0} value={view().gmshPath} focused={!view().busy && field() === (openfoam() ? 2 : 1)}
						onInput={value => session.setPaths(view().solverPath, value)} placeholder={openfoam() ? "Leave blank to find Gmsh on PATH" : "/path/to/gmsh"} />
					<scrollbox id="setup-path-details" ref={value => { details = value; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ flexDirection: "column", paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
						<text fg="#ffbb77" flexShrink={0}>{view().error ?? "Use absolute paths; paste spaces normally, without shell quotes."}</text>
					</scrollbox>
				</box>
			</Show>
		}>
			<box flexDirection="column" flexGrow={1} minHeight={0}>
				<text fg="#acb7c5" flexShrink={0}>Choose a feature ({choice() + 1}/{FEATURES.length})</text>
				<For each={visibleFeatures()}>{id => <text flexShrink={0} fg={id === FEATURES[choice()] ? "#8ac8ff" : "#d6e0eb"}>
					{id === FEATURES[choice()] ? "> " : "  "}{FEATURE_CATALOG[id].displayName}</text>}</For>
			</box>
		</Show>
		<text fg="#8ac8ff" flexShrink={0}>{view().busy ? "Esc / Ctrl+c: cancel and wait for cleanup" : choosing() ? "j/k: choose · Enter: inspect · Esc: back"
			: view().phase === "paths" ? "Tab: next path · Enter: review · Esc: back"
			: view().phase === "review" ? "a: verify and save · e: edit · PgUp/PgDn: details · Esc: back"
			: `f: features · r: refresh · v: verify${canSelect() ? " · u: select paths" : ""} · Esc: close`}</text>
	</box>;
}
