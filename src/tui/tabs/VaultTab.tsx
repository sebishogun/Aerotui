/**
 * Vault Tab - Polar storage and workspace management
 *
 * Features:
 * - Browse stored polars
 * - Compare polars
 * - View airfoil version history
 * - Workspace management
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
	Index,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onMount,
} from "solid-js";
import type { StoredPolar } from "../../core/workspace";
import {
	addPolarToComparison,
	deletePolarFromVault,
	getStoredPolars,
	getVaultState,
	initializeVault,
	openExport,
	refreshStoredPolars,
	selectAirfoil,
	setActiveTab,
	setCurrentPolar,
	setStatusMessage,
	isPanelEngaged,
	state,
	togglePolarPin,
} from "../stores/appStore";
import { isTutorialActive } from "../../tutorials/store";

// =============================================================================
// Types
// =============================================================================

type VaultView = "polars" | "airfoils" | "comparisons" | "settings";

// =============================================================================
// Polar Browser Panel (Left)
// =============================================================================

function PolarBrowserPanel(props: {
	polars: StoredPolar[];
	selectedIdx: number;
	onSelect: (idx: number) => void;
	view: VaultView;
	onViewChange: (view: VaultView) => void;
	onRefresh: () => void;
}) {
	// Virtualized list — mirrors AirfoilBrowser.tsx:85-258 so scroll
	// follows the cursor like in tab 1 / command palette.
	const [scrollOffset, setScrollOffset] = createSignal(0);
	const terminalDimensions = useTerminalDimensions();

	// Layout outer (6) + inner above scrollbox (padding+title+spacer+
	// selector+spacer+count+spacer+^reserve = 8) + below scrollbox
	// (v reserve+footer+padding = 3) = 17.
	const OVERHEAD_ROWS = 17;
	const ITEM_HEIGHT = 2;
	const visibleItemCount = createMemo(() => {
		const availableHeight = terminalDimensions().height - OVERHEAD_ROWS;
		return Math.max(3, Math.floor(availableHeight / ITEM_HEIGHT));
	});

	const visibleSlots = createMemo(() =>
		Array.from({ length: visibleItemCount() }, (_, i) => i),
	);

	createEffect(() => {
		const index = props.selectedIdx;
		const listLen = props.polars.length;
		const visible = visibleItemCount();
		const offset = scrollOffset();

		let newOffset = offset;
		if (index >= offset + visible) newOffset = index - visible + 1;
		if (index < offset) newOffset = index;
		const maxOffset = Math.max(0, listLen - visible);
		newOffset = Math.max(0, Math.min(newOffset, maxOffset));

		if (newOffset !== offset) setScrollOffset(newOffset);
	});

	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.pointEditorOpen ||
			state.pparOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen || state.learnOpen ||
			state.exportOpen
		)
			return;

		// Navigate the list when the browser is FOCUSED (free-nav) — same as the
		// Airfoils browser. Requiring Enter-to-engage here was the inconsistency
		// that made vault j/k feel broken.
		if (state.focusedPanel !== "browser" || state.activeTab !== "vault") return;

		switch (key.name) {
			case "j":
			case "down":
				if (props.polars.length > 0) {
					props.onSelect(
						Math.min(props.selectedIdx + 1, props.polars.length - 1),
					);
				}
				break;
			case "k":
			case "up":
				props.onSelect(Math.max(props.selectedIdx - 1, 0));
				break;
			// Use p/f/c instead of 1/2/3 to avoid conflict with global tab switching
			case "p":
				props.onViewChange("polars");
				break;
			case "f":
				props.onViewChange("airfoils");
				break;
			case "m": // 'm' for "compare"
				props.onViewChange("comparisons");
				break;
			case "r":
				props.onRefresh();
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column" height="100%">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Vault
			</text>
			<box height={1} />

			{/* View selector */}
			<box flexDirection="row" gap={1}>
				<text fg={props.view === "polars" ? "#00ff88" : "#666666"}>
					[p]Polars
				</text>
				<text fg={props.view === "airfoils" ? "#00ff88" : "#666666"}>
					[f]Foils
				</text>
				<text fg={props.view === "comparisons" ? "#00ff88" : "#666666"}>
					[m]Cmp
				</text>
			</box>
			<box height={1} />

			<Show when={props.view === "polars"}>
				<Show
					when={props.polars.length > 0}
					fallback={
						<box flexDirection="column">
							<text fg="#666666">No polars stored</text>
							<box height={1} />
							<text fg="#555555">Generate a polar in</text>
							<text fg="#555555">the Analysis tab.</text>
							<text fg="#555555">Polars are auto-saved.</text>
							<box height={1} />
							<text fg="#555555">[r] Refresh</text>
						</box>
					}
				>
					<text fg="#888888">{props.polars.length} polars</text>
					<box height={1} />

					<Show when={scrollOffset() > 0}>
						<box height={1} justifyContent="center">
							<text fg="#555555">^ {scrollOffset()} more</text>
						</box>
					</Show>

					<scrollbox flexGrow={1} scrollbarOptions={{ visible: true }}>
						<box flexDirection="column">
							<Index each={visibleSlots()}>
								{(_slot, slotIndex) => {
									const polar = () => props.polars[scrollOffset() + slotIndex];
									const globalIdx = () => scrollOffset() + slotIndex;
									const isSelected = () => globalIdx() === props.selectedIdx;
									return (
										<Show when={polar()}>
											<box flexDirection="column">
												<text
													fg={isSelected() ? "#ffffff" : "#888888"}
													attributes={isSelected() ? TextAttributes.BOLD : 0}
												>
													{isSelected() ? ">" : " "} {polar()!.polar.airfoil.name}
												</text>
												<text fg={isSelected() ? "#00ff88" : "#555555"}>
													{"  "}Re={polar()!.polar.Re.toExponential(0)}{" "}
													{polar()!.pinned ? "★" : ""}
												</text>
											</box>
										</Show>
									);
								}}
							</Index>
						</box>
					</scrollbox>

					<Show
						when={
							scrollOffset() + visibleItemCount() < props.polars.length
						}
					>
						<box height={1} justifyContent="center">
							<text fg="#555555">
								v {props.polars.length - scrollOffset() - visibleItemCount()}{" "}
								more
							</text>
						</box>
					</Show>
				</Show>
			</Show>

			<Show when={props.view === "airfoils"}>
				<text fg="#666666">Airfoil Versions</text>
				<box height={1} />
				<text fg="#555555">Track design iterations with git.</text>
				<text fg="#555555">Switch to Git tab (5) to manage versions.</text>
			</Show>

			<Show when={props.view === "comparisons"}>
				<text fg="#666666">Polar Comparisons</text>
				<box height={1} />
				<text fg="#555555">Export polars to CSV for comparison:</text>
				<text fg="#555555">Press 'e' in Analysis tab or use exports/</text>
			</Show>

			{/* Spacer only when no scrollbox is taking remaining space.
			    With polars present, scrollbox flexGrow={1} fills the
			    column on its own — adding another flexGrow here would
			    halve the visible list height. */}
			<Show when={props.view !== "polars" || props.polars.length === 0}>
				<box flexGrow={1} />
			</Show>
			<text fg="#555555">j/k navigate [r] refresh</text>
		</box>
	);
}

// =============================================================================
// Polar Detail Panel (Main)
// =============================================================================

function PolarDetailPanel(props: { polar: StoredPolar | null }) {
	const characteristics = () => props.polar?.characteristics;

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Polar Details
			</text>
			<box height={1} />

			<Show
				when={props.polar}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">Select a polar to view details</text>
						<box height={2} />
						<text fg="#888888">The Vault stores your polars</text>
						<text fg="#888888">for later comparison and</text>
						<text fg="#888888">analysis.</text>
						<box height={2} />
						<text fg="#666666">Features:</text>
						<text fg="#555555">- Auto-save polars on generation</text>
						<text fg="#555555">- Compare multiple polars</text>
						<text fg="#555555">- Track airfoil versions</text>
						<text fg="#555555">- Export in various formats</text>
						<box height={2} />
						<text fg="#888888">Polars are saved to:</text>
						<text fg="#666666">{getVaultState().workspacePath}/polars/</text>
					</box>
				}
			>
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>
					{props.polar?.polar.airfoil.name}
				</text>
				<box height={1} />

				{/* Conditions */}
				<text fg="#888888">
					Re = {props.polar?.polar.Re.toExponential(2)} | M ={" "}
					{props.polar?.polar.Mach} | Ncrit = {props.polar?.polar.Ncrit}
				</text>
				<text fg="#888888">Source: {props.polar?.polar.source}</text>
				<text fg="#888888">Points: {props.polar?.polar.points.length}</text>
				<box height={1} />

				{/* Characteristics */}
				<Show when={characteristics()}>
					<text fg="#666666">───────────────────</text>
					<text fg="#00ff88">
						CL_max: {characteristics()?.CL_max.toFixed(3)}
					</text>
					<text fg="#888888">
						{"  "}at α = {characteristics()?.alpha_CLmax.toFixed(1)}°
					</text>
					<box height={1} />
					<text fg="#00ff88">
						L/D_max: {characteristics()?.LD_max.toFixed(1)}
					</text>
					<text fg="#888888">
						{"  "}at α = {characteristics()?.alpha_LDmax.toFixed(1)}°
					</text>
					<box height={1} />
					<text fg="#ffffff">
						CD_min: {characteristics()?.CD_min.toFixed(5)}
					</text>
					<text fg="#ffffff">
						α_0: {characteristics()?.alpha_0.toFixed(2)}°
					</text>
					<text fg="#ffffff">
						CL_α: {((characteristics()?.CL_alpha ?? 0) * 57.3).toFixed(2)}/rad
					</text>
				</Show>

				{/* Notes */}
				<Show when={props.polar?.notes}>
					<box height={1} />
					<text fg="#666666">Notes:</text>
					<text fg="#888888">{props.polar?.notes}</text>
				</Show>

				{/* Tags */}
				<Show when={props.polar?.tags && props.polar.tags.length > 0}>
					<box height={1} />
					<text fg="#666666">Tags: {props.polar?.tags.join(", ")}</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Actions Panel (Right)
// =============================================================================

function VaultActionsPanel(props: {
	polar: StoredPolar | null;
	onLoad: () => void;
	onExport: () => void;
	onDelete: () => void;
	onCompare: () => void;
	onTogglePin: () => void;
}) {
	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.pointEditorOpen ||
			state.pparOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen || state.learnOpen ||
			state.exportOpen
		)
			return;

		if (!isPanelEngaged("results") || state.activeTab !== "vault") return;

		switch (key.name) {
			case "return":
				if (props.polar) props.onLoad();
				break;
			case "e":
				if (props.polar) props.onExport();
				break;
			case "d":
				if (props.polar) props.onDelete();
				break;
			case "c":
				props.onCompare();
				break;
			case "p":
				if (props.polar) props.onTogglePin();
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Actions
			</text>
			<box height={1} />

			<Show
				when={props.polar}
				fallback={
					<box flexDirection="column">
						<text fg="#666666">No polar selected</text>
						<box height={2} />
						<text fg="#555555">Select a polar from</text>
						<text fg="#555555">the list to view</text>
						<text fg="#555555">available actions.</text>
					</box>
				}
			>
				<text fg="#00ff88">[Enter] Load to analysis</text>
				<text fg="#666666">[e] Export polar</text>
				<text fg="#666666">[c] Add to comparison</text>
				<text fg="#666666">
					[p] Toggle pin {props.polar?.pinned ? "(★)" : ""}
				</text>
				<text fg="#ff6666">[d] Delete</text>

				<box flexGrow={1} />

				<text fg="#555555">───────────────</text>
				<text fg="#888888">
					Created: {props.polar?.createdAt.toLocaleDateString()}
				</text>
				<text fg="#666666">ID: {props.polar?.id.slice(0, 8)}...</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Vault Tab Export
// =============================================================================

export function VaultTab() {
	const [view, setView] = createSignal<VaultView>("polars");
	const [selectedIdx, setSelectedIdx] = createSignal(0);

	// Get polars from vault state (reactive)
	const polars = () => getStoredPolars();

	onMount(async () => {
		// Initialize vault on mount
		await initializeVault();
	});

	// Reset selection when polars change
	createEffect(() => {
		const list = polars();
		if (selectedIdx() >= list.length && list.length > 0) {
			setSelectedIdx(list.length - 1);
		}
	});

	const selectedPolar = createMemo(() => {
		const list = polars();
		if (list.length === 0) return null;
		return list[selectedIdx()] ?? null;
	});

	const handleRefresh = () => {
		refreshStoredPolars();
		setStatusMessage("Vault refreshed");
	};

	const handleLoad = () => {
		const polar = selectedPolar();
		if (polar) {
			setCurrentPolar(polar.polar);
			selectAirfoil(polar.polar.airfoil);
			setStatusMessage(`Loaded polar: ${polar.polar.airfoil.name}`);
			setActiveTab("analysis");
		}
	};

	const handleExport = () => {
		const polar = selectedPolar();
		if (polar) {
			// Set the current polar and airfoil in state so ExportOverlay can use them
			setCurrentPolar(polar.polar);
			selectAirfoil(polar.polar.airfoil);
			openExport();
		}
	};

	const handleDelete = async () => {
		const polar = selectedPolar();
		if (polar) {
			const deleted = await deletePolarFromVault(polar.id);
			if (deleted) {
				// Adjust selection if needed
				if (selectedIdx() > 0) {
					setSelectedIdx(selectedIdx() - 1);
				}
			}
		}
	};

	const handleCompare = () => {
		const polar = selectedPolar();
		if (polar) {
			// Add the vault polar to comparison
			const added = addPolarToComparison(polar.polar);
			if (added) {
				setStatusMessage(`Added ${polar.polar.airfoil.name} to comparison. Press 2 for Analysis tab.`);
			}
		}
	};

	const handleTogglePin = async () => {
		const polar = selectedPolar();
		if (polar) {
			await togglePolarPin(polar.id);
		}
	};

	return {
		browser: (
			<PolarBrowserPanel
				polars={polars()}
				selectedIdx={selectedIdx()}
				onSelect={setSelectedIdx}
				view={view()}
				onViewChange={setView}
				onRefresh={handleRefresh}
			/>
		),
		main: <PolarDetailPanel polar={selectedPolar()} />,
		results: (
			<VaultActionsPanel
				polar={selectedPolar()}
				onLoad={handleLoad}
				onExport={handleExport}
				onDelete={handleDelete}
				onCompare={handleCompare}
				onTogglePin={handleTogglePin}
			/>
		),
	};
}
