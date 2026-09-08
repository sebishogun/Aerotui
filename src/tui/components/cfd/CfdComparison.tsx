import { For, Show } from "solid-js";
import type { CfdCoefficientError } from "../../../integrations/cfd/orchestrator";
import { CFD_BACKEND_IDS } from "../../../integrations/cfd/types";
import type { CfdUiComparison } from "../../stores/cfdControlsStore";
import { cfdNumber } from "./CfdResultSummary";
export function CfdComparison(props: { entry: CfdUiComparison }) {
	return <box flexDirection="column" flexShrink={0}>
		<text fg="#00aaff">Sequential backend comparison</text>
		<text fg={props.entry.status === "completed" ? "#aaaaaa" : "#ffaa44"}>{props.entry.status === "failed" || props.entry.status === "cancelled" ? "Comparison incomplete" : `Comparison ${props.entry.status}`}: {props.entry.comparison.runs.length}/{CFD_BACKEND_IDS.length} backends recorded</text>
		<Show when={props.entry.status !== "completed" && props.entry.error}><text fg="#ffaa44">{props.entry.error}</text></Show>
		<For each={props.entry.comparison.runs}>{(run, index) => <box flexDirection="column" flexShrink={0} paddingBottom={1}>
			<text fg={run.support === "qualified" && run.convergence === "converged" && run.result.status === "completed" ? "#00ff88" : "#ffaa44"}>{run.backend}: {run.result.status} · {run.convergence} · {run.support}</text>
			<text>CL {cfdNumber(run.result.CL)} · CD {cfdNumber(run.result.CD)} · CM {cfdNumber(run.result.CM)}</text>
			<text fg="#aaaaaa">{(run.runtimeMs / 1000).toFixed(1)} s · {run.cellCount ?? "n/a"} cells</text>
			<text fg="#aaaaaa">Model: {run.model}</text><text fg="#aaaaaa">Mesh: {run.mesh}</text>
			<text fg="#aaaaaa">Transition top/bottom: {cfdNumber(run.result.topTransition)} / {cfdNumber(run.result.bottomTransition)}</text>
			<Show when={run.referenceError}>{(error: () => CfdCoefficientError) => <text fg="#aaaaaa">Reference error CL/CD/CM: {cfdNumber(error().CL)} / {cfdNumber(error().CD)} / {cfdNumber(error().CM)}</text>}</Show>
			<For each={run.result.convergence.reasons}>{reason => <text fg="#ffaa44">{reason}</text>}</For>
			<text fg="#777777">Result ID: {props.entry.resultIds[index()]}</text>
		</box>}</For>
		<For each={props.entry.comparison.deltas}>{delta => <box flexDirection="column" flexShrink={0}>
			<text fg="#00d0ff">{delta.candidate} minus {delta.baseline}</text>
			<text>ΔCL {cfdNumber(delta.coefficients.CL)} · ΔCD {cfdNumber(delta.coefficients.CD)} · ΔCM {cfdNumber(delta.coefficients.CM)}</text>
			<text fg="#aaaaaa">Models {delta.models.baseline === delta.models.candidate ? "match" : "differ"}; meshes {delta.meshes.baseline === delta.meshes.candidate ? "match" : "differ"}</text>
		</box>}</For>
	</box>;
}
