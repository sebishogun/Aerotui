/**
 * AeroTUI - Terminal User Interface for Aerodynamic Analysis
 * 
 * Entry point for the TUI application.
 * 
 * Usage:
 *   bun run src/index.tsx
 *   bun run dev
 */

import { render } from '@opentui/solid';
import { App } from './tui/App';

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
  
  // Render the app
  render(App);
}

// Run the application
main().catch((error) => {
  console.error('Failed to start AeroTUI:', error);
  process.exit(1);
});
