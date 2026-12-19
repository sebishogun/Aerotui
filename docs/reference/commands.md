# AeroTUI Command Reference

> Every `:` command in AeroTUI's command mode. The live source of truth is the
> palette itself — open it with `:` or `Ctrl+p` and type; it filters and previews
> as you go. Commands take **positional arguments** (e.g. `:flap 10 0.75`), not
> `--flags`. For the headless CLI (`aerotui …`), see the "CLI Commands" section of
> the top-level `CLAUDE.md` / `README`.

## Using command mode

Press `:` (or `Ctrl+p`) to open the palette. `Enter` executes, `Esc` closes,
`Tab` autocompletes, `↑`/`↓` walk history.

```
:command [positional args]
```

Arguments in `[brackets]` are optional; `<angle>` are required.

---

## Navigation & library

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:airfoils` | `:1`, `:af` | `:airfoils` | Switch to Tab 1 (Airfoils browser) |
| `:analysis` | `:2` | `:analysis` | Switch to Tab 2 (Analysis & polar curves) |
| `:design` | `:3`, `:de` | `:design` | Switch to Tab 3 (Design & geometry modification) |
| `:vsp` | `:4`, `:openvsp` | `:vsp` | Switch to Tab 4 (OpenVSP 3D modeling) |
| `:cfd` | `:5` | `:cfd` | Switch to Tab 5 (CFD OpenFOAM simulation) |
| `:vault` | `:6`, `:va` | `:vault` | Switch to Tab 6 (Vault stored polars) |
| `:chat` | `:7`, `:ai` | `:chat` | Switch to Tab 7 (AI chat assistant) |
| `:git` | `:8` | `:git` | Switch to Tab 8 (Git version control & diffs) |
| `:airfoil` | `:pick`, `:selaf` | `:airfoil <query>` | Select an airfoil by name fragment or ID |
| `:afnext` | `:nextaf` | `:afnext` | Select the next airfoil in catalogue order |
| `:afprev` | `:prevaf` | `:afprev` | Select the previous airfoil in catalogue order |

---

## Analysis & solvers

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:analyze` | `:a` | `:analyze [α]` | Quick single-point analysis at angle of attack (default 5°) |
| `:polar` | `:p`, `:pol` | `:polar` | Generate a full polar sweep across the configured range |
| `:validate` | `:nfxf`, `:crosscheck` | `:validate` | Run live NeuralFoil vs. XFOIL side-by-side validation at current conditions (also `Shift+V` in Analysis) |
| `:batch` | `:b`, `:multi` | `:batch` | Toggle batch selection mode in the airfoil browser |
| `:batchrun` | `:br`, `:runbatch` | `:batchrun` | Run batch polar analysis on all selected airfoils |
| `:auto` | — | `:auto` | Set analysis engine to **Auto** (resolves according to `:set autoengine`) |
| `:neuralfoil` | `:nf` | `:neuralfoil` | Set analysis engine to **NeuralFoil** (ML surrogate) |
| `:xfoil` | `:xf`, `:x` | `:xfoil` | Set analysis engine to **XFOIL** (bare) or open XFOIL graphics |
| `:analytical` | `:an` | `:analytical` | Set analysis engine to **Analytical** (thin-airfoil theory) |
| `:openfoam` | — | `:openfoam` | Set analysis engine to **CFD / OpenFOAM** (tutorial diagnostic) |
| `:su2` | — | `:su2` | Set analysis engine to **CFD / SU2** (qualified steady tuple required, 0 < Mach ≤ 0.3) |
| `:bl` | `:boundary` | `:bl [α]` | Run boundary-layer analysis at specified angle of attack (default 5°) |
| `:crit` | `:cpmin`, `:mcrit` | `:crit [α]` | Compute suction peak ($C_{p,\min}$) and critical Mach ($M_{\text{crit}}$) |
| `:hmom` | `:hinge` | `:hmom [hinge] [α]` | Compute flap hinge moment coefficient $C_h$ (viscous XFOIL FMOM) |
| `:figures` | `:fig`, `:plots` | `:figures` | Open Figure Studio 2×2 polar board (also `Shift+F`) |
| `:points` | `:dist`, `:distribution` | `:points` | Open alpha point-distribution editor (also `Shift+D`) |
| `:screen` | `:screener` | `:screen` | Open interactive Mission-Constrained Airfoil Screener over the UIUC catalogue |
| `:wing` | `:llt` | `:wing` | Open interactive 3D Prandtl Lifting-Line & ISA Flight Loads studio |
| `:mission` | `:breguet` | `:mission` | Open interactive Mission Performance & Breguet Range/Endurance studio |
| `:stability` | `:trim` | `:stability` | Open interactive Longitudinal Static Stability & Trim studio ($x_{\text{np}}$, static margin, $\delta_e$) |
| `:foam` | `:foamopen`, `:foamload` | `:foam <path>` | Load an OpenFOAM case directory or `.foam` file into the CFD viewer |

---

## Analysis settings (`:set …`)

Parameters are configured using `:set <param> <value>` (or `:s <param> <value>`):

| Command / Parameter | Aliases | Usage | Description |
|---------------------|---------|-------|-------------|
| `:set` | `:s` | `:set <param> <value>` | Configure analysis parameters |
| `:set re <n>` | `:set reynolds` | `:set re <n>` | Set Reynolds number (positive finite number) |
| `:set mach <0-1>` | `:set m` | `:set mach <0-1>` | Set Mach number |
| `:set ncrit <1-14>` | `:set n` | `:set ncrit <1-14>` | Set $N_{\text{crit}}$ amplification factor for transition |
| `:set xtr <top> [bot]` | `:set trip` | `:set xtr <top> [bot]` | Forced transition location ($x/c \in [0, 1]$; or `free`, `off`, `none`) |
| `:set vacc <n>` | — | `:set vacc <n>` | XFOIL VPAR Newton acceleration parameter (default 0.01; lower = robust) |
| `:set wake <n>` | `:set wakelength` | `:set wake <n>` | XFOIL VPAR wake length in chords (default 1.0) |
| `:set engine <e>` | `:set e` | `:set engine <e>` | Set engine (`auto`, `neuralfoil`, `xfoil`, `analytical`, `openfoam`, `su2`) |
| `:set autoengine <e>` | `:set auto` | `:set autoengine <e>` | What `auto` resolves to (`neuralfoil`, `xfoil`, `analytical`) |
| `:set viscous <on\|off>` | `:set visc`, `:set v` | `:set viscous <on\|off>` | Toggle viscous mode (`on`/`off`, `1`/`0`, `true`/`false`) |
| `:set timestamps <on\|off>` | `:set time` | `:set timestamps <on\|off>` | Toggle HH:MM timestamps on chat meta rows and artifacts |
| `:set thinking <on\|off>` | — | `:set thinking <on\|off>` | Toggle agent thinking and status lines visibility |
| `:set vim <on\|off>` | — | `:set vim <on\|off>` | Toggle global Vim modal editing mode across chat and note editors |
| `:set alpha <min> <max> [step]` | `:set a` | `:set alpha <min> <max> [step]` | Set angle of attack sweep range and step |
| `:set cl <min> <max> [step]` | — | `:set cl <min> <max> [step]` | Set lift coefficient range and step (XFOIL CSEQ) |
| `:set sweep <mode>` | `:set sw` | `:set sweep <mode>` | Select sweep mode (`alpha`, `cl`, `re`, `mach`) |
| `:set rerange <min> <max> [pts]` | `:set resweep` | `:set rerange <min> <max> [pts]` | Set Reynolds sweep range (log-spaced) and point count |
| `:set machrange <min> <max> [step]` | `:set machsweep` | `:set machrange <min> <max> [step]` | Set Mach sweep range (linear) and step |
| `:set sweepalpha <deg>` | `:set swa` | `:set sweepalpha <deg>` | Fixed angle of attack for Re and Mach sweeps |
| `:set preset <name>` | `:set panels` | `:set preset <name>` | Set panel density preset (`quick`, `default`, `high_fidelity`, `le_focus`, `te_focus`, `transition`, `separation`) |

---

## Display & paneling

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:display` | `:view`, `:mode` | `:display [mode]` | Set or cycle display rendering mode (`cycle`, `braille`, `line`, `halfblock`, `points`, `graphics`, `webgpu`, `block`) |
| `:theme` | `:palette` | `:theme [name]` | Switch color theme (`aero-dark`, `terminal-native`, `catppuccin-mocha`, `tokyo-night`, `gruvbox-dark`, `light`) or cycle (also `Ctrl+t`) |
| `:zen` | `:zoom`, `:maximize` | `:zen [on\|off]` | Toggle Zen maximize mode to expand the center Main viewport to full terminal width (also `z`) |
| `:ppar` | `:panels`, `:paneling` | `:ppar` | Open XFOIL panel parameter controls ($N/P/T/R$) with live preview |
| `:settings` | `:config`, `:options` | `:settings` | Open the settings overlay panel (also `Ctrl+s`) |
| `:start` | `:exercises` | `:start` | Choose a student exercise. Read its offline preview, open the workspace or inspect one relevant setup feature. `Esc` goes back or explores without optional setup. |
| `:setup` | `:doctor` | `:setup [feature]` | Inspect feature setup using the shared doctor report. `f` chooses a feature, `r` refreshes, `v` explicitly verifies. For SU2, OpenFOAM and OpenFOAM fields: `u` edits paths, `Tab`/`Shift+Tab` switches fields, `Enter` reviews, `a` verifies and saves the reviewed selection, `e` edits. `PgUp/PgDn` scroll details; `Esc` cancels active work or returns/closes when idle. |

---

## Geometry & design

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:tfac` | `:thickness-scale` | `:tfac <factor>` | Scale airfoil thickness by multiplier (XFOIL TFAC $t/c$, 0.1–3.0) |
| `:cfac` | `:camber-scale` | `:cfac <factor>` | Scale airfoil camber by multiplier (XFOIL TFAC camber, 0.0–3.0) |
| `:tset` | `:thickness-set` | `:tset <percent>` | Set maximum thickness percentage (XFOIL TSET, 1–30%) |
| `:flap` | `:deflect` | `:flap <deg> [hinge]` | Deflect trailing edge flap by angle (-30° to +30°) at hinge $x/c$ (0.5–0.99, default 0.75) |
| `:refine` | `:repanel` | `:refine [points] [name]` | Refine airfoil geometry to finer point density (default 200 pts) and save to library |
| `:smooth` | `:smoo` | `:smooth [strength] [iters] [name]` | Smooth surface coordinates (GDES SMOO de-noise) and save to library |
| `:edit` | `:coords` | `:edit` | Open point coordinate table editor to inspect and edit coordinates |

---

## Comparison & vault

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:compare` | `:cmp`, `:comp` | `:compare [action]` | Manage polar comparison (`:compare add`, `:compare clear`, `:compare view`) |
| `:add` | `:+` | `:add` | Add current polar to comparison |
| `:clear` | `:clr` | `:clear` | Clear all comparison polars |
| `:vsave` | `:vs` | `:vsave [notes]` | Save current polar and metadata to persistent vault |
| `:vdelete` | `:vd`, `:vdel` | `:vdelete <id>` | Delete saved polar from vault by ID |

---

## OpenVSP integration

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:vspstatus` | `:vsps` | `:vspstatus` | Check OpenVSP executable and API availability |
| `:vspload` | `:vspl` | `:vspload <file>` | Load OpenVSP model file (`.vsp3`) into active session |
| `:vspexport` | `:vspe` | `:vspexport` | Export selected airfoil to `.dat` file in export directory |

---

## Export & persistence

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:export` | `:exp` | `:export [fmt] [dir]` | Open export dialog or export directly (`csv`, `json`, `xlsx`, `py`, `plr`, `dat`, `png`, `svg`, `all`) |
| `:report` | `:dossier` | `:report [html\|md\|both] [dir]` | Export a self-contained engineering report (HTML with inline SVG plots or Markdown) |
| `:write` | `:w`, `:save` | `:write` | Export current data / open export dialog |

---

## Chat & history

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:savechat` | `:sc`, `:chatsave` | `:savechat [name]` | Rename and save the current chat session |
| `:loadchat` | `:lc`, `:chatload` | `:loadchat <id>` | Load a stored chat session by ID |
| `:deletechat` | `:dc`, `:chatdel` | `:deletechat <id>` | Delete a stored chat session by ID |
| `:clearchats` | `:cc`, `:chatclear` | `:clearchats` | Delete all stored chat sessions |
| `:listchats` | `:lsc`, `:chats` | `:listchats` | List stored chat sessions in the database |
| `:chatsearch` | `:cs`, `:findchat` | `:chatsearch <query>` | Search across full chat history; also `/` in the Chat tab |

---

## Application & learning

| Command | Aliases | Usage | Description |
|---------|---------|-------|-------------|
| `:help` | `:h`, `:?` | `:help` | Open keybindings and help overlay (also `?`) |
| `:guide` | `:overview`, `:about`, `:info` | `:guide` | Toggle panel guide overlay for the active tab (also `i`) |
| `:learn` | `:theory`, `:manual`, `:docs`, `:curriculum` | `:learn [module-id]` | Open aerospace theory and manual reader (also `Shift+L`) |
| `:learnmodules` | `:lmodules` | `:learnmodules` | List available Learn curriculum module IDs |
| `:mcp-setup` | — | `:mcp-setup` | Register AeroTUI MCP server configuration with supported AI coding agents |
| `:quit` | `:q`, `:exit` | `:quit` | Quit AeroTUI |

---

## XFOIL graphics subcommands

When using `:xfoil <subcommand> [args]`, the following subcommands are supported:

| Subcommand | Aliases | Description |
|------------|---------|-------------|
| `:xfoil geom` | `:xf g` | Open XFOIL geometry display window |
| `:xfoil cp [α]` | `:xf cp` | Open or switch to $C_p$ vs $x$ pressure distribution plot |
| `:xfoil polar` | `:xf p` | Open or switch to multi-panel polar plot ($C_l$-$\alpha$, $C_l$-$C_d$, etc.) |
| `:xfoil bl [α]` | — | Switch active session to boundary layer velocity profiles |
| `:xfoil h [α]` | — | Switch active session to boundary layer shape parameter $H(x)$ |
| `:xfoil ue [α]` | — | Switch active session to boundary layer edge velocity $U_e(x)$ |
| `:xfoil cf [α]` | — | Switch active session to skin friction coefficient $C_f(x)$ |
| `:xfoil cd [α]` | — | Switch active session to dissipation coefficient $C_D'(x)$ |
| `:xfoil n [α]` | — | Switch active session to amplification ratio $N(x)$ |
| `:xfoil dt [α]` | — | Switch active session to top surface boundary layer displacement thickness $\delta^*(x)$ |
| `:xfoil db [α]` | — | Switch active session to bottom surface boundary layer displacement thickness $\delta^*(x)$ |
| `:xfoil cpv [α]` | — | Switch active session to pressure vector display view |
| `:xfoil dat` | `:xf export`, `:xf load` | Export selected airfoil to `.dat` file and print XFOIL `LOAD` command |
| `:xfoil close` | `:xf c` | Close all active XFOIL graphical windows |

---

## Notes on arguments and types

- **Alpha ranges** are set with `:set alpha <min> <max> [step]`, not an inline
  `min:max:step` string. A subsequent `:polar` uses that range.
- **Reynolds** for the *next* analysis is `:set re <n>`; `:analyze [α]` and
  `:polar` read the current settings.
- Sweeps other than alpha (`re`, `mach`, `cl`) are selected with `:set sweep <mode>`
  and configured with `:set rerange` / `:set machrange` / `:set cl`.
- Numeric arguments must be complete, finite numbers. Values such as `1.2x`,
  `Infinity`, and an empty required argument are rejected instead of being
  partially parsed.
- Geometry commands publish their returned coordinates as the selected airfoil;
  `:vspload` publishes the loaded model to the shared VSP session. Both actions
  clear results that belong to the previous geometry.
- **Model selection**: Chat model selection is handled via the `m` key on the
  selected CLI tool in the Chat tab (AI Tools section) to open the interactive
  model palette.
- **Engine & solver selection**: Select the active analysis engine using direct
  commands (`:auto`, `:neuralfoil`, `:xfoil`, `:analytical`, `:openfoam`, `:su2`) or
  settings parameters (`:set engine <e>` and `:set autoengine <e>`), supporting
  `auto`, `neuralfoil`, `xfoil`, `analytical`, `openfoam`, and `su2`.
  Automatic targets are only `neuralfoil`, `xfoil`, and `analytical`; CFD always
  requires an explicit engine selection.

For scripting the same operations headlessly, use the `aerotui` CLI — e.g.
`aerotui polar "NACA 2412" -r 1e6 --alpha-start -5 --alpha-end 15 -e xfoil`.
