/**
 * MCP Tools List Component
 *
 * Displays available MCP tools organized by category.
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createSignal, createMemo } from "solid-js";
import {
	type MCPToolDefinition,
	type MCPToolCategory,
	MCP_TOOLS,
	getToolsByCategory,
	getCategoriesWithCounts,
	getShortDescription,
} from "../../../mcp/tools-registry";
import { state } from "../../stores/appStore";

// =============================================================================
// Types
// =============================================================================

interface MCPToolsListProps {
	onSelectTool?: (tool: MCPToolDefinition) => void;
	collapsed?: boolean;
}

// =============================================================================
// Component
// =============================================================================

export function MCPToolsList(props: MCPToolsListProps) {
	const [selectedCategory, setSelectedCategory] = createSignal<MCPToolCategory>("analysis");
	const [selectedToolIdx, setSelectedToolIdx] = createSignal(0);
	const [categoryFocused, setCategoryFocused] = createSignal(true);

	const categories = getCategoriesWithCounts();

	const currentTools = createMemo(() => {
		return getToolsByCategory(selectedCategory());
	});

	const categoryIcon = (category: MCPToolCategory) => {
		switch (category) {
			case "analysis":
				return ">";
			case "geometry":
				return "+";
			case "advanced":
				return "*";
			case "batch":
				return "#";
		}
	};

	useKeyboard((key) => {
		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		) return;
		if (state.activeTab !== "chat") return;
		if (state.focusedPanel !== "results") return;

		// Tab to switch between category and tool list
		if (key.name === "tab") {
			setCategoryFocused(!categoryFocused());
			return;
		}

		if (categoryFocused()) {
			// Category navigation
			const currentIdx = categories.findIndex((c) => c.category === selectedCategory());

			switch (key.name) {
				case "j":
				case "down":
					const nextIdx = Math.min(currentIdx + 1, categories.length - 1);
					setSelectedCategory(categories[nextIdx].category);
					setSelectedToolIdx(0);
					break;
				case "k":
				case "up":
					const prevIdx = Math.max(currentIdx - 1, 0);
					setSelectedCategory(categories[prevIdx].category);
					setSelectedToolIdx(0);
					break;
				case "l":
				case "right":
				case "return":
					setCategoryFocused(false);
					break;
			}
		} else {
			// Tool navigation
			switch (key.name) {
				case "j":
				case "down":
					setSelectedToolIdx(Math.min(selectedToolIdx() + 1, currentTools().length - 1));
					break;
				case "k":
				case "up":
					setSelectedToolIdx(Math.max(selectedToolIdx() - 1, 0));
					break;
				case "h":
				case "left":
					setCategoryFocused(true);
					break;
				case "return":
					const tool = currentTools()[selectedToolIdx()];
					if (tool) {
						props.onSelectTool?.(tool);
					}
					break;
			}
		}
	});

	return (
		<box flexDirection="column" padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				MCP Tools
			</text>
			<box height={1} />

			{/* Categories */}
			<For each={categories}>
				{(cat, idx) => {
					const isSelected = () => cat.category === selectedCategory();
					return (
						<box>
							<text
								fg={isSelected() ? "#00ff88" : "#888888"}
								attributes={isSelected() && categoryFocused() ? TextAttributes.BOLD : 0}
							>
								{categoryFocused() && isSelected() ? ">" : " "}
								{categoryIcon(cat.category)} {cat.displayName} ({cat.count})
							</text>
						</box>
					);
				}}
			</For>

			<box height={1} />
			<text fg="#555555">───────────</text>
			<box height={1} />

			{/* Tools in selected category */}
			<Show when={!props.collapsed}>
				<For each={currentTools()}>
					{(tool, idx) => {
						const isSelected = () => idx() === selectedToolIdx() && !categoryFocused();
						return (
							<box>
								<text
									fg={isSelected() ? "#00aaff" : "#666666"}
									attributes={isSelected() ? TextAttributes.BOLD : 0}
								>
									{isSelected() ? ">" : " "} {tool.displayName}
								</text>
							</box>
						);
					}}
				</For>
			</Show>

			<box flexGrow={1} />

			<text fg="#555555">[Tab] Switch</text>
			<text fg="#555555">[Enter] Details</text>
		</box>
	);
}

export default MCPToolsList;
