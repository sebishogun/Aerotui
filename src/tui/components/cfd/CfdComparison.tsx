import { For, Show } from "solid-js";
import type { CfdComparison as Comparison, CfdCoefficientError } from "../../../integrations/cfd/orchestrator";
import { cfdNumber } from "./CfdResultSummary";
export function CfdComparison(props: { comparison: Comparison; resultIds: readonly string[] }) {
	return <box flexDirection="column" flexShrink={0}>
		<text fg="#00aaff">Sequential backend comparison</text>
		<For each={props.comparison.runs}>{(run, index) => <box flexDirection="column" flexShrink={0} paddingBottom={1}>
			<text fg={run.support === "qualified" && run.convergence === "converged" && run.result.status === "completed" ? "#00ff88" : "#ffaa44"}>{run.backend}: {run.result.status} · {run.convergence} · {run.support}</text>
			<text>CL {cfdNumber(run.result.CL)} · CD {cfdNumber(run.result.CD)} · CM {cfdNumber(run.result.CM)}</text>
			<text fg="#aaaaaa">{(run.runtimeMs / 1000).toFixed(1)} s · {run.cellCount ?? "n/a"} cells</text>
			<text fg="#aaaaaa">Model: {run.model}</text><text fg="#aaaaaa">Mesh: {run.mesh}</text>
			<text fg="#aaaaaa">Transition top/bottom: {cfdNumber(run.result.topTransition)} / {cfdNumber(run.result.bottomTransition)}</text>
			<Show when={run.referenceError}>{(error: () => CfdCoefficientError) => <text fg="#aaaaaa">Reference error CL/CD/CM: {cfdNumber(error().CL)} / {cfdNumber(error().CD)} / {cfdNumber(error().CM)}</text>}</Show>
			<For each={run.result.convergence.reasons}>{reason => <text fg="#ffaa44">{reason}</text>}</For>
			<text fg="#777777">Result ID: {props.resultIds[index()]}</text>
		</box>}</For>
		<For each={props.comparison.deltas}>{delta => <box flexDirection="column" flexShrink={0}>
			<text fg="#00d0ff">{delta.candidate} minus {delta.baseline}</text>
			<text>ΔCL {cfdNumber(delta.coefficients.CL)} · ΔCD {cfdNumber(delta.coefficients.CD)} · ΔCM {cfdNumber(delta.coefficients.CM)}</text>
			<text fg="#aaaaaa">Models {delta.models.baseline === delta.models.candidate ? "match" : "differ"}; meshes {delta.meshes.baseline === delta.meshes.candidate ? "match" : "differ"}</text>
		</box>}</For>
	</box>;
}
