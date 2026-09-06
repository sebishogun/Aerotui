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
| `q` | Quit |
| `Ctrl+c` | Interrupt active Chat · cancel active CFD · focused Vim editor leaves insert/visual for normal mode · otherwise quit — never while an overlay is open |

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

## 1 & 2 · Airfoils and Analysis

### Airfoils browser

| Key | Action |
|-----|--------|
| `Enter` | Select airfoil |
| `/` | Search airfoils |
| `c` / `C` | Cycle category filter forward / backward |
| `g` / `G` | Go to first / last |
| `b` | Toggle batch mode (`Space` select, `a` all, `x` clear, `Shift+P` run) |

### Analysis

| Key | Action |
|-----|--------|
| `a` | Quick analyze |
| `p` | Generate polar (in-TUI plots) |
| `v` | Airfoils tab: cycle the preview display mode. Analysis tab (browser engaged): toggle viscous |
| `n` | Analysis tab, browser engaged: select the **NeuralFoil** engine |
| `x` | Analysis tab, browser engaged: select the **XFOIL** engine |
| `c` | Toggle comparison view (`+`/`=` add, `-`/`Backspace` remove, `Shift+X` clear) |

### Preview, display & XFOIL graphics

| Key | Action |
|-----|--------|
| `v` | Airfoils tab: cycle preview display mode (braille / line / halfblock / graphics / points). Analysis tab (browser engaged): toggle viscous |
| `y` | ASCII text rendering mode (braille / line / halfblock / block) |
| `k` | Kitty high-resolution antialiased graphics overlay |
| `g` | Fullscreen graphics preview (Kitty / Sixel) |
| `. / ,` | Cycle center preview forward / back (airfoil ⇄ polar / BL / Cp plot views) |
| `w` | Open active preview plot in its own OS window |
| `Shift+S` | Save active preview plot as PNG to project vault |
| `Shift+O` | Geometry window (XFOIL graphics) |
| `Shift+C` | Cp distribution window (XFOIL graphics) |
| `Shift+P` | Polar-plots window (XFOIL graphics) |
| `Shift+B` | Fetch & display boundary-layer data (drives the BL panel) |
| `c` | Fetch Cp distribution (Airfoils tab) / toggle comparison (Analysis tab) |
| `Esc` | Clear Cp distribution / disengage panel |

### Figure Studio (`Shift+F` on Airfoils/Analysis, or `:figures`)

Style the four headline polar figures and watch the 2×2 board update live.
`j/k` pick a field, `h/l` adjust, `Enter` opens an inline editor for text fields,
`e` exports PNG + a matplotlib script, `r` resets, `Esc` closes.

### Point-distribution editor (`Shift+D` or `:points`)

Place points per region with the airfoil drawn. `m` toggles the axis (α sweep ⇄
x/c chord), `S`/`L` save/load a per-axis preset, `j/k` pick an interval, `h/l`
adjust its point count.

---

## 3 · Design tab (GDES-like)

Sliders adjust geometry; in modify mode:

| Key | Action |
|-----|--------|
| `a` | Analyze in place — baseline vs modified at α=5° (L/D before → after) |
| `A` | Open the modified airfoil in the Analysis tab |
| `S` | Save a snapshot (geometry + analysis), git-versioned |
| `Shift+V` | **Design History** overlay (carousel / tree / detail) |
| `Shift+C` | **Design Compare** — pick A/B on the timeline, outlines overlaid |

### Design History overlay (`Shift+V`)

| Key | Action |
|-----|--------|
| `h` / `l` | Move through cards (carousel) |
| `t` | Toggle the genealogy **tree** view |
| `j` / `k` | Walk the tree / list |
| `Enter` | Detail view; again → restore that state as the working state |
| `f` | Toggle showing all families vs the current airfoil's family |
| `r` | Quick-restore the selected state |
| `c` | Open Design Compare seeded on the selection |
| `n` | Edit the selected snapshot's note — **detail view only** (multiline; see the shared note editor) |
| `g` / `G` | Jump to ends |
| `d` | Delete (two-press, git-recoverable) |

Note edits rewrite only the snapshot's **metadata** — they are git-versioned
like every design change.

### Design Compare (`Shift+C`)

| Key | Action |
|-----|--------|
| `h` / `l` | Move the active timeline marker |
| `Tab` | Flip which of A/B the marker controls |
| `n` | Edit the note of whichever state (A or B) the marker controls |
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

## 4 · VSP tab (OpenVSP)

| Key | Action |
|-----|--------|
| `j` / `k` | Navigate components / actions |
| `Enter` | Select / run |
| `w` | 3D wireframe view (arrows rotate, in-terminal) |
| `o` | Launch the OpenVSP GUI when detected |
| `i` | Open installer choices for missing VSP components |
| `PgUp` / `PgDn` | Scroll VSP status details |
| `r` | Refresh status |
| `:vsp …` | OpenVSP commands (status / load / export) |

### Structures (FEA) view (browser shortcut `f`)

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

## 5 · CFD tab (OpenFOAM)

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
| `Shift+S` | Save current CFD solve to vault |

---

## 6 · Vault tab — saved polars

| Key | Action |
|-----|--------|
| `p` / `f` / `m` | View polars / airfoils / comparisons |
| `j` / `k` | Navigate the list |
| `Enter` | Load the selected polar |
| `n` | Edit the selected polar's notes (multiline — see the shared note editor below) |
| `e` | Export data + figures (+ vault) |
| `d` | Delete from vault |
| `c` | Add to comparison |
| `r` | Refresh |

Select a polar and press `n` (or click `[n] Edit Notes`): the shared note
editor opens with the current notes. `Ctrl+S` / `:w` save and stay open, `:q`
closes only when clean, `:q!` discards, `:wq` saves then closes — and saving an
empty note clears it.

---

## 7 · Chat tab — the AI assistant

| Key | Action |
|-----|--------|
| `/` | Search the **full** chat history (compressed scrollback included); `j/k` walk matches, `Enter` jumps |
| `:chatsearch <q>` | Same search, from anywhere — prefills the overlay |
| `:set timestamps on\|off` | Toggle HH:MM times on message meta rows + artifact labels (default off) |
| `:set thinking on\|off` | Toggle the agent's thinking/status lines above the reply while it works (default off) |
| `[Enter]` | Engage the conversation / Workspace panel |
| `Enter` (composer) | Send the prompt — the composer is a **single line**; pasted line breaks/tabs fold to spaces |
| `Esc` / first `Ctrl+C` / click `Stop` while streaming | Interrupt the active model/agent request and save non-empty partial output as an interrupted reply |
| `Ctrl+L` | Clear the chat session |
| `Ctrl+V` (composer) | Paste the **system clipboard** at the cursor in plain / Vim insert mode; bracketed terminal paste also works. Safe no-op in Vim normal/visual — it never toggles Vim |
| `Alt+V` / click `VIM` | Toggle the **global** Vim editor preference — the chat composer and every note editor (Learn, Vault, Design History detail, Compare) share it; persisted in the session, also `:set vim on\|off` and the Settings overlay |
| `:chat` | Go to the Chat tab |

Workspace panel (right column, tabs `Context · Workspace · History`): live VSP
model render, **filmstrip** of every captured model state (click a thumb to
restore — parametric states reopen the Wing/Aircraft Designer preloaded, file-only
states restore the session `.vsp3`), and shortcut buttons that send `analyze` ·
`polar` · `vsp status` · `refresh` · `open in OpenVSP GUI`. See
**[commands.md](commands.md)**, and `docs/api/chat-api.md` for the artifact
pipeline.

### Shared Vim editor (global — `Alt+V`)

**One editor everywhere.** The chat composer and every note editor (Learn,
Vault, Design History detail, Compare) are the same editor. `Alt+V` (or
`:set vim on|off`, or the Settings overlay) toggles it **app-wide** — one
persisted preference, not per-surface. `Ctrl+V` pastes the system clipboard in
plain / Vim insert mode (bracketed terminal paste also works) and is a safe
no-op in Vim normal/visual mode — it never toggles Vim. The composer stays a
single prompt (Enter sends, pasted line breaks fold to spaces); note editors
are multiline (Enter inserts a newline).

This is a supported Vim subset, not full emulation. Lines are the composer's
visually wrapped rows, and the border shows normal, insert, or visual mode.

| Key | Action |
|-----|--------|
| `i` / `a` / `I` / `A` | Insert at cursor / after / wrapped-row start / end |
| `v` / `V` | Visual selection: characters / wrapped rows |
| `Esc` / idle `Ctrl+C` | Return from insert or visual mode to normal mode; `Ctrl+C` does not quit while a shared Vim editor is focused |
| `h l j k` or arrows | Move by grapheme / wrapped row; vertical motion keeps the display column |
| `0` / `$` | Start / end of the wrapped row |
| `gg` / `G` | First / last rendered row. An explicit count such as `3gg` or `3G` targets that one-based rendered row; the motion also extends visual selections and composes with `d`/`c`/`y` (`dG`, `cgg`, `y3G`) |
| `w b e` / `W B E` / `ge` | Word and whitespace-delimited WORD motions; previous word end |
| `f`/`F`/`t`/`T` `<char>` | Find in the current row; `;` repeats and `,` reverses the last find |
| `dd` / `cc` / `yy` | Delete / change / yank wrapped rows |
| `d`/`c`/`y` + `w W b B e E 0 $ h l` | Operator plus motion, such as `dw`, `c$`, or `y0` |
| `diw` / `ci(` / `ya"` | Text objects (inner `i` / around `a`) for `d`/`c`/`y` and visual mode: `w` `W` `()` `[]` `{}` `<>` `"` `'` `` ` ``, with `b`=`()` and `B`=`{}` aliases. Paired objects resolve the innermost balanced pair (nesting handled); quoted objects skip escaped quotes. Examples: `diw` (delete inner word), `ca(` (change around parens), `viB` (visual inner braces), `ya"` (yank around quotes) |
| `x` / `X` / `s` / `S` | Delete or substitute graphemes / a wrapped row |
| `D` / `C` | Delete / change to the wrapped-row end |
| `p` / `P` | Put the unnamed register after / before the cursor. Explicit counted puts above 4 MiB of UTF-16 text are rejected atomically; an uncounted register put keeps its existing unrestricted behavior |
| `r` / `~` | Replace graphemes / toggle case |
| `u` / `Ctrl+R` / `.` | Undo / redo / repeat the last edit |
| `1`-`9` | Count prefix, for example `3w`, `d2w`, `2x`, `2;`, or `3~`; count composition saturates at `2_147_483_647` |
| `Enter` (composer) | Send the prompt |
| `Enter` (note editor) | Insert a newline |

### Note editor commands

`n` opens the note editor at each surface — Learn (anchored to the current
section/block/figure), the selected Vault polar, the Design History **detail**
view, and the active A/B state in Design Compare.

| Key | Action |
|-----|--------|
| `Ctrl+S` / `:w` | Save and stay open |
| `:q` | Close — only when clean (refuses while dirty) |
| `:q!` | Discard changes and close |
| `:wq` | Save, then close (a failed save stays open and dirty) |
| empty save | Clears the note (Vault) / deletes the note (Learn) / deletes the snapshot note (Design History, Compare) |

Failed saves leave the editor open with the draft still dirty and publish
`Save failed: …`. Snapshot-note edits rewrite only the snapshot's metadata and
are git-versioned.

Leaving the Chat tab, clearing Chat, or replacing/loading its session also
cancels the active request. Late callbacks from an interrupted request are
ignored, so they cannot publish into the new tab or session state.

---

## 8 · Git tab

| Key | Action |
|-----|--------|
| `d` | View the working-tree diff in-terminal (Esc to close) |
| `g` | Launch hunk diff reviewer (if installed) |
| `p` | Set hunk as this repo's git pager |
| `i` | Initialise a git repo (`git init`) |
| `r` | Refresh git status |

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
 Navigation          Analysis / Preview  Tabs / system
 ──────────          ──────────────────  ─────────────
 j/k  up/down        a   quick analyze   1-8  switch tabs
 h/l  focus panel    p   polar           Tab  cycle tabs
 g/G  top/bottom     n/x neuralfoil/     ?    help
 /    search             xfoil           :    command mode
 Enter select        v   preview mode    Ctrl+s settings
 Esc  disengage      y/k ASCII/Kitty     Ctrl+F global find
                     g   graphics        Ctrl+L clear chat
                     Shift+B  BL data    Alt+V vim toggle
                     Shift+F  figures    Ctrl+V paste
                                         q    quit
```
