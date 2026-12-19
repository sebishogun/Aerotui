/**
 * Shared reactive themed UI primitives for AeroTUI.
 *
 * Every component reads `getPalette()` reactively so live theme switching
 * (`Ctrl+T`, `:theme`, Settings) updates headers, hints, badges, and empty
 * states immediately across the interface.
 */

import { TextAttributes } from "@opentui/core";
import { For, Show, type JSX } from "solid-js";
import { getPalette } from "../../config/theme";

export type BadgeTone = "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "muted";

function resolveToneColor(tone: BadgeTone): string {
	const p = getPalette();
	switch (tone) {
		case "primary":
			return p.primary;
		case "secondary":
			return p.secondary;
		case "accent":
			return p.accent;
		case "success":
			return p.success;
		case "warning":
			return p.warning;
		case "error":
			return p.error;
		case "muted":
			return p.muted;
	}
}

export function themedScrollbarOptions(extra?: {
	onChange?: (position: number) => void;
	visible?: boolean;
	paddingLeft?: number;
}) {
	const p = getPalette();
	return {
		...extra,
		trackOptions: {
			foregroundColor: p.muted,
			backgroundColor: p.surface,
		},
	};
}

export function SectionHeader(props: {
	title: string;
	subtitle?: string;
	right?: JSX.Element;
}) {
	const p = () => getPalette();
	return (
		<box flexDirection="row" alignItems="center" flexShrink={0}>
			<text fg={p().secondary} attributes={TextAttributes.BOLD}>
				{props.title}
			</text>
			<Show when={props.subtitle}>
				<text fg={p().dim}> · {props.subtitle}</text>
			</Show>
			<Show when={props.right}>
				<box flexGrow={1} />
				{props.right}
			</Show>
		</box>
	);
}

export function Badge(props: {
	label: string;
	tone?: BadgeTone;
	solid?: boolean;
	onMouseDown?: () => void;
}) {
	const p = () => getPalette();
	const toneColor = () => resolveToneColor(props.tone ?? "primary");
	return (
		<box
			backgroundColor={props.solid ? toneColor() : p().highlight}
			paddingLeft={1}
			paddingRight={1}
			flexShrink={0}
			onMouseDown={props.onMouseDown}
		>
			<text
				fg={props.solid ? p().onAccent : toneColor()}
				attributes={TextAttributes.BOLD}
			>
				{props.label}
			</text>
		</box>
	);
}

export function KeyHint(props: {
	shortcut: string;
	label: string;
	onMouseDown?: () => void;
}) {
	const p = () => getPalette();
	return (
		<box flexDirection="row" flexShrink={0} onMouseDown={props.onMouseDown}>
			<text fg={p().secondary} attributes={TextAttributes.BOLD}>
				[{props.shortcut}]
			</text>
			<text fg={p().muted}> {props.label}</text>
		</box>
	);
}

export interface EmptyStateAction {
	shortcut: string;
	label: string;
}

export function EmptyState(props: {
	title: string;
	subtitle?: string;
	actions?: readonly EmptyStateAction[];
}) {
	const p = () => getPalette();
	return (
		<box
			flexDirection="column"
			alignItems="center"
			justifyContent="center"
			flexGrow={1}
			paddingLeft={2}
			paddingRight={2}
		>
			<text fg={p().text} attributes={TextAttributes.BOLD}>
				{props.title}
			</text>
			<Show when={props.subtitle}>
				<box height={1} />
				<text fg={p().muted}>{props.subtitle}</text>
			</Show>
			<Show when={props.actions && props.actions.length > 0}>
				<box height={1} />
				<box flexDirection="row" gap={2} flexWrap="wrap" justifyContent="center">
					<For each={props.actions ?? []}>
						{(action) => <KeyHint shortcut={action.shortcut} label={action.label} />}
					</For>
				</box>
			</Show>
		</box>
	);
}
