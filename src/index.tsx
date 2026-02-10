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
import { closePersistentSession } from "./analysis/xfoil/persistent-wrapper";
import { shutdownXfoilPool } from "./analysis/xfoil/pool";
import { loadConfig } from "./config/loader";
import { initializeTheme } from "./config/theme";
import { setupSystemWideMCP } from "./integrations/ai-cli/context";
import { App } from "./tui/App";
import { cleanupTerminalBackground, initTerminalBackgroundSync } from "./tui/terminalBackground";
import { closeXfoilGraphics } from "./visualization/xfoil-graphics";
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

	// Load user configuration from TOML file
	const config = loadConfig();

	if (process.env.DEBUG) {
		console.log("Config loaded:", config.theme?.name ?? "default");
	}

	// Initialize theme with auto-detection (before any TTY operations)
	// This detects if terminal has light/dark background
	// Map "custom" to "auto" since custom themes use auto-detect for base mode
	const themeMode = config.theme?.name === "custom" ? "auto" : (config.theme?.name ?? "auto");
	const theme = await initializeTheme(themeMode);

	if (process.env.DEBUG) {
		console.log(`Theme mode: ${theme.mode}`);
	}

	// CRITICAL: Detect graphics protocol BEFORE OpenTUI takes control of stdin
	// This determines whether to use Kitty (Ghostty) or Sixel (other terminals)
	const protocol = await initGraphics();

	if (process.env.DEBUG) {
		console.log(`Graphics protocol: ${protocol}`);
	}

	// Set up MCP servers system-wide for AI agents
	// This makes AeroTUI tools available to OpenCode, Claude Code, etc.
	try {
		const mcpResult = await setupSystemWideMCP();
		if (process.env.DEBUG) {
			console.log(`MCP config written to ${mcpResult.locations.length} locations`);
			if (mcpResult.errors.length > 0) {
				console.log("MCP setup warnings:", mcpResult.errors);
			}
		}
	} catch (err) {
		if (process.env.DEBUG) {
			console.error("MCP setup failed:", err);
		}
	}

	// Set terminal background to AeroTUI's color
	// This will be restored on exit
	initTerminalBackgroundSync();

	// Render the app (OpenTUI takes control of stdin here)
	render(App);
}

/**
 * Clean up all XFOIL child processes and restore terminal state.
 * Called from every exit path to prevent orphaned processes.
 */
function cleanupAll(): void {
	closeXfoilGraphics();
	closePersistentSession().catch(() => {});
	shutdownXfoilPool().catch(() => {});
	cleanupTerminalBackground();
}

// Handle unexpected exits - restore terminal background and kill XFOIL
process.on("exit", () => {
	cleanupAll();
});

process.on("SIGINT", () => {
	cleanupAll();
	process.exit(0);
});

process.on("SIGTERM", () => {
	cleanupAll();
	process.exit(0);
});

// Run the application
main().catch((error) => {
	cleanupAll();
	console.error("Failed to start AeroTUI:", error);
	process.exit(1);
});
