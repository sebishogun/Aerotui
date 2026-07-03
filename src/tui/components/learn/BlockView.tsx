/**
 * Learn reader — renders one content Block (prose, math card, code with its
 * copy button, ascii fallback, image stub, callout, quote, problem, citation).
 * Extracted from LearnOverlay so the overlay owns navigation/state and this
 * owns presentation.
 */

import { TextAttributes } from "@opentui/core";
import { For, Show } from "solid-js";
import { COURSE } from "../../../learn/content";
import type { Block, Source, Tone } from "../../../learn/types";
import { EQ_IMAGES } from "../../../learn/eq-manifest";

const TONE_STYLE: Record<Tone, { color: string; icon: string }> = {
	note: { color: "#4a90d9", icon: "ℹ" },
	tip: { color: "#22dd77", icon: "➜" },
	warning: { color: "#ff9030", icon: "⚠" },
	insight: { color: "#cc88ff", icon: "✦" },
	history: { color: "#9a8c98", icon: "❧" },
};

export function formatSource(s: Source): string {
	const bits = [s.authors, `“${s.title}”`, s.publisher];
	if (s.year) bits.push(String(s.year));
	let out = bits.join(", ");
	if (s.locator) out += ` (${s.locator})`;
	return out;
}

/** Render one content block. `focused` highlights the active code block;
 * `reveal` un-hides problem answers. */
export function BlockView(props: {
	block: Block;
	focused: boolean;
	reveal?: boolean;
	flash?: boolean;
	onCopy?: () => void;
	codeId?: string;
}) {
	const b = props.block;
	switch (b.kind) {
		case "heading":
			return (
				<box marginTop={1}>
					<text fg={b.level === 3 ? "#66ccff" : "#00d0ff"} attributes={TextAttributes.BOLD}>
						{b.level === 3 ? "" : "▌ "}
						{b.text}
					</text>
				</box>
			);
		case "prose":
			return (
				<box marginTop={1}>
					<text fg="#cfd4dc">{b.text}</text>
				</box>
			);
		case "list":
			return (
				<box flexDirection="column" marginTop={1}>
					<For each={b.items}>
						{(item, i) => (
							<box flexDirection="row">
								<text fg="#00ff88">{b.ordered ? ` ${i() + 1}. ` : " · "}</text>
								<text fg="#cfd4dc">{item}</text>
							</box>
						)}
					</For>
				</box>
			);
		case "math":
			// Every equation gets its own centred, boxed "card": bold + bright, padded,
			// with a blank line above and below so consecutive equations are clearly
			// separated and easy to read (terminal cells are one size, so this is the
			// prominence lever we have — not a literally larger font).
			return (
				<box flexDirection="column" marginTop={1} marginBottom={1}>
					<box
						flexDirection="column"
						alignItems="center"
						border
						borderColor="#3a5578"
						backgroundColor="#0c1526"
						paddingLeft={2}
						paddingRight={2}
					>
						<text> </text>
						<text fg="#a8e4ff" attributes={TextAttributes.BOLD}>
							{b.unicode}
						</text>
						<text> </text>
						<Show when={EQ_IMAGES[b.latex]}>
							<text fg="#4a6a8a">press d for the typeset equation</text>
						</Show>
					</box>
					<Show when={b.caption}>
						<box paddingLeft={2} marginTop={1}>
							<text fg="#8a94a4" attributes={TextAttributes.ITALIC}>
								{b.caption}
							</text>
						</box>
					</Show>
				</box>
			);
		case "code":
			return (
				<box
					id={props.codeId}
					flexDirection="column"
					marginTop={1}
					border
					borderColor={props.flash ? "#22dd77" : props.focused ? "#00d0ff" : "#334"}
					backgroundColor={props.flash ? "#16301f" : undefined}
					paddingLeft={1}
					paddingRight={1}
				>
					<box flexDirection="row">
						<text fg="#ffaa00">{b.lang}</text>
						<box flexGrow={1} />
						{/* Clickable copy button — click to copy this block (or Tab-focus it + y). */}
						<box
							onMouseDown={() => props.onCopy?.()}
							backgroundColor={props.flash ? "#15803d" : props.focused ? "#0b3a54" : "#243349"}
							paddingLeft={1}
							paddingRight={1}
						>
							<text fg={props.flash ? "#d6ffe4" : "#cfe8ff"} attributes={TextAttributes.BOLD}>
								{props.flash ? "✓ copied" : "⧉ copy"}
							</text>
						</box>
					</box>
					<text fg="#d4d4d4">{b.code}</text>
					<Show when={b.caption}>
						<text fg="#7a8290">{b.caption}</text>
					</Show>
				</box>
			);
		case "ascii":
			return (
				<box
					flexDirection="column"
					marginTop={1}
					border
					borderColor="#2a3550"
					paddingLeft={1}
					paddingRight={1}
				>
					<For each={b.art.split("\n")}>{(line) => <text fg="#9fd0ff">{line || " "}</text>}</For>
					<Show when={b.caption}>
						<text fg="#7a8290">{b.caption}</text>
					</Show>
				</box>
			);
		case "image":
			return (
				<box flexDirection="column" marginTop={1} border borderColor="#2a3550" paddingLeft={1} paddingRight={1}>
					<box flexDirection="row">
						<text fg="#00ff88" attributes={TextAttributes.BOLD}>🖼  figure</text>
						<box flexGrow={1} />
						<text fg="#00ff88">press d to view</text>
					</box>
					<text fg="#cfd4dc">{b.caption ?? b.alt}</text>
					<Show when={b.credit}>
						<text fg="#5a6b8a">{b.credit}</text>
					</Show>
				</box>
			);
		case "callout": {
			const t = TONE_STYLE[b.tone];
			return (
				<box marginTop={1} border={["left"]} borderColor={t.color} paddingLeft={1}>
					<text fg={t.color}>
						{t.icon} {b.text}
					</text>
				</box>
			);
		}
		case "quote":
			return (
				<box flexDirection="column" marginTop={1} border={["left"]} borderColor="#5a6b8a" paddingLeft={2}>
					<text fg="#c8d2e0" attributes={TextAttributes.ITALIC}>
						“{b.text}”
					</text>
					<text fg="#7799bb">— {b.attribution}</text>
					<Show when={b.url}>
						<text fg="#46607a">{b.url}</text>
					</Show>
				</box>
			);
		case "problem":
			return (
				<box flexDirection="column" marginTop={1} border borderColor="#3a4a2a" paddingLeft={1} paddingRight={1}>
					<box flexDirection="row">
						<text fg="#9fd66a" attributes={TextAttributes.BOLD}>✎ PROBLEM</text>
						<box flexGrow={1} />
						<text fg={props.reveal ? "#9fd66a" : "#667"}>{props.reveal ? "answer shown" : "press a to reveal"}</text>
					</box>
					<text fg="#cfd4dc">{b.prompt}</text>
					<Show when={b.given && b.given.length}>
						<box flexDirection="column" marginTop={1}>
							<text fg="#888">Given:</text>
							<For each={b.given}>{(g) => <text fg="#aab2c0"> · {g}</text>}</For>
						</box>
					</Show>
					<Show when={b.hint}>
						<text fg="#8a8">💡 hint: {b.hint}</text>
					</Show>
					<Show when={props.reveal}>
						<box flexDirection="column" marginTop={1} border={["top"]} borderColor="#3a4a2a" paddingTop={1}>
							<Show when={b.working && b.working.length}>
								<For each={b.working}>{(line) => <text fg="#aab2c0">{line}</text>}</For>
							</Show>
							<text fg="#9fd66a" attributes={TextAttributes.BOLD}>✓ {b.answer}</text>
						</box>
					</Show>
				</box>
			);
		case "links":
			return (
				<box flexDirection="column" marginTop={1}>
					<text fg="#888888" attributes={TextAttributes.BOLD}>
						LEARN MORE ↗
					</text>
					<For each={b.items}>
						{(l) => (
							<box flexDirection="column">
								<text fg="#66ccff">· {l.label}{l.note ? ` — ${l.note}` : ""}</text>
								<text fg="#46607a">  {l.url}</text>
							</box>
						)}
					</For>
				</box>
			);
		case "citation":
			return (
				<box flexDirection="column" marginTop={1}>
					<Show when={b.note}>
						<text fg="#8a93a0">{b.note}</text>
					</Show>
					<For each={b.sources}>
						{(id) => (
							<Show when={COURSE.sources[id]}>
								<text fg="#7799bb">— {formatSource(COURSE.sources[id])}</text>
							</Show>
						)}
					</For>
				</box>
			);
		case "xref":
			// Rendered by the content loop (it needs the section-wide numbering for
			// the digit-key jump); nothing to draw here.
			return null;
	}
}
