/**
 * Airfoil browser component with search and selection
 * - Blocks panel navigation (h/l) during search mode
 * - Auto-scrolls to keep selected item visible
 * - Async loading from SQLite database (1,678+ airfoils)
 * - Category filtering with 'c' key
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createResource,
	createSignal,
} from "solid-js";
import type { Airfoil } from "../../core/types";
import {
	type AirfoilCategory,
	CATEGORY_NAMES,
	ensureDatabaseInitialized,
	getAirfoilDatabase,
	toAirfoil,
} from "../../data/airfoil-database";
import { useSearch } from "../hooks/useSearch";
import {
	batchState,
	clearBatchSelection,
	getBatchSelectionCount,
	isBatchSelected,
	nextTab,
	prevTab,
	runBatchPolarAnalysis,
	selectAirfoil,
	setActiveTab,
	setInputMode,
	setStatusMessage,
	state,
	toggleBatchMode,
	toggleBatchSelect,
} from "../stores/appStore";
import { handleTutorialEvent, isTutorialActive } from "../../tutorials/store";

// =============================================================================
// Category Filter
// =============================================================================

const ALL_CATEGORIES: (AirfoilCategory | "all")[] = [
	"all",
	"symmetric",
	"general-aviation",
	"high-lift",
	"low-reynolds",
	"laminar",
	"glider",
	"rc-aircraft",
	"wind-turbine",
	"propeller",
	"transonic",
	"historic",
];

// =============================================================================
// Async Airfoil Loading
// =============================================================================

/**
 * Load all airfoils from the SQLite database
 */
async function loadAllAirfoils(): Promise<Airfoil[]> {
	await ensureDatabaseInitialized();
	const entries = getAirfoilDatabase();
	// Convert entries to full Airfoil objects
	return entries.map((entry) => toAirfoil(entry));
}

// =============================================================================
// Airfoil Browser Component
// =============================================================================

export function AirfoilBrowser() {
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	const [searchMode, setSearchMode] = createSignal(false);
	const [scrollOffset, setScrollOffset] = createSignal(0);
	const [categoryIndex, setCategoryIndex] = createSignal(0); // 0 = "all"

	// Get terminal dimensions for dynamic list height
	const terminalDimensions = useTerminalDimensions();

	// Calculate visible items dynamically based on terminal height
	// Overhead: tab bar (3) + status bar (1) + panel borders (2) + search box (3) + footer (1) + scroll indicators (2)
	const OVERHEAD_ROWS = 12;
	const ITEM_HEIGHT = 2;
	const visibleItemCount = createMemo(() => {
		const availableHeight = terminalDimensions().height - OVERHEAD_ROWS;
		return Math.max(5, Math.floor(availableHeight / ITEM_HEIGHT));
	});

	// Async load all airfoils from database
	const [airfoils] = createResource(loadAllAirfoils);

	const isFocused = () => state.focusedPanel === "browser";

	// Get loaded airfoils or empty array while loading
	const allAirfoils = () => airfoils() ?? [];
	const totalCount = () => allAirfoils().length;

	// Current category filter
	const currentCategory = () => ALL_CATEGORIES[categoryIndex()];
	const categoryName = () => {
		const cat = currentCategory();
		return cat === "all" ? "All" : CATEGORY_NAMES[cat] ?? cat;
	};

	// Filter by category first
	const categoryFiltered = createMemo(() => {
		const cat = currentCategory();
		if (cat === "all") return allAirfoils();
		return allAirfoils().filter((a) => a.metadata?.category === cat);
	});

	// Search functionality (searches within category-filtered list)
	const { query, setQuery, filtered, isSearching, clear } = useSearch(
		categoryFiltered,
		{
			keys: ["name", "source"],
			threshold: 0.4,
		},
	);

	// Current list to display
	const displayList = createMemo(() => filtered());

	// Selected airfoil
	const selectedAirfoil = createMemo(() => {
		const list = displayList();
		const index = selectedIndex();
		return list[index] ?? null;
	});

	// Auto-select first airfoil when loaded
	createEffect(() => {
		const list = allAirfoils();
		if (list.length > 0 && !state.selectedAirfoil) {
			selectAirfoil(list[0]);
		}
	});

	// Auto-scroll to keep selected item centered/visible
	createEffect(() => {
		const index = selectedIndex();
		const listLen = displayList().length;
		const visible = visibleItemCount();

		// Calculate ideal scroll position to center the selected item
		const halfVisible = Math.floor(visible / 2);
		let newOffset = Math.max(0, index - halfVisible);

		// Clamp to valid range
		const maxOffset = Math.max(0, listLen - visible);
		newOffset = Math.min(newOffset, maxOffset);

		setScrollOffset(newOffset);
	});

	// Enter/exit search mode - notify store to block panel navigation
	const enterSearchMode = () => {
		setSearchMode(true);
		setInputMode(true); // Block h/l navigation
	};

	const exitSearchMode = () => {
		setSearchMode(false);
		setInputMode(false); // Re-enable h/l navigation
	};

	// Keyboard handling
	useKeyboard((key) => {
		// Block when overlays are open (including command mode and global search)
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;

		if (!isFocused()) return;

		// Search mode handling
		if (searchMode()) {
			// Allow tab switching keys to pass through even in search mode
			// Exit search mode and switch tabs directly
			if (["1", "2", "3", "4", "5", "6"].includes(key.name)) {
				exitSearchMode();
				const tabMap: Record<string, Parameters<typeof setActiveTab>[0]> = {
					"1": "airfoils",
					"2": "analysis",
					"3": "design",
					"4": "vault",
					"5": "git",
					"6": "chat",
				};
				setActiveTab(tabMap[key.name]);
				return;
			}
			if (key.name === "tab") {
				exitSearchMode();
				if (key.shift) {
					prevTab();
				} else {
					nextTab();
				}
				return;
			}

			if (key.name === "escape") {
				exitSearchMode();
				clear();
				return;
			}
			if (key.name === "return") {
				exitSearchMode();
				// Also select the current airfoil
				const airfoil = selectedAirfoil();
				if (airfoil) {
					selectAirfoil(airfoil);
				} else if (query()) {
					// No matches found - show feedback and clear
					setStatusMessage(`No airfoils matching "${query()}"`);
					clear();
				}
				return;
			}
			// In search mode, only allow navigation keys (not h/l for panels)
			if (key.name === "down" || key.name === "j") {
				const list = displayList();
				setSelectedIndex((prev) => Math.min(prev + 1, list.length - 1));
				return;
			}
			if (key.name === "up" || key.name === "k") {
				setSelectedIndex((prev) => Math.max(prev - 1, 0));
				return;
			}
			// Let input handle other keys
			return;
		}

		const list = displayList();

		switch (key.name) {
			case "j":
			case "down":
				setSelectedIndex((prev) => Math.min(prev + 1, list.length - 1));
				break;

			case "k":
			case "up":
				setSelectedIndex((prev) => Math.max(prev - 1, 0));
				break;

			case "g":
				if (!key.shift) setSelectedIndex(0);
				break;

			case "G":
				setSelectedIndex(list.length - 1);
				break;

			case "/":
				enterSearchMode();
				break;

			case "return": {
				const airfoil = selectedAirfoil();
				if (airfoil) {
					selectAirfoil(airfoil);
					// Fire tutorial event for airfoil selection
					handleTutorialEvent({ type: "selection", itemType: "airfoil" });
				}
				break;
			}

			case "escape":
				if (isSearching()) {
					clear();
					setSelectedIndex(0);
				} else if (batchState.batchMode) {
					// Exit batch mode on Escape
					toggleBatchMode();
				}
				break;

			// Batch mode toggle with 'b'
			case "b":
				toggleBatchMode();
				break;

			// Space to toggle selection in batch mode
			case "space": {
				const airfoil = selectedAirfoil();
				if (batchState.batchMode && airfoil) {
					toggleBatchSelect(airfoil.id);
					// Move to next item after selecting
					setSelectedIndex((prev) => Math.min(prev + 1, list.length - 1));
				}
				break;
			}

			// Run batch analysis with Shift+P or Enter (when in batch mode with selections)
			case "P":
				if (batchState.batchMode && getBatchSelectionCount() > 0) {
					// Get all selected airfoils
					const selectedIds = batchState.selectedAirfoils;
					const airfoilsToAnalyze = list.filter((a) => selectedIds.has(a.id));
					runBatchPolarAnalysis(airfoilsToAnalyze);
				}
				break;

			// Clear batch selection with 'x'
			case "x":
				if (batchState.batchMode) {
					clearBatchSelection();
					setStatusMessage("Batch selection cleared");
				}
				break;

			// Select all visible with 'a' in batch mode
			case "a":
				if (batchState.batchMode) {
					// Select all in current filtered list
					for (const airfoil of list) {
						if (!isBatchSelected(airfoil.id)) {
							toggleBatchSelect(airfoil.id);
						}
					}
					setStatusMessage(`Selected all ${list.length} airfoils`);
				}
				break;

			// Cycle category filter with 'c'
			case "c":
				if (!batchState.batchMode) {
					setCategoryIndex((prev) => (prev + 1) % ALL_CATEGORIES.length);
					setSelectedIndex(0);
					const newCat = ALL_CATEGORIES[(categoryIndex() + 1) % ALL_CATEGORIES.length];
					const catName = newCat === "all" ? "All" : CATEGORY_NAMES[newCat] ?? newCat;
					setStatusMessage(`Category: ${catName}`);
				}
				break;

			// Reverse cycle with 'C' (Shift+c)
			case "C":
				if (!batchState.batchMode) {
					setCategoryIndex((prev) =>
						prev === 0 ? ALL_CATEGORIES.length - 1 : prev - 1,
					);
					setSelectedIndex(0);
				}
				break;
		}
	});

	// Get visible items based on scroll offset
	// Note: Use exact visible count to match scroll indicator math
	const visibleItems = createMemo(() => {
		const list = displayList();
		const offset = scrollOffset();
		return list.slice(offset, offset + visibleItemCount());
	});

	return (
		<box flexDirection="column" height="100%">
			{/* Loading indicator */}
			<Show when={airfoils.loading}>
				<box height={3} justifyContent="center" alignItems="center">
					<text fg="#00aaff">Loading airfoils...</text>
				</box>
			</Show>

			{/* Error state */}
			<Show when={airfoils.error}>
				<box height={3} justifyContent="center" alignItems="center">
					<text fg="#ff4444">Error loading database</text>
				</box>
			</Show>

			{/* Main content (when loaded) */}
			<Show when={!airfoils.loading && !airfoils.error}>
				{/* Search input */}
				<box
					height={3}
					border
					borderColor={searchMode() ? "#00aaff" : "#333333"}
					padding={0}
				>
					<Show
						when={searchMode()}
						fallback={
							<box paddingLeft={1}>
								<text fg="#666666">
									{isSearching() ? `Filter: ${query()}` : "/ to search..."}
								</text>
							</box>
						}
					>
						<input
							focused={searchMode()}
							placeholder="Search airfoils..."
							value={query()}
							onInput={(value) => {
								setQuery(value);
								setSelectedIndex(0);
							}}
							cursorColor="#00aaff"
						/>
					</Show>
				</box>

				{/* Scroll indicator (top) */}
				<Show when={scrollOffset() > 0}>
					<box height={1} justifyContent="center">
						<text fg="#555555">^ {scrollOffset()} more</text>
					</box>
				</Show>

				{/* Airfoil list */}
				<scrollbox flexGrow={1} scrollbarOptions={{ visible: true }}>
					<box flexDirection="column">
						<For each={visibleItems()}>
							{(airfoil, localIdx) => {
								const globalIndex = () => scrollOffset() + localIdx();
								return (
									<AirfoilListItem
										airfoil={airfoil}
										selected={globalIndex() === selectedIndex()}
										highlighted={state.selectedAirfoil?.id === airfoil.id}
										batchSelected={isBatchSelected(airfoil.id)}
										batchMode={batchState.batchMode}
									/>
								);
							}}
						</For>

						<Show when={displayList().length === 0}>
							<box padding={2}>
								<text fg="#666666">No airfoils found</text>
							</box>
						</Show>
					</box>
				</scrollbox>

				{/* Scroll indicator (bottom) */}
				<Show when={scrollOffset() + visibleItemCount() < displayList().length}>
					<box height={1} justifyContent="center">
						<text fg="#555555">
							v {displayList().length - scrollOffset() - visibleItemCount()} more
						</text>
					</box>
				</Show>

				{/* Footer with count and position */}
				<box
					height={1}
					borderColor="#333333"
					border={["top"]}
					flexDirection="row"
					justifyContent="space-between"
				>
					<text fg="#666666">
						{selectedIndex() + 1}/{displayList().length}
						{isSearching() || currentCategory() !== "all"
							? ` (of ${totalCount()})`
							: ""}
					</text>
					<Show when={batchState.batchMode}>
						<text fg="#ff8800" attributes={TextAttributes.BOLD}>
							BATCH:{getBatchSelectionCount()} [Space]sel [a]ll [Shift+P]run
						</text>
					</Show>
					<Show when={!batchState.batchMode}>
						<box flexDirection="row">
							<Show when={currentCategory() !== "all"}>
								<text fg="#00aaff" attributes={TextAttributes.BOLD}>
									{categoryName()}
								</text>
								<text fg="#444444"> </text>
							</Show>
							<text fg="#00aaff">[c]</text>
							<text fg="#555555">at </text>
							<text fg="#00aaff">[b]</text>
							<text fg="#555555">atch</text>
						</box>
					</Show>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Airfoil List Item
// =============================================================================

interface AirfoilListItemProps {
	airfoil: Airfoil;
	selected: boolean;
	highlighted: boolean;
	batchSelected?: boolean;
	batchMode?: boolean;
}

function AirfoilListItem(props: AirfoilListItemProps) {
	const bgColor = createMemo(() => {
		if (props.batchSelected) return "#1a3322"; // Green tint for batch selected
		if (props.highlighted) return "#003366";
		if (props.selected) return "#1a1a3e";
		return "transparent";
	});

	const fgColor = createMemo(() => {
		if (props.batchSelected) return "#00ff88";
		if (props.highlighted) return "#00ffff";
		if (props.selected) return "#ffffff";
		return "#aaaaaa";
	});

	const textAttrs = createMemo(() => {
		if (props.selected || props.highlighted || props.batchSelected) {
			return TextAttributes.BOLD;
		}
		return TextAttributes.NONE;
	});

	// Show checkbox in batch mode
	const indicator = createMemo(() => {
		if (props.batchMode) {
			return props.batchSelected ? "[x]" : "[ ]";
		}
		return props.selected ? ">" : " ";
	});

	return (
		<box
			height={2}
			paddingLeft={1}
			paddingRight={1}
			backgroundColor={bgColor()}
		>
			<box flexDirection="row" alignItems="center">
				{/* Selection indicator / checkbox */}
				<text
					fg={
						props.batchSelected
							? "#00ff88"
							: props.selected
								? "#00aaff"
								: "#333333"
					}
				>
					{indicator()}
				</text>

				{/* Airfoil name */}
				<box paddingLeft={1}>
					<text fg={fgColor()} attributes={textAttrs()}>
						{props.airfoil.name}
					</text>
				</box>

				{/* Source badge */}
				<box paddingLeft={1}>
					<text fg="#666666">[{props.airfoil.source}]</text>
				</box>
			</box>

			{/* Metadata line */}
			<Show when={props.airfoil.metadata}>
				<box paddingLeft={3}>
					<text fg="#555555">
						t/c={((props.airfoil.metadata?.maxThickness ?? 0) * 100).toFixed(1)}
						%
						{props.airfoil.metadata?.maxCamber &&
						props.airfoil.metadata.maxCamber > 0
							? ` camber=${(props.airfoil.metadata.maxCamber * 100).toFixed(1)}%`
							: " symmetric"}
					</text>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Export helper to get loaded airfoils (for other components)
// =============================================================================

/**
 * Get airfoils for external use (sync, requires DB to be initialized)
 * This is a helper for components that need access to the airfoil list
 * @deprecated Prefer using the async API directly
 */
export function getLoadedAirfoils(): Airfoil[] {
	try {
		const entries = getAirfoilDatabase();
		return entries.map((entry) => toAirfoil(entry));
	} catch {
		return [];
	}
}
