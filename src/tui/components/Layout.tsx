/**
 * Main 3-panel layout component (lazygit-style) with reactive theme support,
 * context-aware panel titles per tab, and Zen / Maximize viewport mode (`z`).
 */

import { useTerminalDimensions } from "@opentui/solid";
import { type JSX, Show } from "solid-js";
import type { TabId } from "../../core/types";
import { getPalette } from "../../config/theme";
import { state, engagePanelFromMouse } from "../stores/appStore";

// =============================================================================
// Types & Context-Aware Panel Titles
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

export interface TabPanelTitles {
	readonly browser: string;
	readonly main: string;
	readonly results: string;
}

/** Domain-specific panel titles per tab (replaces generic Browser / Main / Results). */
export const TAB_PANEL_TITLES: Record<TabId, TabPanelTitles> = {
	airfoils: { browser: "Airfoils", main: "Preview", results: "Quick Metrics" },
	analysis: { browser: "Conditions", main: "Polar Plots", results: "Polar Summary" },
	design: { browser: "Parameters", main: "Airfoil Geometry", results: "Design Metrics" },
	vsp: { browser: "OpenVSP", main: "3D Model", results: "Aerodynamics" },
	cfd: { browser: "Conditions", main: "Mesh & Field", results: "CFD Results" },
	vault: { browser: "Saved Polars", main: "Polar Details", results: "Vault Actions" },
	chat: { browser: "Providers", main: "Conversation", results: "Workspace" },
	git: { browser: "Repository", main: "Diff & Files", results: "History" },
};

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
	const palette = () => getPalette();
	// Resolve the width to a COLUMN COUNT: max(percent-of-terminal, minCols).
	// Doing the clamp in cells (not mixing a % maxWidth with a cols minWidth,
	// which let maxWidth cap BELOW the floor and re-introduce the wrap/overlap)
	// makes minCols a true, reliable floor.
	const widthCols = () => {
		if (!props.widthPercent) return undefined;
		const pctCols = Math.round((term().width * props.widthPercent) / 100);
		return Math.max(props.minCols ?? 0, pctCols);
	};
	// Three states: selected (primary, locked) > focused (secondary) > free (border).
	const borderColor = () =>
		props.selected
			? palette().borderSelected
			: props.focused
				? palette().borderFocused
				: palette().border;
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
			backgroundColor={palette().bg}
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
const BROWSER_WIDTH: Partial<Record<TabId, number>> = {
	analysis: 22,
	design: 18,
	cfd: 20,
	vsp: 22,
	vault: 22,
	chat: 22,
};
const BROWSER_MIN_COLS: Partial<Record<TabId, number>> = {
	analysis: 32,
	design: 34,
	cfd: 30,
	vsp: 28,
	vault: 26,
	chat: 26,
};

export function Layout(props: LayoutProps) {
	const palette = () => getPalette();
	const titles = () => TAB_PANEL_TITLES[state.activeTab];
	const isBrowserFocused = () => state.focusedPanel === "browser";
	const isMainFocused = () => state.focusedPanel === "main";
	const isResultsFocused = () => state.focusedPanel === "results";
	const isBrowserSelected = () => state.selectedPanel === "browser";
	const isMainSelected = () => state.selectedPanel === "main";
	const isResultsSelected = () => state.selectedPanel === "results";

	return (
		<box flexDirection="column" height="100%" width="100%" backgroundColor={palette().bg}>
			{/* Tab Bar */}
			<Show when={props.tabBar}>
				<box height={3} backgroundColor={palette().bg}>{props.tabBar}</box>
			</Show>

			{/* Main Content Area */}
			<box flexDirection="row" flexGrow={1} backgroundColor={palette().bg}>
				{/* Left Panel (Browser) — hidden in Zen maximize mode */}
				<Show when={!state.zenMode}>
					<Panel
						title={titles().browser}
						focused={isBrowserFocused()}
						selected={isBrowserSelected()}
						widthPercent={BROWSER_WIDTH[state.activeTab] ?? 25}
						minCols={BROWSER_MIN_COLS[state.activeTab] ?? 24}
						onMouseDown={() => engagePanelFromMouse("browser")}
					>
						{props.leftPanel}
					</Panel>
				</Show>

				{/* Center Panel (Main) — fills 100% width when Zen mode is active */}
				<Panel
					title={state.zenMode ? `${titles().main} · ZEN [z]` : titles().main}
					focused={isMainFocused()}
					selected={isMainSelected()}
					flexGrow={2}
					onMouseDown={() => engagePanelFromMouse("main")}
				>
					{props.centerPanel}
				</Panel>

				{/* Right Panel (Results) — hidden in Zen maximize mode */}
				<Show when={!state.zenMode}>
					<Panel
						title={titles().results}
						focused={isResultsFocused()}
						selected={isResultsSelected()}
						widthPercent={25}
						minCols={20}
						onMouseDown={() => engagePanelFromMouse("results")}
					>
						{props.rightPanel}
					</Panel>
				</Show>
			</box>

			{/* Status Bar */}
			<Show when={props.statusBar}>
				<box height={1} backgroundColor={palette().surface}>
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
	const palette = () => getPalette();
	return (
		<box flexDirection="column" height="100%" width="100%" backgroundColor={palette().bg}>
			<box flexDirection="row" flexGrow={1} backgroundColor={palette().bg}>
				<box
					border
					borderColor={palette().border}
					backgroundColor={palette().bg}
					width={`${props.leftWidthPercent ?? 30}%` as `${number}%`}
					flexDirection="column"
				>
					{props.leftPanel}
				</box>
				<box
					border
					borderColor={palette().borderFocused}
					backgroundColor={palette().bg}
					flexGrow={1}
					flexDirection="column"
				>
					{props.rightPanel}
				</box>
			</box>
			<Show when={props.statusBar}>
				<box height={1} backgroundColor={palette().surface}>{props.statusBar}</box>
			</Show>
		</box>
	);
}
