/**
 * MCP Tool Detail Component
 *
 * Shows detailed information about a selected MCP tool.
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show } from "solid-js";
import type { MCPToolDefinition } from "../../../mcp/tools-registry";
import { state } from "../../stores/appStore";

// =============================================================================
// Types
// =============================================================================

interface MCPToolDetailProps {
	tool: MCPToolDefinition | null;
	onClose?: () => void;
}

// =============================================================================
// Component
// =============================================================================

export function MCPToolDetail(props: MCPToolDetailProps) {
	useKeyboard((key) => {
		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		) return;

		if (key.name === "escape" || key.name === "q") {
			props.onClose?.();
		}
	});

	const getCategoryColor = (category: string) => {
		switch (category) {
			case "analysis":
				return "#00aaff";
			case "geometry":
				return "#00ff88";
			case "advanced":
				return "#ffaa00";
			case "batch":
				return "#ff88ff";
			default:
				return "#888888";
		}
	};

	const getTypeColor = (type: string) => {
		switch (type) {
			case "string":
				return "#88ff88";
			case "number":
				return "#88aaff";
			case "boolean":
				return "#ffaa88";
			case "array":
				return "#ff88ff";
			case "object":
				return "#88ffff";
			default:
				return "#888888";
		}
	};

	return (
		<Show when={props.tool} fallback={
			<box padding={2}>
				<text fg="#555555">No tool selected</text>
			</box>
		}>
			{(tool: () => MCPToolDefinition) => (
				<box
					flexDirection="column"
					border
					borderColor="#00aaff"
					padding={1}
					position="absolute"
					top={2}
					left={5}
					right={5}
					bottom={2}
					zIndex={100}
					backgroundColor="#1a1a1a"
				>
					{/* Header */}
					<box>
						<text fg="#00aaff" attributes={TextAttributes.BOLD}>
							{tool().displayName}
						</text>
						<text fg="#555555"> ({tool().name})</text>
					</box>
					<box>
						<text fg={getCategoryColor(tool().category)}>
							[{tool().category}]
						</text>
					</box>
					<box height={1} />

					{/* Description */}
					<text fg="#cccccc">{tool().description}</text>
					<box height={1} />

					{/* Parameters */}
					<text fg="#888888" attributes={TextAttributes.BOLD}>
						Parameters:
					</text>
					<box height={1} />

					<For each={tool().parameters}>
						{(param) => (
							<box flexDirection="column" marginBottom={1}>
								<box>
									<text fg={param.required ? "#ffffff" : "#888888"}>
										{param.required ? "*" : " "}
									</text>
									<text fg="#ffffff" attributes={TextAttributes.BOLD}>
										{param.name}
									</text>
									<text fg={getTypeColor(param.type)}>
										: {param.type}
									</text>
									<Show when={param.default !== undefined}>
										<text fg="#555555">
											{" "}= {JSON.stringify(param.default)}
										</text>
									</Show>
								</box>
								<box paddingLeft={3}>
									<text fg="#888888">{param.description}</text>
								</box>
								<Show when={param.enum}>
									<box paddingLeft={3}>
										<text fg="#555555">
											Options: {param.enum?.join(", ")}
										</text>
									</box>
								</Show>
							</box>
						)}
					</For>

					<box height={1} />

					{/* Returns */}
					<text fg="#888888" attributes={TextAttributes.BOLD}>
						Returns:
					</text>
					<text fg="#00ff88">{tool().returns}</text>

					<box flexGrow={1} />

					{/* Footer */}
					<text fg="#555555">───────────────────────────────────</text>
					<box paddingTop={1}>
						<text fg="#555555">[Esc/q] Close</text>
					</box>
				</box>
			)}
		</Show>
	);
}

export default MCPToolDetail;
