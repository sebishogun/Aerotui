# AeroTUI

> Terminal UI, headless CLI, and MCP server for aerodynamic analysis — NeuralFoil, XFOIL, OpenVSP, and experimental OpenFOAM / SU2 CFD.

[![Website](https://img.shields.io/badge/website-sebishogun.github.io%2FAerotui-3551f3?style=flat-square)](https://sebishogun.github.io/Aerotui/)
[![Latest Release](https://img.shields.io/github/v/release/sebishogun/Aerotui?style=flat-square&color=2ea44f)](https://github.com/sebishogun/Aerotui/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](./LICENSE)
[![Built with OpenTUI](https://img.shields.io/badge/built%20with-OpenTUI-7c3aed?style=flat-square)](https://github.com/anomalyco/opentui)
[![Bun](https://img.shields.io/badge/runtime-Bun-fbf0df?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

> [!NOTE]
> **Active work in progress.** AeroTUI is under active development. Core 2D analysis (analytical fallback, NeuralFoil, XFOIL), mission-constrained airfoil screening, 3D Prandtl Lifting-Line finite-wing + ISO 2533 ISA flight loads, Breguet mission performance & climb/ceiling sizing, longitudinal static stability & trim, geometry design & git history, OpenVSP 3D, multi-provider AI Chat with interactive tool-call approval, the offline 21-module Learn course, headless CLI, and 63 MCP tools are usable today. OpenFOAM / SU2 CFD (`diagnostic-only`) is experimental and marked `·dev` in the TUI. See [Status](#status) and the [Release Roadmap](docs/roadmap/RELEASE_ROADMAP.md) for the exact breakdown.

**[Website](https://sebishogun.github.io/Aerotui/)** · **[Philosophy](#philosophy)** · **[Visual Walkthrough](#visual-walkthrough--how-to-use-aerotui)** · **[Install](#install)** · **[First 60 Seconds](#first-60-seconds-onboarding)** · **[Built-in Learn Course](#learn--a-free-aerodynamics-course-built-into-the-app)** · **[Status](#status)**

![AeroTUI Airfoils tab with Kitty graphics preview](docs/assets/screenshots/airfoils-browser-kitty.png)

## Philosophy

AeroTUI started from a simple frustration at university: **XFOIL** and classic aerospace solvers are genuinely extraordinary pieces of engineering, yet day-to-day they sit behind clunky 1990s interfaces that break focus and fight modern workflows.

AeroTUI is built around five deliberate ideas:

1. **Terminal-native craftsmanship (like Neovim, lazygit & Ghostty).** You should never have to bounce between five heavy GUIs just to browse an airfoil, run a viscous polar, tweak camber, compare versions, and export a figure. Everything stays fast, keyboard-driven, and composable in one terminal.
2. **Honest physics over marketing.** Aerodynamic tools should never bluff. The status bar always tells you *which engine actually answered* (flagging amber whenever the zero-dependency analytical estimator stepped in). Experimental CFD (`OpenFOAM` / `SU2`) is explicitly labeled `diagnostic-only` until formally verified against benchmark qualification evidence.
3. **Learn first, automate second.** AeroTUI ships a **free, offline 21-module aerodynamics course** (`Shift+L`) and guided exercises (`:start`) directly inside the binary — because understanding *why* a boundary layer separates or a mesh fails matters far more than clicking a button.
4. **Human-first & agent-ready from one binary.** The exact same standalone executable powers the interactive TUI (`aerotui`), reproducible headless CLI scripts (`aerotui polar ... --json` / `.xlsx` / `.py` / `.plr`, `aerotui screen ...`, `aerotui wing ...`, `aerotui mission ...`, `aerotui stability ...`), and **63 MCP tools** (`aerotui --mcp`) for AI coding agents — with zero Bun or Zig required on a student's machine.
5. **Open, inspectable, and built in public.** AeroTUI is an **active work in progress** released under the MIT license. Contributions from students, aerodynamicists, and educators — whether code, bug reports, or curriculum improvements — are always welcome (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

## What It Does

AeroTUI is a lazygit-style terminal application for airfoil analysis and design, built with **[OpenTUI](https://github.com/anomalyco/opentui)** — the SST TUI framework that also powers [opencode](https://opencode.ai) and [terminal.shop](https://terminal.shop). It runs entirely in the terminal with vim-style keybindings, real-time graphics previews (Kitty/Sixel protocols), and integrates three analysis engines under one interface.

### Analysis Engines

| Engine | Method | Speed | Use Case |
|--------|--------|-------|----------|
| **NeuralFoil** | ML inference (Python bridge) | ~0.9ms per point | Rapid sweeps, optimization, batch analysis |
| **XFOIL** | Panel method (binary wrapper) | ~50-100ms per point | High-fidelity validation, boundary layer data |
| **OpenVSP** | 3D VSPAERO (Python bridge) | seconds | Full vehicle geometry and VSPAERO analysis |

### Key Capabilities

- **8 tabs**: Airfoils, Analysis, Design, VSP, CFD, Vault, Chat, Git
- **1,500+ airfoils** from the UIUC database, searchable with fuzzy matching
- **It remembers**: reopen the app and you're back on your last tab, airfoil,
  engine and settings; first run preselects NACA 2412 so `a`/`p` work
  immediately. The status bar always shows *which engine actually answered*
  (`⚙ auto→neuralfoil`, amber when the analytical fallback stepped in).
- **Everything exports in one keystroke**: `:report html` / `aerotui report "NACA 2412"`
  (self-contained offline HTML5 engineering dossier with inline SVG airfoil +
  2×2 polar charts & print CSS, or Markdown), `:export xlsx` (Excel workbook),
  `:export py` (a matplotlib script that reproduces the plots as drawn),
  `:export all` (dat + csv + xlsx + py + png figures). CLI too:
  `aerotui polar "NACA 2412" -e xfoil -o polar.xlsx`.
- **NeuralFoil vs. XFOIL live validation** (`Shift+V` in Analysis or `:validate`):
  runs both engines at identical $Re$/$M$/$N_{\text{crit}}$, overlays both
  polars on every plot, and displays RMSE $C_L$, drag-count deltas, and
  NeuralFoil confidence.
- **Closed-loop conceptual sizing → 3D OpenVSP**: screen airfoils (`:screen`),
  size a 3D finite wing with Prandtl LLT & ISA loads (`:wing`), or run Breguet
  mission sizing (`:mission`), then press `v` to push the wing planform and
  airfoil section straight into the OpenVSP 3D workspace.
- **Reactive themes & Zen maximize**: cycle 6 curated themes live with `Ctrl+T`,
  `:theme`, or Settings (`aero-dark`, transparent `terminal-native` for
  Ghostty/Omarchy, `catppuccin-mocha`, `tokyo-night`, `gruvbox-dark`, `light`);
  press `z` (or `:zen`) to maximize the center plot/3D/Chat viewport full-width.
- **Figure Studio** (`Shift+F`): style the four headline plots with the
  keyboard — colors, labels, axis limits, dpi — watch the board update live
  in the terminal, then export exactly what you see.
- **Design with history + compare**: GDES-like tools (thickness/camber
  scaling, flap, TE gap, LE radius, blending); `a` analyzes
  baseline-vs-modified in place, every analysis auto-commits a git-versioned
  snapshot, `V` opens the design history (carousel of preview cards, a
  genealogy TREE view where going back and re-modifying forks the lineage,
  and a per-state detail view that restores any state to work from) — and
  `Shift+C` opens
  **Design Compare**: any two states side by side, outlines overlaid in one
  terminal render, geometry parameters and analysis numbers diffed with the
  deltas colored by whether the change helped.
- **Real CFD in the terminal**: 2D RANS (`low-speed-steady`, plus experimental
  `compressible-steady`, `low-re-transition`, and `unsteady-separated` regimes)
  via OpenFOAM or SU2 on a `500c` structured C-grid with pre-solve mesh
  preview — turbulence/transition model, scheme order, relaxation, and
  residual-based early stop from the keyboard; wall-y⁺ report after every
  solve; flow fields render IN the terminal (surface + volume views, glyphs,
  streamlines).
- **FEA**: build ribs/spars/skin on the session wing, mesh and solve with
  CalculiX, von Mises + tip deflection + safety factor — without leaving the
  terminal.
- **Kitty and Sixel graphics**: plots, flow fields, 3D wireframes and figure
  previews rendered natively in the terminal, responsive to resize.
- **Polar vault**: save, compare, and export analysis results (JSON, CSV,
  XFOIL `.plr` interop with XFLR5/pyXFOIL).
- **63 MCP tools**: full AI agent integration via Model Context Protocol
- **AI chat tab**: multi-provider LLM chat (Anthropic, OpenAI, Gemini, Ollama,
  llama.cpp, LM Studio, vLLM) and AI CLI agents (OpenCode, Crush, pi, Claude
  Code) with live workspace context, `/context`/`/model`/`/tools`/`/export`
  commands, and interactive tool-call approval
- **Vim-style UX**: `j/k` navigation, `/` search, `:` command mode with live
  preview, `?` help, three-state panel focus (Enter locks a panel, Esc frees)
- **CLI mode**: headless analysis without the TUI
  (`aerotui analyze "NACA 2412" -a 5 -r 1e6 --json`)
- **Standalone binary**: single-file compiled TUI, CLI, and MCP executable via
  `bun run build` (no Bun or Zig required for end users)
- **Built-in Learn course** (`Shift+L` or `:learn`): want to go deep into how
  the tools actually work? A free in-app aerodynamics curriculum — 21 modules
  from the math foundations through boundary layers, compressibility and CFD
  theory to the tool manuals — with typeset equations, kitty/sixel diagrams,
  worked problems, reading progress and exportable personal notes (see below)

## Learn — a free aerodynamics course, built into the app

Press **`Shift+L`** (or run `:learn`) and AeroTUI opens a full, **free** aerospace
course for students — no account, no paywall, no internet required. It builds from
the maths up to the physics and the tools, as one connected story:

- **Foundations** — the maths you need (trigonometry, vectors, matrices, calculus,
  complex numbers & the Joukowsky map, Einstein notation, curvature, saddle points)
  and the force balance of steady flight (where the lift & drag equations come from).
- **Theory** — the governing equations, *three correct explanations of how a wing
  lifts*, circulation & vorticity (Kutta–Joukowski), the boundary layer
  (Prandtl/Blasius/momentum-integral), numerical methods, compressibility and CFD.
- **Applied** — wind-turbine aerodynamics, genetic optimization, and CAD/manufacture.
- **Tool manuals** — XFOIL, NeuralFoil, OpenVSP, OpenFOAM (CFD), CalculiX (FEA) and Git.

Every claim is **cited** to open references (NASA, MIT OpenCourseWare, Wikipedia,
3Blue1Brown, and the standard texts), ~30 real **kitty/sixel diagrams** illustrate
each idea (with ASCII fallbacks), commands are **copy-to-clipboard**, problems
reveal their worked solutions, sections **cross-link** to each other (press a
number to jump), and you can pin your own **notes** to any section.

Prefer to read on GitHub? The whole course is also generated to Markdown under
**[`docs/learn/`](docs/learn/)** (one page per module, diagrams embedded) — run
`bun run docs:learn` to regenerate it from the in-app content.

| Lift Curve & Stall | Boundary Layer & Transition | CFD Near-Wall Mesh |
|---|---|---|
| ![Lift curve diagram from built-in Learn course](docs/learn/diagrams/liftCurve.png) | ![Boundary layer transition diagram from built-in Learn course](docs/learn/diagrams/boundaryLayer.png) | ![CFD mesh resolution diagram from built-in Learn course](docs/learn/diagrams/mesh.png) |

*Sample pixel-rendered diagrams shipped offline inside `Shift+L` (`docs/learn/diagrams/`) — rendered natively via Kitty/Sixel with automatic ASCII fallback.*

### Contributing to the curriculum

**Are you a professor, aerodynamicist, or educator?** The course is for students and
it should be *correct* — so corrections and additions are very welcome, and **you do
not need to write any code**. Open an **[issue](https://github.com/sebishogun/Aerotui/issues)** or a **pull request**
with theory, a clearer explanation, a derivation, a good quote, or just "this bit is
wrong, here's why" — in **any format** (prose, a photo of a sketch, a paragraph, a
reference). The maintainer will adapt it into the in-app content and credit the
source. Bundled material is kept openly licensed (CC / public-domain) with
attribution; copyrighted references are linked, not copied.

## Terminal-native, like Neovim

The whole point of AeroTUI is that **you never leave your terminal** — never leave
your development environment. Browsing airfoils, running XFOIL, reading polars,
designing geometry, even talking to an AI agent all happen in one keyboard-driven
TUI, the way [Neovim](https://neovim.io/) and
[lazygit](https://github.com/jesseduffield/lazygit) keep you in flow. No
context-switching to a GUI, no leaving the keyboard.

It's directly inspired by **Neovim and vim motions**: `j`/`k` move, `h`/`l` switch
panels, `/` searches, `g`/`G` jump, `.`/`,` cycle plot views, `:` opens command
mode, `?` shows help. If you live in Neovim this feels like home; if you don't
yet, it's a great excuse to learn the motions.

**New to vim / Neovim?**

- **`vimtutor`** — the built-in ~30-minute tutorial; just run it in your terminal
- [Vim Adventures](https://vim-adventures.com/) — learn the motions as a game
- [Learn Vim the Smart Way](https://github.com/iggredible/Learn-Vim)
- [Neovim](https://neovim.io/) + [kickstart.nvim](https://github.com/nvim-lua/kickstart.nvim) — a clean starting config

See [CONTRIBUTING.md](./CONTRIBUTING.md) for more curated vim/Neovim and stack
learning resources.

## Visual Walkthrough — How to Use AeroTUI

Every workflow below runs inside your terminal (Kitty / Sixel native graphics with automatic Unicode braille & ASCII fallback). See the [Panels Guide](docs/guides/PANELS_GUIDE.md) and [Keybindings Reference](docs/reference/keybindings.md) for the complete map.

### 1 · Browse & Preview 1,500+ Airfoils (`[1]` Airfoils)

Press **`/`** to fuzzy-filter the built-in UIUC database, **`j`/`k`** to step through sections with live thickness/camber readouts, **`a`** for an immediate single-point solve, **`p`** for a polar sweep, and **`g`** to toggle graphics display modes.

![Airfoils browser and real-time Kitty-rendered airfoil preview](docs/assets/screenshots/airfoils-browser-kitty.png)

### 2 · Analyze Polars, Cp Distributions & Boundary Layers (`[2]` Analysis)

Press **`2`** to inspect full alpha sweeps ($C_L$, $C_D$, $C_M$, $L/D$, transition $x_{tr}/c$), cycle plots with **`.`** / **`,`**, open **Figure Studio** with **`Shift+F`**, or export everything in one command (`:export xlsx`, `:export py`, `:export all`, or XFOIL `.plr`).

![XFOIL polar panel view integrated in AeroTUI](docs/assets/screenshots/analysis-polar-panels.png)

Overlay viscous $C_p$ sweeps and boundary-layer curves directly from XFOIL:

![XFOIL VPLO-style visualization overlay from Analysis tab](docs/assets/screenshots/analysis-vplo-overlay.png)

### 3 · Modify Geometry & Track Design Lineage (`[3]` Design)

Press **`3`** for GDES-style interactive controls (`TFAC` thickness/camber, `FLAP` deflection & hinge, `TGAP`, `LERA`, airfoil blending) plus MDES/QDES inverse design and a genetic optimizer. Press **`a`** to compare baseline vs. modified in place, **`V`** to open the git-backed genealogy tree, and **`Shift+C`** for overlaid side-by-side **Design Compare**.

![Design tab with modified airfoil preview and GDES controls](docs/assets/screenshots/design-gdes-preview.png)

### 4 · Loft 3D Aircraft, Run VSPAERO & Size Structures (`[4]` VSP)

Press **`4`** to create parametric wings or full demo aircraft (`c`), rotate the solid-shaded or wireframe 3D model directly inside the terminal (`w`, mouse drag or arrow keys), run VSPAERO sweeps (`a`), or launch CalculiX aero-structural FEA (`f`). See the [OpenVSP Integration Guide](docs/guides/openvsp-integration-guide.md).

![VSP 3D solid-shaded model rendered in the terminal](docs/assets/screenshots/vsp-3d-solid.png)

### 5 · Inspect CFD Flow Fields in the Terminal (`[5]` CFD · experimental)

Press **`5`** to edit steady-RANS flow conditions ($\alpha$, Mach, turbulence model, relaxation, iterations), launch an OpenFOAM or SU2 diagnostic run (`r` single point, `p` polar), and inspect pressure/velocity/Mach fields (`Shift+F`), velocity glyphs (`g`), and streamlines (`s`) right in the terminal. See the [OpenFOAM Setup Guide](docs/guides/openfoam-setup.md) and [SU2 Setup Guide](docs/guides/su2-setup.md).

![CFD flow-plane pressure field with velocity glyphs and streamlines](docs/assets/screenshots/cfd-field-streamlines-glyphs.png)

### 6 · Drive Everything from Command Mode (`:`) & Contextual Help (`?`)

Press **`:`** anywhere to search commands with live inline airfoil preview (`:export`, `:start`, `:learn`, `:engine`, `:setup`), and press **`?`** (or **`i`** for the active panel guide) whenever you want keybindings for the current tab.

![Command mode with searchable commands and inline airfoil preview](docs/assets/screenshots/command-mode-palette.png)

![Help overlay with navigation and keybindings](docs/assets/screenshots/help-overlay-navigation.png)

## Install

AeroTUI ships standalone prebuilt executables for **Linux**, **macOS**, and **Windows** — no Bun, Node, or Zig required for end users. It works out of the box with a pure-TypeScript analytical estimator; optional high-fidelity engines can be added at any time.

### Option 1 · Prebuilt Binary (Recommended)

Download the latest binary and `SHA256SUMS` from **[GitHub Releases](https://github.com/sebishogun/Aerotui/releases/latest)**:

**Linux (x64; ARM64 also published as `aerotui-linux-arm64`):**

```bash
curl -fsSLO https://github.com/sebishogun/Aerotui/releases/latest/download/aerotui-linux-x64
curl -fsSLO https://github.com/sebishogun/Aerotui/releases/latest/download/SHA256SUMS
sha256sum --ignore-missing --check SHA256SUMS
chmod +x aerotui-linux-x64
./aerotui-linux-x64 doctor
```

**macOS (Apple Silicon; Intel Macs use `aerotui-darwin-x64`):**

```bash
curl -fsSLO https://github.com/sebishogun/Aerotui/releases/latest/download/aerotui-darwin-arm64
curl -fsSLO https://github.com/sebishogun/Aerotui/releases/latest/download/SHA256SUMS
shasum -a 256 --ignore-missing -c SHA256SUMS
chmod +x aerotui-darwin-arm64
./aerotui-darwin-arm64 doctor
```

**Windows (PowerShell, x64):**

```powershell
Invoke-WebRequest https://github.com/sebishogun/Aerotui/releases/latest/download/aerotui-windows-x64.exe -OutFile aerotui.exe
Get-FileHash .\aerotui.exe -Algorithm SHA256
.\aerotui.exe doctor
```

For managed Linux install / upgrade / rollback without a checkout, see `install-native-linux.sh` on each release and the [native installation guide](docs/guides/native-linux-installation.md).

### Option 2 · Build from Source (Development)

Source development uses [Bun](https://bun.sh) **1.3.14 or newer**, Git, and `tar` (with `xz` support). macOS source builds also require Xcode Command Line Tools.

```bash
git clone https://github.com/sebishogun/Aerotui.git
cd Aerotui
bun install --frozen-lockfile
bun run dev            # launch TUI; `bun run build` compiles standalone ./aerotui
```

The first `bun install` prepares the corrected OpenTUI native library using a checksum-pinned Zig compiler and source archive. Subsequent installs/builds reuse verified cached libraries; normal launches do not download or compile them. If lifecycle scripts were disabled, run `bun run native:prepare` before development. See [native build details](patches/opentui/README.md) for cache and cross-build requirements.

## First 60 Seconds (Onboarding)

1. **Check your environment:**
   ```bash
   aerotui doctor          # grouped summary + install tips for optional engines
   aerotui doctor --all    # show every optional backend/tool probe
   ```
2. **Launch the TUI:**
   ```bash
   aerotui
   ```
   - **NACA 2412** is preselected on first run so you can start immediately with zero setup.
   - Press **`a`** for a single-point analysis, **`p`** for a polar sweep, and **`e`** (or `:export xlsx` / `:export py`) to export.
   - Press **`:start`** for the guided exercise chooser, **`t`** for interactive in-app tutorials, **`Shift+L`** for the free 21-module aerodynamics course, **`i`** for the active panel guide, and **`?`** for contextual keybindings.
3. **Optional — install shell completions:**
   ```bash
   aerotui completion install
   ```

### Optional · Git viewer (hunk)

The **Git tab** uses [hunk](https://www.npmjs.com/package/hunkdiff) — a
review-first terminal diff viewer — and embeds it as the project's git viewer
(sets the repo's `core.pager` to `hunk pager`, so `git diff`/`log`/`show` render
through it). To add this optional viewer manually:

```bash
npm i -g hunkdiff        # or: bun add -g hunkdiff
```

Without hunk the Git tab falls back to its built-in native in-terminal diff.

### Optional · Engines (per platform)

AeroTUI works out of the box with a pure-TS estimator. For the high-fidelity
engines:

| Engine | Linux | macOS | Windows |
|--------|-------|-------|---------|
| **XFOIL** — panel method, Cp / BL | `sudo apt install xfoil` (Debian/Ubuntu) · `yay -S xfoil` (Arch AUR) | build from [MIT source](https://web.mit.edu/drela/Public/web/xfoil/) (or a Homebrew tap) | download `xfoil.exe` from [MIT](https://web.mit.edu/drela/Public/web/xfoil/), add it to `PATH` |
| **NeuralFoil** — ML model | `aerotui neuralfoil install` (or `pip install neuralfoil`) | `aerotui neuralfoil install` (or `pip install neuralfoil`) | `aerotui neuralfoil install` (or `py -m pip install neuralfoil`) |
| **OpenVSP** — 3D / VSPAERO | [guide](docs/guides/openvsp-integration-guide.md) | [guide](docs/guides/openvsp-integration-guide.md) | [guide](docs/guides/openvsp-integration-guide.md) |

Run **`aerotui doctor`** to see exactly which engines were found, and where, on
your platform.

For an existing SU2 installation, use the [SU2 setup guide](docs/guides/su2-setup.md)
to review, verify and save the selected SU2/Gmsh pair. Explicit
`aerotui doctor --feature su2 --verify` checks that the pair runs together;
scientific CFD qualification remains incomplete.

## Usage

### TUI Mode (default)

Launch the standalone binary or run from source:

```bash
./aerotui            # Standalone compiled binary (full TUI + CLI + MCP)
bun run dev          # Development from source
bun run start        # Same entry point from source
```

### CLI Mode (headless)

```bash
# Single-point analysis
aerotui analyze "NACA 2412" -a 5 -r 1e6

# Polar sweep
aerotui polar "NACA 2412" -r 1e6 --alpha-start -5 --alpha-end 15

# Batch analysis
aerotui batch analyze "NACA 0012" "NACA 2412" -a 5 -r 1e6 -e neuralfoil

# OpenVSP: build a demo airframe (publishes it as the session model),
# then run VSPAERO on that session model
aerotui vsp demo cessna -o cessna.vsp3
aerotui vsp analyze

# Running from a source checkout
bun run cli -- analyze "NACA 2412" -a 5 -r 1e6
```

### Browser / Web Terminal Mode

Run the full live AeroTUI interface — including smooth 24-bit pixel airfoil curves, polar plots, and 3D views via `@xterm/addon-image` — inside any local browser tab or embedded webview (100% offline bundled `xterm.js` over a localhost WebSocket PTY with per-session auth token & origin validation):

```bash
aerotui --web                  # Serve live TUI at http://127.0.0.1:4173
aerotui --web --port 8080 --open  # Custom port + auto-open browser
bun run web                    # Or from a source checkout
```

### MCP Server (for AI agents)

```bash
aerotui --mcp        # Standalone binary (stdio transport)
bun run mcp          # Or from a source checkout
```

Configure in Claude Code, OpenCode, or any MCP client (standalone binary):
```json
{
  "mcpServers": {
    "aerotui": {
      "command": "/path/to/aerotui",
      "args": ["--mcp"]
    }
  }
}
```

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              AeroTUI                                    │
├───────────────────┬───────────────────┬─────────────────────────────────┤
│   TUI Layer       │  Analysis Core    │     Agentic Layer               │
│   (OpenTUI +      │                   │                                 │
│    SolidJS)       │  NeuralFoil       │  MCP Server (63 tools)          │
│                   │  (Python bridge   │  ├─ Analysis (15)              │
│  8 tabs           │   ~0.9ms/point)   │  ├─ Geometry (6) · Batch (3)   │
│  Vim navigation   │                   │  ├─ Vault (5)                  │
│  Command palette  │  XFOIL            │  ├─ VSP + FEA (23)             │
│  Kitty/Sixel gfx  │  (binary wrapper  │  └─ Advanced (11): optimize,   │
│  Fuzzy search     │   + process pool) │     figures, snapshots, doctor │
│                   │                   │  AI Chat                        │
│                   │  OpenVSP          │  (Anthropic, OpenAI, Gemini,   │
│                   │  (Python bridge)  │   Ollama, OpenCode, Claude)    │
├───────────────────┴───────────────────┴─────────────────────────────────┤
│  Core: Airfoil DB (SQLite, 1500+ UIUC) | Kulfan/CST | Polar | Vault   │
├─────────────────────────────────────────────────────────────────────────┤
│  Visualization: ASCII | Kitty protocol | Sixel protocol                 │
└─────────────────────────────────────────────────────────────────────────┘
```

## Tech Stack

| Component | Technology |
|-----------|------------|
| Runtime | [Bun](https://bun.sh) 1.3.14+ |
| TUI Framework | [OpenTUI](https://github.com/anomalyco/opentui) + [SolidJS](https://www.solidjs.com) |
| 2D Aero (fast) | [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil) via Python Unix socket bridge |
| 2D Aero (reference) | [XFOIL](https://web.mit.edu/drela/Public/web/xfoil/) via binary subprocess |
| 3D Aero | [OpenVSP](https://openvsp.org) via Python bridge (subprocess) |
| AI Protocol | [MCP](https://modelcontextprotocol.io) (Model Context Protocol) |
| Database | SQLite (via bun:sqlite) |
| Linting | [Biome](https://biomejs.dev) |
| Testing | Bun test runner |

## Project Structure

```
aerotui/
├── src/
│   ├── core/              # Data structures (airfoil, polar, vault, geometry)
│   ├── analysis/          # NeuralFoil, XFOIL, validation, caching
│   ├── data/              # UIUC database, SQLite layer
│   ├── integrations/
│   │   ├── openvsp/       # OpenVSP Python bridge (subprocess)
│   │   ├── ai-cli/        # Claude Code / OpenCode integration
│   │   └── deps/          # Dependency installer
│   ├── tui/
│   │   ├── tabs/          # tab views (Analysis shares the Airfoils view)
│   │   ├── components/    # 40+ UI components
│   │   ├── hooks/         # Navigation, search, keyboard hooks
│   │   └── stores/        # SolidJS reactive state
│   ├── mcp/               # MCP server (63 tools, lazy router)
│   ├── visualization/     # ASCII/braille, Kitty, Sixel, WebGPU renderers
│   └── cli/               # CLI entry points + shell completions
├── docs/                  # Documentation (see below)
├── scripts/               # Python bridge server, benchmarks, importers
└── src/__tests__/         # 330+ test files (4,350+ tests)
```

## Documentation & Useful Links

| Section | Contents |
|---------|----------|
| **Project Home** | [**Live Website**](https://sebishogun.github.io/Aerotui/) · [**Latest Releases**](https://github.com/sebishogun/Aerotui/releases/latest) · [**Issues & Feedback**](https://github.com/sebishogun/Aerotui/issues) · [**Contributing**](./CONTRIBUTING.md) · [**Security Policy**](./SECURITY.md) |
| **Learn (Start Here)** | [**21-Module Course (Markdown)**](docs/learn/) · [**Panels Guide**](docs/guides/PANELS_GUIDE.md) — tour of every tab · [**The Tools**](docs/guides/TOOLS.md) — XFOIL, NeuralFoil, OpenVSP, OpenFOAM, ParaView explained · [**Languages & Performance**](docs/guides/LANGUAGES_AND_PERFORMANCE.md) |
| **Guides & Setup** | [**Quick Reference**](docs/guides/QUICK_REFERENCE.md) · [**Native Linux Install**](docs/guides/native-linux-installation.md) · [**Windows Install**](docs/guides/native-windows-installation.md) · [**OpenVSP Setup**](docs/guides/openvsp-integration-guide.md) · [**OpenFOAM Setup**](docs/guides/openfoam-setup.md) · [**SU2 Setup**](docs/guides/su2-setup.md) · [**AI Agent / MCP Setup**](docs/guides/AI_AGENT_INTEGRATION.md) · [**Git Workflow**](docs/guides/GIT.md) |
| **Reference** | [**Commands**](docs/reference/commands.md) · [**Keybindings**](docs/reference/keybindings.md) · [**CFD CLI**](docs/guides/cfd-cli.md) |
| **Architecture & API** | [**System Design**](docs/architecture/ARCHITECTURE.md) · [**TUI Design**](docs/architecture/tui-design.md) · [**Rendering**](docs/architecture/rendering.md) · [**NeuralFoil API**](docs/api/neuralfoil-api.md) · [**XFOIL API**](docs/api/xfoil-api.md) · [**OpenVSP API**](docs/api/openvsp-api.md) · [**MCP Server (63 Tools)**](docs/api/mcp-server.md) |
| **Roadmap & Security** | [**Release Roadmap**](docs/roadmap/RELEASE_ROADMAP.md) · [**Quality Plan**](docs/roadmap/QUALITY_PLAN.md) · [**Historical Roadmap**](docs/roadmap/ROADMAP.md) · [**Security Threat Model**](docs/security/threat-model.md) · [**Audit Ledger**](docs/security/audit-2026-09.md) |
| **Upstream Ecosystem** | [XFOIL (MIT)](https://web.mit.edu/drela/Public/web/xfoil/) · [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil) · [OpenVSP](https://openvsp.org/) · [OpenFOAM](https://openfoam.org/) · [SU2](https://su2code.github.io/) · [CalculiX](https://www.calculix.de/) · [OpenTUI](https://github.com/anomalyco/opentui) · [Ghostty](https://ghostty.org/) |

## Development

```bash
bun run dev          # Run TUI in development mode
bun run build        # Compile standalone binary
bun run test         # Run test suite
bun run lint         # Biome lint check
bun run typecheck    # TypeScript type check
bun run mcp          # Start MCP server
```

## Status

**Latest release:** [![Latest Release](https://img.shields.io/github/v/release/sebishogun/Aerotui?style=flat-square&color=2ea44f)](https://github.com/sebishogun/Aerotui/releases/latest)

| Area | State |
|------|-------|
| Core TUI — 8 tabs, vim navigation, command palette, help, tutorials | ✅ Stable |
| Airfoil database — 1,500+ UIUC, fuzzy search | ✅ Stable |
| NeuralFoil analysis | ✅ Stable — pure-TS estimator out of the box; `aerotui neuralfoil install` for the ML model |
| XFOIL analysis — process pool, persistent sessions, Cp/BL | ✅ Stable — needs the `xfoil` binary |
| Design tools (GDES-like) + inverse design (MDES/QDES) | ✅ Stable |
| Vault — save / compare / export polars | ✅ Stable |
| Graphics — Kitty/Sixel previews, polar plots, boundary-layer panel | ✅ Stable |
| MCP server (63 tools) | ✅ Stable — bring your own API key |
| AI chat tab | ✅ Stable — bring your own API key or local LLM / AI CLI |
| CLI — analyze, polar, screen, wing, mission, stability, cp, bl, vault, design, batch, `doctor` | ✅ Stable |
| OpenVSP — 3D geometry + VSPAERO | 🟡 Works; needs OpenVSP installed (Wayland needs the X11 fallback) |
| CFD (OpenFOAM / SU2 RANS) — C-grid mesh + CFD tab + engine | 🧪 Experimental / diagnostic-only — needs OpenFOAM or SU2 installed |
| WebGPU 3D rendering | 🧪 Experimental — auto-skips when unavailable |
| Global search (`Ctrl+F`) — fuzzy finder over airfoils + tabs | ✅ Stable |
| npm package | 🚧 Not published — run from source or grab a binary from [Releases](https://github.com/sebishogun/Aerotui/releases/latest) |

Run `aerotui doctor` to see exactly what's available on your machine. CI and
cross-platform releases run on GitHub-hosted Linux, macOS, and Windows runners.
See the [website](https://sebishogun.github.io/Aerotui/),
[RELEASE_ROADMAP.md](docs/roadmap/RELEASE_ROADMAP.md), and
[QUALITY_PLAN.md](docs/roadmap/QUALITY_PLAN.md) for current scope and progress.

## License

MIT

## Contributing

New to real-project development? Start with **[CONTRIBUTING.md](./CONTRIBUTING.md)** —
it's written for students and people learning to build software, with curated
learning resources (vim/Neovim, git, the stack) and an honest note on *why not to
lean on AI* if you're here to actually learn.

For AI-agent development guidelines, see [AGENTS.md](./AGENTS.md).
