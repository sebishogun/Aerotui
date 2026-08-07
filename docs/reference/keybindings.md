# AeroTUI Keybindings Reference

> Every keyboard shortcut in AeroTUI. The **live** source of truth is always the
> in-app help overlay (`?`) and the command palette (`:` / `Ctrl+p`) — this page
> mirrors them. Keybindings are **fixed** (vim-style); there is no key-remapping
> config file. Persistent *settings* (not keys) live in
> `~/.config/aerotui/config.toml`; the last session is restored from
> `~/.aerotui/session.json`.

AeroTUI uses **vim-style** navigation with **lazygit**-style three-panel focus.
Every 3-panel view has three focus states: **free** (nothing engaged) → **focused**
(a panel is highlighted) → **selected** (`Enter` locks navigation into it; `Esc`
frees it).

---

## Global

| Key | Action |
|-----|--------|
| `1`–`8` | Switch tabs: Airfoils · Analysis · Design · VSP · CFD · Vault · Chat · Git |
| `Tab` / `Shift+Tab` | Cycle tabs forward / back |
| `h` / `l` | Focus the left / right panel |
| `Enter` / `Esc` | Engage (select) a panel / disengage |
| `?` | Help overlay |
| `Shift+L` | Learn reader (aerospace theory + tool manuals) |
| `Ctrl+s` | Settings overlay |
| `:` or `Ctrl+p` | Command mode (the palette) |
| `Ctrl+F` | Global fuzzy finder (airfoils + tabs) |
| `q` / `Ctrl+c` | Quit |

---

## Navigation (vim-style)

| Key | Action |
|-----|--------|
| `j` / `↓` | Move down |
| `k` / `↑` | Move up |
| `g` | Jump to top |
| `G` | Jump to bottom |
| `/` | Search / filter the focused list |
| `Enter` | Select the highlighted item |

---

## Analysis

| Key | Action |
|-----|--------|
| `a` | Quick analyze |
| `p` | Generate polar (in-TUI plots) |
| `v` | Airfoils tab: cycle the preview display mode. Analysis tab (browser engaged): toggle viscous |
| `n` | Analysis tab, browser engaged: select the **NeuralFoil** engine |
| `x` | Analysis tab, browser engaged: select the **XFOIL** engine |

## XFOIL graphics & data

| Key | Action |
|-----|--------|
| `Shift+O` | Geometry window |
| `Shift+C` | Cp distribution window |
| `Shift+P` | Polar-plots window |
| `Shift+B` | Fetch & display boundary-layer data (drives the BL panel) |
| `c` | Fetch Cp distribution |
| `g` | Fullscreen graphics preview (Kitty/Sixel) |

## Figure Studio (`Shift+F` on Airfoils/Analysis, or `:figures`)

Style the four headline polar figures and watch the 2×2 board update live.
`j/k` pick a field, `h/l` adjust, `Enter` opens an inline editor for text fields,
`e` exports PNG + a matplotlib script, `r` resets, `Esc` closes.

## Point-distribution editor (`Shift+D` or `:points`)

Place points per region with the airfoil drawn. `m` toggles the axis (α sweep ⇄
x/c chord), `S`/`L` save/load a per-axis preset, `j/k` pick an interval, `h/l`
adjust its point count.

---

## Design tab (GDES-like)

Sliders adjust geometry; in modify mode:

| Key | Action |
|-----|--------|
| `a` | Analyze in place — baseline vs modified at α=5° (L/D before → after) |
| `A` | Open the modified airfoil in the Analysis tab |
| `S` | Save a snapshot (geometry + analysis), git-versioned |
| `V` | **Design History** overlay (carousel / tree / detail) |
| `Shift+C` | **Design Compare** — pick A/B on the timeline, outlines overlaid |

### Design History overlay (`V`)

| Key | Action |
|-----|--------|
| `h` / `l` | Move through cards (carousel) |
| `t` | Toggle the genealogy **tree** view |
| `j` / `k` | Walk the tree / list |
| `Enter` | Detail view; again → restore that state as the working state |
| `f` | Toggle showing all families vs the current airfoil's family |
| `r` | Quick-restore the selected state |
| `c` | Open Design Compare seeded on the selection |
| `g` / `G` | Jump to ends |
| `d` | Delete (two-press, git-recoverable) |

### Design Compare (`Shift+C`)

| Key | Action |
|-----|--------|
| `h` / `l` | Move the active timeline marker |
| `Tab` | Flip which of A/B the marker controls |
| `s` | Swap A ↔ B |
| `Enter` | Restore B as the working state |

### Inverse design (MDES / QDES)

| Key | Action |
|-----|--------|
| `m` | Toggle MDES (full-inverse) / QDES (mixed-inverse) |
| `j` / `k` | Adjust design alpha |
| `h` / `l` | Adjust Cp scale |
| `Shift+h` / `Shift+l` | Adjust Cp shift |
| `f` | Fetch baseline Cp |
| `Enter` | Run inverse design |

---

## Chat tab — the AI assistant

| Key | Action |
|-----|--------|
| `/` | Search the **full** chat history (compressed scrollback included); `j/k` walk matches, `Enter` jumps |
| `:chatsearch <q>` | Same search, from anywhere — prefills the overlay |
| `:set timestamps on\|off` | Toggle HH:MM times on message meta rows + artifact labels (default off) |
| `:set thinking on\|off` | Toggle the agent's thinking/status lines above the reply while it works (default off) |
| `[Enter]` | Engage the conversation / Workspace panel |
| `:chat` | Go to the Chat tab |

Workspace panel (right column, tabs `Context · Workspace · History`): live VSP
model render, **filmstrip** of every captured model state (click a thumb to
restore — parametric states reopen the Wing/Aircraft Designer preloaded, file-only
states restore the session `.vsp3`), and shortcut buttons that send `analyze` ·
`polar` · `vsp status` · `refresh` · `open in OpenVSP GUI`. See
**[commands.md](commands.md)**, and `docs/api/chat-api.md` for the artifact
pipeline.

---

## CFD tab (OpenFOAM)

| Key | Action |
|-----|--------|
| `r` | Run one point (streams the solver log, returns Cl/Cd/Cm + y⁺) |
| `p` | Alpha-sweep polar (overlays on the Analysis-tab plots) |
| `f` | Cycle the field view: none → surface → volume → none |
| `Shift+F` | Cycle the coloured scalar (p, U, Ma, T, k, …) |
| `g` | Toggle vector glyphs over the flow view |
| `s` | Toggle streamlines over the flow view |
| `v` | Open the case in ParaView |
| `Enter` | Engage a panel; on the browser `j/k` picks a condition, `h/l` adjusts it |

## VSP tab — Structures (FEA) view (browser shortcut `f`)

| Key | Action |
|-----|--------|
| `n` | Add a structure on the session wing |
| `b` / `p` | Add a rib / spar |
| `h` / `l` | Move the selected part along span / chord |
| `x` | Delete the selected part |
| `m` | Mesh → render the FEM mesh |
| `s` | Solve (CalculiX) → von Mises + tip deflection + safety factor |
| `w` | Aero-structural wizard (size for weight × n; PASS/FAIL) |
| `c` / `v` | Cycle material / lift distribution |
| `[` `]` · `,` `.` | Weight ∓10 kg · load factor ∓0.5 g |
| `-` `=` · `0` · `G` | Zoom out/in · reset view · toggle grid + axes |
| `t` / `d` | Cycle field (von Mises ↔ displacement) / toggle deformed shape |
| `e` / `H` | Export render + results / run-history overlay |
| `o` | Wizard Settings overlay |
| `i` | Plain-language explainer |

---

## Settings overlay (`Ctrl+s`)

| Key | Action |
|-----|--------|
| `Tab` | Switch sections |
| `j` / `k` | Adjust the selected value |
| `h` / `l` | Switch fields (e.g. alpha min ↔ max) |
| `Enter` | Apply |

## Command mode (`:` / `Ctrl+p`)

Vim-style command mode. `Enter` executes, `Esc` closes, `Tab` autocompletes,
`↑`/`↓` walk command history. See **[commands.md](commands.md)** for the full
command list.

---

## Quick reference

```
 Navigation          Analysis            Tabs / system
 ──────────          ────────            ─────────────
 j/k  up/down        a   quick analyze   1-8  switch tabs
 h/l  focus panel    p   polar           Tab  cycle tabs
 g/G  top/bottom     n/x neuralfoil/     ?    help
 /    search             xfoil           :    command mode
 Enter select        v   preview mode    Ctrl+s settings
 Esc  disengage      Shift+B  BL data    Ctrl+F global find
                     Shift+F  figures    q    quit
```
