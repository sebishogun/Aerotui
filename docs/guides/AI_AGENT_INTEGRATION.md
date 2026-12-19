# AeroTUI AI Agent Integration Guide

This document covers how to use AeroTUI's MCP (Model Context Protocol) server with AI agents for automated airfoil analysis and OpenVSP 3D modeling.

---

## Table of Contents

1. [Overview](#overview)
2. [Running the MCP Server](#running-the-mcp-server)
3. [Integration Methods](#integration-methods)
   - [OpenCode CLI](#opencode-cli)
   - [Claude Code](#claude-code)
   - [Direct MCP Connection](#direct-mcp-connection)
4. [Available Tools](#available-tools)
5. [Lazy Router Mode](#lazy-router-mode)
6. [Model Compatibility](#model-compatibility)
7. [Example Workflows](#example-workflows)
8. [Troubleshooting](#troubleshooting)

---

## Overview

AeroTUI exposes 63 aerodynamic analysis and OpenVSP modeling tools via MCP. AI agents can:

- Analyze airfoils (lift, drag, pressure distributions)
- Generate polars across angle-of-attack ranges
- Create 3D aircraft models in OpenVSP
- Save/load designs and open the OpenVSP GUI

### Architecture

```
┌─────────────────┐     MCP/stdio      ┌─────────────────┐
│   AI Agent      │ ◄─────────────────► │  AeroTUI MCP    │
│  (Claude/Grok)  │                     │     Server      │
└─────────────────┘                     └────────┬────────┘
                                                 │
                    ┌────────────────────────────┼────────────────────────────┐
                    │                            │                            │
                    ▼                            ▼                            ▼
            ┌───────────────┐          ┌─────────────────┐          ┌─────────────────┐
            │  NeuralFoil   │          │     XFOIL       │          │    OpenVSP      │
            │  (ML engine)  │          │  (Panel method) │          │  (3D modeling)  │
            └───────────────┘          └─────────────────┘          └─────────────────┘
```

---

## Running the MCP Server

### Standalone (from source)

```bash
# Standard mode (63 tools exposed)
bun run src/mcp/server.ts

# Lazy router mode (3 meta-tools, recommended for local models)
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts
```

### From the installed binary

```bash
# Launch headless MCP server mode
aerotui --mcp
```

Starting AeroTUI or launching a Chat agent does not rewrite client
configuration. To register the server, open command mode in the TUI and run
`:mcp-setup`. Existing settings and unrelated servers are merged, prior files
receive `.aerotui.bak` backups, and malformed JSON is left unchanged. Restart
the AI client afterward. Manual setup remains available below.

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `AEROTUI_MCP_LAZY` | Enable lazy router mode (3 meta-tools) | `false` |
| `AEROTUI_VAULT` | Polar storage workspace directory | `~/.aerotui/workspace` |
| `LD_LIBRARY_PATH` | Include `~/.local/lib` for OpenVSP | - |

---

## Integration Methods

### OpenCode CLI

[OpenCode](https://opencode.ai) is an AI coding assistant that supports MCP servers.

#### Configuration

Add to `~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "aerotui": {
      "type": "local",
      "command": ["aerotui", "--mcp"],
      "environment": {
        "AEROTUI_VAULT": "/home/user/.aerotui/workspace",
        "LD_LIBRARY_PATH": "/home/user/.local/lib",
        "AEROTUI_MCP_LAZY": "true"
      }
    }
  }
}
```

Or when running from a development source checkout:

```json
{
  "mcp": {
    "aerotui": {
      "type": "local",
      "command": ["bun", "run", "/path/to/aerotui/src/mcp/server.ts"],
      "environment": {
        "AEROTUI_VAULT": "/home/user/.aerotui/workspace",
        "LD_LIBRARY_PATH": "/home/user/.local/lib",
        "AEROTUI_MCP_LAZY": "true"
      }
    }
  }
}
```

#### Usage

```bash
# Interactive mode
opencode

# Single command mode
opencode run -m opencode/grok-code "Use aerotui tools to analyze NACA 2412 at 5 degrees"

# Complex task
opencode run -m opencode/grok-code "Use AeroTUI MCP tools to:
1. Create an OpenVSP model called 'Test Wing'
2. Add a wing with span=10m, rootChord=2m
3. Save to ~/test-wing.vsp3
4. Open the OpenVSP GUI"
```

### Claude Code

Claude Code has direct access to MCP tools when configured via `:mcp-setup` or in `~/.claude/mcp.json`.

#### Usage

Claude Code namespaces each MCP server's tools by server name, so it exposes the `aerotui` server's tools with the `aerotui_` prefix in both standard and lazy modes:

```
aerotui_browse_tools      - List available tool categories
aerotui_get_tool_schema   - Get parameters for a specific tool
aerotui_execute_tool      - Execute any AeroTUI tool
```

Lazy mode (`AEROTUI_MCP_LAZY=true`) narrows the registered tools to the three meta-tools above — it does not change how tools are named.

### In-App Chat Integration (Tab 7)

Inside the AeroTUI terminal interface, the **Chat** tab (`[7]`) provides an integrated AI assistant powered by configured AI providers (Anthropic Claude, OpenAI, Google Gemini, Ollama, llama.cpp, LM Studio, vLLM, AeroTUI Cloud); OpenCode and Claude Code are separate CLI agents, not Chat providers:

- **Model selection**: While the Chat provider/sidebar browser is engaged, press `m` to open the Model Palette for the selected agent (`[m] model palette · [r] refresh · [Tab] LLM/agents sections`).
- **Inline artifacts**: 3D OpenVSP model renders (before/after pairs) and git diffs are captured and rendered inline on assistant messages.
- **Vim composer**: Press `Alt+V` or click the `VIM` badge to toggle modal Vim editing in the prompt input.
- **Request control**: Cancel in-flight turns cleanly with `Esc`, `Ctrl+c`, or the `Stop` button without UI freeze.

### Direct MCP Connection

For custom integrations, connect via stdio:

```bash
# The server communicates via JSON-RPC over stdin/stdout
echo '{"jsonrpc":"2.0","method":"tools/list","id":1}' | aerotui --mcp
```

---

## Available Tools

AeroTUI registers **63 tools** across 6 canonical categories. See the full parameter reference in [`docs/api/mcp-server.md`](../api/mcp-server.md).

| Category | Tools Count | Description |
|----------|-------------|-------------|
| **Analysis** | 15 | 2D single-point and polar analysis (NeuralFoil, XFOIL), mission-constrained airfoil screening (`screen_airfoils`), 3D finite-wing Prandtl Lifting-Line + ISA loads (`analyze_wing_llt`), Breguet mission performance (`analyze_mission_performance`), longitudinal stability & trim (`analyze_longitudinal_stability`), stall detection, Cp/BL data, hinge moments, and OpenFOAM steady-RANS CFD (`cfd_run`, `cfd_list_presets`, `cfd_verify`). |
| **Geometry** | 6 | NACA generation, coordinates export, UIUC catalog search, inviscid panel analysis, MDES/QDES inverse design, and geometry modification (thickness/camber scaling, flap deflection, smoothing, blending). |
| **Advanced** | 11 | GA airfoil optimization, Figure Studio 4-plot figure export, git-backed design snapshot management (`design_save_snapshot`, `design_restore_snapshot`, `design_compare_snapshots`), backend diagnostics (`env_doctor`, `neuralfoil_status`), resolved config, and Learn course modules. |
| **Batch** | 3 | Multi-Re sweeps (`batch_analyze`), geometry perturbation sensitivity studies (`sensitivity_analysis`), and Mach sweeps (`mach_sweep`). |
| **Vault** | 5 | Polar data lifecycle: store, list, retrieve, delete, and export (CSV, JSON, XFOIL). |
| **OpenVSP** | 23 | Parametric 3D aircraft/wing modeling, presets, VSPAERO aerodynamic solves, component inspection, surface airfoil extraction, CAD export, GUI launcher, and structural FEA (mesh, solve, aero-structural sizing). |

---

## Lazy Router Mode

For local/smaller models that struggle with many tools, enable lazy router mode:

```bash
AEROTUI_MCP_LAZY=true aerotui --mcp
```

This exposes only **3 meta-tools** instead of 63:

### Meta-Tools

#### 1. `browse_tools`
List available tool categories and tools.

```json
// List all categories
{"category": null}

// List tools in a category
{"category": "vsp"}
```

**Categories:** `analysis`, `geometry`, `advanced`, `batch`, `vault`, `vsp`

#### 2. `get_tool_schema`
Get full parameter schema for a specific tool.

```json
{"tool_name": "vsp_add_wing"}
```

#### 3. `execute_tool`
Execute any tool by name with arguments.


```json
{
  "tool_name": "vsp_create_model",
  "arguments": {"name": "My Aircraft"}
}
```

### Progressive Discovery Workflow

```
Agent: "I need to create an OpenVSP wing"

1. browse_tools() → Returns categories: [analysis, geometry, advanced, batch, vault, vsp]
2. browse_tools({category: "vsp"}) → Returns: [vsp_create_model, vsp_add_wing, ...]
3. get_tool_schema({tool_name: "vsp_add_wing"}) → Returns full parameter schema
4. execute_tool({tool_name: "vsp_add_wing", arguments: {span: 10, rootChord: 2}})
```

---

## Model Compatibility

### Tested Models

| Model | Tool Calling | Multi-Step | JSON Format | Recommendation |
|-------|-------------|------------|-------------|----------------|
| **Grok** | Excellent | Excellent | Clean | Best for complex tasks |
| **Claude** | Excellent | Excellent | Clean | Best for complex tasks |
| **GPT-4** | Good | Good | Clean | Works well |
| **Nemotron (local)** | Works | Poor | Mangled | Use lazy mode + simple prompts |
| **Llama 3 (local)** | Works | Fair | Sometimes mangled | Use lazy mode |

### Argument Normalization

The MCP server automatically normalizes malformed JSON from local models:

```javascript
// Local model sends:
{"name": {"TestWing": true}}
{"span": {"8": "8"}}
{"name": {"value": "Wing"}}

// Server normalizes to:
{"name": "TestWing"}
{"span": 8}
{"name": "Wing"}
```

Supported patterns:
- `{"key": {"key": "value"}}` → `{"key": "value"}`
- `{"key": {"value": "X"}}` → `{"key": "X"}`
- `{"key": {"X": true}}` → `{"key": "X"}`
- `{"key": {"8": "8"}}` → `{"key": 8}`

---

## Example Workflows

### 1. Airfoil Analysis (Simple)

**Prompt:**
```
Analyze NACA 2412 at 5 degrees angle of attack, Reynolds number 1 million
```

**Expected tool calls:**
```json
execute_tool({
  "tool_name": "analyze_airfoil",
  "arguments": {"airfoil": "NACA 2412", "alpha": 5, "Re": 1000000}
})
```

### 2. Polar Generation

**Prompt:**
```
Generate a polar for NACA 0012 from -5 to 15 degrees at Re=500000
```

**Expected tool calls:**
```json
execute_tool({
  "tool_name": "generate_polar",
  "arguments": {
    "airfoil": "NACA 0012",
    "Re": 500000,
    "alpha_start": -5,
    "alpha_end": 15,
    "alpha_step": 1
  }
})
```

### 3. OpenVSP Wing Design (Complex)

**Prompt:**
```
Use AeroTUI MCP tools to create a complete wing design:
1. Create a new OpenVSP model called 'Transport Wing'
2. Add a wing with: span=12m, root chord=2.0m, tip chord=1.0m, sweep=15 degrees
3. Save the model to ~/transport-wing.vsp3
4. Open the OpenVSP GUI to visualize
```

**Expected tool calls (in sequence):**
```json
// Step 1
execute_tool({
  "tool_name": "vsp_create_model",
  "arguments": {"name": "Transport Wing"}
})

// Step 2
execute_tool({
  "tool_name": "vsp_add_wing",
  "arguments": {"span": 12, "rootChord": 2.0, "tipChord": 1.0, "sweep": 15}
})

// Step 3
execute_tool({
  "tool_name": "vsp_save_model",
  "arguments": {"filepath": "~/transport-wing.vsp3"}
})

// Step 4
execute_tool({
  "tool_name": "vsp_open_gui",
  "arguments": {"filepath": "~/transport-wing.vsp3"}
})
```

### 4. Airfoil Comparison

**Prompt:**
```
Compare NACA 0012, NACA 2412, and Clark Y airfoils at 5 degrees and Re=1 million
```

**Expected tool calls:**
```json
execute_tool({
  "tool_name": "compare_airfoils",
  "arguments": {
    "airfoils": ["NACA 0012", "NACA 2412", "clark-y"],
    "alpha": 5,
    "Re": 1000000
  }
})
```

---

## Troubleshooting

### OpenVSP GUI Opens Empty

**Cause:** The `~` in filepath wasn't expanded.

**Solution:** Fixed in latest version. Update to latest AeroTUI.

### Local Model Gets Stuck in Loop

**Cause:** Model doesn't know when to stop calling tools.

**Solution:**
- Use simpler, single-step prompts
- Or use a more capable model (Grok, Claude)

### "Tool not found" Error

**Cause:** Tool name misspelled or not in lazy mode registry.

**Solution:**
```json
// First browse available tools
execute_tool({"tool_name": "browse_tools", "arguments": {}})
```

### OpenVSP Not Found

**Cause:** OpenVSP not installed or not in PATH.

**Solution:**
```bash
# Check status
execute_tool({"tool_name": "vsp_check_status", "arguments": {}})

# Ensure LD_LIBRARY_PATH includes ~/.local/lib
export LD_LIBRARY_PATH=~/.local/lib:$LD_LIBRARY_PATH
```

### llama.cpp "key 'description' not found"

**Cause:** Tool registration missing description field.

**Solution:** Fixed in lazy router mode. Enable with `AEROTUI_MCP_LAZY=true`.

---

## CLI Quick Reference

```bash
# Start MCP server (standard)
bun run src/mcp/server.ts

# Start MCP server (lazy mode for local models)
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts

# OpenCode with Grok (recommended)
opencode run -m opencode/grok-code "your prompt here"

# OpenCode with local Nemotron
opencode run -m local/nemotron "your prompt here"

# Test single tool via OpenCode
opencode run -m opencode/grok-code "Call aerotui_execute_tool with tool_name='vsp_check_status' and arguments={}"
```

---

## Version History

- **v0.1.0** - MCP server with 59 tools (analysis, geometry, vault, CFD, VSP, FEA, optimize, snapshots, diagnostics, learn)
- **v0.2.0** - Added lazy router mode (3 meta-tools)
- **v0.2.1** - Added argument normalization for local models
- **v0.2.2** - Fixed `~` expansion in `vsp_open_gui` and `vsp_load_model`
