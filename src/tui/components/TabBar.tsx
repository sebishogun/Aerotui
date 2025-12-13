/**
 * Tab bar component for switching between main views
 * Fixed to ensure proper alignment on initial render
 */

import { For, createMemo } from "solid-js";
import { TextAttributes } from "@opentui/core";
import { state } from "../stores/appStore";
import type { TabId } from "../../core/types";

// =============================================================================
// Types
// =============================================================================

interface Tab {
	id: TabId;
	label: string;
	shortcut: string;
	icon: string;
	width: number; // Fixed width for consistent layout
}

// =============================================================================
// Tab Data - with fixed widths for consistent rendering
// =============================================================================

const TABS: Tab[] = [
	{ id: "airfoils", label: "Airfoils", shortcut: "1", icon: ">", width: 14 },
	{ id: "analysis", label: "Analysis", shortcut: "2", icon: "a", width: 14 },
	{ id: "design", label: "Design", shortcut: "3", icon: "d", width: 12 },
	{ id: "vault", label: "Vault", shortcut: "4", icon: "■", width: 11 },
	{ id: "git", label: "Git", shortcut: "5", icon: "G", width: 9 },
	{ id: "chat", label: "Chat", shortcut: "6", icon: "@", width: 10 },
];

// =============================================================================
// Tab Component
// =============================================================================

interface TabItemProps {
	tab: Tab;
	active: boolean;
}

function TabItem(props: TabItemProps) {
	const label = `[${props.tab.shortcut}] ${props.tab.icon} ${props.tab.label}`;

	return (
		<box
			width={props.tab.width}
			height={1}
			backgroundColor={props.active ? "#00aaff" : "transparent"}
			justifyContent="center"
		>
			<text
				fg={props.active ? "#000000" : "#888888"}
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

	return (
		<box
			flexDirection="row"
			width="100%"
			height={2}
			backgroundColor="#0a0a1a"
			borderColor="#333333"
			border={["bottom"]}
			alignItems="center"
			paddingLeft={1}
		>
			<For each={TABS}>
				{(tab) => <TabItem tab={tab} active={activeTab() === tab.id} />}
			</For>

			{/* Spacer */}
			<box flexGrow={1} />

			{/* App title and version */}
			<box paddingRight={2}>
				<text fg="#666666">AeroTUI v0.1.0</text>
			</box>
		</box>
	);
}

// =============================================================================
// Minimal Tab Indicator (alternative compact view)
// =============================================================================

export function TabIndicator() {
	const activeIndex = createMemo(() => {
		return TABS.findIndex((t) => t.id === state.activeTab);
	});

	return (
		<box flexDirection="row" gap={1}>
			<For each={TABS}>
				{(_, index) => (
					<text fg={index() === activeIndex() ? "#00aaff" : "#444444"}>
						{index() === activeIndex() ? "[*]" : "[ ]"}
					</text>
				)}
			</For>
		</box>
	);
}
