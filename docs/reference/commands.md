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

## Analysis

| Command | Aliases | Description |
|---------|---------|-------------|
| `:analyze [α]` | `:a` | Quick analysis at alpha (default 5°) |
| `:polar` | `:p`, `:pol` | Generate a full polar sweep |
| `:batch` | `:b` | Toggle batch selection mode |
| `:batchrun` | `:br` | Run batch analysis on the selected airfoils |
| `:bl [α]` | `:boundary` | Analyze the boundary layer |
| `:crit [α]` | `:cpmin`, `:mcrit` | CPmin (suction peak) + critical Mach |
| `:hmom [hinge] [α]` | `:hinge` | Flap hinge moment Ch (real viscous XFOIL FMOM) |

## Engine selection

| Command | Aliases | Description |
|---------|---------|-------------|
| `:xfoil` | `:xf`, `:x` | Set the engine to **XFOIL** (= `:set engine xfoil`) |
| `:neuralfoil` | `:nf` | Set the engine to **NeuralFoil** (ML) |
| `:analytical` | `:an` | Set the engine to the analytical estimate |
| `:openfoam` | — | Set the engine to CFD/OpenFOAM (steady RANS; needs OpenFOAM) |
| `:auto` | — | Set the engine to auto (resolves to `autoEngine`) |

## Settings (`:set …`)

| Command | Aliases | Description |
|---------|---------|-------------|
| `:set re <n>` | — | Reynolds number |
| `:set alpha <min> <max> [step]` | — | Alpha range |
| `:set cl <min> <max> [step]` | — | CL range (XFOIL CSEQ) |
| `:set vacc <n>` | — | XFOIL VPAR Newton accel (default 0.01; lower = robust) |
| `:set wake <n>` | `:set wakelength` | XFOIL VPAR wake length / chord (default 1.0) |
| `:set sweep alpha\|cl\|re\|mach` | — | Sweep mode |
| `:set rerange <min> <max> [pts]` | `:set resweep` | Reynolds-sweep range (log-spaced) |
| `:set machrange <min> <max> [step]` | `:set machsweep` | Mach-sweep range (linear) |
| `:set sweepalpha <deg>` | `:set swa` | Fixed α for Re/Mach sweeps |
| `:set preset <name>` | `:set panels` | Panel preset (quick/default/high_fidelity) |
| `:set autoengine <e>` | `:set auto` | What `auto` resolves to (neuralfoil/xfoil/analytical/openfoam) |
| `:set timestamps on\|off` | — | Show HH:MM time on chat message meta rows + artifact labels (default off) |

## XFOIL windows & export

| Command | Aliases | Description |
|---------|---------|-------------|
| `:xfoil geom` | `:xf g` | Show the geometry window |
| `:xfoil cp [α]` | `:xf cp` | Show the Cp distribution |
| `:xfoil polar` | `:xf p` | Show the polar plots |
| `:xfoil close` | `:xf c` | Close XFOIL windows |
| `:xfoil dat` | `:xf export`, `:xf load` | Export the selected airfoil to `.dat` + show the XFOIL `LOAD` line |

## Geometry modification

| Command | Aliases | Description |
|---------|---------|-------------|
| `:tfac <f>` | — | Scale thickness by factor |
| `:cfac <f>` | — | Scale camber by factor |
| `:tset <n%>` | — | Set thickness percentage |
| `:flap <deg> [hinge]` | `:deflect` | Deflect a flap |
| `:smooth [strength] [iters]` | `:smoo` | Smooth the surface (GDES SMOO) → new library airfoil |

## Comparison & vault

| Command | Aliases | Description |
|---------|---------|-------------|
| `:compare add` | `:cmp +` | Add the current polar to the comparison |
| `:compare clear` | `:cmp reset` | Clear the comparison |
| `:vsave [notes]` | `:vs` | Save the polar to the vault |
| `:vdelete <id>` | `:vd` | Delete a polar from the vault |

## Export & figures

| Command | Aliases | Description |
|---------|---------|-------------|
| `:export [fmt] [dir]` | `:w`, `:exp` | Export dialog, or direct: `:export xlsx`, `:export py ~/plots`, `:export all` (csv/json/xlsx/py/plr/dat/png/svg/all) |
| `:figures` | `:fig`, `:plots` | Open the Figure Studio (also `Shift+F`) |
| `:points` | `:dist` | Point-distribution editor (also `Shift+D`) |

## OpenVSP / CFD

| Command | Aliases | Description |
|---------|---------|-------------|
| `:vsp` | `:4`, `:openvsp` | Go to the VSP tab |
| `:vspstatus` | `:vsps` | Check OpenVSP availability |
| `:vspload <file>` | `:vspl` | Load a VSP model |
| `:vspexport` | `:vspe` | Export the airfoil to a `.dat` file |
| `:foam <path>` | `:foamopen`, `:foamload` | Load an OpenFOAM case into the CFD viewer |

## Chat

| Command | Aliases | Description |
|---------|---------|-------------|
| `:chat` | — | Go to the Chat tab |
| `:chatsearch <q>` | — | Search the full chat history (compressed scrollback included); also `/` in the Chat tab |
| `:savechat` | `:sc`, `:chatsave` | Save the current chat session |

## App

| Command | Aliases | Description |
|---------|---------|-------------|
| `:settings` | `:config` | Open the settings panel |
| `:help` | `:h`, `:?` | Show the help overlay |
| `:mcp-setup` | — | Explicitly register AeroTUI MCP with supported AI agents |
| `:learn` | `:theory`, `:manual`, `:docs`, `:curriculum` | Open the Learn reader (also `Shift+L`) |
| `:quit` | `:q` | Quit AeroTUI |

---

## Notes on arguments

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

For scripting the same operations headlessly, use the `aerotui` CLI — e.g.
`aerotui polar "NACA 2412" -r 1e6 --alpha-start -5 --alpha-end 15 -e xfoil`.
