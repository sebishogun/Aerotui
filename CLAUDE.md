# AeroTUI - Airfoil Analysis TUI Application

## Overview

**AeroTUI** is a Terminal User Interface (TUI) application for aerodynamic analysis and airfoil design. Built with TypeScript/SolidJS on the OpenTUI framework.

- **Runtime:** Bun
- **UI Framework:** OpenTUI + SolidJS
- **Version:** 0.7.2

---

## Project Structure

```
src/
├── index.tsx                    # Entry point
├── tui/                         # Terminal UI layer
│   ├── App.tsx                  # Main app, global keyboard handling
│   ├── stores/appStore.ts       # SolidJS state management
│   ├── components/              # Reusable components
│   │   ├── Layout.tsx           # 3-panel layout system
│   │   ├── AirfoilBrowser.tsx   # Airfoil search/selection
│   │   ├── HelpOverlay.tsx      # Keybindings reference
│   │   ├── SettingsOverlay.tsx  # Analysis settings
│   │   ├── CommandMode.tsx      # Vim-style : command mode
│   │   ├── CommandPalette.tsx   # Command execution
│   │   ├── BLAnalysisPanel.tsx  # Boundary layer visualization
│   │   └── InverseDesignMode.tsx # MDES/QDES inverse design UI
│   └── tabs/                    # Tab-specific views
│       ├── AirfoilsTab.tsx      # Browse & preview airfoils
│       ├── DesignTab.tsx        # GDES-like geometry modification
│       ├── VaultTab.tsx         # Polar storage & history
│       └── GitTab.tsx           # Git: native diff + hunk viewer (hunk pager)
├── core/                        # Core domain logic
│   ├── types.ts                 # All TypeScript type definitions
│   ├── airfoil.ts               # NACA generation, Kulfan, I/O
│   ├── geometry.ts              # Geometry analysis & modification
│   ├── polar.ts                 # Polar analysis & interpolation
│   └── vault.ts                 # Polar persistence
├── analysis/                    # Aerodynamic analysis engines
│   ├── index.ts                 # Unified AnalysisService
│   ├── neuralfoil/              # ML-based fast analysis
│   │   ├── engine.ts            # Pure TypeScript implementation
│   │   └── python-bridge.ts     # Python NeuralFoil bridge
│   ├── xfoil/                   # XFOIL integration
│   │   ├── wrapper.ts           # XFOIL subprocess wrapper
│   │   └── pool.ts              # Parallel analysis pool
│   ├── validation.ts            # Result validation
│   └── stall-detection.ts       # Stall characteristics
├── visualization/               # Rendering & graphics
│   ├── airfoil-renderer.ts      # ASCII/Unicode airfoil display
│   ├── xfoil-graphics.ts        # Persistent XFOIL X11 windows
│   └── ascii-charts.ts          # ASCII polar plots
├── mcp/server.ts                # MCP server for AI agents
└── cli/                         # Command-line interface
```

---

## Layout Architecture

3-panel lazygit-style layout:
```
┌─────────────────────────────────────────┐
│              Tab Bar                     │
├──────────┬──────────────┬───────────────┤
│  Browser │     Main     │   Results     │
│   (25%)  │    (50%)     │    (25%)      │
├──────────┴──────────────┴───────────────┤
│            Status Bar                    │
└─────────────────────────────────────────┘
```

---

## Keyboard Shortcuts

### Global
| Key | Action |
|-----|--------|
| `1-8` | Switch tabs (Airfoils, Analysis, Design, VSP, CFD, Vault, Chat, Git) |
| `Tab` / `Shift+Tab` | Cycle tabs |
| `h` / `l` | Focus left/right panel |
| `?` | Help overlay |
| `Shift+L` | Learn reader (aerospace theory + tool manuals) |
| `Ctrl+s` | Settings overlay |
| `Ctrl+p` | Command mode (same as `:` — the palette) |
| `q` / `Ctrl+c` | Quit |

### Navigation (vim-style)
| Key | Action |
|-----|--------|
| `j` / `↓` | Move down |
| `k` / `↑` | Move up |
| `g` | Jump to top |
| `G` | Jump to bottom |
| `/` | Search mode |
| `Enter` | Select |

### Analysis
| Key | Action |
|-----|--------|
| `a` | Quick analyze |
| `p` | Generate polar (in-TUI plots) |
| `v` | Airfoils tab: cycle preview display mode. Analysis tab (browser engaged): toggle viscous |
| `n` | Analysis tab, browser engaged: NeuralFoil engine |
| `x` | Analysis tab, browser engaged: XFOIL engine |

### XFOIL Graphics & Analysis
| Key | Action |
|-----|--------|
| `Shift+O` | Geometry window |
| `Shift+C` | Cp distribution |
| `Shift+P` | Polar plots |
| `Shift+B` | Fetch & display boundary layer data |
| `c` | Fetch Cp distribution |
| `g` | Fullscreen graphics preview (Kitty/Sixel) |

### Figure Studio (Shift+F / :figures)

Style the four headline polar figures with the keyboard and watch the 2×2
board update LIVE in the terminal (kitty/sixel), then export exactly what you
see. `j/k` picks a field, `h/l` adjusts (line color, markers, grid, export
dpi, figure size, per-panel axis limits with 5%-of-span steps), `Enter` opens
an inline editor for text fields (suptitle template with `{name} {re} {source}
{points}` placeholders, per-panel title/x/y labels), `e` exports png + a
matplotlib script with the current styling, `r` resets, `Esc` closes.
Styling persists in the session; permanent defaults go in
`~/.config/aerotui/config.toml` under `[figures]` (see the sample template),
resolved defaults < config < session. The same settings drive `:export
png/svg/py`, so the exported figures always match the studio preview.

### BL Analysis Panel
When BL data is available (via `Shift+B`), the Results panel shows:
- **H meter**: Shape factor visualization (color-coded: green=laminar, yellow=transitional, red=separated)
- **Cf sparkline**: Skin friction coefficient distribution
- **Transition info**: Location of laminar-to-turbulent transition
- **Amplification (e^N)**: ñ(x) envelope sparkline + e^N-predicted transition x/c per
  surface. XFOIL's `DUMP` carries neither the amplification factor nor Re_θ, so both
  are reconstructed (Re_θ = Re·|Ue|·θ; ñ by integrating Drela's envelope correlation,
  `src/analysis/transition.ts`). Drives the `:xfoil n` (ñ vs x) and Re_θ plot views.
- **Separation info**: Separation point if detected

### Settings Overlay (Ctrl+s)
| Key | Action |
|-----|--------|
| `Tab` | Switch sections |
| `j` / `k` | Adjust values |
| `h` / `l` | Switch fields (alpha range) |
| `Enter` | Apply |

### Command Mode (:)
Vim-style command mode for advanced operations.

| Command | Aliases | Description |
|---------|---------|-------------|
| `:analyze [α]` | `:a` | Quick analysis at alpha (default: 5°) |
| `:polar` | `:p`, `:pol` | Generate full polar sweep |
| `:batch` | `:b` | Toggle batch selection mode |
| `:batchrun` | `:br` | Run batch analysis on selected |
| `:set re <n>` | - | Set Reynolds number |
| `:set alpha <min> <max> [step]` | - | Set alpha range |
| `:set cl <min> <max> [step]` | - | Set CL range (XFOIL CSEQ) |
| `:set vacc <n>` | - | XFOIL VPAR Newton accel (default 0.01; lower = robust) |
| `:set wake <n>` | `:set wakelength` | XFOIL VPAR wake length / chord (default 1.0) |
| `:set sweep alpha\|cl\|re\|mach` | - | Set sweep mode |
| `:set rerange <min> <max> [pts]` | `:set resweep` | Reynolds-sweep range (log-spaced) |
| `:set machrange <min> <max> [step]` | `:set machsweep` | Mach-sweep range (linear) |
| `:set sweepalpha <deg>` | `:set swa` | Fixed α for Re/Mach sweeps |
| `:set preset <name>` | `:set panels` | Panel preset (quick/default/high_fidelity) |
| `:xfoil` | `:xf`, `:x` | **Set analysis engine to XFOIL** (bare form; = `:set engine xfoil`) |
| `:neuralfoil` | `:nf` | Set analysis engine to NeuralFoil (ML) |
| `:auto` | - | Set analysis engine to auto (resolves to `autoEngine`) |
| `:analytical` | `:an` | Set analysis engine to the analytical estimate |
| `:openfoam` | - | Set analysis engine to CFD/OpenFOAM (steady RANS; needs OpenFOAM) |
| `:set autoengine <e>` | `:set auto` | Configure what `auto` resolves to (neuralfoil/xfoil/analytical; select CFD explicitly) |
| `:xfoil geom` | `:xf g` | Show geometry window |
| `:xfoil cp [α]` | `:xf cp` | Show Cp distribution |
| `:xfoil polar` | `:xf p` | Show polar plots |
| `:xfoil close` | `:xf c` | Close XFOIL windows |
| `:xfoil dat` | `:xf export`, `:xf load` | Export selected airfoil to a .dat + show the XFOIL `LOAD` line |
| `:compare add` | `:cmp +` | Add polar to comparison |
| `:compare clear` | `:cmp reset` | Clear comparison |
| `:vsave [notes]` | `:vs` | Save polar to vault |
| `:vdelete <id>` | `:vd` | Delete from vault |
| `:tfac <f>` | - | Scale thickness by factor |
| `:cfac <f>` | - | Scale camber by factor |
| `:tset <n%>` | - | Set thickness percentage |
| `:flap <deg> [hinge]` | `:deflect` | Deflect flap |
| `:smooth [strength] [iters]` | `:smoo` | Smooth airfoil surface (GDES SMOO; de-noise) → new library airfoil |
| `:hmom [hinge] [α]` | `:hinge` | Flap hinge moment Ch (real viscous XFOIL FMOM) |
| `:export [fmt] [dir]` | `:w`, `:exp` | Export dialog; or direct: `:export xlsx`, `:export py ~/plots`, `:export all` (csv/json/xlsx/py/plr/dat/png/svg/all) |
| `:figures` | `:fig`, `:plots` | Open the Figure Studio (also `Shift+F` on the Airfoils/Analysis tabs) |
| `:points` | `:dist` | Point-distribution editor — place points per region WITH the airfoil drawn (also `Shift+D`). `m` toggles the axis: **α sweep** (polar points; airfoil shown swept through the selected interval's angle range) ⇄ **x/c chord** (panel stations drawn on the surface; selected interval's x/c band highlighted). Per-axis reusable presets (S/L). α drives every polar engine; x/c drives XFOIL paneling. |
| `:settings` | `:config` | Open settings panel |
| `:help` | `:h`, `:?` | Show help overlay |
| `:learn` | `:theory`, `:manual`, `:docs` | Open the Learn reader (aerospace theory + tool manuals); also `Shift+L` |
| `:quit` | `:q` | Quit application |
| `:bl [α]` | `:boundary` | Analyze boundary layer |
| `:crit [α]` | `:cpmin`, `:mcrit` | CPmin (suction peak) + critical Mach |
| `:vsp` | `:4`, `:openvsp` | Go to VSP tab |
| `:vspstatus` | `:vsps` | Check OpenVSP availability |
| `:vspload <file>` | `:vspl` | Load VSP model |
| `:vspexport` | `:vspe` | Export airfoil to .dat file |
| `:foam <path>` | `:foamopen`, `:foamload` | Load an OpenFOAM case into the CFD viewer |

---

## Analysis Engines

| Engine | Speed | Fidelity | Notes |
|--------|-------|----------|-------|
| **NeuralFoil (ML)** | ~1ms | High | The real trained net — **auto-managed Python bridge** (spawns a warm server on first use) |
| **Analytical** | <1ms | Approximate | Pure-TS thin-airfoil estimate; always-available fallback when the NeuralFoil bridge is down (tagged `source: "analytical"`) |
| **XFOIL** | 50-500ms | High | Panel method + viscous BL |
| **CFD (OpenFOAM)** | min/pt | Highest | Steady RANS via a detected OpenFOAM install; explicit-only (`:openfoam` / settings). Errors clearly if OpenFOAM is absent. |
| **Auto** (default) | - | - | Resolves to a **configurable** target (`autoEngine`, default NeuralFoil) — set with `:set autoengine <e>`, the Ctrl+s Auto sub-selector, or config.toml `[analysis] autoEngine`. Automatic section analysis never picks CFD, including single points and restored legacy settings. Policy in `selectEngine` (src/analysis/router.ts). |

**One engine registry.** All engine surfaces — the Analysis-tab panel, the
Ctrl+s Settings overlay, the `:` command palette (one `:command` per engine),
and the CLI `-e` validation — derive from the single list in
`src/core/engines.ts` (`ENGINES`). Add or rename an engine there and every
surface updates; a test pins uniqueness + coverage. This replaced three
hand-maintained lists that had drifted (XFOIL was missing / garbled).

> The pure-TS engine is an **analytical (thin-airfoil) approximation**, not the
> ML model — it's labelled `Analytical` everywhere it's surfaced. The headline
> "NeuralFoil" fidelity requires the Python bridge; without it, analysis degrades
> to the analytical estimate and says so.

---

## Analysis Settings

| Setting | Default | Range |
|---------|---------|-------|
| Reynolds | 1M | 50k - 9M |
| Alpha Min | -5° | -20° to +20° |
| Alpha Max | 15° | -20° to +25° |
| Alpha Step | 0.5° | 0.25° to 5° |
| CL Min | 0.0 | -2 to +2 |
| CL Max | 1.5 | 0 to +3 |
| CL Step | 0.1 | 0.05 to 0.5 |
| Sweep Mode | alpha | alpha / cl |
| Mach | 0.0 | 0.0 - 0.9 |
| N-crit | 9 | 1 - 14 |
| Vacc (VPAR) | 0.01 | 0.0001 - 1 |
| Wake length (VPAR) | 1.0 | 0.5 - 20 |

**Sweep Modes:**
- **Alpha sweep**: Standard polar generation over angle of attack range
- **CL sweep**: Target specific lift coefficients (XFOIL CSEQ mode only)
- **Re sweep**: Hold α fixed, vary Reynolds (log-spaced `rePoints` points) — drag /
  L-D vs Re. Engine-agnostic loop of single points (XFOIL has no Re-sequence).
- **Mach sweep**: Hold α + Re fixed, vary Mach (linear) — compressibility trends.
  XFOIL/NeuralFoil show the Mach effect; the analytical engine does not model it.

Re/Mach sweeps plot against the swept variable (the Analysis-tab plots switch x-axis
to Re/Mach automatically via `polar.sweepVar`). Points capped at 12 (`MAX_SWEEP_POINTS`).

---

## Design Tab (GDES-like)

### Geometry Modification Sliders
| Slider | Type | Range |
|--------|------|-------|
| TFAC t/c | thickness_scale | 0.5x - 2.0x |
| TFAC camber | camber_scale | 0.0x - 3.0x |
| TSET t/c | thickness_set | 4% - 25% |
| FLAP | deflection | -25° to +25° |
| TGAP | trailing_edge_gap | 0% - 2% |
| LERA | leading_edge_radius | 0% - 1% |
| Rotation | rotation | -20° to +20° |

### Analyze & snapshots (modify mode)
| Key | Action |
|-----|--------|
| `a` | Analyze IN PLACE: baseline vs modified at α=5° with the configured engine — results show in the Actions panel (L/D before → after) |
| `A` | Open the modified airfoil in the Analysis tab |
| `S` | Save a snapshot (geometry + analysis) — git-versioned in ~/.aerotui/design-snapshots (AEROTUI_SNAPSHOT_DIR overrides) |
| `V` | **Design History** overlay — three views: **carousel** (cards with geometry preview, analysis, fork badge; h/l), **tree** (`t` toggles; the genealogy with git-log connectors — restoring an old state and saving again forks under it via `parentId`; j/k walks), **detail** (Enter: geometry summary + analysis + lineage; Enter again restores it as the working state so the next save/analyze commits as its child). The selected node renders as a kitty/sixel image in every view (braille only as the no-graphics fallback). Shows the **current airfoil's family only** by default — `f` toggles all families. `r` quick-restores, `c` opens Design Compare seeded on the selected state (A = its parent), g/G jump ends, d deletes (two-press, git-recoverable). Pre-fork snapshots have no parent recorded and render as one linear chain. |
| `Shift+C` | **Design Compare**: pick A/B on the snapshot timeline — both outlines OVERLAID in one kitty/sixel render (A cyan, B green), geometry-parameter diff measured from the stored coordinates (t/c, camber, TE gap + locations), and analysis deltas (CL/CD/L/D/CM with % and good/bad coloring). h/l move the active marker, Tab flips A/B, s swaps, Enter restores B |

### Inverse Design (MDES/QDES)
XFOIL-style inverse design to modify airfoil geometry based on target Cp distribution.

| Mode | Description |
|------|-------------|
| **MDES** | Full-inverse: modifies entire airfoil to match target Cp |
| **QDES** | Mixed-inverse: modifies only specified segments |

**Keyboard controls in Inverse Design mode:**
| Key | Action |
|-----|--------|
| `m` | Toggle MDES/QDES mode (Tab stays the global tab-cycle) |
| `j` / `k` | Adjust design alpha |
| `h` / `l` | Adjust Cp scale |
| `Shift+h` / `Shift+l` | Adjust Cp shift |
| `f` | Fetch baseline Cp |
| `Enter` | Run inverse design |

**Convergence visualization:**
- RMS error with color coding (green < 0.001, red > 0.05)
- Sparkline history of convergence progress
- ASCII Cp comparison chart (target vs achieved)

---

## CFD Tab (OpenFOAM)

High-fidelity **steady RANS (kOmegaSST)** via a detected OpenFOAM install (it
drives the bundled `aerofoilNACA0012Steady` tutorial; arbitrary airfoils become a
triSurface the mesh projects onto). Minutes per point vs XFOIL/NeuralFoil's
milliseconds, but resolves separation/stall. Re comes from the Analysis settings.

| Key | Action |
|-----|--------|
| `r` | Run one point — suspends the TUI, streams the solver log live, resumes with Cl/Cd/Cm + a CL-convergence sparkline + a wall-y⁺ report (amber when the wall treatment is suspect) |
| `p` | Alpha-sweep polar (capped ~9 pts) → overlays on the Analysis-tab plots (`source: "openfoam"`) |
| `f` | Cycle the in-terminal field view: none → **surface** (field ON the airfoil) → **volume** (the flow-plane contour AROUND it) → none |
| `Shift+F` | Cycle the coloured scalar through the case's fields (p, U, Ma, T, k, …) |
| `g` | Toggle **vector glyphs** over the flow view (ParaView's Glyph filter) |
| `s` | Toggle **streamlines** over the flow view (ParaView's StreamTracer) |
| `v` | Open the case in **ParaView** (OpenFOAM's built-in viewer, X11 Qt) |
| `Enter` | Engage a panel; on the browser, `j/k` picks a condition and `h/l` adjusts it; on main (with a field shown) arrows rotate |

Browser conditions (j/k · h/l): **alpha**, **freestream speed** (sets Mach),
**turbulence model** (kOmegaSST/kOmega/SpalartAllmaras/laminar), **turbulence
intensity**, **iterations**, **turb scheme** (1st upwind ↔ 2nd linearUpwind),
**relax U/turb** and **relax p** (under-relaxation; lower = more robust),
**stop residual** (residual-based early stop; "case default" keeps the
tutorial's 1e-6). All are foamDictionary edits on the bundled case, so unset
knobs keep the tutorial's exact defaults. Re still comes from the Analysis
settings. After each solve, `foamPostProcess -solver fluid -func yPlus` runs
and the results panel shows min/avg/max wall y⁺.

Load an **external** result with `:foam <case-dir-or-.foam>` (command mode) — it
inspects the case, lists its point fields, and jumps to the flow view; the viewer
then works on any case, not just AeroTUI's own runs.

### Building models: Wing Designer, Aircraft Designer, demos

Three ways to get a real OpenVSP model, all persisted to the shared session `.vsp3`
(so the wireframe, VSPAERO, FEA and the C→CFD bridge all see them):

- **Demos** — Create view, `demo` mode: ready-made airframes (glider/cessna/uav/
  airliner/flyingwing), each wing + tails + fuselage.
- **Wing Designer** (`w` in the Create view) — compose a multi-section wing from
  library airfoils with a live loft preview → one wing.
- **Aircraft Designer** (`Shift+A` in the Create view) — compose a **whole airframe**:
  a wing (with a picked airfoil) + optional fuselage + H/V tails, with a live 3D
  preview of the assembled aircraft. `j/k` picks a row (Wing / Fuselage / H-Tail /
  V-Tail), `Tab` the field, `h/l` adjusts (toggles the tails/fuselage on/off), `Enter`
  builds it into one model — ready for `a`→`p` (VSPAERO) or `C` on Model → CFD.

Headless twins (same `buildAircraft` path, identical geometry everywhere):

```bash
aerotui vsp demo cessna -o cessna.vsp3                    # a ready-made airframe
aerotui vsp aircraft plane.json --name MyPlane -o my.vsp3 # assemble wing+fuselage+tails
# plane.json = { wing:{span,rootChord,tipChord?,sweep?,dihedral?}, fuselage?:{length,diameter},
#                hTail?:{span,rootChord,xLoc}, vTail?:{span,rootChord,xLoc} }
```

**For AI agents (MCP):** `vsp_create_demo`, `vsp_build_wing`, and `vsp_build_aircraft`
(`{name?, wing, fuselage?, hTail?, vTail?}`) assemble a model; then `vsp_run_vspaero`,
or `vsp_extract_airfoil` → `cfd_run` for a 2D CFD section.

### VSP → CFD bridge (a built/loaded wing is "ready for CFD")

A 3D VSP model feeds the (2D-airfoil) CFD tab through its **root section**. In the
VSP tab's **Model** view, `C` extracts the wing root airfoil, makes it the selected
airfoil, and jumps to the CFD tab — then `r` runs a steady-RANS solve on it. The
same section flows to XFOIL/NeuralFoil (Analysis tab) too. Headless equivalents:

```bash
aerotui vsp wing wing.json -o wing.vsp3            # build a lofted wing
aerotui vsp extract wing.vsp3 --station 0 -o root.dat   # pull the root section → .dat
aerotui vsp extract wing.vsp3 --station 0 --cfd -a 5 -r 1e6   # …or run CFD on it directly
```

CFD itself is a first-class analysis engine (`engine=openfoam`), so it runs from the
CLI/MCP without the TUI: `aerotui cfd run "NACA 0012" -a 5 -r 1e6` (single point) or
`aerotui analyze … -e openfoam` / `aerotui foampolar …` (sweep). All need OpenFOAM
installed; the router errors clearly if it's absent.

**For AI agents (MCP):** `cfd_run` is the "run CFD" verb — pass either `airfoil`
(a name) or `componentId`+`station` (extract straight from a loaded VSP wing), plus
`alpha`/`Re`. `analyze_airfoil` and `generate_polar` also accept `engine:"openfoam"`.
So a full agent flow is `vsp_build_wing` → `vsp_extract_airfoil` (inspect) →
`cfd_run {componentId, station, alpha, Re}`. `cfd_list_presets`/`cfd_verify` give
canonical cases to check a solve against.

### In-terminal GPU field viewer (ParaView parity)

The CFD results render **in the terminal** via WebGPU (Vulkan) → kitty **or sixel**
graphics — the in-terminal equivalent of ParaView's coloured-field view:

- **Surface** view: the airfoil patch, GPU-rendered at the profile angle, coloured by the chosen field (e.g. LE stagnation peak in pressure).
- **Volume** view: the internal mesh's near-field, the constant-y spanwise slice around the airfoil in the x-z flow plane — the iconic contour view (stagnation, suction, wake).
- **Glyphs** (`g`): velocity arrows on a grid, length ∝ speed, solid white over the field. **Streamlines** (`s`): inlet-rake RK4 traces, ribbon-ised, speed-coloured. Both compose over the field.
- A **viridis colourbar** (low→high) with the live value range + units; arrows rotate; `g`+`s` overlay together.
- Requires kitty or sixel graphics; a text fallback shows otherwise. The same `KittySceneImage` painter (composite → kitty/sixel) drives the VSP solid view.

Pipeline: `foamToVTK -ascii -latestTime` → fast `Scan` tokenizer into typed-array
arenas (`parseVolumeRaw`, all fields, ~20 ms for 6 MB) → cached by VTK mtime
(`loadVolume`, so colour-by switches reuse one parse) → `buildVolumeContour` /
`buildGlyphs` / `buildStreamlines` (a shared `VelocitySampler`) → `renderMeshGPU` →
composite → `rgbaToPositionedKitty` / `rgbaToPositionedSixel`. Parsers are pure +
unit-tested.

---

## FEA / Structures (OpenVSP + CalculiX)

Build, mesh, and **solve** internal wing structure (ribs, spars, skin) without
leaving the terminal — the in-terminal equivalent of OpenVSP's Structures workshop
plus a CalculiX run. Lives in the VSP tab's **Structures (FEA)** view (browser
shortcut `f`).

Pipeline: `AddFeaStruct`/`AddFeaPart` (Python bridge, `integrations/openvsp/fea.ts`)
→ `ComputeFeaMesh` → STL + CalculiX `.inp` → append a static step (clamp the
centreline, lift the tips) → `ccx` → parse the `.frd` → viridis-coloured `GpuMesh`
(`integrations/openvsp/fea-solve.ts`). Parsers + deck builder + von Mises are pure
and unit-tested; the live bridge + solve are covered by `scripts/e2e/fea-verify.sh`.

### Structures view controls (centre panel)
| Key | Action |
|-----|--------|
| `n` | Add a structure (on the session wing) |
| `b` / `p` | Add a rib / spar (spars auto-placed ≲0.45 chord — aft spars crash the mesher on the thin TE) |
| `h` / `l` | Move the selected part along span/chord |
| `x` | Delete the selected part |
| `m` | Mesh → render the FEM mesh in-terminal (node/element counts) |
| `s` | Solve (CalculiX) → von Mises + tip deflection + safety factor |
| `w` | Aero-structural wizard — size for the editable flight load (weight × n), PASS/FAIL |
| `c` / `v` | Cycle material (Aluminium / Steel / Titanium / CFRP) / lift distribution (elliptical / uniform / tip) |
| `[` `]` · `,` `.` | Weight ∓10 kg · load factor ∓0.5 g (the wizard/solve design load = weight·g·n) |
| `-` `=` · `0` · `G` | Zoom out/in · reset view · toggle reference grid + axes |
| `t` / `d` | Cycle field (von Mises ↔ displacement) / toggle deformed shape |
| `e` / `H` | Export the render (PNG) + solved results (CSV/JSON) / open the run-history overlay |
| `o` | Wizard Settings overlay — a consolidated popup editor for the load + material inputs (j/k field · h/l adjust · Enter/w run · Esc); registered in `BLOCKING_OVERLAYS` |
| `i` | Toggleable plain-language explainer (defines every part/metric/key; for students) |
| `j`/`k` · `tab` · arrows/drag · `r` | Select parts · next structure · rotate · reload |

The view reloads on entry and when the **OpenVSP GUI window closes** (`vspReloadEpoch`),
so structures built in the GUI panels appear in the TUI.

### Workbench: view / export / history / explain
- **3D view** is inspectable: `rasterizeScene` draws a scaled reference grid + X/Y/Z axes
  behind the mesh (`src/visualization/scene-grid.ts`), zoom divides the fit radius, and
  the model is oriented span-horizontal (`orientSpanHorizontal`). `feaLayers()` (the shared
  scene) + `renderScenePng()` drive both the live paint and the exports so they match.
- **Export** (`e`): the current render → PNG, plus the per-node field → CSV and a run summary
  → JSON, into `<data>/fea-exports` (`src/integrations/openvsp/fea-export.ts`, pure + tested).
- **Run history** (`H`): every mesh/solve/wizard is logged (summary + thumbnail PNG) to
  `<data>/fea-history` (`src/core/fea-history.ts`, alpha-presets pattern, capped at 60).
  The overlay (`FeaHistoryOverlay.tsx`) browses/re-views/recreates (rebuilds the parts via a
  `feaRecreateRequest` one-shot to the VSP tab)/exports/deletes. In `BLOCKING_OVERLAYS`.
- **Explainer** (`i`): plain-language guide to the whole workbench (`FeaExplainOverlay.tsx`,
  in `BLOCKING_OVERLAYS`). `i` is gated to the engaged state so it doesn't fire the VSP install.

### Notes
- **Materials**: OpenVSP's exported material is oddly scaled (~1.4 GPa "aluminium");
  the library overrides it with SI values so the solve is physical.
- **Solver robustness**: an under-braced/disconnected structure makes CalculiX's
  SPOOLES solver crash; the solve fails loudly with guidance ("add more ribs/spars")
  instead of a bogus zero-stress success. Subprocess isolation keeps the TUI alive.
- **VSPAERO** result extraction is flaky (returns empty), so the wizard sizes from
  the integrated lift `n·W` (standard limit-load method) rather than a VSPAERO run.

### MCP tools (for AI agents)
`vsp_fea_list_structures`, `vsp_fea_add_structure`, `vsp_fea_add_part`,
`vsp_fea_delete_part`, `vsp_fea_mesh`, `vsp_fea_solve`, `vsp_fea_list_materials`,
`vsp_fea_aerostructural`. Registered at top level so they work in both the legacy
and lazy/router MCP modes.

### CLI
```bash
# One-shot aero-structural sizing (headless)
aerotui vsp fea --span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.35 \
                --material steel --weight 120 --loadfactor 2.5 [--json]
```

---

## Session Persistence ("remember, don't reset")

The TUI restores its last session from `~/.aerotui/session.json` (pattern
shared with learn-progress): last tab, last selected airfoil (by name, re-
created via `createAirfoil`), and the analysis settings. First run preselects
NACA 2412 so `a`/`p` work immediately. On airfoil selection a cheap single
point auto-runs so the Results panel is never empty. The status bar shows an
engine chip: configured engine → the honest `source` of the last result
(green = neuralfoil/xfoil, amber = analytical fallback). Pure logic in
`src/tui/session.ts` (tested); wiring in App.tsx.

Engine routing lives in `src/analysis/router.ts` (moved out of core/polar.ts —
core/ is pure domain again). The CLI command list is generated from
`src/cli/registry.ts`; a sync test keeps it two-way honest with the dispatch
chain, so add new CLI commands to BOTH the chain and the registry.

---

## State Management Pattern

### CRITICAL: Overlays have ONE registry — never hand-write "is a popup open?" lists

**The rule (violating it has shipped user-visible bugs three separate times):**
`BLOCKING_OVERLAYS` in `src/tui/stores/appStore.ts` is the ONLY list of
overlays in the codebase. Every piece of code that needs to know "is a popup
open right now?" must derive from it — via `useGuardedKeyboard(scope)`,
`anyBlockingOverlayOpen()` or `isAnyOverlayOpen()`. NEVER write a new
`state.fooOpen || state.barOpen || …` expression anywhere.

**Why this is written in stone.** The answer to "is a popup open?" used to be
hand-maintained in three separate places. Each one was missed when the
design-history/compare/figure-studio overlays were added, and each miss was a
real bug a user hit:
1. keyboard guards — keys kept working *underneath* the open popup;
2. the graphics painters (`isAnyOverlayOpen`) — the airfoil image painted
   *on top of* the snapshot carousel;
3. App.tsx's main key handler gate — inside the history popup, `t` ALSO
   opened the tutorial list and `q` would have quit the whole app.
All three now read the registry; a store test pins it. If you find yourself
typing a list of overlay booleans, stop — you are re-creating this bug.

```typescript
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";

// Tabs / global handlers: run only when NO blocking overlay is open
useGuardedKeyboard("base", (key) => { /* ... */ });

// An overlay's own handler: runs only while it is the top open overlay
useGuardedKeyboard("learn", (key) => { /* ... */ });
```

**Adding a new overlay (the complete checklist):**
1. Add its boolean to `AppState` (src/core/types.ts).
2. Add ONE entry to `BLOCKING_OVERLAYS`
   (`{ scope: "my-overlay", isOpen: () => state.myOverlayOpen }`).
   This single entry enrolls it in keyboard blocking, painter clearing and
   the main key gate simultaneously.
3. Use `useGuardedKeyboard("my-overlay", …)` inside the overlay component
   (handle your own Esc there).
4. Add the overlay to the `isAnyOverlayOpen` store test
   (src/__tests__/tui/app-store.test.ts) so a regression fails CI.
5. If the overlay claims a key that a GLOBAL chord also uses (e.g. Shift+C
   was both "Design Compare" and "XFOIL Cp window"), gate the global chord
   to the tabs it belongs to — both handlers receive every key; neither
   "wins" automatically.

A few components with genuinely custom key routing (CommandMode,
TutorialOverlay, VimInput, chat/MCP views) still gate themselves manually —
migrate them opportunistically when touched. The self-gating overlays that
are NOT in the registry (globalSearch, modelPalette, tutorialList) are
covered inside `isAnyOverlayOpen()` — if you add another one, add it there
and to the test.

---

## CRITICAL: Responsive Graphics Pattern

**Every in-terminal drawing MUST rescale and redraw when the terminal window is
resized.** This is a recurring, non-negotiable requirement — a graphic that
renders at a fixed size, or that doesn't re-measure its host box on resize, goes
stale: it stays small in a corner, clips, or stops filling the box when the
window changes. This applies to ALL graphics — kitty/sixel pixel renders, braille
fallbacks, panel/airfoil previews, polar plots, and the CFD/VSP/FEA viewers.

**When placing ANY graphic, wire BOTH responsiveness paths:**

1. **Host box → painter (box reflow).** The host `<box id=...>` gets
   `onSizeChange={() => setLayoutTick(v => v + 1)}`, and you pass that `layoutTick`
   to the painter (`KittyPlotImage`). This catches the box reflowing within a
   still-sized window.
2. **Global resize-settled signal.** The painter must also re-measure + re-paint on
   the `layoutEpoch` signal from `appStore` (fires when a window resize settles).
   `KittyPlotImage` already tracks it — don't bypass it.
3. **Size the buffer FROM the measured box.** Compute width/height from the box's
   placement (`computePreviewPlacement` → `placement.cols/rows`). NEVER hardcode a
   pixel `width`/`height`.
4. **In-overlay graphics need `paintOverOverlay`.** The painter otherwise clears
   whenever any overlay is open (the overlay keyboard-guard's visual twin), so a
   graphic that lives inside an overlay (PPAR, point editor) must pass
   `paintOverOverlay`.

**Verify by actually resizing** the window in a real-TUI screenshot (the e2e
harness / PNG dumps), not just by opening the view once. Keep every graphic
dual-protocol (kitty AND sixel) — route paints through `rgbaToPositionedGraphics`.

`KittyPlotImage` (`src/tui/components/KittyPlotImage.tsx`) is the reference
implementation: it tracks `layoutTick` + `layoutEpoch`, measures the host box every
paint, sizes the buffer from `placement`, and supports `renderBuffer` (custom
per-box render) + `paintOverOverlay`.

---

## Running

```bash
bun run dev              # Development
bun run src/index.tsx    # Production
bun run src/mcp/server.ts # MCP Server
```

---

## Known Issues

### OpenVSP Wayland Crash

OpenVSP GUI crashes on Wayland with `libdecor-gtk` error. **Fix:** Set `FLTK_BACKEND=x11 XDG_SESSION_TYPE=x11` before launching. This is handled automatically by the MCP `vsp_open_gui` tool.

### OpenVSP libcminpack

OpenVSP requires `libcminpack.so.1`. Install via `yay -S cminpack` (Arch) and ensure `~/.local/lib` is in `LD_LIBRARY_PATH`.

See `docs/guides/OPENVSP_WAYLAND_BUG.md` for full details.

---

## CLI Commands

The compiled `aerotui` binary (`bun run build`) includes the TUI, headless CLI,
and MCP server. `scripts/build.ts` applies the SolidJS/OpenTUI JSX transform.
Development source launches with `bun run dev` / `bun run start`:

```bash
# Launch TUI
aerotui                           # Compiled binary; no source checkout needed
bun run dev                        # Terminal UI

# MCP server
aerotui --mcp                      # Start MCP server for AI agents
bun run mcp                        # Same, from source

# Single-point analysis
aerotui analyze "NACA 2412" -a 5 -r 1e6
aerotui analyze "NACA 0012" -a 8 -r 2e6 -M 0.3 --json

# Polar generation (alpha sweep)
aerotui polar "NACA 0012" -r 1e6 --alpha-start -2 --alpha-end 12
aerotui polar "NACA 2412" -e xfoil --json -o polar.json

# CL-sweep polar (XFOIL CSEQ mode)
aerotui clpolar "NACA 2412" -r 1e6 --cl-start 0 --cl-end 1.2 --cl-step 0.1

# XFOIL native .plr polar file I/O (interop with XFOIL/XFLR5/pyXFOIL)
aerotui polar "NACA 2412" -e xfoil -o mypolar.plr   # -o *.plr writes XFOIL format
aerotui plr mypolar.plr                             # read a .plr back (--json too)

# Reynolds sweep (log-spaced) at fixed alpha
aerotui resweep "NACA 2412" -a 5 --re-min 2e5 --re-max 3e6 --re-points 6

# Mach sweep (linear) at fixed alpha & Re — compressibility (use -e xfoil)
aerotui machsweep "NACA 0012" -a 2 -r 3e6 -e xfoil --mach-min 0 --mach-max 0.6 --mach-step 0.1

# Cp distribution extraction
aerotui cp "NACA 2412" -a 5 -r 1e6
aerotui cp "NACA 4412" -a 8 -r 2e6 --json

# Boundary layer data extraction
aerotui bl "NACA 0012" -a 5 -r 1e6
aerotui bl "NACA 2412" -a 10 -r 2e6 --json

# Inverse design (MDES/QDES)
aerotui design "NACA 2412" --mode mdes  # Full-inverse
aerotui design "NACA 0012" --mode qdes  # Mixed-inverse

# Inviscid analysis (no BL)
aerotui inviscid "NACA 0012" -a 5

# Compare airfoils
aerotui compare "NACA 0012" "NACA 2412" -a 5 -r 1e6
aerotui compare "NACA 0012" "NACA 2412" "clark-y" --json

# Stall analysis
aerotui stall "NACA 2412" -r 1e6

# Graphics rendering (Kitty/Sixel)
aerotui render "NACA 0012"
aerotui render "NACA 2412" --width 800 --height 300 --protocol kitty

# Shell completions
aerotui completion                 # Output for detected shell
aerotui completion --shell bash    # Output bash completion
aerotui completion install         # Install to shell config

# Global options
-a, --alpha <deg>    # Angle of attack
-r, --re <number>    # Reynolds number (e.g., 1e6)
-M, --mach <number>  # Mach number
-n, --ncrit <number> # Transition N-factor
-e, --engine <type>  # Engine: auto, neuralfoil, xfoil
-p, --panels <num>   # XFOIL panel count
--json               # Output as JSON
-o, --output <file>  # Write to file

# Vault commands (polar storage)
aerotui vault init "My Project"   # Initialize the configured default vault (AEROTUI_VAULT, default ~/.aerotui/workspace)
aerotui vault list                # List stored polars
aerotui vault show <id>           # Show polar details
aerotui vault delete <id>         # Delete a polar
aerotui vault export <id>         # Export polar as CSV

# Geometry modification commands
aerotui tfac "NACA 0012" 1.2 -o thicker.dat   # Scale thickness by factor
aerotui tset "NACA 0012" 15 -o naca0015.dat   # Set thickness to 15%
aerotui camber "NACA 2412" 1.5 -o more.dat    # Scale camber by factor
aerotui flap "NACA 0012" 10 0.75 -o flap.dat  # 10° flap at 75% chord

# Batch processing
aerotui batch analyze "NACA 0012" "NACA 2412" -r 1e6 -a 5
aerotui batch polar "NACA 0012" "e423" -r 1e6 --json
```

---

---

# OpenTUI Framework - Comprehensive Summary

## Overview

**OpenTUI** is a TypeScript library for building Terminal User Interfaces (TUIs), created by [SST](https://github.com/sst/opentui). It's the foundational TUI framework for [opencode](https://opencode.ai) and [terminal.shop](https://terminal.shop).

**Reference Locations (adjust to your system):**
- **Source Repository:** `~/opentui` (clone from https://github.com/sst/opentui)
- **Learning Project:** `~/opentui-ts-learning`
- **Go Module Cache:** `~/go/pkg/mod/github.com/sst/opentui@v0.1.60`
- **System Library:** `/usr/local/lib/libopentui.so`

---

## Architecture & Packages

| Package | Description |
|---------|-------------|
| `@opentui/core` | Core library with imperative API and all primitives |
| `@opentui/solid` | SolidJS reconciler (recommended for reactive UIs) |
| `@opentui/react` | React reconciler |
| `@opentui/vue` | Vue reconciler (unmaintained) |
| `@opentui/go` | Go bindings (unmaintained) |

---

## Core Concepts

### 1. Renderer (`CliRenderer`)
The heart of OpenTUI - manages terminal output, input events, and rendering loop.

```typescript
import { createCliRenderer } from "@opentui/core"

const renderer = await createCliRenderer({
  exitOnCtrlC: true,
  targetFps: 60,
})
renderer.start()  // Live mode with FPS cap
// OR
renderer.auto()   // Re-render only on changes
```

### 2. Renderables (Building Blocks)
Hierarchical objects that can be positioned, styled, and nested. Uses **Yoga layout engine** (CSS Flexbox-style).

**Available Renderables:**
- `TextRenderable` - Styled text with colors, attributes
- `BoxRenderable` - Container with borders, backgrounds, layout
- `InputRenderable` - Text input with cursor, placeholder, focus states
- `SelectRenderable` - List selection with keyboard navigation
- `TabSelectRenderable` - Horizontal tab selection
- `ScrollBoxRenderable` - Scrollable container
- `ASCIIFontRenderable` - ASCII art text with multiple fonts
- `FrameBufferRenderable` - Low-level rendering surface
- `CodeRenderable` - Syntax-highlighted code
- `LineNumberRenderable` - Code with line numbers and diagnostics
- `DiffRenderable` - Unified/split diff viewer
- `TextareaRenderable` - Multi-line text editor
- `SliderRenderable` - Interactive sliders

### 3. Constructs (VNodes)
Declarative component composition (similar to React/Solid components but as constructors):

```typescript
import { Text, Box } from "@opentui/core"

const myBox = Box({
  border: true,
  padding: 2,
  children: [
    Text({ content: "Hello, OpenTUI!" })
  ]
})
```

---

## Layout System (Yoga/Flexbox)

```typescript
const container = new BoxRenderable(renderer, {
  flexDirection: "row",      // or "column"
  justifyContent: "space-between",
  alignItems: "center",
  width: "100%",
  height: 10,
  padding: 2,
  margin: 1,
  flexGrow: 1,
  gap: 1,
})
```

---

## Keyboard Navigation (lazygit/lazydocker-style)

OpenTUI has built-in keyboard handling with customizable key bindings:

```typescript
// Default SelectRenderable keybindings:
const defaultSelectKeybindings = [
  { name: "up", action: "move-up" },
  { name: "k", action: "move-up" },        // vim-style
  { name: "down", action: "move-down" },
  { name: "j", action: "move-down" },      // vim-style
  { name: "up", shift: true, action: "move-up-fast" },
  { name: "down", shift: true, action: "move-down-fast" },
  { name: "return", action: "select-current" },
]

// Custom key handling:
renderer.keyInput.on("keypress", (key: KeyEvent) => {
  if (key.name === "escape") { /* ... */ }
  if (key.ctrl && key.name === "c") { /* ... */ }
  if (key.shift && key.name === "tab") { /* ... */ }
})
```

---

## List View with Search (Filter List Pattern)

**Core Implementation (`SelectRenderable`):**
```typescript
import { SelectRenderable, SelectRenderableEvents } from "@opentui/core"

const menu = new SelectRenderable(renderer, {
  options: [
    { name: "Option 1", description: "Description 1", value: "opt1" },
    { name: "Option 2", description: "Description 2", value: "opt2" },
  ],
  showScrollIndicator: true,
  showDescription: true,
  wrapSelection: true,          // Wrap around at edges
  fastScrollStep: 5,            // Shift+up/down jump
})

menu.on(SelectRenderableEvents.ITEM_SELECTED, (index, option) => {
  console.log("Selected:", option.name)
})
menu.on(SelectRenderableEvents.SELECTION_CHANGED, (index, option) => {
  console.log("Navigated to:", option.name)
})
menu.focus()
```

**SolidJS Filter List Pattern:**
```tsx
import { render } from "@opentui/solid"
import { createSignal, For } from "solid-js"

const FilterList = () => {
  const [filter, setFilter] = createSignal("")
  const items = ["Apple", "Banana", "Cherry", "Date"]
  
  const filteredItems = () => {
    const f = filter().toLowerCase()
    return items.filter(item => item.toLowerCase().includes(f))
  }

  return (
    <box border flexDirection="column">
      <box border height={3}>
        <input focused placeholder="Type to filter..." onInput={setFilter} />
      </box>
      <box flexDirection="column">
        <For each={filteredItems()}>
          {(item) => <text>{item}</text>}
        </For>
      </box>
    </box>
  )
}

render(FilterList)
```

---

## Autocomplete/Search UI Pattern

From `~/opentui/packages/solid/examples/components/autocomplete-demo.tsx`:

```tsx
const AutocompleteDemo = () => {
  const [inputValue, setInputValue] = createSignal("")
  const [store, setStore] = createStore({
    visible: false,
    selected: 0,
    index: 0,
  })

  const options = createMemo(() => {
    const filterText = filter().toLowerCase()
    return allOptions.filter(opt => 
      opt.display.toLowerCase().includes(filterText)
    ).slice(0, 8)
  })

  function handleKeyDown(e: KeyEvent) {
    if (store.visible) {
      if (e.name === "up") { e.preventDefault(); move(-1) }
      if (e.name === "down") { e.preventDefault(); move(1) }
      if (e.name === "escape") { e.preventDefault(); hide() }
      if (e.name === "return") { e.preventDefault(); select() }
    }
  }

  return (
    <box flexDirection="column">
      <input onInput={handleInput} onKeyDown={handleKeyDown} />
      <box visible={store.visible} position="absolute" zIndex={100} border>
        <For each={options()}>
          {(option, index) => (
            <box backgroundColor={index() === store.selected ? "#7aa2f7" : undefined}>
              <text>{option.display}</text>
            </box>
          )}
        </For>
      </box>
    </box>
  )
}
```

---

## React Integration

```tsx
import { createCliRenderer } from "@opentui/core"
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"

function App() {
  const renderer = useRenderer()
  const { width, height } = useTerminalDimensions()
  
  useKeyboard((key) => {
    if (key.name === "escape") process.exit(0)
  })

  return (
    <box flexDirection="column" border padding={2}>
      <text fg="#FFFF00">Terminal: {width}x{height}</text>
      <select
        focused
        options={[
          { name: "Option 1", description: "First option", value: "1" },
          { name: "Option 2", description: "Second option", value: "2" },
        ]}
        onChange={(index, option) => console.log("Selected:", option)}
      />
    </box>
  )
}

const renderer = await createCliRenderer()
createRoot(renderer).render(<App />)
```

---

## SolidJS Integration (Recommended)

**Setup:**
```json
// tsconfig.json
{
  "compilerOptions": {
    "jsx": "preserve",
    "jsxImportSource": "@opentui/solid"
  }
}
```

```toml
# bunfig.toml
preload = ["@opentui/solid/preload"]
```

```tsx
import { render, useKeyboard, useRenderer } from "@opentui/solid"
import { createSignal, For } from "solid-js"

const App = () => {
  const renderer = useRenderer()
  const [items] = createSignal(["Item 1", "Item 2", "Item 3"])
  
  useKeyboard((key) => {
    if (key.name === "q") renderer.stop()
  })

  return (
    <box border flexDirection="column">
      <For each={items()}>
        {(item) => <text>{item}</text>}
      </For>
    </box>
  )
}

render(App)
```

---

## Available Hooks

| Hook | Description |
|------|-------------|
| `useRenderer()` | Access the renderer instance |
| `useKeyboard(handler, options?)` | Handle keyboard events |
| `useOnResize(callback)` | Handle terminal resize |
| `useTerminalDimensions()` | Get reactive terminal dimensions |
| `useTimeline(options?)` | Create animations |

---

## Styled Text

```typescript
import { t, bold, italic, underline, fg, bg } from "@opentui/core"

const styledText = t`${bold("Important")} ${fg("#FF0000")("red")} ${bg("#00FF00")(italic("highlighted"))}`
```

---

## Running Examples

```bash
# From the opentui repo
cd ~/opentui/packages/core
bun run src/examples/index.ts

# Or run the learning project
cd ~/opentui-ts-learning
bun index.tsx
```

---

## Key Documentation Files

| File | Description |
|------|-------------|
| `~/opentui/packages/core/docs/getting-started.md` | Full API guide |
| `~/opentui/packages/core/docs/development.md` | Development setup |
| `~/opentui/packages/core/docs/env-vars.md` | Environment variables |
| `~/opentui/packages/react/README.md` | Complete React documentation with all components |
| `~/opentui/packages/solid/README.md` | SolidJS setup |

---

## Key Example Files

| File | Description |
|------|-------------|
| `~/opentui/packages/core/src/examples/index.ts` | Main example selector with 50+ demos |
| `~/opentui/packages/core/src/examples/select-demo.ts` | SelectRenderable demo |
| `~/opentui/packages/core/src/examples/input-demo.ts` | InputRenderable with focus navigation |
| `~/opentui/packages/core/src/examples/scroll-example.ts` | ScrollBox with 1000 items |
| `~/opentui/packages/solid/examples/components/autocomplete-demo.tsx` | Autocomplete with search |
| `~/opentui/packages/solid/examples/repro-filter-list.tsx` | Filter list pattern |
| `~/opentui-ts-learning/index.tsx` | Comprehensive learning tutorial |

---

## Core Source Files

| File | Description |
|------|-------------|
| `~/opentui/packages/core/src/Renderable.ts` | Base Renderable class with Yoga layout |
| `~/opentui/packages/core/src/renderables/Select.ts` | SelectRenderable implementation |
| `~/opentui/packages/core/src/renderables/Input.ts` | InputRenderable implementation |
| `~/opentui/packages/core/src/renderables/ScrollBox.ts` | ScrollBox implementation |
| `~/opentui/packages/core/src/renderables/Box.ts` | BoxRenderable implementation |
