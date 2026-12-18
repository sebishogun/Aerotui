# AeroTUI Quick Reference

## TUI Mode

### Launch
```bash
aerotui              # Start terminal UI
aerotui --mcp        # Start the headless MCP server (no TUI)
```

### Global Keys
| Key | Action |
|-----|--------|
| `1-8` | Switch tabs (Airfoils, Analysis, Design, VSP, CFD, Vault, Chat, Git) |
| `?` | Help overlay |
| `Ctrl+s` | Settings |
| `Ctrl+p` | Command palette |
| `q` | Quit |

### Analysis & Display Keys
| Key | Action |
|-----|--------|
| `a` | Quick analyze at current alpha |
| `p` | Generate full polar |
| `n` | Use NeuralFoil engine |
| `x` | Use XFOIL engine |
| `v` | Cycle display mode (braille / line / halfblock / graphics / points) |
| `y` / `k` | ASCII text / Kitty antialiased graphics preview |
| `g` | Fullscreen graphics preview (Kitty / Sixel) |
| `Shift+C` | Show Cp distribution |
| `Shift+B` | Show boundary layer data |
| `Shift+F` | Figure Studio (2×2 polar figure board) |
| `. / ,` | Cycle center preview (airfoil ⇄ polar/BL/Cp plots) |

### Design Keys
| Key | Action |
|-----|--------|
| `Shift+V` | Design History overlay (carousel / tree / detail) |
| `Shift+C` | Design Compare overlay |
| `i` | Inverse design mode (`m` toggles MDES/QDES) |
| `a` | Quick analyze in place |

### Navigation (vim-style)
| Key | Action |
|-----|--------|
| `j/k` | Move down/up |
| `h/l` | Focus left/right panel |
| `/` | Search |
| `Enter` | Select |

---

## CLI Mode

### Analysis Commands
```bash
# Single-point analysis
aerotui analyze "NACA 2412" -a 5 -r 1e6

# Generate polar
aerotui polar "NACA 0012" -r 1e6 --alpha-start -5 --alpha-end 15

# Compare airfoils
aerotui compare "NACA 0012" "NACA 2412" "clark-y" -a 5 -r 1e6

# Stall analysis
aerotui stall "NACA 2412" -r 1e6

# Pressure distribution
aerotui cp "NACA 2412" -a 5 -r 1e6

# Boundary layer
aerotui bl "NACA 0012" -a 5 -r 1e6
```

### Geometry Commands
```bash
# Render airfoil (Kitty/Sixel graphics)
aerotui render "NACA 2412"

# Scale thickness
aerotui tfac "NACA 0012" 1.2 -o thicker.dat

# Set thickness percentage
aerotui tset "NACA 0012" 15 -o naca0015.dat

# Add flap deflection
aerotui flap "NACA 0012" 10 0.75 -o flapped.dat
```

### Output Options
```bash
--json           # JSON output
-o file.json     # Write to file
-o out.plr       # polar exports: .plr (XFOIL) / .xlsx (Excel) / .py (matplotlib)
                 # extension match is case-insensitive; other extensions rejected
-e xfoil         # Force XFOIL engine
-e neuralfoil    # Force NeuralFoil engine
```

---

## MCP Server (AI Agents)

### Start Server
```bash
# Standard mode (62 tools)
bun run src/mcp/server.ts

# Lazy mode (3 meta-tools, for local models)
AEROTUI_MCP_LAZY=true bun run src/mcp/server.ts
```

### OpenCode Integration
```bash
# Single command
opencode run -m opencode/grok-code "Analyze NACA 2412 at 5 degrees"

# Complex workflow
opencode run -m opencode/grok-code "Create OpenVSP wing, span=10m, save and open GUI"
```

### Lazy Router Meta-Tools
| Tool | Purpose |
|------|---------|
| `browse_tools` | List categories and tools |
| `get_tool_schema` | Get tool parameters |
| `execute_tool` | Run any tool |

### Tool Categories
| Category | Tools | Description |
|----------|-------|-------------|
| `analysis` | 14 | Airfoil aerodynamics, 3D LLT wings, Breguet mission & CFD |
| `geometry` | 6 | Airfoil generation |
| `advanced` | 11 | Optimization, design history & environment |
| `batch` | 3 | Batch & sweep analysis |
| `vault` | 5 | Polar storage |
| `vsp` | 23 | OpenVSP 3D modeling |

---

## Command Mode (`:`)

Type `:` in TUI to enter command mode:

```vim
:analyze 5          # Analyze at alpha=5
:polar              # Generate polar
:batch              # Toggle batch selection mode
:batchrun           # Run batch polar analysis on selected airfoils
:set re 2e6         # Set Reynolds to 2 million
:set alpha -5 15 1  # Set alpha range
:display graphics   # Set display mode (braille/line/graphics/points)
:xfoil geom         # Show XFOIL geometry window
:xfoil cp           # Show Cp distribution
:vsave "test run"   # Save polar to vault
:export all         # Export polar and plot figures
:vsp                # Go to VSP tab
:guide              # Show panel guide for current tab
:q                  # Quit
```

---

## OpenVSP Workflow

### From CLI
```bash
# Check OpenVSP status
aerotui vsp status

# Load a model
aerotui vsp load ~/model.vsp3

# Extract a wing section airfoil → .dat (the VSP→CFD bridge)
aerotui vsp extract [model.vsp3] --station 0.5
```

### From AI Agent
```
1. vsp_create_model({name: "My Aircraft"})
2. vsp_add_wing({span: 10, rootChord: 2, tipChord: 1, sweep: 15})
3. vsp_save_model({filepath: "~/aircraft.vsp3"})
4. vsp_open_gui({filepath: "~/aircraft.vsp3"})
```

### Troubleshooting
```bash
# Wayland crash fix (automatic in MCP)
FLTK_BACKEND=x11 XDG_SESSION_TYPE=x11 vsp

# Missing libcminpack
yay -S cminpack  # Arch
export LD_LIBRARY_PATH=~/.local/lib:$LD_LIBRARY_PATH
```

---

## Model Recommendations

| Task | Recommended Model |
|------|-------------------|
| Complex multi-step | Grok, Claude |
| Simple analysis | Any model |
| Local/offline | Nemotron + lazy mode |

---

## Files

| Path | Description |
|------|-------------|
| `~/.aerotui/workspace/` | Stored polars (`AEROTUI_VAULT` override) |
| `~/.config/opencode/opencode.json` | OpenCode MCP config |
| `~/.aerotui/aerotui-vsp-session.vsp3` | Shared VSP session model |
