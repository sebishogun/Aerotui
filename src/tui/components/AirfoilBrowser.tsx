/**
 * Airfoil browser component with search and selection
 * - Blocks panel navigation (h/l) during search mode
 * - Auto-scrolls to keep selected item visible
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onMount,
} from "solid-js";
import type { Airfoil } from "../../core/types";
import { getAirfoilDatabase, toAirfoil } from "../../data/airfoil-database";
import { useSearch } from "../hooks/useSearch";
import {
	batchState,
	clearBatchSelection,
	getBatchSelectionCount,
	isBatchSelected,
	runBatchPolarAnalysis,
	selectAirfoil,
	setInputMode,
	setStatusMessage,
	state,
	toggleBatchMode,
	toggleBatchSelect,
} from "../stores/appStore";

// =============================================================================
// Get All Airfoils from Database
// =============================================================================

const ALL_AIRFOILS: Airfoil[] = getAirfoilDatabase().map((entry) =>
	toAirfoil(entry),
);

// =============================================================================
// Constants
// =============================================================================

const VISIBLE_ITEMS = 8; // Approximate number of visible items

// =============================================================================
// Airfoil Browser Component
// =============================================================================

export function AirfoilBrowser() {
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	const [searchMode, setSearchMode] = createSignal(false);
	const [scrollOffset, setScrollOffset] = createSignal(0);

	const isFocused = () => state.focusedPanel === "browser";

	// Search functionality
	const { query, setQuery, filtered, isSearching, clear } = useSearch(
		() => ALL_AIRFOILS,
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

	// Auto-scroll to keep selected item centered/visible
	createEffect(() => {
		const index = selectedIndex();
		const listLen = displayList().length;

		// Calculate ideal scroll position to center the selected item
		const halfVisible = Math.floor(VISIBLE_ITEMS / 2);
		let newOffset = Math.max(0, index - halfVisible);

		// Clamp to valid range
		const maxOffset = Math.max(0, listLen - VISIBLE_ITEMS);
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
		// Block when overlays are open (including command mode)
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.commandPaletteOpen ||
			state.exportOpen
		)
			return;

		if (!isFocused()) return;

		// Search mode handling
		if (searchMode()) {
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
		}
	});

	// Auto-select first airfoil on mount
	onMount(() => {
		const firstAirfoil = ALL_AIRFOILS[0];
		if (firstAirfoil && !state.selectedAirfoil) {
			selectAirfoil(firstAirfoil);
		}
	});

	// Get visible items based on scroll offset
	const visibleItems = createMemo(() => {
		const list = displayList();
		const offset = scrollOffset();
		return list.slice(offset, offset + VISIBLE_ITEMS + 2); // Extra buffer
	});

	return (
		<box flexDirection="column" height="100%">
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
					<text fg="#555555">▲ {scrollOffset()} more</text>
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
			<Show when={scrollOffset() + VISIBLE_ITEMS < displayList().length}>
				<box height={1} justifyContent="center">
					<text fg="#555555">
						▼ {displayList().length - scrollOffset() - VISIBLE_ITEMS} more
					</text>
				</box>
			</Show>

			{/* Footer with count and position */}
			<box height={1} borderColor="#333333" border={["top"]} flexDirection="row" justifyContent="space-between">
				<text fg="#666666">
					{selectedIndex() + 1}/{displayList().length}
					{isSearching() ? ` (of ${ALL_AIRFOILS.length})` : ""}
				</text>
				<Show when={batchState.batchMode}>
					<text fg="#ff8800" attributes={TextAttributes.BOLD}>
						BATCH:{getBatchSelectionCount()} [Space]sel [a]ll [Shift+P]run
					</text>
				</Show>
				<Show when={!batchState.batchMode}>
					<text fg="#444444">[b]atch mode</text>
				</Show>
			</box>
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
				<text fg={props.batchSelected ? "#00ff88" : props.selected ? "#00aaff" : "#333333"}>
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
// Export sample data for use elsewhere
// =============================================================================

export { ALL_AIRFOILS };
