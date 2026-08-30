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
import { shutdownNeuralFoil } from "./analysis/neuralfoil/python-bridge";
import { loadConfig } from "./config/loader";
import { initializeTheme } from "./config/theme";
import { App } from "./tui/App";
import { TUI_RENDER_OPTIONS } from "./tui/renderer-options";
import { appShutdownCoordinator, wireTerminalSignals } from "./tui/shutdown";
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
// Graceful shutdown: SIGINT/SIGTERM/SIGHUP share ONE re-entrant coordinator
// with the in-app quit ('q'). While the App is mounted its coordinator owns the
// ordering (flush session → cleanup → renderer destroy → terminal restore) and
// the conventional exit status (130/143/129) — no raw process.exit(). A signal
// that arrives before the App mounts falls back to the minimal cleanup + exit
// code; main() then skips rendering entirely.
// =============================================================================

let signalled = false;

function requestSignalExit(code: number): void {
	if (signalled) return;
	signalled = true;
	const coordinator = appShutdownCoordinator();
	if (coordinator) {
		void coordinator.requestShutdown(code);
		return;
	}
	cleanupAll();
	process.exitCode = code;
}

wireTerminalSignals(process, requestSignalExit);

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

	// Set terminal background to AeroTUI's color
	// This will be restored on exit
	initTerminalBackgroundSync();

	// A signal during startup has already set the exit code and cleaned up —
	// do not open the TUI on top of it.
	if (signalled) return;

	// Render the app (OpenTUI takes control of stdin here). useMouse enables the
	// terminal's mouse reporting so the 3D views (CFD field, VSP model) can be
	// click-dragged to rotate — see createDragRotate. Cross-platform: any terminal
	// that reports mouse (kitty, Windows Terminal, WezTerm, xterm, tmux).
	// Render loop targets hundreds of fps (the diff render is ~0.2 ms and the
	// in-terminal image painters are separately debounced, so this only makes the
	// UI smoother — it does NOT busy-spin when idle: OpenTUI is event-driven and
	// only renders continuously while something requests it (animation/streaming).
	render(App, TUI_RENDER_OPTIONS);
}

/**
 * Clean up all XFOIL child processes and restore terminal state.
 * Called from the pre-App-mount signal fallback and the last-resort exit net.
 */
function cleanupAll(): void {
	closeXfoilGraphics();
	shutdownNeuralFoil();
	closePersistentSession().catch(() => {});
	shutdownXfoilPool().catch(() => {});
	cleanupTerminalBackground();
}

// Last-resort net for unexpected exits: restore the terminal background and
// kill XFOIL even when the coordinator's graceful path never ran.
process.on("exit", () => {
	cleanupAll();
});

// Run the application. A startup failure uses the SOFT exit path (exitCode,
// never a raw process.exit that would truncate the cleanup above) — the exit
// hook still runs when the loop drains.
main().catch((error) => {
	cleanupAll();
	console.error("Failed to start AeroTUI:", error);
	process.exitCode = 1;
});