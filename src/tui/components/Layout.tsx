/**
 * Main 3-panel layout component (lazygit-style)
 */

import { type JSX, Show } from "solid-js";
import { state } from "../stores/appStore";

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
	title: string;
	/** cursor is on this panel (free-nav) */
	focused: boolean;
	/** panel is locked for interaction via Enter (controls active, nav locked) */
	selected: boolean;
	children: JSX.Element;
	widthPercent?: number;
	flexGrow?: number;
}

function Panel(props: PanelProps) {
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
			width={
				props.widthPercent
					? (`${props.widthPercent}%` as `${number}%`)
					: undefined
			}
			flexDirection="column"
			overflow="hidden"
		>
			{props.children}
		</box>
	);
}

// =============================================================================
// Layout Component
// =============================================================================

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
				{/* Left Panel (Browser). The Analysis tab is plot-centric: shrink the
				    browser so the center plot gets the width (user feedback — at
				    fullscreen 25% left was wasted space). */}
				<Panel
					title="Browser"
					focused={isBrowserFocused()}
					selected={isBrowserSelected()}
					widthPercent={state.activeTab === "analysis" ? 16 : 25}
				>
					{props.leftPanel}
				</Panel>

				{/* Center Panel (Main) - 50% width */}
				<Panel
					title="Main"
					focused={isMainFocused()}
					selected={isMainSelected()}
					flexGrow={2}
				>
					{props.centerPanel}
				</Panel>

				{/* Right Panel (Results) - 25% width */}
				<Panel
					title="Results"
					focused={isResultsFocused()}
					selected={isResultsSelected()}
					widthPercent={25}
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
