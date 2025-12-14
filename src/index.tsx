/**
 * AeroTUI - Terminal User Interface for Aerodynamic Analysis
 *
 * Entry point for the TUI application.
 *
 * Usage:
 *   bun run src/index.tsx
 *   bun run dev
 */

import { render } from "@opentui/solid";
import { App } from "./tui/App";
import { initTerminalBackgroundSync, cleanupTerminalBackground } from "./tui/terminalBackground";

// =============================================================================
// Startup Banner
// =============================================================================

const BANNER = `
╔═══════════════════════════════════════════════════════════╗
║                        AeroTUI                            ║
║         Terminal UI for Aerodynamic Analysis              ║
║                                                           ║
║  NeuralFoil (~0.9ms) | XFOIL | OpenVSP | MCP Server      ║
╚═══════════════════════════════════════════════════════════╝
`;

// =============================================================================
// Main Entry Point
// =============================================================================

async function main() {
	// Show banner in debug mode
	if (process.env.DEBUG) {
		console.log(BANNER);
	}

	// Set terminal background to AeroTUI's color
	// This will be restored on exit
	initTerminalBackgroundSync();

	// Render the app
	render(App);
}

// Handle unexpected exits - restore terminal background
process.on("exit", () => {
	cleanupTerminalBackground();
});

process.on("SIGINT", () => {
	cleanupTerminalBackground();
	process.exit(0);
});

process.on("SIGTERM", () => {
	cleanupTerminalBackground();
	process.exit(0);
});

// Run the application
main().catch((error) => {
	cleanupTerminalBackground();
	console.error("Failed to start AeroTUI:", error);
	process.exit(1);
});
