# AeroTUI MCP Server

> Model Context Protocol (MCP) server exposing aerodynamic analysis, geometry operations, OpenVSP modeling, FEA structural analysis, polar storage, and educational content to AI agents.

Registered tools: 59

## Table of Contents

1. [Overview](#overview)
2. [Protocol & Architecture](#protocol--architecture)
3. [Server Execution](#server-execution)
4. [Tool Catalog](#tool-catalog)
   - [Analysis Tools (11)](#analysis-tools-11)
   - [Geometry Tools (6)](#geometry-tools-6)
   - [Advanced Tools (11)](#advanced-tools-11)
   - [Batch Tools (3)](#batch-tools-3)
   - [Vault Tools (5)](#vault-tools-5)
   - [OpenVSP Tools (23)](#openvsp-tools-23)
5. [Lazy Router Pattern](#lazy-router-pattern)
6. [Resource Providers](#resource-providers)
7. [Client Configuration](#client-configuration)
8. [Error Handling and Normalization](#error-handling-and-normalization)

---

## Overview

The AeroTUI MCP Server exposes the complete aerodynamic analysis and aircraft modeling capabilities of AeroTUI to external AI assistants (Claude Code, OpenCode, Claude Desktop, Cursor, custom agents) over JSON-RPC stdio transport.

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      AI Assistant (Client)                      │
│         (OpenCode, Claude Code, Claude Desktop, etc.)           │
└─────────────────────────────────────────────────────────────────┘
                              │
                        MCP (stdio)
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    AeroTUI MCP Server                           │
│  ┌──────────────────────────────┐  ┌─────────────────────────┐  │
│  │     Tool Registry (59)       │  │    Resource Providers   │  │
│  │ • Analysis (11)              │  │ • airfoil://naca        │  │
│  │ • Geometry (6)               │  │ • settings://defaults   │  │
│  │ • Advanced (11)              │  │ • docs://analysis       │  │
│  │ • Batch (3)                  │  └─────────────────────────┘  │
│  │ • Vault (5)                  │                               │
│  │ • OpenVSP (23)               │                               │
│  └──────────────────────────────┘                               │
│                              │                                  │
│                              ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                     Analysis Core                        │  │
│  │  NeuralFoil │ XFOIL │ OpenVSP │ OpenFOAM │ Pure Domain   │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

---

## Protocol & Architecture

The server implements the Model Context Protocol specification over stdio using `@modelcontextprotocol/sdk`. Tool schemas are defined once in `src/mcp/catalog.ts` via Zod and automatically derived for discovery and validation without schema drift.

### Modes

1. **Standard Mode (default)**: Exposes all 59 tools directly to the client. Ideal for capable frontier models (Claude 3.7/3.5 Sonnet, GPT-4o, Grok).
2. **Lazy Router Mode (`AEROTUI_MCP_LAZY=true`)**: Exposes 3 meta-tools (`browse_tools`, `get_tool_schema`, `execute_tool`) for progressive discovery, reducing context token overhead for smaller or local models.

---

The stdio boundary preserves client request IDs, including `0` and the empty
string, while giving the SDK unique positive internal IDs for reliable
cancellation. Client EOF closes the protocol and aborts its requests. Doctor
forwards that signal to owned probes; other long-running tools still need their
own signal propagation acceptance. Pending output and delayed stream errors
remain owned through shutdown.

## Server Execution

### Standalone (Source)

```bash
# Standard mode (all 59 tools)
bun run src/mcp/server.ts

# Lazy router mode (3 meta-tools)
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts
```

### Installed Binary

```bash
# Launch headless MCP server mode
aerotui --mcp
```

---

## Tool Catalog

Registered tools: 59

### Analysis Tools (11)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `cfd_list_presets` | List canonical airfoil CFD validation cases with published reference coefficient ranges. | _(none)_ |
| `cfd_verify` | Verify a CFD result's CL/CD/CM against a validation preset's reference ranges (pass/fail). | `preset`, `cl`, `cd`, `cm?` |
| `cfd_run` | Run steady-RANS CFD (OpenFOAM) on an airfoil or wing section. Incompressible solver (Mach=0). | `airfoil?`, `componentId?`, `station?`, `alpha`, `Re`, `Mach?` |
| `analyze_airfoil` | Single-point analysis at alpha/Re returning CL, CD, CM, L/D, and transition. Supports NeuralFoil, XFOIL, analytical, and OpenFOAM engines. | `airfoil`, `alpha`, `Re`, `Mach?`, `Ncrit?`, `xtr_top?`, `xtr_bot?`, `engine?`, `fallback?`, `validate?`, `panels?`, `bunching?`, `te_le_ratio?`, `output_format?` |
| `generate_polar` | Alpha sweep polar generation. Computes CL_max, (L/D)_max, alpha_0, and polar data tables. | `airfoil`, `alpha_start?`, `alpha_end?`, `alpha_step?`, `Re`, `Mach?`, `Ncrit?`, `engine?`, `alphas?`, `panels?`, `bunching?`, `te_le_ratio?`, `output_format?` |
| `generate_cl_polar` | Sweep target CL values using XFOIL CSEQ mode. | `airfoil`, `Re`, `cl_start?`, `cl_end?`, `cl_step?`, `Mach?` |
| `compare_airfoils` | Multi-airfoil comparison at identical operating conditions, ranked by L/D. | `airfoils`, `alpha?`, `Re`, `output_format?` |
| `analyze_stall` | Detailed stall analysis identifying stall type, severity, critical alpha, and stall CL. | `airfoil`, `Re`, `alpha_start?`, `alpha_end?` |
| `get_cp_distribution` | Surface pressure coefficient (Cp) distribution at specified alpha/Re. | `airfoil`, `alpha`, `Re`, `Mach?`, `Ncrit?` |
| `get_bl_data` | Boundary layer parameters (delta*, theta, Cf, H) and transition/separation locations. | `airfoil`, `alpha`, `Re`, `Mach?`, `Ncrit?` |
| `hinge_moment` | Real viscous flap hinge moment Ch calculation about hinge location x/c using XFOIL. | `airfoil`, `alpha`, `Re`, `hinge?`, `deflection?`, `Mach?`, `Ncrit?` |

### Geometry Tools (6)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `generate_naca` | Generate NACA 4-digit airfoil coordinates and Kulfan CST parameters. | `designation` |
| `export_coordinates` | Export airfoil coordinates in standard `.dat` (Selig) or JSON format. | `airfoil`, `format?` |
| `list_airfoils` | Search and list available airfoils in the bundled NACA generator and UIUC database. | `query?`, `category?`, `limit?` |
| `analyze_inviscid` | Rapid inviscid panel method analysis (computes CL and CM without viscous boundary layer). | `airfoil`, `alpha` |
| `inverse_design` | MDES (full inverse) or QDES (mixed inverse) airfoil design to match target Cp distribution. | `airfoil`, `mode`, `alpha?`, `Re?`, `cp_scale?` |
| `modify_airfoil` | Modify geometry: thickness scale/set, camber scale, flap deflection, smoothing, or blending. | `operation`, `airfoil`, `amount?`, `hinge?`, `iterations?`, `airfoil2?`, `weight?` |

### Advanced Tools (11)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `optimize_airfoil` | Genetic algorithm airfoil optimization for max L/D, min drag, max CL, or wide L/D range. | `airfoil`, `preset?`, `objective?`, `targetCL?`, `Re?`, `Mach?`, `generations?`, `population?` |
| `export_figures` | Generate polar and render headline figures (CL-alpha, drag polar, L/D-alpha, CM-alpha) to PNG/SVG. | `airfoil`, `Re`, `format?`, `alpha_start?`, `alpha_end?`, `alpha_step?`, `engine?`, `dir?` |
| `design_list_snapshots` | List git-backed design history snapshots with metadata, saved results, and notes. | _(none)_ |
| `design_save_snapshot` | Snapshot current airfoil geometry, analysis result, and notes into the git-backed store. | `airfoil`, `alpha?`, `Re?`, `note?`, `engine?` |
| `design_restore_snapshot` | Restore an airfoil from a git-backed snapshot by ID. | `id` |
| `design_compare_snapshots` | Compare geometry (t/c, camber, TE) and performance deltas between two snapshots. | `idA`, `idB` |
| `env_doctor` | Shared dependency evidence, feature readiness and separate scientific support. Routine detection or explicit bounded verification. | `features?`, `verify?`, `timeout_ms?` |
| `neuralfoil_status` | Query NeuralFoil ML Python bridge status and availability. | _(none)_ |
| `get_config` | Retrieve the active resolved configuration (built-in defaults merged with config.toml). | _(none)_ |
| `learn_list_modules` | List interactive Learn aerospace course curriculum modules and sections. | _(none)_ |
| `learn_get_section` | Retrieve structured content blocks for a specific Learn section. | `section` |

### Batch Tools (3)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `batch_analyze` | Sweep multiple Reynolds numbers across an alpha range. | `airfoil`, `alpha_range`, `Re_list`, `Mach?`, `engine?` |
| `sensitivity_analysis` | Compute aerodynamic sensitivity derivatives to geometric perturbations (thickness, camber, camber position). | `baseline_airfoil`, `alpha`, `Re`, `variables`, `delta?` |
| `mach_sweep` | Compressibility sweep varying Mach at fixed alpha and Reynolds number. | `airfoil`, `alpha`, `Re`, `mach_min?`, `mach_max?`, `mach_step?`, `engine?` |

### Vault Tools (5)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `vault_save_polar` | Persist polar dataset, operating conditions, notes, and tags in the workspace vault. | `airfoil`, `Re`, `polar`, `notes?`, `tags?` |
| `vault_list_polars` | List all polars stored in the vault with metadata. | `airfoil?`, `limit?` |
| `vault_get_polar` | Retrieve a specific stored polar with full points and characteristics by ID. | `id` |
| `vault_delete_polar` | Delete a stored polar from the vault by ID. | `id` |
| `vault_export_polar` | Export stored polar to CSV, JSON, or XFOIL polar format. | `id`, `format` |

### OpenVSP Tools (23)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `vsp_create_model` | Create a new empty OpenVSP model. | `name?` |
| `vsp_create_demo` | Generate a preset aircraft model (glider, cessna, uav, airliner, flyingwing). | `type` |
| `vsp_build_wing` | Loft a multi-section wing from airfoil profiles with per-station chord, twist, span, sweep, and dihedral. | `name?`, `stations`, `segments` |
| `vsp_build_aircraft` | Assemble a complete airframe (wing, fuselage, horizontal stabilizer, vertical fin). | `name?`, `wing`, `fuselage?`, `hTail?`, `vTail?` |
| `vsp_add_wing` | Add a parametric wing component to the current model. | `name?`, `span`, `rootChord`, `tipChord?`, `sweep?`, `dihedral?`, `twist?`, `airfoilFile?` |
| `vsp_add_fuselage` | Add a parametric fuselage body to the current model. | `name?`, `length`, `diameter` |
| `vsp_save_model` | Save current OpenVSP model to a `.vsp3` file. | `filepath` |
| `vsp_load_model` | Load an existing `.vsp3` model file. | `filepath` |
| `vsp_set_wing_airfoil` | Apply an airfoil profile to a specific wing section. | `wingId`, `airfoil`, `sectionIndex?` |
| `vsp_export_model` | Export geometry to CAD formats (STL, OBJ, STEP, IGES, DXF, SVG). | `filepath`, `format` |
| `vsp_open_gui` | Launch the graphical OpenVSP interface for visualization. | `filepath?` |
| `vsp_check_status` | Verify OpenVSP installation, executable paths, and Python library availability. | _(none)_ |
| `vsp_list_components` | List all geometry components (ID, name, type) in the loaded model. | _(none)_ |
| `vsp_extract_airfoil` | Extract 2D airfoil coordinates at a given spanwise station (0 to 1) of a wing. | `componentId`, `station` |
| `vsp_run_vspaero` | Run steady VSPAERO vortex lattice or panel analysis with verified effective settings; numerical convergence remains unverified. | `alpha`, `mach?`, `beta?`, `reynoldsNumber?`, `refArea?`, `refSpan?`, `refChord?`, `cgLocation?`, `numWakeIterations?`, `numCpuThreads?`, `analysisType?` |
| `vsp_fea_list_structures` | List internal FEA structures (ribs, spars, skins) on the model. | _(none)_ |
| `vsp_fea_add_structure` | Create an FEA structural shell on a geometry component. | `geomId?`, `name?` |
| `vsp_fea_add_part` | Add a structural part (rib, spar, polyspar, slice, etc.) to an FEA structure. | `type`, `location?`, `theta?`, `structIndex?`, `geomId?` |
| `vsp_fea_delete_part` | Remove a structural part from an FEA structure. | `partId`, `structIndex?`, `geomId?` |
| `vsp_fea_mesh` | Generate FEM surface/volume mesh (STL and CalculiX `.inp`). | `structIndex?`, `geomId?`, `baseLen?` |
| `vsp_fea_solve` | Run static cantilever FEA solve with CalculiX (von Mises stress, deflection, safety factor). | `structIndex?`, `geomId?`, `load?`, `material?` |
| `vsp_fea_list_materials` | List standard structural materials and elastic properties (E, nu, rho, yield). | _(none)_ |
| `vsp_fea_aerostructural` | Aero-structural wing sizing wizard for limit load factors (mesh, solve, safety factor assessment). | `weightKg?`, `weightN?`, `loadFactor?`, `material?`, `targetSF?`, `structIndex?`, `geomId?` |

---

## Lazy Router Pattern

For local models or smaller context windows, lazy router mode provides progressive discovery via 3 meta-tools:

1. `browse_tools(category?)`: Returns available tool names and summaries.
2. `get_tool_schema(tool_name)`: Returns parameter specifications for the selected tool.
3. `execute_tool(tool_name, arguments)`: Dispatches normalized arguments to the underlying tool handler.

---

## Resource Providers

AeroTUI provides structured MCP resources:

| URI Pattern | Description | MIME Type |
|-------------|-------------|-----------|
| `airfoil://naca` | Newline-separated list of standard NACA airfoil designations available for instant generation. | `text/plain` |
| `settings://defaults` | Default aerodynamic analysis settings (Reynolds number, Mach, Ncrit, alpha sweep defaults, engine). | `application/json` |
| `docs://analysis` | In-app aerodynamic analysis guide covering non-dimensional coefficients, flow regimes, and solver engines. | `text/markdown` |

---

## Client Configuration

### Environment diagnostics

CLI `doctor --json` and MCP `env_doctor` return the same schema-versioned report:
`schemaVersion`, `platform`, `dependencies`, `features`, `selectedFeatures`,
`ready` and `collection`. NeuralFoil is included in JSON. The legacy
`installed`/`required` booleans and `allRequiredInstalled` are replaced by
per-dependency states and selected feature readiness.

```bash
aerotui doctor --json
aerotui doctor --feature neuralfoil --verify --json
aerotui doctor --feature openfoam --verify --check-timeout-ms 60000
```

The equivalent MCP arguments are `features: ["neuralfoil"]`, `verify: true`,
and optional `timeout_ms`. Repeat CLI `--feature` for multiple features; the
report's `features` keys list the supported IDs. A focused check inspects only
those feature requirements. Omit features for core readiness plus optional
inventory. Core covers browsing, design and analytical estimates, so absent
optional solvers do not make the default doctor fail.

Default detection does not run model inference or a CFD case. Use `--verify`
or MCP `verify: true` for functional checks. `detected` means presence evidence;
`operational` requires a successful named operation. `not-checked` means the
check is unavailable, inconclusive or was not requested; it does not mean
missing. OpenVSP Python geometry and VSPAERO have private operational checks
using the bridge's selected runtime. Desktop OpenVSP/vspscript, fonts, libraries
and provider adapters remain pending and can report `not-checked` even when
their separate integration works. OpenVSP import metadata is cached with
runtime/file/search-path invalidation; its operational checks are uncached.

For SU2, select a pair with the CLI's
[`setup su2` route](../guides/su2-setup.md). CLI and MCP doctor resolve the same
saved pair. `features: ["su2"], verify: true` shares one private solver case
between SU2 and Gmsh; routine detection does not run that case. An optional
dependency `applicableFeatures` array scopes operational evidence to the named
features. In particular, a passing selected SU2/Gmsh check does not establish
OpenFOAM readiness. Check each CFD feature separately when their installations
or execution environments differ. A completed setup check remains distinct from
scientific qualification.

CLI exits zero only when selected features are ready and collection completed;
it exits one for an unready, invalid, timed-out or incomplete check. SIGINT and
SIGTERM cancel owned probes and return 130 and 143. MCP cancellation also reaches
owned probes in eager and lazy modes. MCP still returns a valid report when a
feature is unready; consumers inspect `ready` and `collection.status`.

Detection defaults to a 20-second collection deadline and verification to
60 seconds, with bounded cleanup afterward. Science qualification is separate
from operational readiness; a passed capability check does not certify CFD
accuracy. These diagnostics do not install dependencies or start services.

### Automated Setup

Open command mode in AeroTUI and run:

```text
:mcp-setup
```

This merges the `aerotui` configuration into standard client configuration files (`~/.aerotui/.mcp.json`, `~/.config/opencode/opencode.json`, `~/.claude/mcp.json`, `~/.config/mcp/servers.json`, `~/.mcp.json`) while preserving existing configurations and creating `.aerotui.bak` backup files.

Installed builds register the absolute path of the running AeroTUI executable
with `--mcp`; students do not need Bun or a source checkout. Source development
registers the current Bun executable and an absolute MCP entry path. The same
launch command is used in agent context and setup validation. Paths containing
spaces or non-ASCII characters are passed as separate arguments. If you move the
executable after setup, run `:mcp-setup` again from its new location.

### Manual OpenCode Configuration

In `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "aerotui": {
      "type": "local",
      "command": ["aerotui", "--mcp"],
      "environment": {
        "AEROTUI_VAULT": "/home/user/.aerotui/workspace",
        "AEROTUI_MCP_LAZY": "false"
      },
      "enabled": true
    }
  }
}
```

### Manual Claude Code / Claude Desktop Configuration

In `~/.claude/mcp.json` or `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "aerotui": {
      "command": "aerotui",
      "args": ["--mcp"],
      "env": {
        "AEROTUI_MCP_LAZY": "false"
      }
    }
  }
}
```

---

## Error Handling and Normalization

- **Argument Normalization**: Local LLM JSON output quirks (nested wrapper objects, stringified numbers, duplicated keys) are recursively unwrapped and normalized.
- **Concurrent Operation Locks**: VSP session operations and Vault storage operations maintain separate serialization queues to prevent race conditions without starving independent analysis queries.
- **Subprocess Isolation**: External solvers (OpenFOAM, CalculiX, XFOIL, NeuralFoil) run inside guarded subprocesses with strict timeouts and clean error reporting.
