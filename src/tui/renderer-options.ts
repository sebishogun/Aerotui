import type { CliRendererConfig } from "@opentui/core";

export const TUI_RENDER_OPTIONS = {
	useMouse: true,
	targetFps: 240,
	exitOnCtrlC: false,
} satisfies CliRendererConfig;
