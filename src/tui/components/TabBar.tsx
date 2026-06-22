/**
 * Tab bar component for switching between main views
 * Uses arrow prefix style (vim/lazygit-like) with theme colors
 */

import { TextAttributes } from "@opentui/core";
import { For } from "solid-js";
import type { TabId } from "../../core/types";
import { getPalette } from "../../config/theme";
import { AEROTUI_VERSION_LABEL } from "../../version";
import { state } from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

interface Tab {
	id: TabId;
	label: string;
	shortcut: string;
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
	{ id: "cfd", label: "CFD", shortcut: "5" },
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
}

function TabItem(props: TabItemProps) {
	const palette = getPalette();

	// Arrow prefix for active tab
	const prefix = props.active ? "> " : "  ";
	const label = `${prefix}[${props.tab.shortcut}] ${props.tab.label}`;

	return (
		<box
			paddingLeft={1}
			paddingRight={1}
			height={1}
		>
			<text
				fg={props.active ? palette.primary : palette.muted}
				attributes={props.active ? TextAttributes.BOLD : TextAttributes.NONE}
			>
				{label}
			</text>
		</box>
	);
}

// =============================================================================
// TabBar Component
// =============================================================================

export function TabBar() {
	const activeTab = () => state.activeTab;
	const palette = getPalette();

	return (
		<box
			flexDirection="row"
			width="100%"
			height={2}
			backgroundColor="#0a0a1a"
			borderColor={palette.border}
			border={["bottom"]}
			alignItems="center"
			gap={1}
		>
			<For each={TABS}>
				{(tab) => <TabItem tab={tab} active={activeTab() === tab.id} />}
			</For>

			{/* Spacer */}
			<box flexGrow={1} />

			{/* App title and version */}
			<box paddingRight={2}>
				<text fg={palette.dim}>AeroTUI {AEROTUI_VERSION_LABEL}</text>
			</box>
		</box>
	);
}

// =============================================================================
// Minimal Tab Indicator (alternative compact view)
// =============================================================================

export function TabIndicator() {
	const palette = getPalette();

	return (
		<box flexDirection="row" gap={1}>
			<For each={TABS}>
				{(tab) => (
					<text fg={state.activeTab === tab.id ? palette.primary : palette.dim}>
						{state.activeTab === tab.id ? "[*]" : "[ ]"}
					</text>
				)}
			</For>
		</box>
	);
}
