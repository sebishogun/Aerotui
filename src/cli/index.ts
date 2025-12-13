#!/usr/bin/env bun
/**
 * AeroTUI CLI Entry Point
 * 
 * Usage:
 *   aerotui           - Launch the TUI
 *   aerotui --mcp     - Start MCP server for AI integration
 *   aerotui analyze   - Command-line analysis tools
 */

import { parseArgs } from 'util';

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    mcp: {
      type: 'boolean',
      short: 'm',
      default: false,
    },
    help: {
      type: 'boolean',
      short: 'h',
      default: false,
    },
    version: {
      type: 'boolean',
      short: 'v',
      default: false,
    },
  },
  allowPositionals: true,
});

// Version
if (values.version) {
  console.log('AeroTUI v0.1.0');
  process.exit(0);
}

// Help
if (values.help) {
  console.log(`
AeroTUI - Terminal UI for Aerodynamic Analysis

Usage:
  aerotui              Launch the Terminal UI
  aerotui --mcp        Start MCP server for AI agent integration
  aerotui analyze      Run command-line analysis

Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  -m, --mcp            Run as MCP server (stdio transport)

Commands:
  analyze <airfoil>    Analyze an airfoil (e.g., "aerotui analyze NACA2412")
  polar <airfoil>      Generate polar data
  compare <a1> <a2>    Compare two airfoils

Environment Variables:
  AEROTUI_ENGINE       Default analysis engine (neuralfoil, xfoil, auto)
  AEROTUI_DEBUG        Enable debug output

Examples:
  aerotui
  aerotui --mcp
  aerotui analyze "NACA 2412" --alpha 5 --re 1e6
  aerotui polar "NACA 0012" --re 1e6

Documentation:
  https://github.com/sebishogun/aerotui
  
Powered by: NeuralFoil (~0.9ms) | XFOIL | OpenVSP
`);
  process.exit(0);
}

// MCP Server mode
if (values.mcp) {
  await import('../mcp/server');
  // Server will handle its own lifecycle
} else if (positionals[0] === 'analyze') {
  // CLI analysis mode
  const airfoil = positionals[1];
  if (!airfoil) {
    console.error('Error: Please specify an airfoil (e.g., "NACA 2412")');
    process.exit(1);
  }
  
  // Simple analysis for now
  const { createAirfoil } = await import('../core/airfoil');
  const { analyze } = await import('../core/polar');
  
  try {
    const airfoilObj = createAirfoil(airfoil);
    const result = await analyze(airfoilObj, { alpha: 5, Re: 1e6 });
    
    console.log(`
Analysis: ${airfoilObj.name}
━━━━━━━━━━━━━━━━━━━━━
α = 5°, Re = 1e6

CL = ${result.CL.toFixed(4)}
CD = ${result.CD.toFixed(5)}
CM = ${result.CM.toFixed(4)}
L/D = ${(result.CL / result.CD).toFixed(1)}

Source: ${result.source}
`);
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
} else {
  // Launch TUI directly (requires bun runtime for JSX)
  await import('../index');
}
