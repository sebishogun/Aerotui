import type { CliRendererConfig } from "@opentui/core";

export const TUI_RENDER_OPTIONS = {
	useMouse: true,
	targetFps: 240,
	exitOnCtrlC: false,
	// SIGINT, SIGTERM and SIGHUP go through AeroTUI's async shutdown before
	// destroying the renderer. Keep OpenTUI's other default signal handlers.
	exitSignals: ["SIGQUIT", "SIGABRT", "SIGPIPE", "SIGBREAK", "SIGBUS"],
} satisfies CliRendererConfig;
