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
	const debugMode = process.env.AEROTUI_DEBUG || process.env.DEBUG;

	// Show banner in debug mode
	if (debugMode) {
		console.log(BANNER);
	}

	// Load user configuration from TOML file
	const config = loadConfig();

	if (debugMode) {
		console.log("Config loaded:", config.theme?.name ?? "default");
	}

	// Initialize theme with auto-detection (before any TTY operations)
	// This detects if terminal has light/dark background
	// Map "custom" to "auto" since custom themes use auto-detect for base mode, then
	// overlay the config's [theme.palette] (previously parsed but never applied).
	const themeMode = config.theme?.name === "custom" ? "auto" : (config.theme?.name ?? "auto");
	const theme = await initializeTheme(themeMode, config.theme?.palette);

	if (debugMode) {
		console.log(`Theme mode: ${theme.mode}`);
	}

	// CRITICAL: Detect graphics protocol BEFORE OpenTUI takes control of stdin
	// This determines whether to use Kitty (Ghostty) or Sixel (other terminals)
	const protocol = await initGraphics();

	if (debugMode) {
		console.log(`Graphics protocol: ${protocol}`);
	}

	// Set up MCP servers system-wide for AI agents
	// This makes AeroTUI tools available to OpenCode, Claude Code, etc.
	try {
		const mcpResult = await setupSystemWideMCP();
		if (debugMode) {
			console.log(`MCP config written to ${mcpResult.locations.length} locations`);
			if (mcpResult.errors.length > 0) {
				console.log("MCP setup warnings:", mcpResult.errors);
			}
		}
	} catch (err) {
		// Log actual errors regardless of debug mode
		console.error("MCP setup failed:", err);
	}

	// Set terminal background to AeroTUI's color
	// This will be restored on exit
	initTerminalBackgroundSync();

	// Render the app (OpenTUI takes control of stdin here). useMouse enables the
	// terminal's mouse reporting so the 3D views (CFD field, VSP model) can be
	// click-dragged to rotate — see createDragRotate. Cross-platform: any terminal
	// that reports mouse (kitty, Windows Terminal, WezTerm, xterm, tmux).
	// Render loop targets hundreds of fps (the diff render is ~0.2 ms and the
	// in-terminal image painters are separately debounced, so this only makes the
	// UI smoother — it does NOT busy-spin when idle: OpenTUI is event-driven and
	// only renders continuously while something requests it (animation/streaming).
	render(App, { useMouse: true, targetFps: 240 });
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
