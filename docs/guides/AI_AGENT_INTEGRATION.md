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

AeroTUI exposes 31 aerodynamic analysis and OpenVSP modeling tools via MCP. AI agents can:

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

### Standalone (for testing)

```bash
# Standard mode (31 tools exposed)
bun run src/mcp/server.ts

# Lazy router mode (3 meta-tools, recommended for local models)
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts
```

### From the TUI

```bash
# Launch TUI with MCP server
aerotui --mcp

# Or just the MCP server
aerotui mcp
```

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `AEROTUI_MCP_LAZY` | Enable lazy router mode (3 meta-tools) | `false` |
| `AEROTUI_VAULT_DIR` | Polar storage directory | `~/.aerotui/vault` |
| `LD_LIBRARY_PATH` | Include `~/.local/lib` for OpenVSP | - |

---

## Integration Methods

### OpenCode CLI

[OpenCode](https://opencode.ai) is an AI coding assistant that supports MCP servers.

#### Configuration

Add to `~/.config/opencode/config.json`:

```json
{
  "mcp": {
    "aerotui": {
      "type": "local",
      "command": ["bun", "run", "/path/to/aerotui/src/mcp/server.ts"],
      "environment": {
        "AEROTUI_VAULT_DIR": "/home/user/.aerotui/vault",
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

Claude Code has direct access to MCP tools when configured.

#### Usage

The AeroTUI MCP tools appear with the `aerotui_` prefix:

```
aerotui_browse_tools      - List available tool categories
aerotui_get_tool_schema   - Get parameters for a specific tool
aerotui_execute_tool      - Execute any AeroTUI tool
```

### Direct MCP Connection

For custom integrations, connect via stdio:

```bash
# The server communicates via JSON-RPC over stdin/stdout
echo '{"jsonrpc":"2.0","method":"tools/list","id":1}' | bun run src/mcp/server.ts
```

---

## Available Tools

### Analysis Tools (7)

| Tool | Description |
|------|-------------|
| `analyze_airfoil` | Single-point analysis at alpha/Re |
| `generate_polar` | Alpha sweep polar generation |
| `compare_airfoils` | Compare multiple airfoils |
| `analyze_stall` | Stall characteristics analysis |
| `generate_cl_polar` | CL-based sweep (XFOIL CSEQ) |
| `get_cp_distribution` | Pressure coefficient distribution |
| `get_bl_data` | Boundary layer data |

### Geometry Tools (5)

| Tool | Description |
|------|-------------|
| `generate_naca` | Generate NACA airfoil coordinates |
| `export_coordinates` | Export airfoil as .dat file |
| `list_airfoils` | List available airfoils |
| `analyze_inviscid` | Inviscid panel analysis |
| `inverse_design` | MDES/QDES inverse design |

### OpenVSP Tools (12)

| Tool | Description |
|------|-------------|
| `vsp_create_model` | Create new OpenVSP model |
| `vsp_add_wing` | Add wing geometry |
| `vsp_add_fuselage` | Add fuselage geometry |
| `vsp_save_model` | Save model to .vsp3 file |
| `vsp_load_model` | Load existing model |
| `vsp_open_gui` | Open OpenVSP GUI |
| `vsp_check_status` | Check OpenVSP availability |
| `vsp_list_components` | List model components |
| `vsp_set_wing_airfoil` | Set wing airfoil profile |
| `vsp_extract_airfoil` | Extract airfoil from wing |
| `vsp_export_model` | Export to STL/OBJ/etc |
| `vsp_run_vspaero` | Run VSPAERO analysis |

### Batch Tools (2)

| Tool | Description |
|------|-------------|
| `batch_analyze` | Multi-Re analysis |
| `sensitivity_analysis` | Parameter sensitivity study |

### Vault Tools (5)

| Tool | Description |
|------|-------------|
| `vault_save_polar` | Save polar to vault |
| `vault_list_polars` | List stored polars |
| `vault_get_polar` | Retrieve polar by ID |
| `vault_delete_polar` | Delete polar |
| `vault_export_polar` | Export polar (CSV/JSON) |

---

## Lazy Router Mode

For local/smaller models that struggle with many tools, enable lazy router mode:

```bash
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts
```

This exposes only **3 meta-tools** instead of 31:

### Meta-Tools

#### 1. `browse_tools`
List available tool categories and tools.

```json
// List all categories
{"category": null}

// List tools in a category
{"category": "vsp"}
```

**Categories:** `analysis`, `geometry`, `vsp`, `batch`, `vault`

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

1. browse_tools() → Returns categories: [analysis, geometry, vsp, batch, vault]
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

- **v0.1.0** - Initial MCP server with 31 tools
- **v0.2.0** - Added lazy router mode (3 meta-tools)
- **v0.2.1** - Added argument normalization for local models
- **v0.2.2** - Fixed `~` expansion in `vsp_open_gui` and `vsp_load_model`
