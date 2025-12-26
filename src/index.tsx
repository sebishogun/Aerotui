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
import { initGraphics } from "./visualization/graphics-airfoil-renderer";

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

	// CRITICAL: Detect graphics protocol BEFORE OpenTUI takes control of stdin
	// This determines whether to use Kitty (Ghostty) or Sixel (other terminals)
	const protocol = await initGraphics();

	if (process.env.DEBUG) {
		console.log(`Graphics protocol: ${protocol}`);
	}

	// Set terminal background to AeroTUI's color
	// This will be restored on exit
	initTerminalBackgroundSync();

	// Render the app (OpenTUI takes control of stdin here)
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
