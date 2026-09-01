/**
 * Airfoil browser component with search and selection
 * - Blocks panel navigation (h/l) during search mode
 * - Auto-scrolls to keep selected item visible
 * - Async loading from SQLite database (1,678+ airfoils)
 * - Category filtering with 'c' key
 */

import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import {
	Index,
	Show,
	batch,
	createEffect,
	createMemo,
	createResource,
	createSignal,
} from "solid-js";
import type { Airfoil } from "../../core/types";
import {
	ensureDatabaseInitialized,
	getAirfoilDatabase,
	toAirfoil,
} from "../../data/airfoil-database";
import { handleTutorialEvent } from "../../tutorials/store";
import { useSearch } from "../hooks/useSearch";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	BROWSER_CATEGORIES,
	categoryName,
	nextCategoryIndex,
	prevCategoryIndex,
} from "../utils/airfoil-category-cycle";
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
	airfoilLibraryEpoch,
	setInputMode,
	setStatusMessage,
	state,
	toggleBatchMode,
	toggleBatchSelect,
} from "../stores/appStore";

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

export interface AirfoilBrowserProps {
	runBatchPolar?: (airfoils: Airfoil[]) => void | Promise<void>;
}

export function AirfoilBrowser(props: AirfoilBrowserProps = {}) {
	const runBatchPolar = props.runBatchPolar ?? runBatchPolarAnalysis;
	const [selectedIndex, setSelectedIndex] = createSignal(0);
	const [lockedAirfoilId, setLockedAirfoilId] = createSignal<string | null>(
		null,
	);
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
	const maxDisplayNameLength = createMemo(() => {
		const panelCols = Math.floor(terminalDimensions().width * 0.25);
		return Math.max(8, panelCols - 14);
	});

	// Stable array of slot indices for <Index> — only changes when count changes
	const visibleSlots = createMemo(() =>
		Array.from({ length: visibleItemCount() }, (_, i) => i),
	);

	// Async load all airfoils from database. Keyed on airfoilLibraryEpoch so saving
	// a refined/edited airfoil re-queries and it appears in the list immediately.
	const [airfoils] = createResource(airfoilLibraryEpoch, loadAllAirfoils);

	const isFocused = () => state.focusedPanel === "browser";

	// Get loaded airfoils or empty array while loading
	const allAirfoils = () => airfoils() ?? [];
	const totalCount = () => allAirfoils().length;

	// Current category filter
	const currentCategory = () => BROWSER_CATEGORIES[categoryIndex()];

	// Filter by category first
	const categoryFiltered = createMemo(() => {
		const cat = currentCategory();
		if (cat === "all") return allAirfoils();
		return allAirfoils().filter((a) => a.metadata?.category === cat);
	});

	// Search functionality (searches within category-filtered list)
	const { query, setQuery, filtered, isSearching, clear, flush } = useSearch(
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

	const setIndexClamped = (nextIndex: number) => {
		const list = displayList();
		if (list.length === 0) {
			setSelectedIndex(0);
			return;
		}
		setSelectedIndex(Math.max(0, Math.min(nextIndex, list.length - 1)));
	};

	const lockAirfoilSelection = (airfoil: Airfoil) => {
		batch(() => {
			setLockedAirfoilId(airfoil.id);
			selectAirfoil(airfoil);
		});
	};

	// Auto-select first airfoil when loaded — but only AFTER the async session
	// restore has resolved: this effect used to race it and lock list[0]
	// ("2032c", alphabetically first) before the restored/first-run airfoil
	// (e.g. NACA 2412) could win, so the restore silently no-opped.
	createEffect(() => {
		const list = allAirfoils();
		if (!state.sessionRestored) return;
		if (list.length === 0 || lockedAirfoilId()) return;

		const stateSelectedId = state.selectedAirfoil?.id;
		const matched = stateSelectedId
			? list.find((airfoil) => airfoil.id === stateSelectedId)
			: null;
		// Only fall back to list[0] when there was NO restored selection — a restored
		// airfoil that isn't in the catalogue list (e.g. a 5-digit NACA 23012) must be
		// KEPT, not silently replaced by the catalogue's first entry.
		const initial = matched ?? (stateSelectedId ? null : list[0]);

		if (initial) {
			lockAirfoilSelection(initial);
		}
	});

	// Keep browser highlight/index in sync with globally selected airfoil.
	// This allows selections made outside the browser (e.g. command mode) to
	// immediately reflect in the Airfoils list when returning to tab [1].
	createEffect(() => {
		const selectedId = state.selectedAirfoil?.id;
		if (!selectedId) return;

		const fullList = allAirfoils();
		if (fullList.length === 0) return;

		// First try to keep current filters if selected airfoil is visible
		const visibleIndex = displayList().findIndex((a) => a.id === selectedId);
		if (visibleIndex >= 0) {
			batch(() => {
				if (lockedAirfoilId() !== selectedId) {
					setLockedAirfoilId(selectedId);
				}
				setSelectedIndex(visibleIndex);
			});
			return;
		}

		// If not visible due to category/search filters, relax filters so the
		// selected airfoil can be highlighted in the browser.
		const globalIndex = fullList.findIndex((a) => a.id === selectedId);
		if (globalIndex < 0) return;

		// Don't break active /-search interaction in the browser.
		// If user is actively searching/filtering, keep their query/category intact.
		if (searchMode() || (state.activeTab === "airfoils" && isSearching())) {
			if (lockedAirfoilId() !== selectedId) {
				setLockedAirfoilId(selectedId);
			}
			return;
		}

		batch(() => {
			if (isSearching()) {
				clear();
				exitSearchMode();
			}
			if (currentCategory() !== "all") {
				setCategoryIndex(0);
			}
			setLockedAirfoilId(selectedId);
			setSelectedIndex(globalIndex);
		});
	});

	// Auto-scroll to keep selected item visible (without centering)
	createEffect(() => {
		const index = selectedIndex();
		const listLen = displayList().length;
		const visible = visibleItemCount();
		const offset = scrollOffset();

		let newOffset = offset;

		// Scroll down if cursor goes below visible area
		if (index >= offset + visible) {
			newOffset = index - visible + 1;
		}
		// Scroll up if cursor goes above visible area
		if (index < offset) {
			newOffset = index;
		}

		// Clamp to valid range
		const maxOffset = Math.max(0, listLen - visible);
		newOffset = Math.max(0, Math.min(newOffset, maxOffset));

		if (newOffset !== offset) {
			setScrollOffset(newOffset);
		}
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
	useGuardedKeyboard("base", (key) => {

		if (!isFocused()) return;

		// Search mode handling
		if (searchMode()) {
			// Allow tab switching keys to pass through even in search mode
			// Digits TYPE into the query — airfoil names are full of them
			// ("naca 2412", "ag18", "2032c"). This block used to hijack digits
			// as tab switches, so typing "ag18" fired a tab-change at the "1",
			// froze the filter at "ag" and Enter then selected whatever row was
			// highlighted — the user's "I picked ag18 but it analyzed ag19".
			// Tab-switching from search still works via the Tab key below.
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
				// Apply the pending query synchronously first — pressing Enter within the
				// 150ms debounce otherwise locked the STALE list's first item (typed "ag19",
				// got "ag18").
				flush();
				// Also select the current airfoil
				const airfoil = selectedAirfoil();
				if (airfoil) {
					lockAirfoilSelection(airfoil);
					// Clear search so full list is restored after locking
					clear();
					// Find the locked airfoil's position in the unfiltered list and scroll to it
					const fullList = categoryFiltered();
					const lockedIdx = fullList.findIndex((a) => a.id === airfoil.id);
					if (lockedIdx >= 0) {
						setSelectedIndex(lockedIdx);
					}
				} else if (query()) {
					// No matches found - show feedback and clear
					setStatusMessage(`No airfoils matching "${query()}"`);
					clear();
				}
				return;
			}
			// In search mode, only allow navigation keys (not h/l for panels)
			if (key.name === "down" || key.name === "j") {
				setIndexClamped(selectedIndex() + 1);
				return;
			}
			if (key.name === "up" || key.name === "k") {
				setIndexClamped(selectedIndex() - 1);
				return;
			}
			// Let input handle other keys
			return;
		}

		const list = displayList();

		switch (key.name) {
			case "j":
			case "down":
				setIndexClamped(selectedIndex() + 1);
				break;

			case "k":
			case "up":
				setIndexClamped(selectedIndex() - 1);
				break;

			case "g":
				// Shift+G arrives as name "g" + shift (not "G"), so branch here.
				if (key.shift) setIndexClamped(list.length - 1); // bottom
				else setIndexClamped(0); // top
				break;

			case "/":
				enterSearchMode();
				break;

			case "return": {
				const airfoil = selectedAirfoil();
				if (airfoil) {
					lockAirfoilSelection(airfoil);
					// Fire tutorial event for airfoil selection
					handleTutorialEvent({ type: "selection", itemType: "airfoil" });
				}
				break;
			}

			case "escape":
				if (isSearching()) {
					clear();
					setIndexClamped(0);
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
					setIndexClamped(selectedIndex() + 1);
				}
				break;
			}

			// Run batch analysis with Shift+P (when in batch mode with selections).
			// The standard shifted-letter parse is { name: "p", shift: true } —
			// only the uppercase-name variant reached case "P", so the batch was
			// dead on real terminals. Both names require shift; plain p never
			// runs the batch (App's in-TUI polar owns plain p outside batch).
			case "p":
			case "P":
				if (key.shift && batchState.batchMode && getBatchSelectionCount() > 0) {
					// ALL selected airfoils — filter the FULL catalogue, not the current
					// view, so selections made under another category/search still run.
					const selectedIds = batchState.selectedAirfoils;
					const airfoilsToAnalyze = allAirfoils().filter((a) => selectedIds.has(a.id));
					void runBatchPolar(airfoilsToAnalyze);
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

			// Cycle category filter with plain 'c'. Shift+C is a global chord (Design
			// Compare / XFOIL Cp) — without this guard it ALSO cycled the category.
			// The status names the category JUST applied (next computed once, then
			// applied and named from the same index — the old handler read the
			// updated signal + 1 and announced the NEXT category).
			case "c":
				if (key.shift) break;
				if (!batchState.batchMode) {
					const next = nextCategoryIndex(categoryIndex());
					setCategoryIndex(next);
					setIndexClamped(0);
					setStatusMessage(`Category: ${categoryName(BROWSER_CATEGORIES[next])}`);
				}
				break;

			// Reverse cycle with 'C' (Shift+c via the kitty CSI-u protocol).
			case "C":
				if (!batchState.batchMode) {
					const prev = prevCategoryIndex(categoryIndex());
					setCategoryIndex(prev);
					setIndexClamped(0);
					setStatusMessage(`Category: ${categoryName(BROWSER_CATEGORIES[prev])}`);
				}
				break;
		}
	});

	// No memo needed — the reactive function in JSX handles updates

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
				<scrollbox
					flexGrow={1}
					scrollbarOptions={{ visible: true }}
					horizontalScrollbarOptions={{ visible: false }}
				>
					<box flexDirection="column">
						<Index each={visibleSlots()}>
							{(_, slotIndex) => (
								<AirfoilListItem
									getAirfoil={() => displayList()[scrollOffset() + slotIndex]}
									getGlobalIndex={() => scrollOffset() + slotIndex}
									getSelectedIndex={selectedIndex}
									getLockedId={lockedAirfoilId}
									getBatchSelected={() =>
										isBatchSelected(
											displayList()[scrollOffset() + slotIndex]?.id ?? "",
										)
									}
									batchMode={batchState.batchMode}
									getMaxDisplayNameLength={maxDisplayNameLength}
								/>
							)}
						</Index>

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
							v {displayList().length - scrollOffset() - visibleItemCount()}{" "}
							more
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
									{categoryName(currentCategory())}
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
	/** Signal accessor returning the airfoil for this slot */
	getAirfoil: () => Airfoil | undefined;
	/** Signal accessor returning the global index */
	getGlobalIndex: () => number;
	/** Signal accessor returning the selected index */
	getSelectedIndex: () => number;
	/** Signal accessor returning the locked airfoil ID */
	getLockedId: () => string | null;
	/** Signal accessor returning batch selection state */
	getBatchSelected: () => boolean;
	/** Shared width-derived truncation limit */
	getMaxDisplayNameLength: () => number;
	batchMode?: boolean;
}

function AirfoilListItem(props: AirfoilListItemProps) {
	// All derived values read signal accessors — fully reactive
	const airfoil = () => props.getAirfoil();
	const isSelected = () => props.getGlobalIndex() === props.getSelectedIndex();
	const isHighlighted = () => props.getLockedId() === airfoil()?.id;
	const isBatch = () => props.getBatchSelected();

	const bgColor = () => {
		if (isBatch()) return "#1a3322";
		if (isHighlighted() && isSelected()) return "#004477";
		if (isHighlighted()) return "#003366";
		if (isSelected()) return "#1a1a3e";
		return "#0a0a1a";
	};

	const fgColor = () => {
		if (isBatch()) return "#00ff88";
		if (isHighlighted()) return "#00ffff";
		if (isSelected()) return "#ffffff";
		return "#aaaaaa";
	};

	const textAttrs = () => {
		if (isSelected() || isHighlighted() || isBatch()) {
			return TextAttributes.BOLD;
		}
		return TextAttributes.NONE;
	};

	const indicator = () => {
		if (props.batchMode) {
			return isBatch() ? "[x]" : "[ ]";
		}
		if (isHighlighted()) return "◆";
		return isSelected() ? ">" : " ";
	};

	// Keep each row a single line: long UIUC names/descriptions (e.g. the AG2x
	// "Bubble Dancer DLG by Mark Drela | The AG2x airfoils are intended…") would
	// otherwise wrap past the fixed height={2} item and overlap the next row,
	// leaving stray characters in the gaps. The parent derives one shared limit
	// from its terminal dimensions so rows do not each subscribe to resize.
	const displayName = () => {
		const name = airfoil()?.name ?? "";
		const max = props.getMaxDisplayNameLength();
		return name.length > max ? `${name.slice(0, max - 1)}…` : name;
	};

	return (
		<Show when={airfoil()}>
			<box
				height={2}
				width="100%"
				paddingLeft={1}
				paddingRight={1}
				backgroundColor={bgColor()}
			>
				<box flexDirection="row" alignItems="center" width="100%">
					{/* Selection indicator / checkbox */}
					<text
						fg={isBatch() ? "#00ff88" : isSelected() ? "#00aaff" : "#333333"}
					>
						{indicator()}
					</text>

					{/* Airfoil name (truncated to one line — see displayName) */}
					<box paddingLeft={1} flexShrink={0}>
						<text fg={fgColor()} attributes={textAttrs()}>
							{displayName()}
						</text>
					</box>

					{/* Source badge */}
					<box paddingLeft={1} flexShrink={0}>
						<text fg="#666666">[{airfoil()?.source ?? ""}]</text>
					</box>
				</box>

				{/* Metadata line */}
				<Show when={airfoil()?.metadata}>
					<box paddingLeft={3} width="100%">
						<text fg="#555555">
							t/c=
							{((airfoil()?.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
							{(airfoil()?.metadata?.maxCamber ?? 0) > 0
								? ` camber=${((airfoil()?.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%`
								: " symmetric"}
						</text>
					</box>
				</Show>
			</box>
		</Show>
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
		/* database not initialized or query failed — return empty list for graceful degradation */
		return [];
	}
}
