import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, createEffect, onCleanup } from "solid-js";
import { themedScrollbarOptions } from "../ui";
export interface CfdControl { label: string; value(): string; adjust(direction: number): void; }
export function CfdControls(props: { controls: readonly CfdControl[]; selected: number; backend: string; fidelity: string; running: boolean }) {
	const dimensions = useTerminalDimensions(); let scroll: ScrollBoxRenderable | undefined, timer: ReturnType<typeof setTimeout> | undefined;
	const reveal = (): void => { if (timer) clearTimeout(timer); timer = setTimeout(() => scroll?.scrollChildIntoView(`cfd-condition-${props.selected}`), 0); };
	createEffect(() => { props.selected; dimensions(); reveal(); });
	onCleanup(() => { if (timer) clearTimeout(timer); });
	return <box flexDirection="column" height="100%" paddingX={1}>
		<box flexDirection="column" flexShrink={0}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>CFD · in development</text>
			<text fg="#aaaaaa">Backend: {props.backend}</text><text fg="#aaaaaa">{props.fidelity}</text>
		</box>
		<scrollbox id="cfd-conditions-scroll" ref={node => { scroll = node; }} flexGrow={1} minHeight={0} scrollX={false} focusable={false} verticalScrollbarOptions={themedScrollbarOptions()} onSizeChange={reveal}>
			<For each={props.controls}>{(control, index) => <box id={`cfd-condition-${index()}`} flexDirection="column" flexShrink={0} paddingBottom={1}>
				<text fg={index() === props.selected ? "#00ff88" : "#888888"}>{index() === props.selected ? "› " : "  "}{control.label}</text>
				<box paddingLeft={2} flexShrink={0}><text fg={index() === props.selected ? "#ffffff" : "#aaaaaa"}>{control.value()}</text></box>
			</box>}</For>
		</scrollbox>
		<box flexDirection="column" flexShrink={0}>
			<text fg="#888888">Enter edit · Esc back</text><text fg="#888888">j/k choose · h/l adjust</text>
			<text fg={props.running ? "#ffaa44" : "#00d0ff"}>{props.running ? "Esc cancels the run" : "r run · p polar · b backend"}</text>
		</box>
	</box>;
}
