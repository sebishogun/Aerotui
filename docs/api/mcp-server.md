# AeroTUI MCP Server

> Model Context Protocol (MCP) server exposing aerodynamic analysis, geometry operations, OpenVSP modeling, FEA structural analysis, polar storage, and educational content to AI agents.

Registered tools: 63

## Table of Contents

1. [Overview](#overview)
2. [Protocol & Architecture](#protocol--architecture)
3. [Server Execution](#server-execution)
4. [Tool Catalog](#tool-catalog)
   - [Analysis Tools (12)](#analysis-tools-12)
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
│  │     Tool Registry (60)       │  │    Resource Providers   │  │
│  │ • Analysis (12)              │  │ • airfoil://naca        │  │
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

1. **Standard Mode (default)**: Exposes all 63 tools directly to the client. Ideal for capable frontier models (Claude 3.7/3.5 Sonnet, GPT-4o, Grok).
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
# Standard mode (all 63 tools)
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

Registered tools: 63

### Analysis Tools (12)

| Tool | Description | Key Parameters |
|------|-------------|----------------|
| `cfd_list_presets` | Shared backend/preset catalog with detected versions, support and disabled reasons; separate broad coefficient diagnostics. Cached detection does not run a solver. | _(none)_ |
| `cfd_verify` | Broad coefficient-range diagnostic; scientific qualification is explicitly not assessed. | `preset`, `cl`, `cd`, `cm?` |
| `cfd_run` | Shared CFD solve on exactly one airfoil or VSP section; explicit selection uses owned support gates. Omitted selection preserves the OpenFOAM tutorial diagnostic. | `airfoil?`, `componentId?`, `station?`, `alpha`, `Re`, `Mach?`, `backend?`, `preset?`, `mesh?`, `iterations?`, `chord?` |
| `analyze_airfoil` | Single-point analysis at alpha/Re returning CL, CD, CM, L/D, and transition. Supports NeuralFoil, XFOIL, analytical, OpenFOAM tutorial diagnostics, and qualified SU2 engines. | `airfoil`, `alpha`, `Re`, `Mach?`, `Ncrit?`, `xtr_top?`, `xtr_bot?`, `engine?`, `fallback?`, `validate?`, `panels?`, `bunching?`, `te_le_ratio?`, `output_format?` |
| `generate_polar` | Alpha sweep polar generation. Computes CL_max, (L/D)_max, alpha_0, and polar data tables. | `airfoil`, `alpha_start?`, `alpha_end?`, `alpha_step?`, `Re`, `Mach?`, `Ncrit?`, `engine?`, `alphas?`, `panels?`, `bunching?`, `te_le_ratio?`, `output_format?` |
| `generate_cl_polar` | Sweep target CL values using XFOIL CSEQ mode. | `airfoil`, `Re`, `cl_start?`, `cl_end?`, `cl_step?`, `Mach?` |
| `compare_airfoils` | Multi-airfoil comparison at identical operating conditions, ranked by L/D. | `airfoils`, `alpha?`, `Re`, `output_format?` |
| `screen_airfoils` | Mission-constrained airfoil screening over the UIUC database with geometry pre-filtering, cruise target-CL interpolation, and ranking by `max-ld`, `min-cd`, `max-clmax`, `min-power` ($C_L^{3/2}/C_D$), or `balanced`. | `Re`, `objective?`, `target_cl?`, `min_thickness_pct?`, `max_thickness_pct?`, `min_clmax?`, `max_abs_cm?`, `category?`, `query?`, `max_candidates?`, `top?`, `output_format?` |
| `analyze_wing_llt` | 3D finite-wing Prandtl Lifting-Line analysis coupled to any 2D AeroTUI airfoil polar (or analytical section), returning `CL`, `CDi`, `CDp`, `L/D`, Oswald efficiency `e`, root bending moment `CM_root`, root-vs-tip stall diagnosis, optional 3D polar sweep, and ISO 2533 dimensional loads. | `span`, `root_chord?`, `aspect_ratio?`, `taper_ratio?`, `twist_deg?`, `planform?`, `airfoil?`, `alpha?`, `Re?`, `Mach?`, `airspeed_ms?`, `altitude_m?`, `delta_temp_k?`, `engine?`, `sweep?`, `alpha_start?`, `alpha_end?`, `alpha_step?`, `modes?`, `output_format?` |
| `analyze_mission_performance` | Aircraft mission performance & Breguet range/endurance estimator (electric, propeller, or jet propulsion) coupled to 3D `WingLlt` polars or explicit drag polars under ISO 2533 atmosphere, returning `V_s`/`V_bg`/`V_be`/`V_br`, Breguet range & endurance, climb rate (`V_x`/`V_y`/`RC_max`), ISA service ceiling, and power-required envelope. | `takeoff_mass_kg`, `propulsion_type`, `airfoil?`, `span?`, `root_chord?`, `aspect_ratio?`, `wing_area_m2?`, `cd0?`, `battery_mass_kg?`, `fuel_mass_kg?`, `max_power_w?`, `max_thrust_n?`, `altitude_m?`, `cruise_airspeed_ms?`, `output_format?` |
| `analyze_longitudinal_stability` | Longitudinal static stability & coupled 2×2 trim analyzer for conventional-tail and canard configurations, returning tail volume `V_H`, downwash `dε/dα`, neutral point `x_np`, static margin, `Cm_α`, Glauert `τ_e`, trimmed `α` & `δ_e`, trim drag `CD_trim`, and CG envelope limits. | `tail_area_m2`, `tail_arm_m`, `cg_position_mac`, `airfoil?`, `span?`, `aspect_ratio?`, `wing_area_m2?`, `mac_m?`, `tail_incidence_deg?`, `elevator_chord_ratio?`, `fuselage_cm_alpha?`, `target_cl?`, `output_format?` |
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
| `vsp_fea_solve` | Run static cantilever FEA solve with CalculiX (von Mises stress, deflection, safety factor, load transfer). | `structIndex?`, `geomId?`, `load?`, `material?`, `rootLocation?` |
| `vsp_fea_list_materials` | List standard structural materials and elastic properties (E, nu, rho, yield). | _(none)_ |
| `vsp_fea_aerostructural` | Aero-structural wing sizing wizard for limit load factors (mesh, solve, safety factor assessment, load transfer). | `weightKg?`, `weightN?`, `loadFactor?`, `material?`, `targetSF?`, `structIndex?`, `geomId?`, `rootLocation?` |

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
| `cfd-result://<id>/summary` | Stored coefficients, process/convergence/support state, wall evidence, reference scales and provenance. | `application/json` |
| `cfd-result://<id>/history` | Paged coefficient and residual histories with separate sample columns. | `application/json` or `text/csv` |
| `cfd-result://<id>/artifacts` | Artifact descriptors and export paths; never inline volume fields. | `application/json` |

CFD resources are available in both eager and lazy modes. The three legacy
resources above are available in eager mode. The tool count remains 59.

### CFD requests and result access

`cfd_run` accepts exactly one `airfoil` name or VSP `componentId`; `station`
applies only to a component. Supplying `backend` (`auto`, `openfoam`, `su2`) or
`preset` selects the shared owned CFD workflow. Defaults are `low-speed-steady`,
medium mesh, Mach 0.15, unit chord and 2,000 iterations. Actual support is checked
before execution; installation detection alone never qualifies a solver.

Omitting both selection fields retains the OpenFOAM tutorial low-Mach
compressible diagnostic. Its only accepted Mach request is the zero sentinel;
actual Mach is recorded separately. This compatibility path requires medium
mesh, unit chord/reference area and at least 100 iterations. Generic coefficient
tools also expose explicit SU2 through the shared engine registry, with the
strict Mach and qualification requirements below. No production CFD
configuration is currently qualified.

Tool results use a schema-versioned envelope with `mode`, `airfoil`, `resultId`,
`resources`, and `result`. The result separates process status, convergence and
support, and includes nullable L/D and runtime. Unconverged or unsupported owned
results carry MCP `isError`; a completed process alone is not success. Typed CFD
errors retain their code, backend and reason. Request cancellation reaches the
shared orchestrator, waits for owned cleanup and suppresses late result replies.
VSP extraction holds only the existing session lock; the CFD solve runs after
that extraction settles.

The tutorial adapter retains a bounded residual history, including captured
pressure, velocity, turbulence and energy residuals. It records the worst initial
residual across correctors in each outer iteration and requires the final residual
snapshot to match the final force iteration for convergence assessment. Raw stdout
and stderr are retained as case log artifacts, subject to the existing 16 MiB
combined subprocess-output limit; resource responses contain their paths rather
than log contents. The tutorial requires p/U/h plus k/omega for SST and kOmega,
or nuTilda for Spalart–Allmaras; laminar flow has no turbulence residual requirement.
Each required residual must stay at or below 1e-5 throughout the final 100
consecutive iterations, alongside the existing force-stability checks. Missing
equations, short histories or gaps cannot establish convergence. Optional
`convergence.residualWindow` reports actual/required samples, iteration endpoints,
field maxima and limits, including failed or incomplete assessments. This is a
diagnostic acceptance policy; it does not qualify the mesh, model or installation.

Each opaque result ID is 32 lowercase hexadecimal characters. Its owned
`result.json` lives under the configured AeroTUI data directory's `cfd/results`
directory, with at most **512 KiB per record**, **16 KiB of summary metadata**,
and the last **1,000 samples per history** (fewer if required by the byte limit).
`totalSamples` describes the history supplied by the backend, which may already
be bounded by its output policy. `retainedOffset` identifies where the stored
tail starts within that history. Results describe support at execution time;
they do not certify the current installation. Artifact paths may expire under
solver-case retention; this resource does not open those files. Stored records
currently persist until their owned result directory is removed.

Tool and resource payloads are bounded to **64 KiB** (excluding the JSON-RPC
envelope). History query parameters are `offset` (zero-based within the retained
tail), `limit` (1–128, default 128), `format` (`json` or `csv`) and optional
`series` (`coefficient` or `residual`). CSV requires an explicit series and
contains only a typed header and numeric rows. JSON includes retained/original
counts and `nextOffset`; follow that value because wide histories can shorten
a page to fit the byte limit. To export CSV, read the JSON metadata first and
advance by the number of returned CSV data rows. Example:

```text
cfd-result://<id>/history?offset=0&limit=64
cfd-result://<id>/history?format=csv&series=coefficient&offset=0&limit=64
```

Unknown IDs, path traversal, symlink/hardlink redirection, copied records under
another ID, invalid column shapes and oversized files are rejected. The result
store is local application persistence, not an isolation boundary against
another process running as the same OS user.

`cfd_list_presets` returns shared `presets` separately from `diagnostics`.
`cfd_verify` consumes a diagnostic ID and reports `assessment: coefficient-range`
and `qualification: not-assessed`. Missing moment reference ranges remain
explicitly unchecked; broad coefficient agreement is not scientific validation.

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


### Generic CFD coefficient evidence

`analyze_airfoil`, `generate_polar` and `batch_analyze` derive their six engine
choices from the shared registry. Explicit `engine="openfoam"` uses the tutorial
diagnostic pipeline; `engine="su2"` requires a qualified low-speed-steady runtime
and conditions tuple with explicit `0 < Mach <= 0.3`. Omitting Mach still means
zero and is rejected for SU2. Auto never selects CFD, and explicit CFD never
falls back to another engine. Their responses retain compact
CFD result IDs, support and convergence metadata. Unconverged runs set `isError`
while preserving diagnostic data; unavailable characteristics are null. Bounded
history pages can be read through the corresponding `cfd-result://<id>/…` resources
in eager and lazy modes. Client cancellation reaches the solver and waits for
cleanup before late results can be published.

Generic CFD MCP calls allow at most **64 total points**: alpha points for a
polar, or alpha points multiplied by Reynolds-number entries for a batch.
The default 41-point polar fits. Larger requests must be split; oversized or
invalid requests are rejected before execution, and a batch checks support for
all its conditions before its first solve. Ordinary engines keep their existing
sweep limits. This bound is independent of the result-history page size.

All output formats stay within the **64 KiB** payload limit. Multi-point JSON
retains every completed point's `resultId`, process/convergence/support states,
`reasonCount` and `summaryUri`; read that summary for full reasons, physical
contract and provenance. No completed point or result ID is dropped to shorten
a response. Long process-failure text is shortened with `errorTruncated: true`.
Incomplete or unconverged batches return null maxima even when some points
converged; their raw completed evidence remains available.

```json
{"airfoil":"NACA 0012","alpha":5,"Re":1000000,"Mach":0.15,"engine":"su2","output_format":"json"}
```

The example is an `analyze_airfoil` request shape, not evidence of an available
qualified setup. Unsupported installations return an error before a solve.
