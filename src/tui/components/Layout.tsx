/**
 * Main 3-panel layout component (lazygit-style)
 */

import { useTerminalDimensions } from "@opentui/solid";
import { type JSX, Show } from "solid-js";
import { state, engagePanelFromMouse } from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

export interface LayoutProps {
	/** Left panel content (browser) */
	leftPanel: JSX.Element;
	/** Center panel content (main view) */
	centerPanel: JSX.Element;
	/** Right panel content (results/details) */
	rightPanel: JSX.Element;
	/** Bottom status bar */
	statusBar?: JSX.Element;
	/** Top tab bar */
	tabBar?: JSX.Element;
	/** Overlay content (command palette, help) */
	overlay?: JSX.Element;
}

// =============================================================================
// Panel Component
// =============================================================================

interface PanelProps {
	/** Floor in terminal cells so percent widths never clip content on narrow windows. */
	minCols?: number;
	title: string;
	/** cursor is on this panel (free-nav) */
	focused: boolean;
	/** panel is locked for interaction via Enter (controls active, nav locked) */
	selected: boolean;
	children: JSX.Element;
	widthPercent?: number;
	flexGrow?: number;
	/** Click-to-engage: focus + lock this panel when the user clicks it. */
	onMouseDown?: () => void;
}

function Panel(props: PanelProps) {
	const term = useTerminalDimensions();
	// Resolve the width to a COLUMN COUNT: max(percent-of-terminal, minCols).
	// Doing the clamp in cells (not mixing a % maxWidth with a cols minWidth,
	// which let maxWidth cap BELOW the floor and re-introduce the wrap/overlap)
	// makes minCols a true, reliable floor.
	const widthCols = () => {
		if (!props.widthPercent) return undefined;
		const pctCols = Math.round((term().width * props.widthPercent) / 100);
		return Math.max(props.minCols ?? 0, pctCols);
	};
	// Three states: selected (green, locked) > focused (blue) > free (grey).
	const borderColor = () =>
		props.selected ? "#00ff88" : props.focused ? "#00aaff" : "#444444";
	// Title carries the state so it's legible without colour: ● locked, › focused.
	const title = () =>
		props.selected
			? `● ${props.title}`
			: props.focused
				? `› ${props.title}`
				: props.title;
	return (
		<box
			border
			title={title()}
			borderColor={borderColor()}
			backgroundColor="#0a0a1a"
			titleAlignment="center"
			flexGrow={props.flexGrow ?? 1}
			width={widthCols()}
			maxWidth={widthCols()}
			minWidth={props.minCols}
			flexShrink={props.widthPercent ? 0 : 1}
			flexDirection="column"
			overflow="hidden"
			onMouseDown={props.onMouseDown}
		>
			{props.children}
		</box>
	);
}

// =============================================================================
// Layout Component
// =============================================================================

/** Per-tab browser width (%) — center panel absorbs the rest via flexGrow.
 * The paired minimum (cells) keeps slider/condition lists readable on narrow
 * windows, where a bare percent would clip. */
const BROWSER_WIDTH: Partial<Record<import("../../core/types").TabId, number>> = {
	// analysis was 16% — too narrow for the settings FORM (engine list,
	// Reynolds, alpha range, Mach…): the rows wrapped and overlapped into
	// unreadable garble ("Ne[x]lXFOIL"). 22% fits the form; the plot still
	// gets ~78%.
	analysis: 22,
	design: 18,
	cfd: 20,
	vsp: 22,
	vault: 22,
	chat: 22,
};
const BROWSER_MIN_COLS: Partial<Record<import("../../core/types").TabId, number>> = {
	// Floors sized to the widest UNBREAKABLE row in each tab's browser so the
	// content never wraps/overlaps on a narrow window.
	analysis: 32,
	design: 34,
	cfd: 30,
	vsp: 28,
	vault: 26,
	chat: 26,
};

export function Layout(props: LayoutProps) {
	const isBrowserFocused = () => state.focusedPanel === "browser";
	const isMainFocused = () => state.focusedPanel === "main";
	const isResultsFocused = () => state.focusedPanel === "results";
	const isBrowserSelected = () => state.selectedPanel === "browser";
	const isMainSelected = () => state.selectedPanel === "main";
	const isResultsSelected = () => state.selectedPanel === "results";

	return (
		<box flexDirection="column" height="100%" width="100%" backgroundColor="#0a0a1a">
			{/* Tab Bar */}
			<Show when={props.tabBar}>
				<box height={3} backgroundColor="#0a0a1a">{props.tabBar}</box>
			</Show>

			{/* Main Content Area */}
			<box flexDirection="row" flexGrow={1} backgroundColor="#0a0a1a">
				{/* Left Panel (Browser). Width is per-tab: content-centric tabs give
				    the center the space — at fullscreen a 25% browser is mostly empty
				    for slider/condition lists (user feedback, twice). The airfoils and
				    git tabs keep 25% (their browser IS the primary list). */}
				<Panel
					title="Browser"
					focused={isBrowserFocused()}
					selected={isBrowserSelected()}
					widthPercent={BROWSER_WIDTH[state.activeTab] ?? 25}
					minCols={BROWSER_MIN_COLS[state.activeTab] ?? 24}
					onMouseDown={() => engagePanelFromMouse("browser")}
				>
					{props.leftPanel}
				</Panel>

				{/* Center Panel (Main) - 50% width */}
				<Panel
					title="Main"
					focused={isMainFocused()}
					selected={isMainSelected()}
					flexGrow={2}
					onMouseDown={() => engagePanelFromMouse("main")}
				>
					{props.centerPanel}
				</Panel>

				{/* Right Panel (Results) - 25% width */}
				<Panel
					title="Results"
					focused={isResultsFocused()}
					selected={isResultsSelected()}
					widthPercent={25}
					minCols={20}
					onMouseDown={() => engagePanelFromMouse("results")}
				>
					{props.rightPanel}
				</Panel>
			</box>

			{/* Status Bar */}
			<Show when={props.statusBar}>
				<box height={1} backgroundColor="#1a1a2e">
					{props.statusBar}
				</box>
			</Show>

			{/* Overlay (Command Palette, Help, etc.) */}
			<Show when={props.overlay}>{props.overlay}</Show>
		</box>
	);
}

// =============================================================================
// Simple Two-Panel Layout
// =============================================================================

export interface TwoPanelLayoutProps {
	leftPanel: JSX.Element;
	rightPanel: JSX.Element;
	leftWidthPercent?: number;
	statusBar?: JSX.Element;
}

export function TwoPanelLayout(props: TwoPanelLayoutProps) {
	return (
		<box flexDirection="column" height="100%" width="100%" backgroundColor="#0a0a1a">
			<box flexDirection="row" flexGrow={1} backgroundColor="#0a0a1a">
				<box
					border
					borderColor="#444444"
					backgroundColor="#0a0a1a"
					width={`${props.leftWidthPercent ?? 30}%` as `${number}%`}
					flexDirection="column"
				>
					{props.leftPanel}
				</box>
				<box border borderColor="#00aaff" backgroundColor="#0a0a1a" flexGrow={1} flexDirection="column">
					{props.rightPanel}
				</box>
			</box>
			<Show when={props.statusBar}>
				<box height={1} backgroundColor="#0a0a1a">{props.statusBar}</box>
			</Show>
		</box>
	);
}
