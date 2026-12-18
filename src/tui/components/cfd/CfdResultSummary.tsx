import { For, Show, createMemo } from "solid-js";
import type { CfdYPlusMetadata } from "../../../integrations/cfd/types";
import type { CfdUiResult } from "../../stores/cfdControlsStore";
import { renderSparkline } from "../../../visualization/ascii-charts";
export const cfdNumber = (value: number | undefined): string => value !== undefined && Number.isFinite(value) ? value.toPrecision(5) : "n/a";
export function CfdResultSummary(props: { entry: CfdUiResult; columns: number }) {
	const result = () => props.entry.result;
	const accepted = () => result().status === "completed" && result().convergence.state === "converged" && result().support === "qualified";
	const diagnosticPassed = () => result().status === "completed" && result().convergence.state === "converged" && result().support === "diagnostic-only" && result().wallResolution.state !== "failed";
	const width = () => Math.max(8, Math.min(60, props.columns - 8));
	const tail = (values: Float64Array) => Array.from(values.subarray(Math.max(0, values.length - width())));
	const cl = createMemo(() => renderSparkline(tail(result().coefficientHistory.CL), width()));
	const cd = createMemo(() => renderSparkline(tail(result().coefficientHistory.CD), width()));
	return <box flexDirection="column" flexShrink={0}>
		<text fg={accepted() ? "#00ff88" : diagnosticPassed() ? "#55d5df" : "#ffaa44"}>{result().backend} · {result().status} · {result().convergence.state}</text>
		<text fg={accepted() ? "#00ff88" : "#ffaa44"}>Support: {result().support}{result().support === "diagnostic-only" ? " (experimental)" : ""}</text>
		<text>CL {cfdNumber(result().CL)} · CD {cfdNumber(result().CD)} · CM {cfdNumber(result().CM)}</text>
		<text fg="#aaaaaa">Transition top/bottom: {cfdNumber(result().topTransition)} / {cfdNumber(result().bottomTransition)}</text>
		<For each={result().convergence.reasons}>{reason => <text fg="#ffaa44">{reason}</text>}</For>
		<text fg="#aaaaaa">Wall resolution: {result().wallResolution.state}</text>
		<Show when={result().yPlus}>{(value: () => CfdYPlusMetadata) => <text fg="#aaaaaa">y+ min/avg/max: {cfdNumber(value().minimum)} / {cfdNumber(value().average)} / {cfdNumber(value().maximum)}</text>}</Show>
		<For each={result().wallResolution.reasons}>{reason => <text fg="#ffaa44">{reason}</text>}</For>
		<text fg="#aaaaaa">Model: {result().provenance.model?.turbulenceModel ?? result().provenance.physicalContract}</text>
		<text fg="#aaaaaa">Mesh: {result().mesh?.cellCount ?? "n/a"} cells · {result().provenance.meshGenerator}</text>
		<text fg="#aaaaaa">Runtime: {Math.max(0, (Date.parse(result().provenance.finishedAt) - Date.parse(result().provenance.startedAt)) / 1000).toFixed(1)} s</text>
		<Show when={result().provenance.conditions.actualMach !== undefined}><text fg="#aaaaaa">Actual Mach: {cfdNumber(result().provenance.conditions.actualMach)}</text></Show>
		<Show when={result().coefficientHistory.sample.length > 0}>
			<text fg="#777777">Last {Math.min(width(), result().coefficientHistory.sample.length)} of {result().coefficientHistory.sample.length} force samples</text>
			<text fg="#00d0ff">CL {cl()}</text><text fg="#ff9966">CD {cd()}</text>
		</Show>
		<text fg="#aaaaaa">Force window: {result().convergence.forceWindowSamples} samples</text>
		<text fg="#aaaaaa">Spans CL/CD/CM: {cfdNumber(result().convergence.windowSpan.CL)} / {cfdNumber(result().convergence.windowSpan.CD)} / {cfdNumber(result().convergence.windowSpan.CM)}</text>
		<For each={Object.entries(result().convergence.residuals)}>{([name, value]) => <text fg="#aaaaaa">Residual {name}: {cfdNumber(value)}</text>}</For>
		<text fg="#777777">Result ID: {props.entry.resultId}</text>
		<For each={result().artifacts}>{artifact => <text fg="#777777">{artifact.kind}: {artifact.path}</text>}</For>
	</box>;
}
