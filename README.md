# AeroTUI

> Terminal User Interface for aerodynamic analysis -- XFOIL, NeuralFoil, and OpenVSP with AI-powered tooling.

[![Latest Release](docs/assets/badges/release.svg)](https://github.com/sebishogun/Aerotui/releases/latest)

![AeroTUI Airfoils tab with Kitty graphics preview](docs/assets/screenshots/airfoils-browser-kitty.png)

## What It Does

AeroTUI is a lazygit-style terminal application for airfoil analysis and design. It runs entirely in the terminal with vim-style keybindings, real-time graphics previews (Kitty/Sixel protocols), and integrates three analysis engines under one interface.

### Analysis Engines

| Engine | Method | Speed | Use Case |
|--------|--------|-------|----------|
| **NeuralFoil** | ML inference (Python bridge) | ~0.9ms per point | Rapid sweeps, optimization, batch analysis |
| **XFOIL** | Panel method (binary wrapper) | ~50-100ms per point | High-fidelity validation, boundary layer data |
| **OpenVSP** | 3D vortex lattice (FFI + Python) | seconds | Full vehicle geometry and VSPAERO analysis |

### Key Capabilities

- **7 tabs**: Airfoils, Analysis, Design, Vault, VSP, Git, Chat
- **1,500+ airfoils** from the UIUC database, searchable with fuzzy matching
- **GDES-like design tools**: thickness/camber scaling, flap deflection, TE gap, leading edge radius, blending
- **Kitty and Sixel graphics**: real-time airfoil preview rendered via terminal graphics protocols
- **Polar vault**: save, compare, and export analysis results (JSON, CSV, XFOIL format)
- **31 MCP tools**: full AI agent integration via Model Context Protocol
- **AI chat tab**: direct LLM conversation with Claude/OpenCode integration
- **Vim-style UX**: `j/k` navigation, `/` search, `:` command palette, `?` help, `Tab` to switch panels
- **CLI mode**: headless analysis without TUI (`aerotui analyze naca2412 --alpha 5 --Re 1e6`)
- **Standalone binary**: single-file compiled binary via `bun build --compile`

## Screenshots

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

```bash
# Clone and run (requires Bun >= 1.1.0)
git clone https://github.com/sebishogun/aerotui.git
cd aerotui
bun install
bun run dev

# Build standalone binary
bun run build
./aerotui
```

### Optional Dependencies

| Dependency | Required For | Install |
|------------|-------------|---------|
| **Python 3 + NeuralFoil** | ML-based analysis | `pip install neuralfoil` |
| **XFOIL** | Panel method analysis | `sudo apt install xfoil` or AUR `xfoil` |
| **OpenVSP** | 3D vehicle geometry | See [OpenVSP guide](docs/guides/openvsp-integration-guide.md) |

## Usage

### TUI Mode (default)

```bash
bun run dev          # Development
./aerotui            # Compiled binary
```

### CLI Mode (headless)

```bash
# Single-point analysis
bun run cli -- analyze naca2412 --alpha 5 --Re 1e6

# Polar sweep
bun run cli -- polar naca2412 --alpha -5:15:0.5 --Re 1e6

# Batch analysis
bun run cli -- batch analyze "naca*" --alpha 5 --Re 1e6 --engine neuralfoil

# OpenVSP
bun run cli -- vsp load model.vsp3
bun run cli -- vsp analyze --type vspaero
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
│    SolidJS)       │  NeuralFoil       │  MCP Server (31 tools)          │
│                   │  (Python bridge   │  ├─ Analysis (7)                │
│  7 tabs           │   ~0.9ms/point)   │  ├─ Geometry (5)               │
│  Vim navigation   │                   │  ├─ Batch (2)                  │
│  Command palette  │  XFOIL            │  ├─ Vault (5)                  │
│  Kitty/Sixel gfx  │  (binary wrapper  │  └─ VSP (12)                   │
│  Fuzzy search     │   + process pool) │                                 │
│                   │                   │  AI Chat                        │
│                   │  OpenVSP          │  (Claude, OpenCode)             │
│                   │  (FFI + Python)   │                                 │
├───────────────────┴───────────────────┴─────────────────────────────────┤
│  Core: Airfoil DB (SQLite, 1500+ UIUC) | Kulfan/CST | Polar | Vault   │
├─────────────────────────────────────────────────────────────────────────┤
│  Visualization: ASCII | Kitty protocol | Sixel protocol                 │
└─────────────────────────────────────────────────────────────────────────┘
```

## Tech Stack

| Component | Technology |
|-----------|------------|
| Runtime | [Bun](https://bun.sh) >= 1.1.0 |
| TUI Framework | [OpenTUI](https://github.com/anthropics/opencode) + [SolidJS](https://www.solidjs.com) |
| 2D Aero (fast) | [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil) via Python Unix socket bridge |
| 2D Aero (reference) | [XFOIL](https://web.mit.edu/drela/Public/web/xfoil/) via binary subprocess |
| 3D Aero | [OpenVSP](https://openvsp.org) via Bun FFI + Python bridge |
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
│   │   ├── openvsp/       # OpenVSP FFI + Python bridge
│   │   ├── ai-cli/        # Claude Code / OpenCode integration
│   │   └── deps/          # Dependency installer
│   ├── tui/
│   │   ├── tabs/          # 7 tab views
│   │   ├── components/    # 16 UI components
│   │   ├── hooks/         # Navigation, search, keyboard hooks
│   │   └── stores/        # SolidJS reactive state
│   ├── mcp/               # MCP server (31 tools, lazy router)
│   ├── visualization/     # ASCII, Kitty, Sixel renderers
│   └── cli/               # CLI entry points + shell completions
├── docs/                  # Documentation (see below)
├── scripts/               # Python bridge server, benchmarks, importers
└── tests/                 # 11 test suites, 5000+ lines
```

## Documentation

| Section | Contents |
|---------|----------|
| [Architecture](docs/architecture/) | [System design](docs/architecture/ARCHITECTURE.md), [TUI design](docs/architecture/tui-design.md), [Rendering](docs/architecture/rendering.md) |
| [API](docs/api/) | [NeuralFoil](docs/api/neuralfoil-api.md), [XFOIL](docs/api/xfoil-api.md), [OpenVSP](docs/api/openvsp-api.md), [MCP](docs/api/mcp-server.md) |
| [Reference](docs/reference/) | [Commands](docs/reference/commands.md), [Keybindings](docs/reference/keybindings.md) |
| [Guides](docs/guides/) | [Quick reference](docs/guides/QUICK_REFERENCE.md), [AI agent setup](docs/guides/AI_AGENT_INTEGRATION.md), [OpenVSP install](docs/guides/openvsp-integration-guide.md) |
| [Roadmap](docs/roadmap/) | [Development plan](docs/roadmap/ROADMAP.md), [Quality plan](docs/roadmap/QUALITY_PLAN.md) |

## Development

```bash
bun run dev          # Run TUI in development mode
bun run build        # Compile standalone binary
bun run test         # Run test suite
bun run lint         # Biome lint check
bun run typecheck    # TypeScript type check
bun run mcp          # Start MCP server
```

## Releasing

There are now three release paths, depending on how automated you want it.

1) Fully automatic (local one-command, auto-increment + dispatch release)

```bash
bun run release:auto
```

Useful flags:

```bash
bun run release:auto --minor
bun run release:auto --major
bun run release:auto --tag v0.2.0
bun run release:auto --name "AeroTUI v0.2.0" --notes-file docs/release-notes/v0.2.0.md
bun run release:auto --dry-run
```

2) GitHub UI only (no local tag commands)

- Go to **Actions** -> **Release Full (Auto Tag)** -> **Run workflow**
- Choose bump type (`patch`/`minor`/`major`)
- Leave `include_macos=true` for full cross-platform release
- Optional: set `release_name` and `release_notes` (supports `{tag}` placeholder)

This creates and pushes the next `vX.Y.Z` tag and then dispatches the `Release` workflow.

3) Manual tag flow (traditional)

The release workflow runs when you push a version tag that matches `v*`.

```bash
git checkout main
git pull --ff-only origin main
git tag -a vX.Y.Z -m "AeroTUI vX.Y.Z"
git push origin vX.Y.Z
```

This triggers `.github/workflows/release.yml`, which builds and publishes Linux/Windows binaries.

The local release badge (`docs/assets/badges/release.svg`) is updated automatically by
`.github/workflows/update-release-badge.yml` on each `v*` tag push.

To include macOS binaries for an existing tag, run:

```bash
gh workflow run Release --ref vX.Y.Z -f include_macos=true
```

To set custom release title and description from CLI:

```bash
gh workflow run Release --ref vX.Y.Z \
  -f include_macos=true \
  -f release_name="AeroTUI vX.Y.Z" \
  -f release_notes="Patch release with cross-platform binary and release workflow fixes"
```

## Current Status

**Latest release:** [![Latest Release](docs/assets/badges/release.svg)](https://github.com/sebishogun/Aerotui/releases/latest)

### What Works

- Full TUI with 7 functional tabs and vim-style navigation
- NeuralFoil analysis (~0.9ms per point via Python bridge)
- XFOIL analysis with process pooling and persistent sessions
- OpenVSP integration (model creation, VSPAERO, export)
- 1,500+ UIUC airfoils in searchable SQLite database
- Kitty and Sixel terminal graphics with auto-detection
- GDES-like design tools (thickness, camber, flap, blend, etc.)
- Command palette with 36 commands
- MCP server with 31 tools for AI agent integration
- CLI mode with 20+ commands and shell completions
- Standalone compiled binary

### Known Issues

- OpenVSP GUI on Wayland may require X11 fallback in some environments (see `docs/guides/OPENVSP_WAYLAND_BUG.md`)
- WebGPU rendering mode is experimental and auto-skips when unavailable
- AeroTUI Cloud provider is not yet available (use Anthropic or local OpenAI-compatible providers)
- Not published to npm yet

See [QUALITY_PLAN.md](docs/roadmap/QUALITY_PLAN.md) for the full bug tracker.

## License

MIT

## Contributing

See [AGENTS.md](./AGENTS.md) for development guidelines and AI agent instructions.
