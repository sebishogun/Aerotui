# AeroTUI Architecture

> How AeroTUI is put together: a layered, terminal-native aerodynamics platform.
> Three surfaces (TUI, CLI, MCP) sit on one analysis core; every external engine is
> reached by **subprocess or a Python bridge** — there is no native FFI, and no
> browser/desktop renderer.

## Table of contents

1. [System overview](#system-overview)
2. [Layers](#layers)
3. [Analysis engines](#analysis-engines)
4. [Engine routing](#engine-routing)
5. [Integration patterns](#integration-patterns)
6. [State integrity and cancellation](#state-integrity-and-cancellation)
7. [Technology decisions](#technology-decisions)
8. [File structure](#file-structure)

---

## System overview

```
┌───────────────────────────────────────────────────────────────────────┐
│                              SURFACES                                 │
│   ┌──────────────┐      ┌──────────────┐      ┌──────────────┐        │
│   │     TUI      │      │     CLI      │      │  MCP Server  │        │
│   │ OpenTUI +    │      │  `aerotui`   │      │  63 tools    │        │
│   │  SolidJS     │      │  (headless)  │      │  (agentic)   │        │
│   └──────────────┘      └──────────────┘      └──────────────┘        │
├───────────────────────────────────────────────────────────────────────┤
│                          ANALYSIS CORE                               │
│   AnalysisService (analysis/index.ts) → router.ts (selectEngine)     │
├───────────────────────────────────────────────────────────────────────┤
│                        PURE DOMAIN (core/)                           │
│   airfoil · geometry · polar · vault · engines(registry) · types     │
├───────────────────────────────────────────────────────────────────────┤
│                            ENGINES                                    │
│  NeuralFoil     XFOIL        OpenVSP/VSPAERO   OpenFOAM    Analytical │
│  (Py bridge)    (subprocess) (Py bridge)       (subprocess)(pure TS)  │
├───────────────────────────────────────────────────────────────────────┤
│                         VISUALIZATION                                │
│   ASCII/braille · Kitty · Sixel · CPU raster · WebGPU (experimental) │
└───────────────────────────────────────────────────────────────────────┘
```

The `core/` layer is pure domain logic (no I/O, no engines) so it stays testable;
`analysis/` orchestrates the engines; the three surfaces are thin.

---

## Layers

### Surfaces

- **TUI** — OpenTUI + SolidJS reconciler, lazygit-style 3-panel layout, vim
  navigation (`j/k/h/l`), fuzzy search (`/`), command palette (`:` / `Ctrl+p`),
  help (`?`), 8 tabs (`1`–`8`, including Chat on `7`). State in `tui/stores/appStore.ts`.
- **CLI** — `aerotui …` for headless analysis, batch, geometry, VSP, CFD, FEA. Entry
  `cli/index.ts`; command list generated from `cli/registry.ts` (a sync test keeps the
  registry honest with the dispatch chain). The compiled binary includes the TUI, CLI, and `--mcp`;
  `scripts/build.ts` applies the SolidJS/OpenTUI transform for all three surfaces.
- **MCP server** — 63 tools for AI agents (`mcp/server.ts` lazy router +
  `mcp/tools-registry.ts`, catalog in `mcp/catalog.ts`). Not an npm library — run
  from source or a compiled binary.

### Development status

- **Current/stable** — airfoil DB + search, 2D analysis (NeuralFoil bridge, XFOIL,
  analytical), mission screening / 3D LLT / Breguet performance / longitudinal stability,
  design tools + snapshots, vault, graphics, CLI, MCP server, AI Chat tab, Git tab.
- **In development** — the CFD tab is flagged `wip` in `TabBar.tsx`; its OpenFOAM and
  SU2 workflows run in explicit `diagnostic-only` mode while formal qualification continues.
- **Experimental** — WebGPU 3D rendering (auto-skips when unavailable).

### Analysis core

`analysis/index.ts` exposes the unified `AnalysisService`; `analysis/router.ts` picks
the engine (`selectEngine`) and normalizes results to a single `AeroResult` shape.
`analysis/cache.ts` memoizes; `validation.ts` and `stall-detection.ts` post-process;
`transition.ts` reconstructs amplification/Re_θ for the BL panel.

### Pure domain (`core/`)

Airfoil generation & I/O (`airfoil.ts`), Kulfan/CST, geometry analysis &
modification (`geometry.ts`), polar analysis/interpolation (`polar.ts`), the vault
(`vault.ts`), the single **engine registry** (`engines.ts`, from which every
engine-picker surface derives), compressibility, paneling, sweep math, and all type
definitions (`types.ts`). Pure and unit-tested.

### Visualization

Text (ASCII/braille) and pixels (Kitty/Sixel), with 3D via a CPU rasterizer (default)
or WebGPU (experimental). See **[rendering.md](rendering.md)** for the full stack.

---

## Analysis engines

| Engine | Transport | Speed | Role |
|--------|-----------|-------|------|
| **NeuralFoil** | Python bridge (auto-managed, stays warm) | ~1 ms/pt | Fast ML sweeps, batch, optimization. Spawns its server on first use; degrades to the analytical estimate when unavailable. |
| **Analytical** | pure TypeScript (`neuralfoil/engine.ts`) | <1 ms/pt | Always-available fallback; thin-airfoil estimate least-squares-fit to XFOIL. Tagged `source: "analytical"`. |
| **XFOIL** | binary subprocess (`xfoil/wrapper.ts` + `pool.ts`) | 50–500 ms/pt | Panel method + viscous BL; Cp, BL, inverse design, hinge moment. |
| **OpenVSP / VSPAERO** | Python bridge (`integrations/openvsp`) | seconds | 3D geometry + vortex-lattice; feeds the CFD tab via its root section. |
| **OpenFOAM (CFD)** | shared CFD orchestrator + tutorial subprocess | min/pt | Explicit tutorial diagnostic; numerical qualification pending. |
| **SU2 (CFD)** | shared CFD orchestrator + subprocess | min/pt | Explicit steady coefficients require a qualified runtime/conditions tuple; no installed tuple is qualified yet. |

The headline "NeuralFoil" fidelity requires the Python bridge; without it, analysis
degrades to the **analytical** estimate and says so (the status bar shows the real
`source` of the last result).

---

## Engine routing

`selectEngine` (`analysis/router.ts`) resolves `engine: "auto"` to a **configurable**
target (`autoEngine`, default NeuralFoil — set via `:set autoengine`, the Ctrl+s Auto
sub-selector, or `config.toml`). Automatic targets are NeuralFoil, XFOIL, and
Analytical at every batch size. Legacy CFD auto targets normalize to NeuralFoil
on config/session restore and at dispatch; cached CFD results cannot answer an
automatic request. Explicit engines
(`neuralfoil`/`xfoil`/`analytical`/`openfoam`/`su2`) bypass the policy. Routing lives in
`analysis/`, not `core/`, so the domain layer stays pure.

Explicit CFD point and alpha/Re/Mach sweep requests enter `analysis/cfd-engine.ts`.
SU2 uses only the qualified low-speed steady contract (0 < Mach ≤ 0.3); generic
OpenFOAM calls retain the labelled tutorial contract and its Mach=0 request sentinel.
All sweep conditions are checked before the first solve. Runtime support is checked
again at dispatch; CFD evidence is stored separately and bypasses the rounded
ordinary-analysis cache. Completion, convergence and support remain separate in
coefficient results. Unknown transitions and the inapplicable polar Ncrit are NaN
internally and null in JSON. Unconverged evidence cannot supply derived polar
characteristics, comparison rankings, stall verdicts or successful CLI figure exports.
Generic MCP OpenFOAM calls use this route; adding SU2 to generic MCP schemas is
still part of Task 27.

---

## Integration patterns

### Binary subprocess (XFOIL, OpenFOAM, CalculiX)

Engines with a CLI are driven as subprocesses with a timeout and parsed stdout:

```typescript
const xfoil = spawn("xfoil", [], { stdio: ["pipe", "pipe", "pipe"], timeout: 30000 });
xfoil.stdin.write(commands.join("\n"));
xfoil.stdin.end();
// … collect stdout, parse on close
```

XFOIL additionally runs behind a **process pool** (`xfoil/pool.ts`) for parallel
sweeps, and keeps persistent sessions for the graphics windows.

### Python bridge (NeuralFoil, OpenVSP)

NeuralFoil is **auto-managed**: the first analysis spawns a warm Python server
(managed venv from `aerotui neuralfoil install`, falling back to a system Python
with neuralfoil), later calls reuse it, and a live server is never duplicated.
The bridge supports a Unix socket transport — per-user, uid-suffixed
`aerotui-neuralfoil-<uid>.sock`, with automatic stale-socket handling (the server
probes before binding and only unlinks a leftover file no live server holds) —
and a persistent stdin/stdout subprocess. If the bridge is unavailable the router
degrades to the pure-TS **analytical** estimate and tags results
`source: "analytical"`. OpenVSP operations spawn stateless Python
(`runVSPPythonScript`) that reads/writes the shared session `.vsp3` — each
mutating op re-reads and re-writes the session file, since the subprocess holds no
state between calls.

### MCP server

```typescript
server.registerTool("analyze_airfoil", { description, inputSchema }, async (p) => {
  const result = await analyzeAirfoil(p);
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
});
```

Tools are registered at top level so both the legacy and lazy-router modes resolve
them; a parity test pins `tools-registry.ts` against the router.

---

## State integrity and cancellation

Solver output is valid only for the inputs that produced it. The TUI enforces
that ownership at the store boundary rather than asking each mounted view to
clean up stale state:

- Selecting or modifying an airfoil, or changing a solved 2D condition, clears
  point, polar, Cp, and boundary-layer output. In-flight analyses publish only
  while their captured airfoil ID and request generation remain current.
- A CFD result is stored with an immutable snapshot of its airfoil, flow,
  turbulence, and solver settings. Changing one of those settings clears the
  result and cancels the active run; `Ctrl+c` cancels CFD before it can quit the
  application.
- Replacing a VSP model or geometry increments its revision and clears VSPAERO,
  FEA mesh, and FEA solve output. Structure edits clear both mesh and solve;
  material, load, load-distribution, and safety-factor changes retain the mesh
  but clear the solve.
- Chat owns one active request controller outside the mounted tab. Interrupting,
  clearing or replacing a session, or leaving Chat aborts provider and headless
  agent work; callbacks publish only while that controller is still current.

---

## Technology decisions

**Why Bun** — fast startup (matters for the CLI), TypeScript + JSX with no build step,
a good subprocess/IPC story, and single-file `--compile` binaries.

**Why OpenTUI** — Yoga (Flexbox) layout, a SolidJS reconciler for fine-grained
reactive updates, batteries-included renderables (Select/Input/Scroll/Tabs), and it's
proven at scale (opencode, terminal.shop).

**Why a NeuralFoil Python bridge (not a TS port)** — uses the *original* trained
network (identical results), always converges, stays warm over a socket (~1 ms), and
auto-benefits from upstream updates instead of reimplementing the model.

**Why keep XFOIL** — ground-truth accuracy for validation, inverse design (MDES/QDES),
full BL control, and the Cp/BL data the panels need.

**Why an OpenVSP Python bridge (not FFI)** — the OpenVSP Python API (with VSPAERO and
the viewer) is the supported surface; a subprocess bridge keeps it isolated (a crash
can't take down the TUI) and portable. There is no native `libvsp` FFI in the codebase.

---

## File structure

```
src/
├── core/                 # Pure domain: airfoil, geometry, polar, vault,
│                         #   engines(registry), compressibility, paneling, types
├── analysis/
│   ├── index.ts          # AnalysisService (unified entry)
│   ├── router.ts         # selectEngine — engine routing
│   ├── cache.ts, validation.ts, stall-detection.ts, transition.ts
│   ├── neuralfoil/        # engine.ts (analytical, pure TS) + python-bridge.ts
│   └── xfoil/             # wrapper.ts (subprocess) + pool.ts (parallel)
├── ai/                   # AI provider clients: Anthropic Claude, OpenAI, Google Gemini, Ollama, llama.cpp, LM Studio, vLLM, AeroTUI Cloud
├── chat/                 # Chat pipeline: artifacts, rendering, search, scrollback compression
├── integrations/
│   ├── openvsp/           # Python bridge: service.ts, fea.ts (Structures/CalculiX)
│   ├── openfoam/          # CFD subprocess driver
│   ├── neuralfoil/        # bridge management
│   ├── ai-cli/            # Claude Code / OpenCode streaming subprocess runner
│   └── deps/              # dependency installer
├── optimization/          # genetic optimizer
├── visualization/         # ASCII/braille, Kitty, Sixel, CPU raster, WebGPU (see rendering.md)
├── tui/                   # App.tsx, tabs/, components/, hooks/, stores/appStore.ts
├── mcp/                   # catalog.ts, server.ts (lazy router), tools-registry.ts (63 tools)
├── cli/                   # index.ts + registry.ts (+ shell completions)
├── data/                  # UIUC database + SQLite layer
├── learn/, tutorials/     # in-app Learn course content
└── __tests__/             # test suite
```

There is no `packages/` directory and no published npm package. The TUI runs
from source (`bun run dev`) or the compiled `aerotui` binary, which also includes
the CLI and MCP server.

---

## Security & robustness

- **Subprocess isolation** — XFOIL, OpenFOAM, CalculiX and the Python bridges run as
  child processes with timeouts, so an engine crash or non-convergence fails loudly
  without taking down the TUI.
- **Path handling** — file operations use platform-aware paths; exports are atomic
  (temp file + `renameSync`).
- **MCP** — no auto-execution of arbitrary user code; tools validate their inputs.
