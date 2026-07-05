# Five-tab functional sweep — 2026-07-05 (task #190)

Automated key-by-key sweep of the real TUI (`scripts/e2e/tab-sweep.sh`):
spawns on the dedicated e2e workspace 9 (silent, isolated `AEROTUI_HOME`),
drives every documented key over the kitty remote socket, asserts with
`kitten @ get-text`. No pixels, no focus stealing, user data untouched.

## Verified working (43 checks PASS on the final run)

- **Global chrome**: boot + NACA 2412 preselect, engine chip, Tab/Shift+Tab
  cycle, `?` help, `Ctrl+s` settings, `Ctrl+p`/`:` command mode (typed
  suggestions), `Shift+L` Learn reader.
- **Airfoils**: j/k/g/G nav, `/` search incl. digits ("naca 2412"), Enter
  select → auto single point → chip shows source, `a` analyze, `v` display
  mode, `p` polar to completion, `Shift+B` BL fetch, `.`/`,` plot cycle.
- **Analysis**: plot area, plot cycling, engaged-browser `n`/`x`/`v` quick
  toggles, `Shift+F` Figure Studio open/adjust/reset/close.
- **Design**: GDES sliders (edit mode, adjust → modified preview), `a`
  in-place analysis (base vs mod), `S` snapshot, `V` history carousel, clean
  edit-mode exit.
- **VSP**: renders, browser nav, `f` Structures view entry.
- **CFD**: conditions render, Enter-engage + j/k/h/l adjust, `f` field-view
  guidance without a case.
- **Vault + Git**: render + nav.

## Real bugs found by the sweep, all fixed in the same PR

1. Search digit hijack (browser + App inputMode copies) — typing "ag18"
   switched tabs at the "1"; filter froze; Enter selected the wrong airfoil.
   THE root cause of the reported "picked ag18, analyzed ag19".
2. Session-restore race — browser auto-locked the alphabetically-first
   airfoil ("2032c") before the async restore, so the saved airfoil never
   restored.
3. `Ctrl+p` dead — documented palette chord never rewired after the palette
   merged into `:` CommandMode.
4. `AEROTUI_HOME` ignored by session.json, learn-progress, learn-notes and
   the error log — "isolated" runs read/mutated the real user session.
5. Doc drift — `v`/`n`/`x` are Analysis-tab engaged-browser keys, `p` pops
   no X11 windows; CLAUDE.md corrected.
6. Re-selecting the already-selected airfoil blanked the Results panel
   forever (selectAirfoil clears the result; the auto-analysis deduped by
   name and refused to re-run).

## Known sweep-harness flakes (NOT app bugs — verified working manually)

- `c` Cp fetch / `F` studio on the Airfoils tab are main-panel keys: the
  script must send `l` (focus main) first; the panel-focus choreography is
  timing-sensitive. Both verified working in live probes.
- Analysis engaged-browser `n`/`x` assertions race the status-bar message
  lifetime (~2 s); the toggles themselves work (chip changes).

Next candidates if this is picked up again: script the remaining VSP
structure keys (n/b/p/m mesh) and a CFD `:foam` load against a bundled case.
