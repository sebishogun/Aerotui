# AeroTUI

> Terminal User Interface for aerodynamic analysis -- XFOIL, NeuralFoil, and OpenVSP with AI-powered tooling.

[![Latest Release](docs/assets/badges/release.svg)](https://github.com/sebishogun/Aerotui/releases/latest)
[![Built with OpenTUI](https://img.shields.io/badge/built%20with-OpenTUI-7c3aed?style=flat-square)](https://github.com/sst/opentui)
[![Bun](https://img.shields.io/badge/runtime-Bun-fbf0df?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

![AeroTUI Airfoils tab with Kitty graphics preview](docs/assets/screenshots/airfoils-browser-kitty.png)

## What It Does

AeroTUI is a lazygit-style terminal application for airfoil analysis and design, built with **[OpenTUI](https://github.com/sst/opentui)** — the SST TUI framework that also powers [opencode](https://opencode.ai) and [terminal.shop](https://terminal.shop). It runs entirely in the terminal with vim-style keybindings, real-time graphics previews (Kitty/Sixel protocols), and integrates three analysis engines under one interface.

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
- **Everything exports in one keystroke**: `:export xlsx` (Excel workbook),
  `:export py` (a matplotlib script that reproduces the plots as drawn),
  `:export all` (dat + csv + xlsx + py + png figures). CLI too:
  `aerotui polar "NACA 2412" -e xfoil -o polar.xlsx`.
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
- **Real CFD in the terminal**: steady RANS via a detected OpenFOAM install —
  turbulence model, scheme order, relaxation, residual-based early stop, all
  from the keyboard; wall-y⁺ report after every solve; flow fields render IN
  the terminal (surface + volume views, glyphs, streamlines).
- **FEA**: build ribs/spars/skin on the session wing, mesh and solve with
  CalculiX, von Mises + tip deflection + safety factor — without leaving the
  terminal.
- **Kitty and Sixel graphics**: plots, flow fields, 3D wireframes and figure
  previews rendered natively in the terminal, responsive to resize.
- **Polar vault**: save, compare, and export analysis results (JSON, CSV,
  XFOIL `.plr` interop with XFLR5/pyXFOIL).
- **59 MCP tools**: full AI agent integration via Model Context Protocol
- **AI chat tab**: direct LLM conversation with Claude/OpenCode integration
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

## Screenshots

### CFD — OpenFOAM Flow Field in the Terminal

The in-terminal equivalent of ParaView's coloured-field view: the OpenFOAM
pressure field, velocity glyphs, and streamlines composited into one image and
painted via the terminal's own graphics protocol (kitty **or** sixel). The
solver conditions — α, freestream Mach, turbulence model, intensity, iterations —
are editable right in the conditions panel.

![CFD flow-plane pressure field with velocity glyphs and streamlines](docs/assets/screenshots/cfd-field-streamlines-glyphs.png)

### VSP — 3D Model in the Terminal

OpenVSP geometry rendered in the centre panel — wireframe and solid-shaded,
rotatable in place. Renders on kitty and sixel terminals, with a braille fallback
everywhere else.

![VSP 3D solid-shaded model rendered in the terminal](docs/assets/screenshots/vsp-3d-solid.png)

### Airfoils Browser + Kitty Preview

![Airfoils browser and real-time Kitty-rendered airfoil preview](docs/assets/screenshots/airfoils-browser-kitty.png)

### Command Mode with Live Preview

![Command mode with searchable commands and inline airfoil preview](docs/assets/screenshots/command-mode-palette.png)

### Contextual Help Overlay

![Help overlay with navigation and keybindings](docs/assets/screenshots/help-overlay-navigation.png)

### Design Tab (GDES-style Editing)

![Design tab with modified airfoil preview and GDES controls](docs/assets/screenshots/design-gdes-preview.png)

### XFOIL Polar Panels

![XFOIL polar panel view integrated in AeroTUI](docs/assets/screenshots/analysis-polar-panels.png)

### XFOIL VPLO Overlay

![XFOIL VPLO-style visualization overlay from Analysis tab](docs/assets/screenshots/analysis-vplo-overlay.png)

## Install

AeroTUI targets Linux, macOS and Windows. Source development uses
[Bun](https://bun.sh) **1.3.14 or newer**, Git and tar (with xz support).
The full release platform acceptance matrix is still open; see the
[release roadmap](docs/roadmap/RELEASE_ROADMAP.md).

### 1 · Install Bun

| Platform | Command |
|----------|---------|
| Linux / macOS | Follow the official [Bun installation guide](https://bun.sh/docs/installation) |
| Windows | Follow the official [Bun installation guide](https://bun.sh/docs/installation) |

### 2 · Get AeroTUI

```bash
git clone https://github.com/sebishogun/aerotui.git
cd aerotui
bun install
bun run dev            # TUI; `bun run build` makes the standalone TUI/CLI/MCP executable
```

The first `bun install` prepares the corrected OpenTUI native library using a
checksum-pinned Zig compiler and source archive. Subsequent installs/builds reuse
verified cached libraries; normal launches do not download or compile them.
macOS source builds also require Xcode Command Line Tools. If lifecycle scripts
were disabled, run `bun run native:prepare` before development. Compiled releases
include their native libraries and do not require Bun or Zig on a student's machine.
See [native build details](patches/opentui/README.md) for cache and cross-build requirements.

For reviewed native Linux candidates, `scripts/install.sh` installs the exact
archive selected by its release manifest without Bun or a checkout. It supports
upgrade, repair, rollback and uninstall while preserving student work. See the
[native installation guide](docs/guides/native-linux-installation.md) for local
candidate commands and the remaining platform/publication requirements.
The source commands above remain the development route on Linux/macOS/Windows.

### 2.5 · Git viewer (hunk)

The **Git tab** uses [hunk](https://www.npmjs.com/package/hunkdiff) — a
review-first terminal diff viewer — and embeds it as the project's git viewer
(sets the repo's `core.pager` to `hunk pager`, so `git diff`/`log`/`show` render
through it). To add this optional viewer manually:

```bash
npm i -g hunkdiff        # or: bun add -g hunkdiff
```

Without hunk the Git tab falls back to its built-in native in-terminal diff.

### 3 · Optional engines (per platform)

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

### MCP Server (for AI agents)

```bash
bun run mcp          # Start MCP server (stdio transport)
```

Configure in your AI tool:
```json
{
  "mcpServers": {
    "aerotui": {
      "command": "bun",
      "args": ["run", "mcp"],
      "cwd": "/path/to/aerotui"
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
│    SolidJS)       │  NeuralFoil       │  MCP Server (59 tools)          │
│                   │  (Python bridge   │  ├─ Analysis (11)              │
│  8 tabs           │   ~0.9ms/point)   │  ├─ Geometry (6) · Batch (3)   │
│  Vim navigation   │                   │  ├─ Vault (5)                  │
│  Command palette  │  XFOIL            │  ├─ VSP + FEA (23)             │
│  Kitty/Sixel gfx  │  (binary wrapper  │  └─ Advanced (11): optimize,   │
│  Fuzzy search     │   + process pool) │     figures, snapshots, doctor │
│                   │                   │  AI Chat                        │
│                   │  OpenVSP          │  (Claude, OpenCode)             │
│                   │  (Python bridge)  │                                 │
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
| TUI Framework | [OpenTUI](https://github.com/sst/opentui) + [SolidJS](https://www.solidjs.com) |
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
│   ├── mcp/               # MCP server (59 tools, lazy router)
│   ├── visualization/     # ASCII/braille, Kitty, Sixel, WebGPU renderers
│   └── cli/               # CLI entry points + shell completions
├── docs/                  # Documentation (see below)
├── scripts/               # Python bridge server, benchmarks, importers
└── src/__tests__/         # 330+ test files (4,350+ tests)
```

## Documentation

| Section | Contents |
|---------|----------|
| **Learn** (start here) | [**Panels guide**](docs/guides/PANELS_GUIDE.md) — a student's tour of every tab · [**The tools**](docs/guides/TOOLS.md) — XFOIL, NeuralFoil, OpenVSP, OpenFOAM, ParaView explained · [**Languages & performance**](docs/guides/LANGUAGES_AND_PERFORMANCE.md) — what's actually fast and what each language is for |
| [Architecture](docs/architecture/) | [System design](docs/architecture/ARCHITECTURE.md), [TUI design](docs/architecture/tui-design.md), [Rendering](docs/architecture/rendering.md) |
| [API](docs/api/) | [NeuralFoil](docs/api/neuralfoil-api.md), [XFOIL](docs/api/xfoil-api.md), [OpenVSP](docs/api/openvsp-api.md), [MCP](docs/api/mcp-server.md) |
| [Reference](docs/reference/) | [Commands](docs/reference/commands.md), [Keybindings](docs/reference/keybindings.md) |
| [Guides](docs/guides/) | [Panels](docs/guides/PANELS_GUIDE.md), [Tools](docs/guides/TOOLS.md), [Languages & performance](docs/guides/LANGUAGES_AND_PERFORMANCE.md), [Quick reference](docs/guides/QUICK_REFERENCE.md), [Git & version control](docs/guides/GIT.md), [AI agent setup](docs/guides/AI_AGENT_INTEGRATION.md), [OpenVSP install](docs/guides/openvsp-integration-guide.md) |
| [Roadmap](docs/roadmap/) | [Full release roadmap](docs/roadmap/RELEASE_ROADMAP.md), [Historical development plan](docs/roadmap/ROADMAP.md), [Quality plan](docs/roadmap/QUALITY_PLAN.md) |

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

**Latest release:** [![Latest Release](docs/assets/badges/release.svg)](https://github.com/sebishogun/Aerotui/releases/latest)

| Area | State |
|------|-------|
| Core TUI — 8 tabs, vim navigation, command palette, help, tutorials | ✅ Stable |
| Airfoil database — 1,500+ UIUC, fuzzy search | ✅ Stable |
| NeuralFoil analysis | ✅ Stable — pure-TS estimator out of the box; `aerotui neuralfoil install` for the ML model |
| XFOIL analysis — process pool, persistent sessions, Cp/BL | ✅ Stable — needs the `xfoil` binary |
| Design tools (GDES-like) + inverse design (MDES/QDES) | ✅ Stable |
| Vault — save / compare / export polars | ✅ Stable |
| Graphics — Kitty/Sixel previews, polar plots, boundary-layer panel | ✅ Stable |
| MCP server (59 tools) | ✅ Stable — bring your own API key |
| AI chat tab | 🧪 Beta / in development — bring your own API key |
| CLI — analyze, polar, cp, bl, vault, design, batch, `doctor` | ✅ Stable |
| OpenVSP — 3D geometry + VSPAERO | 🟡 Works; needs OpenVSP installed (Wayland needs the X11 fallback) |
| CFD (OpenFOAM / SU2 RANS) — C-grid mesh + CFD tab + engine | 🧪 Experimental / diagnostic-only — needs OpenFOAM or SU2 installed |
| WebGPU 3D rendering | 🧪 Experimental — auto-skips when unavailable |
| Global search (`Ctrl+F`) — fuzzy finder over airfoils + tabs | ✅ Stable |
| npm package | 🚧 Not published — run from source or grab a binary from [Releases](https://github.com/sebishogun/Aerotui/releases/latest) |

Run `aerotui doctor` to see exactly what's available on your machine. CI and
releases run on a self-hosted runner (no GitHub-hosted minutes). See
[QUALITY_PLAN.md](docs/roadmap/QUALITY_PLAN.md) for the detailed tracker.

## License

MIT

## Contributing

New to real-project development? Start with **[CONTRIBUTING.md](./CONTRIBUTING.md)** —
it's written for students and people learning to build software, with curated
learning resources (vim/Neovim, git, the stack) and an honest note on *why not to
lean on AI* if you're here to actually learn.

For AI-agent development guidelines, see [AGENTS.md](./AGENTS.md).
