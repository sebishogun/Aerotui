/**
 * Tab bar component for switching between main views.
 * Uses arrow prefix style (vim/lazygit-like), reactive theme colors, and
 * mouse click-to-switch support.
 */

import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show } from "solid-js";
import type { TabId } from "../../core/types";
import { getPalette } from "../../config/theme";
import { AEROTUI_VERSION_LABEL } from "../../version";
import { isAnyOverlayOpen, setActiveTab, state } from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

interface Tab {
	id: TabId;
	label: string;
	shortcut: string;
	/** Feature is still in development — shown with a small "dev" badge. */
	wip?: boolean;
}

// =============================================================================
// Tab Data
// =============================================================================

// Ordered by workflow: geometry -> 2D analysis -> design -> 3D (VSP) ->
// high-fidelity (CFD) -> storage (Vault) -> utilities (Chat, Git last). This is
// the single source of truth for tab order + number keys (App.tsx switches and
// CommandMode aliases mirror it; locked by tab-order.test.ts).
export const TABS: Tab[] = [
	{ id: "airfoils", label: "Airfoils", shortcut: "1" },
	{ id: "analysis", label: "Analysis", shortcut: "2" },
	{ id: "design", label: "Design", shortcut: "3" },
	{ id: "vsp", label: "VSP", shortcut: "4" },
	{ id: "cfd", label: "CFD", shortcut: "5", wip: true },
	{ id: "vault", label: "Vault", shortcut: "6" },
	{ id: "chat", label: "Chat", shortcut: "7" },
	{ id: "git", label: "Git", shortcut: "8" },
];

// =============================================================================
// Tab Component
// =============================================================================

interface TabItemProps {
	tab: Tab;
	active: boolean;
	compact: boolean;
	bareShortcut: boolean;
}

function TabItem(props: TabItemProps) {
	const palette = () => getPalette();

	// Arrow prefix for active tab
	const prefix = () =>
		props.compact ? (props.active ? ">" : " ") : props.active ? "> " : "  ";
	const labelFg = () => (props.active ? palette().primary : palette().muted);

	const handleSelect = () => {
		if (isAnyOverlayOpen()) return;
		setActiveTab(props.tab.id);
	};

	return (
		<box
			paddingLeft={props.compact ? 0 : 1}
			paddingRight={1}
			height={1}
			flexDirection="row"
			flexShrink={0}
			onMouseDown={handleSelect}
		>
			<text fg={labelFg()} attributes={props.active ? TextAttributes.BOLD : TextAttributes.NONE}>
				{prefix()}
			</text>
			{/* The number key always ACCENTED so every shortcut stands out. */}
			<text fg={palette().accent} attributes={TextAttributes.BOLD}>
				{props.bareShortcut ? props.tab.shortcut : `[${props.tab.shortcut}]`}
			</text>
			<text fg={labelFg()} attributes={props.active ? TextAttributes.BOLD : TextAttributes.NONE}>
				{" "}
				{props.tab.label}
			</text>
			{/* Mark in-development features so users know they aren't release-ready.
			    Plain ASCII badge — renders identically on kitty/sixel/Windows. */}
			<Show when={props.tab.wip}>
				<text fg={palette().warning}>{props.compact ? "*" : " ·dev"}</text>
			</Show>
		</box>
	);
}

// =============================================================================
// TabBar Component
// =============================================================================

export function TabBar() {
	const dimensions = useTerminalDimensions();
	const compact = () => dimensions().width < 154;
	const activeTab = () => state.activeTab;
	const palette = () => getPalette();

	return (
		<box
			flexDirection="row"
			width="100%"
			height={2}
			backgroundColor={palette().bg}
			borderColor={palette().border}
			border={["bottom"]}
			alignItems="center"
			gap={compact() ? 0 : 1}
		>
			<For each={TABS}>
				{(tab) => (
					<TabItem
						tab={tab}
						active={activeTab() === tab.id}
						compact={compact()}
						bareShortcut={dimensions().width < 100}
					/>
				)}
			</For>

			{/* Spacer */}
			<box flexGrow={1} />

			{/* App title and version */}
			<Show when={!compact()}>
				<box paddingRight={2} flexShrink={0}>
					<text fg={palette().dim}>AeroTUI {AEROTUI_VERSION_LABEL}</text>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Minimal Tab Indicator (alternative compact view)
// =============================================================================

export function TabIndicator() {
	const palette = () => getPalette();

	return (
		<box flexDirection="row" gap={1}>
			<For each={TABS}>
				{(tab) => (
					<text fg={state.activeTab === tab.id ? palette().primary : palette().dim}>
						{state.activeTab === tab.id ? "[*]" : "[ ]"}
					</text>
				)}
			</For>
		</box>
	);
}
