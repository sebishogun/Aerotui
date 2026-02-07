/**
 * MCP Tool Call Bubble Component
 *
 * Displays a tool call within the chat interface.
 */

import { TextAttributes } from "@opentui/core";
import { Show, createMemo } from "solid-js";
import { getToolByName, type MCPToolDefinition } from "../../../mcp/tools-registry";

// =============================================================================
// Types
// =============================================================================

export type ToolCallStatus = "pending" | "running" | "completed" | "error";

export interface MCPToolCall {
	id: string;
	toolName: string;
	parameters: Record<string, unknown>;
	status: ToolCallStatus;
	result?: {
		content: string;
		isError: boolean;
	};
	duration?: number;
}

interface MCPToolCallBubbleProps {
	toolCall: MCPToolCall;
	expanded?: boolean;
	onExpand?: () => void;
}

// =============================================================================
// Component
// =============================================================================

export function MCPToolCallBubble(props: MCPToolCallBubbleProps) {
	const tool = createMemo(() => getToolByName(props.toolCall.toolName));

	const statusIcon = () => {
		switch (props.toolCall.status) {
			case "pending":
				return "...";
			case "running":
				return "*";
			case "completed":
				return "+";
			case "error":
				return "x";
		}
	};

	const statusColor = () => {
		switch (props.toolCall.status) {
			case "pending":
				return "#888888";
			case "running":
				return "#ffaa00";
			case "completed":
				return "#00ff88";
			case "error":
				return "#ff4444";
		}
	};

	const formatParameters = () => {
		const params = props.toolCall.parameters;
		const entries = Object.entries(params);

		if (entries.length === 0) return "";

		// Show up to 3 parameters in compact form
		const shown = entries.slice(0, 3).map(([key, value]) => {
			const valueStr = typeof value === "string"
				? `"${value.length > 20 ? value.substring(0, 17) + "..." : value}"`
				: JSON.stringify(value);
			return `${key}: ${valueStr}`;
		});

		const remaining = entries.length - 3;
		if (remaining > 0) {
			shown.push(`+${remaining} more`);
		}

		return shown.join(", ");
	};

	const formatResult = () => {
		if (!props.toolCall.result) return null;

		const content = props.toolCall.result.content;
		if (content.length > 100 && !props.expanded) {
			return content.substring(0, 97) + "...";
		}
		return content;
	};

	return (
		<box
			flexDirection="column"
			border
			borderColor={statusColor()}
			marginBottom={1}
			padding={1}
		>
			{/* Header */}
			<box>
				<text fg={statusColor()} attributes={TextAttributes.BOLD}>
					[{statusIcon()}]
				</text>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					{" "}{tool()?.displayName || props.toolCall.toolName}
				</text>
				<Show when={props.toolCall.duration}>
					<text fg="#555555">
						{" "}({(props.toolCall.duration! / 1000).toFixed(1)}s)
					</text>
				</Show>
			</box>

			{/* Parameters (compact view) */}
			<Show when={Object.keys(props.toolCall.parameters).length > 0}>
				<box paddingLeft={4}>
					<text fg="#888888">{formatParameters()}</text>
				</box>
			</Show>

			{/* Result preview */}
			<Show when={props.toolCall.status === "completed" && props.toolCall.result}>
				<box paddingLeft={4} marginTop={1}>
					<text fg={props.toolCall.result?.isError ? "#ff4444" : "#00ff88"}>
						{formatResult()}
					</text>
				</box>
			</Show>

			{/* Error message */}
			<Show when={props.toolCall.status === "error" && props.toolCall.result}>
				<box paddingLeft={4} marginTop={1}>
					<text fg="#ff4444">
						Error: {props.toolCall.result?.content}
					</text>
				</box>
			</Show>

			{/* Running indicator */}
			<Show when={props.toolCall.status === "running"}>
				<box paddingLeft={4}>
					<text fg="#ffaa00">Running...</text>
				</box>
			</Show>

			{/* Expand hint */}
			<Show when={
				props.toolCall.status === "completed" &&
				props.toolCall.result &&
				props.toolCall.result.content.length > 100
			}>
				<box paddingLeft={4}>
					<text fg="#555555">
						{props.expanded ? "[Enter] Collapse" : "[Enter] Expand"}
					</text>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Compact Version for Inline Display
// =============================================================================

interface MCPToolCallInlineProps {
	toolCall: MCPToolCall;
}

export function MCPToolCallInline(props: MCPToolCallInlineProps) {
	const statusIcon = () => {
		switch (props.toolCall.status) {
			case "pending":
				return "...";
			case "running":
				return "*";
			case "completed":
				return "+";
			case "error":
				return "x";
		}
	};

	const statusColor = () => {
		switch (props.toolCall.status) {
			case "pending":
				return "#888888";
			case "running":
				return "#ffaa00";
			case "completed":
				return "#00ff88";
			case "error":
				return "#ff4444";
		}
	};

	return (
		<box>
			<text fg={statusColor()}>[{statusIcon()}]</text>
			<text fg="#00aaff"> {props.toolCall.toolName}</text>
			<Show when={props.toolCall.status === "completed" && !props.toolCall.result?.isError}>
				<text fg="#00ff88"> Done</text>
			</Show>
			<Show when={props.toolCall.result?.isError}>
				<text fg="#ff4444"> Failed</text>
			</Show>
		</box>
	);
}

export default MCPToolCallBubble;
